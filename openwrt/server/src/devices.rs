use kaze_core::models::{AppConfig, ConnectionsSnapshot, DevicePolicy, LanDeviceItem};
use std::collections::HashMap;
use std::fs;
use std::net::IpAddr;

#[derive(Debug, Default)]
struct RawDevice {
    ip: String,
    mac: String,
    hostname: String,
    online: bool,
    active_connections: usize,
    download_bytes: u64,
    upload_bytes: u64,
}

fn is_valid_lan_ip(ip: &str) -> bool {
    let Ok(addr) = ip.trim().parse::<IpAddr>() else {
        return false;
    };
    !addr.is_loopback() && !addr.is_unspecified() && !addr.is_multicast()
}

fn canonical_policy_key(ip_or_cidr: &str) -> String {
    let trimmed = ip_or_cidr.trim();
    if let Some(bare) = trimmed.strip_suffix("/32") {
        if bare.parse::<std::net::Ipv4Addr>().is_ok() {
            return bare.to_string();
        }
    }
    if let Some(bare) = trimmed.strip_suffix("/128") {
        if bare.parse::<std::net::Ipv6Addr>().is_ok() {
            return bare.to_string();
        }
    }
    trimmed.to_string()
}

fn parse_dhcp_leases(content: &str, devices: &mut HashMap<String, RawDevice>) {
    for line in content.lines() {
        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.len() < 4 {
            continue;
        }
        let mac = parts[1].trim().to_ascii_lowercase();
        let ip = parts[2].trim();
        let raw_host = parts[3].trim();
        if !is_valid_lan_ip(ip) {
            continue;
        }
        let hostname = if raw_host == "*" {
            String::new()
        } else {
            raw_host.to_string()
        };
        let entry = devices
            .entry(ip.to_string())
            .or_insert_with(|| RawDevice {
                ip: ip.to_string(),
                ..Default::default()
            });
        if entry.mac.is_empty() && !mac.is_empty() && mac != "00:00:00:00:00:00" {
            entry.mac = mac;
        }
        if entry.hostname.is_empty() && !hostname.is_empty() {
            entry.hostname = hostname;
        }
        entry.online = true;
    }
}

fn parse_proc_arp(content: &str, devices: &mut HashMap<String, RawDevice>) {
    for line in content.lines().skip(1) {
        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.len() < 6 {
            continue;
        }
        let ip = parts[0].trim();
        let flags = parts[2].trim();
        let mac = parts[3].trim().to_ascii_lowercase();
        let dev = parts[5].trim();
        if dev == "lo" || dev == "kaze-tun" {
            continue;
        }
        // 0x0 = incomplete ARP entry
        if flags == "0x0" || mac == "00:00:00:00:00:00" || !is_valid_lan_ip(ip) {
            continue;
        }
        let entry = devices
            .entry(ip.to_string())
            .or_insert_with(|| RawDevice {
                ip: ip.to_string(),
                ..Default::default()
            });
        if entry.mac.is_empty() {
            entry.mac = mac;
        }
        entry.online = true;
    }
}

fn merge_connections(snap: &ConnectionsSnapshot, devices: &mut HashMap<String, RawDevice>) {
    for c in &snap.connections {
        let ip = c.source_ip.trim();
        if !is_valid_lan_ip(ip) {
            continue;
        }
        let entry = devices
            .entry(ip.to_string())
            .or_insert_with(|| RawDevice {
                ip: ip.to_string(),
                ..Default::default()
            });
        entry.online = true;
        entry.active_connections += 1;
        entry.download_bytes = entry.download_bytes.saturating_add(c.download);
        entry.upload_bytes = entry.upload_bytes.saturating_add(c.upload);
    }
}

fn match_policy<'a>(
    dev: &RawDevice,
    policies: &'a [DevicePolicy],
) -> Option<(usize, &'a DevicePolicy)> {
    // 1. Exact IP match first
    for (idx, p) in policies.iter().enumerate() {
        if canonical_policy_key(&p.ip) == dev.ip {
            return Some((idx, p));
        }
    }
    // 2. MAC match fallback (useful when DHCP lease IP changes)
    if !dev.mac.is_empty() {
        for (idx, p) in policies.iter().enumerate() {
            if !p.mac.is_empty() && p.mac.eq_ignore_ascii_case(&dev.mac) {
                return Some((idx, p));
            }
        }
    }
    None
}

fn ip_sort_key(ip: &str) -> (u8, u128, String) {
    let bare = ip.split('/').next().unwrap_or(ip).trim();
    match bare.parse::<IpAddr>() {
        Ok(IpAddr::V4(v4)) => (0, u32::from(v4) as u128, ip.to_string()),
        Ok(IpAddr::V6(v6)) => (1, u128::from(v6), ip.to_string()),
        Err(_) => (2, u128::MAX, ip.to_string()),
    }
}

pub fn discover_lan_devices_from_sources(
    dhcp_leases: Option<&str>,
    proc_arp: Option<&str>,
    connections: &ConnectionsSnapshot,
    cfg: &AppConfig,
) -> Vec<LanDeviceItem> {
    let mut raw: HashMap<String, RawDevice> = HashMap::new();
    if let Some(leases) = dhcp_leases {
        parse_dhcp_leases(leases, &mut raw);
    }
    if let Some(arp) = proc_arp {
        parse_proc_arp(arp, &mut raw);
    }
    merge_connections(connections, &mut raw);

    let mut matched_policy_indices = vec![false; cfg.device_policies.len()];
    let mut items: Vec<LanDeviceItem> = Vec::new();

    for (_, dev) in raw {
        if let Some((idx, pol)) = match_policy(&dev, &cfg.device_policies) {
            matched_policy_indices[idx] = true;
            let action = if pol.enabled && !pol.action.trim().is_empty() {
                pol.action.clone()
            } else {
                "FOLLOW".to_string()
            };
            items.push(LanDeviceItem {
                ip: dev.ip,
                mac: if !dev.mac.is_empty() {
                    dev.mac
                } else {
                    pol.mac.clone()
                },
                hostname: dev.hostname,
                remark: pol.name.clone(),
                online: dev.online,
                active_connections: dev.active_connections,
                download_bytes: dev.download_bytes,
                upload_bytes: dev.upload_bytes,
                policy_id: Some(pol.id.clone()),
                action,
                enabled: pol.enabled,
                manual: false,
            });
        } else {
            items.push(LanDeviceItem {
                ip: dev.ip,
                mac: dev.mac,
                hostname: dev.hostname,
                remark: String::new(),
                online: dev.online,
                active_connections: dev.active_connections,
                download_bytes: dev.download_bytes,
                upload_bytes: dev.upload_bytes,
                policy_id: None,
                action: "FOLLOW".to_string(),
                enabled: false,
                manual: false,
            });
        }
    }

    // Append configured policies for offline devices or manual IP/CIDR entries
    for (idx, pol) in cfg.device_policies.iter().enumerate() {
        if matched_policy_indices[idx] {
            continue;
        }
        let action = if pol.enabled && !pol.action.trim().is_empty() {
            pol.action.clone()
        } else {
            "FOLLOW".to_string()
        };
        items.push(LanDeviceItem {
            ip: canonical_policy_key(&pol.ip),
            mac: pol.mac.clone(),
            hostname: String::new(),
            remark: pol.name.clone(),
            online: false,
            active_connections: 0,
            download_bytes: 0,
            upload_bytes: 0,
            policy_id: Some(pol.id.clone()),
            action,
            enabled: pol.enabled,
            manual: true,
        });
    }

    items.sort_by(|a, b| {
        let a_has_policy = a.action != "FOLLOW" && a.enabled;
        let b_has_policy = b.action != "FOLLOW" && b.enabled;
        b_has_policy
            .cmp(&a_has_policy)
            .then_with(|| b.online.cmp(&a.online))
            .then_with(|| b.active_connections.cmp(&a.active_connections))
            .then_with(|| ip_sort_key(&a.ip).cmp(&ip_sort_key(&b.ip)))
    });

    items
}

pub fn discover_lan_devices(
    connections: &ConnectionsSnapshot,
    cfg: &AppConfig,
) -> Vec<LanDeviceItem> {
    let dhcp = fs::read_to_string("/tmp/dhcp.leases").ok();
    let arp = fs::read_to_string("/proc/net/arp").ok();
    discover_lan_devices_from_sources(dhcp.as_deref(), arp.as_deref(), connections, cfg)
}

#[cfg(test)]
mod tests {
    use super::*;
    use kaze_core::models::ConnectionItem;

    #[test]
    fn merges_dhcp_arp_connections_and_policies_with_priority_sort() {
        let leases = "\
1797000000 aa:bb:cc:dd:ee:01 192.168.1.50 Apple-TV *
1797000000 aa:bb:cc:dd:ee:02 192.168.1.51 * *
";
        let arp = "\
IP address       HW type     Flags       HW address            Mask     Device
192.168.1.60     0x1         0x2         aa:bb:cc:dd:ee:03     *        br-lan
192.168.1.99     0x1         0x0         00:00:00:00:00:00     *        br-lan
198.18.0.5       0x1         0x2         aa:bb:cc:dd:ee:04     *        kaze-tun
";
        let conns = ConnectionsSnapshot {
            connections: vec![
                ConnectionItem {
                    id: "c1".into(),
                    host: "youtube.com".into(),
                    dst_port: "443".into(),
                    source_ip: "192.168.1.50".into(),
                    network: "TCP".into(),
                    conn_type: "Tun".into(),
                    process: String::new(),
                    process_path: String::new(),
                    rule: "SRC-IP-CIDR".into(),
                    rule_payload: "192.168.1.50/32".into(),
                    chains: vec!["Proxy 节点选择".into()],
                    upload: 100,
                    download: 5000,
                    start: String::new(),
                },
                ConnectionItem {
                    id: "c2".into(),
                    host: "github.com".into(),
                    dst_port: "443".into(),
                    source_ip: "192.168.1.60".into(),
                    network: "TCP".into(),
                    conn_type: "Tun".into(),
                    process: String::new(),
                    process_path: String::new(),
                    rule: "DIRECT".into(),
                    rule_payload: String::new(),
                    chains: vec!["DIRECT".into()],
                    upload: 200,
                    download: 300,
                    start: String::new(),
                },
            ],
            ..Default::default()
        };

        let mut cfg = AppConfig::default();
        cfg.device_policies = vec![
            DevicePolicy {
                id: "dev-nas".into(),
                ip: "192.168.1.60".into(),
                mac: "aa:bb:cc:dd:ee:03".into(),
                name: "群晖 NAS".into(),
                action: "DIRECT".into(),
                enabled: true,
            },
            DevicePolicy {
                id: "dev-subnet".into(),
                ip: "192.168.1.128/25".into(),
                mac: String::new(),
                name: "物联网网段".into(),
                action: "REJECT".into(),
                enabled: true,
            },
        ];

        let list = discover_lan_devices_from_sources(Some(leases), Some(arp), &conns, &cfg);
        assert_eq!(list.len(), 4);
        // Active policy + online comes first
        assert_eq!(list[0].ip, "192.168.1.60");
        assert_eq!(list[0].remark, "群晖 NAS");
        assert_eq!(list[0].action, "DIRECT");
        assert_eq!(list[0].active_connections, 1);
        // Offline manual subnet policy comes second (has active policy)
        assert_eq!(list[1].ip, "192.168.1.128/25");
        assert!(list[1].manual);
        assert_eq!(list[1].action, "REJECT");
        // Online Apple TV with 1 active connection comes before idle 192.168.1.51
        assert_eq!(list[2].ip, "192.168.1.50");
        assert_eq!(list[2].hostname, "Apple-TV");
        assert_eq!(list[2].download_bytes, 5000);
        assert_eq!(list[3].ip, "192.168.1.51");
        assert_eq!(list[3].hostname, "");
    }
}
