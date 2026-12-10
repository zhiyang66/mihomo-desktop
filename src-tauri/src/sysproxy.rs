use crate::models::TunPermissionInfo;
use anyhow::{anyhow, Result};
use std::path::Path;
use std::process::Command;

pub fn apply_system_proxy(enable: bool, port: u16, bypass: &[String]) -> Result<()> {
    #[cfg(target_os = "linux")]
    {
        apply_linux_gnome_proxy(enable, port, bypass)
    }

    #[cfg(target_os = "macos")]
    {
        apply_macos_proxy(enable, port, bypass)
    }

    #[cfg(target_os = "windows")]
    {
        apply_windows_proxy(enable, port, bypass)
    }

    #[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
    {
        let _ = (enable, port, bypass);
        Ok(())
    }
}

#[cfg(target_os = "linux")]
fn apply_linux_gnome_proxy(enable: bool, port: u16, bypass: &[String]) -> Result<()> {
    let has_gsettings = Command::new("which")
        .arg("gsettings")
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false);

    if !has_gsettings {
        return Ok(());
    }

    if enable {
        let port_str = port.to_string();
        let _ = Command::new("gsettings")
            .args(["set", "org.gnome.system.proxy", "mode", "manual"])
            .status();
        for proto in ["http", "https", "socks"] {
            let schema = format!("org.gnome.system.proxy.{}", proto);
            let _ = Command::new("gsettings")
                .args(["set", &schema, "host", "127.0.0.1"])
                .status();
            let _ = Command::new("gsettings")
                .args(["set", &schema, "port", &port_str])
                .status();
        }
        if !bypass.is_empty() {
            let formatted = bypass
                .iter()
                .map(|b| format!("'{}'", b.replace('\'', "")))
                .collect::<Vec<_>>()
                .join(", ");
            let list_val = format!("[{}]", formatted);
            let _ = Command::new("gsettings")
                .args(["set", "org.gnome.system.proxy", "ignore-hosts", &list_val])
                .status();
        }
    } else {
        let _ = Command::new("gsettings")
            .args(["set", "org.gnome.system.proxy", "mode", "none"])
            .status();
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn apply_macos_proxy(enable: bool, port: u16, bypass: &[String]) -> Result<()> {
    let out = Command::new("networksetup")
        .arg("-listallnetworkservices")
        .output()?;
    let text = String::from_utf8_lossy(&out.stdout);
    let port_str = port.to_string();

    for line in text.lines().skip(1) {
        let svc = line.trim();
        if svc.is_empty() || svc.starts_with('*') {
            continue;
        }
        if enable {
            let _ = Command::new("networksetup")
                .args(["-setwebproxy", svc, "127.0.0.1", &port_str])
                .status();
            let _ = Command::new("networksetup")
                .args(["-setsecurewebproxy", svc, "127.0.0.1", &port_str])
                .status();
            let _ = Command::new("networksetup")
                .args(["-setsocksfirewallproxy", svc, "127.0.0.1", &port_str])
                .status();
            if !bypass.is_empty() {
                let mut args = vec!["-setproxybypassdomains".to_string(), svc.to_string()];
                args.extend(bypass.iter().cloned());
                let _ = Command::new("networksetup").args(args).status();
            }
        } else {
            let _ = Command::new("networksetup")
                .args(["-setwebproxystate", svc, "off"])
                .status();
            let _ = Command::new("networksetup")
                .args(["-setsecurewebproxystate", svc, "off"])
                .status();
            let _ = Command::new("networksetup")
                .args(["-setsocksfirewallproxystate", svc, "off"])
                .status();
        }
    }
    Ok(())
}

#[cfg(target_os = "windows")]
fn apply_windows_proxy(enable: bool, port: u16, bypass: &[String]) -> Result<()> {
    let key = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings";
    if enable {
        let server = format!("127.0.0.1:{}", port);
        let override_str = bypass.join(";");
        let _ = Command::new("reg")
            .args(["add", key, "/v", "ProxyEnable", "/t", "REG_DWORD", "/d", "1", "/f"])
            .status();
        let _ = Command::new("reg")
            .args(["add", key, "/v", "ProxyServer", "/t", "REG_SZ", "/d", &server, "/f"])
            .status();
        let _ = Command::new("reg")
            .args(["add", key, "/v", "ProxyOverride", "/t", "REG_SZ", "/d", &override_str, "/f"])
            .status();
    } else {
        let _ = Command::new("reg")
            .args(["add", key, "/v", "ProxyEnable", "/t", "REG_DWORD", "/d", "0", "/f"])
            .status();
    }
    Ok(())
}

#[cfg(target_os = "linux")]
fn find_linux_tool(names: &[&str]) -> Option<String> {
    for candidate in names {
        if Path::new(candidate).is_file() {
            return Some((*candidate).to_string());
        }
    }
    None
}

#[cfg(target_os = "linux")]
const POLKIT_RESOLVED_RULE_PATH: &str = "/etc/polkit-1/rules.d/49-mihomo-tun-resolved.rules";

#[cfg(target_os = "linux")]
fn needs_polkit_resolved_rule() -> bool {
    Path::new("/run/systemd/resolve").exists() && Path::new("/etc/polkit-1/rules.d").is_dir()
}

#[cfg(target_os = "linux")]
fn current_linux_username() -> Option<String> {
    let user = std::env::var("USER")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            Command::new("id")
                .arg("-un")
                .output()
                .ok()
                .and_then(|o| String::from_utf8(o.stdout).ok())
                .map(|s| s.trim().to_string())
        })?;
    if user
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'))
    {
        Some(user)
    } else {
        None
    }
}

pub fn check_tun_permission(mihomo_bin: Option<&Path>) -> TunPermissionInfo {
    #[cfg(target_os = "linux")]
    {
        let is_root = Command::new("id")
            .arg("-u")
            .output()
            .ok()
            .and_then(|o| String::from_utf8(o.stdout).ok())
            .map(|s| s.trim() == "0")
            .unwrap_or(false);

        if is_root {
            return TunPermissionInfo {
                ready: true,
                platform: "linux".into(),
                message: "已具备 TUN 网络权限".into(),
                hint_command: None,
            };
        }

        let getcap = find_linux_tool(&["/usr/sbin/getcap", "/sbin/getcap", "/usr/bin/getcap"])
            .unwrap_or_else(|| "getcap".to_string());

        let has_cap = mihomo_bin
            .and_then(|p| Command::new(&getcap).arg(p).output().ok())
            .map(|o| String::from_utf8_lossy(&o.stdout).contains("cap_net_admin"))
            .unwrap_or(false);

        let has_resolved_rule =
            !needs_polkit_resolved_rule() || Path::new(POLKIT_RESOLVED_RULE_PATH).is_file();

        if has_cap && has_resolved_rule {
            TunPermissionInfo {
                ready: true,
                platform: "linux".into(),
                message: "已授权，可直接开启 TUN（免重复弹窗）".into(),
                hint_command: None,
            }
        } else {
            TunPermissionInfo {
                ready: false,
                platform: "linux".into(),
                message: if has_cap && !has_resolved_rule {
                    "需补全 systemd-resolved 免密授权，避免开启 TUN 时连续弹出系统密码框".into()
                } else {
                    "首次开启 TUN 将弹出一次系统授权框，同时配置网卡与 DNS 权限".into()
                },
                hint_command: None,
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        let has_suid = mihomo_bin
            .and_then(|p| std::fs::metadata(p).ok())
            .map(|m| {
                use std::os::unix::fs::PermissionsExt;
                (m.permissions().mode() & 0o4000) != 0
            })
            .unwrap_or(false);
        TunPermissionInfo {
            ready: has_suid,
            platform: "macos".into(),
            message: if has_suid {
                "已授权，可直接开启 TUN".into()
            } else {
                "首次开启 TUN 将弹出 macOS 管理员授权框".into()
            },
            hint_command: None,
        }
    }

    #[cfg(target_os = "windows")]
    {
        let _ = mihomo_bin;
        let is_admin = Command::new("net")
            .arg("session")
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false);
        TunPermissionInfo {
            ready: is_admin,
            platform: "windows".into(),
            message: if is_admin {
                "管理员权限已就绪，可直接开启 TUN".into()
            } else {
                "首次开启 TUN 将弹出 UAC 权限确认框".into()
            },
            hint_command: None,
        }
    }
}

/// Automatically triggers the native OS privilege dialog to grant TUN capability to mihomo.
pub fn grant_tun_permission(mihomo_bin: &Path) -> Result<()> {
    #[cfg(target_os = "linux")]
    {
        let pkexec = find_linux_tool(&["/usr/bin/pkexec", "/bin/pkexec"])
            .ok_or_else(|| anyhow!("系统缺少 pkexec，无法拉起图形授权窗口"))?;
        let setcap = find_linux_tool(&["/usr/sbin/setcap", "/sbin/setcap", "/usr/bin/setcap"])
            .ok_or_else(|| anyhow!("系统缺少 setcap 工具（libcap2-bin）"))?;

        let bin_str = mihomo_bin.display().to_string();
        let output = if needs_polkit_resolved_rule() {
            let username = current_linux_username().unwrap_or_else(|| "root".to_string());
            let polkit_rule = format!(
                "// Installed by Mihomo Meta Desktop to avoid repeated systemd-resolved password prompts for TUN\n\
polkit.addRule(function(action, subject) {{\n\
    if (subject.local && subject.active && subject.user === \"{user}\" &&\n\
        (action.id === \"org.freedesktop.resolve1.set-dns-servers\" ||\n\
         action.id === \"org.freedesktop.resolve1.set-domains\" ||\n\
         action.id === \"org.freedesktop.resolve1.set-default-route\" ||\n\
         action.id === \"org.freedesktop.resolve1.revert\")) {{\n\
        return polkit.Result.YES;\n\
    }}\n\
}});\n",
                user = username
            );
            let script = format!(
                "set -e\n\"$1\" \"cap_net_admin,cap_net_bind_service=+ep\" \"$2\"\ncat <<'EOF' > \"{rule_path}\"\n{rule}EOF\nchmod 644 \"{rule_path}\"\n",
                rule_path = POLKIT_RESOLVED_RULE_PATH,
                rule = polkit_rule
            );
            Command::new(&pkexec)
                .arg("/bin/sh")
                .arg("-c")
                .arg(&script)
                .arg("_")
                .arg(&setcap)
                .arg(&bin_str)
                .output()?
        } else {
            Command::new(&pkexec)
                .arg(&setcap)
                .arg("cap_net_admin,cap_net_bind_service=+ep")
                .arg(mihomo_bin)
                .output()?
        };

        if !output.status.success() {
            let code = output.status.code().unwrap_or(-1);
            if code == 126 || code == 127 {
                return Err(anyhow!("已取消管理员授权"));
            }
            let err_txt = String::from_utf8_lossy(&output.stderr).trim().to_string();
            return Err(anyhow!(if err_txt.is_empty() {
                "授权未通过，请重试".to_string()
            } else {
                format!("授权失败：{}", err_txt)
            }));
        }

        if !check_tun_permission(Some(mihomo_bin)).ready {
            return Err(anyhow!("权限已执行但校验未通过，请确认内核文件可写"));
        }
        Ok(())
    }

    #[cfg(target_os = "macos")]
    {
        let escaped = mihomo_bin
            .display()
            .to_string()
            .replace('\\', "\\\\")
            .replace('"', "\\\"");
        let script = format!(
            "do shell script \"chown root:wheel \\\"{}\\\" && chmod +s \\\"{}\\\"\" with administrator privileges",
            escaped, escaped
        );
        let output = Command::new("osascript")
            .args(["-e", &script])
            .output()?;
        if !output.status.success() {
            return Err(anyhow!("已取消 macOS 管理员授权"));
        }
        Ok(())
    }

    #[cfg(target_os = "windows")]
    {
        let exe = std::env::current_exe()?;
        let ps = format!(
            "Start-Process -FilePath '{}' -Verb RunAs",
            exe.display().to_string().replace('\'', "''")
        );
        let output = Command::new("powershell")
            .args(["-NoProfile", "-Command", &ps])
            .output()?;
        if !output.status.success() {
            return Err(anyhow!("已取消 Windows UAC 提权"));
        }
        Ok(())
    }
}
