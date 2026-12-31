use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Track {
    pub bvid: String,
    pub title: String,
    pub artist: String,
    pub duration: u32,
    #[serde(default)]
    pub cover: String,
}

impl Track {
    /// 格式化时长 `mm:ss`。
    pub fn duration_text(&self) -> String {
        format_duration(self.duration)
    }
}

pub fn format_duration(seconds: u32) -> String {
    format!("{:02}:{:02}", seconds / 60, seconds % 60)
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct SearchResult {
    pub items: Vec<Track>,
    pub total: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AudioStream {
    pub id: i64,
    pub bandwidth: u64,
    pub kbps: u32,
    #[serde(default)]
    pub codecs: String,
    #[serde(default)]
    pub mime_type: String,
    pub urls: Vec<String>,
}

impl AudioStream {
    pub fn primary_url(&self) -> Option<&str> {
        self.urls.first().map(String::as_str)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ResolvedTrack {
    pub bvid: String,
    pub cid: u64,
    pub duration: u32,
    pub streams: Vec<AudioStream>,
}

impl ResolvedTrack {
    /// 按目标音质选择最接近的流（沿用原系统 64 / 132 / 192 档位的近似选择）。
    pub fn best_stream(&self, target_kbps: u32) -> Option<&AudioStream> {
        if self.streams.is_empty() {
            return None;
        }
        self.streams
            .iter()
            .min_by_key(|s| {
                let kbps = if s.kbps == 0 { 64 } else { s.kbps };
                (kbps.abs_diff(target_kbps), kbps)
            })
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct SubtitleTrack {
    #[serde(default)]
    pub lan: String,
    #[serde(default)]
    pub lan_doc: String,
    #[serde(default)]
    pub subtitle_url: String,
    #[serde(default)]
    pub subtitle_url_v2: String,
    #[serde(default)]
    pub is_lock: bool,
}

impl SubtitleTrack {
    pub fn url(&self) -> &str {
        if !self.subtitle_url.is_empty() {
            &self.subtitle_url
        } else {
            &self.subtitle_url_v2
        }
    }

    pub fn has_url(&self) -> bool {
        !self.url().is_empty()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct LyricLine {
    pub t: u64,
    pub s: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum LyricSource {
    Bili,
    Qq,
    None,
}

impl LyricSource {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Bili => "bili",
            Self::Qq => "qq",
            Self::None => "none",
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct LyricMeta {
    pub bvid: String,
    pub cid: u64,
    pub lang: String,
    pub locked: bool,
    pub sub_count: usize,
    pub sub_last_ms: u64,
    pub reason: String,
}

impl LyricMeta {
    pub fn is_ai(&self) -> bool {
        lyrics_is_ai(&self.lang)
    }
}

fn lyrics_is_ai(lan: &str) -> bool {
    crate::lyrics::is_ai_subtitle(lan)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct LyricResult {
    pub lines: Option<Vec<LyricLine>>,
    pub source: LyricSource,
    pub reason: String,
    pub meta: LyricMeta,
}

impl Default for LyricResult {
    fn default() -> Self {
        Self {
            lines: None,
            source: LyricSource::None,
            reason: "none".into(),
            meta: LyricMeta::default(),
        }
    }
}

impl LyricResult {
    pub fn line_count(&self) -> usize {
        self.lines.as_ref().map_or(0, Vec::len)
    }

    /// 返回当前时间对应的歌词行下标；尚未到第一句时返回 `None`。
    pub fn current_index(&self, position_ms: u64) -> Option<usize> {
        let lines = self.lines.as_ref()?;
        let mut idx = None;
        for (i, line) in lines.iter().enumerate() {
            if line.t <= position_ms {
                idx = Some(i);
            } else {
                break;
            }
        }
        idx
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct Account {
    pub is_login: bool,
    pub mid: u64,
    pub uname: String,
    pub face: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct FavoriteFolder {
    pub id: u64,
    pub title: String,
    pub media_count: u32,
    pub attr: u32,
    pub private: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct FavPage {
    pub items: Vec<Track>,
    pub has_more: bool,
    pub total: u32,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct QrLogin {
    pub url: String,
    pub qrcode_key: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct QrPoll {
    pub status: i32,
    pub code: i32,
    pub message: String,
    pub url: String,
}
