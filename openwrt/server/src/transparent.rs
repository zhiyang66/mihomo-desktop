use anyhow::{anyhow, Result};
use kaze_core::models::AppConfig;
use std::collections::BTreeSet;
use std::fs;
use std::path::Path;
use std::process::Command;

pub const TUN_DEVICE_NAME: &str = "kaze-tun";
pub const DEFAULT_DNS_PORT: u16 = 1053;

const FW4_FORWARD_PATH: &str = "/usr/share/nftables.d/chain-pre/forward/99-mio.nft";
const FW4_INPUT_PATH: &str = "/usr/share/nftables.d/chain-pre/input/99-mio.nft";
const FW4_DNS_PATH: &str = "/usr/share/nftables.d/table-post/99-mio-dns.nft";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProxyConflict {
    pub name: String,
    pub pid: u32,
    pub stop_hint: String,
}

fn classify_conflicting_process(
    pid: u32,
    comm: &str,
    cmdline: &str,
    own_runtime_dir: Option<&str>,
) -> Option<ProxyConflict> {
    let comm_l = comm.trim().to_ascii_lowercase();
    let cmd_trimmed = cmdline.trim();
    if cmd_trimmed.is_empty() {
        // Skip kernel threads and zombie processes
        return None;
    }
    let cmd_l = cmd_trimmed.to_ascii_lowercase();

    // Never flag Mio itself or our own Mihomo child bound to our runtime directory
    if comm_l == "kaze-openwrt" || comm_l == "kaze" {
        return None;
    }
    if let Some(rt) = own_runtime_dir.filter(|s| !s.is_empty()) {
        if cmd_trimmed.contains(rt) {
            return None;
        }
    }

    // Ignore transient `mihomo -v` / `mihomo -t` probe commands (e.g. Mio version check)
    if comm_l.starts_with("mihomo") {
        let mut args = cmd_trimmed.split_whitespace().skip(1);
        let first = args.next();
        let second = args.next();
        if matches!(first, Some("-v") | Some("-V") | Some("--version")) && second.is_none() {
            return None;
        }
        if first == Some("-t") {
            return None;
        }
    }

    // 1. OpenClash (watchdog — direct or shell-invoked — or core binaries)
    let is_clash_core_comm = matches!(
        comm_l.as_str(),
        "clash" | "clash_meta" | "clash_tun" | "clash_game" | "mihomo"
    );
    if comm_l.starts_with("openclash")
        || (matches!(comm_l.as_str(), "sh" | "ash" | "bash")
            && cmd_l.contains("openclash_watchdog"))
        || (is_clash_core_comm && cmd_l.contains("openclash"))
    {
        return Some(ProxyConflict {
            name: "OpenClash".to_string(),
            pid,
            stop_hint: "/etc/init.d/openclash stop && /etc/init.d/openclash disable".to_string(),
        });
    }

    // 2. ShellCrash / Nikki / Momo / standalone Clash core
    if comm_l == "crashcore"
        || ((is_clash_core_comm || comm_l.starts_with("mihomo") || comm_l == "sing-box")
            && cmd_l.contains("shellcrash"))
    {
        return Some(ProxyConflict {
            name: "ShellCrash".to_string(),
            pid,
            stop_hint: "/etc/init.d/shellcrash stop".to_string(),
        });
    }
    if comm_l == "nikki" || (comm_l.starts_with("mihomo") && cmd_l.contains("/nikki")) {
        return Some(ProxyConflict {
            name: "Nikki".to_string(),
            pid,
            stop_hint: "/etc/init.d/nikki stop && /etc/init.d/nikki disable".to_string(),
        });
    }
    if matches!(
        comm_l.as_str(),
        "clash" | "clash_meta" | "clash_tun" | "clash_game"
    ) {
        return Some(ProxyConflict {
            name: "OpenClash / Clash".to_string(),
            pid,
            stop_hint: "/etc/init.d/openclash stop && /etc/init.d/openclash disable".to_string(),
        });
    }
    if comm_l.starts_with("mihomo") {
        return Some(ProxyConflict {
            name: "其他 Mihomo 透明代理".to_string(),
            pid,
            stop_hint: format!("kill {}", pid),
        });
    }

    // 3. PassWall / PassWall2 / HomeProxy / Momo / SSR+ active proxy cores
    if matches!(
        comm_l.as_str(),
        "xray"
            | "sing-box"
            | "v2ray"
            | "ss-redir"
            | "ssr-redir"
            | "sslocal"
            | "hysteria"
            | "tuic-client"
            | "trojan-plus"
    ) {
        if cmd_l.contains("passwall2") {
            return Some(ProxyConflict {
                name: "PassWall2".to_string(),
                pid,
                stop_hint: "/etc/init.d/passwall2 stop && /etc/init.d/passwall2 disable".to_string(),
            });
        }
        if cmd_l.contains("passwall") {
            return Some(ProxyConflict {
                name: "PassWall".to_string(),
                pid,
                stop_hint: "/etc/init.d/passwall stop && /etc/init.d/passwall disable".to_string(),
            });
        }
        if cmd_l.contains("homeproxy") {
            return Some(ProxyConflict {
                name: "HomeProxy".to_string(),
                pid,
                stop_hint: "/etc/init.d/homeproxy stop && /etc/init.d/homeproxy disable".to_string(),
            });
        }
        if cmd_l.contains("/momo") || cmd_l.contains("momo.json") {
            return Some(ProxyConflict {
                name: "Momo".to_string(),
                pid,
                stop_hint: "/etc/init.d/momo stop && /etc/init.d/momo disable".to_string(),
            });
        }
        if matches!(comm_l.as_str(), "ss-redir" | "ssr-redir") || cmd_l.contains("shadowsocksr") {
            return Some(ProxyConflict {
                name: "SSR Plus+".to_string(),
                pid,
                stop_hint: "/etc/init.d/shadowsocksr stop && /etc/init.d/shadowsocksr disable"
                    .to_string(),
            });
        }
    }

    // 4. dae / daed eBPF transparent proxy
    if comm_l == "dae" || comm_l == "daed" {
        return Some(ProxyConflict {
            name: "dae / daed".to_string(),
            pid,
            stop_hint: "/etc/init.d/dae stop && /etc/init.d/dae disable".to_string(),
        });
    }

    None
}

/// Scans `/proc` for active competing transparent proxy services (e.g. OpenClash, PassWall,
/// HomeProxy, SSR+, dae) that would collide with Mio's TUN/Fake-IP/fw4 rules and cause
/// packet loops, OOM kills, or router hangs.
pub fn detect_conflicting_proxies(own_runtime_dir: &Path) -> Vec<ProxyConflict> {
    let mut found: Vec<ProxyConflict> = Vec::new();
    let mut seen_names: BTreeSet<String> = BTreeSet::new();
    let own_pid = std::process::id();
    let rt_str = own_runtime_dir.to_string_lossy().to_string();

    let Ok(entries) = fs::read_dir("/proc") else {
        return found;
    };
    for entry in entries.flatten() {
        let fname = entry.file_name();
        let Some(pid) = fname.to_str().and_then(|s| s.parse::<u32>().ok()) else {
            continue;
        };
        if pid == own_pid {
            continue;
        }
        let p = entry.path();
        let Ok(comm) = fs::read_to_string(p.join("comm")) else {
            continue;
        };
        let cmdline = fs::read(p.join("cmdline"))
            .map(|bytes| {
                bytes
                    .split(|&b| b == 0)
                    .filter(|seg| !seg.is_empty())
                    .map(|seg| String::from_utf8_lossy(seg).into_owned())
                    .collect::<Vec<_>>()
                    .join(" ")
            })
            .unwrap_or_default();

        if let Some(conflict) =
            classify_conflicting_process(pid, &comm, &cmdline, Some(rt_str.as_str()))
        {
            if seen_names.insert(conflict.name.clone()) {
                found.push(conflict);
            }
        }
    }
    found
}

pub fn format_conflict_error(conflicts: &[ProxyConflict]) -> (String, Option<String>) {
    let labels = conflicts
        .iter()
        .map(|c| format!("{} (PID {})", c.name, c.pid))
        .collect::<Vec<_>>()
        .join("、");
    let hint = conflicts.first().map(|c| c.stop_hint.clone());
    (
        format!(
            "检测到冲突的透明代理正在运行：{}。同时运行多个透明代理会造成流量回环、内存耗尽并导致路由器卡死或重启，请先停用冲突插件后再开启 Mio 透明代理",
            labels
        ),
        hint,
    )
}

pub fn is_openwrt_router() -> bool {
    Path::new("/etc/openwrt_release").exists()
}

pub fn has_fw4() -> bool {
    if Path::new("/sbin/fw4").exists() || Path::new("/usr/sbin/fw4").exists() {
        return true;
    }
    Command::new("which")
        .arg("fw4")
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

pub fn is_rules_installed() -> bool {
    Path::new(FW4_FORWARD_PATH).exists()
        && Path::new(FW4_INPUT_PATH).exists()
        && Path::new(FW4_DNS_PATH).exists()
}

pub fn parse_dns_port_from_str(raw: Option<&str>) -> u16 {
    let Some(s) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return DEFAULT_DNS_PORT;
    };
    let port_str = s.rsplit(':').next().unwrap_or(s);
    port_str
        .parse::<u16>()
        .ok()
        .filter(|&p| p > 0)
        .unwrap_or(DEFAULT_DNS_PORT)
}

pub fn active_dns_port() -> u16 {
    let env_val = std::env::var("KAZE_DNS_LISTEN").ok();
    parse_dns_port_from_str(env_val.as_deref())
}

fn is_safe_iface_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 32
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
}

fn uci_get(key: &str) -> Option<String> {
    Command::new("uci")
        .args(["-q", "get", key])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .filter(|s| !s.is_empty())
}

fn default_route_iface_from_proc(proc_route: &str) -> Option<String> {
    for line in proc_route.lines().skip(1) {
        let mut cols = line.split_whitespace();
        let iface = cols.next()?;
        let dest = cols.next()?;
        if dest == "00000000" && is_safe_iface_name(iface) && iface != TUN_DEVICE_NAME {
            return Some(iface.to_string());
        }
    }
    None
}

fn detect_lan_and_wan_ifaces() -> (Vec<String>, Vec<String>) {
    let mut lan_ifaces = BTreeSet::new();
    if let Some(dev) = uci_get("network.lan.device") {
        for part in dev.split_whitespace() {
            if is_safe_iface_name(part) {
                lan_ifaces.insert(part.to_string());
            }
        }
    }
    if let Some(ifname) = uci_get("network.lan.ifname") {
        for part in ifname.split_whitespace() {
            if is_safe_iface_name(part) {
                lan_ifaces.insert(part.to_string());
            }
        }
    }
    if lan_ifaces.is_empty() && Path::new("/sys/class/net/br-lan").exists() {
        lan_ifaces.insert("br-lan".to_string());
    }

    let mut wan_ifaces = BTreeSet::new();
    for key in [
        "network.wan.device",
        "network.wan.ifname",
        "network.wan6.device",
        "network.wan6.ifname",
    ] {
        if let Some(val) = uci_get(key) {
            for part in val.split_whitespace() {
                if is_safe_iface_name(part)
                    && part != TUN_DEVICE_NAME
                    && !lan_ifaces.contains(part)
                {
                    wan_ifaces.insert(part.to_string());
                }
            }
        }
    }

    if let Ok(route_txt) = fs::read_to_string("/proc/net/route") {
        if let Some(def_iface) = default_route_iface_from_proc(&route_txt) {
            if !lan_ifaces.contains(&def_iface) {
                wan_ifaces.insert(def_iface);
            }
        }
    }

    (
        lan_ifaces.into_iter().collect(),
        wan_ifaces.into_iter().collect(),
    )
}

fn format_iface_match(ifaces: &[String]) -> String {
    let safe: Vec<String> = ifaces
        .iter()
        .filter(|s| is_safe_iface_name(s))
        .map(|s| format!("\"{}\"", s))
        .collect();
    if safe.len() == 1 {
        safe[0].clone()
    } else {
        format!("{{ {} }}", safe.join(", "))
    }
}

pub fn render_forward_nft() -> String {
    format!(
        "# Managed by Mio OpenWrt transparent proxy — removed automatically on stop/disable\n\
         oifname \"{dev}\" counter accept comment \"Mio TUN forward out\"\n\
         iifname \"{dev}\" counter accept comment \"Mio TUN forward in\"\n",
        dev = TUN_DEVICE_NAME
    )
}

pub fn render_input_nft(dns_port: u16) -> String {
    format!(
        "# Managed by Mio OpenWrt transparent proxy — removed automatically on stop/disable\n\
         iifname \"{dev}\" counter accept comment \"Mio TUN input\"\n\
         ct status dnat udp dport {port} counter accept comment \"Mio hijacked DNS UDP\"\n\
         ct status dnat tcp dport {port} counter accept comment \"Mio hijacked DNS TCP\"\n",
        dev = TUN_DEVICE_NAME,
        port = dns_port
    )
}

pub fn render_dns_hijack_nft(
    dns_port: u16,
    lan_ifaces: &[String],
    wan_excludes: &[String],
) -> String {
    let mut skip_ifaces = vec!["\"lo\"".to_string(), format!("\"{}\"", TUN_DEVICE_NAME)];
    for w in wan_excludes {
        if is_safe_iface_name(w) {
            skip_ifaces.push(format!("\"{}\"", w));
        }
    }

    if !wan_excludes.is_empty() {
        // Main router: excluding lo, kaze-tun, pppoe-*, tailscale* and WAN interfaces safely captures all
        // LAN/VLAN IPv4 + IPv6 (including ISP GUA PD) DNS traffic without an open WAN resolver or
        // hijacking Tailscale MagicDNS.
        format!(
            "# Managed by Mio OpenWrt transparent proxy — removed automatically on stop/disable\n\
             chain mio_dns_hijack {{\n\
             \ttype nat hook prerouting priority dstnat - 1; policy accept;\n\
             \tiifname {{ {skips} }} return\n\
             \tiifname \"pppoe-*\" return\n\
             \tiifname \"tailscale*\" return\n\
             \tudp dport 53 counter redirect to :{port} comment \"Mio DNS hijack UDP\"\n\
             \ttcp dport 53 counter redirect to :{port} comment \"Mio DNS hijack TCP\"\n\
             }}\n",
            skips = skip_ifaces.join(", "),
            port = dns_port
        )
    } else if !lan_ifaces.is_empty() {
        // Single-arm side router: match LAN bridge(s) directly so IPv4 + IPv6 (ULA/link-local/GUA)
        // DNS queries from LAN clients are all cleanly redirected to Mihomo.
        let lan_match = format_iface_match(lan_ifaces);
        format!(
            "# Managed by Mio OpenWrt transparent proxy — removed automatically on stop/disable\n\
             chain mio_dns_hijack {{\n\
             \ttype nat hook prerouting priority dstnat - 1; policy accept;\n\
             \tiifname {{ {skips} }} return\n\
             \tiifname \"pppoe-*\" return\n\
             \tiifname \"tailscale*\" return\n\
             \tiifname {lan} udp dport 53 counter redirect to :{port} comment \"Mio DNS hijack LAN UDP\"\n\
             \tiifname {lan} tcp dport 53 counter redirect to :{port} comment \"Mio DNS hijack LAN TCP\"\n\
             }}\n",
            skips = skip_ifaces.join(", "),
            lan = lan_match,
            port = dns_port
        )
    } else {
        // Fallback when neither WAN nor LAN interface is reported by UCI
        format!(
            "# Managed by Mio OpenWrt transparent proxy — removed automatically on stop/disable\n\
             chain mio_dns_hijack {{\n\
             \ttype nat hook prerouting priority dstnat - 1; policy accept;\n\
             \tiifname {{ {skips} }} return\n\
             \tiifname \"pppoe-*\" return\n\
             \tiifname \"tailscale*\" return\n\
             \tip saddr {{ 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 100.64.0.0/10 }} udp dport 53 counter redirect to :{port} comment \"Mio DNS hijack v4 UDP\"\n\
             \tip saddr {{ 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 100.64.0.0/10 }} tcp dport 53 counter redirect to :{port} comment \"Mio DNS hijack v4 TCP\"\n\
             \tip6 saddr {{ fc00::/7, fe80::/10 }} udp dport 53 counter redirect to :{port} comment \"Mio DNS hijack v6 UDP\"\n\
             \tip6 saddr {{ fc00::/7, fe80::/10 }} tcp dport 53 counter redirect to :{port} comment \"Mio DNS hijack v6 TCP\"\n\
             }}\n",
            skips = skip_ifaces.join(", "),
            port = dns_port
        )
    }
}

fn run_fw4_reload() -> Result<()> {
    let fw4_bin = if Path::new("/sbin/fw4").exists() {
        "/sbin/fw4"
    } else if Path::new("/usr/sbin/fw4").exists() {
        "/usr/sbin/fw4"
    } else {
        "fw4"
    };

    let out = Command::new(fw4_bin)
        .arg("reload")
        .output()
        .map_err(|e| anyhow!("执行 fw4 reload 失败: {}", e))?;

    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
        let detail = if !stderr.is_empty() { stderr } else { stdout };
        return Err(anyhow!(
            "fw4 reload 返回失败 ({}): {}",
            out.status,
            detail
        ));
    }
    Ok(())
}

fn remove_dropin_files() -> bool {
    let mut removed_any = false;
    for path in [FW4_FORWARD_PATH, FW4_INPUT_PATH, FW4_DNS_PATH] {
        if Path::new(path).exists() && fs::remove_file(path).is_ok() {
            removed_any = true;
        }
    }
    removed_any
}

fn relax_strict_rp_filter(path: &str) {
    if let Ok(val) = fs::read_to_string(path) {
        if val.trim() == "1" {
            let _ = fs::write(path, "2\n");
        }
    }
}

fn tune_kernel_forwarding(lan_ifaces: &[String]) {
    let _ = fs::write("/proc/sys/net/ipv4/ip_forward", "1\n");
    // Linux effective rp_filter is max(all, iface); relax strict rp_filter=1 to loose mode (2)
    // on both `all` and active LAN interfaces so single-arm side-router & TUN policy routing
    // packets are never dropped on reverse-path checks.
    relax_strict_rp_filter("/proc/sys/net/ipv4/conf/all/rp_filter");
    for iface in lan_ifaces {
        if is_safe_iface_name(iface) {
            relax_strict_rp_filter(&format!("/proc/sys/net/ipv4/conf/{}/rp_filter", iface));
        }
    }
    let rp = format!("/proc/sys/net/ipv4/conf/{}/rp_filter", TUN_DEVICE_NAME);
    if Path::new(&rp).exists() {
        let _ = fs::write(rp, "0\n");
    }
}

/// Apply OpenWrt fw4 transparent forwarding + LAN DNS hijack rules.
/// Safe no-op on non-OpenWrt Linux hosts.
pub fn apply(cfg: &AppConfig) -> Result<Option<String>> {
    if !is_openwrt_router() {
        return Ok(None);
    }
    if !cfg.settings.enable_tun {
        teardown()?;
        return Ok(None);
    }
    let conflicts = detect_conflicting_proxies(&kaze_core::store::runtime_dir());
    if !conflicts.is_empty() {
        let (msg, _) = format_conflict_error(&conflicts);
        return Err(anyhow!(msg));
    }
    if !has_fw4() {
        return Err(anyhow!(
            "未检测到 OpenWrt firewall4 (fw4)，无法自动写入透明代理规则，请确认系统为 OpenWrt 22.03+ 或使用代理端口 :{}",
            cfg.settings.mixed_port
        ));
    }

    let dns_port = active_dns_port();
    let (lan_ifaces, wan_excludes) = detect_lan_and_wan_ifaces();

    for (path, content) in [
        (FW4_FORWARD_PATH, render_forward_nft()),
        (FW4_INPUT_PATH, render_input_nft(dns_port)),
        (
            FW4_DNS_PATH,
            render_dns_hijack_nft(dns_port, &lan_ifaces, &wan_excludes),
        ),
    ] {
        if let Some(parent) = Path::new(path).parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(path, content)?;
    }

    if let Err(err) = run_fw4_reload() {
        // Atomic rollback: remove drop-ins and restore clean fw4 immediately
        remove_dropin_files();
        let _ = run_fw4_reload();
        return Err(err);
    }

    tune_kernel_forwarding(&lan_ifaces);

    let topo = if wan_excludes.is_empty() {
        "旁路由/单臂模式".to_string()
    } else {
        format!("主路由模式（豁免 WAN: {}）", wan_excludes.join(", "))
    };
    Ok(Some(format!(
        "OpenWrt 透明代理已启用：fw4 放行 {} 转发 + 局域网 DNS 53→:{} [{}]",
        TUN_DEVICE_NAME, dns_port, topo
    )))
}

/// Remove all Mio OpenWrt fw4 drop-in rules and reload fw4 if anything was removed.
/// Safe no-op on non-OpenWrt Linux hosts.
pub fn teardown() -> Result<bool> {
    if !is_openwrt_router() {
        return Ok(false);
    }
    let removed = remove_dropin_files();
    if removed && has_fw4() {
        run_fw4_reload()?;
    }
    Ok(removed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_dns_port_safely() {
        assert_eq!(parse_dns_port_from_str(None), 1053);
        assert_eq!(parse_dns_port_from_str(Some("")), 1053);
        assert_eq!(parse_dns_port_from_str(Some(":1053")), 1053);
        assert_eq!(parse_dns_port_from_str(Some("0.0.0.0:7874")), 7874);
        assert_eq!(parse_dns_port_from_str(Some("[::]:5353")), 5353);
        assert_eq!(parse_dns_port_from_str(Some("invalid")), 1053);
    }

    #[test]
    fn extracts_default_route_iface_from_proc_route() {
        let sample = "\
Iface\tDestination\tGateway\tFlags\tRefCnt\tUse\tMetric\tMask\tMTU\tWindow\tIRTT
eth1\t00000000\t0101A8C0\t0003\t0\t0\t0\t00000000\t0\t0\t0
br-lan\t0001A8C0\t00000000\t0001\t0\t0\t0\t00FFFFFF\t0\t0\t0
";
        assert_eq!(default_route_iface_from_proc(sample).as_deref(), Some("eth1"));
    }

    #[test]
    fn renders_valid_fw4_nft_snippets_for_main_and_side_router() {
        let fwd = render_forward_nft();
        assert!(fwd.contains("oifname \"kaze-tun\" counter accept"));
        assert!(fwd.contains("iifname \"kaze-tun\" counter accept"));

        let inp = render_input_nft(1053);
        assert!(inp.contains("ct status dnat udp dport 1053 counter accept"));
        assert!(inp.contains("ct status dnat tcp dport 1053 counter accept"));

        let main_dns = render_dns_hijack_nft(1053, &["br-lan".to_string()], &["pppoe-wan".to_string()]);
        assert!(main_dns.contains("iifname { \"lo\", \"kaze-tun\", \"pppoe-wan\" } return"));
        assert!(main_dns.contains("iifname \"pppoe-*\" return"));
        assert!(main_dns.contains("udp dport 53 counter redirect to :1053"));
        assert!(!main_dns.contains("ip saddr"));

        let side_dns = render_dns_hijack_nft(1053, &["br-lan".to_string()], &[]);
        assert!(side_dns.contains("iifname { \"lo\", \"kaze-tun\" } return"));
        assert!(side_dns.contains("iifname \"br-lan\" udp dport 53 counter redirect to :1053"));

        let fallback_dns = render_dns_hijack_nft(1053, &[], &[]);
        assert!(fallback_dns.contains("192.168.0.0/16"));
        assert!(fallback_dns.contains("fc00::/7"));
        assert!(main_dns.contains("iifname \"tailscale*\" return"));
    }

    #[test]
    fn detects_competing_transparent_proxies_without_self_false_positives() {
        let own_rt = Some("/etc/kaze/runtime");

        // Mio's own processes must never be flagged
        assert!(classify_conflicting_process(100, "kaze-openwrt", "/usr/bin/kaze-openwrt", own_rt).is_none());
        assert!(classify_conflicting_process(
            101,
            "mihomo-x86_64-u",
            "/etc/kaze/bin/mihomo-x86_64-unknown-linux-gnu -d /etc/kaze/runtime -f /etc/kaze/runtime/config.yaml",
            own_rt
        )
        .is_none());

        // OpenClash core & watchdog must be caught
        let oc = classify_conflicting_process(
            9566,
            "clash",
            "/etc/openclash/core/clash_meta -d /etc/openclash -f /etc/openclash/config/sub.yaml",
            own_rt,
        )
        .expect("should detect OpenClash clash");
        assert_eq!(oc.name, "OpenClash");
        assert!(oc.stop_hint.contains("openclash stop"));

        let oc_watch = classify_conflicting_process(
            9574,
            "openclash_watch",
            "/bin/sh /usr/share/openclash/openclash_watchdog.sh",
            own_rt,
        )
        .expect("should detect openclash_watch");
        assert_eq!(oc_watch.name, "OpenClash");

        // PassWall / HomeProxy / dae must be caught; unrelated haproxy/frpc/tailscaled ignored
        let pw = classify_conflicting_process(
            2001,
            "xray",
            "/usr/bin/xray run -c /tmp/etc/passwall/TCP_UDP_SOCKS.json",
            own_rt,
        )
        .expect("should detect PassWall");
        assert_eq!(pw.name, "PassWall");

        let hp = classify_conflicting_process(
            2002,
            "sing-box",
            "/usr/bin/sing-box run -c /var/run/homeproxy/sing-box-c.json",
            own_rt,
        )
        .expect("should detect HomeProxy");
        assert_eq!(hp.name, "HomeProxy");

        assert!(classify_conflicting_process(3001, "haproxy", "/usr/sbin/haproxy -f /etc/haproxy.cfg", own_rt).is_none());
        assert!(classify_conflicting_process(3002, "tailscaled", "/usr/sbin/tailscaled", own_rt).is_none());
        assert!(classify_conflicting_process(3003, "frpc", "/usr/bin/frpc -c /etc/frp/frpc.ini", own_rt).is_none());
        // Zombie / transient probe / unrelated grep mentioning shellcrash must NOT trigger false positive
        assert!(classify_conflicting_process(3004, "clash", "", own_rt).is_none());
        assert!(classify_conflicting_process(3005, "mihomo", "/etc/kaze/bin/mihomo -v", own_rt).is_none());
        assert!(classify_conflicting_process(3006, "grep", "grep -i shellcrash /var/log/messages", own_rt).is_none());
        // Shell-invoked OpenClash watchdog and clash_tun core must be caught
        assert_eq!(
            classify_conflicting_process(3007, "sh", "/bin/sh /usr/share/openclash/openclash_watchdog.sh", own_rt)
                .map(|c| c.name),
            Some("OpenClash".to_string())
        );
        assert_eq!(
            classify_conflicting_process(3008, "clash_tun", "/etc/openclash/core/clash_tun -d /etc/openclash", own_rt)
                .map(|c| c.name),
            Some("OpenClash".to_string())
        );
    }
}
