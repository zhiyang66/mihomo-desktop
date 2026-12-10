use crate::models::{default_proxy_groups, default_rules, is_builtin_group_id, AppConfig};
use anyhow::{anyhow, Context, Result};
use std::fs;
use std::path::{Path, PathBuf};

pub fn app_data_dir() -> PathBuf {
    let base = dirs::config_dir().unwrap_or_else(|| PathBuf::from("."));
    base.join("kaze")
}

pub fn config_json_path() -> PathBuf {
    app_data_dir().join("config.json")
}

pub fn runtime_dir() -> PathBuf {
    app_data_dir().join("runtime")
}

pub fn providers_dir() -> PathBuf {
    runtime_dir().join("providers")
}

pub fn validate_sub_id(sub_id: &str) -> Result<()> {
    let trimmed = sub_id.trim();
    if trimmed.is_empty()
        || trimmed.len() > 64
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
    {
        return Err(anyhow!("无效的订阅标识: {}", sub_id));
    }
    Ok(())
}

pub fn provider_file_path(sub_id: &str) -> PathBuf {
    providers_dir().join(format!("{}.yaml", sub_id))
}

pub fn mihomo_config_path() -> PathBuf {
    runtime_dir().join("config.yaml")
}

pub fn ensure_dirs() -> Result<()> {
    fs::create_dir_all(app_data_dir()).context("failed to create app data dir")?;
    fs::create_dir_all(runtime_dir()).context("failed to create runtime dir")?;
    fs::create_dir_all(providers_dir()).context("failed to create providers dir")?;
    Ok(())
}

pub fn load_config() -> Result<AppConfig> {
    ensure_dirs()?;
    let path = config_json_path();
    if !path.exists() {
        let cfg = AppConfig::default();
        save_config(&cfg)?;
        return Ok(cfg);
    }
    let raw = fs::read_to_string(&path).context("failed to read config.json")?;
    let mut cfg: AppConfig = serde_json::from_str(&raw).unwrap_or_else(|_| AppConfig::default());
    let mut migrated = false;

    if cfg.subscriptions.is_empty()
        && cfg.proxy_groups.iter().all(|g| is_builtin_group_id(&g.id))
    {
        if !cfg.proxy_groups.is_empty() {
            cfg.proxy_groups.clear();
            migrated = true;
        }
    } else if !cfg.subscriptions.is_empty()
        && !cfg.rules.iter().any(|r| r.id.starts_with("builtin-"))
    {
        // One-time upgrade for legacy config.json created before the curated built-in ruleset existed:
        // preserve user's existing group order and custom rules while appending curated builtin groups & rules.
        let existing_ids: std::collections::HashSet<String> =
            cfg.proxy_groups.iter().map(|g| g.id.clone()).collect();
        for dg in default_proxy_groups() {
            if !existing_ids.contains(&dg.id) {
                cfg.proxy_groups.push(dg);
            }
        }
        let custom_rules: Vec<_> = cfg
            .rules
            .iter()
            .filter(|r| !r.id.starts_with("builtin-") && r.id != "default-cloudonward")
            .cloned()
            .collect();
        let mut next_rules = default_rules();
        for (i, cr) in custom_rules.into_iter().enumerate() {
            next_rules.insert(1 + i, cr);
        }
        cfg.rules = next_rules;
        migrated = true;
    }

    if migrated {
        let _ = save_config(&cfg);
    }
    Ok(cfg)
}

pub fn save_config(cfg: &AppConfig) -> Result<()> {
    ensure_dirs()?;
    let path = config_json_path();
    let tmp = path.with_extension("json.tmp");
    let data = serde_json::to_string_pretty(cfg).context("failed to serialize config")?;
    fs::write(&tmp, data).context("failed to write temp config")?;
    fs::rename(&tmp, &path).context("failed to replace config.json")?;
    Ok(())
}

pub fn copy_local_provider_file(source: &Path, sub_id: &str) -> Result<PathBuf> {
    validate_sub_id(sub_id)?;
    ensure_dirs()?;
    let dest = provider_file_path(sub_id);
    let same_file = dest.exists() && fs::canonicalize(source).ok() == fs::canonicalize(&dest).ok();
    if !same_file {
        fs::copy(source, &dest)
            .with_context(|| format!("failed to copy local yaml from {}", source.display()))?;
    }
    Ok(dest)
}

pub fn write_uploaded_provider_content(sub_id: &str, content: &str) -> Result<PathBuf> {
    validate_sub_id(sub_id)?;
    ensure_dirs()?;
    let dest = provider_file_path(sub_id);
    fs::write(&dest, content)
        .with_context(|| format!("failed to save uploaded yaml to {}", dest.display()))?;
    Ok(dest)
}

pub fn read_provider_content(sub_id: &str) -> String {
    if validate_sub_id(sub_id).is_err() {
        return String::new();
    }
    let path = provider_file_path(sub_id);
    fs::read_to_string(path).unwrap_or_default()
}

pub fn clear_runtime_cache() -> Result<()> {
    let rdir = runtime_dir();
    for name in ["cache.db", "cache.db-shm", "cache.db-wal"] {
        let p = rdir.join(name);
        if p.exists() {
            let _ = fs::remove_file(p);
        }
    }
    Ok(())
}
