//! 自动缓存磁盘存储：按最近使用时间淘汰，沿用原系统 300 MB / 1 GB / 2 GB 三档上限。

use std::collections::BTreeMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

pub const MB: u64 = 1024 * 1024;
pub const CACHE_LIMIT_CHOICES_MB: [u64; 3] = [300, 1024, 2048];

#[derive(Debug, Clone, Serialize, Deserialize)]
struct CacheEntry {
    file: String,
    size: u64,
    last_used_ms: u64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct CacheIndex {
    entries: BTreeMap<String, CacheEntry>,
}

#[derive(Debug, Clone)]
pub struct AutoCache {
    dir: PathBuf,
    limit_bytes: u64,
    index: CacheIndex,
}

impl AutoCache {
    pub fn open(dir: impl Into<PathBuf>, limit_mb: u64) -> io::Result<Self> {
        let dir = dir.into();
        fs::create_dir_all(&dir)?;
        let index_path = dir.join("index.json");
        let index = match fs::read_to_string(&index_path) {
            Ok(text) => serde_json::from_str::<CacheIndex>(&text).unwrap_or_default(),
            Err(err) if err.kind() == io::ErrorKind::NotFound => CacheIndex::default(),
            Err(err) => return Err(err),
        };
        let mut cache = Self {
            dir,
            limit_bytes: limit_mb.saturating_mul(MB),
            index,
        };
        cache.drop_missing_files();
        cache.prune();
        Ok(cache)
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    pub fn limit_bytes(&self) -> u64 {
        self.limit_bytes
    }

    pub fn set_limit_mb(&mut self, limit_mb: u64) {
        self.limit_bytes = limit_mb.saturating_mul(MB);
        self.prune();
    }

    pub fn total_bytes(&self) -> u64 {
        self.index.entries.values().map(|e| e.size).sum()
    }

    pub fn count(&self) -> usize {
        self.index.entries.len()
    }

    pub fn contains(&self, key: &str) -> bool {
        self.index.entries.contains_key(key)
    }

    /// 读取缓存并刷新 last_used；文件缺失时自动清理索引。
    pub fn get(&mut self, key: &str) -> io::Result<Option<Vec<u8>>> {
        let Some(entry) = self.index.entries.get(key).cloned() else {
            return Ok(None);
        };
        let path = self.dir.join(&entry.file);
        match fs::read(&path) {
            Ok(bytes) => {
                if let Some(entry) = self.index.entries.get_mut(key) {
                    entry.last_used_ms = now_ms();
                }
                let _ = self.save_index();
                Ok(Some(bytes))
            }
            Err(err) if err.kind() == io::ErrorKind::NotFound => {
                self.index.entries.remove(key);
                let _ = self.save_index();
                Ok(None)
            }
            Err(err) => Err(err),
        }
    }

    /// 写入缓存条目；新数据与旧条目同 key 时覆盖，并立即执行超限淘汰。
    pub fn put(&mut self, key: &str, bytes: &[u8]) -> io::Result<()> {
        fs::create_dir_all(&self.dir)?;
        let file = format!("{}.cache", sanitize_key(key));
        let path = self.dir.join(&file);
        let tmp = self.dir.join(format!("{file}.tmp"));
        fs::write(&tmp, bytes)?;
        fs::rename(&tmp, &path)?;
        self.index.entries.insert(
            key.to_string(),
            CacheEntry {
                file,
                size: bytes.len() as u64,
                last_used_ms: now_ms(),
            },
        );
        self.prune();
        self.save_index()
    }

    pub fn remove(&mut self, key: &str) {
        if let Some(entry) = self.index.entries.remove(key) {
            let _ = fs::remove_file(self.dir.join(entry.file));
            let _ = self.save_index();
        }
    }

    pub fn clear(&mut self) {
        let files: Vec<String> = self
            .index
            .entries
            .values()
            .map(|entry| entry.file.clone())
            .collect();
        self.index.entries.clear();
        for file in files {
            let _ = fs::remove_file(self.dir.join(file));
        }
        let _ = self.save_index();
    }

    /// 淘汰最久未使用的条目直到总大小不超过上限。
    pub fn prune(&mut self) {
        let mut total = self.total_bytes();
        if total <= self.limit_bytes {
            return;
        }
        let mut ordered: Vec<(String, u64)> = self
            .index
            .entries
            .iter()
            .map(|(k, v)| (k.clone(), v.last_used_ms))
            .collect();
        ordered.sort_by_key(|(_, at)| *at);
        for (key, _) in ordered {
            if total <= self.limit_bytes {
                break;
            }
            if let Some(entry) = self.index.entries.remove(&key) {
                total = total.saturating_sub(entry.size);
                let _ = fs::remove_file(self.dir.join(entry.file));
            }
        }
        let _ = self.save_index();
    }

    fn drop_missing_files(&mut self) {
        let dir = self.dir.clone();
        self.index
            .entries
            .retain(|_, entry| dir.join(&entry.file).exists());
    }

    fn save_index(&self) -> io::Result<()> {
        if !self.dir.exists() {
            return Ok(());
        }
        let path = self.dir.join("index.json");
        let tmp = self.dir.join("index.json.tmp");
        let text = serde_json::to_string_pretty(&self.index)
            .map_err(|err| io::Error::new(io::ErrorKind::InvalidData, err))?;
        fs::write(&tmp, text)?;
        fs::rename(&tmp, &path)?;
        Ok(())
    }
}

fn sanitize_key(key: &str) -> String {
    let cleaned: String = key
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .take(96)
        .collect();
    if cleaned.is_empty() {
        "item".to_string()
    } else {
        cleaned
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!(
            "bilimusic-core-{}-{}-{}",
            name,
            std::process::id(),
            stamp
        ))
    }

    #[test]
    fn put_get_and_clear_roundtrip() {
        let dir = temp_dir("roundtrip");
        let mut cache = AutoCache::open(&dir, 300).unwrap();
        assert_eq!(cache.count(), 0);
        cache.put("BV1", b"audio-bytes").unwrap();
        assert!(cache.contains("BV1"));
        assert_eq!(cache.get("BV1").unwrap().unwrap(), b"audio-bytes");
        assert_eq!(cache.count(), 1);
        cache.clear();
        assert_eq!(cache.count(), 0);
        assert!(!cache.contains("BV1"));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn evicts_least_recently_used_over_limit() {
        let dir = temp_dir("lru");
        // 上限设为 2 MB，写入两条 0.75 MB 后访问 old 刷新其 last_used，
        // 再写入第三条：应淘汰更久未用的 mid，而不是 old。
        let mut cache = AutoCache::open(&dir, 2).unwrap();
        let chunk = vec![1u8; 768 * 1024];
        cache.put("old", &chunk).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(5));
        cache.put("mid", &chunk).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(5));
        assert!(cache.get("old").unwrap().is_some());
        std::thread::sleep(std::time::Duration::from_millis(5));
        cache.put("new", &chunk).unwrap();
        assert!(cache.contains("old"));
        assert!(cache.contains("new"));
        assert!(!cache.contains("mid"));
        assert!(cache.total_bytes() <= 2 * MB);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn rejects_traversal_like_keys_with_safe_filenames() {
        let dir = temp_dir("keys");
        let mut cache = AutoCache::open(&dir, 300).unwrap();
        cache.put("../../evil", b"x").unwrap();
        assert!(cache.contains("../../evil"));
        assert!(dir.join("______evil.cache").exists());
        assert_eq!(cache.get("../../evil").unwrap().unwrap(), b"x");
        let _ = fs::remove_dir_all(dir);
    }
}
