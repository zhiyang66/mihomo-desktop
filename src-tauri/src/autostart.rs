use anyhow::{anyhow, Context, Result};
#[cfg(any(target_os = "macos", test))]
use std::path::Path;
#[cfg(any(target_os = "macos", target_os = "linux", test))]
use std::path::PathBuf;

#[cfg(any(target_os = "linux", test))]
fn escape_desktop_exec(path: &str) -> String {
    let escaped = path.replace('\\', "\\\\").replace('"', "\\\"");
    if escaped.contains(' ')
        || escaped.contains('\t')
        || escaped.contains('"')
        || escaped.contains('\\')
    {
        format!("\"{}\"", escaped)
    } else {
        escaped
    }
}

#[cfg(any(target_os = "macos", test))]
fn xml_escape(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

#[cfg(any(target_os = "macos", test))]
fn extract_macos_app_bundle(exe_path: &Path) -> Option<PathBuf> {
    let s = exe_path.to_string_lossy();
    let marker = ".app/Contents/MacOS/";
    let idx = s.find(marker)?;
    Some(PathBuf::from(&s[..idx + 4]))
}

#[cfg(any(target_os = "linux", test))]
fn desktop_entry_is_active(content: &str) -> bool {
    for raw in content.lines() {
        let line = raw.trim();
        if line.eq_ignore_ascii_case("Hidden=true")
            || line.eq_ignore_ascii_case("X-GNOME-Autostart-enabled=false")
        {
            return false;
        }
    }
    true
}

#[cfg(target_os = "linux")]
fn linux_autostart_path() -> Result<PathBuf> {
    let cfg_dir = dirs::config_dir()
        .ok_or_else(|| anyhow!("无法定位用户配置目录 (~/.config)"))?;
    Ok(cfg_dir.join("autostart").join("kaze.desktop"))
}

#[cfg(target_os = "macos")]
fn macos_plist_path() -> Result<PathBuf> {
    let home = dirs::home_dir().ok_or_else(|| anyhow!("无法定位用户主目录"))?;
    Ok(home
        .join("Library")
        .join("LaunchAgents")
        .join("io.kaze.mihomo.plist"))
}

#[cfg(target_os = "windows")]
const WIN_RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
#[cfg(target_os = "windows")]
const WIN_RUN_VALUE: &str = "Mio";
#[cfg(target_os = "windows")]
const WIN_RUN_LEGACY_VALUE: &str = "MihomoMetaDesktop";

#[cfg(target_os = "windows")]
fn win_silent_reg() -> std::process::Command {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    let mut cmd = std::process::Command::new("reg");
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

pub fn is_enabled() -> bool {
    #[cfg(target_os = "linux")]
    {
        let Ok(path) = linux_autostart_path() else {
            return false;
        };
        let Ok(content) = std::fs::read_to_string(&path) else {
            return false;
        };
        desktop_entry_is_active(&content)
    }

    #[cfg(target_os = "macos")]
    {
        macos_plist_path().map(|p| p.is_file()).unwrap_or(false)
    }

    #[cfg(target_os = "windows")]
    {
        let cur = win_silent_reg()
            .args(["query", WIN_RUN_KEY, "/v", WIN_RUN_VALUE])
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false);
        if cur {
            return true;
        }
        win_silent_reg()
            .args(["query", WIN_RUN_KEY, "/v", WIN_RUN_LEGACY_VALUE])
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
    }

    #[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
    {
        false
    }
}

pub fn set_enabled(enable: bool) -> Result<()> {
    #[cfg(target_os = "linux")]
    {
        let path = linux_autostart_path()?;
        if !enable {
            match std::fs::remove_file(&path) {
                Ok(()) => return Ok(()),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
                Err(e) => return Err(e).context("移除开机自启配置失败"),
            }
        }
        let target = std::env::var("APPIMAGE")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .map(PathBuf::from)
            .unwrap_or(std::env::current_exe().context("无法获取当前客户端可执行文件路径")?);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).context("创建 autostart 目录失败")?;
        }
        let exec_val = escape_desktop_exec(&target.to_string_lossy());
        let content = format!(
            "[Desktop Entry]\n\
             Type=Application\n\
             Version=1.0\n\
             Name=Mio\n\
             Comment=Lightweight cross-platform proxy client powered by Mihomo\n\
             Exec={}\n\
             Icon=kaze\n\
             Terminal=false\n\
             Hidden=false\n\
             X-GNOME-Autostart-enabled=true\n",
            exec_val
        );
        std::fs::write(&path, content).context("写入 Linux 开机自启配置失败")?;
        Ok(())
    }

    #[cfg(target_os = "macos")]
    {
        let path = macos_plist_path()?;
        if !enable {
            match std::fs::remove_file(&path) {
                Ok(()) => return Ok(()),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
                Err(e) => return Err(e).context("移除 macOS LaunchAgent 失败"),
            }
        }
        let exe = std::env::current_exe().context("无法获取当前客户端路径")?;
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).context("创建 LaunchAgents 目录失败")?;
        }
        let args_xml = if let Some(bundle) = extract_macos_app_bundle(&exe) {
            format!(
                "        <string>/usr/bin/open</string>\n        <string>-a</string>\n        <string>{}</string>",
                xml_escape(&bundle.to_string_lossy())
            )
        } else {
            format!(
                "        <string>{}</string>",
                xml_escape(&exe.to_string_lossy())
            )
        };
        let plist = format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n\
             <!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n\
             <plist version=\"1.0\">\n\
             <dict>\n\
                 <key>Label</key>\n\
                 <string>io.kaze.mihomo</string>\n\
                 <key>ProgramArguments</key>\n\
                 <array>\n\
             {}\n\
                 </array>\n\
                 <key>RunAtLoad</key>\n\
                 <true/>\n\
                 <key>KeepAlive</key>\n\
                 <false/>\n\
                 <key>ProcessType</key>\n\
                 <string>Interactive</string>\n\
             </dict>\n\
             </plist>\n",
            args_xml
        );
        std::fs::write(&path, plist).context("写入 macOS 开机自启 LaunchAgent 失败")?;
        Ok(())
    }

    #[cfg(target_os = "windows")]
    {
        if !enable {
            let _ = win_silent_reg()
                .args(["delete", WIN_RUN_KEY, "/v", WIN_RUN_VALUE, "/f"])
                .status();
            let _ = win_silent_reg()
                .args(["delete", WIN_RUN_KEY, "/v", WIN_RUN_LEGACY_VALUE, "/f"])
                .status();
            if is_enabled() {
                return Err(anyhow!("关闭 Windows 开机自启失败"));
            }
            return Ok(());
        }
        let exe = std::env::current_exe().context("无法获取当前客户端路径")?;
        let exe_str = exe.to_string_lossy();
        if exe_str.contains('"') || exe_str.contains('\n') || exe_str.contains('\r') {
            return Err(anyhow!("客户端路径包含非法字符，无法写入注册表"));
        }
        let value = format!("\"{}\"", exe_str);
        let st = win_silent_reg()
            .args([
                "add",
                WIN_RUN_KEY,
                "/v",
                WIN_RUN_VALUE,
                "/t",
                "REG_SZ",
                "/d",
                &value,
                "/f",
            ])
            .status()
            .context("调用 reg.exe 写入开机自启失败")?;
        if !st.success() {
            return Err(anyhow!("写入 Windows 开机自启注册表项失败"));
        }
        let _ = win_silent_reg()
            .args(["delete", WIN_RUN_KEY, "/v", WIN_RUN_LEGACY_VALUE, "/f"])
            .status();
        Ok(())
    }

    #[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
    {
        let _ = enable;
        Err(anyhow!("当前操作系统暂不支持开机自启"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn desktop_exec_and_state_helpers_work() {
        assert_eq!(escape_desktop_exec("/usr/bin/kaze"), "/usr/bin/kaze");
        assert_eq!(
            escape_desktop_exec("/opt/My Apps/Mihomo.AppImage"),
            "\"/opt/My Apps/Mihomo.AppImage\""
        );
        assert!(desktop_entry_is_active(
            "[Desktop Entry]\nX-GNOME-Autostart-enabled=true\n"
        ));
        assert!(!desktop_entry_is_active(
            "[Desktop Entry]\nX-GNOME-Autostart-enabled=false\n"
        ));
        assert!(!desktop_entry_is_active("[Desktop Entry]\nHidden=true\n"));
    }

    #[test]
    fn macos_bundle_and_xml_escape_work() {
        assert_eq!(
            extract_macos_app_bundle(Path::new("/Applications/Mihomo.app/Contents/MacOS/kaze")),
            Some(PathBuf::from("/Applications/Mihomo.app"))
        );
        assert_eq!(
            extract_macos_app_bundle(Path::new("/usr/local/bin/kaze")),
            None
        );
        assert_eq!(xml_escape("A & B <C>"), "A &amp; B &lt;C&gt;");
    }
}
