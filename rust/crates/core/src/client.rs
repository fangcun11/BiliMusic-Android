//! B 站接口客户端（纯 Rust + reqwest 阻塞模式）。
//!
//! 只迁移原系统已有接口，不额外扩展玩法。当前第一版覆盖：
//! 搜索、音乐区榜单、视频分 P / playurl 音频流、同视频 B 站字幕歌词、
//! 扫码登录、账号信息与收藏夹。歌词库兜底、头像和 Android 媒体桥后续接入。

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use reqwest::blocking::{Client, Response};
use reqwest::header::{ACCEPT, COOKIE, ORIGIN as H_ORIGIN, REFERER as H_REFERER, SET_COOKIE};
use serde_json::Value;
use thiserror::Error;

use crate::lyrics::{
    choose_lyric_result, pick_chinese_subtitle, player_payload_matches, subtitle_to_lines,
};
use crate::model::{
    Account, AudioStream, FavPage, FavoriteFolder, LyricMeta, LyricResult, LyricSource, QrLogin,
    QrPoll, ResolvedTrack, SearchResult, SubtitleTrack, Track,
};
use crate::text::{absolute_url, clean_text, parse_duration_value};
use crate::wbi::{encode_component, mixin_key, signed_query};

const BILI_API: &str = "https://api.bilibili.com";
const PASSPORT_API: &str = "https://passport.bilibili.com";
const REFERER_URL: &str = "https://www.bilibili.com/";
const ORIGIN_URL: &str = "https://www.bilibili.com";
const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const WBI_TTL: Duration = Duration::from_secs(6 * 3600);
const RESOLVE_TTL: Duration = Duration::from_secs(5 * 60);
const RETRY_DELAY: Duration = Duration::from_millis(600);

#[derive(Debug, Error)]
pub enum BiliError {
    #[error("网络连接失败，请检查网络后重试")]
    Network(String),
    #[error("B 站暂时拒绝了请求（HTTP {0}），请稍后重试")]
    HttpStatus(u16),
    #[error("B 站返回了非预期内容，请稍后重试")]
    BadResponse,
    #[error("B 站暂时拒绝了请求，请稍后重试")]
    RateLimited,
    #[error("{message}")]
    Api { code: i64, message: String },
    #[error("无效的 BV 号")]
    InvalidBvid,
    #[error("{0}")]
    InvalidInput(String),
    #[error("该视频没有可用的音频流")]
    NoAudioStream,
    #[error("无法获取 B 站搜索签名，请稍后重试")]
    WbiUnavailable,
    #[error("IO 错误：{0}")]
    Io(#[from] std::io::Error),
}

impl BiliError {
    pub fn code(&self) -> Option<i64> {
        match self {
            Self::Api { code, .. } => Some(*code),
            _ => None,
        }
    }
}

type Result<T> = std::result::Result<T, BiliError>;

pub struct BiliClient {
    http: Client,
    cookies: Mutex<BTreeMap<String, String>>,
    cookie_path: Option<PathBuf>,
    wbi_cache: Mutex<Option<(String, String, Instant)>>,
    resolve_cache: Mutex<HashMap<String, (ResolvedTrack, Instant)>>,
}

impl BiliClient {
    pub fn new() -> Result<Self> {
        let http = Client::builder()
            .timeout(Duration::from_secs(25))
            .connect_timeout(Duration::from_secs(15))
            .user_agent(USER_AGENT)
            .build()
            .map_err(|e| BiliError::Network(format!("{e:?}")))?;
        Ok(Self {
            http,
            cookies: Mutex::new(BTreeMap::new()),
            cookie_path: None,
            wbi_cache: Mutex::new(None),
            resolve_cache: Mutex::new(HashMap::new()),
        })
    }

    /// 创建并从数据目录加载持久化 Cookie。
    pub fn with_data_dir(dir: impl AsRef<Path>) -> Result<Self> {
        let mut client = Self::new()?;
        let dir = dir.as_ref().to_path_buf();
        let _ = fs::create_dir_all(&dir);
        client.cookie_path = Some(dir.join("cookies.json"));
        client.load_cookies();
        Ok(client)
    }

    fn load_cookies(&self) {
        let Some(path) = &self.cookie_path else {
            return;
        };
        let Ok(text) = fs::read_to_string(path) else {
            return;
        };
        let Ok(map) = serde_json::from_str::<BTreeMap<String, String>>(&text) else {
            return;
        };
        if let Ok(mut guard) = self.cookies.lock() {
            *guard = map;
        }
    }

    fn save_cookies(&self) {
        let Some(path) = &self.cookie_path else {
            return;
        };
        let Ok(guard) = self.cookies.lock() else {
            return;
        };
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Ok(text) = serde_json::to_string_pretty(&*guard) {
            let tmp = path.with_extension("json.tmp");
            if fs::write(&tmp, text).is_ok() {
                let _ = fs::rename(&tmp, path);
            }
        }
    }

    /// 当前登录态 Cookie 组成的请求头值（给 Android 媒体桥直接发 CDN 请求时复用）。
    pub fn cookie_header_value(&self) -> String {
        self.cookie_header()
    }

    fn cookie_header(&self) -> String {
        let Ok(guard) = self.cookies.lock() else {
            return String::new();
        };
        guard
            .iter()
            .map(|(k, v)| format!("{k}={v}"))
            .collect::<Vec<_>>()
            .join("; ")
    }

    fn capture_cookies(&self, response: &Response) {
        let mut changed = false;
        {
            let Ok(mut guard) = self.cookies.lock() else {
                return;
            };
            for value in response.headers().get_all(SET_COOKIE).iter() {
                let Ok(raw) = value.to_str() else {
                    continue;
                };
                let first = raw.split(';').next().unwrap_or("").trim();
                let Some((name, val)) = first.split_once('=') else {
                    continue;
                };
                let name = name.trim();
                if name.is_empty() {
                    continue;
                }
                guard.insert(name.to_string(), val.trim().to_string());
                changed = true;
            }
        }
        if changed {
            self.save_cookies();
        }
    }

    fn send_get(&self, url: &str, referer: &str) -> Result<Response> {
        let mut req = self
            .http
            .get(url)
            .header(H_REFERER, referer)
            .header(H_ORIGIN, ORIGIN_URL)
            .header(ACCEPT, "application/json, text/plain, */*");
        let cookie = self.cookie_header();
        if !cookie.is_empty() {
            req = req.header(COOKIE, cookie);
        }
        req.send().map_err(|e| BiliError::Network(format!("{e:?}")))
    }

    fn request_text(&self, url: &str, referer: &str) -> Result<String> {
        let response = self.send_get(url, referer)?;
        self.capture_cookies(&response);
        let status = response.status().as_u16();
        if !(200..300).contains(&status) {
            return Err(BiliError::HttpStatus(status));
        }
        response.text().map_err(|_| BiliError::BadResponse)
    }

    fn request_json(&self, url: &str, referer: &str, allow_codes: &[i64]) -> Result<Value> {
        let mut last_err: Option<BiliError> = None;
        for attempt in 0..2 {
            let response = match self.send_get(url, referer) {
                Ok(resp) => resp,
                Err(err) => {
                    last_err = Some(err);
                    if attempt == 0 {
                        thread::sleep(RETRY_DELAY);
                        continue;
                    }
                    break;
                }
            };
            self.capture_cookies(&response);
            let status = response.status().as_u16();
            if !(200..300).contains(&status) {
                last_err = Some(BiliError::HttpStatus(status));
                if attempt == 0 && matches!(status, 408 | 412 | 429 | 500 | 502 | 503 | 504) {
                    thread::sleep(RETRY_DELAY);
                    continue;
                }
                return Err(last_err.unwrap());
            }
            let text = match response.text() {
                Ok(text) => text,
                Err(_) => {
                    last_err = Some(BiliError::BadResponse);
                    if attempt == 0 {
                        thread::sleep(RETRY_DELAY);
                        continue;
                    }
                    break;
                }
            };
            let json: Value = match serde_json::from_str::<Value>(&text) {
                Ok(v) if v.is_object() && v.get("code").map(Value::is_number).unwrap_or(false) => v,
                _ => {
                    last_err = Some(BiliError::BadResponse);
                    if attempt == 0 {
                        thread::sleep(RETRY_DELAY);
                        continue;
                    }
                    break;
                }
            };
            let code = json.get("code").and_then(Value::as_i64).unwrap_or(-1);
            if code != 0 && !allow_codes.contains(&code) {
                let message = json
                    .get("message")
                    .and_then(Value::as_str)
                    .filter(|m| !m.is_empty())
                    .map(str::to_owned)
                    .unwrap_or_else(|| format!("B 站接口错误（{code}）"));
                let err = if matches!(code, -412 | -352) {
                    BiliError::RateLimited
                } else {
                    BiliError::Api { code, message }
                };
                last_err = Some(err);
                if attempt == 0 && matches!(code, -352 | -412 | -509) {
                    thread::sleep(RETRY_DELAY);
                    continue;
                }
                return Err(last_err.unwrap());
            }
            return Ok(json);
        }
        Err(last_err.unwrap_or(BiliError::BadResponse))
    }

    fn get_page_list(&self, bvid: &str) -> Result<Vec<Value>> {
        let url = format!("{BILI_API}/x/player/pagelist?bvid={}", encode_component(bvid));
        let json = self.request_json(&url, REFERER_URL, &[])?;
        Ok(json
            .get("data")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default())
    }

    pub fn get_wbi_keys(&self) -> Result<(String, String)> {
        if let Ok(guard) = self.wbi_cache.lock() {
            if let Some((img, sub, at)) = guard.as_ref() {
                if at.elapsed() < WBI_TTL {
                    return Ok((img.clone(), sub.clone()));
                }
            }
        }
        let json = self.request_json(&format!("{BILI_API}/x/web-interface/nav"), REFERER_URL, &[-101])?;
        let img_url = json
            .pointer("/data/wbi_img/img_url")
            .and_then(Value::as_str)
            .unwrap_or("");
        let sub_url = json
            .pointer("/data/wbi_img/sub_url")
            .and_then(Value::as_str)
            .unwrap_or("");
        let img = url_basename(img_url);
        let sub = url_basename(sub_url);
        let valid = |s: &str| s.len() == 32 && s.chars().all(|c| c.is_ascii_hexdigit());
        if !valid(&img) || !valid(&sub) {
            return Err(BiliError::WbiUnavailable);
        }
        if let Ok(mut guard) = self.wbi_cache.lock() {
            *guard = Some((img.clone(), sub.clone(), Instant::now()));
        }
        Ok((img, sub))
    }

    fn signed_with_wbi(&self, params: &BTreeMap<String, String>) -> Result<String> {
        let (img, sub) = self.get_wbi_keys()?;
        let mixin = mixin_key(&img, &sub);
        let mut all = params.clone();
        let wts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        all.insert("wts".to_string(), wts.to_string());
        Ok(signed_query(&all, &mixin))
    }

    /// 音乐区榜单（rid=3）。
    pub fn get_ranking(&self, limit: usize) -> Result<SearchResult> {
        let size = limit.clamp(1, 100);
        let json = match self.request_json(
            &format!("{BILI_API}/x/web-interface/ranking/v2?rid=3&type=all"),
            REFERER_URL,
            &[],
        ) {
            Ok(json) => json,
            Err(first_err) => {
                let fallback = self.request_json(
                    &format!("{BILI_API}/x/web-interface/ranking/region?rid=3&day=3"),
                    REFERER_URL,
                    &[],
                )?;
                let rows: Vec<&Value> = fallback
                    .pointer("/data")
                    .and_then(|d| d.as_array().or_else(|| d.get("list").and_then(Value::as_array)))
                    .map(|arr| arr.iter().collect())
                    .unwrap_or_default();
                if rows.is_empty() {
                    return Err(first_err);
                }
                let items: Vec<Track> = rows
                    .into_iter()
                    .filter_map(map_ranking_item)
                    .take(size)
                    .collect();
                if items.is_empty() {
                    return Err(BiliError::InvalidInput("音乐区榜单为空".into()));
                }
                return Ok(SearchResult {
                    total: items.len(),
                    items,
                });
            }
        };
        let rows = json
            .pointer("/data/list")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let items: Vec<Track> = rows
            .iter()
            .filter_map(map_ranking_item)
            .take(size)
            .collect();
        if items.is_empty() {
            return Err(BiliError::InvalidInput("音乐区榜单为空".into()));
        }
        Ok(SearchResult {
            total: items.len(),
            items,
        })
    }

    /// WBI 视频搜索，默认与旧版一致最多 20 条。
    pub fn search_tracks(&self, query: &str, limit: usize) -> Result<SearchResult> {
        let q = query.trim();
        if q.is_empty() {
            return Ok(SearchResult::default());
        }
        let size = limit.clamp(1, 30);
        let mut params = BTreeMap::new();
        params.insert("search_type".into(), "video".into());
        params.insert("keyword".into(), q.into());
        params.insert("page".into(), "1".into());
        params.insert("page_size".into(), size.to_string());
        let query = self.signed_with_wbi(&params)?;
        let json = self.request_json(
            &format!("{BILI_API}/x/web-interface/wbi/search/type?{query}"),
            REFERER_URL,
            &[],
        )?;
        let rows = json
            .pointer("/data/result")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let items: Vec<Track> = rows
            .iter()
            .filter_map(map_search_item)
            .take(size)
            .collect();
        let total = json
            .pointer("/data/numResults")
            .and_then(Value::as_u64)
            .map(|n| n as usize)
            .unwrap_or(items.len());
        Ok(SearchResult { items, total })
    }

    /// 解析 BV 号对应音频流；未提供 cid 时取分 P 列表对应页。
    pub fn resolve_track(&self, bvid: &str, cid: Option<u64>, page: u32) -> Result<ResolvedTrack> {
        let safe_bvid = bvid.trim();
        if !is_valid_bvid(safe_bvid) {
            return Err(BiliError::InvalidBvid);
        }
        let mut use_cid = cid.unwrap_or(0);
        let mut duration = 0u32;
        if use_cid == 0 {
            let pages = self.get_page_list(safe_bvid)?;
            if pages.is_empty() {
                return Err(BiliError::InvalidInput("视频没有可播放分 P".into()));
            }
            let idx = (page.max(1) as usize - 1).min(pages.len() - 1);
            let page_obj = &pages[idx];
            use_cid = page_obj.get("cid").map(value_u64).unwrap_or(0);
            duration = page_obj.get("duration").map(value_u32).unwrap_or(0);
            if use_cid == 0 {
                return Err(BiliError::InvalidInput("视频没有可播放分 P".into()));
            }
        }
        let cache_key = format!("{safe_bvid}:{use_cid}");
        if let Ok(guard) = self.resolve_cache.lock() {
            if let Some((resolved, at)) = guard.get(&cache_key) {
                if at.elapsed() < RESOLVE_TTL {
                    return Ok(resolved.clone());
                }
            }
        }

        let play_url = |fnval: u32, qn: u32| {
            format!(
                "{BILI_API}/x/player/playurl?bvid={}&cid={use_cid}&fnver=0&fnval={fnval}&qn={qn}&fourk=1",
                encode_component(safe_bvid)
            )
        };

        // 先 4048/80，失败或无 dash 时降级 16/80，再尝试 1/16。
        let mut data = match self.request_json(&play_url(4048, 80), REFERER_URL, &[]) {
            Ok(json) => json.get("data").cloned().unwrap_or(Value::Null),
            Err(_) => Value::Null,
        };
        if data.get("dash").map_or(true, Value::is_null) {
            match self.request_json(&play_url(16, 80), REFERER_URL, &[]) {
                Ok(json) => data = json.get("data").cloned().unwrap_or(Value::Null),
                Err(err) => {
                    if data.is_null() {
                        return Err(err);
                    }
                }
            }
        }
        let mut streams = extract_audio_streams(&data);
        if streams.is_empty() {
            if let Ok(json) = self.request_json(&play_url(1, 16), REFERER_URL, &[]) {
                let mp4 = json.get("data").cloned().unwrap_or(Value::Null);
                streams = extract_audio_streams(&mp4);
            }
        }
        if streams.is_empty() {
            return Err(BiliError::NoAudioStream);
        }
        let result = ResolvedTrack {
            bvid: safe_bvid.to_string(),
            cid: use_cid,
            duration,
            streams,
        };
        if let Ok(mut guard) = self.resolve_cache.lock() {
            guard.insert(cache_key, (result.clone(), Instant::now()));
        }
        Ok(result)
    }

    fn fetch_subtitles(&self, bvid: &str, cid: u64) -> Vec<SubtitleTrack> {
        let mut subtitles = Vec::new();
        let url = format!(
            "{BILI_API}/x/player/v2?bvid={}&cid={cid}",
            encode_component(bvid)
        );
        if let Ok(json) = self.request_json(&url, REFERER_URL, &[]) {
            if player_payload_matches(&json, bvid, cid) {
                subtitles = parse_subtitle_tracks(&json);
            }
        }
        if pick_chinese_subtitle(&subtitles).is_none() {
            let mut params = BTreeMap::new();
            params.insert("bvid".into(), bvid.to_string());
            params.insert("cid".into(), cid.to_string());
            if let Ok(query) = self.signed_with_wbi(&params) {
                let url = format!("{BILI_API}/x/player/wbi/v2?{query}");
                if let Ok(json) = self.request_json(&url, REFERER_URL, &[]) {
                    if player_payload_matches(&json, bvid, cid) {
                        let wbi_tracks = parse_subtitle_tracks(&json);
                        if !wbi_tracks.is_empty() {
                            subtitles = wbi_tracks;
                        }
                    }
                }
            }
        }
        subtitles
    }

    /// 获取同视频 B 站字幕歌词（平台 AI 中文字幕优先，`is_lock` 不作为不可用过滤）。
    ///
    /// 第一版暂未迁移 OIAPI QQ 歌词库兜底，后续按原顺序补上；绝不做内容不匹配回退。
    pub fn get_lyrics(
        &self,
        bvid: &str,
        cid: Option<u64>,
        _track: Option<&Track>,
    ) -> Result<LyricResult> {
        let safe_bvid = bvid.trim();
        if safe_bvid.is_empty() {
            return Ok(LyricResult::default());
        }
        let mut use_cid = cid.unwrap_or(0);
        if use_cid == 0 {
            if let Ok(pages) = self.get_page_list(safe_bvid) {
                if let Some(first) = pages.first() {
                    use_cid = first.get("cid").map(value_u64).unwrap_or(0);
                }
            }
        }
        if use_cid == 0 {
            let meta = LyricMeta {
                bvid: safe_bvid.to_string(),
                reason: "no_cid".into(),
                ..Default::default()
            };
            return Ok(LyricResult {
                lines: None,
                source: LyricSource::None,
                reason: "no_cid".into(),
                meta,
            });
        }

        let subtitles = self.fetch_subtitles(safe_bvid, use_cid);
        let chosen = pick_chinese_subtitle(&subtitles);
        let mut subtitle_lines = Vec::new();
        if let Some(track) = &chosen {
            let sub_url = absolute_url(track.url());
            if !sub_url.is_empty() {
                let referer = format!("https://www.bilibili.com/video/{safe_bvid}");
                if let Ok(text) = self.request_text(&sub_url, &referer) {
                    if let Ok(json) = serde_json::from_str::<Value>(&text) {
                        subtitle_lines = subtitle_to_lines(&json);
                    }
                }
            }
        }
        let sub_count = subtitle_lines.len();
        let sub_last_ms = subtitle_lines.iter().map(|line| line.t).max().unwrap_or(0);
        let (lines, source, reason) = choose_lyric_result(subtitle_lines, None);
        let meta = LyricMeta {
            bvid: safe_bvid.to_string(),
            cid: use_cid,
            lang: chosen.as_ref().map(|t| t.lan.clone()).unwrap_or_default(),
            locked: chosen.as_ref().map(|t| t.is_lock).unwrap_or(false),
            sub_count,
            sub_last_ms,
            reason: reason.clone(),
        };
        Ok(LyricResult {
            lines,
            source,
            reason,
            meta,
        })
    }

    /* ================= 账号 / 扫码登录 / 收藏夹 ================= */

    pub fn get_nav_info(&self) -> Result<Account> {
        let json = self.request_json(&format!("{BILI_API}/x/web-interface/nav"), REFERER_URL, &[-101])?;
        let code = json.get("code").and_then(Value::as_i64).unwrap_or(-1);
        let data = json.get("data").cloned().unwrap_or(Value::Null);
        let is_login = code == 0 && data.get("isLogin").and_then(Value::as_bool).unwrap_or(false);
        if !is_login {
            return Ok(Account::default());
        }
        Ok(Account {
            is_login: true,
            mid: data.get("mid").map(value_u64).unwrap_or(0),
            uname: clean_text(data.get("uname").and_then(Value::as_str).unwrap_or("")),
            face: absolute_url(data.get("face").and_then(Value::as_str).unwrap_or("")),
        })
    }

    pub fn generate_qr_code(&self) -> Result<QrLogin> {
        let json = self.request_json(
            &format!("{PASSPORT_API}/x/passport-login/web/qrcode/generate"),
            "https://passport.bilibili.com/login",
            &[],
        )?;
        let data = json.get("data").cloned().unwrap_or(Value::Null);
        let url = data.get("url").and_then(Value::as_str).unwrap_or("").to_string();
        let key = data
            .get("qrcode_key")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        if url.is_empty() || key.is_empty() {
            let message = json
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("生成登录二维码失败");
            return Err(BiliError::InvalidInput(message.to_string()));
        }
        Ok(QrLogin {
            url,
            qrcode_key: key,
        })
    }

    pub fn poll_qr_code(&self, qrcode_key: &str) -> Result<QrPoll> {
        let url = format!(
            "{PASSPORT_API}/x/passport-login/web/qrcode/poll?qrcode_key={}",
            encode_component(qrcode_key)
        );
        let json = self.request_json(&url, "https://passport.bilibili.com/login", &[])?;
        let data = json.get("data").cloned().unwrap_or(Value::Null);
        let status = data
            .get("code")
            .and_then(Value::as_i64)
            .or_else(|| json.get("code").and_then(Value::as_i64))
            .unwrap_or(0) as i32;
        let message = data
            .get("message")
            .and_then(Value::as_str)
            .or_else(|| json.get("message").and_then(Value::as_str))
            .unwrap_or("")
            .to_string();
        let url = data.get("url").and_then(Value::as_str).unwrap_or("").to_string();
        if status == 0 {
            if let Ok(mut guard) = self.wbi_cache.lock() {
                *guard = None;
            }
            if let Ok(mut guard) = self.resolve_cache.lock() {
                guard.clear();
            }
            self.save_cookies();
        }
        Ok(QrPoll {
            status,
            code: status,
            message,
            url,
        })
    }

    pub fn logout(&self) -> Result<()> {
        if let Ok(mut guard) = self.cookies.lock() {
            guard.clear();
        }
        if let Some(path) = &self.cookie_path {
            match fs::remove_file(path) {
                Ok(()) => {}
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
                Err(err) => return Err(err.into()),
            }
        }
        if let Ok(mut guard) = self.wbi_cache.lock() {
            *guard = None;
        }
        if let Ok(mut guard) = self.resolve_cache.lock() {
            guard.clear();
        }
        Ok(())
    }

    pub fn get_favorite_folders(&self, mid: u64) -> Result<Vec<FavoriteFolder>> {
        if mid == 0 {
            return Err(BiliError::InvalidInput("缺少账号 mid".into()));
        }
        let json = self.request_json(
            &format!("{BILI_API}/x/v3/fav/folder/created/list-all?up_mid={mid}"),
            REFERER_URL,
            &[],
        )?;
        Ok(json
            .pointer("/data/list")
            .and_then(Value::as_array)
            .map(|list| list.iter().filter_map(map_folder).collect())
            .unwrap_or_default())
    }

    pub fn get_fav_videos(&self, media_id: u64, pn: u32, ps: u32) -> Result<FavPage> {
        if media_id == 0 {
            return Err(BiliError::InvalidInput("缺少收藏夹 id".into()));
        }
        let page = pn.max(1);
        let size = ps.clamp(1, 50);
        let json = self.request_json(
            &format!(
                "{BILI_API}/x/v3/fav/resource/list?media_id={media_id}&pn={page}&ps={size}&order=mtime&type=0&platform=web"
            ),
            REFERER_URL,
            &[],
        )?;
        let items: Vec<Track> = json
            .pointer("/data/medias")
            .and_then(Value::as_array)
            .map(|rows| rows.iter().filter_map(map_fav_media).collect())
            .unwrap_or_default();
        let has_more = json
            .pointer("/data/has_more")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let total = json
            .pointer("/data/info/media_count")
            .and_then(Value::as_u64)
            .map(|n| n as u32)
            .unwrap_or(items.len() as u32);
        Ok(FavPage {
            items,
            has_more,
            total,
        })
    }
}

/* ================= 映射与纯函数 ================= */

fn url_basename(url: &str) -> String {
    url.rsplit('/')
        .next()
        .unwrap_or("")
        .split('.')
        .next()
        .unwrap_or("")
        .to_string()
}

fn value_u64(value: &Value) -> u64 {
    match value {
        Value::Number(n) => n
            .as_u64()
            .or_else(|| n.as_f64().filter(|v| *v >= 0.0).map(|v| v.round() as u64))
            .unwrap_or(0),
        Value::String(s) => s.trim().parse().unwrap_or(0),
        _ => 0,
    }
}

fn value_u32(value: &Value) -> u32 {
    value_u64(value).min(u32::MAX as u64) as u32
}

fn is_valid_bvid(bvid: &str) -> bool {
    let bytes = bvid.as_bytes();
    bytes.len() >= 3
        && bytes[0].eq_ignore_ascii_case(&b'B')
        && bytes[1].eq_ignore_ascii_case(&b'V')
        && bytes[2..].iter().all(|b| b.is_ascii_alphanumeric())
}

pub fn map_search_item(row: &Value) -> Option<Track> {
    let bvid = row.get("bvid").and_then(Value::as_str)?.trim().to_string();
    if bvid.is_empty() {
        return None;
    }
    let title = clean_text(row.get("title").and_then(Value::as_str).unwrap_or(""));
    let artist = clean_text(row.get("author").and_then(Value::as_str).unwrap_or(""));
    Some(Track {
        title: if title.is_empty() { bvid.clone() } else { title },
        artist: if artist.is_empty() { "未知 UP 主".into() } else { artist },
        duration: row.get("duration").map(parse_duration_value).unwrap_or(0),
        cover: absolute_url(row.get("pic").and_then(Value::as_str).unwrap_or("")),
        bvid,
    })
}

pub fn map_ranking_item(row: &Value) -> Option<Track> {
    let bvid = row.get("bvid").and_then(Value::as_str)?.trim().to_string();
    if bvid.is_empty() {
        return None;
    }
    let title = clean_text(row.get("title").and_then(Value::as_str).unwrap_or(""));
    let owner_name = row
        .pointer("/owner/name")
        .and_then(Value::as_str)
        .or_else(|| row.get("author").and_then(Value::as_str))
        .unwrap_or("");
    let artist = clean_text(owner_name);
    Some(Track {
        title: if title.is_empty() { bvid.clone() } else { title },
        artist: if artist.is_empty() { "未知 UP 主".into() } else { artist },
        duration: row.get("duration").map(parse_duration_value).unwrap_or(0),
        cover: absolute_url(row.get("pic").and_then(Value::as_str).unwrap_or("")),
        bvid,
    })
}

fn map_folder(row: &Value) -> Option<FavoriteFolder> {
    let id = row.get("id").map(value_u64).unwrap_or(0);
    if id == 0 {
        return None;
    }
    let title = clean_text(row.get("title").and_then(Value::as_str).unwrap_or(""));
    let attr = row.get("attr").map(value_u32).unwrap_or(0);
    Some(FavoriteFolder {
        id,
        title: if title.is_empty() { "未命名收藏夹".into() } else { title },
        media_count: row.get("media_count").map(value_u32).unwrap_or(0),
        attr,
        private: attr & 1 != 0,
    })
}

fn map_fav_media(row: &Value) -> Option<Track> {
    let bvid = row.get("bvid").and_then(Value::as_str)?.trim().to_string();
    if bvid.is_empty() {
        return None;
    }
    let title = clean_text(row.get("title").and_then(Value::as_str).unwrap_or(""));
    let artist = clean_text(
        row.pointer("/upper/name")
            .and_then(Value::as_str)
            .unwrap_or(""),
    );
    Some(Track {
        title: if title.is_empty() { bvid.clone() } else { title },
        artist: if artist.is_empty() { "B站".into() } else { artist },
        duration: row.get("duration").map(value_u32).unwrap_or(0),
        cover: absolute_url(row.get("cover").and_then(Value::as_str).unwrap_or("")),
        bvid,
    })
}

fn parse_subtitle_tracks(json: &Value) -> Vec<SubtitleTrack> {
    json.pointer("/data/subtitle/subtitles")
        .and_then(Value::as_array)
        .map(|rows| {
            rows.iter()
                .filter_map(|row| serde_json::from_value::<SubtitleTrack>(row.clone()).ok())
                .filter(SubtitleTrack::has_url)
                .collect()
        })
        .unwrap_or_default()
}

/// 从 playurl 的 `data` 提取音频流（dash audio / flac / dolby / durl 兜底）。
pub fn extract_audio_streams(play_data: &Value) -> Vec<AudioStream> {
    let mut raw: Vec<&Value> = Vec::new();
    if let Some(arr) = play_data
        .pointer("/dash/audio")
        .and_then(Value::as_array)
    {
        raw.extend(arr.iter());
    }
    if let Some(flac) = play_data.pointer("/dash/flac/audio").filter(|v| v.is_object()) {
        raw.push(flac);
    }
    if let Some(arr) = play_data
        .pointer("/dash/dolby/audio")
        .and_then(Value::as_array)
    {
        raw.extend(arr.iter());
    }

    let mut seen = HashSet::new();
    let mut streams = Vec::new();
    for item in raw {
        let mut urls = Vec::new();
        let base = item
            .get("baseUrl")
            .or_else(|| item.get("base_url"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let base = absolute_url(base);
        if !base.is_empty() {
            urls.push(base);
        }
        if let Some(backup) = item
            .get("backupUrl")
            .or_else(|| item.get("backup_url"))
            .and_then(Value::as_array)
        {
            for value in backup {
                let url = absolute_url(value.as_str().unwrap_or(""));
                if !url.is_empty() {
                    urls.push(url);
                }
            }
        }
        if urls.is_empty() {
            continue;
        }
        let id = item.get("id").and_then(Value::as_i64).unwrap_or(0);
        let bandwidth = item.get("bandwidth").and_then(Value::as_u64).unwrap_or(0);
        let key = format!("{id}:{bandwidth}:{}", &urls[0][..urls[0].len().min(80)]);
        if !seen.insert(key) {
            continue;
        }
        let kbps = if bandwidth > 0 {
            (bandwidth as f64 / 1000.0).round() as u32
        } else {
            0
        };
        let codecs = item
            .get("codecs")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let mime_type = item
            .get("mimeType")
            .or_else(|| item.get("mime_type"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        streams.push(AudioStream {
            id,
            bandwidth,
            kbps,
            codecs,
            mime_type,
            urls,
        });
    }
    streams.sort_by_key(|s| if s.bandwidth == 0 { 1 } else { s.bandwidth });

    if streams.is_empty() {
        if let Some(durl) = play_data.get("durl").and_then(Value::as_array) {
            for item in durl {
                let mut urls = Vec::new();
                let url = absolute_url(item.get("url").and_then(Value::as_str).unwrap_or(""));
                if !url.is_empty() {
                    urls.push(url);
                }
                if let Some(backup) = item.get("backup_url").and_then(Value::as_array) {
                    for value in backup {
                        let url = absolute_url(value.as_str().unwrap_or(""));
                        if !url.is_empty() {
                            urls.push(url);
                        }
                    }
                }
                if !urls.is_empty() {
                    streams.push(AudioStream {
                        id: 0,
                        bandwidth: 0,
                        kbps: 0,
                        codecs: String::new(),
                        mime_type: "video/mp4".into(),
                        urls,
                    });
                }
            }
        }
    }
    streams
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn maps_search_and_ranking_rows() {
        let row = json!({
            "bvid": "BV1search",
            "title": "<em class=\"keyword\">晴天</em>",
            "author": "周杰伦",
            "duration": "04:29",
            "pic": "//i0.hdslb.com/a.jpg"
        });
        assert_eq!(
            map_search_item(&row).unwrap(),
            Track {
                bvid: "BV1search".into(),
                title: "晴天".into(),
                artist: "周杰伦".into(),
                duration: 269,
                cover: "https://i0.hdslb.com/a.jpg".into(),
            }
        );
        let rank = json!({
            "bvid": "BV1rank",
            "title": "<em>夜曲</em>",
            "owner": {"name": "周杰伦"},
            "duration": 226,
            "pic": "//i0.hdslb.com/b.jpg"
        });
        assert_eq!(map_ranking_item(&rank).unwrap().title, "夜曲");
        assert_eq!(map_ranking_item(&rank).unwrap().artist, "周杰伦");
    }

    #[test]
    fn extracts_and_sorts_audio_streams_with_backup_urls() {
        let play = json!({
            "dash": {
                "audio": [
                    {
                        "id": 30280,
                        "bandwidth": 172000,
                        "mimeType": "audio/mp4",
                        "baseUrl": "https://upos-sz-mirror.bilivideo.com/192.m4s",
                        "backupUrl": ["https://backup.bilivideo.com/192.m4s"]
                    },
                    {
                        "id": 30216,
                        "bandwidth": 53000,
                        "mimeType": "audio/mp4",
                        "baseUrl": "https://upos-sz-mirror.bilivideo.com/64.m4s"
                    }
                ]
            }
        });
        let streams = extract_audio_streams(&play);
        assert_eq!(streams.len(), 2);
        assert_eq!(streams[0].id, 30216);
        assert_eq!(streams[1].id, 30280);
        assert_eq!(streams[1].urls.len(), 2);
        assert_eq!(streams[1].kbps, 172);

        let mp4 = json!({
            "durl": [{"url": "http://cdn.example/video.mp4", "backup_url": ["//backup.example/video.mp4"]}]
        });
        let streams = extract_audio_streams(&mp4);
        assert_eq!(streams.len(), 1);
        assert_eq!(streams[0].urls[0], "https://cdn.example/video.mp4");
        assert_eq!(streams[0].urls[1], "https://backup.example/video.mp4");
    }

    #[test]
    fn bvid_validation() {
        assert!(is_valid_bvid("BV17VZpY1ENA"));
        assert!(!is_valid_bvid("av123"));
        assert!(!is_valid_bvid("BV"));
    }
}
