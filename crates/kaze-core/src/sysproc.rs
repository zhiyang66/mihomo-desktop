use crate::models::SystemAppProcess;
use std::collections::HashMap;

#[derive(Debug, Clone)]
struct CanonicalApp {
    key: String,
    name: String,
    rule_process_name: String,
}

fn strip_exe_case_insensitive(name: &str) -> &str {
    if name.len() >= 4 && name[name.len() - 4..].eq_ignore_ascii_case(".exe") {
        &name[..name.len() - 4]
    } else {
        name
    }
}

fn is_helper_binary_name(name_lower: &str) -> bool {
    let base = strip_exe_case_insensitive(name_lower);
    base.contains("helper")
        || base.contains("crashpad")
        || base.contains("updater")
        || base.contains("webview")
        || base.contains("renderer")
        || base.contains("broker")
        || base.contains("sandbox")
        || base.starts_with("language_server")
        || base.ends_with("appex")
        || base.ends_with("service")
        || base == "wxocr"
        || base == "wxplayer"
        || base == "wxutility"
        || base == "virtiofsd"
        || base == "docker-agent"
        || base == "codex"
        || base == "node_repl"
}

fn canonicalize_app(raw_exe_name: &str, exe_path: &str, cmdline: &str) -> CanonicalApp {
    let trimmed = raw_exe_name.trim();
    let lower = trimmed.to_ascii_lowercase();
    let base_no_ext = strip_exe_case_insensitive(&lower);
    let path_lower = exe_path.replace('\\', "/").to_ascii_lowercase();
    let cmd_lower = cmdline.to_ascii_lowercase();

    // Known desktop application families (kept 100% aligned with frontend processGroup.ts)
    let known: Option<(&str, &str)> = if base_no_ext == "chrome"
        || base_no_ext == "google-chrome"
        || base_no_ext == "google-chrome-stable"
        || base_no_ext == "google chrome"
        || base_no_ext.starts_with("google chrome ")
        || path_lower.contains("/google/chrome/")
        || path_lower.contains("google chrome.app")
    {
        Some(("chrome", "Google Chrome"))
    } else if base_no_ext == "chromium"
        || base_no_ext == "chromium-browser"
        || path_lower.contains("chromium.app")
    {
        Some(("chromium", "Chromium"))
    } else if base_no_ext == "msedge"
        || base_no_ext == "microsoft-edge"
        || base_no_ext == "microsoft edge"
        || path_lower.contains("microsoft edge")
    {
        Some(("edge", "Microsoft Edge"))
    } else if base_no_ext == "brave"
        || base_no_ext == "brave-browser"
        || path_lower.contains("brave browser")
    {
        Some(("brave", "Brave Browser"))
    } else if base_no_ext == "arc" || path_lower.contains("/arc.app/") {
        Some(("arc", "Arc"))
    } else if base_no_ext == "firefox"
        || base_no_ext == "firefox-bin"
        || base_no_ext == "firefox-esr"
        || path_lower.contains("firefox.app")
        || path_lower.contains("/mozilla firefox/")
    {
        Some(("firefox", "Firefox"))
    } else if base_no_ext == "safari" || path_lower.contains("/safari.app/") {
        Some(("safari", "Safari"))
    } else if base_no_ext.contains("antigravity")
        || path_lower.contains("antigravity")
        || cmd_lower.contains("antigravity")
    {
        Some(("antigravity", "Antigravity"))
    } else if base_no_ext == "chatgpt"
        || path_lower.contains("chatgpt")
        || cmd_lower.contains("chatgpt")
    {
        Some(("chatgpt", "ChatGPT"))
    } else if base_no_ext == "claude" || path_lower.contains("/claude.app/") {
        Some(("claude", "Claude"))
    } else if base_no_ext == "cursor" || path_lower.contains("/cursor.app/") {
        Some(("cursor", "Cursor"))
    } else if base_no_ext == "code"
        || base_no_ext == "code-insiders"
        || base_no_ext == "code helper"
        || path_lower.contains("visual studio code")
        || path_lower.contains("/microsoft vs code/")
        || path_lower.contains("/vscode/")
    {
        Some(("vscode", "VS Code"))
    } else if base_no_ext == "feishu"
        || base_no_ext == "lark"
        || path_lower.contains("feishu")
        || path_lower.contains("/bytedance/feishu")
    {
        Some(("feishu", "飞书 (Feishu)"))
    } else if base_no_ext == "wechat"
        || base_no_ext == "weixin"
        || base_no_ext == "wechatappex"
        || path_lower.contains("wechat")
        || path_lower.contains("weixin")
    {
        Some(("wechat", "微信 (WeChat)"))
    } else if base_no_ext == "qq" || base_no_ext == "linuxqq" || path_lower.contains("/qq.app/") {
        Some(("qq", "QQ"))
    } else if base_no_ext == "dingtalk"
        || base_no_ext == "com.alibabainc.dingtalk"
        || path_lower.contains("dingtalk")
    {
        Some(("dingtalk", "钉钉 (DingTalk)"))
    } else if base_no_ext == "telegram"
        || base_no_ext == "telegram-desktop"
        || path_lower.contains("telegram")
    {
        Some(("telegram", "Telegram"))
    } else if base_no_ext == "discord" || path_lower.contains("discord") {
        Some(("discord", "Discord"))
    } else if base_no_ext == "slack" || path_lower.contains("slack") {
        Some(("slack", "Slack"))
    } else if base_no_ext == "spotify" || path_lower.contains("spotify") {
        Some(("spotify", "Spotify"))
    } else if base_no_ext == "steam"
        || base_no_ext == "steamwebhelper"
        || path_lower.contains("/steam/")
    {
        Some(("steam", "Steam"))
    } else if base_no_ext == "obsidian" || path_lower.contains("obsidian") {
        Some(("obsidian", "Obsidian"))
    } else if base_no_ext == "notion" || path_lower.contains("notion") {
        Some(("notion", "Notion"))
    } else if base_no_ext == "openidea" || path_lower.contains("openidea") {
        Some(("openidea", "OpenIdea"))
    } else if base_no_ext == "idea"
        || base_no_ext == "idea64"
        || cmd_lower.contains("com.intellij.idea")
    {
        Some(("idea", "IntelliJ IDEA"))
    } else if base_no_ext == "uuyc" || path_lower.contains("/uuyc/") {
        Some(("uuyc", "UU 远程 (uuyc)"))
    } else if base_no_ext == "goland" || path_lower.contains("goland") {
        Some(("goland", "GoLand"))
    } else if base_no_ext == "pycharm" || path_lower.contains("pycharm") {
        Some(("pycharm", "PyCharm"))
    } else if base_no_ext == "webstorm" || path_lower.contains("webstorm") {
        Some(("webstorm", "WebStorm"))
    } else if base_no_ext == "rustrover" || path_lower.contains("rustrover") {
        Some(("rustrover", "RustRover"))
    } else if base_no_ext == "nautilus" {
        Some(("nautilus", "文件管理器 (Nautilus)"))
    } else if base_no_ext == "ptyxis" {
        Some(("ptyxis", "终端 (Ptyxis)"))
    } else if base_no_ext == "gnome-terminal-server" || base_no_ext == "gnome-terminal" {
        Some(("gnome-terminal", "终端 (GNOME)"))
    } else if base_no_ext == "kitty" {
        Some(("kitty", "Kitty 终端"))
    } else if base_no_ext == "alacritty" {
        Some(("alacritty", "Alacritty 终端"))
    } else if base_no_ext == "wezterm-gui" || base_no_ext == "wezterm" {
        Some(("wezterm", "WezTerm 终端"))
    } else if base_no_ext == "cc-switch" {
        Some(("cc-switch", "CC Switch"))
    } else if base_no_ext.starts_with("com.docker.")
        || base_no_ext == "docker-desktop"
        || base_no_ext == "docker desktop"
        || path_lower.contains("docker-desktop")
        || path_lower.contains("docker.app")
        || path_lower.contains("/docker/docker/")
    {
        Some(("docker", "Docker Desktop"))
    } else {
        None
    };

    if let Some((key, display)) = known {
        CanonicalApp {
            key: key.to_string(),
            name: display.to_string(),
            rule_process_name: trimmed.to_string(),
        }
    } else {
        CanonicalApp {
            key: base_no_ext.to_string(),
            name: strip_exe_case_insensitive(trimmed).to_string(),
            rule_process_name: trimmed.to_string(),
        }
    }
}

fn is_session_boundary(name_lower: &str) -> bool {
    let trimmed = name_lower.trim_start_matches('-');
    matches!(
        trimmed,
        "systemd"
            | "init"
            | "launchd"
            | "gnome-shell"
            | "gnome-session-binary"
            | "gnome-session"
            | "kwin_wayland"
            | "kwin_x11"
            | "plasmashell"
            | "sway"
            | "hyprland"
            | "wayfire"
            | "xinit"
            | "startx"
            | "dbus-daemon"
            | "dbus-broker"
            | "dbus-broker-launch"
            | "flatpak-session-helper"
            | "xdg-dbus-proxy"
            | "bwrap"
            | "bash"
            | "zsh"
            | "fish"
            | "sh"
            | "dash"
            | "tmux"
            | "screen"
            | "ptyxis-agent"
            | "sshd"
            | "login"
            | "sudo"
            | "su"
    )
}

fn is_ignored_plumbing(name_lower: &str, exe_path_lower: &str) -> bool {
    let base = strip_exe_case_insensitive(name_lower);
    if base.is_empty() || is_session_boundary(base) {
        return true;
    }
    if matches!(
        base,
        "mihomo"
            | "kaze"
            | "mio"
            | "kaze-openwrt"
            | "sd-pam"
            | "gvfsd"
            | "ibus-daemon"
            | "fcitx"
            | "fcitx5"
            | "pipewire"
            | "pipewire-pulse"
            | "wireplumber"
            | "pulseaudio"
            | "mutter"
            | "xwayland"
            | "xorg"
            | "dconf-service"
            | "obexd"
            | "ssh-agent"
            | "gpg-agent"
            | "dirmngr"
            | "keyboxd"
            | "conmon"
            | "slirp4netns"
            | "pasta"
            | "fuse-overlayfs"
            | "crashpad_handler"
            | "chrome_crashpad_handler"
            | "user-session-helper"
            | "colord"
            | "upowerd"
            | "udisksd"
            | "rtkit-daemon"
            | "accounts-daemon"
            | "fwupd"
            | "packagekitd"
            | "snapd"
            | "kded5"
            | "kded6"
            | "kactivitymanagerd"
            | "kglobalacceld"
            | "kwalletd5"
            | "kwalletd6"
            | "baloo_file"
            | "webkitnetworkprocess"
            | "webkitwebprocess"
            | "webkitgpuprocess"
            | "sleep"
            | "cat"
            | "tee"
            | "tail"
            | "head"
            | "ps"
            | "grep"
            | "rg"
            | "awk"
            | "sed"
            | "xargs"
            | "env"
            | "nohup"
            | "timeout"
            | "catatonit"
            | "tini"
            | "mpris-proxy"
            | "gjs-console"
            | "update-notifier"
            | "snapd-desktop-integration"
            | "crashhelper"
            | "mutter-x11-frames"
            | "pasta.avx2"
            | "xdg-user-dirs-update"
            | "xdg-document-portal"
            | "xdg-permission-store"
            | "flatpak-portal"
            | "polkit-gnome-authentication-agent-1"
            | "gnome-keyring-daemon"
            | "gnome-shell-calendar-server"
            | "gnome-software"
            | "imsettings-daemon"
            | "at-spi-bus-launcher"
            | "at-spi2-registryd"
            | "tracker-miner-fs-3"
            | "localsearch-3"
            | "tinysparql-3"
            // Windows OS shell / runtime plumbing
            | "explorer"
            | "svchost"
            | "conhost"
            | "csrss"
            | "lsass"
            | "services"
            | "smss"
            | "wininit"
            | "winlogon"
            | "dwm"
            | "fontdrvhost"
            | "sihost"
            | "taskhostw"
            | "runtimebroker"
            | "searchhost"
            | "searchindexer"
            | "ctfmon"
            | "textinputhost"
            | "startmenuexperiencehost"
            | "shellexperiencehost"
            | "applicationframehost"
            | "backgroundtaskhost"
            | "wmiprvse"
            | "msmpeng"
            | "dllhost"
            | "audiodg"
            | "spoolsv"
            | "smartscreen"
            | "widgets"
            | "widgetservice"
            | "msedgewebview2"
            | "securityhealthsystray"
            | "lockapp"
            | "systemsettings"
    ) {
        return true;
    }

    let prefixes = [
        "gvfs",
        "ibus-",
        "xdg-desktop-portal",
        "gdm-",
        "gsd-",
        "gcr-",
        "at-spi",
        "evolution-",
        "goa-",
        "tracker-",
        "localsearch",
        "tinysparql",
        "glycin-",
        "kworker",
        "ksoftirqd",
        "kthreadd",
        "systemd-",
        "dbus-",
        "pipewire-",
        "mihomo-",
    ];
    if prefixes.iter().any(|p| base.starts_with(p)) {
        return true;
    }

    let norm_path = exe_path_lower.replace('\\', "/");
    if norm_path.starts_with("/usr/libexec/")
        && !norm_path.contains("ptyxis")
        && !norm_path.contains("gnome-terminal")
        && !norm_path.contains("nautilus")
    {
        return true;
    }
    if norm_path.contains("/windows/systemapps/")
        || norm_path.contains("/windows/immersivecontrolpanel/")
    {
        return true;
    }

    false
}

/// Lists currently running top-level user desktop applications in a Task-Manager style
/// (collapsing helper/renderer/child processes into their outermost application).
pub fn list_system_processes() -> Vec<SystemAppProcess> {
    #[cfg(target_os = "linux")]
    {
        list_linux_processes()
    }
    #[cfg(target_os = "macos")]
    {
        list_macos_processes()
    }
    #[cfg(target_os = "windows")]
    {
        list_windows_processes()
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
    {
        Vec::new()
    }
}

#[cfg(target_os = "linux")]
fn list_linux_processes() -> Vec<SystemAppProcess> {
    use std::collections::HashSet;
    use std::fs;
    use std::path::Path;

    let self_pid = std::process::id();
    let self_uid = read_linux_uid("/proc/self/status");

    struct RawProc {
        pid: u32,
        ppid: u32,
        comm: String,
        exe_name: String,
        exe_path: String,
        cmdline: String,
        rss_bytes: u64,
    }

    let Ok(entries) = fs::read_dir("/proc") else {
        return Vec::new();
    };

    let mut procs: HashMap<u32, RawProc> = HashMap::new();
    for entry in entries.flatten() {
        let fname = entry.file_name();
        let Some(pid_str) = fname.to_str() else {
            continue;
        };
        let Ok(pid) = pid_str.parse::<u32>() else {
            continue;
        };

        let proc_dir = entry.path();
        let Ok(status) = fs::read_to_string(proc_dir.join("status")) else {
            continue;
        };

        let mut uid: Option<u32> = None;
        let mut ppid: u32 = 0;
        let mut comm = String::new();
        let mut rss_kb: u64 = 0;

        for line in status.lines() {
            if let Some(rest) = line.strip_prefix("Name:") {
                comm = rest.trim().to_string();
            } else if let Some(rest) = line.strip_prefix("PPid:") {
                ppid = rest.trim().parse().unwrap_or(0);
            } else if let Some(rest) = line.strip_prefix("Uid:") {
                uid = rest.split_whitespace().next().and_then(|v| v.parse().ok());
            } else if let Some(rest) = line.strip_prefix("VmRSS:") {
                rss_kb = rest
                    .split_whitespace()
                    .next()
                    .and_then(|v| v.parse().ok())
                    .unwrap_or(0);
            }
        }

        if let (Some(su), Some(pu)) = (self_uid, uid) {
            if pu != su {
                continue;
            }
        }

        let exe_path = fs::read_link(proc_dir.join("exe"))
            .ok()
            .and_then(|p| p.to_str().map(|s| s.to_string()))
            .map(|s| s.strip_suffix(" (deleted)").unwrap_or(&s).to_string())
            .unwrap_or_default();

        let (cmdline, argv0_name) = fs::read(proc_dir.join("cmdline"))
            .ok()
            .map(|bytes| {
                let parts: Vec<String> = bytes
                    .split(|&b| b == 0)
                    .filter(|part| !part.is_empty())
                    .take(6)
                    .map(|part| String::from_utf8_lossy(part).into_owned())
                    .collect();
                let argv0_base = parts
                    .first()
                    .and_then(|arg0| Path::new(arg0).file_name())
                    .and_then(|n| n.to_str())
                    .filter(|s| !s.is_empty() && !s.starts_with('-'))
                    .map(|s| s.to_string());
                (parts.join(" "), argv0_base)
            })
            .unwrap_or_else(|| (String::new(), None));

        let exe_name = if !exe_path.is_empty() {
            Path::new(&exe_path)
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or(&comm)
                .to_string()
        } else if let Some(arg0) = argv0_name {
            arg0
        } else {
            comm.clone()
        };

        if exe_path.is_empty() && cmdline.is_empty() {
            continue;
        }

        procs.insert(
            pid,
            RawProc {
                pid,
                ppid,
                comm,
                exe_name,
                exe_path,
                cmdline,
                rss_bytes: rss_kb.saturating_mul(1024),
            },
        );
    }

    // Exclude self_pid, app binaries, AppImage FUSE launcher, and all their descendants
    let appimage_path = std::env::var("APPIMAGE").ok().filter(|s| !s.trim().is_empty());
    let mut excluded_pids: HashSet<u32> = HashSet::new();
    for (&pid, p) in &procs {
        let exe_low = p.exe_name.to_ascii_lowercase();
        let comm_low = p.comm.to_ascii_lowercase();
        let is_appimage_parent = appimage_path
            .as_deref()
            .map(|ap| p.exe_path == ap || p.cmdline.contains(ap))
            .unwrap_or(false);
        if pid == self_pid
            || is_appimage_parent
            || exe_low == "mihomo"
            || exe_low.starts_with("mihomo-")
            || exe_low == "kaze"
            || exe_low == "mio"
            || exe_low == "kaze-openwrt"
            || comm_low == "mihomo"
        {
            excluded_pids.insert(pid);
        }
    }
    for _ in 0..8 {
        let mut added = false;
        let snapshot: Vec<(u32, u32)> = procs.values().map(|p| (p.pid, p.ppid)).collect();
        for (pid, ppid) in snapshot {
            if !excluded_pids.contains(&pid) && excluded_pids.contains(&ppid) {
                excluded_pids.insert(pid);
                added = true;
            }
        }
        if !added {
            break;
        }
    }

    struct GroupAccum {
        canonical: CanonicalApp,
        exe_path: String,
        process_count: usize,
        memory_bytes: u64,
        child_names: HashSet<String>,
        best_rank: (bool, bool, u64), // (has_exe_path, is_primary_non_helper, root_rss)
    }

    let mut groups: HashMap<String, GroupAccum> = HashMap::new();

    for (&pid, proc_item) in &procs {
        if excluded_pids.contains(&pid) {
            continue;
        }

        let mut root_pid = pid;
        let mut hops = 0usize;
        while hops < 24 {
            let cur = match procs.get(&root_pid) {
                Some(c) => c,
                None => break,
            };
            let ppid = cur.ppid;
            if ppid <= 1 || ppid == root_pid || excluded_pids.contains(&ppid) {
                break;
            }
            let Some(parent) = procs.get(&ppid) else {
                break;
            };
            let parent_exe_low = parent.exe_name.to_ascii_lowercase();
            let parent_comm_low = parent.comm.to_ascii_lowercase();
            if is_session_boundary(&parent_exe_low) || is_session_boundary(&parent_comm_low) {
                break;
            }
            root_pid = ppid;
            hops += 1;
        }

        let Some(root) = procs.get(&root_pid) else {
            continue;
        };
        let root_exe_low = root.exe_name.to_ascii_lowercase();
        let root_comm_low = root.comm.to_ascii_lowercase();
        let root_path_low = root.exe_path.to_ascii_lowercase();
        if is_ignored_plumbing(&root_exe_low, &root_path_low)
            || is_ignored_plumbing(&root_comm_low, &root_path_low)
        {
            continue;
        }

        let canonical = canonicalize_app(&root.exe_name, &root.exe_path, &root.cmdline);
        if canonical.key.is_empty() {
            continue;
        }

        let rank = (
            !root.exe_path.is_empty(),
            !is_helper_binary_name(&root_exe_low),
            root.rss_bytes,
        );

        let entry = groups
            .entry(canonical.key.clone())
            .or_insert_with(|| GroupAccum {
                canonical: canonical.clone(),
                exe_path: root.exe_path.clone(),
                process_count: 0,
                memory_bytes: 0,
                child_names: HashSet::new(),
                best_rank: rank,
            });

        entry.process_count += 1;
        entry.memory_bytes = entry.memory_bytes.saturating_add(proc_item.rss_bytes);
        if rank > entry.best_rank {
            entry.best_rank = rank;
            entry.exe_path = root.exe_path.clone();
            entry.canonical.rule_process_name = root.exe_name.clone();
        }
        if !proc_item.exe_name.is_empty() {
            entry.child_names.insert(proc_item.exe_name.to_ascii_lowercase());
        }
        if !proc_item.comm.is_empty() {
            entry.child_names.insert(proc_item.comm.to_ascii_lowercase());
        }
        if !root.exe_name.is_empty() {
            entry.child_names.insert(root.exe_name.to_ascii_lowercase());
        }
    }

    let mut out: Vec<SystemAppProcess> = groups
        .into_values()
        .map(|g| {
            let mut child_names: Vec<String> = g.child_names.into_iter().collect();
            child_names.sort();
            SystemAppProcess {
                key: g.canonical.key,
                name: g.canonical.name,
                rule_process_name: g.canonical.rule_process_name,
                exe_path: g.exe_path,
                process_count: g.process_count,
                memory_bytes: g.memory_bytes,
                child_names,
            }
        })
        .collect();

    out.sort_by(|a, b| {
        b.memory_bytes
            .cmp(&a.memory_bytes)
            .then_with(|| b.process_count.cmp(&a.process_count))
            .then_with(|| a.name.cmp(&b.name))
    });
    out.truncate(120);
    out
}

#[cfg(target_os = "linux")]
fn read_linux_uid(status_path: &str) -> Option<u32> {
    let content = std::fs::read_to_string(status_path).ok()?;
    for line in content.lines() {
        if let Some(rest) = line.strip_prefix("Uid:") {
            return rest.split_whitespace().next().and_then(|v| v.parse().ok());
        }
    }
    None
}

#[cfg(target_os = "macos")]
fn parse_macos_ps_line(line: &str) -> Option<(u32, u32, u32, u64, String)> {
    // Parse first 4 whitespace-separated numeric fields directly, preserving verbatim spaces in comm_path
    let mut rest = line.trim_start();
    let mut take_tok = || -> Option<&str> {
        rest = rest.trim_start();
        if rest.is_empty() {
            return None;
        }
        let end = rest.find(char::is_whitespace).unwrap_or(rest.len());
        let tok = &rest[..end];
        rest = &rest[end..];
        Some(tok)
    };
    let uid = take_tok()?.parse::<u32>().ok()?;
    let pid = take_tok()?.parse::<u32>().ok()?;
    let ppid = take_tok()?.parse::<u32>().ok()?;
    let rss_kb = take_tok()?.parse::<u64>().ok()?;
    let comm_path = rest.trim().to_string();
    if comm_path.is_empty() {
        return None;
    }
    Some((uid, pid, ppid, rss_kb, comm_path))
}

#[cfg(target_os = "macos")]
fn list_macos_processes() -> Vec<SystemAppProcess> {
    use std::collections::HashSet;
    use std::path::Path;
    use std::process::Command;

    let self_pid = std::process::id();
    let Ok(output) = Command::new("ps")
        .args(["-axo", "uid=,pid=,ppid=,rss=,comm="])
        .output()
    else {
        return Vec::new();
    };
    if !output.status.success() {
        return Vec::new();
    }
    let text = String::from_utf8_lossy(&output.stdout);

    struct RawMac {
        uid: u32,
        pid: u32,
        ppid: u32,
        rss_bytes: u64,
        comm_path: String,
        base_name: String,
    }

    let mut all = Vec::new();
    let mut self_uid: Option<u32> = None;

    for line in text.lines() {
        let Some((uid, pid, ppid, rss_kb, comm_path)) = parse_macos_ps_line(line) else {
            continue;
        };
        if pid == self_pid {
            self_uid = Some(uid);
        }
        let base_name = Path::new(&comm_path)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or(&comm_path)
            .to_string();
        all.push(RawMac {
            uid,
            pid,
            ppid,
            rss_bytes: rss_kb.saturating_mul(1024),
            comm_path,
            base_name,
        });
    }

    // Exclude self_pid, mihomo, app binaries, and all their descendants
    let mut excluded_pids: HashSet<u32> = HashSet::new();
    for p in &all {
        let low = p.base_name.to_ascii_lowercase();
        if p.pid == self_pid
            || low == "mihomo"
            || low.starts_with("mihomo-")
            || low == "kaze"
            || low == "mio"
            || low == "kaze-openwrt"
        {
            excluded_pids.insert(p.pid);
        }
    }
    for _ in 0..8 {
        let mut added = false;
        for p in &all {
            if !excluded_pids.contains(&p.pid) && excluded_pids.contains(&p.ppid) {
                excluded_pids.insert(p.pid);
                added = true;
            }
        }
        if !added {
            break;
        }
    }

    struct MacGroupAccum {
        item: SystemAppProcess,
        best_rank: (u8, u64), // (2 = main bundle binary, 1 = non-helper, 0 = helper; rss)
        child_set: HashSet<String>,
    }

    let mut groups: HashMap<String, MacGroupAccum> = HashMap::new();
    for p in all {
        if let Some(su) = self_uid {
            if p.uid != su {
                continue;
            }
        }
        if excluded_pids.contains(&p.pid) {
            continue;
        }
        let path_low = p.comm_path.to_ascii_lowercase();
        let base_low = p.base_name.to_ascii_lowercase();
        if path_low.starts_with("/system/library/")
            || path_low.starts_with("/usr/libexec/")
            || path_low.starts_with("/sbin/")
            || is_ignored_plumbing(&base_low, &path_low)
        {
            continue;
        }

        // Group by outermost macOS .app bundle name, but preserve real binary basename for Mihomo PROCESS-NAME
        let bundle_name = extract_macos_app_bundle(&p.comm_path);
        let group_seed = bundle_name.as_deref().unwrap_or(&p.base_name);
        let canonical = canonicalize_app(group_seed, &p.comm_path, "");
        if canonical.key.is_empty() {
            continue;
        }

        let is_main_bundle_bin = p
            .comm_path
            .find(".app/")
            .and_then(|idx| p.comm_path[idx..].strip_prefix(".app/Contents/MacOS/"))
            .map(|tail| !tail.contains('/'))
            .unwrap_or(false)
            && !is_helper_binary_name(&base_low);
        let rank_tier: u8 = if is_main_bundle_bin {
            2
        } else if !is_helper_binary_name(&base_low) {
            1
        } else {
            0
        };
        let rank = (rank_tier, p.rss_bytes);

        let entry = groups
            .entry(canonical.key.clone())
            .or_insert_with(|| MacGroupAccum {
                item: SystemAppProcess {
                    key: canonical.key,
                    name: canonical.name,
                    rule_process_name: p.base_name.clone(),
                    exe_path: p.comm_path.clone(),
                    process_count: 0,
                    memory_bytes: 0,
                    child_names: Vec::new(),
                },
                best_rank: rank,
                child_set: HashSet::new(),
            });

        entry.item.process_count += 1;
        entry.item.memory_bytes = entry.item.memory_bytes.saturating_add(p.rss_bytes);
        if rank > entry.best_rank {
            entry.best_rank = rank;
            entry.item.rule_process_name = p.base_name.clone();
            entry.item.exe_path = p.comm_path.clone();
        }
        entry.child_set.insert(base_low);
    }

    let mut out: Vec<SystemAppProcess> = groups
        .into_values()
        .map(|mut g| {
            let mut children: Vec<String> = g.child_set.into_iter().collect();
            children.sort();
            g.item.child_names = children;
            g.item
        })
        .collect();
    out.sort_by(|a, b| {
        b.memory_bytes
            .cmp(&a.memory_bytes)
            .then_with(|| b.process_count.cmp(&a.process_count))
            .then_with(|| a.name.cmp(&b.name))
    });
    out.truncate(120);
    out
}

#[cfg(target_os = "macos")]
fn extract_macos_app_bundle(path: &str) -> Option<String> {
    let idx = path.find(".app/")?;
    let prefix = &path[..idx];
    let name = prefix.rsplit('/').next()?;
    if name.is_empty() {
        None
    } else {
        Some(name.to_string())
    }
}

#[cfg(target_os = "windows")]
fn list_windows_processes() -> Vec<SystemAppProcess> {
    use std::collections::HashSet;
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    const CREATE_NO_WINDOW: u32 = 0x08000000;
    let self_pid = std::process::id();
    let ps_script = format!(
        r#"
$ErrorActionPreference = 'SilentlyContinue'
$sysRoot = [regex]::Escape($env:SystemRoot)
$skipRe = "^$sysRoot\\(System32|SysWOW64|SystemApps|ImmersiveControlPanel)\\"
$items = Get-CimInstance Win32_Process | Where-Object {{
    $_.ProcessId -ne $PID -and $_.ProcessId -ne {self_pid} -and $_.Name -and (
        -not $_.ExecutablePath -or
        $_.ExecutablePath -notmatch $skipRe -or
        $_.Name -match '^(msedge|chrome|firefox|wt|WindowsTerminal)\.exe$'
    )
}} |
  Group-Object {{ if ($_.ExecutablePath) {{ $_.ExecutablePath.ToLowerInvariant() }} else {{ $_.Name.ToLowerInvariant() }} }} |
  ForEach-Object {{
    $first = $_.Group | Select-Object -First 1
    $mem = ($_.Group | Measure-Object -Property WorkingSetSize -Sum).Sum
    [PSCustomObject]@{{
      Exe = $first.Name
      Path = if ($first.ExecutablePath) {{ $first.ExecutablePath }} else {{ '' }}
      Count = $_.Count
      Mem = [int64]$mem
    }}
  }}
$json = $items | ConvertTo-Json -Compress
if ($json) {{
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
  [Console]::OpenStandardOutput().Write($bytes, 0, $bytes.Length)
}}
"#,
        self_pid = self_pid
    );

    let Ok(out) = Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", &ps_script])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
    else {
        return Vec::new();
    };
    if !out.status.success() {
        return Vec::new();
    }
    let raw = String::from_utf8_lossy(&out.stdout);
    let cleaned = raw.trim().trim_start_matches('\u{feff}');
    if cleaned.is_empty() {
        return Vec::new();
    }
    let parsed: serde_json::Value = match serde_json::from_str(cleaned) {
        Ok(v) => v,
        Err(_) => return Vec::new(),
    };
    let items: Vec<&serde_json::Value> = match &parsed {
        serde_json::Value::Array(arr) => arr.iter().collect(),
        serde_json::Value::Object(_) => vec![&parsed],
        _ => Vec::new(),
    };

    struct WinGroupAccum {
        item: SystemAppProcess,
        best_rank: (u8, u64), // (1 = primary non-helper exe, 0 = helper; mem)
        child_set: HashSet<String>,
    }

    let mut groups: HashMap<String, WinGroupAccum> = HashMap::new();
    for item in items {
        let exe = item.get("Exe").and_then(|v| v.as_str()).unwrap_or("").trim();
        let path = item.get("Path").and_then(|v| v.as_str()).unwrap_or("").trim();
        if exe.is_empty() {
            continue;
        }
        let count = item.get("Count").and_then(|v| v.as_u64()).unwrap_or(1) as usize;
        let mem = item.get("Mem").and_then(|v| v.as_u64()).unwrap_or(0);
        let exe_low = exe.to_ascii_lowercase();
        let path_low = path.to_ascii_lowercase();
        if is_ignored_plumbing(&exe_low, &path_low) {
            continue;
        }
        let canonical = canonicalize_app(exe, path, "");
        if canonical.key.is_empty() {
            continue;
        }

        let rank_tier: u8 = if is_helper_binary_name(&exe_low) { 0 } else { 1 };
        let rank = (rank_tier, mem);

        let entry = groups
            .entry(canonical.key.clone())
            .or_insert_with(|| WinGroupAccum {
                item: SystemAppProcess {
                    key: canonical.key,
                    name: canonical.name,
                    rule_process_name: exe.to_string(),
                    exe_path: path.to_string(),
                    process_count: 0,
                    memory_bytes: 0,
                    child_names: Vec::new(),
                },
                best_rank: rank,
                child_set: HashSet::new(),
            });
        entry.item.process_count += count;
        entry.item.memory_bytes = entry.item.memory_bytes.saturating_add(mem);
        if rank > entry.best_rank {
            entry.best_rank = rank;
            entry.item.rule_process_name = exe.to_string();
            entry.item.exe_path = path.to_string();
        }
        entry.child_set.insert(exe_low);
    }

    let mut out: Vec<SystemAppProcess> = groups
        .into_values()
        .map(|mut g| {
            let mut children: Vec<String> = g.child_set.into_iter().collect();
            children.sort();
            g.item.child_names = children;
            g.item
        })
        .collect();
    out.sort_by(|a, b| {
        b.memory_bytes
            .cmp(&a.memory_bytes)
            .then_with(|| b.process_count.cmp(&a.process_count))
            .then_with(|| a.name.cmp(&b.name))
    });
    out.truncate(120);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonicalize_known_apps_cross_platform() {
        let chrome = canonicalize_app("chrome", "/opt/google/chrome/chrome", "");
        assert_eq!(chrome.key, "chrome");
        assert_eq!(chrome.name, "Google Chrome");
        assert_eq!(chrome.rule_process_name, "chrome");

        // Windows backslash path + uppercase .EXE
        let win_wx = canonicalize_app("WeChat.EXE", r"C:\Program Files\Tencent\WeChat\WeChat.EXE", "");
        assert_eq!(win_wx.key, "wechat");
        assert_eq!(win_wx.name, "微信 (WeChat)");
        assert_eq!(win_wx.rule_process_name, "WeChat.EXE");

        let win_custom = canonicalize_app("MyTool.EXE", r"D:\Tools\MyTool.EXE", "");
        assert_eq!(win_custom.key, "mytool");
        assert_eq!(win_custom.name, "MyTool");
        assert_eq!(win_custom.rule_process_name, "MyTool.EXE");

        let ag = canonicalize_app("antigravity", "/usr/share/antigravity/antigravity", "");
        assert_eq!(ag.key, "antigravity");
        assert_eq!(ag.name, "Antigravity");

        let oi = canonicalize_app("openidea", "/usr/bin/openidea", "");
        assert_eq!(oi.key, "openidea");
        assert_eq!(oi.name, "OpenIdea");
    }

    #[test]
    fn list_system_processes_filters_plumbing_and_runs_cleanly() {
        let procs = list_system_processes();
        for p in &procs {
            assert!(!p.key.is_empty());
            assert!(!p.name.is_empty());
            assert_ne!(p.key, "systemd");
            assert_ne!(p.key, "mihomo");
            assert_ne!(p.key, "dbus-daemon");
            assert_ne!(p.key, "gvfsd");
        }
    }
}
