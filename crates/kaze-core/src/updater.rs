use crate::mihomo::MihomoManager;
use crate::models::{AppConfig, AppUpdateInfo, CoreUpdateInfo, DownloadedUpdateResult};
use crate::store;
use anyhow::{anyhow, Context, Result};
use flate2::read::GzDecoder;
use reqwest::Client;
use serde::Deserialize;
use std::cmp::Ordering;
use std::fs;
use std::io::Cursor;
use std::path::Path;
use std::process::Command;
use std::time::Duration;

pub const APP_REPO: &str = "zhiyang66/mio";
pub const CORE_REPO: &str = "MetaCubeX/mihomo";

#[derive(Debug, Deserialize)]
struct GithubAsset {
    name: String,
    size: u64,
    browser_download_url: String,
}

#[derive(Debug, Deserialize)]
struct GithubRelease {
    tag_name: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    published_at: Option<String>,
    html_url: String,
    #[serde(default)]
    assets: Vec<GithubAsset>,
}

fn user_agent() -> String {
    format!("mio-desktop/{}", env!("CARGO_PKG_VERSION"))
}

fn build_http_client(local_proxy_port: Option<u16>, timeout_secs: u64) -> Result<Client> {
    let mut builder = Client::builder()
        .user_agent(user_agent())
        .timeout(Duration::from_secs(timeout_secs));
    if let Some(port) = local_proxy_port {
        let proxy = reqwest::Proxy::all(format!("http://127.0.0.1:{}", port))
            .context("构建本地代理客户端失败")?;
        builder = builder.proxy(proxy);
    } else {
        builder = builder.no_proxy();
    }
    builder.build().context("初始化更新 HTTP 客户端失败")
}

async fn get_response_with_fallback(
    cfg: &AppConfig,
    core_running: bool,
    url: &str,
    timeout_secs: u64,
    accept: &str,
) -> Result<(reqwest::StatusCode, reqwest::header::HeaderMap, Vec<u8>, String)> {
    let try_once = |proxy_port: Option<u16>| async move {
        let client = build_http_client(proxy_port, timeout_secs)?;
        let resp = client
            .get(url)
            .header("Accept", accept)
            .send()
            .await
            .with_context(|| format!("请求失败: {}", url))?;
        let status = resp.status();
        let headers = resp.headers().clone();
        let final_url = resp.url().to_string();
        let bytes = resp.bytes().await.context("读取响应内容失败")?.to_vec();
        Ok::<_, anyhow::Error>((status, headers, bytes, final_url))
    };

    let mut proxy_res: Option<(reqwest::StatusCode, reqwest::header::HeaderMap, Vec<u8>, String)> =
        None;
    if core_running {
        if let Ok(res) = try_once(Some(cfg.settings.mixed_port)).await {
            if res.0.is_success() || res.0 == reqwest::StatusCode::NOT_FOUND {
                return Ok(res);
            }
            proxy_res = Some(res);
        }
    }
    match try_once(None).await {
        Ok(res) => {
            if res.0.is_success() || res.0 == reqwest::StatusCode::NOT_FOUND || proxy_res.is_none() {
                Ok(res)
            } else {
                Ok(proxy_res.unwrap())
            }
        }
        Err(err) => {
            if let Some(prev) = proxy_res {
                Ok(prev)
            } else {
                Err(err)
            }
        }
    }
}

async fn get_bytes_with_fallback(
    cfg: &AppConfig,
    core_running: bool,
    url: &str,
    timeout_secs: u64,
    accept: &str,
) -> Result<(reqwest::StatusCode, Vec<u8>)> {
    let (status, _, bytes, _) =
        get_response_with_fallback(cfg, core_running, url, timeout_secs, accept).await?;
    Ok((status, bytes))
}

fn format_github_api_error(
    repo: &str,
    status: reqwest::StatusCode,
    headers: &reqwest::header::HeaderMap,
    body: &[u8],
) -> String {
    let body_lower = String::from_utf8_lossy(body).to_lowercase();
    let remaining_zero = headers
        .get("x-ratelimit-remaining")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim() == "0")
        .unwrap_or(false);
    let is_rate_limited = status == reqwest::StatusCode::TOO_MANY_REQUESTS
        || (status == reqwest::StatusCode::FORBIDDEN
            && (remaining_zero || body_lower.contains("rate limit") || body_lower.is_empty()));

    if is_rate_limited {
        let reset_hint = headers
            .get("x-ratelimit-reset")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.trim().parse::<i64>().ok())
            .and_then(|ts| chrono::DateTime::from_timestamp(ts, 0))
            .map(|dt| {
                let local = dt.with_timezone(&chrono::Local);
                format!("（预计 {} 恢复）", local.format("%H:%M"))
            })
            .unwrap_or_default();
        return format!(
            "GitHub API 当前出口 IP 已触发限流 (HTTP {}，多见于共享代理节点)，请切换至其他节点或稍后重试{}，也可点击「GitHub Releases」直接查看",
            status.as_u16(),
            reset_hint
        );
    }

    if status == reqwest::StatusCode::FORBIDDEN {
        return format!(
            "访问 GitHub ({}) 被拒绝 (HTTP 403)，可能是当前代理节点 IP 受限，请切换节点后重试",
            repo
        );
    }

    format!("GitHub Releases 接口返回状态 {}", status)
}

fn parse_expanded_assets_html(repo: &str, tag: &str, html: &str) -> Vec<GithubAsset> {
    let prefix_lower = format!("/{}/releases/download/{}/", repo, tag).to_ascii_lowercase();
    let Ok(re) = regex::Regex::new(r#"href="([^"]+)""#) else {
        return Vec::new();
    };
    let mut seen = std::collections::HashSet::new();
    let mut assets = Vec::new();
    for cap in re.captures_iter(html) {
        let Some(href) = cap.get(1).map(|m| m.as_str()) else {
            continue;
        };
        if href.len() > prefix_lower.len()
            && href[..prefix_lower.len()].eq_ignore_ascii_case(&prefix_lower)
        {
            let rest = &href[prefix_lower.len()..];
            let clean = rest.split(['?', '#']).next().unwrap_or("");
            if !clean.is_empty() && !clean.contains('/') && seen.insert(clean.to_string()) {
                assets.push(GithubAsset {
                    name: clean.to_string(),
                    size: 0,
                    browser_download_url: format!("https://github.com{}", href),
                });
            }
        }
    }
    assets
}

async fn fetch_release_via_web_fallback(
    cfg: &AppConfig,
    core_running: bool,
    repo: &str,
) -> Option<GithubRelease> {
    let latest_web = format!("https://github.com/{}/releases/latest", repo);
    let (status, _, _, final_url) =
        get_response_with_fallback(cfg, core_running, &latest_web, 15, "text/html").await.ok()?;
    if !status.is_success() {
        return None;
    }
    let marker = "/releases/tag/";
    let tag_idx = final_url.find(marker)?;
    let tag = final_url[tag_idx + marker.len()..]
        .split(['?', '#', '/'])
        .next()
        .unwrap_or("")
        .trim()
        .to_string();
    if tag.is_empty() {
        return None;
    }

    let assets_url = format!("https://github.com/{}/releases/expanded_assets/{}", repo, tag);
    let assets = match get_response_with_fallback(cfg, core_running, &assets_url, 15, "text/html").await {
        Ok((st, _, body, _)) if st.is_success() => {
            parse_expanded_assets_html(repo, &tag, &String::from_utf8_lossy(&body))
        }
        _ => Vec::new(),
    };

    Some(GithubRelease {
        tag_name: tag.clone(),
        name: Some(format!("Release {}", tag)),
        body: Some(format!(
            "> 当前出口 IP 触发了 GitHub API 限流，已自动通过网页通道获取最新版本 **`{}`** 及安装包直链。\n\n如需查看完整版本说明，请点击左下角 **GitHub Releases**。",
            tag
        )),
        published_at: None,
        html_url: final_url,
        assets,
    })
}

async fn fetch_latest_github_release(
    cfg: &AppConfig,
    core_running: bool,
    repo: &str,
) -> Result<Option<GithubRelease>> {
    let api_url = format!("https://api.github.com/repos/{}/releases/latest", repo);
    let (status, headers, bytes, _) =
        get_response_with_fallback(cfg, core_running, &api_url, 15, "application/vnd.github+json")
            .await
            .context("连接 GitHub Releases 失败，请检查网络连接或代理状态")?;

    if status == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }

    if status == reqwest::StatusCode::FORBIDDEN || status == reqwest::StatusCode::TOO_MANY_REQUESTS {
        if let Some(web_rel) = fetch_release_via_web_fallback(cfg, core_running, repo).await {
            return Ok(Some(web_rel));
        }
        return Err(anyhow!(format_github_api_error(repo, status, &headers, &bytes)));
    }

    if !status.is_success() {
        return Err(anyhow!(format_github_api_error(repo, status, &headers, &bytes)));
    }

    let release: GithubRelease =
        serde_json::from_slice(&bytes).context("解析 GitHub Release 数据失败")?;
    Ok(Some(release))
}

fn extract_semver_token(raw: &str) -> String {
    let trimmed = raw.trim();
    for part in trimmed.split_whitespace() {
        let p = part.trim_start_matches(['v', 'V']);
        if p.chars().next().map(|c| c.is_ascii_digit()).unwrap_or(false) && p.contains('.') {
            return p.to_string();
        }
    }
    trimmed.trim_start_matches(['v', 'V']).to_string()
}

fn parse_version_parts(raw: &str) -> (Vec<u64>, bool) {
    let token = extract_semver_token(raw);
    let (core_part, pre) = match token.split_once('-') {
        Some((c, p)) => (c, !p.is_empty()),
        None => (token.as_str(), false),
    };
    let core_part = core_part.split('+').next().unwrap_or(core_part);
    let nums: Vec<u64> = core_part
        .split('.')
        .map(|s| s.parse::<u64>().unwrap_or(0))
        .collect();
    (nums, pre)
}

/// Returns Ordering::Greater when `latest` is strictly newer than `current`.
pub fn compare_versions(current: &str, latest: &str) -> Ordering {
    let (cur_nums, cur_pre) = parse_version_parts(current);
    let (lat_nums, lat_pre) = parse_version_parts(latest);
    let max_len = cur_nums.len().max(lat_nums.len());
    for i in 0..max_len {
        let a = *cur_nums.get(i).unwrap_or(&0);
        let b = *lat_nums.get(i).unwrap_or(&0);
        match b.cmp(&a) {
            Ordering::Equal => continue,
            ord => return ord,
        }
    }
    // Stable release is newer than prerelease of same version
    match (cur_pre, lat_pre) {
        (true, false) => Ordering::Greater,
        (false, true) => Ordering::Less,
        _ => Ordering::Equal,
    }
}

fn current_platform_arch() -> (&'static str, &'static str) {
    (std::env::consts::OS, std::env::consts::ARCH)
}

fn pick_app_asset<'a>(assets: &'a [GithubAsset], os: &str, arch: &str) -> Option<&'a GithubAsset> {
    let score = |name: &str| -> i32 {
        let l = name.to_lowercase();
        if l.ends_with(".sig") || l.ends_with(".sha256") || l.ends_with(".txt") || l.ends_with(".json")
        {
            return -100;
        }
        let arch_match = match arch {
            "aarch64" => l.contains("aarch64") || l.contains("arm64"),
            "x86_64" => {
                l.contains("x86_64")
                    || l.contains("amd64")
                    || l.contains("x64")
                    || (!l.contains("aarch64") && !l.contains("arm64"))
            }
            _ => true,
        };
        if !arch_match {
            return -50;
        }
        match os {
            "linux" => {
                let prefer_appimage = std::env::var("APPIMAGE").is_ok();
                let prefer_rpm = !prefer_appimage
                    && !Path::new("/usr/bin/dpkg").exists()
                    && Path::new("/usr/bin/rpm").exists();
                if l.ends_with(".appimage") {
                    if prefer_appimage { 110 } else { 90 }
                } else if l.ends_with(".deb") {
                    if prefer_appimage || prefer_rpm { 80 } else { 100 }
                } else if l.ends_with(".rpm") {
                    if prefer_rpm { 105 } else { 70 }
                } else {
                    -10
                }
            }
            "macos" => {
                if l.ends_with(".dmg") {
                    100
                } else if l.ends_with(".app.tar.gz") {
                    80
                } else {
                    -10
                }
            }
            "windows" => {
                if l.ends_with("-setup.exe") || l.ends_with(".exe") {
                    100
                } else if l.ends_with(".msi") {
                    90
                } else {
                    -10
                }
            }
            "openwrt" => {
                if l.ends_with(".ipk") {
                    100
                } else if l.contains("openwrt") && l.ends_with(".tar.gz") {
                    85
                } else {
                    -10
                }
            }
            _ => -10,
        }
    };

    assets
        .iter()
        .filter_map(|a| {
            let s = score(&a.name);
            if s > 0 { Some((s, a)) } else { None }
        })
        .max_by_key(|(s, _)| *s)
        .map(|(_, a)| a)
}

fn core_asset_spec(os: &str, arch: &str) -> (&'static str, &'static str, &'static str) {
    match (os, arch) {
        ("linux", "x86_64") => ("mihomo-linux-amd64-v2-", ".gz", "linux-amd64"),
        ("linux", "aarch64") => ("mihomo-linux-arm64-", ".gz", "linux-arm64"),
        ("linux", "arm") => ("mihomo-linux-armv7-", ".gz", "linux-armv7"),
        ("macos", "aarch64") => ("mihomo-darwin-arm64-", ".gz", "darwin-arm64"),
        ("macos", "x86_64") => ("mihomo-darwin-amd64-v2-", ".gz", "darwin-amd64"),
        ("windows", "x86_64") => ("mihomo-windows-amd64-v2-", ".zip", "windows-amd64"),
        ("windows", "aarch64") => ("mihomo-windows-arm64-", ".zip", "windows-arm64"),
        _ => ("mihomo-linux-amd64-v2-", ".gz", "linux-amd64"),
    }
}

fn pick_core_asset<'a>(assets: &'a [GithubAsset], os: &str, arch: &str) -> Option<&'a GithubAsset> {
    let (prefix, ext, _) = core_asset_spec(os, arch);
    // Prefer exact v2 prefix excluding go12x/compatible; fallback to base prefix if v2 missing
    let find_with_prefix = |pfx: &str| {
        assets.iter().find(|a| {
            let n = &a.name;
            n.starts_with(pfx)
                && n.ends_with(ext)
                && !n.contains("go12")
                && !n.contains("compatible")
                && !n.contains("alpha")
        })
    };

    find_with_prefix(prefix).or_else(|| {
        let fallback_prefix = prefix.replace("-v2-", "-");
        if fallback_prefix != prefix {
            find_with_prefix(&fallback_prefix)
        } else {
            None
        }
    })
}

pub fn sanitize_filename(name: &str) -> String {
    let base = Path::new(name)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("update-package");
    let cleaned: String = base
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect();
    if cleaned.is_empty() || cleaned == "." || cleaned == ".." {
        "update-package".to_string()
    } else {
        cleaned
    }
}

pub async fn check_app_update(cfg: &AppConfig, core_running: bool) -> Result<AppUpdateInfo> {
    check_app_update_for_target(cfg, core_running, None).await
}

pub async fn check_app_update_for_target(
    cfg: &AppConfig,
    core_running: bool,
    os_override: Option<&str>,
) -> Result<AppUpdateInfo> {
    let current = env!("CARGO_PKG_VERSION").to_string();
    let repo_url = format!("https://github.com/{}", APP_REPO);
    let releases_url = format!("{}/releases", repo_url);

    let Some(release) = fetch_latest_github_release(cfg, core_running, APP_REPO).await? else {
        return Ok(AppUpdateInfo {
            current_version: current.clone(),
            latest_version: current,
            has_update: false,
            release_name: "暂未发布正式版本".to_string(),
            release_notes: "当前仓库尚未发布 GitHub Release；推送 v* 版本标签（例如 v1.0.2）后将自动触发多端打包并发布。".to_string(),
            published_at: None,
            html_url: releases_url,
            asset_name: None,
            asset_size: None,
            download_url: None,
            repo_url,
            message: "尚未发布远端 Release，当前运行本地最新版本".to_string(),
        });
    };
    let latest_clean = extract_semver_token(&release.tag_name);
    let has_update = compare_versions(&current, &release.tag_name) == Ordering::Greater;
    let (detected_os, arch) = current_platform_arch();
    let os = os_override.unwrap_or(detected_os);
    let matched = pick_app_asset(&release.assets, os, arch);

    let message = if has_update {
        format!("发现新版本 v{}，支持一键下载并自动安装", latest_clean)
    } else {
        format!("当前已是最新版本 v{}", current)
    };

    Ok(AppUpdateInfo {
        current_version: current,
        latest_version: latest_clean,
        has_update,
        release_name: release
            .name
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| release.tag_name.clone()),
        release_notes: release
            .body
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "本次版本未填写更新日志。".to_string()),
        published_at: release.published_at,
        html_url: release.html_url,
        asset_name: matched.map(|a| a.name.clone()),
        asset_size: matched.and_then(|a| if a.size > 0 { Some(a.size) } else { None }),
        download_url: matched.map(|a| a.browser_download_url.clone()),
        repo_url,
        message,
    })
}

pub async fn download_app_update(
    cfg: &AppConfig,
    core_running: bool,
    download_url: &str,
    asset_name: &str,
) -> Result<DownloadedUpdateResult> {
    let trimmed = download_url.trim();
    let parsed = reqwest::Url::parse(trimmed)
        .map_err(|_| anyhow!("无效的下载地址"))?;
    let allowed_repos = [APP_REPO, "zhiyang66/mihomo-desktop"];
    let host_ok = parsed.scheme() == "https" && parsed.host_str() == Some("github.com");
    let path_ok = allowed_repos
        .iter()
        .any(|repo| parsed.path().starts_with(&format!("/{}/releases/", repo)))
        && !parsed.path_segments().map(|mut segs| segs.any(|s| s == "..")).unwrap_or(true);
    if !host_ok || !path_ok {
        return Err(anyhow!("仅允许从官方 GitHub Releases 仓库下载安装包"));
    }

    let (status, bytes) =
        get_bytes_with_fallback(cfg, core_running, trimmed, 180, "application/octet-stream")
            .await
            .context("下载安装包失败，请检查网络连接")?;

    if !status.is_success() || bytes.is_empty() {
        return Err(anyhow!("下载安装包失败，服务端返回状态 {}", status));
    }
    if bytes.len() > 256 * 1024 * 1024 {
        return Err(anyhow!("安装包体积超出安全限制 (256 MB)"));
    }

    let dir = dirs::download_dir().unwrap_or_else(|| store::app_data_dir().join("updates"));
    fs::create_dir_all(&dir).with_context(|| format!("创建下载目录失败: {}", dir.display()))?;

    let safe_name = sanitize_filename(asset_name);
    let final_path = dir.join(&safe_name);
    let part_path = dir.join(format!("{}.part", safe_name));

    fs::write(&part_path, &bytes).context("写入安装包临时文件失败")?;
    fs::rename(&part_path, &final_path).context("保存安装包文件失败")?;

    #[cfg(target_os = "linux")]
    if safe_name.to_lowercase().ends_with(".appimage") {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&final_path, fs::Permissions::from_mode(0o755));
    }

    Ok(DownloadedUpdateResult {
        file_path: final_path.display().to_string(),
        size_bytes: bytes.len() as u64,
    })
}

pub async fn check_core_update(
    cfg: &AppConfig,
    core_running: bool,
    current_version: &str,
) -> Result<CoreUpdateInfo> {
    let release = fetch_latest_github_release(cfg, core_running, CORE_REPO)
        .await?
        .ok_or_else(|| anyhow!("未找到 MetaCubeX/mihomo 正式 Release"))?;
    let (os, arch) = current_platform_arch();
    let (_, _, target_label) = core_asset_spec(os, arch);
    let matched = pick_core_asset(&release.assets, os, arch);

    let cur_clean = extract_semver_token(current_version);
    let lat_clean = extract_semver_token(&release.tag_name);
    let has_update = if cur_clean.is_empty() || cur_clean == "unknown" {
        true
    } else {
        compare_versions(&cur_clean, &lat_clean) == Ordering::Greater
    };

    let message = if has_update {
        format!("发现 Mihomo 新版本 v{}，可一键下载并平滑切换", lat_clean)
    } else {
        format!("当前 Mihomo 内核 v{} 已是最新版本", cur_clean)
    };

    Ok(CoreUpdateInfo {
        current_version: if cur_clean.is_empty() {
            "unknown".to_string()
        } else {
            format!("v{}", cur_clean)
        },
        latest_version: format!("v{}", lat_clean),
        has_update,
        published_at: release.published_at,
        html_url: release.html_url,
        asset_name: matched.map(|a| a.name.clone()),
        asset_size: matched.and_then(|a| if a.size > 0 { Some(a.size) } else { None }),
        download_url: matched.map(|a| a.browser_download_url.clone()),
        target: target_label.to_string(),
        message,
    })
}

fn unpack_core_archive(archive_bytes: &[u8], asset_name: &str, dest_path: &Path) -> Result<()> {
    if asset_name.ends_with(".gz") {
        // Stream directly to disk to keep peak RAM low on memory-constrained OpenWrt routers
        let mut decoder = GzDecoder::new(Cursor::new(archive_bytes));
        let mut out_file = fs::File::create(dest_path).context("创建新内核文件失败")?;
        let written = std::io::copy(&mut decoder, &mut out_file).context("解压 .gz 内核包失败")?;
        drop(out_file);
        if written < 1024 * 1024 {
            let _ = fs::remove_file(dest_path);
            return Err(anyhow!("解压后的内核文件体积异常，已中止替换"));
        }
    } else if asset_name.ends_with(".zip") {
        let mut archive = zip::ZipArchive::new(Cursor::new(archive_bytes))
            .context("打开 .zip 内核压缩包失败")?;
        let mut found = false;
        for i in 0..archive.len() {
            let mut file = archive.by_index(i)?;
            if file.name().to_lowercase().ends_with(".exe") {
                let mut out_file = fs::File::create(dest_path).context("创建新内核 .exe 失败")?;
                let written = std::io::copy(&mut file, &mut out_file)
                    .context("解压 Windows 内核 .exe 失败")?;
                drop(out_file);
                if written < 1024 * 1024 {
                    let _ = fs::remove_file(dest_path);
                    return Err(anyhow!("解压后的内核文件体积异常，已中止替换"));
                }
                found = true;
                break;
            }
        }
        if !found {
            return Err(anyhow!("压缩包中未找到 mihomo 可执行文件"));
        }
    } else {
        return Err(anyhow!("不支持的内核归档格式: {}", asset_name));
    }

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let perms = fs::Permissions::from_mode(0o755);
        fs::set_permissions(dest_path, perms).context("设置新内核可执行权限失败")?;
    }

    Ok(())
}

pub async fn upgrade_mihomo_core<F>(
    cfg: &AppConfig,
    core: &MihomoManager,
    check_tun_ready: F,
    start_after_install: bool,
) -> Result<(String, bool)>
where
    F: Fn(&Path) -> bool,
{
    let (running_before, _) = core.is_running().await;
    let cur_ver = core
        .cached_version()
        .await
        .unwrap_or_else(|| "v0.0.0".to_string());
    let info = check_core_update(cfg, running_before, &cur_ver).await?;

    let download_url = info
        .download_url
        .as_deref()
        .ok_or_else(|| anyhow!("未在最新版本中找到适配当前平台 ({}) 的 Mihomo 内核包", info.target))?;
    let asset_name = info.asset_name.as_deref().unwrap_or("mihomo.gz");

    core.push_log(
        "info",
        format!("开始下载 Mihomo 内核 {} ({})", info.latest_version, asset_name),
    )
    .await;

    let (http_status, bytes) = get_bytes_with_fallback(
        cfg,
        running_before,
        download_url,
        180,
        "application/octet-stream",
    )
    .await
    .context("下载 Mihomo 内核包失败")?;

    if !http_status.is_success() || bytes.is_empty() {
        return Err(anyhow!("下载 Mihomo 内核失败，状态码 {}", http_status));
    }

    let managed_path = MihomoManager::managed_binary_path();
    let bin_dir = managed_path
        .parent()
        .ok_or_else(|| anyhow!("无法定位内核安装目录"))?;
    fs::create_dir_all(bin_dir).context("创建用户内核目录失败")?;

    let sidecar_name = MihomoManager::target_sidecar_name();
    let staged_name = if let Some(stem) = sidecar_name.strip_suffix(".exe") {
        format!("{}.new.exe", stem)
    } else {
        format!("{}.new", sidecar_name)
    };
    let staged_path = bin_dir.join(staged_name);
    let backup_path = bin_dir.join(format!("{}.bak", sidecar_name));

    let asset_name_owned = asset_name.to_string();
    let staged_for_unpack = staged_path.clone();
    tokio::task::spawn_blocking(move || -> Result<()> {
        unpack_core_archive(&bytes, &asset_name_owned, &staged_for_unpack)?;
        // Smoke-test the newly downloaded binary before touching the live core
        let mut ver_cmd = Command::new(&staged_for_unpack);
        ver_cmd.arg("-v");
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            ver_cmd.creation_flags(0x08000000);
        }
        let ver_check = ver_cmd
            .output()
            .context("校验新下载的 Mihomo 内核失败")?;
        if !ver_check.status.success() {
            let _ = fs::remove_file(&staged_for_unpack);
            return Err(anyhow!("新下载的内核无法在当前系统正常执行，已自动放弃升级"));
        }
        Ok(())
    })
    .await
    .map_err(|e| anyhow!("解压与校验任务异常: {}", e))??;

    let had_managed_before = managed_path.is_file();

    // Stop live core cleanly, swap binary (with short retry on Windows file handle release), then restart
    let _ = core.stop().await;
    if had_managed_before {
        let _ = fs::remove_file(&backup_path);
        let mut last_err = None;
        for _ in 0..8 {
            match fs::rename(&managed_path, &backup_path) {
                Ok(()) => {
                    last_err = None;
                    break;
                }
                Err(e) => {
                    last_err = Some(e);
                    tokio::time::sleep(Duration::from_millis(150)).await;
                }
            }
        }
        if let Some(e) = last_err {
            let _ = fs::remove_file(&staged_path);
            if running_before {
                let _ = core.start(cfg).await;
            }
            return Err(anyhow!("备份旧版用户内核失败: {}", e));
        }
    }

    if let Err(err) = fs::rename(&staged_path, &managed_path) {
        if had_managed_before && backup_path.is_file() {
            let _ = fs::rename(&backup_path, &managed_path);
        }
        if running_before {
            let _ = core.start(cfg).await;
        }
        return Err(anyhow!("替换 Mihomo 内核失败: {}", err));
    }

    let tun_ready_after = check_tun_ready(&managed_path);
    let tun_needs_regrant = cfg.settings.enable_tun && !tun_ready_after;

    if start_after_install {
        let start_cfg = if tun_needs_regrant {
            let mut safe_cfg = cfg.clone();
            safe_cfg.settings.enable_tun = false;
            safe_cfg
        } else {
            cfg.clone()
        };

        if let Err(err) = core.start(&start_cfg).await {
            // Automatic rollback
            let _ = fs::remove_file(&managed_path);
            if had_managed_before && backup_path.is_file() {
                let _ = fs::rename(&backup_path, &managed_path);
            }
            if running_before {
                let _ = core.start(cfg).await;
            }
            return Err(anyhow!("新版内核启动失败，已自动回滚至原内核: {}", err));
        }
    }

    let _ = fs::remove_file(&backup_path);
    core.push_log(
        "info",
        format!("Mihomo 内核已成功安装/升级至 {}", info.latest_version),
    )
    .await;

    Ok((info.latest_version, tun_needs_regrant))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_comparison_handles_tags_and_prefixes() {
        assert_eq!(compare_versions("0.1.0", "v0.2.0"), Ordering::Greater);
        assert_eq!(compare_versions("v1.19.34", "v1.19.34"), Ordering::Equal);
        assert_eq!(compare_versions("Meta v1.19.34", "v1.19.35"), Ordering::Greater);
        assert_eq!(compare_versions("v1.19.35", "v1.19.34"), Ordering::Less);
        assert_eq!(compare_versions("v1.19.34-alpha", "v1.19.34"), Ordering::Greater);
    }

    #[test]
    fn picks_expected_assets_per_platform() {
        let app_assets = vec![
            GithubAsset {
                name: "Mihomo_0.2.0_amd64.deb".into(),
                size: 12_000_000,
                browser_download_url: "https://example.com/deb".into(),
            },
            GithubAsset {
                name: "Mihomo_0.2.0_aarch64.dmg".into(),
                size: 14_000_000,
                browser_download_url: "https://example.com/dmg".into(),
            },
            GithubAsset {
                name: "Mihomo_0.2.0_x64-setup.exe".into(),
                size: 11_000_000,
                browser_download_url: "https://example.com/exe".into(),
            },
            GithubAsset {
                name: "kaze-openwrt_1.0.2_aarch64.ipk".into(),
                size: 4_200_000,
                browser_download_url: "https://example.com/ipk".into(),
            },
        ];
        assert_eq!(
            pick_app_asset(&app_assets, "linux", "x86_64").map(|a| a.name.as_str()),
            Some("Mihomo_0.2.0_amd64.deb")
        );
        assert_eq!(
            pick_app_asset(&app_assets, "macos", "aarch64").map(|a| a.name.as_str()),
            Some("Mihomo_0.2.0_aarch64.dmg")
        );
        assert_eq!(
            pick_app_asset(&app_assets, "windows", "x86_64").map(|a| a.name.as_str()),
            Some("Mihomo_0.2.0_x64-setup.exe")
        );
        assert_eq!(
            pick_app_asset(&app_assets, "openwrt", "aarch64").map(|a| a.name.as_str()),
            Some("kaze-openwrt_1.0.2_aarch64.ipk")
        );

        let core_assets = vec![
            GithubAsset {
                name: "mihomo-linux-amd64-v2-go120-v1.19.35.gz".into(),
                size: 10_000_000,
                browser_download_url: "https://example.com/go120".into(),
            },
            GithubAsset {
                name: "mihomo-linux-amd64-v2-v1.19.35.gz".into(),
                size: 10_000_000,
                browser_download_url: "https://example.com/linux".into(),
            },
            GithubAsset {
                name: "mihomo-linux-arm64-v1.19.35.gz".into(),
                size: 9_800_000,
                browser_download_url: "https://example.com/arm64".into(),
            },
            GithubAsset {
                name: "mihomo-windows-amd64-v2-v1.19.35.zip".into(),
                size: 10_000_000,
                browser_download_url: "https://example.com/win".into(),
            },
        ];
        assert_eq!(
            pick_core_asset(&core_assets, "linux", "x86_64").map(|a| a.name.as_str()),
            Some("mihomo-linux-amd64-v2-v1.19.35.gz")
        );
        assert_eq!(
            pick_core_asset(&core_assets, "linux", "aarch64").map(|a| a.name.as_str()),
            Some("mihomo-linux-arm64-v1.19.35.gz")
        );
        assert_eq!(
            pick_core_asset(&core_assets, "windows", "x86_64").map(|a| a.name.as_str()),
            Some("mihomo-windows-amd64-v2-v1.19.35.zip")
        );
    }

    #[test]
    fn sanitizes_asset_filename_safely() {
        assert_eq!(sanitize_filename("../../evil/test.deb"), "test.deb");
        assert_eq!(
            sanitize_filename("Mihomo_0.2.0_amd64.deb"),
            "Mihomo_0.2.0_amd64.deb"
        );
    }

    #[test]
    fn rate_limit_403_message_and_html_asset_fallback_work() {
        let mut headers = reqwest::header::HeaderMap::new();
        headers.insert("x-ratelimit-remaining", "0".parse().unwrap());
        let msg = format_github_api_error(
            APP_REPO,
            reqwest::StatusCode::FORBIDDEN,
            &headers,
            b"API rate limit exceeded",
        );
        assert!(msg.contains("限流") && msg.contains("403"));

        let html = r#"<a href="/zhiyang66/mio/releases/download/v1.0.2/Mio_1.0.2_amd64.deb">deb</a>
            <a href="/zhiyang66/mio/releases/download/v1.0.2/Mio_1.0.2_aarch64.dmg">dmg</a>"#;
        let assets = parse_expanded_assets_html(APP_REPO, "v1.0.2", html);
        assert_eq!(assets.len(), 2);
        assert_eq!(assets[0].name, "Mio_1.0.2_amd64.deb");
    }
}
