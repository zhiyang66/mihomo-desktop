use crate::models::{
    AppConfig, InspectedSubscriptionGroup, InspectedSubscriptionRule, SubscriptionInspection,
};
use crate::store;
use anyhow::{Context, Result};
use serde_yaml::{Mapping, Value};
use std::collections::HashSet;
use std::fs;
use std::path::Path;

const EXCLUDE_INFO_REGEX: &str =
    "(?i)traffic|expire|到期|剩余|剩余流量|已用流量|总流量|流量剩余|流量重置|流量[:：]|官网|重置|过期|套餐|更新订阅|订阅地址|电报群|交流群|通知群|官方群|群组|通知|维护|失联|网址|邀请";

struct BuiltinRuleSetSpec {
    name: &'static str,
    behavior: &'static str,
    url: &'static str,
    embedded: &'static [u8],
}

const BUILTIN_RULE_SETS: &[BuiltinRuleSetSpec] = &[
    BuiltinRuleSetSpec {
        name: "private-domain",
        behavior: "domain",
        url: "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/private.mrs",
        embedded: include_bytes!("../rulesets/private-domain.mrs"),
    },
    BuiltinRuleSetSpec {
        name: "private-ip",
        behavior: "ipcidr",
        url: "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geoip/private.mrs",
        embedded: include_bytes!("../rulesets/private-ip.mrs"),
    },
    BuiltinRuleSetSpec {
        name: "reject-ads",
        behavior: "domain",
        url: "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/category-ads-all.mrs",
        embedded: include_bytes!("../rulesets/reject-ads.mrs"),
    },
    BuiltinRuleSetSpec {
        name: "ai-intl",
        behavior: "domain",
        url: "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/category-ai-!cn.mrs",
        embedded: include_bytes!("../rulesets/ai-intl.mrs"),
    },
    BuiltinRuleSetSpec {
        name: "github",
        behavior: "domain",
        url: "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/github.mrs",
        embedded: include_bytes!("../rulesets/github.mrs"),
    },
    BuiltinRuleSetSpec {
        name: "youtube",
        behavior: "domain",
        url: "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/youtube.mrs",
        embedded: include_bytes!("../rulesets/youtube.mrs"),
    },
    BuiltinRuleSetSpec {
        name: "netflix",
        behavior: "domain",
        url: "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/netflix.mrs",
        embedded: include_bytes!("../rulesets/netflix.mrs"),
    },
    BuiltinRuleSetSpec {
        name: "disney",
        behavior: "domain",
        url: "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/disney.mrs",
        embedded: include_bytes!("../rulesets/disney.mrs"),
    },
    BuiltinRuleSetSpec {
        name: "tiktok",
        behavior: "domain",
        url: "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/tiktok.mrs",
        embedded: include_bytes!("../rulesets/tiktok.mrs"),
    },
    BuiltinRuleSetSpec {
        name: "spotify",
        behavior: "domain",
        url: "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/spotify.mrs",
        embedded: include_bytes!("../rulesets/spotify.mrs"),
    },
    BuiltinRuleSetSpec {
        name: "telegram-domain",
        behavior: "domain",
        url: "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/telegram.mrs",
        embedded: include_bytes!("../rulesets/telegram-domain.mrs"),
    },
    BuiltinRuleSetSpec {
        name: "telegram-ip",
        behavior: "ipcidr",
        url: "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geoip/telegram.mrs",
        embedded: include_bytes!("../rulesets/telegram-ip.mrs"),
    },
    BuiltinRuleSetSpec {
        name: "discord",
        behavior: "domain",
        url: "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/discord.mrs",
        embedded: include_bytes!("../rulesets/discord.mrs"),
    },
    BuiltinRuleSetSpec {
        name: "twitter",
        behavior: "domain",
        url: "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/twitter.mrs",
        embedded: include_bytes!("../rulesets/twitter.mrs"),
    },
    BuiltinRuleSetSpec {
        name: "apple-cn",
        behavior: "domain",
        url: "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/apple-cn.mrs",
        embedded: include_bytes!("../rulesets/apple-cn.mrs"),
    },
    BuiltinRuleSetSpec {
        name: "apple",
        behavior: "domain",
        url: "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/apple.mrs",
        embedded: include_bytes!("../rulesets/apple.mrs"),
    },
    BuiltinRuleSetSpec {
        name: "microsoft-cn",
        behavior: "domain",
        url: "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/microsoft@cn.mrs",
        embedded: include_bytes!("../rulesets/microsoft-cn.mrs"),
    },
    BuiltinRuleSetSpec {
        name: "microsoft",
        behavior: "domain",
        url: "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/microsoft.mrs",
        embedded: include_bytes!("../rulesets/microsoft.mrs"),
    },
    BuiltinRuleSetSpec {
        name: "steam-cn",
        behavior: "domain",
        url: "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/steam@cn.mrs",
        embedded: include_bytes!("../rulesets/steam-cn.mrs"),
    },
    BuiltinRuleSetSpec {
        name: "steam",
        behavior: "domain",
        url: "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/steam.mrs",
        embedded: include_bytes!("../rulesets/steam.mrs"),
    },
    BuiltinRuleSetSpec {
        name: "bilibili",
        behavior: "domain",
        url: "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/bilibili.mrs",
        embedded: include_bytes!("../rulesets/bilibili.mrs"),
    },
    BuiltinRuleSetSpec {
        name: "google",
        behavior: "domain",
        url: "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/google.mrs",
        embedded: include_bytes!("../rulesets/google.mrs"),
    },
    BuiltinRuleSetSpec {
        name: "gfw",
        behavior: "domain",
        url: "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/gfw.mrs",
        embedded: include_bytes!("../rulesets/gfw.mrs"),
    },
    BuiltinRuleSetSpec {
        name: "geosite-cn",
        behavior: "domain",
        url: "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geosite/cn.mrs",
        embedded: include_bytes!("../rulesets/geosite-cn.mrs"),
    },
    BuiltinRuleSetSpec {
        name: "geoip-cn",
        behavior: "ipcidr",
        url: "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@meta/geo/geoip/cn.mrs",
        embedded: include_bytes!("../rulesets/geoip-cn.mrs"),
    },
];

fn ensure_embedded_ruleset(runtime_dir: &Path, spec: &BuiltinRuleSetSpec) {
    let dir = runtime_dir.join("ruleset");
    let _ = fs::create_dir_all(&dir);
    let target = dir.join(format!("{}.mrs", spec.name));
    if !target.is_file() || fs::metadata(&target).map(|m| m.len() == 0).unwrap_or(true) {
        let _ = fs::write(&target, spec.embedded);
    }
}

fn y_str(s: &str) -> Value {
    Value::String(s.to_string())
}

fn y_bool(b: bool) -> Value {
    Value::Bool(b)
}

fn y_u64(n: u64) -> Value {
    Value::Number(n.into())
}

fn y_seq(items: Vec<Value>) -> Value {
    Value::Sequence(items)
}

fn insert(map: &mut Mapping, k: &str, v: Value) {
    map.insert(y_str(k), v);
}

fn normalize_rule_line(line: &str) -> String {
    line.split(',')
        .map(|part| part.trim())
        .collect::<Vec<_>>()
        .join(",")
}

/// Checks cached provider YAML files to determine whether at least one real (non-info)
/// proxy node matches `filter_pattern`. Prevents emitting an empty hidden url-test helper
/// that Mihomo would turn into `COMPATIBLE` (DIRECT), causing silent proxy bypass.
fn cached_providers_match_filter(
    runtime_dir: &Path,
    provider_ids: &[String],
    filter_pattern: &str,
) -> bool {
    let Ok(filter_re) = regex::Regex::new(filter_pattern) else {
        return false;
    };
    let exclude_re = regex::Regex::new(EXCLUDE_INFO_REGEX).ok();

    for pid in provider_ids {
        let p = runtime_dir.join("providers").join(format!("{}.yaml", pid));
        let Ok(raw) = fs::read_to_string(&p) else {
            continue;
        };
        let Ok(Value::Mapping(map)) = serde_yaml::from_str::<Value>(&raw) else {
            continue;
        };
        let Some(Value::Sequence(proxies)) = map.get(&y_str("proxies")) else {
            continue;
        };
        for item in proxies {
            let Some(name) = item
                .as_mapping()
                .and_then(|m| m.get(&y_str("name")))
                .and_then(|v| v.as_str())
            else {
                continue;
            };
            if exclude_re.as_ref().map(|re| re.is_match(name)).unwrap_or(false) {
                continue;
            }
            if filter_re.is_match(name) {
                return true;
            }
        }
    }
    false
}

fn build_base_settings(root: &mut Mapping, cfg: &AppConfig) {
    let s = &cfg.settings;
    insert(root, "mixed-port", y_u64(s.mixed_port as u64));
    insert(root, "allow-lan", y_bool(s.allow_lan));
    insert(
        root,
        "bind-address",
        y_str(if s.allow_lan { "*" } else { "127.0.0.1" }),
    );
    insert(root, "mode", y_str(&s.mode));
    insert(root, "log-level", y_str(&s.log_level));
    insert(root, "ipv6", y_bool(s.ipv6));
    insert(root, "unified-delay", y_bool(true));
    insert(root, "tcp-concurrent", y_bool(true));
    insert(root, "find-process-mode", y_str("strict"));
    insert(
        root,
        "external-controller",
        y_str(&format!("127.0.0.1:{}", s.controller_port)),
    );
    insert(root, "secret", y_str(&s.controller_secret));

    let mut profile = Mapping::new();
    insert(&mut profile, "store-selected", y_bool(true));
    insert(&mut profile, "store-fake-ip", y_bool(true));
    insert(root, "profile", Value::Mapping(profile));

    // DNS configuration (universal across arbitrary subscriptions, supports subscription hosts & Fake-IP)
    let mut fake_ip_filter = vec![
        y_str("*.lan"),
        y_str("*.local"),
        y_str("+.lan"),
        y_str("+.local"),
        y_str("localhost.ptlogin2.qq.com"),
        y_str("+.msftconnecttest.com"),
        y_str("+.msftncsi.com"),
        y_str("time.*.com"),
        y_str("time.*.gov"),
        y_str("time.*.edu.cn"),
        y_str("time.*.apple.com"),
        y_str("ntp.*.com"),
        y_str("*.ntp.org.cn"),
        y_str("+.pool.ntp.org"),
        y_str("stun.*.*"),
        y_str("stun.*.*.*"),
        y_str("+.stun.*.*"),
        y_str("+.stun.*.*.*"),
        y_str("+.stun.*.*.*.*"),
        y_str("lens.l.google.com"),
        y_str("proxy.golang.org"),
    ];
    for r in cfg.rules.iter().filter(|r| r.enabled && r.action == "DIRECT") {
        let p = r.payload.trim();
        if p.is_empty() {
            continue;
        }
        match r.rule_type.as_str() {
            "DOMAIN" => fake_ip_filter.push(y_str(p)),
            "DOMAIN-SUFFIX" => fake_ip_filter.push(y_str(&format!("+.{}", p))),
            _ => {}
        }
    }

    let mut dns = Mapping::new();
    insert(&mut dns, "enable", y_bool(true));
    if let Ok(dns_listen) = std::env::var("KAZE_DNS_LISTEN") {
        let trimmed = dns_listen.trim();
        if !trimmed.is_empty() {
            insert(&mut dns, "listen", y_str(trimmed));
        }
    }
    insert(&mut dns, "ipv6", y_bool(s.ipv6));
    insert(&mut dns, "use-hosts", y_bool(true));
    insert(&mut dns, "use-system-hosts", y_bool(true));
    insert(
        &mut dns,
        "enhanced-mode",
        y_str(if s.dns_fake_ip { "fake-ip" } else { "redir-host" }),
    );
    insert(&mut dns, "fake-ip-range", y_str("198.18.0.1/16"));
    insert(&mut dns, "fake-ip-filter", y_seq(fake_ip_filter));
    insert(
        &mut dns,
        "default-nameserver",
        y_seq(vec![y_str("223.5.5.5"), y_str("119.29.29.29")]),
    );
    insert(
        &mut dns,
        "proxy-server-nameserver",
        y_seq(vec![
            y_str("https://doh.pub/dns-query"),
            y_str("https://dns.alidns.com/dns-query"),
            y_str("223.5.5.5"),
            y_str("119.29.29.29"),
        ]),
    );
    insert(
        &mut dns,
        "nameserver",
        y_seq(vec![
            y_str("https://doh.pub/dns-query"),
            y_str("https://dns.alidns.com/dns-query"),
        ]),
    );
    // In redir-host mode (Fake-IP disabled), add overseas DoH fallback with respect-rules so
    // overseas domains resolve without GFW poisoning while proxy-server-nameserver stays direct.
    if !s.dns_fake_ip {
        insert(&mut dns, "respect-rules", y_bool(true));
        insert(
            &mut dns,
            "fallback",
            y_seq(vec![
                y_str("https://1.1.1.1/dns-query"),
                y_str("https://8.8.8.8/dns-query"),
            ]),
        );
        let mut fb_filter = Mapping::new();
        insert(&mut fb_filter, "geoip", y_bool(false));
        insert(
            &mut fb_filter,
            "ipcidr",
            y_seq(vec![y_str("240.0.0.0/4"), y_str("0.0.0.0/32")]),
        );
        insert(&mut dns, "fallback-filter", Value::Mapping(fb_filter));
    }
    insert(root, "dns", Value::Mapping(dns));

    // TUN configuration
    let stack = match s.tun_stack.as_str() {
        "system" => "system",
        "gvisor" => "gvisor",
        _ => "mixed",
    };
    let mut tun = Mapping::new();
    insert(&mut tun, "enable", y_bool(s.enable_tun));
    insert(&mut tun, "stack", y_str(stack));
    // macOS requires utun[0-9]* interface names (omitting `device` lets Mihomo auto-allocate utunN)
    #[cfg(not(target_os = "macos"))]
    insert(&mut tun, "device", y_str("kaze-tun"));
    insert(&mut tun, "auto-route", y_bool(true));
    insert(&mut tun, "auto-detect-interface", y_bool(true));
    insert(
        &mut tun,
        "dns-hijack",
        y_seq(vec![y_str("any:53"), y_str("tcp://any:53")]),
    );
    insert(root, "tun", Value::Mapping(tun));

    // Sniffer: extract domains from TLS/HTTP/QUIC so domain rules & AI/Streaming work reliably
    let mut sniff_http = Mapping::new();
    insert(
        &mut sniff_http,
        "ports",
        y_seq(vec![y_u64(80), y_str("8080-8880")]),
    );
    insert(&mut sniff_http, "override-destination", y_bool(true));
    let mut sniff_tls = Mapping::new();
    insert(&mut sniff_tls, "ports", y_seq(vec![y_u64(443), y_u64(8443)]));
    let mut sniff_quic = Mapping::new();
    insert(&mut sniff_quic, "ports", y_seq(vec![y_u64(443), y_u64(8443)]));
    let mut sniff = Mapping::new();
    insert(&mut sniff, "HTTP", Value::Mapping(sniff_http));
    insert(&mut sniff, "TLS", Value::Mapping(sniff_tls));
    insert(&mut sniff, "QUIC", Value::Mapping(sniff_quic));
    let mut sniffer = Mapping::new();
    insert(&mut sniffer, "enable", y_bool(true));
    insert(&mut sniffer, "sniff", Value::Mapping(sniff));
    insert(
        &mut sniffer,
        "skip-domain",
        y_seq(vec![y_str("Mijia Cloud"), y_str("+.push.apple.com")]),
    );
    insert(root, "sniffer", Value::Mapping(sniffer));
}

pub fn generate_mihomo_yaml(cfg: &AppConfig, runtime_dir: &Path) -> Result<String> {
    store::ensure_dirs()?;

    // Mode B: Single-subscription exclusive mode (keep active subscription's own groups & rules)
    if !cfg.settings.use_client_rules {
        let active_sub = cfg
            .settings
            .active_single_sub_id
            .as_ref()
            .and_then(|id| cfg.subscriptions.iter().find(|s| &s.id == id))
            .or_else(|| cfg.subscriptions.iter().find(|s| s.enabled))
            .or_else(|| cfg.subscriptions.first());

        if let Some(sub) = active_sub {
            let cached = runtime_dir.join("providers").join(format!("{}.yaml", sub.id));
            if cached.is_file() {
                if let Ok(raw) = fs::read_to_string(&cached) {
                    if let Ok(Value::Mapping(mut sub_map)) = serde_yaml::from_str::<Value>(&raw) {
                        // Only enter single-sub exclusive mode when subscription carries non-empty proxy-groups
                        let has_sub_groups = sub_map
                            .get(&y_str("proxy-groups"))
                            .and_then(|v| v.as_sequence())
                            .map(|s| !s.is_empty())
                            .unwrap_or(false);
                        if has_sub_groups {
                            // Strip upstream ports & controller keys to prevent local port collisions
                            for conflict_key in [
                                "port",
                                "socks-port",
                                "redir-port",
                                "tproxy-port",
                                "external-controller-tls",
                                "external-controller-unix",
                            ] {
                                sub_map.remove(&y_str(conflict_key));
                            }
                            build_base_settings(&mut sub_map, cfg);

                            // Preserve user's custom (non-builtin) rules at the top of single-sub rules
                            // when targeting DIRECT, REJECT, or a valid group present in this subscription.
                            let sub_group_names: HashSet<String> = sub_map
                                .get(&y_str("proxy-groups"))
                                .and_then(|v| v.as_sequence())
                                .map(|seq| {
                                    seq.iter()
                                        .filter_map(|g| {
                                            g.as_mapping()
                                                .and_then(|m| m.get(&y_str("name")))
                                                .and_then(|n| n.as_str())
                                                .map(|s| s.to_string())
                                        })
                                        .collect()
                                })
                                .unwrap_or_default();

                            let has_geoip = runtime_dir.join("geoip.metadb").exists()
                                || runtime_dir.join("Country.mmdb").exists();
                            let has_geosite = runtime_dir.join("geosite.dat").exists()
                                || runtime_dir.join("GEOSITE.dat").exists();

                            let mut custom_prefix: Vec<Value> = Vec::new();
                            let mut seen_prefix: HashSet<String> = HashSet::new();
                            for r in cfg
                                .rules
                                .iter()
                                .filter(|r| r.enabled && !r.id.starts_with("builtin-"))
                            {
                                let payload = r.payload.trim();
                                if payload.is_empty() || r.rule_type == "RULE-SET" {
                                    continue;
                                }
                                if r.rule_type == "GEOIP" && !has_geoip {
                                    continue;
                                }
                                if r.rule_type == "GEOSITE" && !has_geosite {
                                    continue;
                                }
                                let action = r.action.trim();
                                let valid_target = action == "DIRECT"
                                    || action == "REJECT"
                                    || sub_group_names.contains(action);
                                if !valid_target {
                                    continue;
                                }
                                let is_ip = matches!(
                                    r.rule_type.as_str(),
                                    "IP-CIDR" | "IP-CIDR6" | "GEOIP"
                                );
                                let line = if is_ip && r.no_resolve {
                                    format!("{},{},{},no-resolve", r.rule_type, payload, action)
                                } else {
                                    format!("{},{},{}", r.rule_type, payload, action)
                                };
                                let norm = normalize_rule_line(&line);
                                if seen_prefix.insert(norm) {
                                    custom_prefix.push(y_str(&line));
                                }
                            }

                            if !custom_prefix.is_empty() {
                                let existing_rules = sub_map
                                    .get(&y_str("rules"))
                                    .and_then(|v| v.as_sequence())
                                    .cloned()
                                    .unwrap_or_default();
                                for item in existing_rules {
                                    let dup = item
                                        .as_str()
                                        .map(|s| seen_prefix.contains(&normalize_rule_line(s)))
                                        .unwrap_or(false);
                                    if !dup {
                                        custom_prefix.push(item);
                                    }
                                }
                                insert(&mut sub_map, "rules", y_seq(custom_prefix));
                            }

                            return serde_yaml::to_string(&Value::Mapping(sub_map))
                                .context("failed to serialize single-sub Mihomo YAML");
                        }
                    }
                }
            }
        }
    }

    // Mode A: Client unified rules & multi-subscription merge mode
    let s = &cfg.settings;
    let mut root = Mapping::new();
    build_base_settings(&mut root, cfg);

    let enabled_subs: Vec<_> = if s.use_client_rules {
        cfg.subscriptions
            .iter()
            .filter(|sub| sub.enabled && !sub.url.trim().is_empty())
            .collect()
    } else {
        cfg.settings
            .active_single_sub_id
            .as_ref()
            .and_then(|id| cfg.subscriptions.iter().find(|x| &x.id == id))
            .or_else(|| cfg.subscriptions.iter().find(|x| x.enabled))
            .or_else(|| cfg.subscriptions.first())
            .into_iter()
            .collect()
    };

    let mut providers = Mapping::new();
    let mut primary_ids: Vec<String> = Vec::new();
    let mut backup_ids: Vec<String> = Vec::new();
    let mut all_ids: Vec<String> = Vec::new();

    for sub in &enabled_subs {
        let mut p = Mapping::new();
        let rel_path = format!("./providers/{}.yaml", sub.id);

        if sub.kind == "file" {
            let cached = runtime_dir.join("providers").join(format!("{}.yaml", sub.id));
            if !cached.is_file() {
                continue;
            }
            insert(&mut p, "type", y_str("file"));
            insert(&mut p, "path", y_str(&rel_path));
        } else {
            insert(&mut p, "type", y_str("http"));
            insert(&mut p, "url", y_str(sub.url.trim()));
            insert(&mut p, "path", y_str(&rel_path));
            insert(&mut p, "interval", y_u64(sub.interval.max(300)));

            let mut header = Mapping::new();
            insert(&mut header, "User-Agent", y_seq(vec![y_str("clash.meta")]));
            insert(&mut p, "header", Value::Mapping(header));
        }

        let prefix = if !sub.prefix.is_empty() {
            sub.prefix.clone()
        } else if enabled_subs.len() > 1 {
            format!("[{}] ", sub.name)
        } else {
            String::new()
        };

        if !prefix.is_empty() {
            let mut ov = Mapping::new();
            insert(&mut ov, "additional-prefix", y_str(&prefix));
            insert(&mut p, "override", Value::Mapping(ov));
        }

        let mut hc = Mapping::new();
        insert(&mut hc, "enable", y_bool(true));
        insert(&mut hc, "url", y_str(&s.test_url));
        insert(&mut hc, "interval", y_u64(180));
        insert(&mut hc, "lazy", y_bool(false));
        insert(&mut p, "health-check", Value::Mapping(hc));

        insert(&mut providers, &sub.id, Value::Mapping(p));

        all_ids.push(sub.id.clone());
        if sub.role == "backup" {
            backup_ids.push(sub.id.clone());
        } else {
            primary_ids.push(sub.id.clone());
        }
    }

    if !providers.is_empty() {
        insert(&mut root, "proxy-providers", Value::Mapping(providers));
    }

    // Merge top-level `hosts:` from every enabled subscription's cached YAML so any
    // subscription using custom host aliases for its proxy servers resolves cleanly in Mode A.
    let mut merged_hosts = Mapping::new();
    for sid in &all_ids {
        let p = runtime_dir.join("providers").join(format!("{}.yaml", sid));
        let Ok(raw) = fs::read_to_string(&p) else {
            continue;
        };
        let Ok(Value::Mapping(sub_yaml)) = serde_yaml::from_str::<Value>(&raw) else {
            continue;
        };
        if let Some(Value::Mapping(hmap)) = sub_yaml.get(&y_str("hosts")) {
            for (k, v) in hmap {
                merged_hosts.entry(k.clone()).or_insert_with(|| v.clone());
            }
        }
    }
    if !merged_hosts.is_empty() {
        insert(&mut root, "hosts", Value::Mapping(merged_hosts));
    }

    let effective_groups = if cfg.proxy_groups.is_empty() && !all_ids.is_empty() {
        crate::models::default_proxy_groups()
    } else {
        cfg.proxy_groups.clone()
    };

    let mut groups: Vec<Value> = Vec::new();
    let mut valid_group_names: HashSet<String> = HashSet::new();

    if !all_ids.is_empty() {
        let enabled_set: HashSet<&str> = all_ids.iter().map(|s| s.as_str()).collect();
        let has_both_roles = !primary_ids.is_empty() && !backup_ids.is_empty();

        // Auxiliary primary/backup auto groups when both primary and backup exist
        if has_both_roles {
            for (gname, ids) in [("主力自动", &primary_ids), ("备用自动", &backup_ids)] {
                let mut g = Mapping::new();
                insert(&mut g, "name", y_str(gname));
                insert(&mut g, "type", y_str("url-test"));
                insert(&mut g, "use", y_seq(ids.iter().map(|i| y_str(i)).collect()));
                insert(&mut g, "exclude-filter", y_str(EXCLUDE_INFO_REGEX));
                insert(&mut g, "url", y_str(&s.test_url));
                insert(&mut g, "interval", y_u64(180));
                insert(&mut g, "tolerance", y_u64(50));
                insert(&mut g, "lazy", y_bool(false));
                groups.push(Value::Mapping(g));
                valid_group_names.insert(gname.to_string());
            }
        }

        // Strictly acyclic group references: select groups may reference non-select groups
        // (url-test / fallback / load-balance) + DIRECT, while non-select groups only use providers.
        // This guarantees zero proxy-group loops regardless of custom user sorting!
        let auto_child_names: Vec<String> = effective_groups
            .iter()
            .filter(|g| {
                g.id != "grp-reject"
                    && g.name != "广告拦截"
                    && matches!(
                        g.group_type.as_str(),
                        "url-test" | "fallback" | "load-balance"
                    )
            })
            .map(|g| g.name.clone())
            .collect();

        let user_group_names: HashSet<&str> =
            effective_groups.iter().map(|g| g.name.as_str()).collect();
        let mut hidden_auto_groups: Vec<Value> = Vec::new();

        for cg in &effective_groups {
            let mut g = Mapping::new();
            insert(&mut g, "name", y_str(&cg.name));
            let is_reject_group = cg.id == "grp-reject" || cg.name == "广告拦截";
            let gtype = if is_reject_group {
                "select"
            } else {
                match cg.group_type.as_str() {
                    "url-test" => "url-test",
                    "fallback" => "fallback",
                    "load-balance" => "load-balance",
                    _ => "select",
                }
            };
            insert(&mut g, "type", y_str(gtype));

            if is_reject_group {
                insert(&mut g, "proxies", y_seq(vec![y_str("REJECT"), y_str("DIRECT")]));
                valid_group_names.insert(cg.name.clone());
                groups.push(Value::Mapping(g));
                continue;
            }

            let selected_provider_ids: Vec<String> = if cg.subscription_ids.is_empty() {
                all_ids.clone()
            } else {
                let matched: Vec<String> = cg
                    .subscription_ids
                    .iter()
                    .filter(|id| enabled_set.contains(id.as_str()))
                    .cloned()
                    .collect();
                if matched.is_empty() {
                    all_ids.clone()
                } else {
                    matched
                }
            };
            let selected_providers: Vec<Value> =
                selected_provider_ids.iter().map(|i| y_str(i)).collect();

            if gtype == "fallback" && has_both_roles && cg.subscription_ids.is_empty() && cg.filter.trim().is_empty() {
                // Multi-subscription failover: primary pool first, backup pool second
                insert(
                    &mut g,
                    "proxies",
                    y_seq(vec![y_str("主力自动"), y_str("备用自动")]),
                );
            } else {
                if gtype == "select" {
                    let mut p_refs: Vec<Value> = Vec::new();
                    let prefer_direct = cg.id == "grp-apple-ms" || cg.name == "苹果与微软";
                    if prefer_direct {
                        p_refs.push(y_str("DIRECT"));
                    }

                    // For region-filtered select groups (e.g. AI 服务 excluding HK), only create and
                    // prepend a hidden matching url-test helper when cached providers actually have
                    // >= 1 matching node; otherwise fall back safely to global Auto 自动测速 so
                    // empty filters never collapse into Mihomo COMPATIBLE (DIRECT).
                    let filter_trimmed = cg.filter.trim();
                    if !filter_trimmed.is_empty()
                        && cached_providers_match_filter(
                            runtime_dir,
                            &selected_provider_ids,
                            filter_trimmed,
                        )
                    {
                        let helper_name = format!("{} · 自动优选", cg.name);
                        if !user_group_names.contains(helper_name.as_str())
                            && !valid_group_names.contains(&helper_name)
                        {
                            let mut hg = Mapping::new();
                            insert(&mut hg, "name", y_str(&helper_name));
                            insert(&mut hg, "type", y_str("url-test"));
                            insert(&mut hg, "hidden", y_bool(true));
                            insert(&mut hg, "use", y_seq(selected_providers.clone()));
                            insert(&mut hg, "filter", y_str(filter_trimmed));
                            insert(&mut hg, "exclude-filter", y_str(EXCLUDE_INFO_REGEX));
                            let turl = if cg.test_url.trim().is_empty() {
                                &s.test_url
                            } else {
                                cg.test_url.trim()
                            };
                            insert(&mut hg, "url", y_str(turl));
                            insert(&mut hg, "interval", y_u64(cg.interval.max(30)));
                            insert(&mut hg, "tolerance", y_u64(50));
                            insert(&mut hg, "lazy", y_bool(false));
                            hidden_auto_groups.push(Value::Mapping(hg));
                            valid_group_names.insert(helper_name.clone());
                            p_refs.push(y_str(&helper_name));
                        }
                    }

                    for cname in &auto_child_names {
                        if cname != &cg.name {
                            p_refs.push(y_str(cname));
                        }
                    }
                    if !prefer_direct {
                        p_refs.push(y_str("DIRECT"));
                    }
                    insert(&mut g, "proxies", y_seq(p_refs));
                }
                insert(&mut g, "use", y_seq(selected_providers));
                if !cg.filter.trim().is_empty() {
                    insert(&mut g, "filter", y_str(cg.filter.trim()));
                }
                insert(&mut g, "exclude-filter", y_str(EXCLUDE_INFO_REGEX));
            }

            if gtype != "select" {
                let turl = if cg.test_url.trim().is_empty() {
                    &s.test_url
                } else {
                    cg.test_url.trim()
                };
                insert(&mut g, "url", y_str(turl));
                insert(&mut g, "interval", y_u64(cg.interval.max(30)));
                if gtype == "url-test" {
                    insert(&mut g, "tolerance", y_u64(50));
                }
                insert(&mut g, "lazy", y_bool(false));
            }

            valid_group_names.insert(cg.name.clone());
            groups.push(Value::Mapping(g));
        }

        // Put user's custom groups ahead of auxiliary 主力自动/备用自动 & hidden regional auto-helpers
        if has_both_roles && groups.len() > 2 {
            let aux = groups.drain(0..2).collect::<Vec<_>>();
            groups.extend(aux);
        }
        groups.extend(hidden_auto_groups);
    }

    if !groups.is_empty() {
        insert(&mut root, "proxy-groups", y_seq(groups));
    }

    let default_proxy_target = if all_ids.is_empty() {
        "DIRECT"
    } else {
        effective_groups
            .iter()
            .find(|g| g.id != "grp-reject" && g.name != "广告拦截")
            .map(|g| g.name.as_str())
            .unwrap_or("DIRECT")
    };

    let has_geoip =
        runtime_dir.join("geoip.metadb").exists() || runtime_dir.join("Country.mmdb").exists();
    let has_geosite = runtime_dir.join("geosite.dat").exists()
        || runtime_dir.join("GEOSITE.dat").exists();

    let mut rule_providers = Mapping::new();
    let mut rules: Vec<Value> = Vec::new();
    for r in cfg.rules.iter().filter(|r| r.enabled) {
        let payload = r.payload.trim();
        if payload.is_empty() {
            continue;
        }
        // Skip GEOIP / GEOSITE if local database files don't exist yet so Mihomo never fails offline startup
        if r.rule_type == "GEOIP" && !has_geoip {
            continue;
        }
        if r.rule_type == "GEOSITE" && !has_geosite {
            continue;
        }
        if r.rule_type == "RULE-SET" {
            if let Some(spec) = BUILTIN_RULE_SETS.iter().find(|sp| sp.name == payload) {
                ensure_embedded_ruleset(runtime_dir, spec);
                if !rule_providers.contains_key(&y_str(spec.name)) {
                    let mut rp = Mapping::new();
                    insert(&mut rp, "type", y_str("http"));
                    insert(&mut rp, "behavior", y_str(spec.behavior));
                    insert(&mut rp, "format", y_str("mrs"));
                    insert(&mut rp, "url", y_str(spec.url));
                    insert(&mut rp, "path", y_str(&format!("./ruleset/{}.mrs", spec.name)));
                    insert(&mut rp, "interval", y_u64(86400));
                    insert(&mut rule_providers, spec.name, Value::Mapping(rp));
                }
            } else {
                // Unknown rule-set name; skip so Mihomo never fails validation
                continue;
            }
        }
        let target = if r.action == "DIRECT" || r.action == "REJECT" {
            r.action.as_str()
        } else if valid_group_names.contains(&r.action) {
            r.action.as_str()
        } else if all_ids.is_empty() {
            // Without subscriptions, skip proxy-targeted rules (except DIRECT/REJECT)
            continue;
        } else {
            default_proxy_target
        };
        let is_ip_or_ipset = matches!(r.rule_type.as_str(), "IP-CIDR" | "IP-CIDR6" | "GEOIP")
            || (r.rule_type == "RULE-SET"
                && BUILTIN_RULE_SETS
                    .iter()
                    .any(|sp| sp.name == payload && sp.behavior == "ipcidr"));
        let line = if is_ip_or_ipset && r.no_resolve {
            format!("{},{},{},no-resolve", r.rule_type, payload, target)
        } else {
            format!("{},{},{}", r.rule_type, payload, target)
        };
        rules.push(y_str(&line));
    }

    if !rule_providers.is_empty() {
        insert(&mut root, "rule-providers", Value::Mapping(rule_providers));
    }

    for lan in [
        "DOMAIN-SUFFIX,local,DIRECT",
        "IP-CIDR,127.0.0.0/8,DIRECT,no-resolve",
        "IP-CIDR,10.0.0.0/8,DIRECT,no-resolve",
        "IP-CIDR,172.16.0.0/12,DIRECT,no-resolve",
        "IP-CIDR,192.168.0.0/16,DIRECT,no-resolve",
        "IP-CIDR6,::1/128,DIRECT,no-resolve",
        "IP-CIDR6,fc00::/7,DIRECT,no-resolve",
    ] {
        rules.push(y_str(lan));
    }

    if has_geoip {
        rules.push(y_str("GEOIP,CN,DIRECT"));
    }

    rules.push(y_str(&format!("MATCH,{}", default_proxy_target)));
    insert(&mut root, "rules", y_seq(rules));

    let yaml = serde_yaml::to_string(&Value::Mapping(root))
        .context("failed to serialize Mihomo YAML")?;
    Ok(yaml)
}

pub fn write_mihomo_config(cfg: &AppConfig) -> Result<String> {
    let rdir = store::runtime_dir();
    let yaml = generate_mihomo_yaml(cfg, &rdir)?;
    let path = store::mihomo_config_path();
    fs::write(&path, &yaml).context("failed to write runtime config.yaml")?;
    Ok(yaml)
}

/// Parses a single subscription's local cached YAML to show its native proxy-groups & rules in single-sub mode.
pub fn inspect_subscription_yaml(sub_id: &str) -> SubscriptionInspection {
    let content = store::read_provider_content(sub_id);
    if content.trim().is_empty() {
        return SubscriptionInspection::default();
    }
    let Ok(Value::Mapping(map)) = serde_yaml::from_str::<Value>(&content) else {
        return SubscriptionInspection::default();
    };

    let mut groups = Vec::new();
    if let Some(Value::Sequence(gs)) = map.get(&y_str("proxy-groups")) {
        for item in gs {
            if let Value::Mapping(gm) = item {
                let name = gm
                    .get(&y_str("name"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let group_type = gm
                    .get(&y_str("type"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("select")
                    .to_string();
                let count = gm
                    .get(&y_str("proxies"))
                    .and_then(|v| v.as_sequence())
                    .map(|s| s.len())
                    .unwrap_or(0);
                if !name.is_empty() {
                    groups.push(InspectedSubscriptionGroup {
                        name,
                        group_type,
                        count,
                    });
                }
            }
        }
    }

    let mut rules = Vec::new();
    let mut total_rules = 0usize;
    if let Some(Value::Sequence(rs)) = map.get(&y_str("rules")) {
        total_rules = rs.len();
        for item in rs.iter().take(200) {
            if let Some(line) = item.as_str() {
                let parts: Vec<&str> = line.split(',').collect();
                if parts.len() >= 3 {
                    rules.push(InspectedSubscriptionRule {
                        rule_type: parts[0].trim().to_string(),
                        payload: parts[1].trim().to_string(),
                        target: parts[2].trim().to_string(),
                    });
                } else if parts.len() == 2 {
                    rules.push(InspectedSubscriptionRule {
                        rule_type: parts[0].trim().to_string(),
                        payload: "*".to_string(),
                        target: parts[1].trim().to_string(),
                    });
                }
            }
        }
    }

    SubscriptionInspection {
        groups,
        rules,
        total_rules,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::Subscription;
    use std::path::PathBuf;
    use std::process::Command;

    #[test]
    fn generated_failover_config_passes_real_mihomo_validation() {
        let tmp = std::env::temp_dir().join(format!("kaze-test-{}", uuid::Uuid::new_v4()));
        let prov = tmp.join("providers");
        fs::create_dir_all(&prov).unwrap();

        let sample_provider = r#"proxies:
  - name: "Traffic: 10 GB"
    type: ss
    server: 127.0.0.1
    port: 10001
    cipher: aes-128-gcm
    password: pass
  - name: "HK-01"
    type: ss
    server: 127.0.0.1
    port: 10002
    cipher: aes-128-gcm
    password: pass
"#;
        let primary_src = prov.join("sub-p1.yaml");
        let backup_src = prov.join("sub-b1.yaml");
        fs::write(&primary_src, sample_provider).unwrap();
        fs::write(&backup_src, sample_provider).unwrap();

        let mut cfg = AppConfig::default();
        cfg.settings.mixed_port = 17897;
        cfg.settings.controller_port = 19897;
        cfg.subscriptions.push(Subscription {
            id: "sub-p1".into(),
            name: "主力".into(),
            kind: "file".into(),
            url: primary_src.display().to_string(),
            role: "primary".into(),
            enabled: true,
            interval: 3600,
            prefix: String::new(),
            updated_at: None,
            traffic_info: None,
        });
        cfg.subscriptions.push(Subscription {
            id: "sub-b1".into(),
            name: "备用".into(),
            kind: "file".into(),
            url: backup_src.display().to_string(),
            role: "backup".into(),
            enabled: true,
            interval: 3600,
            prefix: "[备用] ".into(),
            updated_at: None,
            traffic_info: None,
        });

        let yaml = generate_mihomo_yaml(&cfg, &tmp).unwrap();
        assert!(yaml.contains("DOMAIN-SUFFIX,cloudonward.net,DIRECT"));
        assert!(yaml.contains("+.cloudonward.net"));
        assert!(yaml.contains("Proxy 节点选择"));
        assert!(yaml.contains("Auto 自动测速"));
        assert!(yaml.contains("自动容灾"));

        let cfg_path = tmp.join("config.yaml");
        fs::write(&cfg_path, &yaml).unwrap();

        let bin = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../src-tauri/binaries")
            .join(crate::mihomo::MihomoManager::target_sidecar_name());
        assert!(bin.exists(), "mihomo sidecar missing at {}", bin.display());

        let out = Command::new(&bin)
            .arg("-t")
            .arg("-d")
            .arg(&tmp)
            .arg("-f")
            .arg(&cfg_path)
            .output()
            .expect("failed to execute mihomo -t");

        let stdout = String::from_utf8_lossy(&out.stdout);
        let stderr = String::from_utf8_lossy(&out.stderr);
        let _ = fs::remove_dir_all(&tmp);

        assert!(
            out.status.success(),
            "mihomo -t failed!\nstdout:\n{}\nstderr:\n{}",
            stdout,
            stderr
        );
    }

    #[test]
    fn empty_subscriptions_produces_no_proxy_groups_and_passes_real_mihomo_validation() {
        let tmp = std::env::temp_dir().join(format!("kaze_test_empty_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(tmp.join("providers")).unwrap();

        let mut cfg = AppConfig::default();
        cfg.settings.mixed_port = 17898;
        cfg.settings.controller_port = 19898;

        assert!(cfg.proxy_groups.is_empty());
        let yaml = generate_mihomo_yaml(&cfg, &tmp).unwrap();
        assert!(!yaml.contains("proxy-groups:"));
        assert!(yaml.contains("MATCH,DIRECT"));

        let cfg_path = tmp.join("config.yaml");
        fs::write(&cfg_path, &yaml).unwrap();

        let bin = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../src-tauri/binaries")
            .join(crate::mihomo::MihomoManager::target_sidecar_name());
        let out = Command::new(&bin)
            .arg("-t")
            .arg("-d")
            .arg(&tmp)
            .arg("-f")
            .arg(&cfg_path)
            .output()
            .expect("failed to execute mihomo -t");

        let stdout = String::from_utf8_lossy(&out.stdout);
        let stderr = String::from_utf8_lossy(&out.stderr);
        let _ = fs::remove_dir_all(&tmp);

        assert!(
            out.status.success(),
            "empty-sub mihomo -t failed!\nstdout:\n{}\nstderr:\n{}",
            stdout,
            stderr
        );
    }

    #[test]
    fn single_sub_preserves_custom_direct_rules_and_ai_uses_regional_helper() {
        let tmp = std::env::temp_dir().join(format!("kaze_test_single_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(tmp.join("providers")).unwrap();

        let sub_yaml = r#"hosts:
  relay-alias.example.internal: 127.0.0.1
proxies:
  - name: "HK-01"
    type: ss
    server: relay-alias.example.internal
    port: 10001
    cipher: aes-128-gcm
    password: pass
  - name: "US-01"
    type: ss
    server: relay-alias.example.internal
    port: 10002
    cipher: aes-128-gcm
    password: pass
proxy-groups:
  - name: "Final"
    type: select
    proxies: ["HK-01", "US-01", "DIRECT"]
rules:
  - MATCH,Final
"#;
        let sub_id = "sub-single-test";
        let cached = tmp.join("providers").join(format!("{}.yaml", sub_id));
        fs::write(&cached, sub_yaml).unwrap();

        // 1. Single-sub mode preserves user custom DIRECT rule (cloudonward.net) while ignoring builtin multi-sub rules
        let mut cfg = AppConfig::default();
        cfg.settings.use_client_rules = false;
        cfg.settings.active_single_sub_id = Some(sub_id.into());
        cfg.subscriptions.push(Subscription {
            id: sub_id.into(),
            name: "测试单订阅".into(),
            kind: "file".into(),
            url: cached.display().to_string(),
            role: "primary".into(),
            enabled: true,
            interval: 3600,
            prefix: String::new(),
            updated_at: None,
            traffic_info: None,
        });

        let single_out = generate_mihomo_yaml(&cfg, &tmp).unwrap();
        let idx_custom = single_out
            .find("DOMAIN-SUFFIX,cloudonward.net,DIRECT")
            .expect("custom DIRECT rule missing in single-sub mode");
        let idx_match = single_out
            .find("MATCH,Final")
            .expect("MATCH,Final missing in single-sub mode");
        assert!(idx_custom < idx_match, "custom rule must precede MATCH");
        assert!(
            !single_out.contains("RULE-SET,ai-intl"),
            "builtin multi-sub rule-set should not leak into single-sub mode"
        );

        let cfg_path = tmp.join("single.yaml");
        fs::write(&cfg_path, &single_out).unwrap();
        let bin = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../src-tauri/binaries")
            .join(crate::mihomo::MihomoManager::target_sidecar_name());
        let check_single = Command::new(&bin)
            .args(["-t", "-d"])
            .arg(&tmp)
            .arg("-f")
            .arg(&cfg_path)
            .output()
            .expect("failed to execute mihomo -t");
        assert!(
            check_single.status.success(),
            "single-sub mihomo -t failed:\n{}",
            String::from_utf8_lossy(&check_single.stdout)
        );

        // 2. Multi-sub mode places regional hidden helper first in AI 服务 when US nodes exist
        //    AND merges subscription-level `hosts:` with `use-hosts: true` & `proxy-server-nameserver`.
        cfg.settings.use_client_rules = true;
        let multi_out = generate_mihomo_yaml(&cfg, &tmp).unwrap();
        assert!(multi_out.contains("AI 服务 · 自动优选"));
        assert!(multi_out.contains("daily-cloudcode-pa.sandbox.googleapis.com,AI 服务"));
        assert!(multi_out.contains("aiplatform.googleapis.com,AI 服务"));
        assert!(
            multi_out.contains("relay-alias.example.internal"),
            "Mode A must merge subscription hosts into root config"
        );
        assert!(multi_out.contains("use-hosts: true"));
        assert!(multi_out.contains("proxy-server-nameserver:"));

        // 3. When subscription has ONLY HK nodes (0 matching AI 服务 filter), helper must be skipped
        //    so AI 服务 never falls into COMPATIBLE (DIRECT).
        let hk_only_yaml = r#"proxies:
  - name: "HK-Only-01"
    type: ss
    server: 127.0.0.1
    port: 10001
    cipher: aes-128-gcm
    password: pass
"#;
        fs::write(&cached, hk_only_yaml).unwrap();
        let hk_multi_out = generate_mihomo_yaml(&cfg, &tmp).unwrap();
        assert!(
            !hk_multi_out.contains("AI 服务 · 自动优选"),
            "AI helper must be omitted when 0 nodes match filter"
        );
        // Restore mixed yaml for mihomo -t validation of multi_out
        fs::write(&cached, sub_yaml).unwrap();

        let multi_path = tmp.join("multi.yaml");
        fs::write(&multi_path, &multi_out).unwrap();
        let check_multi = Command::new(&bin)
            .args(["-t", "-d"])
            .arg(&tmp)
            .arg("-f")
            .arg(&multi_path)
            .output()
            .expect("failed to execute mihomo -t");
        let _ = fs::remove_dir_all(&tmp);
        assert!(
            check_multi.status.success(),
            "multi-sub mihomo -t failed:\n{}",
            String::from_utf8_lossy(&check_multi.stdout)
        );
    }
}
