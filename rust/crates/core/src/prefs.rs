//! 本地偏好持久化（原 `bilimusic.prefs.v2` 的 Rust 对应物）。

use std::collections::BTreeSet;
use std::fs;
use std::io;
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::audio_fx::{
    flat_gains, normalize_boost_db, normalize_eq_bands, normalize_eq_preset, preset_gain_list,
};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub struct FxPrefs {
    pub fx_enabled: bool,
    pub loudness_leveling: bool,
    pub eq_preset: String,
    pub eq_bands: [i32; 10],
    pub boost_db: i32,
}

impl Default for FxPrefs {
    fn default() -> Self {
        Self {
            fx_enabled: false,
            loudness_leveling: true,
            eq_preset: "flat".to_string(),
            eq_bands: flat_gains(),
            boost_db: 0,
        }
    }
}

impl FxPrefs {
    pub fn sanitize(&mut self) {
        self.eq_preset = normalize_eq_preset(&self.eq_preset).to_string();
        self.eq_bands = normalize_eq_bands(&self.eq_bands);
        self.boost_db = normalize_boost_db(self.boost_db);
    }

    pub fn apply_preset(&mut self, key: &str) {
        self.eq_preset = normalize_eq_preset(key).to_string();
        self.eq_bands = preset_gain_list(&self.eq_preset);
    }

    pub fn reset_all(&mut self) {
        *self = Self::default();
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub struct AppPrefs {
    pub playback_mode: String,
    pub quality_kbps: u32,
    pub auto_cache: bool,
    pub cache_limit_mb: u64,
    pub liked: BTreeSet<String>,
    pub fx: FxPrefs,
}

impl Default for AppPrefs {
    fn default() -> Self {
        Self {
            playback_mode: "order".to_string(),
            quality_kbps: 192,
            auto_cache: false,
            cache_limit_mb: 300,
            liked: BTreeSet::new(),
            fx: FxPrefs::default(),
        }
    }
}

impl AppPrefs {
    pub fn sanitize(&mut self) {
        if !matches!(self.playback_mode.as_str(), "order" | "repeat" | "shuffle" | "single") {
            self.playback_mode = "order".to_string();
        }
        if !matches!(self.quality_kbps, 64 | 132 | 192) {
            self.quality_kbps = 192;
        }
        if !matches!(self.cache_limit_mb, 300 | 1024 | 2048) {
            self.cache_limit_mb = 300;
        }
        self.fx.sanitize();
    }

    pub fn load(path: &Path) -> Self {
        let mut prefs = fs::read_to_string(path)
            .ok()
            .and_then(|text| serde_json::from_str::<AppPrefs>(&text).ok())
            .unwrap_or_default();
        prefs.sanitize();
        prefs
    }

    pub fn save(&self, path: &Path) -> io::Result<()> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let text = serde_json::to_string_pretty(self)
            .map_err(|err| io::Error::new(io::ErrorKind::InvalidData, err))?;
        let tmp = path.with_extension("json.tmp");
        fs::write(&tmp, text)?;
        fs::rename(&tmp, path)?;
        Ok(())
    }

    pub fn toggle_like(&mut self, bvid: &str) -> bool {
        if self.liked.contains(bvid) {
            self.liked.remove(bvid);
            false
        } else {
            self.liked.insert(bvid.to_string());
            true
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn defaults_match_legacy_behavior() {
        let prefs = AppPrefs::default();
        assert!(!prefs.auto_cache);
        assert_eq!(prefs.cache_limit_mb, 300);
        assert_eq!(prefs.quality_kbps, 192);
        assert!(!prefs.fx.fx_enabled);
        assert!(prefs.fx.loudness_leveling);
        assert_eq!(prefs.fx.eq_preset, "flat");
        assert!(prefs.liked.is_empty());
    }

    #[test]
    fn sanitize_fixes_invalid_choices() {
        let mut prefs = AppPrefs::default();
        prefs.playback_mode = "weird".into();
        prefs.quality_kbps = 999;
        prefs.cache_limit_mb = 42;
        prefs.fx.eq_preset = "nope".into();
        prefs.fx.eq_bands = [99; 10];
        prefs.fx.boost_db = -5;
        prefs.sanitize();
        assert_eq!(prefs.playback_mode, "order");
        assert_eq!(prefs.quality_kbps, 192);
        assert_eq!(prefs.cache_limit_mb, 300);
        assert_eq!(prefs.fx.eq_preset, "flat");
        assert_eq!(prefs.fx.eq_bands, [12; 10]);
        assert_eq!(prefs.fx.boost_db, 0);
    }

    #[test]
    fn save_and_load_roundtrip_with_likes() {
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("bilimusic-prefs-{}-{}", std::process::id(), stamp));
        let path = dir.join("prefs.json");
        let mut prefs = AppPrefs::default();
        assert!(prefs.toggle_like("BV1"));
        prefs.auto_cache = true;
        prefs.cache_limit_mb = 2048;
        prefs.fx.apply_preset("pop");
        prefs.fx.fx_enabled = true;
        prefs.save(&path).unwrap();

        let loaded = AppPrefs::load(&path);
        assert_eq!(loaded, prefs);
        let _ = fs::remove_dir_all(dir);
    }
}
