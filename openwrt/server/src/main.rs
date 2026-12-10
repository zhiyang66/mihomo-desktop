use axum::extract::{Path as AxumPath, Request, State};
use axum::http::{header, Method, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post, put};
use axum::{Json, Router};
use chrono::Local;
use kaze_core::mihomo::MihomoManager;
use kaze_core::models::{
    AppConfig, AppSettings, AppStateSnapshot, AppUpdateInfo, ConnectionsSnapshot, CoreUpdateInfo,
    CoreUpgradeResult, CustomProxyGroup, CustomRule, LogEntry, ProxiesOverview, RuleProviderItem,
    Subscription, SubscriptionInspection, SubscriptionYamlPayload, TrafficSnapshot,
    TunPermissionInfo,
};
use kaze_core::{config_gen, models, store, sub_fetch, updater};
use rust_embed::Embed;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::net::SocketAddr;
use std::path::Path;
use std::process::Command;
use std::sync::Arc;
use tokio::sync::Mutex;
use tower_http::limit::RequestBodyLimitLayer;
use uuid::Uuid;

#[derive(Embed)]
#[folder = "../../dist/"]
struct WebAssets;

const MAX_SESSIONS: usize = 64;
const LOGIN_MAX_FAILURES: usize = 8;
const LOGIN_WINDOW_SECS: u64 = 60;

#[derive(Clone)]
struct ServerState {
    config: Arc<Mutex<AppConfig>>,
    core: Arc<MihomoManager>,
    password: Arc<String>,
    sessions: Arc<Mutex<VecDeque<String>>>,
    failed_logins: Arc<Mutex<VecDeque<std::time::Instant>>>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ApiError {
    error: String,
}

fn err_resp(status: StatusCode, msg: impl Into<String>) -> (StatusCode, Json<ApiError>) {
    (status, Json(ApiError { error: msg.into() }))
}

type ApiResult<T> = Result<Json<T>, (StatusCode, Json<ApiError>)>;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct RuntimeInfo {
    runtime: &'static str,
    version: &'static str,
    arch: &'static str,
    auth_required: bool,
    authenticated: bool,
    has_core: bool,
    tun_ready: bool,
}

fn is_effective_root() -> bool {
    #[cfg(target_os = "linux")]
    {
        if let Ok(status) = std::fs::read_to_string("/proc/self/status") {
            for line in status.lines() {
                if let Some(rest) = line.strip_prefix("Uid:") {
                    // Format: real effective saved fs
                    if let Some(euid) = rest.split_whitespace().nth(1) {
                        return euid == "0";
                    }
                }
            }
        }
        false
    }
    #[cfg(not(target_os = "linux"))]
    {
        false
    }
}

pub fn check_openwrt_tun_permission(binary: Option<&Path>) -> TunPermissionInfo {
    let tun_dev = Path::new("/dev/net/tun").exists();
    if !tun_dev {
        return TunPermissionInfo {
            ready: false,
            platform: "openwrt".to_string(),
            message: "未检测到 /dev/net/tun，请先在 OpenWrt 安装 kmod-tun 内核模块".to_string(),
            hint_command: Some("opkg update && opkg install kmod-tun".to_string()),
        };
    }
    if is_effective_root() {
        return TunPermissionInfo {
            ready: true,
            platform: "openwrt".to_string(),
            message: "OpenWrt 路由器 TUN 透明代理已就绪（root + kmod-tun）".to_string(),
            hint_command: None,
        };
    }
    // Also accept Linux capability on mihomo binary when running non-root in tests/desktop
    if let Some(bin) = binary {
        if let Ok(out) = Command::new("getcap").arg(bin).output() {
            if out.status.success() {
                let text = String::from_utf8_lossy(&out.stdout);
                if text.contains("cap_net_admin") {
                    return TunPermissionInfo {
                        ready: true,
                        platform: "openwrt".to_string(),
                        message: "Mihomo 内核已具备 CAP_NET_ADMIN，TUN 模式就绪".to_string(),
                        hint_command: None,
                    };
                }
            }
        }
    }
    TunPermissionInfo {
        ready: false,
        platform: "openwrt".to_string(),
        message: "当前服务未以 root 运行且内核无 CAP_NET_ADMIN，无法创建 TUN 虚拟网卡".to_string(),
        hint_command: Some("/etc/init.d/kaze restart".to_string()),
    }
}

fn constant_time_eq(a: &str, b: &str) -> bool {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    let max_len = ab.len().max(bb.len());
    let mut diff = ab.len() ^ bb.len();
    for i in 0..max_len {
        let x = *ab.get(i).unwrap_or(&0);
        let y = *bb.get(i).unwrap_or(&0);
        diff |= (x ^ y) as usize;
    }
    diff == 0
}

fn extract_bearer(req: &Request) -> Option<String> {
    req.headers()
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "))
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

async fn is_token_valid(state: &ServerState, token: Option<&str>) -> bool {
    if state.password.is_empty() {
        return true;
    }
    let Some(t) = token else {
        return false;
    };
    let guard = state.sessions.lock().await;
    guard.iter().any(|s| constant_time_eq(s, t))
}

async fn auth_middleware(
    State(state): State<ServerState>,
    req: Request,
    next: Next,
) -> Response {
    if req.method() == Method::OPTIONS {
        return next.run(req).await;
    }
    // Block cross-site simple form CSRF on state-changing routes even when password is empty:
    // require either a non-simple content-type/custom header or same-origin Sec-Fetch-Site.
    if !matches!(*req.method(), Method::GET | Method::HEAD) {
        let has_client_hdr = req.headers().contains_key("x-mio-client");
        let is_json = req
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .map(|s| s.to_ascii_lowercase().contains("application/json"))
            .unwrap_or(false);
        let is_cross_site = req
            .headers()
            .get("sec-fetch-site")
            .and_then(|v| v.to_str().ok())
            .map(|s| s.eq_ignore_ascii_case("cross-site"))
            .unwrap_or(false);
        if is_cross_site || (!has_client_hdr && !is_json && state.password.is_empty()) {
            return err_resp(StatusCode::FORBIDDEN, "拒绝跨站或非法来源请求").into_response();
        }
    }
    if state.password.is_empty() {
        return next.run(req).await;
    }
    let token = extract_bearer(&req);
    if is_token_valid(&state, token.as_deref()).await {
        return next.run(req).await;
    }
    err_resp(StatusCode::UNAUTHORIZED, "需要登录访问密码").into_response()
}

async fn snapshot(state: &ServerState) -> AppStateSnapshot {
    let cfg = state.config.lock().await.clone();
    let bin = MihomoManager::find_binary();
    let tun_perm = check_openwrt_tun_permission(bin.as_deref());
    let core = state.core.status(&cfg, tun_perm).await;
    AppStateSnapshot { config: cfg, core }
}

async fn rollback_app_config(state: &ServerState, prev_cfg: AppConfig) {
    {
        let mut guard = state.config.lock().await;
        *guard = prev_cfg.clone();
        let _ = store::save_config(&guard);
    }
    let _ = config_gen::write_mihomo_config(&prev_cfg);
}

// ---------- Public Auth & Runtime Endpoints ----------

async fn get_runtime(State(state): State<ServerState>, req: Request) -> Json<RuntimeInfo> {
    let token = extract_bearer(&req);
    let authenticated = is_token_valid(&state, token.as_deref()).await;
    let bin = MihomoManager::find_binary();
    let tun_ready = check_openwrt_tun_permission(bin.as_deref()).ready;
    Json(RuntimeInfo {
        runtime: "openwrt",
        version: env!("CARGO_PKG_VERSION"),
        arch: std::env::consts::ARCH,
        auth_required: !state.password.is_empty(),
        authenticated,
        has_core: bin.is_some(),
        tun_ready,
    })
}

#[derive(Deserialize)]
struct LoginReq {
    password: String,
}

#[derive(Serialize)]
struct LoginResp {
    token: String,
}

async fn post_login(
    State(state): State<ServerState>,
    Json(body): Json<LoginReq>,
) -> ApiResult<LoginResp> {
    if state.password.is_empty() {
        return Ok(Json(LoginResp {
            token: "openwrt-no-auth".to_string(),
        }));
    }
    let now = std::time::Instant::now();
    {
        let mut fails = state.failed_logins.lock().await;
        while fails
            .front()
            .map(|t| now.duration_since(*t).as_secs() >= LOGIN_WINDOW_SECS)
            .unwrap_or(false)
        {
            fails.pop_front();
        }
        if fails.len() >= LOGIN_MAX_FAILURES {
            return Err(err_resp(
                StatusCode::TOO_MANY_REQUESTS,
                "密码错误次数过多，请 1 分钟后再试",
            ));
        }
    }
    if !constant_time_eq(body.password.trim(), state.password.as_str()) {
        state.failed_logins.lock().await.push_back(now);
        return Err(err_resp(StatusCode::UNAUTHORIZED, "管理密码不正确"));
    }
    state.failed_logins.lock().await.clear();
    let token = format!(
        "kaze-{}{}",
        Uuid::new_v4().simple(),
        Uuid::new_v4().simple()
    );
    let mut guard = state.sessions.lock().await;
    if guard.len() >= MAX_SESSIONS {
        guard.pop_front();
    }
    guard.push_back(token.clone());
    Ok(Json(LoginResp { token }))
}

async fn post_logout(State(state): State<ServerState>, req: Request) -> Json<serde_json::Value> {
    if let Some(tok) = extract_bearer(&req) {
        let mut guard = state.sessions.lock().await;
        guard.retain(|s| !constant_time_eq(s, &tok));
    }
    Json(serde_json::json!({ "ok": true }))
}

// ---------- Core & Settings ----------

async fn get_state(State(state): State<ServerState>) -> ApiResult<AppStateSnapshot> {
    Ok(Json(snapshot(&state).await))
}

async fn start_core(State(state): State<ServerState>) -> ApiResult<AppStateSnapshot> {
    let cfg = state.config.lock().await.clone();
    state
        .core
        .start(&cfg)
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Json(snapshot(&state).await))
}

async fn stop_core(State(state): State<ServerState>) -> ApiResult<AppStateSnapshot> {
    state
        .core
        .stop()
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Json(snapshot(&state).await))
}

async fn restart_core(State(state): State<ServerState>) -> ApiResult<AppStateSnapshot> {
    let cfg = state.config.lock().await.clone();
    state
        .core
        .restart(&cfg)
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Json(snapshot(&state).await))
}

async fn clear_cache(State(state): State<ServerState>) -> ApiResult<AppStateSnapshot> {
    let cfg = state.config.lock().await.clone();
    let _ = state.core.close_all_connections(&cfg).await;
    state
        .core
        .stop()
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    store::clear_runtime_cache()
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    state
        .core
        .push_log("info", "已清除 Fake-IP 与规则缓存，正在重建内核会话")
        .await;
    state
        .core
        .start(&cfg)
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Json(snapshot(&state).await))
}

#[derive(Deserialize)]
struct ModeReq {
    mode: String,
}

async fn set_mode(
    State(state): State<ServerState>,
    Json(req): Json<ModeReq>,
) -> ApiResult<AppStateSnapshot> {
    let normalized = match req.mode.as_str() {
        "global" => "global",
        "direct" => "direct",
        _ => "rule",
    }
    .to_string();

    let cfg = {
        let mut guard = state.config.lock().await;
        guard.settings.mode = normalized.clone();
        store::save_config(&guard)
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        guard.clone()
    };

    let _ = config_gen::write_mihomo_config(&cfg);
    state
        .core
        .patch_mode(&cfg, &normalized)
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    if cfg.settings.auto_close_connections {
        let _ = state.core.close_all_connections(&cfg).await;
    }
    Ok(Json(snapshot(&state).await))
}

#[derive(Deserialize)]
struct EnableReq {
    enable: bool,
}

async fn toggle_tun(
    State(state): State<ServerState>,
    Json(req): Json<EnableReq>,
) -> ApiResult<AppStateSnapshot> {
    if req.enable {
        let bin = MihomoManager::find_binary();
        let perm = check_openwrt_tun_permission(bin.as_deref());
        if !perm.ready {
            return Err(err_resp(StatusCode::BAD_REQUEST, perm.message));
        }
    }

    let cfg = {
        let mut guard = state.config.lock().await;
        guard.settings.enable_tun = req.enable;
        store::save_config(&guard)
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        guard.clone()
    };

    let (running, _) = state.core.is_running().await;
    if running {
        if let Err(err) = state.core.restart(&cfg).await {
            let rollback = {
                let mut guard = state.config.lock().await;
                guard.settings.enable_tun = !req.enable;
                let _ = store::save_config(&guard);
                guard.clone()
            };
            let _ = state.core.start(&rollback).await;
            return Err(err_resp(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("切换 TUN 失败，已自动回滚: {}", err),
            ));
        }
    } else {
        let _ = config_gen::write_mihomo_config(&cfg);
    }
    Ok(Json(snapshot(&state).await))
}

async fn update_settings(
    State(state): State<ServerState>,
    Json(mut settings): Json<AppSettings>,
) -> ApiResult<AppStateSnapshot> {
    if settings.enable_tun {
        let bin = MihomoManager::find_binary();
        let perm = check_openwrt_tun_permission(bin.as_deref());
        if !perm.ready {
            return Err(err_resp(StatusCode::BAD_REQUEST, perm.message));
        }
    }
    let (prev_cfg, old, new_cfg) = {
        let mut guard = state.config.lock().await;
        let prev = guard.clone();
        let old = guard.settings.clone();
        if !settings.use_client_rules && settings.active_single_sub_id.is_none() {
            settings.active_single_sub_id = guard
                .subscriptions
                .iter()
                .find(|s| s.enabled)
                .or_else(|| guard.subscriptions.first())
                .map(|s| s.id.clone());
        }
        if settings.use_client_rules
            && !guard.subscriptions.is_empty()
            && guard.proxy_groups.is_empty()
        {
            guard.proxy_groups = models::default_proxy_groups();
        }
        guard.settings = settings;
        store::save_config(&guard)
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        (prev, old, guard.clone())
    };

    let needs_restart = old.mixed_port != new_cfg.settings.mixed_port
        || old.controller_port != new_cfg.settings.controller_port
        || old.controller_secret != new_cfg.settings.controller_secret
        || old.enable_tun != new_cfg.settings.enable_tun
        || old.tun_stack != new_cfg.settings.tun_stack
        || old.dns_fake_ip != new_cfg.settings.dns_fake_ip;

    let core_config_changed = needs_restart
        || old.mode != new_cfg.settings.mode
        || old.allow_lan != new_cfg.settings.allow_lan
        || old.ipv6 != new_cfg.settings.ipv6
        || old.test_url != new_cfg.settings.test_url
        || old.use_client_rules != new_cfg.settings.use_client_rules
        || old.active_single_sub_id != new_cfg.settings.active_single_sub_id
        || old.log_level != new_cfg.settings.log_level
        || old.bypass_domains != new_cfg.settings.bypass_domains;

    let route_policy_changed = old.use_client_rules != new_cfg.settings.use_client_rules
        || old.active_single_sub_id != new_cfg.settings.active_single_sub_id
        || old.mode != new_cfg.settings.mode;

    let (running, _) = state.core.is_running().await;
    if core_config_changed {
        if running {
            if needs_restart {
                if let Err(e) = state.core.restart(&new_cfg).await {
                    rollback_app_config(&state, prev_cfg.clone()).await;
                    let _ = state.core.start(&prev_cfg).await;
                    return Err(err_resp(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        format!("应用设置失败，已自动回滚: {}", e),
                    ));
                }
            } else if let Err(e) = state.core.reload_config(&new_cfg).await {
                rollback_app_config(&state, prev_cfg).await;
                return Err(err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()));
            } else if route_policy_changed && new_cfg.settings.auto_close_connections {
                let _ = state.core.close_all_connections(&new_cfg).await;
            }
        } else {
            let _ = config_gen::write_mihomo_config(&new_cfg);
        }
    }

    Ok(Json(snapshot(&state).await))
}

// ---------- Subscriptions ----------

#[derive(Deserialize)]
struct ImportUrlReq {
    url: String,
    name: Option<String>,
}

async fn import_url_subscription(
    State(state): State<ServerState>,
    Json(req): Json<ImportUrlReq>,
) -> ApiResult<AppStateSnapshot> {
    let trimmed = req.url.trim().to_string();
    if trimmed.is_empty() || (!trimmed.starts_with("http://") && !trimmed.starts_with("https://")) {
        return Err(err_resp(
            StatusCode::BAD_REQUEST,
            "请输入有效的 http:// 或 https:// 订阅链接",
        ));
    }

    let (running, _) = state.core.is_running().await;
    let proxy_port = if running {
        Some(state.config.lock().await.settings.mixed_port)
    } else {
        None
    };
    let meta = sub_fetch::fetch_remote_subscription_meta(&trimmed, proxy_port).await;

    let derived_name = req
        .name
        .filter(|n| !n.trim().is_empty())
        .or(meta.name)
        .unwrap_or_else(|| {
            trimmed
                .split("//")
                .nth(1)
                .and_then(|s| s.split('/').next())
                .unwrap_or("新订阅")
                .to_string()
        });

    let sub_id = format!("sub-{}", &Uuid::new_v4().to_string()[..8]);
    if let Some(ref yaml_body) = meta.body {
        let _ = store::write_uploaded_provider_content(&sub_id, yaml_body);
    }

    let sub = Subscription {
        id: sub_id.clone(),
        name: derived_name,
        kind: "http".to_string(),
        url: trimmed,
        role: "primary".to_string(),
        enabled: true,
        interval: 86400,
        prefix: String::new(),
        updated_at: Some(Local::now().format("%Y-%m-%d %H:%M").to_string()),
        traffic_info: meta.traffic_info,
    };

    let cfg = {
        let mut guard = state.config.lock().await;
        if !guard.settings.use_client_rules {
            guard.settings.active_single_sub_id = Some(sub_id.clone());
        } else if guard.proxy_groups.is_empty() {
            guard.proxy_groups = models::default_proxy_groups();
        }
        guard.subscriptions.push(sub);
        store::save_config(&guard)
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        guard.clone()
    };

    let _ = state.core.reload_config(&cfg).await;
    Ok(Json(snapshot(&state).await))
}

async fn save_subscription(
    State(state): State<ServerState>,
    Json(mut sub): Json<Subscription>,
) -> ApiResult<AppStateSnapshot> {
    if sub.name.trim().is_empty() || sub.url.trim().is_empty() {
        return Err(err_resp(StatusCode::BAD_REQUEST, "订阅名称和地址不能为空"));
    }
    if sub.id.trim().is_empty() {
        sub.id = format!("sub-{}", &Uuid::new_v4().to_string()[..8]);
    }
    store::validate_sub_id(&sub.id)
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e.to_string()))?;
    if sub.kind == "file" {
        // Security: OpenWrt API never allows importing arbitrary host filesystem paths
        sub.url = updater::sanitize_filename(sub.url.trim());
        if !store::provider_file_path(&sub.id).is_file() {
            return Err(err_resp(
                StatusCode::BAD_REQUEST,
                "请通过「上传本地配置」接口上传 YAML 内容",
            ));
        }
    } else if !sub.url.trim().starts_with("http://") && !sub.url.trim().starts_with("https://") {
        return Err(err_resp(
            StatusCode::BAD_REQUEST,
            "远程订阅地址必须以 http:// 或 https:// 开头",
        ));
    }
    sub.updated_at = Some(Local::now().format("%Y-%m-%d %H:%M").to_string());

    let (prev_cfg, cfg) = {
        let mut guard = state.config.lock().await;
        let prev = guard.clone();
        if let Some(existing) = guard.subscriptions.iter_mut().find(|s| s.id == sub.id) {
            *existing = sub;
        } else {
            guard.subscriptions.push(sub);
        }
        if guard.settings.use_client_rules
            && guard.subscriptions.iter().any(|s| s.enabled)
            && guard.proxy_groups.is_empty()
        {
            guard.proxy_groups = models::default_proxy_groups();
        }
        store::save_config(&guard)
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        (prev, guard.clone())
    };

    if let Err(e) = state.core.reload_config(&cfg).await {
        rollback_app_config(&state, prev_cfg).await;
        return Err(err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()));
    }
    Ok(Json(snapshot(&state).await))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UploadSubReq {
    id: String,
    name: String,
    filename: String,
    content: String,
    role: String,
    prefix: String,
    enable_now: bool,
}

async fn save_uploaded_subscription(
    State(state): State<ServerState>,
    Json(req): Json<UploadSubReq>,
) -> ApiResult<AppStateSnapshot> {
    if req.name.trim().is_empty() {
        return Err(err_resp(StatusCode::BAD_REQUEST, "配置显示名称不能为空"));
    }
    if req.content.trim().is_empty() {
        return Err(err_resp(StatusCode::BAD_REQUEST, "上传的订阅文件内容为空"));
    }
    serde_yaml::from_str::<serde_yaml::Value>(&req.content)
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, format!("订阅 YAML 语法无效: {}", e)))?;

    let sub_id = if req.id.trim().is_empty() {
        format!("sub-{}", &Uuid::new_v4().to_string()[..8])
    } else {
        req.id
    };
    store::validate_sub_id(&sub_id)
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e.to_string()))?;

    let prev_yaml = store::read_provider_content(&sub_id);
    let had_prev_file = store::provider_file_path(&sub_id).is_file();
    store::write_uploaded_provider_content(&sub_id, &req.content)
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let sub = Subscription {
        id: sub_id.clone(),
        name: req.name.trim().to_string(),
        kind: "file".to_string(),
        url: if req.filename.trim().is_empty() {
            format!("{}.yaml", sub_id)
        } else {
            updater::sanitize_filename(req.filename.trim())
        },
        role: if req.role == "backup" {
            "backup".to_string()
        } else {
            "primary".to_string()
        },
        enabled: req.enable_now,
        interval: 86400,
        prefix: req.prefix,
        updated_at: Some(Local::now().format("%Y-%m-%d %H:%M").to_string()),
        traffic_info: sub_fetch::extract_traffic_info_from_yaml(&req.content),
    };

    let (prev_cfg, cfg) = {
        let mut guard = state.config.lock().await;
        let prev = guard.clone();
        if req.enable_now && !guard.settings.use_client_rules {
            guard.settings.active_single_sub_id = Some(sub_id.clone());
        } else if req.enable_now && guard.settings.use_client_rules && guard.proxy_groups.is_empty()
        {
            guard.proxy_groups = models::default_proxy_groups();
        }
        if let Some(existing) = guard.subscriptions.iter_mut().find(|s| s.id == sub.id) {
            *existing = sub;
        } else {
            guard.subscriptions.push(sub);
        }
        if guard.settings.use_client_rules
            && guard.subscriptions.iter().any(|s| s.enabled)
            && guard.proxy_groups.is_empty()
        {
            guard.proxy_groups = models::default_proxy_groups();
        }
        store::save_config(&guard)
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        (prev, guard.clone())
    };

    if let Err(e) = state.core.reload_config(&cfg).await {
        if had_prev_file {
            let _ = store::write_uploaded_provider_content(&sub_id, &prev_yaml);
        } else {
            let _ = std::fs::remove_file(store::provider_file_path(&sub_id));
        }
        rollback_app_config(&state, prev_cfg).await;
        return Err(err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()));
    }
    Ok(Json(snapshot(&state).await))
}

async fn get_subscription_yaml(
    State(state): State<ServerState>,
    AxumPath(id): AxumPath<String>,
) -> ApiResult<SubscriptionYamlPayload> {
    store::validate_sub_id(&id).map_err(|e| err_resp(StatusCode::BAD_REQUEST, e.to_string()))?;
    let sub = {
        let guard = state.config.lock().await;
        guard
            .subscriptions
            .iter()
            .find(|s| s.id == id)
            .cloned()
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "未找到该订阅"))?
    };
    let path = store::provider_file_path(&id);
    let content = store::read_provider_content(&id);
    let size_bytes = content.len();
    Ok(Json(SubscriptionYamlPayload {
        subscription: sub,
        file_path: path.display().to_string(),
        content,
        size_bytes,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveSubYamlReq {
    name: String,
    url: String,
    interval: u64,
    yaml_content: String,
}

async fn save_subscription_yaml(
    State(state): State<ServerState>,
    AxumPath(id): AxumPath<String>,
    Json(req): Json<SaveSubYamlReq>,
) -> ApiResult<AppStateSnapshot> {
    store::validate_sub_id(&id).map_err(|e| err_resp(StatusCode::BAD_REQUEST, e.to_string()))?;
    if req.name.trim().is_empty() {
        return Err(err_resp(StatusCode::BAD_REQUEST, "订阅名称不能为空"));
    }
    if !req.yaml_content.trim().is_empty() {
        serde_yaml::from_str::<serde_yaml::Value>(&req.yaml_content)
            .map_err(|e| err_resp(StatusCode::BAD_REQUEST, format!("YAML 语法校验失败: {}", e)))?;
    }

    let prev_yaml = store::read_provider_content(&id);
    let (prev_cfg, cfg) = {
        let mut guard = state.config.lock().await;
        let prev = guard.clone();
        let Some(sub) = guard.subscriptions.iter_mut().find(|s| s.id == id) else {
            return Err(err_resp(StatusCode::NOT_FOUND, "未找到对应的订阅记录"));
        };
        if !req.yaml_content.trim().is_empty() {
            store::write_uploaded_provider_content(&id, &req.yaml_content)
                .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
            if let Some(parsed) = sub_fetch::extract_traffic_info_from_yaml(&req.yaml_content) {
                sub.traffic_info = Some(parsed);
            }
        }
        sub.name = req.name.trim().to_string();
        if sub.kind == "http" && !req.url.trim().is_empty() {
            sub.url = req.url.trim().to_string();
        }
        sub.interval = req.interval;
        if sub.kind == "file" {
        // Security: OpenWrt API never allows importing arbitrary host filesystem paths
        sub.url = updater::sanitize_filename(sub.url.trim());
        if !store::provider_file_path(&sub.id).is_file() {
            return Err(err_resp(
                StatusCode::BAD_REQUEST,
                "请通过「上传本地配置」接口上传 YAML 内容",
            ));
        }
    } else if !sub.url.trim().starts_with("http://") && !sub.url.trim().starts_with("https://") {
        return Err(err_resp(
            StatusCode::BAD_REQUEST,
            "远程订阅地址必须以 http:// 或 https:// 开头",
        ));
    }
    sub.updated_at = Some(Local::now().format("%Y-%m-%d %H:%M").to_string());
        store::save_config(&guard)
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        (prev, guard.clone())
    };

    if let Err(e) = state.core.reload_config(&cfg).await {
        if !req.yaml_content.trim().is_empty() {
            let _ = store::write_uploaded_provider_content(&id, &prev_yaml);
        }
        rollback_app_config(&state, prev_cfg).await;
        return Err(err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()));
    }
    if !req.yaml_content.trim().is_empty() && cfg.settings.auto_close_connections {
        let _ = state.core.close_all_connections(&cfg).await;
    }
    Ok(Json(snapshot(&state).await))
}

async fn activate_single_subscription(
    State(state): State<ServerState>,
    AxumPath(id): AxumPath<String>,
) -> ApiResult<AppStateSnapshot> {
    store::validate_sub_id(&id).map_err(|e| err_resp(StatusCode::BAD_REQUEST, e.to_string()))?;
    let cfg = {
        let mut guard = state.config.lock().await;
        if !guard.subscriptions.iter().any(|s| s.id == id) {
            return Err(err_resp(StatusCode::NOT_FOUND, "未找到对应的订阅记录"));
        }
        guard.settings.active_single_sub_id = Some(id);
        store::save_config(&guard)
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        guard.clone()
    };

    state
        .core
        .reload_config(&cfg)
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    if cfg.settings.auto_close_connections {
        let _ = state.core.close_all_connections(&cfg).await;
    }
    Ok(Json(snapshot(&state).await))
}

async fn inspect_subscription_config(
    AxumPath(id): AxumPath<String>,
) -> ApiResult<SubscriptionInspection> {
    store::validate_sub_id(&id).map_err(|e| err_resp(StatusCode::BAD_REQUEST, e.to_string()))?;
    Ok(Json(config_gen::inspect_subscription_yaml(&id)))
}

async fn delete_subscription(
    State(state): State<ServerState>,
    AxumPath(id): AxumPath<String>,
) -> ApiResult<AppStateSnapshot> {
    store::validate_sub_id(&id).map_err(|e| err_resp(StatusCode::BAD_REQUEST, e.to_string()))?;
    let (removed, cfg) = {
        let mut guard = state.config.lock().await;
        let before = guard.subscriptions.len();
        guard.subscriptions.retain(|s| s.id != id);
        let removed = guard.subscriptions.len() < before;
        if guard.settings.active_single_sub_id.as_deref() == Some(id.as_str()) {
            guard.settings.active_single_sub_id =
                guard.subscriptions.first().map(|s| s.id.clone());
        }
        for grp in &mut guard.proxy_groups {
            grp.subscription_ids.retain(|sid| sid != &id);
        }
        if guard.subscriptions.is_empty()
            && guard
                .proxy_groups
                .iter()
                .all(|g| models::is_builtin_group_id(&g.id))
        {
            guard.proxy_groups.clear();
        }
        store::save_config(&guard)
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        (removed, guard.clone())
    };

    if removed {
        let cached = store::provider_file_path(&id);
        if cached.exists() {
            let _ = std::fs::remove_file(cached);
        }
    }

    let _ = state.core.reload_config(&cfg).await;
    if removed && cfg.settings.auto_close_connections {
        let _ = state.core.close_all_connections(&cfg).await;
    }
    Ok(Json(snapshot(&state).await))
}

#[derive(Deserialize)]
struct ToggleReq {
    enabled: bool,
}

async fn toggle_subscription(
    State(state): State<ServerState>,
    AxumPath(id): AxumPath<String>,
    Json(req): Json<ToggleReq>,
) -> ApiResult<AppStateSnapshot> {
    let cfg = {
        let mut guard = state.config.lock().await;
        if let Some(sub) = guard.subscriptions.iter_mut().find(|s| s.id == id) {
            sub.enabled = req.enabled;
        }
        if req.enabled && guard.settings.use_client_rules && guard.proxy_groups.is_empty() {
            guard.proxy_groups = models::default_proxy_groups();
        }
        store::save_config(&guard)
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        guard.clone()
    };

    let _ = state.core.reload_config(&cfg).await;
    if !req.enabled && cfg.settings.auto_close_connections {
        let _ = state.core.close_all_connections(&cfg).await;
    }
    Ok(Json(snapshot(&state).await))
}

async fn refresh_single_http_sub_inner(
    state: &ServerState,
    sub_id: &str,
) -> Result<bool, (StatusCode, Json<ApiError>)> {
    store::validate_sub_id(sub_id).map_err(|e| err_resp(StatusCode::BAD_REQUEST, e.to_string()))?;
    let (sub, proxy_port) = {
        let cfg = state.config.lock().await;
        let sub = cfg
            .subscriptions
            .iter()
            .find(|s| s.id == sub_id)
            .cloned()
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "未找到该订阅"))?;
        let (running, _) = state.core.is_running().await;
        let port = if running {
            Some(cfg.settings.mixed_port)
        } else {
            None
        };
        (sub, port)
    };
    if sub.kind != "http" {
        return Ok(false);
    }

    let meta = sub_fetch::fetch_remote_subscription_meta(&sub.url, proxy_port).await;
    let Some(yaml_text) = meta.body else {
        return Err(err_resp(
            StatusCode::BAD_GATEWAY,
            format!("拉取订阅「{}」失败，请检查链接或网络", sub.name),
        ));
    };
    store::write_uploaded_provider_content(&sub.id, &yaml_text)
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let now = Local::now().format("%Y-%m-%d %H:%M").to_string();
    let cfg = {
        let mut guard = state.config.lock().await;
        if let Some(item) = guard.subscriptions.iter_mut().find(|s| s.id == sub.id) {
            item.updated_at = Some(now);
            if meta.traffic_info.is_some() {
                item.traffic_info = meta.traffic_info;
            }
        }
        let _ = store::save_config(&guard);
        guard.clone()
    };

    let _ = state.core.reload_config(&cfg).await;
    if cfg.settings.use_client_rules {
        let _ = state.core.refresh_single_provider(&cfg, &sub.id).await;
    }
    Ok(true)
}

async fn refresh_subscription(
    State(state): State<ServerState>,
    AxumPath(id): AxumPath<String>,
) -> ApiResult<AppStateSnapshot> {
    refresh_single_http_sub_inner(&state, &id).await?;
    Ok(Json(snapshot(&state).await))
}

async fn refresh_providers(State(state): State<ServerState>) -> ApiResult<usize> {
    let cfg = state.config.lock().await.clone();
    if !cfg.settings.use_client_rules {
        let active_id = cfg
            .settings
            .active_single_sub_id
            .clone()
            .or_else(|| cfg.subscriptions.iter().find(|s| s.enabled).map(|s| s.id.clone()))
            .or_else(|| cfg.subscriptions.first().map(|s| s.id.clone()));
        if let Some(sid) = active_id {
            if refresh_single_http_sub_inner(&state, &sid).await? {
                return Ok(Json(1));
            }
        }
        return Ok(Json(0));
    }

    let count = state
        .core
        .refresh_providers(&cfg)
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    if count > 0 {
        let now = Local::now().format("%Y-%m-%d %H:%M").to_string();
        let live_infos = state
            .core
            .get_proxies(&cfg)
            .await
            .map(|o| o.subscription_infos)
            .unwrap_or_default();
        let next_cfg = {
            let mut guard = state.config.lock().await;
            for sub in guard.subscriptions.iter_mut().filter(|s| s.enabled) {
                sub.updated_at = Some(now.clone());
                if let Some(info) = live_infos.get(&sub.id) {
                    sub.traffic_info = Some(info.clone());
                }
            }
            let _ = store::save_config(&guard);
            guard.clone()
        };
        let _ = state.core.reload_config(&next_cfg).await;
    }
    Ok(Json(count))
}

// ---------- Proxy Groups & Rules ----------

async fn save_proxy_group(
    State(state): State<ServerState>,
    Json(mut group): Json<CustomProxyGroup>,
) -> ApiResult<AppStateSnapshot> {
    if group.name.trim().is_empty() {
        return Err(err_resp(StatusCode::BAD_REQUEST, "分组名称不能为空"));
    }
    group.name = group.name.trim().to_string();
    let upper = group.name.to_uppercase();
    if matches!(
        upper.as_str(),
        "DIRECT" | "REJECT" | "REJECT-DROP" | "PASS" | "COMPATIBLE" | "GLOBAL"
    ) || matches!(group.name.as_str(), "主力自动" | "备用自动")
    {
        return Err(err_resp(
            StatusCode::BAD_REQUEST,
            format!("「{}」为内核保留名称，请换一个分组名", group.name),
        ));
    }
    if group.id.trim().is_empty() {
        group.id = format!("grp-{}", &Uuid::new_v4().to_string()[..8]);
    }
    if !group.filter.trim().is_empty() {
        regex::Regex::new(group.filter.trim()).map_err(|e| {
            err_resp(
                StatusCode::BAD_REQUEST,
                format!("节点过滤正则表达式语法无效: {}", e),
            )
        })?;
    }

    let (prev_cfg, cfg, edited_old_name) = {
        let mut guard = state.config.lock().await;
        let prev = guard.clone();
        if guard
            .proxy_groups
            .iter()
            .any(|g| g.id != group.id && g.name == group.name)
        {
            return Err(err_resp(
                StatusCode::BAD_REQUEST,
                format!("代理分组「{}」已存在，请使用不同名称", group.name),
            ));
        }
        let mut old_name_opt = None;
        if let Some(existing) = guard.proxy_groups.iter_mut().find(|g| g.id == group.id) {
            let old_name = existing.name.clone();
            old_name_opt = Some(old_name.clone());
            *existing = group.clone();
            if old_name != group.name {
                for r in &mut guard.rules {
                    if r.action == old_name {
                        r.action = group.name.clone();
                    }
                }
            }
        } else {
            guard.proxy_groups.push(group);
        }
        store::save_config(&guard)
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        (prev, guard.clone(), old_name_opt)
    };

    if let Err(e) = state.core.reload_config(&cfg).await {
        rollback_app_config(&state, prev_cfg).await;
        return Err(err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()));
    }
    if let Some(old_name) = edited_old_name {
        if cfg.settings.auto_close_connections {
            let _ = state.core.close_connections_by_group(&cfg, &old_name).await;
        }
    }
    Ok(Json(snapshot(&state).await))
}

#[derive(Deserialize)]
struct ReorderIdsReq {
    ids: Vec<String>,
}

async fn reorder_proxy_groups(
    State(state): State<ServerState>,
    Json(req): Json<ReorderIdsReq>,
) -> ApiResult<AppStateSnapshot> {
    let cfg = {
        let mut guard = state.config.lock().await;
        let mut reordered = Vec::with_capacity(guard.proxy_groups.len());
        for id in &req.ids {
            if let Some(pos) = guard.proxy_groups.iter().position(|g| &g.id == id) {
                reordered.push(guard.proxy_groups.remove(pos));
            }
        }
        reordered.extend(guard.proxy_groups.drain(..));
        guard.proxy_groups = reordered;
        store::save_config(&guard)
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        guard.clone()
    };
    let _ = state.core.reload_config(&cfg).await;
    Ok(Json(snapshot(&state).await))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReorderSingleReq {
    sub_id: String,
    names: Vec<String>,
}

async fn reorder_single_sub_groups(
    State(state): State<ServerState>,
    Json(req): Json<ReorderSingleReq>,
) -> ApiResult<AppStateSnapshot> {
    {
        let mut guard = state.config.lock().await;
        guard
            .settings
            .single_sub_group_orders
            .insert(req.sub_id, req.names);
        store::save_config(&guard)
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    }
    Ok(Json(snapshot(&state).await))
}

async fn delete_proxy_group(
    State(state): State<ServerState>,
    AxumPath(id): AxumPath<String>,
) -> ApiResult<AppStateSnapshot> {
    let (cfg, removed_name) = {
        let mut guard = state.config.lock().await;
        if guard.proxy_groups.len() <= 1 {
            return Err(err_resp(StatusCode::BAD_REQUEST, "至少需保留 1 个主策略分组"));
        }
        let removed_name = guard
            .proxy_groups
            .iter()
            .find(|g| g.id == id)
            .map(|g| g.name.clone());
        guard.proxy_groups.retain(|g| g.id != id);
        if let Some(ref rname) = removed_name {
            let fallback_target = guard
                .proxy_groups
                .first()
                .map(|g| g.name.clone())
                .unwrap_or_else(|| "DIRECT".to_string());
            for r in &mut guard.rules {
                if r.action == *rname {
                    r.action = fallback_target.clone();
                }
            }
        }
        store::save_config(&guard)
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        (guard.clone(), removed_name)
    };
    let _ = state.core.reload_config(&cfg).await;
    if let Some(rname) = removed_name {
        if cfg.settings.auto_close_connections {
            let _ = state.core.close_connections_by_group(&cfg, &rname).await;
        }
    }
    Ok(Json(snapshot(&state).await))
}

async fn apply_builtin_ruleset(State(state): State<ServerState>) -> ApiResult<AppStateSnapshot> {
    let cfg = {
        let mut guard = state.config.lock().await;
        if !guard.subscriptions.is_empty() {
            guard.proxy_groups = models::default_proxy_groups();
        }
        let custom_rules: Vec<CustomRule> = guard
            .rules
            .iter()
            .filter(|r| !r.id.starts_with("builtin-") && r.id != "default-cloudonward")
            .cloned()
            .collect();
        let mut next_rules = models::default_rules();
        if !custom_rules.is_empty() {
            for (offset, cr) in custom_rules.into_iter().enumerate() {
                next_rules.insert(1 + offset, cr);
            }
        }
        guard.rules = next_rules;
        store::save_config(&guard)
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        guard.clone()
    };
    let _ = state.core.reload_config(&cfg).await;
    if cfg.settings.auto_close_connections {
        let _ = state.core.close_all_connections(&cfg).await;
    }
    Ok(Json(snapshot(&state).await))
}

async fn get_rule_providers(
    State(state): State<ServerState>,
) -> ApiResult<Vec<RuleProviderItem>> {
    let cfg = state.config.lock().await.clone();
    state
        .core
        .get_rule_providers(&cfg)
        .await
        .map(Json)
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))
}

async fn update_rule_provider(
    State(state): State<ServerState>,
    AxumPath(name): AxumPath<String>,
) -> ApiResult<Vec<RuleProviderItem>> {
    let cfg = state.config.lock().await.clone();
    state
        .core
        .update_rule_provider(&cfg, &name)
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    state
        .core
        .get_rule_providers(&cfg)
        .await
        .map(Json)
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))
}

async fn save_rule(
    State(state): State<ServerState>,
    Json(mut rule): Json<CustomRule>,
) -> ApiResult<AppStateSnapshot> {
    rule.payload = rule.payload.trim().to_string();
    if rule.payload.is_empty() {
        return Err(err_resp(StatusCode::BAD_REQUEST, "匹配内容不能为空"));
    }
    if rule.payload.contains(',') || rule.payload.contains('\n') || rule.payload.contains('\r') {
        return Err(err_resp(
            StatusCode::BAD_REQUEST,
            "匹配内容不能包含逗号或换行符",
        ));
    }
    if rule.id.trim().is_empty() {
        rule.id = format!("rule-{}", &Uuid::new_v4().to_string()[..8]);
    }

    let (prev_cfg, cfg) = {
        let mut guard = state.config.lock().await;
        let prev = guard.clone();
        if let Some(existing) = guard.rules.iter_mut().find(|r| r.id == rule.id) {
            *existing = rule;
        } else {
            guard.rules.insert(0, rule);
        }
        store::save_config(&guard)
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        (prev, guard.clone())
    };

    if let Err(e) = state.core.reload_config(&cfg).await {
        rollback_app_config(&state, prev_cfg).await;
        return Err(err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()));
    }
    if cfg.settings.auto_close_connections {
        let _ = state.core.close_all_connections(&cfg).await;
    }
    Ok(Json(snapshot(&state).await))
}

async fn toggle_rule(
    State(state): State<ServerState>,
    AxumPath(id): AxumPath<String>,
    Json(req): Json<ToggleReq>,
) -> ApiResult<AppStateSnapshot> {
    let cfg = {
        let mut guard = state.config.lock().await;
        if let Some(r) = guard.rules.iter_mut().find(|r| r.id == id) {
            r.enabled = req.enabled;
        }
        store::save_config(&guard)
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        guard.clone()
    };
    let _ = state.core.reload_config(&cfg).await;
    if cfg.settings.auto_close_connections {
        let _ = state.core.close_all_connections(&cfg).await;
    }
    Ok(Json(snapshot(&state).await))
}

async fn delete_rule(
    State(state): State<ServerState>,
    AxumPath(id): AxumPath<String>,
) -> ApiResult<AppStateSnapshot> {
    let cfg = {
        let mut guard = state.config.lock().await;
        guard.rules.retain(|r| r.id != id);
        store::save_config(&guard)
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        guard.clone()
    };
    let _ = state.core.reload_config(&cfg).await;
    if cfg.settings.auto_close_connections {
        let _ = state.core.close_all_connections(&cfg).await;
    }
    Ok(Json(snapshot(&state).await))
}

// ---------- Proxies, Traffic, Connections, Logs ----------

async fn get_proxies(State(state): State<ServerState>) -> ApiResult<ProxiesOverview> {
    let cfg = state.config.lock().await.clone();
    state
        .core
        .get_proxies(&cfg)
        .await
        .map(Json)
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))
}

#[derive(Deserialize)]
struct SelectProxyReq {
    group: String,
    name: String,
}

async fn select_proxy(
    State(state): State<ServerState>,
    Json(req): Json<SelectProxyReq>,
) -> ApiResult<serde_json::Value> {
    let cfg = state.config.lock().await.clone();
    state
        .core
        .select_proxy(&cfg, &req.group, &req.name)
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    if cfg.settings.auto_close_connections {
        let _ = state
            .core
            .close_connections_by_group(&cfg, &req.group)
            .await;
    }
    Ok(Json(serde_json::json!({ "ok": true })))
}

#[derive(Deserialize)]
struct GroupReq {
    group: String,
}

async fn test_group_delay(
    State(state): State<ServerState>,
    Json(req): Json<GroupReq>,
) -> ApiResult<HashMap<String, u64>> {
    let cfg = state.config.lock().await.clone();
    state
        .core
        .test_group_delay(&cfg, &req.group)
        .await
        .map(Json)
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))
}

#[derive(Deserialize)]
struct NameReq {
    name: String,
}

async fn test_proxy_delay(
    State(state): State<ServerState>,
    Json(req): Json<NameReq>,
) -> ApiResult<Option<u64>> {
    let cfg = state.config.lock().await.clone();
    state
        .core
        .test_proxy_delay(&cfg, &req.name)
        .await
        .map(Json)
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))
}

async fn get_traffic(State(state): State<ServerState>) -> Json<TrafficSnapshot> {
    let cfg = state.config.lock().await.clone();
    Json(state.core.get_traffic_once(&cfg).await)
}

async fn get_connections(State(state): State<ServerState>) -> ApiResult<ConnectionsSnapshot> {
    let cfg = state.config.lock().await.clone();
    state
        .core
        .get_connections(&cfg)
        .await
        .map(Json)
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))
}

async fn close_connection(
    State(state): State<ServerState>,
    AxumPath(id): AxumPath<String>,
) -> ApiResult<serde_json::Value> {
    let cfg = state.config.lock().await.clone();
    state
        .core
        .close_connection(&cfg, &id)
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

async fn close_all_connections(
    State(state): State<ServerState>,
) -> ApiResult<serde_json::Value> {
    let cfg = state.config.lock().await.clone();
    state
        .core
        .close_all_connections(&cfg)
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

async fn get_logs(State(state): State<ServerState>) -> Json<Vec<LogEntry>> {
    Json(state.core.get_logs().await)
}

async fn clear_logs(State(state): State<ServerState>) -> Json<serde_json::Value> {
    state.core.clear_logs().await;
    Json(serde_json::json!({ "ok": true }))
}

async fn get_generated_yaml(State(state): State<ServerState>) -> ApiResult<serde_json::Value> {
    let cfg = state.config.lock().await.clone();
    let yaml = config_gen::generate_mihomo_yaml(&cfg, &store::runtime_dir())
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Json(serde_json::json!({ "yaml": yaml })))
}

// ---------- Updates ----------

async fn check_app_update(State(state): State<ServerState>) -> ApiResult<AppUpdateInfo> {
    let cfg = state.config.lock().await.clone();
    let (running, _) = state.core.is_running().await;
    updater::check_app_update_for_target(&cfg, running, Some("openwrt"))
        .await
        .map(Json)
        .map_err(|e| err_resp(StatusCode::BAD_GATEWAY, e.to_string()))
}

async fn check_core_update(State(state): State<ServerState>) -> ApiResult<CoreUpdateInfo> {
    let cfg = state.config.lock().await.clone();
    let bin = MihomoManager::find_binary();
    let status = state
        .core
        .status(&cfg, check_openwrt_tun_permission(bin.as_deref()))
        .await;
    let cur_ver = status.version.unwrap_or_else(|| {
        MihomoManager::find_binary()
            .and_then(|bin| Command::new(bin).arg("-v").output().ok())
            .filter(|o| o.status.success())
            .and_then(|o| String::from_utf8(o.stdout).ok())
            .and_then(|s| s.lines().next().map(|l| l.trim().to_string()))
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "v0.0.0".to_string())
    });
    updater::check_core_update(&cfg, status.running, &cur_ver)
        .await
        .map(Json)
        .map_err(|e| err_resp(StatusCode::BAD_GATEWAY, e.to_string()))
}

async fn upgrade_mihomo_core(State(state): State<ServerState>) -> ApiResult<CoreUpgradeResult> {
    let cfg = state.config.lock().await.clone();
    let (new_version, tun_needs_regrant) = updater::upgrade_mihomo_core(
        &cfg,
        &state.core,
        |p| check_openwrt_tun_permission(Some(p)).ready,
        true,
    )
    .await
    .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    if tun_needs_regrant {
        let mut guard = state.config.lock().await;
        guard.settings.enable_tun = false;
        let _ = store::save_config(&guard);
    }

    Ok(Json(CoreUpgradeResult {
        snapshot: snapshot(&state).await,
        new_version,
        tun_needs_regrant,
    }))
}

// ---------- Static Embedded SPA Handler ----------

async fn static_handler(req: Request) -> Response {
    let raw_path = req.uri().path().trim_start_matches('/');
    if raw_path.starts_with("api/") || raw_path == "api" {
        return err_resp(StatusCode::NOT_FOUND, "API 路径不存在").into_response();
    }

    let candidate = if raw_path.is_empty() {
        "index.html"
    } else {
        raw_path
    };

    if let Some(asset) = WebAssets::get(candidate) {
        let mime = mime_guess::from_path(candidate).first_or_octet_stream();
        let cache = if candidate.starts_with("assets/") {
            "public, max-age=31536000, immutable"
        } else {
            "no-cache"
        };
        return (
            [
                (header::CONTENT_TYPE, mime.as_ref().to_string()),
                (header::CACHE_CONTROL, cache.to_string()),
            ],
            asset.data.into_owned(),
        )
            .into_response();
    }

    // SPA fallback to index.html
    if let Some(index) = WebAssets::get("index.html") {
        return (
            [
                (header::CONTENT_TYPE, "text/html; charset=utf-8".to_string()),
                (header::CACHE_CONTROL, "no-cache".to_string()),
            ],
            index.data.into_owned(),
        )
            .into_response();
    }

    (StatusCode::NOT_FOUND, "Frontend dist assets missing").into_response()
}

fn build_router(state: ServerState) -> Router {
    let protected_api = Router::new()
        .route("/state", get(get_state))
        .route("/core/start", post(start_core))
        .route("/core/stop", post(stop_core))
        .route("/core/restart", post(restart_core))
        .route("/core/clear-cache", post(clear_cache))
        .route("/mode", post(set_mode))
        .route("/tun", post(toggle_tun))
        .route("/settings", post(update_settings))
        .route("/subscriptions/import-url", post(import_url_subscription))
        .route("/subscriptions/save", post(save_subscription))
        .route("/subscriptions/upload", post(save_uploaded_subscription))
        .route("/subscriptions/{id}/yaml", get(get_subscription_yaml))
        .route("/subscriptions/{id}/yaml", put(save_subscription_yaml))
        .route(
            "/subscriptions/{id}/activate",
            post(activate_single_subscription),
        )
        .route(
            "/subscriptions/{id}/inspect",
            get(inspect_subscription_config),
        )
        .route("/subscriptions/{id}", delete(delete_subscription))
        .route("/subscriptions/{id}/toggle", post(toggle_subscription))
        .route("/subscriptions/{id}/refresh", post(refresh_subscription))
        .route("/providers/refresh", post(refresh_providers))
        .route("/proxy-groups/save", post(save_proxy_group))
        .route("/proxy-groups/reorder", post(reorder_proxy_groups))
        .route(
            "/proxy-groups/reorder-single",
            post(reorder_single_sub_groups),
        )
        .route("/proxy-groups/{id}", delete(delete_proxy_group))
        .route("/rules/apply-builtin", post(apply_builtin_ruleset))
        .route("/rule-providers", get(get_rule_providers))
        .route("/rule-providers/{name}/update", post(update_rule_provider))
        .route("/rules/save", post(save_rule))
        .route("/rules/{id}/toggle", post(toggle_rule))
        .route("/rules/{id}", delete(delete_rule))
        .route("/proxies", get(get_proxies))
        .route("/proxies/select", post(select_proxy))
        .route("/proxies/test-group", post(test_group_delay))
        .route("/proxies/test-node", post(test_proxy_delay))
        .route("/traffic", get(get_traffic))
        .route("/connections", get(get_connections))
        .route("/connections/{id}", delete(close_connection))
        .route("/connections", delete(close_all_connections))
        .route("/logs", get(get_logs))
        .route("/logs", delete(clear_logs))
        .route("/generated-yaml", get(get_generated_yaml))
        .route("/updates/app", get(check_app_update))
        .route("/updates/core", get(check_core_update))
        .route("/updates/core/upgrade", post(upgrade_mihomo_core))
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            auth_middleware,
        ));

    let public_api = Router::new()
        .route("/runtime", get(get_runtime))
        .route("/auth/login", post(post_login))
        .route("/auth/logout", post(post_logout));

    Router::new()
        .nest("/api", public_api.merge(protected_api))
        .fallback(static_handler)
        .layer(RequestBodyLimitLayer::new(16 * 1024 * 1024))
        .with_state(state)
}

struct CliOpts {
    listen: String,
    data_dir: Option<String>,
    password: String,
    download_core: bool,
    no_auto_start: bool,
}

fn parse_cli_opts() -> CliOpts {
    let mut listen = std::env::var("KAZE_LISTEN").unwrap_or_else(|_| "0.0.0.0:9098".to_string());
    let mut data_dir = std::env::var("KAZE_DATA_DIR")
        .ok()
        .filter(|s| !s.trim().is_empty());
    let mut password = std::env::var("KAZE_PASSWORD").unwrap_or_default();
    let mut download_core = false;
    let mut no_auto_start = false;

    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--version" | "-V" => {
                println!("kaze-openwrt {}", env!("CARGO_PKG_VERSION"));
                std::process::exit(0);
            }
            "--help" | "-h" => {
                println!(
                    "Mio OpenWrt Server v{}\n\
                     Usage: kaze-openwrt [OPTIONS]\n\
                       --listen <HOST:PORT>   Web UI listen address (default: 0.0.0.0:9098, env KAZE_LISTEN)\n\
                       --data-dir <PATH>      Config & runtime data directory (default: /etc/kaze on OpenWrt)\n\
                       --password <PASS>      Optional Web UI login password (env KAZE_PASSWORD)\n\
                       --download-core        Download & verify matching Mihomo core binary then exit\n\
                       --no-auto-start        Do not auto-start Mihomo core on boot\n",
                    env!("CARGO_PKG_VERSION")
                );
                std::process::exit(0);
            }
            "--listen" => {
                if let Some(v) = args.next() {
                    listen = v;
                }
            }
            "--data-dir" => {
                if let Some(v) = args.next() {
                    data_dir = Some(v);
                }
            }
            "--password" => {
                if let Some(v) = args.next() {
                    password = v;
                }
            }
            "--download-core" => {
                download_core = true;
            }
            "--no-auto-start" => {
                no_auto_start = true;
            }
            _ => {}
        }
    }

    if data_dir.is_none() && Path::new("/etc/openwrt_release").exists() {
        data_dir = Some("/etc/kaze".to_string());
    }

    CliOpts {
        listen,
        data_dir,
        password,
        download_core,
        no_auto_start,
    }
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let opts = parse_cli_opts();
    if let Some(ref dir) = opts.data_dir {
        std::env::set_var("KAZE_DATA_DIR", dir);
    }

    let mut initial_cfg = store::load_config().unwrap_or_default();
    // On OpenWrt routers, default allow_lan = true on brand new configs so LAN devices can use mixed_port
    if Path::new("/etc/openwrt_release").exists() && !initial_cfg.settings.allow_lan {
        if initial_cfg.subscriptions.is_empty() {
            initial_cfg.settings.allow_lan = true;
            let _ = store::save_config(&initial_cfg);
        }
    }

    let core = Arc::new(MihomoManager::new());

    if opts.download_core {
        println!("正在从 MetaCubeX/mihomo 下载适配当前架构的 Mihomo 内核...");
        let (ver, _) = updater::upgrade_mihomo_core(
            &initial_cfg,
            &core,
            |p| check_openwrt_tun_permission(Some(p)).ready,
            false,
        )
        .await?;
        println!("Mihomo 内核 {} 安装完成: {}", ver, MihomoManager::managed_binary_path().display());
        return Ok(());
    }

    let config_arc = Arc::new(Mutex::new(initial_cfg.clone()));
    let state = ServerState {
        config: config_arc.clone(),
        core: core.clone(),
        password: Arc::new(opts.password.trim().to_string()),
        sessions: Arc::new(Mutex::new(VecDeque::with_capacity(MAX_SESSIONS))),
        failed_logins: Arc::new(Mutex::new(VecDeque::with_capacity(LOGIN_MAX_FAILURES))),
    };

    // Auto-start Mihomo core if binary is available
    if !opts.no_auto_start {
        let boot_core = core.clone();
        let boot_cfg_arc = config_arc.clone();
        tokio::spawn(async move {
            let mut boot_cfg = boot_cfg_arc.lock().await.clone();
            if let Some(bin) = MihomoManager::find_binary() {
                if boot_cfg.settings.enable_tun && !check_openwrt_tun_permission(Some(&bin)).ready {
                    boot_cfg.settings.enable_tun = false;
                    {
                        let mut g = boot_cfg_arc.lock().await;
                        g.settings.enable_tun = false;
                        let _ = store::save_config(&g);
                    }
                    boot_core
                        .push_log("warn", "当前环境未具备 TUN 权限，已自动回退为非 TUN 模式启动")
                        .await;
                }
                if let Err(e) = boot_core.start(&boot_cfg).await {
                    boot_core
                        .push_log("error", format!("自动启动 Mihomo 内核失败: {}", e))
                        .await;
                }
            } else {
                boot_core
                    .push_log(
                        "warn",
                        "尚未检测到 Mihomo 内核二进制文件，请在「设置 → 检查内核更新」中一键在线下载安装",
                    )
                    .await;
            }
        });
    }

    let addr: SocketAddr = opts.listen.parse()?;
    let app = build_router(state.clone());
    println!(
        "Mio OpenWrt Web UI v{} listening on http://{} (data: {})",
        env!("CARGO_PKG_VERSION"),
        addr,
        store::app_data_dir().display()
    );

    let listener = tokio::net::TcpListener::bind(addr).await?;
    let shutdown_core = core.clone();
    axum::serve(listener, app)
        .with_graceful_shutdown(async move {
            let ctrl_c = async {
                let _ = tokio::signal::ctrl_c().await;
            };
            #[cfg(unix)]
            let terminate = async {
                if let Ok(mut sig) =
                    tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
                {
                    sig.recv().await;
                }
            };
            #[cfg(not(unix))]
            let terminate = std::future::pending::<()>();

            tokio::select! {
                _ = ctrl_c => {},
                _ = terminate => {},
            }
            let _ = shutdown_core.stop().await;
        })
        .await?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn constant_time_compare_works() {
        assert!(constant_time_eq("secret123", "secret123"));
        assert!(!constant_time_eq("secret123", "secret124"));
        assert!(!constant_time_eq("short", "longer-string"));
    }

    #[tokio::test]
    async fn runtime_and_auth_endpoints_work_end_to_end() {
        let tmp = std::env::temp_dir().join(format!("kaze-owrt-test-{}", Uuid::new_v4()));
        std::env::set_var("KAZE_DATA_DIR", &tmp);

        let state = ServerState {
            config: Arc::new(Mutex::new(AppConfig::default())),
            core: Arc::new(MihomoManager::new()),
            password: Arc::new("admin-pass-42".to_string()),
            sessions: Arc::new(Mutex::new(VecDeque::new())),
            failed_logins: Arc::new(Mutex::new(VecDeque::new())),
        };
        let app = build_router(state);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let srv = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let base = format!("http://{}", addr);

        // 1. /api/runtime is public and reports authRequired=true
        let rt: serde_json::Value = client
            .get(format!("{}/api/runtime", base))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(rt["runtime"], "openwrt");
        assert_eq!(rt["authRequired"], true);
        assert_eq!(rt["authenticated"], false);

        // 2. /api/state rejects unauthenticated request with 401
        let unauth = client
            .get(format!("{}/api/state", base))
            .send()
            .await
            .unwrap();
        assert_eq!(unauth.status(), reqwest::StatusCode::UNAUTHORIZED);

        // 3. Wrong password returns 401
        let bad_login = client
            .post(format!("{}/api/auth/login", base))
            .json(&serde_json::json!({ "password": "wrong" }))
            .send()
            .await
            .unwrap();
        assert_eq!(bad_login.status(), reqwest::StatusCode::UNAUTHORIZED);

        // 4. Correct password returns token and unlocks /api/state
        let login_res: serde_json::Value = client
            .post(format!("{}/api/auth/login", base))
            .json(&serde_json::json!({ "password": "admin-pass-42" }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        let token = login_res["token"].as_str().unwrap().to_string();
        let state_res = client
            .get(format!("{}/api/state", base))
            .header("Authorization", format!("Bearer {}", token))
            .send()
            .await
            .unwrap();
        assert_eq!(state_res.status(), reqwest::StatusCode::OK);

        // 5. Static SPA root returns HTML
        let root_res = client.get(format!("{}/", base)).send().await.unwrap();
        assert_eq!(root_res.status(), reqwest::StatusCode::OK);
        let ct = root_res
            .headers()
            .get("content-type")
            .unwrap()
            .to_str()
            .unwrap();
        assert!(ct.contains("text/html"));

        srv.abort();
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
