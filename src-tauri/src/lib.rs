mod autostart;
mod config_gen;
mod mihomo;
mod models;
mod store;
mod sysproxy;
mod updater;

use chrono::Local;
use mihomo::MihomoManager;
use models::{
    AppConfig, AppSettings, AppStateSnapshot, AppUpdateInfo, ConnectionsSnapshot, CoreUpdateInfo,
    CoreUpgradeResult, CustomProxyGroup, CustomRule, DownloadedUpdateResult, LogEntry,
    ProxiesOverview, Subscription, SubscriptionInspection, SubscriptionYamlPayload,
    TrafficSnapshot,
};
use std::collections::HashMap;
use std::path::Path;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager, RunEvent, State, WindowEvent, Wry};
use tokio::sync::Mutex;
use uuid::Uuid;

pub struct TrayControls {
    pub tray: TrayIcon<Wry>,
    pub mode_rule: CheckMenuItem<Wry>,
    pub mode_global: CheckMenuItem<Wry>,
    pub mode_direct: CheckMenuItem<Wry>,
    pub sys_proxy: CheckMenuItem<Wry>,
    pub tun_mode: CheckMenuItem<Wry>,
}

pub struct AppState {
    pub config: Arc<Mutex<AppConfig>>,
    pub core: Arc<MihomoManager>,
    pub tray: Arc<Mutex<Option<TrayControls>>>,
    pub skip_exit_cleanup: Arc<AtomicBool>,
}

async fn sync_tray_menu(state: &AppState, cfg: &AppConfig) {
    let guard = state.tray.lock().await;
    if let Some(t) = guard.as_ref() {
        let mode = cfg.settings.mode.as_str();
        let _ = t.mode_rule.set_checked(mode == "rule");
        let _ = t.mode_global.set_checked(mode == "global");
        let _ = t.mode_direct.set_checked(mode == "direct");
        let _ = t.sys_proxy.set_checked(cfg.settings.system_proxy);
        let _ = t.tun_mode.set_checked(cfg.settings.enable_tun);

        let mode_cn = match mode {
            "global" => "全局模式",
            "direct" => "直连模式",
            _ => "规则模式",
        };
        let mut flags = Vec::new();
        if cfg.settings.system_proxy {
            flags.push("系统代理");
        }
        if cfg.settings.enable_tun {
            flags.push("TUN");
        }
        let tip = if flags.is_empty() {
            format!("Mihomo Meta Desktop · {}", mode_cn)
        } else {
            format!("Mihomo Meta Desktop · {} · {}", mode_cn, flags.join(" + "))
        };
        let _ = t.tray.set_tooltip(Some(&tip));
    }
}

async fn snapshot(state: &AppState) -> AppStateSnapshot {
    let cfg = state.config.lock().await.clone();
    sync_tray_menu(state, &cfg).await;
    let core = state.core.status(&cfg).await;
    AppStateSnapshot { config: cfg, core }
}

#[tauri::command]
async fn get_app_state(state: State<'_, AppState>) -> Result<AppStateSnapshot, String> {
    Ok(snapshot(&state).await)
}

#[tauri::command]
async fn start_core(state: State<'_, AppState>) -> Result<AppStateSnapshot, String> {
    let cfg = state.config.lock().await.clone();
    state.core.start(&cfg).await.map_err(|e| e.to_string())?;
    if cfg.settings.system_proxy {
        let _ = sysproxy::apply_system_proxy(
            true,
            cfg.settings.mixed_port,
            &cfg.settings.bypass_domains,
        );
    }
    Ok(snapshot(&state).await)
}

#[tauri::command]
async fn stop_core(state: State<'_, AppState>) -> Result<AppStateSnapshot, String> {
    let cfg = state.config.lock().await.clone();
    if cfg.settings.system_proxy {
        let _ = sysproxy::apply_system_proxy(false, cfg.settings.mixed_port, &[]);
    }
    state.core.stop().await.map_err(|e| e.to_string())?;
    Ok(snapshot(&state).await)
}

#[tauri::command]
async fn restart_core(state: State<'_, AppState>) -> Result<AppStateSnapshot, String> {
    let cfg = state.config.lock().await.clone();
    state.core.restart(&cfg).await.map_err(|e| e.to_string())?;
    Ok(snapshot(&state).await)
}

#[tauri::command]
async fn clear_cache(state: State<'_, AppState>) -> Result<AppStateSnapshot, String> {
    let cfg = state.config.lock().await.clone();
    let _ = state.core.close_all_connections(&cfg).await;
    state.core.stop().await.map_err(|e| e.to_string())?;
    store::clear_runtime_cache().map_err(|e| e.to_string())?;
    state.core.push_log("info", "已清除 Fake-IP 与规则缓存，正在重建内核会话").await;
    state.core.start(&cfg).await.map_err(|e| e.to_string())?;
    Ok(snapshot(&state).await)
}

#[tauri::command]
async fn open_config_dir() -> Result<(), String> {
    store::ensure_dirs().map_err(|e| e.to_string())?;
    let dir = store::app_data_dir().display().to_string();
    updater::open_external_target(&dir).map_err(|e| format!("打开目录失败: {}", e))
}

#[tauri::command]
async fn set_mode(state: State<'_, AppState>, mode: String) -> Result<AppStateSnapshot, String> {
    let normalized = match mode.as_str() {
        "global" => "global",
        "direct" => "direct",
        _ => "rule",
    }
    .to_string();

    let cfg = {
        let mut guard = state.config.lock().await;
        guard.settings.mode = normalized.clone();
        store::save_config(&guard).map_err(|e| e.to_string())?;
        guard.clone()
    };

    let _ = config_gen::write_mihomo_config(&cfg);
    state
        .core
        .patch_mode(&cfg, &normalized)
        .await
        .map_err(|e| e.to_string())?;
    if cfg.settings.auto_close_connections {
        let _ = state.core.close_all_connections(&cfg).await;
    }
    Ok(snapshot(&state).await)
}

#[tauri::command]
async fn toggle_system_proxy(
    state: State<'_, AppState>,
    enable: bool,
) -> Result<AppStateSnapshot, String> {
    let cfg = {
        let mut guard = state.config.lock().await;
        guard.settings.system_proxy = enable;
        store::save_config(&guard).map_err(|e| e.to_string())?;
        guard.clone()
    };

    if let Err(err) =
        sysproxy::apply_system_proxy(enable, cfg.settings.mixed_port, &cfg.settings.bypass_domains)
    {
        let mut guard = state.config.lock().await;
        guard.settings.system_proxy = !enable;
        let _ = store::save_config(&guard);
        let rollback = guard.clone();
        drop(guard);
        sync_tray_menu(&state, &rollback).await;
        return Err(err.to_string());
    }

    state
        .core
        .push_log(
            "info",
            if enable {
                format!("已开启系统代理 (127.0.0.1:{})", cfg.settings.mixed_port)
            } else {
                "已关闭系统代理".to_string()
            },
        )
        .await;

    Ok(snapshot(&state).await)
}

#[cfg(target_os = "windows")]
async fn windows_uac_handoff(
    app: &tauri::AppHandle,
    state: &AppState,
    bin: std::path::PathBuf,
    persist_enable_tun: bool,
) -> Result<(), String> {
    let prev_tun = {
        let mut guard = state.config.lock().await;
        let prev = guard.settings.enable_tun;
        if persist_enable_tun {
            guard.settings.enable_tun = true;
            store::save_config(&guard).map_err(|e| e.to_string())?;
        }
        prev
    };

    let _ = state.core.stop().await;
    state.skip_exit_cleanup.store(true, Ordering::SeqCst);

    let grant_res = tokio::task::spawn_blocking(move || sysproxy::grant_tun_permission(&bin))
        .await
        .map_err(|e| format!("权限授权任务异常: {}", e))?;

    if let Err(err) = grant_res {
        state.skip_exit_cleanup.store(false, Ordering::SeqCst);
        let rollback_cfg = {
            let mut guard = state.config.lock().await;
            guard.settings.enable_tun = prev_tun;
            let _ = store::save_config(&guard);
            guard.clone()
        };
        let _ = state.core.start(&rollback_cfg).await;
        sync_tray_menu(state, &rollback_cfg).await;
        return Err(err.to_string());
    }

    app.exit(0);
    Ok(())
}

#[tauri::command]
async fn toggle_tun(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    enable: bool,
) -> Result<AppStateSnapshot, String> {
    if enable {
        let bin = MihomoManager::find_binary()
            .ok_or_else(|| "未找到 mihomo 内核二进制文件".to_string())?;
        let perm = sysproxy::check_tun_permission(Some(&bin));
        if !perm.ready {
            state
                .core
                .push_log("info", "请求系统管理员弹窗自动授予 TUN 权限...")
                .await;

            #[cfg(target_os = "windows")]
            {
                windows_uac_handoff(&app, &state, bin, true).await?;
                return Ok(snapshot(&state).await);
            }

            #[cfg(not(target_os = "windows"))]
            {
                let _ = &app;
                let bin_clone = bin.clone();
                tokio::task::spawn_blocking(move || sysproxy::grant_tun_permission(&bin_clone))
                    .await
                    .map_err(|e| format!("权限授权任务异常: {}", e))?
                    .map_err(|e| e.to_string())?;
                state
                    .core
                    .push_log("info", "TUN 网络权限授权成功，正在启用 TUN 模式")
                    .await;
            }
        }
    }

    let cfg = {
        let mut guard = state.config.lock().await;
        guard.settings.enable_tun = enable;
        store::save_config(&guard).map_err(|e| e.to_string())?;
        guard.clone()
    };

    let (running, _) = state.core.is_running().await;
    if running {
        if let Err(err) = state.core.restart(&cfg).await {
            let rollback = {
                let mut guard = state.config.lock().await;
                guard.settings.enable_tun = !enable;
                let _ = store::save_config(&guard);
                guard.clone()
            };
            let _ = state.core.start(&rollback).await;
            sync_tray_menu(&state, &rollback).await;
            return Err(format!("切换 TUN 失败，已自动回滚: {}", err));
        }
    } else {
        let _ = config_gen::write_mihomo_config(&cfg);
    }

    Ok(snapshot(&state).await)
}

#[tauri::command]
async fn grant_tun_permission(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<AppStateSnapshot, String> {
    let bin = MihomoManager::find_binary()
        .ok_or_else(|| "未找到 mihomo 内核二进制文件".to_string())?;
    #[cfg(target_os = "windows")]
    {
        if !sysproxy::check_tun_permission(Some(&bin)).ready {
            windows_uac_handoff(&app, &state, bin, false).await?;
        }
        return Ok(snapshot(&state).await);
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = &app;
        tokio::task::spawn_blocking(move || sysproxy::grant_tun_permission(&bin))
            .await
            .map_err(|e| format!("权限授权任务异常: {}", e))?
            .map_err(|e| e.to_string())?;
        state.core.push_log("info", "已完成 TUN 权限授权").await;
        Ok(snapshot(&state).await)
    }
}

#[tauri::command]
async fn toggle_autostart(
    state: State<'_, AppState>,
    enable: bool,
) -> Result<AppStateSnapshot, String> {
    tokio::task::spawn_blocking(move || autostart::set_enabled(enable))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;

    {
        let mut guard = state.config.lock().await;
        guard.settings.launch_at_login = enable;
        store::save_config(&guard).map_err(|e| e.to_string())?;
    }
    Ok(snapshot(&state).await)
}

#[tauri::command]
async fn update_settings(
    state: State<'_, AppState>,
    mut settings: AppSettings,
) -> Result<AppStateSnapshot, String> {
    let (old, new_cfg) = {
        let mut guard = state.config.lock().await;
        let old = guard.settings.clone();
        // When switching to single-subscription mode, ensure one active_single_sub_id is selected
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
            guard.proxy_groups = crate::models::default_proxy_groups();
        }
        guard.settings = settings;
        store::save_config(&guard).map_err(|e| e.to_string())?;
        (old, guard.clone())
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
                state
                    .core
                    .restart(&new_cfg)
                    .await
                    .map_err(|e| e.to_string())?;
            } else {
                state
                    .core
                    .reload_config(&new_cfg)
                    .await
                    .map_err(|e| e.to_string())?;
                if route_policy_changed && new_cfg.settings.auto_close_connections {
                    let _ = state.core.close_all_connections(&new_cfg).await;
                }
            }
        } else {
            let _ = config_gen::write_mihomo_config(&new_cfg);
        }
    }

    if new_cfg.settings.system_proxy {
        let _ = sysproxy::apply_system_proxy(
            true,
            new_cfg.settings.mixed_port,
            &new_cfg.settings.bypass_domains,
        );
    } else if old.system_proxy && !new_cfg.settings.system_proxy {
        let _ = sysproxy::apply_system_proxy(false, old.mixed_port, &[]);
    }

    Ok(snapshot(&state).await)
}

fn decode_base64_str(input: &str) -> Option<String> {
    let cleaned: Vec<u8> = input
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if cleaned.is_empty() {
        return None;
    }
    let val = |b: u8| -> Option<u8> {
        match b {
            b'A'..=b'Z' => Some(b - b'A'),
            b'a'..=b'z' => Some(b - b'a' + 26),
            b'0'..=b'9' => Some(b - b'0' + 52),
            b'+' | b'-' => Some(62),
            b'/' | b'_' => Some(63),
            _ => None,
        }
    };
    let mut out = Vec::with_capacity(cleaned.len() * 3 / 4);
    let mut buf = 0u32;
    let mut bits = 0u8;
    for &b in &cleaned {
        if b == b'=' {
            break;
        }
        let v = val(b)?;
        buf = (buf << 6) | (v as u32);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xFF) as u8);
        }
    }
    String::from_utf8(out).ok()
}

fn parse_filename_from_content_disposition(cd: &str) -> Option<String> {
    // Prefer RFC 5987 filename*=UTF-8''...
    for part in cd.split(';') {
        let p = part.trim();
        let lower = p.to_ascii_lowercase();
        if lower.starts_with("filename*=") {
            let raw = p[10..].trim().trim_matches('"');
            let encoded = raw
                .split("''")
                .nth(1)
                .unwrap_or(raw);
            if let Ok(decoded) = urlencoding::decode(encoded) {
                let clean = decoded
                    .trim()
                    .trim_end_matches(".yaml")
                    .trim_end_matches(".yml")
                    .trim_end_matches(".txt")
                    .trim();
                if !clean.is_empty() {
                    return Some(clean.to_string());
                }
            }
        }
    }
    for part in cd.split(';') {
        let p = part.trim();
        let lower = p.to_ascii_lowercase();
        if lower.starts_with("filename=") {
            let raw = p[9..].trim().trim_matches('"');
            let decoded = urlencoding::decode(raw)
                .map(|c| c.into_owned())
                .unwrap_or_else(|_| raw.to_string());
            let clean = decoded
                .trim()
                .trim_end_matches(".yaml")
                .trim_end_matches(".yml")
                .trim_end_matches(".txt")
                .trim();
            if !clean.is_empty() {
                return Some(clean.to_string());
            }
        }
    }
    None
}

async fn fetch_remote_subscription_meta(
    url: &str,
    local_proxy_port: Option<u16>,
) -> (Option<String>, Option<String>) {
    let try_fetch = |proxy_port: Option<u16>| async move {
        let mut builder = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(12))
            .user_agent("clash.meta");
        if let Some(p) = proxy_port {
            if let Ok(px) = reqwest::Proxy::all(format!("http://127.0.0.1:{}", p)) {
                builder = builder.proxy(px);
            }
        } else {
            builder = builder.no_proxy();
        }
        let client = builder.build().ok()?;
        let resp = client.get(url).send().await.ok()?;
        if !resp.status().is_success() {
            return None;
        }
        let mut detected_name: Option<String> = None;

        // 1. Clash/Mihomo standard profile-title header (plain or base64:...)
        if let Some(pt) = resp
            .headers()
            .get("profile-title")
            .and_then(|v| v.to_str().ok())
        {
            let trimmed = pt.trim();
            let parsed = if trimmed.len() > 7 && trimmed[..7].eq_ignore_ascii_case("base64:") {
                decode_base64_str(&trimmed[7..])
            } else {
                Some(trimmed.to_string())
            };
            if let Some(n) = parsed.filter(|s| !s.trim().is_empty()) {
                detected_name = Some(n.trim().to_string());
            }
        }

        // 2. Content-Disposition filename*=UTF-8''... / filename="..."
        if detected_name.is_none() {
            if let Some(cd) = resp
                .headers()
                .get(reqwest::header::CONTENT_DISPOSITION)
                .and_then(|v| v.to_str().ok())
            {
                detected_name = parse_filename_from_content_disposition(cd);
            }
        }

        let body = resp.text().await.ok().filter(|t| {
            !t.trim().is_empty() && serde_yaml::from_str::<serde_yaml::Value>(t).is_ok()
        });
        Some((detected_name, body))
    };

    // Try direct first (most subscription endpoints work directly); fallback via local proxy if running
    if let Some(res) = try_fetch(None).await {
        if res.1.is_some() {
            return res;
        }
    }
    if let Some(port) = local_proxy_port {
        if let Some(res) = try_fetch(Some(port)).await {
            return res;
        }
    }
    (None, None)
}

#[tauri::command]
async fn import_url_subscription(
    state: State<'_, AppState>,
    url: String,
    name: Option<String>,
) -> Result<AppStateSnapshot, String> {
    let trimmed = url.trim().to_string();
    if trimmed.is_empty() || (!trimmed.starts_with("http://") && !trimmed.starts_with("https://")) {
        return Err("请输入有效的 http:// 或 https:// 订阅链接".to_string());
    }

    let (running, _) = state.core.is_running().await;
    let proxy_port = if running {
        Some(state.config.lock().await.settings.mixed_port)
    } else {
        None
    };
    let (header_name, fetched_yaml) = fetch_remote_subscription_meta(&trimmed, proxy_port).await;

    let derived_name = name
        .filter(|n| !n.trim().is_empty())
        .or(header_name)
        .unwrap_or_else(|| {
            trimmed
                .split("//")
                .nth(1)
                .and_then(|s| s.split('/').next())
                .unwrap_or("新订阅")
                .to_string()
        });

    let sub_id = format!("sub-{}", &Uuid::new_v4().to_string()[..8]);
    if let Some(ref yaml_body) = fetched_yaml {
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
    };

    let cfg = {
        let mut guard = state.config.lock().await;
        if !guard.settings.use_client_rules {
            guard.settings.active_single_sub_id = Some(sub_id.clone());
        } else if guard.proxy_groups.is_empty() {
            guard.proxy_groups = crate::models::default_proxy_groups();
        }
        guard.subscriptions.push(sub);
        store::save_config(&guard).map_err(|e| e.to_string())?;
        guard.clone()
    };

    state
        .core
        .reload_config(&cfg)
        .await
        .map_err(|e| e.to_string())?;
    Ok(snapshot(&state).await)
}

async fn rollback_app_config(state: &AppState, prev_cfg: AppConfig) {
    {
        let mut guard = state.config.lock().await;
        *guard = prev_cfg.clone();
        let _ = store::save_config(&guard);
    }
    let _ = config_gen::write_mihomo_config(&prev_cfg);
}

#[tauri::command]
async fn save_subscription(
    state: State<'_, AppState>,
    mut sub: Subscription,
) -> Result<AppStateSnapshot, String> {
    if sub.name.trim().is_empty() || sub.url.trim().is_empty() {
        return Err("订阅名称和地址不能为空".to_string());
    }

    if sub.id.trim().is_empty() {
        sub.id = format!("sub-{}", &Uuid::new_v4().to_string()[..8]);
    }
    store::validate_sub_id(&sub.id).map_err(|e| e.to_string())?;
    sub.updated_at = Some(Local::now().format("%Y-%m-%d %H:%M").to_string());

    if sub.kind == "file" {
        let p = Path::new(sub.url.trim());
        let cached = store::provider_file_path(&sub.id);
        if p.is_file() {
            store::copy_local_provider_file(p, &sub.id).map_err(|e| e.to_string())?;
        } else if !cached.is_file() {
            return Err("请先选择并上传本地订阅文件".to_string());
        }
    }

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
            guard.proxy_groups = crate::models::default_proxy_groups();
        }
        store::save_config(&guard).map_err(|e| e.to_string())?;
        (prev, guard.clone())
    };

    if let Err(e) = state.core.reload_config(&cfg).await {
        rollback_app_config(&state, prev_cfg).await;
        return Err(e.to_string());
    }
    Ok(snapshot(&state).await)
}

#[tauri::command]
async fn save_uploaded_subscription(
    state: State<'_, AppState>,
    id: String,
    name: String,
    filename: String,
    content: String,
    role: String,
    prefix: String,
    enable_now: bool,
) -> Result<AppStateSnapshot, String> {
    if name.trim().is_empty() {
        return Err("配置显示名称不能为空".to_string());
    }
    if content.trim().is_empty() {
        return Err("上传的订阅文件内容为空".to_string());
    }
    serde_yaml::from_str::<serde_yaml::Value>(&content)
        .map_err(|e| format!("订阅 YAML 语法无效: {}", e))?;

    let sub_id = if id.trim().is_empty() {
        format!("sub-{}", &Uuid::new_v4().to_string()[..8])
    } else {
        id
    };
    store::validate_sub_id(&sub_id).map_err(|e| e.to_string())?;

    let prev_yaml = store::read_provider_content(&sub_id);
    let had_prev_file = store::provider_file_path(&sub_id).is_file();
    store::write_uploaded_provider_content(&sub_id, &content).map_err(|e| e.to_string())?;

    let sub = Subscription {
        id: sub_id.clone(),
        name: name.trim().to_string(),
        kind: "file".to_string(),
        url: if filename.trim().is_empty() {
            format!("{}.yaml", sub_id)
        } else {
            filename.trim().to_string()
        },
        role: if role == "backup" {
            "backup".to_string()
        } else {
            "primary".to_string()
        },
        enabled: enable_now,
        interval: 86400,
        prefix,
        updated_at: Some(Local::now().format("%Y-%m-%d %H:%M").to_string()),
    };

    let (prev_cfg, cfg) = {
        let mut guard = state.config.lock().await;
        let prev = guard.clone();
        if enable_now && !guard.settings.use_client_rules {
            guard.settings.active_single_sub_id = Some(sub_id.clone());
        } else if enable_now && guard.settings.use_client_rules && guard.proxy_groups.is_empty() {
            guard.proxy_groups = crate::models::default_proxy_groups();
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
            guard.proxy_groups = crate::models::default_proxy_groups();
        }
        store::save_config(&guard).map_err(|e| e.to_string())?;
        (prev, guard.clone())
    };

    if let Err(e) = state.core.reload_config(&cfg).await {
        if had_prev_file {
            let _ = store::write_uploaded_provider_content(&sub_id, &prev_yaml);
        } else {
            let _ = std::fs::remove_file(store::provider_file_path(&sub_id));
        }
        rollback_app_config(&state, prev_cfg).await;
        return Err(e.to_string());
    }
    Ok(snapshot(&state).await)
}

#[tauri::command]
async fn get_subscription_yaml(
    state: State<'_, AppState>,
    id: String,
) -> Result<SubscriptionYamlPayload, String> {
    let sub = {
        let guard = state.config.lock().await;
        guard
            .subscriptions
            .iter()
            .find(|s| s.id == id)
            .cloned()
            .ok_or_else(|| "未找到该订阅".to_string())?
    };
    let path = store::provider_file_path(&id);
    let content = store::read_provider_content(&id);
    let size_bytes = content.len();
    Ok(SubscriptionYamlPayload {
        subscription: sub,
        file_path: path.display().to_string(),
        content,
        size_bytes,
    })
}

#[tauri::command]
async fn save_subscription_yaml(
    state: State<'_, AppState>,
    id: String,
    name: String,
    url: String,
    interval: u64,
    yaml_content: String,
) -> Result<AppStateSnapshot, String> {
    store::validate_sub_id(&id).map_err(|e| e.to_string())?;
    if name.trim().is_empty() {
        return Err("订阅名称不能为空".to_string());
    }
    if !yaml_content.trim().is_empty() {
        serde_yaml::from_str::<serde_yaml::Value>(&yaml_content)
            .map_err(|e| format!("YAML 语法校验失败: {}", e))?;
    }

    let prev_yaml = store::read_provider_content(&id);
    let (prev_cfg, cfg) = {
        let mut guard = state.config.lock().await;
        let prev = guard.clone();
        let Some(sub) = guard.subscriptions.iter_mut().find(|s| s.id == id) else {
            return Err("未找到对应的订阅记录".to_string());
        };
        if !yaml_content.trim().is_empty() {
            store::write_uploaded_provider_content(&id, &yaml_content)
                .map_err(|e| e.to_string())?;
        }
        sub.name = name.trim().to_string();
        if sub.kind == "http" && !url.trim().is_empty() {
            sub.url = url.trim().to_string();
        }
        sub.interval = interval;
        sub.updated_at = Some(Local::now().format("%Y-%m-%d %H:%M").to_string());
        store::save_config(&guard).map_err(|e| e.to_string())?;
        (prev, guard.clone())
    };

    if let Err(e) = state.core.reload_config(&cfg).await {
        if !yaml_content.trim().is_empty() {
            let _ = store::write_uploaded_provider_content(&id, &prev_yaml);
        }
        rollback_app_config(&state, prev_cfg).await;
        return Err(e.to_string());
    }
    if !yaml_content.trim().is_empty() && cfg.settings.auto_close_connections {
        let _ = state.core.close_all_connections(&cfg).await;
    }
    Ok(snapshot(&state).await)
}

#[tauri::command]
async fn activate_single_subscription(
    state: State<'_, AppState>,
    id: String,
) -> Result<AppStateSnapshot, String> {
    store::validate_sub_id(&id).map_err(|e| e.to_string())?;
    let cfg = {
        let mut guard = state.config.lock().await;
        if !guard.subscriptions.iter().any(|s| s.id == id) {
            return Err("未找到对应的订阅记录".to_string());
        }
        guard.settings.active_single_sub_id = Some(id);
        store::save_config(&guard).map_err(|e| e.to_string())?;
        guard.clone()
    };

    state
        .core
        .reload_config(&cfg)
        .await
        .map_err(|e| e.to_string())?;
    if cfg.settings.auto_close_connections {
        let _ = state.core.close_all_connections(&cfg).await;
    }
    Ok(snapshot(&state).await)
}

#[tauri::command]
async fn inspect_subscription_config(id: String) -> Result<SubscriptionInspection, String> {
    store::validate_sub_id(&id).map_err(|e| e.to_string())?;
    Ok(config_gen::inspect_subscription_yaml(&id))
}

#[tauri::command]
async fn delete_subscription(
    state: State<'_, AppState>,
    id: String,
) -> Result<AppStateSnapshot, String> {
    store::validate_sub_id(&id).map_err(|e| e.to_string())?;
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
                .all(|g| crate::models::is_builtin_group_id(&g.id))
        {
            guard.proxy_groups.clear();
        }
        store::save_config(&guard).map_err(|e| e.to_string())?;
        (removed, guard.clone())
    };

    if removed {
        let cached = store::provider_file_path(&id);
        if cached.exists() {
            let _ = std::fs::remove_file(cached);
        }
    }

    state
        .core
        .reload_config(&cfg)
        .await
        .map_err(|e| e.to_string())?;
    if removed && cfg.settings.auto_close_connections {
        let _ = state.core.close_all_connections(&cfg).await;
    }
    Ok(snapshot(&state).await)
}

#[tauri::command]
async fn toggle_subscription(
    state: State<'_, AppState>,
    id: String,
    enabled: bool,
) -> Result<AppStateSnapshot, String> {
    let cfg = {
        let mut guard = state.config.lock().await;
        if let Some(sub) = guard.subscriptions.iter_mut().find(|s| s.id == id) {
            sub.enabled = enabled;
        }
        if enabled
            && guard.settings.use_client_rules
            && guard.proxy_groups.is_empty()
        {
            guard.proxy_groups = crate::models::default_proxy_groups();
        }
        store::save_config(&guard).map_err(|e| e.to_string())?;
        guard.clone()
    };

    state
        .core
        .reload_config(&cfg)
        .await
        .map_err(|e| e.to_string())?;
    if !enabled && cfg.settings.auto_close_connections {
        let _ = state.core.close_all_connections(&cfg).await;
    }
    Ok(snapshot(&state).await)
}

async fn refresh_single_http_sub_inner(state: &AppState, sub_id: &str) -> Result<bool, String> {
    store::validate_sub_id(sub_id).map_err(|e| e.to_string())?;
    let (sub, proxy_port) = {
        let cfg = state.config.lock().await;
        let sub = cfg
            .subscriptions
            .iter()
            .find(|s| s.id == sub_id)
            .cloned()
            .ok_or_else(|| "未找到该订阅".to_string())?;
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

    let (_, body) = fetch_remote_subscription_meta(&sub.url, proxy_port).await;
    let Some(yaml_text) = body else {
        return Err(format!("拉取订阅「{}」失败，请检查链接或网络", sub.name));
    };
    store::write_uploaded_provider_content(&sub.id, &yaml_text).map_err(|e| e.to_string())?;

    let now = Local::now().format("%Y-%m-%d %H:%M").to_string();
    let cfg = {
        let mut guard = state.config.lock().await;
        if let Some(item) = guard.subscriptions.iter_mut().find(|s| s.id == sub.id) {
            item.updated_at = Some(now);
        }
        let _ = store::save_config(&guard);
        guard.clone()
    };

    state
        .core
        .reload_config(&cfg)
        .await
        .map_err(|e| e.to_string())?;
    if cfg.settings.use_client_rules {
        let _ = state.core.refresh_single_provider(&cfg, &sub.id).await;
    }
    Ok(true)
}

#[tauri::command]
async fn refresh_subscription(
    state: State<'_, AppState>,
    id: String,
) -> Result<AppStateSnapshot, String> {
    refresh_single_http_sub_inner(&state, &id).await?;
    Ok(snapshot(&state).await)
}

#[tauri::command]
async fn refresh_providers(state: State<'_, AppState>) -> Result<usize, String> {
    let cfg = state.config.lock().await.clone();

    if !cfg.settings.use_client_rules {
        // Mode B (single-sub): re-fetch active HTTP subscription directly and reload core
        let active_id = cfg
            .settings
            .active_single_sub_id
            .clone()
            .or_else(|| cfg.subscriptions.iter().find(|s| s.enabled).map(|s| s.id.clone()))
            .or_else(|| cfg.subscriptions.first().map(|s| s.id.clone()));
        if let Some(sid) = active_id {
            if refresh_single_http_sub_inner(&state, &sid).await? {
                return Ok(1);
            }
        }
        return Ok(0);
    }

    let count = state
        .core
        .refresh_providers(&cfg)
        .await
        .map_err(|e| e.to_string())?;

    if count > 0 {
        let now = Local::now().format("%Y-%m-%d %H:%M").to_string();
        let next_cfg = {
            let mut guard = state.config.lock().await;
            for sub in guard.subscriptions.iter_mut().filter(|s| s.enabled) {
                sub.updated_at = Some(now.clone());
            }
            let _ = store::save_config(&guard);
            guard.clone()
        };
        // Regenerate & hot-reload so updated subscription `hosts:` or newly matched regional filters apply
        let _ = state.core.reload_config(&next_cfg).await;
    }
    Ok(count)
}

#[tauri::command]
async fn save_proxy_group(
    state: State<'_, AppState>,
    mut group: CustomProxyGroup,
) -> Result<AppStateSnapshot, String> {
    if group.name.trim().is_empty() {
        return Err("分组名称不能为空".to_string());
    }
    group.name = group.name.trim().to_string();
    let upper = group.name.to_uppercase();
    if matches!(
        upper.as_str(),
        "DIRECT" | "REJECT" | "REJECT-DROP" | "PASS" | "COMPATIBLE" | "GLOBAL"
    ) || matches!(group.name.as_str(), "主力自动" | "备用自动")
    {
        return Err(format!("「{}」为内核保留名称，请换一个分组名", group.name));
    }
    if group.id.trim().is_empty() {
        group.id = format!("grp-{}", &Uuid::new_v4().to_string()[..8]);
    }
    if !group.filter.trim().is_empty() {
        regex::Regex::new(group.filter.trim())
            .map_err(|e| format!("节点过滤正则表达式语法无效: {}", e))?;
    }

    let (prev_cfg, cfg, edited_old_name) = {
        let mut guard = state.config.lock().await;
        let prev = guard.clone();
        if guard
            .proxy_groups
            .iter()
            .any(|g| g.id != group.id && g.name == group.name)
        {
            return Err(format!("代理分组「{}」已存在，请使用不同名称", group.name));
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
        store::save_config(&guard).map_err(|e| e.to_string())?;
        (prev, guard.clone(), old_name_opt)
    };

    if let Err(e) = state.core.reload_config(&cfg).await {
        rollback_app_config(&state, prev_cfg).await;
        return Err(e.to_string());
    }
    if let Some(old_name) = edited_old_name {
        if cfg.settings.auto_close_connections {
            let _ = state.core.close_connections_by_group(&cfg, &old_name).await;
        }
    }
    Ok(snapshot(&state).await)
}

#[tauri::command]
async fn reorder_proxy_groups(
    state: State<'_, AppState>,
    ids: Vec<String>,
) -> Result<AppStateSnapshot, String> {
    let cfg = {
        let mut guard = state.config.lock().await;
        let mut reordered = Vec::with_capacity(guard.proxy_groups.len());
        for id in &ids {
            if let Some(pos) = guard.proxy_groups.iter().position(|g| &g.id == id) {
                reordered.push(guard.proxy_groups.remove(pos));
            }
        }
        reordered.extend(guard.proxy_groups.drain(..));
        guard.proxy_groups = reordered;
        store::save_config(&guard).map_err(|e| e.to_string())?;
        guard.clone()
    };

    state
        .core
        .reload_config(&cfg)
        .await
        .map_err(|e| e.to_string())?;
    Ok(snapshot(&state).await)
}

#[tauri::command]
async fn reorder_single_sub_groups(
    state: State<'_, AppState>,
    sub_id: String,
    names: Vec<String>,
) -> Result<AppStateSnapshot, String> {
    {
        let mut guard = state.config.lock().await;
        guard
            .settings
            .single_sub_group_orders
            .insert(sub_id, names);
        store::save_config(&guard).map_err(|e| e.to_string())?;
    }
    Ok(snapshot(&state).await)
}

#[tauri::command]
async fn apply_builtin_ruleset(state: State<'_, AppState>) -> Result<AppStateSnapshot, String> {
    let cfg = {
        let mut guard = state.config.lock().await;
        if !guard.subscriptions.is_empty() {
            guard.proxy_groups = crate::models::default_proxy_groups();
        }
        // Keep user's custom non-builtin rules on top, followed by curated builtin rules
        let custom_rules: Vec<CustomRule> = guard
            .rules
            .iter()
            .filter(|r| !r.id.starts_with("builtin-") && r.id != "default-cloudonward")
            .cloned()
            .collect();
        let mut next_rules = crate::models::default_rules();
        if !custom_rules.is_empty() {
            // Insert custom rules right after cloudonward.net direct rule
            for (offset, cr) in custom_rules.into_iter().enumerate() {
                next_rules.insert(1 + offset, cr);
            }
        }
        guard.rules = next_rules;
        store::save_config(&guard).map_err(|e| e.to_string())?;
        guard.clone()
    };

    state
        .core
        .reload_config(&cfg)
        .await
        .map_err(|e| e.to_string())?;
    if cfg.settings.auto_close_connections {
        let _ = state.core.close_all_connections(&cfg).await;
    }
    Ok(snapshot(&state).await)
}

#[tauri::command]
async fn get_rule_providers(
    state: State<'_, AppState>,
) -> Result<Vec<crate::models::RuleProviderItem>, String> {
    let cfg = state.config.lock().await.clone();
    state
        .core
        .get_rule_providers(&cfg)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn update_rule_provider(
    state: State<'_, AppState>,
    name: String,
) -> Result<Vec<crate::models::RuleProviderItem>, String> {
    let cfg = state.config.lock().await.clone();
    state
        .core
        .update_rule_provider(&cfg, &name)
        .await
        .map_err(|e| e.to_string())?;
    state
        .core
        .get_rule_providers(&cfg)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn delete_proxy_group(
    state: State<'_, AppState>,
    id: String,
) -> Result<AppStateSnapshot, String> {
    let (cfg, removed_name) = {
        let mut guard = state.config.lock().await;
        if guard.proxy_groups.len() <= 1 {
            return Err("至少需保留 1 个主策略分组".to_string());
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
        store::save_config(&guard).map_err(|e| e.to_string())?;
        (guard.clone(), removed_name)
    };

    state
        .core
        .reload_config(&cfg)
        .await
        .map_err(|e| e.to_string())?;
    if let Some(rname) = removed_name {
        if cfg.settings.auto_close_connections {
            let _ = state.core.close_connections_by_group(&cfg, &rname).await;
        }
    }
    Ok(snapshot(&state).await)
}

#[tauri::command]
async fn save_rule(
    state: State<'_, AppState>,
    mut rule: CustomRule,
) -> Result<AppStateSnapshot, String> {
    rule.payload = rule.payload.trim().to_string();
    if rule.payload.is_empty() {
        return Err("匹配内容不能为空".to_string());
    }
    if rule.payload.contains(',') || rule.payload.contains('\n') || rule.payload.contains('\r') {
        return Err("匹配内容不能包含逗号或换行符".to_string());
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
        store::save_config(&guard).map_err(|e| e.to_string())?;
        (prev, guard.clone())
    };

    if let Err(e) = state.core.reload_config(&cfg).await {
        rollback_app_config(&state, prev_cfg).await;
        return Err(e.to_string());
    }
    if cfg.settings.auto_close_connections {
        let _ = state.core.close_all_connections(&cfg).await;
    }
    Ok(snapshot(&state).await)
}

#[tauri::command]
async fn toggle_rule(
    state: State<'_, AppState>,
    id: String,
    enabled: bool,
) -> Result<AppStateSnapshot, String> {
    let cfg = {
        let mut guard = state.config.lock().await;
        if let Some(r) = guard.rules.iter_mut().find(|r| r.id == id) {
            r.enabled = enabled;
        }
        store::save_config(&guard).map_err(|e| e.to_string())?;
        guard.clone()
    };

    state
        .core
        .reload_config(&cfg)
        .await
        .map_err(|e| e.to_string())?;
    if cfg.settings.auto_close_connections {
        let _ = state.core.close_all_connections(&cfg).await;
    }
    Ok(snapshot(&state).await)
}

#[tauri::command]
async fn delete_rule(
    state: State<'_, AppState>,
    id: String,
) -> Result<AppStateSnapshot, String> {
    let cfg = {
        let mut guard = state.config.lock().await;
        guard.rules.retain(|r| r.id != id);
        store::save_config(&guard).map_err(|e| e.to_string())?;
        guard.clone()
    };

    state
        .core
        .reload_config(&cfg)
        .await
        .map_err(|e| e.to_string())?;
    if cfg.settings.auto_close_connections {
        let _ = state.core.close_all_connections(&cfg).await;
    }
    Ok(snapshot(&state).await)
}

#[tauri::command]
async fn get_proxies(state: State<'_, AppState>) -> Result<ProxiesOverview, String> {
    let cfg = state.config.lock().await.clone();
    state
        .core
        .get_proxies(&cfg)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn select_proxy(
    state: State<'_, AppState>,
    group: String,
    name: String,
) -> Result<(), String> {
    let cfg = state.config.lock().await.clone();
    state
        .core
        .select_proxy(&cfg, &group, &name)
        .await
        .map_err(|e| e.to_string())?;
    if cfg.settings.auto_close_connections {
        let _ = state.core.close_connections_by_group(&cfg, &group).await;
    }
    Ok(())
}

#[tauri::command]
async fn test_group_delay(
    state: State<'_, AppState>,
    group: String,
) -> Result<HashMap<String, u64>, String> {
    let cfg = state.config.lock().await.clone();
    state
        .core
        .test_group_delay(&cfg, &group)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn test_proxy_delay(
    state: State<'_, AppState>,
    name: String,
) -> Result<Option<u64>, String> {
    let cfg = state.config.lock().await.clone();
    state
        .core
        .test_proxy_delay(&cfg, &name)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn get_traffic(state: State<'_, AppState>) -> Result<TrafficSnapshot, String> {
    let cfg = state.config.lock().await.clone();
    Ok(state.core.get_traffic_once(&cfg).await)
}

#[tauri::command]
async fn get_connections(state: State<'_, AppState>) -> Result<ConnectionsSnapshot, String> {
    let cfg = state.config.lock().await.clone();
    state
        .core
        .get_connections(&cfg)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn close_connection(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let cfg = state.config.lock().await.clone();
    state
        .core
        .close_connection(&cfg, &id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn close_all_connections(state: State<'_, AppState>) -> Result<(), String> {
    let cfg = state.config.lock().await.clone();
    state
        .core
        .close_all_connections(&cfg)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn get_logs(state: State<'_, AppState>) -> Result<Vec<LogEntry>, String> {
    Ok(state.core.get_logs().await)
}

#[tauri::command]
async fn clear_logs(state: State<'_, AppState>) -> Result<(), String> {
    state.core.clear_logs().await;
    Ok(())
}

#[tauri::command]
async fn get_generated_yaml(state: State<'_, AppState>) -> Result<String, String> {
    let cfg = state.config.lock().await.clone();
    config_gen::generate_mihomo_yaml(&cfg, &store::runtime_dir()).map_err(|e| e.to_string())
}

#[tauri::command]
async fn check_app_update(state: State<'_, AppState>) -> Result<AppUpdateInfo, String> {
    let cfg = state.config.lock().await.clone();
    let (running, _) = state.core.is_running().await;
    updater::check_app_update(&cfg, running)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn download_app_update(
    state: State<'_, AppState>,
    download_url: String,
    asset_name: String,
) -> Result<DownloadedUpdateResult, String> {
    let cfg = state.config.lock().await.clone();
    let (running, _) = state.core.is_running().await;
    updater::download_app_update(&cfg, running, &download_url, &asset_name)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn check_core_update(state: State<'_, AppState>) -> Result<CoreUpdateInfo, String> {
    let cfg = state.config.lock().await.clone();
    let status = state.core.status(&cfg).await;
    let cur_ver = status.version.unwrap_or_else(|| {
        MihomoManager::find_binary()
            .and_then(|bin| {
                let mut cmd = Command::new(bin);
                cmd.arg("-v");
                #[cfg(target_os = "windows")]
                {
                    use std::os::windows::process::CommandExt;
                    cmd.creation_flags(0x08000000);
                }
                cmd.output().ok()
            })
            .filter(|o| o.status.success())
            .and_then(|o| String::from_utf8(o.stdout).ok())
            .and_then(|s| s.lines().next().map(|l| l.trim().to_string()))
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "v0.0.0".to_string())
    });
    updater::check_core_update(&cfg, status.running, &cur_ver)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn upgrade_mihomo_core(state: State<'_, AppState>) -> Result<CoreUpgradeResult, String> {
    let cfg = state.config.lock().await.clone();
    let (new_version, tun_needs_regrant) = updater::upgrade_mihomo_core(&cfg, &state.core)
        .await
        .map_err(|e| e.to_string())?;
    if tun_needs_regrant {
        let mut guard = state.config.lock().await;
        guard.settings.enable_tun = false;
        let _ = store::save_config(&guard);
    }
    Ok(CoreUpgradeResult {
        snapshot: snapshot(&state).await,
        new_version,
        tun_needs_regrant,
    })
}

#[tauri::command]
async fn open_external_url(url: String) -> Result<(), String> {
    updater::open_external_target(&url).map_err(|e| e.to_string())
}

#[tauri::command]
async fn open_downloaded_folder(file_path: String) -> Result<(), String> {
    updater::open_file_folder(&file_path).map_err(|e| e.to_string())
}

#[cfg(target_os = "linux")]
fn ensure_linux_desktop_icon() {
    use std::fs;
    let Ok(exe_path) = std::env::current_exe() else {
        return;
    };
    let exe_str = exe_path.to_string_lossy();
    let is_dev_build = exe_str.contains("/target/");

    // Under AppImage, current_exe() points to ephemeral /tmp/.mount_*/usr/bin/kaze.
    // Prefer the persistent APPIMAGE path, or skip writing broken ephemeral .desktop entries.
    let exec_target = if let Ok(appimage) = std::env::var("APPIMAGE") {
        if appimage.trim().is_empty() {
            return;
        }
        std::path::PathBuf::from(appimage)
    } else if exe_str.starts_with("/tmp/.mount_") {
        return;
    } else {
        exe_path.clone()
    };

    // If a system-wide package (.deb/.rpm) is installed and we're running the installed binary,
    // remove any leftover dev-mode user .desktop files so they don't shadow the system entry.
    if !is_dev_build
        && std::env::var("APPIMAGE").is_err()
        && (Path::new("/usr/share/applications/Mihomo.desktop").exists()
            || Path::new("/usr/share/applications/kaze.desktop").exists())
    {
        if let Some(data_local) = dirs::data_local_dir() {
            let apps_dir = data_local.join("applications");
            let _ = fs::remove_file(apps_dir.join("kaze.desktop"));
            let _ = fs::remove_file(apps_dir.join("io.kaze.mihomo.desktop"));
        }
        return;
    }

    let Some(exe_name) = exe_path.file_name().and_then(|s| s.to_str()) else {
        return;
    };
    let Some(data_local) = dirs::data_local_dir() else {
        return;
    };

    let icon_dir = data_local.join("icons/hicolor/256x256/apps");
    let apps_dir = data_local.join("applications");
    let _ = fs::create_dir_all(&icon_dir);
    let _ = fs::create_dir_all(&apps_dir);

    let icon_bytes = include_bytes!("../icons/128x128@2x.png");
    let icon_path = icon_dir.join(format!("{}.png", exe_name));
    let _ = fs::write(&icon_path, icon_bytes);
    let _ = fs::write(icon_dir.join("io.kaze.mihomo.png"), icon_bytes);

    let desktop_content = format!(
        "[Desktop Entry]\nType=Application\nName=Mihomo Meta Desktop\nComment=Lightweight cross-platform Mihomo desktop client\nExec=\"{}\"\nIcon={}\nTerminal=false\nCategories=Network;\nStartupWMClass={}\nNoDisplay={}\n",
        exec_target.display(),
        icon_path.display(),
        exe_name,
        if is_dev_build { "true" } else { "false" }
    );
    let _ = fs::write(apps_dir.join(format!("{}.desktop", exe_name)), &desktop_content);
    let _ = fs::write(apps_dir.join("io.kaze.mihomo.desktop"), &desktop_content);
}

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

pub fn run() {
    #[cfg(target_os = "linux")]
    ensure_linux_desktop_icon();

    let mut initial_cfg = store::load_config().unwrap_or_default();
    initial_cfg.settings.launch_at_login = autostart::is_enabled();
    let config_arc = Arc::new(Mutex::new(initial_cfg.clone()));
    let core_arc = Arc::new(MihomoManager::new());
    let tray_arc = Arc::new(Mutex::new(None));
    let skip_exit_arc = Arc::new(AtomicBool::new(false));

    let app_state = AppState {
        config: config_arc.clone(),
        core: core_arc.clone(),
        tray: tray_arc.clone(),
        skip_exit_cleanup: skip_exit_arc.clone(),
    };

    let app = tauri::Builder::default()
        .manage(app_state)
        .setup(move |app| {
            if let Some(main_win) = app.get_webview_window("main") {
                if let Ok(win_icon) =
                    tauri::image::Image::from_bytes(include_bytes!("../icons/128x128@2x.png"))
                {
                    let _ = main_win.set_icon(win_icon);
                }
            }

            let show_i = MenuItem::with_id(app, "show", "打开主窗口", true, None::<&str>)?;
            let sep1 = PredefinedMenuItem::separator(app)?;
            let mode_rule = CheckMenuItem::with_id(
                app,
                "mode_rule",
                "规则模式 (Rule)",
                true,
                initial_cfg.settings.mode == "rule",
                None::<&str>,
            )?;
            let mode_global = CheckMenuItem::with_id(
                app,
                "mode_global",
                "全局模式 (Global)",
                true,
                initial_cfg.settings.mode == "global",
                None::<&str>,
            )?;
            let mode_direct = CheckMenuItem::with_id(
                app,
                "mode_direct",
                "直连模式 (Direct)",
                true,
                initial_cfg.settings.mode == "direct",
                None::<&str>,
            )?;
            let sep2 = PredefinedMenuItem::separator(app)?;
            let sys_proxy_i = CheckMenuItem::with_id(
                app,
                "toggle_sys_proxy",
                "系统代理 (System Proxy)",
                true,
                initial_cfg.settings.system_proxy,
                None::<&str>,
            )?;
            let tun_mode_i = CheckMenuItem::with_id(
                app,
                "toggle_tun",
                "TUN 虚拟网卡模式",
                true,
                initial_cfg.settings.enable_tun,
                None::<&str>,
            )?;
            let sep3 = PredefinedMenuItem::separator(app)?;
            let refresh_subs_i =
                MenuItem::with_id(app, "refresh_subs", "刷新全部订阅", true, None::<&str>)?;
            let restart_core_i =
                MenuItem::with_id(app, "restart_core", "重启 Mihomo 内核", true, None::<&str>)?;
            let open_dir_i =
                MenuItem::with_id(app, "open_config_dir", "打开配置目录", true, None::<&str>)?;
            let sep4 = PredefinedMenuItem::separator(app)?;
            let quit_i = MenuItem::with_id(app, "quit", "退出程序", true, None::<&str>)?;

            let menu = Menu::with_items(
                app,
                &[
                    &show_i,
                    &sep1,
                    &mode_rule,
                    &mode_global,
                    &mode_direct,
                    &sep2,
                    &sys_proxy_i,
                    &tun_mode_i,
                    &sep3,
                    &refresh_subs_i,
                    &restart_core_i,
                    &open_dir_i,
                    &sep4,
                    &quit_i,
                ],
            )?;

            let tray_icon = tauri::image::Image::from_bytes(include_bytes!("../icons/tray.png"))?;

            let tray = TrayIconBuilder::with_id("main-tray")
                .icon(tray_icon)
                .tooltip("Mihomo Meta Desktop")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => show_main_window(app),
                    "mode_rule" | "mode_global" | "mode_direct" => {
                        let target_mode = match event.id.as_ref() {
                            "mode_global" => "global",
                            "mode_direct" => "direct",
                            _ => "rule",
                        }
                        .to_string();
                        let handle = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let st = handle.state::<AppState>();
                            let cfg = {
                                let mut g = st.config.lock().await;
                                g.settings.mode = target_mode.clone();
                                let _ = store::save_config(&g);
                                g.clone()
                            };
                            let _ = config_gen::write_mihomo_config(&cfg);
                            let _ = st.core.patch_mode(&cfg, &target_mode).await;
                            if cfg.settings.auto_close_connections {
                                let _ = st.core.close_all_connections(&cfg).await;
                            }
                            sync_tray_menu(&st, &cfg).await;
                            let _ = handle.emit("tray-state-updated", ());
                        });
                    }
                    "toggle_sys_proxy" => {
                        let handle = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let st = handle.state::<AppState>();
                            let (enable, cfg) = {
                                let mut g = st.config.lock().await;
                                let next = !g.settings.system_proxy;
                                g.settings.system_proxy = next;
                                let _ = store::save_config(&g);
                                (next, g.clone())
                            };
                            if let Err(err) = sysproxy::apply_system_proxy(
                                enable,
                                cfg.settings.mixed_port,
                                &cfg.settings.bypass_domains,
                            ) {
                                st.core
                                    .push_log("error", format!("托盘切换系统代理失败: {}", err))
                                    .await;
                                let mut g = st.config.lock().await;
                                g.settings.system_proxy = !enable;
                                let _ = store::save_config(&g);
                                let rollback = g.clone();
                                drop(g);
                                sync_tray_menu(&st, &rollback).await;
                            } else {
                                sync_tray_menu(&st, &cfg).await;
                            }
                            let _ = handle.emit("tray-state-updated", ());
                        });
                    }
                    "toggle_tun" => {
                        let handle = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let st = handle.state::<AppState>();
                            let target = !st.config.lock().await.settings.enable_tun;
                            if target {
                                if let Some(bin) = MihomoManager::find_binary() {
                                    let perm = sysproxy::check_tun_permission(Some(&bin));
                                    if !perm.ready {
                                        #[cfg(target_os = "windows")]
                                        {
                                            let _ =
                                                windows_uac_handoff(&handle, &st, bin, true).await;
                                            return;
                                        }
                                        #[cfg(not(target_os = "windows"))]
                                        {
                                            let bin_clone = bin.clone();
                                            let granted = tokio::task::spawn_blocking(move || {
                                                sysproxy::grant_tun_permission(&bin_clone)
                                            })
                                            .await;
                                            if !matches!(granted, Ok(Ok(()))) {
                                                let cur = st.config.lock().await.clone();
                                                sync_tray_menu(&st, &cur).await;
                                                let _ = handle.emit("tray-state-updated", ());
                                                return;
                                            }
                                        }
                                    }
                                }
                            }
                            let cfg = {
                                let mut g = st.config.lock().await;
                                g.settings.enable_tun = target;
                                let _ = store::save_config(&g);
                                g.clone()
                            };
                            let (running, _) = st.core.is_running().await;
                            if running {
                                if let Err(err) = st.core.restart(&cfg).await {
                                    st.core
                                        .push_log("error", format!("托盘切换 TUN 失败，已回滚: {}", err))
                                        .await;
                                    let rollback = {
                                        let mut g = st.config.lock().await;
                                        g.settings.enable_tun = !target;
                                        let _ = store::save_config(&g);
                                        g.clone()
                                    };
                                    let _ = st.core.start(&rollback).await;
                                    sync_tray_menu(&st, &rollback).await;
                                    let _ = handle.emit("tray-state-updated", ());
                                    return;
                                }
                            } else {
                                let _ = config_gen::write_mihomo_config(&cfg);
                            }
                            sync_tray_menu(&st, &cfg).await;
                            let _ = handle.emit("tray-state-updated", ());
                        });
                    }
                    "refresh_subs" => {
                        let handle = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let st = handle.state::<AppState>();
                            let cfg = st.config.lock().await.clone();
                            if !cfg.settings.use_client_rules {
                                if let Some(sid) = cfg
                                    .settings
                                    .active_single_sub_id
                                    .clone()
                                    .or_else(|| {
                                        cfg.subscriptions
                                            .iter()
                                            .find(|s| s.enabled)
                                            .map(|s| s.id.clone())
                                    })
                                    .or_else(|| cfg.subscriptions.first().map(|s| s.id.clone()))
                                {
                                    let _ = refresh_single_http_sub_inner(&st, &sid).await;
                                }
                            } else {
                                let _ = st.core.refresh_providers(&cfg).await;
                            }
                            let _ = handle.emit("tray-state-updated", ());
                        });
                    }
                    "restart_core" => {
                        let handle = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let st = handle.state::<AppState>();
                            let cfg = st.config.lock().await.clone();
                            let _ = st.core.restart(&cfg).await;
                            let _ = handle.emit("tray-state-updated", ());
                        });
                    }
                    "open_config_dir" => {
                        let dir = store::app_data_dir().display().to_string();
                        let _ = updater::open_external_target(&dir);
                    }
                    "quit" => {
                        let handle = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let st = handle.state::<AppState>();
                            st.skip_exit_cleanup.store(true, Ordering::SeqCst);
                            let cfg = st.config.lock().await.clone();
                            if cfg.settings.system_proxy {
                                let _ = sysproxy::apply_system_proxy(
                                    false,
                                    cfg.settings.mixed_port,
                                    &[],
                                );
                            }
                            let _ = st.core.stop().await;
                            handle.exit(0);
                        });
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_window(tray.app_handle());
                    }
                })
                .build(app)?;

            let tray_controls = TrayControls {
                tray,
                mode_rule,
                mode_global,
                mode_direct,
                sys_proxy: sys_proxy_i,
                tun_mode: tun_mode_i,
            };
            let tray_slot = tray_arc.clone();
            let init_cfg_for_tray = initial_cfg.clone();
            let app_handle_boot = app.handle().clone();
            let config_boot = config_arc.clone();
            let core_boot = core_arc.clone();
            tauri::async_runtime::spawn(async move {
                *tray_slot.lock().await = Some(tray_controls);
                {
                    let st = app_handle_boot.state::<AppState>();
                    sync_tray_menu(&st, &init_cfg_for_tray).await;
                }

                // Always auto-start Mihomo core on launch; if TUN permission was lost (e.g. after reboot
                // or binary upgrade), gracefully fall back to enable_tun=false instead of failing startup.
                let mut boot_cfg = init_cfg_for_tray;
                if boot_cfg.settings.enable_tun {
                    let bin = MihomoManager::find_binary();
                    if !sysproxy::check_tun_permission(bin.as_deref()).ready {
                        boot_cfg.settings.enable_tun = false;
                        {
                            let mut g = config_boot.lock().await;
                            g.settings.enable_tun = false;
                            let _ = store::save_config(&g);
                        }
                        core_boot
                            .push_log(
                                "warn",
                                "检测到当前未具备 TUN 权限，已自动回退为非 TUN 启动（可随时在界面重新授权开启）",
                            )
                            .await;
                        let st = app_handle_boot.state::<AppState>();
                        sync_tray_menu(&st, &boot_cfg).await;
                    }
                }

                if let Err(e) = core_boot.start(&boot_cfg).await {
                    core_boot
                        .push_log("error", format!("启动内核失败: {}", e))
                        .await;
                } else if boot_cfg.settings.system_proxy {
                    let _ = sysproxy::apply_system_proxy(
                        true,
                        boot_cfg.settings.mixed_port,
                        &boot_cfg.settings.bypass_domains,
                    );
                }
                let _ = app_handle_boot.emit("tray-state-updated", ());
            });

            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_app_state,
            start_core,
            stop_core,
            restart_core,
            clear_cache,
            open_config_dir,
            set_mode,
            toggle_system_proxy,
            toggle_tun,
            grant_tun_permission,
            toggle_autostart,
            update_settings,
            import_url_subscription,
            save_subscription,
            save_uploaded_subscription,
            get_subscription_yaml,
            save_subscription_yaml,
            activate_single_subscription,
            inspect_subscription_config,
            delete_subscription,
            toggle_subscription,
            refresh_subscription,
            refresh_providers,
            save_proxy_group,
            reorder_proxy_groups,
            reorder_single_sub_groups,
            apply_builtin_ruleset,
            get_rule_providers,
            update_rule_provider,
            delete_proxy_group,
            save_rule,
            toggle_rule,
            delete_rule,
            get_proxies,
            select_proxy,
            test_group_delay,
            test_proxy_delay,
            get_traffic,
            get_connections,
            close_connection,
            close_all_connections,
            get_logs,
            clear_logs,
            get_generated_yaml,
            check_app_update,
            download_app_update,
            check_core_update,
            upgrade_mihomo_core,
            open_external_url,
            open_downloaded_folder,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Mihomo Desktop application");

    let cleanup_core = app.state::<AppState>().core.clone();
    let cleanup_cfg = app.state::<AppState>().config.clone();
    let cleanup_skip = app.state::<AppState>().skip_exit_cleanup.clone();

    app.run(move |app_handle, event| {
        #[cfg(target_os = "macos")]
        if let RunEvent::Reopen {
            has_visible_windows: false,
            ..
        } = event
        {
            show_main_window(app_handle);
            return;
        }
        let _ = app_handle;
        if let RunEvent::Exit = event {
            if cleanup_skip.load(Ordering::SeqCst) {
                return;
            }
            tauri::async_runtime::block_on(async {
                let cfg = cleanup_cfg.lock().await.clone();
                if cfg.settings.system_proxy {
                    let _ = sysproxy::apply_system_proxy(false, cfg.settings.mixed_port, &[]);
                }
                let _ = cleanup_core.stop().await;
            });
        }
    });
}
