mod config_gen;
mod mihomo;
mod models;
mod store;
mod sysproxy;

use chrono::Local;
use mihomo::MihomoManager;
use models::{
    AppConfig, AppSettings, AppStateSnapshot, ConnectionsSnapshot, CustomProxyGroup, CustomRule,
    LogEntry, ProxiesOverview, Subscription, SubscriptionInspection, SubscriptionYamlPayload,
    TrafficSnapshot,
};
use std::collections::HashMap;
use std::path::Path;
use std::process::Command;
use std::sync::Arc;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Manager, RunEvent, State, WindowEvent};
use tokio::sync::Mutex;
use uuid::Uuid;

pub struct AppState {
    pub config: Arc<Mutex<AppConfig>>,
    pub core: Arc<MihomoManager>,
}

async fn snapshot(state: &AppState) -> AppStateSnapshot {
    let cfg = state.config.lock().await.clone();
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
    let dir = store::app_data_dir();
    #[cfg(target_os = "linux")]
    let status = Command::new("xdg-open").arg(&dir).spawn();
    #[cfg(target_os = "macos")]
    let status = Command::new("open").arg(&dir).spawn();
    #[cfg(target_os = "windows")]
    let status = Command::new("explorer").arg(&dir).spawn();

    status.map_err(|e| format!("打开目录失败: {}", e))?;
    Ok(())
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

    sysproxy::apply_system_proxy(enable, cfg.settings.mixed_port, &cfg.settings.bypass_domains)
        .map_err(|e| e.to_string())?;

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

#[tauri::command]
async fn toggle_tun(state: State<'_, AppState>, enable: bool) -> Result<AppStateSnapshot, String> {
    if enable {
        let bin = MihomoManager::find_binary()
            .ok_or_else(|| "未找到 mihomo 内核二进制文件".to_string())?;
        let perm = sysproxy::check_tun_permission(Some(&bin));
        if !perm.ready {
            state
                .core
                .push_log("info", "请求系统管理员弹窗自动授予 TUN 权限...")
                .await;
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

    let cfg = {
        let mut guard = state.config.lock().await;
        guard.settings.enable_tun = enable;
        store::save_config(&guard).map_err(|e| e.to_string())?;
        guard.clone()
    };

    let (running, _) = state.core.is_running().await;
    if running {
        if let Err(err) = state.core.restart(&cfg).await {
            let mut guard = state.config.lock().await;
            guard.settings.enable_tun = !enable;
            let _ = store::save_config(&guard);
            let _ = state.core.start(&guard).await;
            return Err(format!("切换 TUN 失败，已自动回滚: {}", err));
        }
    } else {
        let _ = config_gen::write_mihomo_config(&cfg);
    }

    Ok(snapshot(&state).await)
}

#[tauri::command]
async fn grant_tun_permission(state: State<'_, AppState>) -> Result<AppStateSnapshot, String> {
    let bin = MihomoManager::find_binary()
        .ok_or_else(|| "未找到 mihomo 内核二进制文件".to_string())?;
    tokio::task::spawn_blocking(move || sysproxy::grant_tun_permission(&bin))
        .await
        .map_err(|e| format!("权限授权任务异常: {}", e))?
        .map_err(|e| e.to_string())?;
    state.core.push_log("info", "已完成 TUN 权限授权").await;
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

    let (running, _) = state.core.is_running().await;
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
        }
    } else {
        let _ = config_gen::write_mihomo_config(&new_cfg);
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

async fn fetch_remote_subscription_meta(url: &str) -> (Option<String>, Option<String>) {
    let client = match reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .user_agent("clash.meta")
        .build()
    {
        Ok(c) => c,
        Err(_) => return (None, None),
    };

    let Ok(resp) = client.get(url).send().await else {
        return (None, None);
    };
    if !resp.status().is_success() {
        return (None, None);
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

    (detected_name, body)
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

    let (header_name, fetched_yaml) = fetch_remote_subscription_meta(&trimmed).await;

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

    let cfg = {
        let mut guard = state.config.lock().await;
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

    let sub_id = if id.trim().is_empty() {
        format!("sub-{}", &Uuid::new_v4().to_string()[..8])
    } else {
        id
    };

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

    let cfg = {
        let mut guard = state.config.lock().await;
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
    if name.trim().is_empty() {
        return Err("订阅名称不能为空".to_string());
    }
    if !yaml_content.trim().is_empty() {
        serde_yaml::from_str::<serde_yaml::Value>(&yaml_content)
            .map_err(|e| format!("YAML 语法校验失败: {}", e))?;
        store::write_uploaded_provider_content(&id, &yaml_content).map_err(|e| e.to_string())?;
    }

    let cfg = {
        let mut guard = state.config.lock().await;
        if let Some(sub) = guard.subscriptions.iter_mut().find(|s| s.id == id) {
            sub.name = name.trim().to_string();
            if sub.kind == "http" && !url.trim().is_empty() {
                sub.url = url.trim().to_string();
            }
            sub.interval = interval;
            sub.updated_at = Some(Local::now().format("%Y-%m-%d %H:%M").to_string());
        }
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
async fn activate_single_subscription(
    state: State<'_, AppState>,
    id: String,
) -> Result<AppStateSnapshot, String> {
    let cfg = {
        let mut guard = state.config.lock().await;
        guard.settings.active_single_sub_id = Some(id);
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
async fn inspect_subscription_config(id: String) -> Result<SubscriptionInspection, String> {
    Ok(config_gen::inspect_subscription_yaml(&id))
}

#[tauri::command]
async fn delete_subscription(
    state: State<'_, AppState>,
    id: String,
) -> Result<AppStateSnapshot, String> {
    let cfg = {
        let mut guard = state.config.lock().await;
        guard.subscriptions.retain(|s| s.id != id);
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
        guard.clone()
    };

    let cached = store::provider_file_path(&id);
    if cached.exists() {
        let _ = std::fs::remove_file(cached);
    }

    state
        .core
        .reload_config(&cfg)
        .await
        .map_err(|e| e.to_string())?;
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
    Ok(snapshot(&state).await)
}

#[tauri::command]
async fn refresh_providers(state: State<'_, AppState>) -> Result<usize, String> {
    let cfg = state.config.lock().await.clone();
    let count = state
        .core
        .refresh_providers(&cfg)
        .await
        .map_err(|e| e.to_string())?;

    let now = Local::now().format("%Y-%m-%d %H:%M").to_string();
    {
        let mut guard = state.config.lock().await;
        for sub in guard.subscriptions.iter_mut().filter(|s| s.enabled) {
            sub.updated_at = Some(now.clone());
        }
        let _ = store::save_config(&guard);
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
    if group.id.trim().is_empty() {
        group.id = format!("grp-{}", &Uuid::new_v4().to_string()[..8]);
    }

    let cfg = {
        let mut guard = state.config.lock().await;
        if let Some(existing) = guard.proxy_groups.iter_mut().find(|g| g.id == group.id) {
            let old_name = existing.name.clone();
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
    let cfg = {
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
        if let Some(rname) = removed_name {
            let fallback_target = guard
                .proxy_groups
                .first()
                .map(|g| g.name.clone())
                .unwrap_or_else(|| "DIRECT".to_string());
            for r in &mut guard.rules {
                if r.action == rname {
                    r.action = fallback_target.clone();
                }
            }
        }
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
async fn save_rule(
    state: State<'_, AppState>,
    mut rule: CustomRule,
) -> Result<AppStateSnapshot, String> {
    rule.payload = rule.payload.trim().to_string();
    if rule.payload.is_empty() {
        return Err("匹配内容不能为空".to_string());
    }
    if rule.id.trim().is_empty() {
        rule.id = format!("rule-{}", &Uuid::new_v4().to_string()[..8]);
    }

    let cfg = {
        let mut guard = state.config.lock().await;
        if let Some(existing) = guard.rules.iter_mut().find(|r| r.id == rule.id) {
            *existing = rule;
        } else {
            guard.rules.insert(0, rule);
        }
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
        .map_err(|e| e.to_string())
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

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

pub fn run() {
    let initial_cfg = store::load_config().unwrap_or_default();
    let config_arc = Arc::new(Mutex::new(initial_cfg.clone()));
    let core_arc = Arc::new(MihomoManager::new());

    let app_state = AppState {
        config: config_arc.clone(),
        core: core_arc.clone(),
    };

    let app = tauri::Builder::default()
        .manage(app_state)
        .setup(move |app| {
            let show_i = MenuItem::with_id(app, "show", "打开 Mihomo", true, None::<&str>)?;
            let sep1 = PredefinedMenuItem::separator(app)?;
            let mode_rule = MenuItem::with_id(app, "mode_rule", "规则模式 (Rule)", true, None::<&str>)?;
            let mode_global =
                MenuItem::with_id(app, "mode_global", "全局模式 (Global)", true, None::<&str>)?;
            let mode_direct =
                MenuItem::with_id(app, "mode_direct", "直连模式 (Direct)", true, None::<&str>)?;
            let sep2 = PredefinedMenuItem::separator(app)?;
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
                    &quit_i,
                ],
            )?;

            let tray_icon = tauri::image::Image::from_bytes(include_bytes!("../icons/tray.png"))?;

            let _tray = TrayIconBuilder::with_id("main-tray")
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
                        });
                    }
                    "quit" => {
                        let handle = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let st = handle.state::<AppState>();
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

            // Always auto-start Mihomo core on launch
            let cfg_clone = initial_cfg.clone();
            let core_clone = core_arc.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(e) = core_clone.start(&cfg_clone).await {
                    core_clone
                        .push_log("error", format!("启动内核失败: {}", e))
                        .await;
                } else if cfg_clone.settings.system_proxy {
                    let _ = sysproxy::apply_system_proxy(
                        true,
                        cfg_clone.settings.mixed_port,
                        &cfg_clone.settings.bypass_domains,
                    );
                }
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
        ])
        .build(tauri::generate_context!())
        .expect("error while building Mihomo Desktop application");

    let cleanup_core = app.state::<AppState>().core.clone();
    let cleanup_cfg = app.state::<AppState>().config.clone();

    app.run(move |_app_handle, event| {
        if let RunEvent::Exit = event {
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
