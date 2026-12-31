use std::path::PathBuf;
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use bilimusic_core::audio_fx::{
    limiter_threshold_db, normalize_eq_preset, preamp_db, preset_gain_list, EQ_PRESETS,
    LOUDNESS_TARGET_DB,
};
use bilimusic_core::cache::{AutoCache, CACHE_LIMIT_CHOICES_MB};
use bilimusic_core::prefs::AppPrefs;
use bilimusic_core::{
    Account, BiliClient, FavPage, FavoriteFolder, LyricResult, LyricSource, QrLogin, QrPoll,
    ResolvedTrack, SearchResult, Track,
};
use eframe::egui;

use crate::fonts::configure_fonts;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Page {
    Home,
    Search,
    Player,
    Playlist,
    Favorites,
    Login,
    Account,
    Settings,
}

impl Page {
    const TABS: [Page; 4] = [Page::Home, Page::Search, Page::Favorites, Page::Account];

    fn title(self) -> &'static str {
        match self {
            Page::Home => "首页",
            Page::Search => "搜索",
            Page::Player => "正在播放",
            Page::Playlist => "播放队列",
            Page::Favorites => "收藏",
            Page::Login => "登录",
            Page::Account => "我的",
            Page::Settings => "设置",
        }
    }

    fn is_tab(self) -> bool {
        matches!(self, Page::Home | Page::Search | Page::Favorites | Page::Account)
    }
}

enum UiMessage {
    SearchDone {
        seq: u64,
        result: Result<SearchResult, String>,
    },
    RankingDone(Result<SearchResult, String>),
    PlayDone {
        id: u64,
        track: Track,
        resolved: Result<ResolvedTrack, String>,
        lyrics: Result<LyricResult, String>,
    },
    AccountDone(Result<Account, String>),
    LogoutDone(Result<(), String>),
    QrGenerated(Result<QrLogin, String>),
    QrPolled(Result<QrPoll, String>),
    FoldersDone(Result<Vec<FavoriteFolder>, String>),
    SongsDone {
        folder_id: u64,
        page: u32,
        result: Result<FavPage, String>,
    },
}

#[derive(Debug, Default)]
struct MockPlayback {
    playing: bool,
    duration: f64,
    base_pos: f64,
    started_at: Option<Instant>,
}

#[cfg_attr(target_os = "android", allow(dead_code))]
impl MockPlayback {
    fn position(&self) -> f64 {
        let extra = self
            .started_at
            .map(|t| t.elapsed().as_secs_f64())
            .unwrap_or(0.0);
        (self.base_pos + extra).min(self.duration.max(0.0))
    }

    fn is_playing(&self) -> bool {
        self.playing
    }

    fn duration(&self) -> f64 {
        self.duration
    }

    fn set_duration(&mut self, duration: f64) {
        self.duration = duration.max(0.0);
        self.base_pos = self.base_pos.min(self.duration);
    }

    /// 桌面模拟播放没有真实音频引擎，准备阶段为空操作。
    fn prepare(&mut self, _track: &Track, _url: &str, _cookie: &str) {}

    fn reset(&mut self, duration: f64) {
        self.playing = false;
        self.duration = duration.max(0.0);
        self.base_pos = 0.0;
        self.started_at = None;
    }

    fn play(&mut self) {
        if self.duration <= 0.0 {
            return;
        }
        if self.base_pos >= self.duration {
            self.base_pos = 0.0;
        }
        self.playing = true;
        self.started_at = Some(Instant::now());
    }

    fn pause(&mut self) {
        self.base_pos = self.position();
        self.playing = false;
        self.started_at = None;
    }

    fn toggle(&mut self) {
        if self.playing {
            self.pause();
        } else {
            self.play();
        }
    }

    fn seek(&mut self, pos: f64) {
        self.base_pos = pos.clamp(0.0, self.duration.max(0.0));
        if self.playing {
            self.started_at = Some(Instant::now());
        }
    }

    /// 推进到结尾时自动停下。
    fn tick(&mut self) {
        if self.playing && self.position() >= self.duration {
            self.playing = false;
            self.base_pos = self.duration;
            self.started_at = None;
        }
    }
}

#[cfg(not(target_os = "android"))]
type Playback = MockPlayback;

#[cfg(target_os = "android")]
use crate::android_audio::AndroidPlayback as Playback;

pub struct BiliMusicApp {
    page: Page,
    client: Option<Arc<BiliClient>>,
    init_error: Option<String>,
    data_dir: PathBuf,
    prefs_path: PathBuf,
    prefs: AppPrefs,
    prefs_status: String,
    last_tab: Page,
    /// Android 原生输入框当前绑定的字段：1=首页搜索框，2=搜索页输入框。
    active_input: Option<u64>,
    cache: Option<AutoCache>,
    cache_status: String,
    tx: Sender<UiMessage>,
    rx: Receiver<UiMessage>,

    // 首页 / 搜索
    home_query: String,
    query: String,
    search_results: Vec<Track>,
    search_total: usize,
    search_status: String,
    search_loading: bool,
    search_seq: u64,
    ranking_results: Vec<Track>,
    ranking_status: String,
    ranking_loading: bool,

    // 播放列表与播放页
    tracks: Vec<Track>,
    current: Option<usize>,
    resolved: Option<ResolvedTrack>,
    audio_status: String,
    lyrics: Option<LyricResult>,
    lyrics_status: String,
    play_request: u64,
    playback: Playback,

    // 账号 / 二维码
    account: Option<Account>,
    account_loading: bool,
    account_error: String,
    qr: Option<QrLogin>,
    qr_texture: Option<egui::TextureHandle>,
    qr_status: String,
    qr_loading: bool,
    qr_polling: bool,
    qr_expired: bool,
    qr_last_poll: Instant,

    // 收藏夹
    folders: Option<Vec<FavoriteFolder>>,
    folders_loading: bool,
    fav_folder: Option<FavoriteFolder>,
    fav_songs: Vec<Track>,
    fav_page: u32,
    fav_has_more: bool,
    fav_total: u32,
    fav_status: String,
    fav_loading: bool,
}

impl BiliMusicApp {
    pub fn new(cc: &eframe::CreationContext<'_>) -> Self {
        configure_fonts(&cc.egui_ctx);
        #[cfg(target_os = "android")]
        {
            crate::android_bridge::set_ui_context(cc.egui_ctx.clone());
            crate::android_text::set_ui_context(cc.egui_ctx.clone());
        }
        let data_dir = app_data_dir();
        let prefs_path = data_dir.join("prefs.json");
        let prefs = AppPrefs::load(&prefs_path);
        let cache = AutoCache::open(data_dir.join("cache"), prefs.cache_limit_mb).ok();
        let (client, init_error) = match BiliClient::with_data_dir(&data_dir) {
            Ok(client) => (Some(Arc::new(client)), None),
            Err(err) => (None, Some(format!("初始化 B 站客户端失败：{err}"))),
        };
        let (tx, rx) = mpsc::channel();
        let mut app = Self {
            page: Page::Home,
            client,
            init_error,
            data_dir,
            prefs_path,
            prefs,
            prefs_status: String::new(),
            last_tab: Page::Home,
            active_input: None,
            cache,
            cache_status: String::new(),
            tx,
            rx,
            home_query: String::new(),
            query: String::new(),
            search_results: Vec::new(),
            search_total: 0,
            search_status: String::new(),
            search_loading: false,
            search_seq: 0,
            ranking_results: Vec::new(),
            ranking_status: String::new(),
            ranking_loading: false,
            tracks: Vec::new(),
            current: None,
            resolved: None,
            audio_status: String::new(),
            lyrics: None,
            lyrics_status: String::new(),
            play_request: 0,
            playback: Playback::default(),
            account: None,
            account_loading: false,
            account_error: String::new(),
            qr: None,
            qr_texture: None,
            qr_status: String::new(),
            qr_loading: false,
            qr_polling: false,
            qr_expired: false,
            qr_last_poll: Instant::now(),
            folders: None,
            folders_loading: false,
            fav_folder: None,
            fav_songs: Vec::new(),
            fav_page: 1,
            fav_has_more: false,
            fav_total: 0,
            fav_status: String::new(),
            fav_loading: false,
        };
        app.refresh_account(&cc.egui_ctx);
        app
    }

    fn save_prefs(&mut self) {
        match self.prefs.save(&self.prefs_path) {
            Ok(()) => self.prefs_status = format!("已保存：{}", self.prefs_path.display()),
            Err(err) => self.prefs_status = format!("保存偏好失败：{err}"),
        }
    }

    fn current_track(&self) -> Option<&Track> {
        self.current.and_then(|idx| self.tracks.get(idx))
    }

    fn is_liked(&self, bvid: &str) -> bool {
        self.prefs.liked.contains(bvid)
    }

    fn toggle_like(&mut self, bvid: &str) {
        self.prefs.toggle_like(bvid);
        self.save_prefs();
    }

    fn refresh_account(&mut self, ctx: &egui::Context) {
        if self.account_loading {
            return;
        }
        self.account_loading = true;
        self.account_error.clear();
        let Some(client) = &self.client else {
            self.account_loading = false;
            self.account_error = "客户端未初始化".into();
            return;
        };
        let client = Arc::clone(client);
        let tx = self.tx.clone();
        let ctx = ctx.clone();
        thread::spawn(move || {
            let msg = UiMessage::AccountDone(client.get_nav_info().map_err(|e| e.to_string()));
            let _ = tx.send(msg);
            ctx.request_repaint();
        });
    }

    fn start_search(&mut self, ctx: &egui::Context) {
        let query = self.query.trim().to_string();
        if query.is_empty() {
            self.search_status = "请输入歌名、UP 主或 BV 号".into();
            return;
        }
        self.search_seq = self.search_seq.wrapping_add(1);
        let seq = self.search_seq;
        self.search_loading = true;
        self.search_status = format!("正在搜索「{query}」…");
        let Some(client) = &self.client else {
            self.search_loading = false;
            self.search_status = "客户端未初始化".into();
            return;
        };
        let client = Arc::clone(client);
        let tx = self.tx.clone();
        let ctx = ctx.clone();
        thread::spawn(move || {
            let result = client
                .search_tracks(&query, 20)
                .map_err(|e| e.to_string());
            let _ = tx.send(UiMessage::SearchDone { seq, result });
            ctx.request_repaint();
        });
    }

    fn load_ranking(&mut self, ctx: &egui::Context) {
        if self.ranking_loading {
            return;
        }
        self.ranking_loading = true;
        self.ranking_status = "正在加载音乐区榜单…".into();
        let Some(client) = &self.client else {
            self.ranking_loading = false;
            self.ranking_status = "客户端未初始化".into();
            return;
        };
        let client = Arc::clone(client);
        let tx = self.tx.clone();
        let ctx = ctx.clone();
        thread::spawn(move || {
            let result = client.get_ranking(30).map_err(|e| e.to_string());
            let _ = tx.send(UiMessage::RankingDone(result));
            ctx.request_repaint();
        });
    }

    fn play_track(&mut self, track: Track, ctx: &egui::Context) {
        if self.page.is_tab() {
            self.last_tab = self.page;
        }
        if let Some(pos) = self.tracks.iter().position(|t| t.bvid == track.bvid) {
            self.current = Some(pos);
        } else {
            self.tracks.push(track.clone());
            self.current = Some(self.tracks.len() - 1);
        }
        self.start_play(track, ctx);
    }

    fn start_play(&mut self, track: Track, ctx: &egui::Context) {
        if self.page.is_tab() {
            self.last_tab = self.page;
        }
        self.close_android_input();
        self.page = Page::Player;
        self.play_request = self.play_request.wrapping_add(1);
        let id = self.play_request;
        self.resolved = None;
        self.lyrics = None;
        self.audio_status = "正在解析音频流…".into();
        self.lyrics_status = "正在获取同视频字幕歌词…".into();
        self.playback.reset(track.duration as f64);
        let Some(client) = &self.client else {
            self.audio_status = "客户端未初始化".into();
            self.lyrics_status = "客户端未初始化".into();
            return;
        };
        let client = Arc::clone(client);
        let tx = self.tx.clone();
        let ctx = ctx.clone();
        thread::spawn(move || {
            let resolved = client.resolve_track(&track.bvid, None, 1);
            let cid = resolved.as_ref().ok().map(|r| r.cid);
            let lyrics = client
                .get_lyrics(&track.bvid, cid, Some(&track))
                .map_err(|e| e.to_string());
            let resolved = resolved.map_err(|e| e.to_string());
            let _ = tx.send(UiMessage::PlayDone {
                id,
                track,
                resolved,
                lyrics,
            });
            ctx.request_repaint();
        });
    }

    fn select_playlist(&mut self, idx: usize, ctx: &egui::Context) {
        if let Some(track) = self.tracks.get(idx).cloned() {
            self.current = Some(idx);
            self.start_play(track, ctx);
        }
    }

    fn play_prev(&mut self, ctx: &egui::Context) {
        if self.tracks.is_empty() {
            return;
        }
        let idx = self.current.unwrap_or(0).saturating_sub(1);
        self.select_playlist(idx, ctx);
    }

    fn play_next(&mut self, ctx: &egui::Context) {
        if self.tracks.is_empty() {
            return;
        }
        let cur = self.current.unwrap_or(0);
        if cur + 1 < self.tracks.len() {
            self.select_playlist(cur + 1, ctx);
        } else {
            self.playback.pause();
        }
    }

    fn toggle_play(&mut self, ctx: &egui::Context) {
        if self.current.is_none() {
            if let Some(first) = self.tracks.first().cloned() {
                self.current = Some(0);
                self.start_play(first, ctx);
            }
            return;
        }
        if self.resolved.is_none() {
            if let Some(track) = self.current_track().cloned() {
                self.start_play(track, ctx);
            }
            return;
        }
        self.playback.toggle();
    }

    fn remove_from_playlist(&mut self, idx: usize) {
        if idx >= self.tracks.len() {
            return;
        }
        self.tracks.remove(idx);
        match self.current {
            Some(cur) if cur == idx => {
                self.current = None;
                self.resolved = None;
                self.lyrics = None;
                self.audio_status.clear();
                self.lyrics_status.clear();
                self.playback.reset(0.0);
            }
            Some(cur) if cur > idx => self.current = Some(cur - 1),
            _ => {}
        }
    }

    fn start_qr_login(&mut self, ctx: &egui::Context) {
        if self.qr_loading {
            return;
        }
        self.qr_loading = true;
        self.qr_status = "正在生成登录二维码…".into();
        let Some(client) = &self.client else {
            self.qr_loading = false;
            self.qr_status = "客户端未初始化".into();
            return;
        };
        let client = Arc::clone(client);
        let tx = self.tx.clone();
        let ctx = ctx.clone();
        thread::spawn(move || {
            let msg = UiMessage::QrGenerated(client.generate_qr_code().map_err(|e| e.to_string()));
            let _ = tx.send(msg);
            ctx.request_repaint();
        });
    }

    fn maybe_poll_qr(&mut self, ctx: &egui::Context) {
        if self.page != Page::Login || self.qr_polling || self.qr_loading || self.qr_expired {
            return;
        }
        if self.account.as_ref().map(|a| a.is_login).unwrap_or(false) {
            return;
        }
        let Some(qr) = self.qr.clone() else {
            return;
        };
        if self.qr_last_poll.elapsed() < Duration::from_secs(2) {
            return;
        }
        self.qr_polling = true;
        self.qr_last_poll = Instant::now();
        let Some(client) = &self.client else {
            self.qr_polling = false;
            return;
        };
        let client = Arc::clone(client);
        let tx = self.tx.clone();
        let ctx = ctx.clone();
        thread::spawn(move || {
            let msg = UiMessage::QrPolled(client.poll_qr_code(&qr.qrcode_key).map_err(|e| e.to_string()));
            let _ = tx.send(msg);
            ctx.request_repaint();
        });
    }

    fn logout(&mut self, ctx: &egui::Context) {
        let Some(client) = &self.client else {
            return;
        };
        let client = Arc::clone(client);
        let tx = self.tx.clone();
        let ctx = ctx.clone();
        thread::spawn(move || {
            let _ = tx.send(UiMessage::LogoutDone(client.logout().map_err(|e| e.to_string())));
            ctx.request_repaint();
        });
    }

    fn load_folders(&mut self, ctx: &egui::Context) {
        if self.folders_loading {
            return;
        }
        let Some(account) = self.account.clone() else {
            return;
        };
        if !account.is_login || account.mid == 0 {
            return;
        }
        self.folders_loading = true;
        let Some(client) = &self.client else {
            self.folders_loading = false;
            return;
        };
        let client = Arc::clone(client);
        let tx = self.tx.clone();
        let ctx = ctx.clone();
        thread::spawn(move || {
            let msg = UiMessage::FoldersDone(
                client
                    .get_favorite_folders(account.mid)
                    .map_err(|e| e.to_string()),
            );
            let _ = tx.send(msg);
            ctx.request_repaint();
        });
    }

    fn load_fav_songs(
        &mut self,
        folder_id: u64,
        page: u32,
        append: bool,
        ctx: &egui::Context,
    ) {
        if self.fav_loading {
            return;
        }
        self.fav_loading = true;
        self.fav_status = if append {
            "正在加载更多收藏歌曲…".into()
        } else {
            "正在加载收藏夹歌曲…".into()
        };
        let Some(client) = &self.client else {
            self.fav_loading = false;
            self.fav_status = "客户端未初始化".into();
            return;
        };
        let client = Arc::clone(client);
        let tx = self.tx.clone();
        let ctx = ctx.clone();
        thread::spawn(move || {
            let result = client
                .get_fav_videos(folder_id, page, 20)
                .map_err(|e| e.to_string());
            let _ = tx.send(UiMessage::SongsDone {
                folder_id,
                page,
                result,
            });
            ctx.request_repaint();
        });
        let _ = append;
    }

    fn poll_messages(&mut self, ctx: &egui::Context) {
        while let Ok(msg) = self.rx.try_recv() {
            match msg {
                UiMessage::SearchDone { seq, result } => {
                    if seq != self.search_seq {
                        continue;
                    }
                    self.search_loading = false;
                    match result {
                        Ok(res) => {
                            self.search_total = res.total;
                            self.search_results = res.items;
                            self.search_status = if self.search_results.is_empty() {
                                "没有找到结果".into()
                            } else {
                                format!(
                                    "显示 {} 条，共 {} 条结果",
                                    self.search_results.len(),
                                    self.search_total
                                )
                            };
                        }
                        Err(err) => {
                            self.search_results.clear();
                            self.search_status = format!("搜索失败：{err}");
                        }
                    }
                }
                UiMessage::RankingDone(result) => {
                    self.ranking_loading = false;
                    match result {
                        Ok(res) => {
                            self.ranking_results = res.items;
                            self.ranking_status = format!("已加载 {} 首", self.ranking_results.len());
                        }
                        Err(err) => {
                            self.ranking_results.clear();
                            self.ranking_status = format!("加载失败：{err}");
                        }
                    }
                }
                UiMessage::PlayDone {
                    id,
                    track,
                    resolved,
                    lyrics,
                } => {
                    if id != self.play_request {
                        continue;
                    }
                    if self.current_track().map(|t| t.bvid != track.bvid).unwrap_or(true) {
                        continue;
                    }
                    match resolved {
                        Ok(res) => {
                            if res.duration > 0 {
                                self.playback.set_duration(res.duration as f64);
                                // 多 P 合集在搜索接口里给的是整片总时长，这里以实际解析到的分 P 时长为准。
                                if let Some(cur) = self.current {
                                    if let Some(item) = self.tracks.get_mut(cur) {
                                        if item.bvid == track.bvid {
                                            item.duration = res.duration;
                                        }
                                    }
                                }
                            }
                            let chosen = res.best_stream(self.prefs.quality_kbps).map(|stream| {
                                let kbps = if stream.kbps > 0 {
                                    stream.kbps.to_string()
                                } else {
                                    "未知".into()
                                };
                                let mime = if stream.mime_type.is_empty() {
                                    "audio/mp4".to_string()
                                } else {
                                    stream.mime_type.clone()
                                };
                                (
                                    stream.primary_url().map(str::to_owned),
                                    kbps,
                                    mime,
                                )
                            });
                            let mut prepared_url = None;
                            if let Some((url, kbps, mime)) = chosen {
                                self.audio_status = format!(
                                    "已解析 {} 条音频流；当前档位 {} kbps，{}",
                                    res.streams.len(),
                                    kbps,
                                    mime
                                );
                                prepared_url = url;
                            } else {
                                self.audio_status = format!("已解析 {} 条音频流", res.streams.len());
                            }
                            let mut prepared = false;
                            if let Some(url) = prepared_url {
                                let cookie = self
                                    .client
                                    .as_deref()
                                    .map(|c| c.cookie_header_value())
                                    .unwrap_or_default();
                                self.playback.prepare(&track, &url, &cookie);
                                prepared = true;
                            }
                            self.resolved = Some(res);
                            if prepared {
                                self.playback.play();
                            }
                        }
                        Err(err) => {
                            self.resolved = None;
                            self.audio_status = format!("音频解析失败：{err}");
                            self.playback.pause();
                        }
                    }
                    match lyrics {
                        Ok(result) => {
                            self.lyrics_status = lyric_status_text(&result);
                            self.lyrics = Some(result);
                        }
                        Err(err) => {
                            self.lyrics = None;
                            self.lyrics_status = format!("歌词获取失败：{err}");
                        }
                    }
                }
                UiMessage::AccountDone(result) => {
                    self.account_loading = false;
                    match result {
                        Ok(account) => {
                            self.account = Some(account);
                            self.account_error.clear();
                        }
                        Err(err) => {
                            self.account_error = err;
                        }
                    }
                }
                UiMessage::LogoutDone(result) => {
                    match result {
                        Ok(()) => {
                            self.account = Some(Account::default());
                            self.account_error.clear();
                            self.folders = None;
                            self.fav_folder = None;
                            self.fav_songs.clear();
                            self.fav_status.clear();
                            self.qr = None;
                            self.qr_texture = None;
                            self.qr_status.clear();
                        }
                        Err(err) => {
                            self.account_error = format!("退出登录失败：{err}");
                        }
                    }
                }
                UiMessage::QrGenerated(result) => {
                    self.qr_loading = false;
                    match result {
                        Ok(login) => {
                            self.qr_texture = make_qr_texture(ctx, &login.url);
                            self.qr = Some(login);
                            self.qr_status = "等待手机扫码".into();
                            self.qr_expired = false;
                            self.qr_last_poll = Instant::now() - Duration::from_secs(3);
                        }
                        Err(err) => {
                            self.qr = None;
                            self.qr_texture = None;
                            self.qr_status = format!("生成二维码失败：{err}");
                        }
                    }
                }
                UiMessage::QrPolled(result) => {
                    self.qr_polling = false;
                    match result {
                        Ok(poll) => match poll.status {
                            0 => {
                                self.qr_status = "登录成功，正在刷新账号信息…".into();
                                self.qr = None;
                                self.qr_texture = None;
                                self.folders = None;
                                self.refresh_account(ctx);
                            }
                            86101 => self.qr_status = "等待手机扫码".into(),
                            86090 => self.qr_status = "已扫码，请在手机上确认".into(),
                            86038 => {
                                self.qr_status = "二维码已过期，请刷新".into();
                                self.qr_expired = true;
                            }
                            other => {
                                self.qr_status = if poll.message.is_empty() {
                                    format!("扫码状态：{other}")
                                } else {
                                    format!("扫码状态：{}（{other}）", poll.message)
                                };
                            }
                        },
                        Err(err) => {
                            self.qr_status = format!("轮询扫码状态失败：{err}");
                        }
                    }
                }
                UiMessage::FoldersDone(result) => {
                    self.folders_loading = false;
                    match result {
                        Ok(list) => self.folders = Some(list),
                        Err(err) => {
                            self.folders = Some(Vec::new());
                            self.fav_status = format!("加载收藏夹失败：{err}");
                        }
                    }
                }
                UiMessage::SongsDone {
                    folder_id,
                    page,
                    result,
                } => {
                    self.fav_loading = false;
                    if self.fav_folder.as_ref().map(|f| f.id) != Some(folder_id) {
                        continue;
                    }
                    match result {
                        Ok(page_data) => {
                            if page == 1 {
                                self.fav_songs = page_data.items;
                            } else {
                                for track in page_data.items {
                                    if !self.fav_songs.iter().any(|t| t.bvid == track.bvid) {
                                        self.fav_songs.push(track);
                                    }
                                }
                            }
                            self.fav_page = page;
                            self.fav_has_more = page_data.has_more;
                            self.fav_total = page_data.total;
                            self.fav_status = if self.fav_songs.is_empty() {
                                "这个收藏夹里还没有视频".into()
                            } else {
                                format!(
                                    "已加载 {} 首，共 {} 首",
                                    self.fav_songs.len(),
                                    page_data.total
                                )
                            };
                        }
                        Err(err) => {
                            self.fav_status = format!("加载收藏视频失败：{err}");
                        }
                    }
                }
            }
        }
    }

    /* ================= 移动端主循环与面板 ================= */

    fn close_android_input(&mut self) {
        #[cfg(target_os = "android")]
        {
            if self.active_input.take().is_some() {
                crate::android_text::hide();
            }
        }
        #[cfg(not(target_os = "android"))]
        {
            self.active_input = None;
        }
    }

    fn switch_tab(&mut self, page: Page, ctx: &egui::Context) {
        let _ = ctx;
        self.close_android_input();
        self.page = page;
        self.last_tab = page;
    }

    fn go_subpage(&mut self, page: Page) {
        if self.page.is_tab() {
            self.last_tab = self.page;
        }
        self.close_android_input();
        self.page = page;
    }

    fn go_back(&mut self) {
        self.close_android_input();
        self.page = if self.last_tab.is_tab() {
            self.last_tab
        } else {
            Page::Home
        };
    }

    fn submit_search_field(&mut self, field: u64, ctx: &egui::Context) {
        if field == 1 {
            self.query = self.home_query.trim().to_string();
            if self.query.is_empty() {
                self.search_status = "请输入歌名、UP 主或 BV 号".into();
                return;
            }
            self.page = Page::Search;
            self.last_tab = Page::Search;
            self.start_search(ctx);
        } else {
            self.query = self.query.trim().to_string();
            self.start_search(ctx);
        }
    }

    #[cfg(target_os = "android")]
    fn poll_android_text(&mut self, ctx: &egui::Context) {
        use crate::android_text::TextEvent;
        while let Some(ev) = crate::android_text::take_event() {
            match ev {
                TextEvent::Changed(text) => match self.active_input {
                    Some(1) => self.home_query = text,
                    Some(2) => self.query = text,
                    _ => {}
                },
                TextEvent::Submitted(text) => {
                    let field = self.active_input.take();
                    match field {
                        Some(1) => {
                            self.home_query = text;
                            self.submit_search_field(1, ctx);
                        }
                        Some(2) => {
                            self.query = text;
                            self.submit_search_field(2, ctx);
                        }
                        _ => {}
                    }
                }
                TextEvent::Closed => {
                    self.active_input = None;
                }
            }
        }
    }

    #[cfg(target_os = "android")]
    fn open_android_input(&mut self, field: u64) {
        let (initial, hint, title) = match field {
            1 => (
                self.home_query.clone(),
                "搜索歌曲、UP 主或 BV 号",
                "搜索歌曲",
            ),
            _ => (self.query.clone(), "歌名 / UP 主 / BV 号", "搜索"),
        };
        crate::android_text::open(&initial, hint, title);
        self.active_input = Some(field);
    }

    #[cfg(target_os = "android")]
    fn android_search_box(&mut self, ui: &mut egui::Ui, field: u64, hint: &str) {
        let text = match field {
            1 => self.home_query.clone(),
            _ => self.query.clone(),
        };
        let active = self.active_input == Some(field);
        let visuals = ui.visuals().clone();
        let width = ui.available_width();
        let (rect, resp) = ui.allocate_exact_size(egui::vec2(width, 48.0), egui::Sense::click());
        let stroke = if active {
            egui::Stroke::new(1.5, visuals.selection.stroke.color)
        } else {
            visuals.widgets.inactive.bg_stroke
        };
        ui.painter().rect(
            rect,
            10,
            visuals.extreme_bg_color,
            stroke,
            egui::StrokeKind::Inside,
        );
        let clip = egui::Rect::from_min_max(
            rect.min + egui::vec2(14.0, 0.0),
            egui::pos2(rect.max.x - 46.0, rect.max.y),
        );
        let (shown, color) = if text.trim().is_empty() {
            (hint.to_string(), visuals.weak_text_color())
        } else {
            (text, visuals.strong_text_color())
        };
        ui.painter().with_clip_rect(clip).text(
            egui::pos2(clip.left(), rect.center().y),
            egui::Align2::LEFT_CENTER,
            shown,
            egui::FontId::proportional(16.0),
            color,
        );
        ui.painter().text(
            egui::pos2(clip.right(), rect.center().y),
            egui::Align2::RIGHT_CENTER,
            "搜索",
            egui::FontId::proportional(13.0),
            visuals.weak_text_color(),
        );
        if resp.clicked() {
            self.open_android_input(field);
        }
    }

    fn ui_header(&mut self, ui: &mut egui::Ui, _ctx: &egui::Context) {
        let width = ui.available_width();
        ui.allocate_ui_with_layout(
            egui::vec2(width, 50.0),
            egui::Layout::left_to_right(egui::Align::Center),
            |ui| {
                if !self.page.is_tab() {
                    let back = ui.add(
                        egui::Button::new(egui::RichText::new("‹").size(28.0))
                            .frame(false)
                            .min_size(egui::vec2(34.0, 40.0)),
                    );
                    if back.clicked() {
                        self.go_back();
                    }
                    ui.add_space(2.0);
                }
                let title = if self.page == Page::Home {
                    "BiliMusic".to_string()
                } else {
                    self.page.title().to_string()
                };
                ui.add(
                    egui::Label::new(egui::RichText::new(title).size(22.0).strong())
                        .truncate(),
                );
                ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                    if self.page == Page::Player {
                        if ui.add(egui::Button::new("队列").frame(false)).clicked() {
                            self.go_subpage(Page::Playlist);
                        }
                    } else if self.page == Page::Settings {
                        if ui.add(egui::Button::new("完成").frame(false)).clicked() {
                            self.go_back();
                        }
                    }
                });
            },
        );
    }

    fn ui_nav(&mut self, ui: &mut egui::Ui, ctx: &egui::Context) {
        let cell = ui.available_width() / Page::TABS.len() as f32;
        let mut clicked = None;
        ui.horizontal(|ui| {
            ui.spacing_mut().item_spacing.x = 0.0;
            for tab in Page::TABS {
                let selected = self.page == tab;
                let visuals = ui.visuals().clone();
                let color = if selected {
                    visuals.selection.stroke.color
                } else {
                    visuals.weak_text_color()
                };
                let (rect, resp) =
                    ui.allocate_exact_size(egui::vec2(cell, 50.0), egui::Sense::click());
                ui.painter().text(
                    rect.center(),
                    egui::Align2::CENTER_CENTER,
                    tab.title(),
                    egui::FontId::proportional(15.0),
                    color,
                );
                if selected {
                    let y = rect.top() + 4.0;
                    ui.painter().line_segment(
                        [
                            egui::pos2(rect.center().x - 12.0, y),
                            egui::pos2(rect.center().x + 12.0, y),
                        ],
                        egui::Stroke::new(2.0, visuals.selection.stroke.color),
                    );
                }
                if resp.clicked() {
                    clicked = Some(tab);
                }
            }
        });
        if let Some(tab) = clicked {
            self.switch_tab(tab, ctx);
        }
    }

    fn ui_mini_player(&mut self, ui: &mut egui::Ui, ctx: &egui::Context) {
        let Some(track) = self.current_track().cloned() else {
            return;
        };
        let playing = self.playback.is_playing();
        let dur = self.playback.duration().max(0.0);
        let pos = self.playback.position().min(dur);
        let mut open_player = false;
        let mut toggle = false;

        ui.horizontal(|ui| {
            let button_w = 62.0;
            let w = (ui.available_width() - button_w - 8.0).max(80.0);
            let visuals = ui.visuals().clone();
            let (rect, resp) = ui.allocate_exact_size(egui::vec2(w, 44.0), egui::Sense::click());
            let clip = egui::Rect::from_min_max(rect.min, rect.max);
            let painter = ui.painter().with_clip_rect(clip);
            painter.text(
                egui::pos2(rect.left(), rect.top() + 13.0),
                egui::Align2::LEFT_CENTER,
                &track.title,
                egui::FontId::proportional(15.0),
                visuals.strong_text_color(),
            );
            painter.text(
                egui::pos2(rect.left(), rect.top() + 32.0),
                egui::Align2::LEFT_CENTER,
                format!("{} · {}", track.artist, track.duration_text()),
                egui::FontId::proportional(12.0),
                visuals.weak_text_color(),
            );
            if resp.clicked() {
                open_player = true;
            }
            if ui
                .add_sized(
                    [button_w, 38.0],
                    egui::Button::new(if playing { "暂停" } else { "播放" }),
                )
                .clicked()
            {
                toggle = true;
            }
        });

        let (bar_rect, _) =
            ui.allocate_exact_size(egui::vec2(ui.available_width(), 2.0), egui::Sense::hover());
        let visuals = ui.visuals().clone();
        ui.painter()
            .rect_filled(bar_rect, 1, visuals.widgets.inactive.bg_fill);
        if dur > 0.0 {
            let frac = (pos / dur).clamp(0.0, 1.0) as f32;
            let filled = egui::Rect::from_min_max(
                bar_rect.min,
                egui::pos2(bar_rect.left() + bar_rect.width() * frac, bar_rect.max.y),
            );
            ui.painter()
                .rect_filled(filled, 1, visuals.selection.stroke.color);
        }

        if toggle {
            self.toggle_play(ctx);
        }
        if open_player {
            self.go_subpage(Page::Player);
        }
    }

    fn ui_home(&mut self, ui: &mut egui::Ui, ctx: &egui::Context) {
        let hint = "搜索歌曲、UP 主或 BV 号";
        #[cfg(target_os = "android")]
        self.android_search_box(ui, 1, hint);
        #[cfg(not(target_os = "android"))]
        if desktop_search_row(ui, &mut self.home_query, hint) {
            self.submit_search_field(1, ctx);
        }

        ui.add_space(16.0);
        let mut load = false;
        ui.horizontal(|ui| {
            ui.label(egui::RichText::new("音乐区榜单").size(18.0).strong());
            ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                let label = if self.ranking_loading {
                    "加载中…"
                } else if self.ranking_results.is_empty() {
                    "加载榜单"
                } else {
                    "刷新"
                };
                if ui
                    .add_enabled(!self.ranking_loading, egui::Button::new(label))
                    .clicked()
                {
                    load = true;
                }
            });
        });
        if load {
            self.load_ranking(ctx);
        }
        if self.ranking_loading {
            ui.horizontal(|ui| {
                ui.spinner();
                ui.label(egui::RichText::new("正在加载音乐区榜单…").weak());
            });
        } else if !self.ranking_status.is_empty() {
            ui.label(egui::RichText::new(&self.ranking_status).weak().small());
        }
        let tracks = self.ranking_results.clone();
        if tracks.is_empty() && !self.ranking_loading && self.ranking_status.is_empty() {
            ui.add_space(12.0);
            ui.label(
                egui::RichText::new("初始不预载播放队列，点击「加载榜单」查看 B 站音乐区排行。")
                    .weak(),
            );
        }
        let mut play_idx = None;
        for (i, track) in tracks.iter().enumerate() {
            let action = track_row(ui, track, false, false, false, false);
            if action.play {
                play_idx = Some(i);
            }
        }
        if let Some(i) = play_idx {
            if let Some(track) = tracks.get(i).cloned() {
                self.play_track(track, ctx);
            }
        }
    }

    fn ui_search(&mut self, ui: &mut egui::Ui, ctx: &egui::Context) {
        let hint = "歌名 / UP 主 / BV 号";
        #[cfg(target_os = "android")]
        self.android_search_box(ui, 2, hint);
        #[cfg(not(target_os = "android"))]
        if desktop_search_row(ui, &mut self.query, hint) {
            self.submit_search_field(2, ctx);
        }

        if self.search_loading {
            ui.horizontal(|ui| {
                ui.spinner();
                ui.label(egui::RichText::new("正在搜索…").weak());
            });
        } else if !self.search_status.is_empty() {
            ui.label(egui::RichText::new(&self.search_status).weak().small());
        }
        ui.add_space(4.0);

        let tracks = self.search_results.clone();
        if tracks.is_empty() && !self.search_loading && self.search_status.is_empty() {
            ui.add_space(24.0);
            ui.vertical_centered(|ui| {
                ui.label(egui::RichText::new("输入歌名、UP 主或 BV 号开始搜索").weak());
            });
            return;
        }
        let mut play_idx = None;
        let mut like_idx = None;
        for (i, track) in tracks.iter().enumerate() {
            let liked = self.is_liked(&track.bvid);
            let current = self.current_track().map(|t| t.bvid == track.bvid).unwrap_or(false);
            let action = track_row(ui, track, current, true, liked, false);
            if action.play {
                play_idx = Some(i);
            }
            if action.like {
                like_idx = Some(i);
            }
        }
        if let Some(i) = play_idx {
            if let Some(track) = tracks.get(i).cloned() {
                self.play_track(track, ctx);
            }
        }
        if let Some(i) = like_idx {
            if let Some(track) = tracks.get(i) {
                self.toggle_like(&track.bvid);
            }
        }
    }

    fn ui_player(&mut self, ui: &mut egui::Ui, ctx: &egui::Context) {
        let Some(track) = self.current_track().cloned() else {
            ui.add_space(32.0);
            ui.vertical_centered(|ui| {
                ui.label(egui::RichText::new("还没有播放的歌曲").size(17.0).strong());
                ui.add_space(6.0);
                ui.label(egui::RichText::new("到首页或搜索页选一首歌吧").weak());
            });
            return;
        };
        let visuals = ui.visuals().clone();
        let liked = self.is_liked(&track.bvid);
        let playing = self.playback.is_playing();
        let dur = self.playback.duration().max(0.0);
        let mut pos = self.playback.position().min(dur);
        let mut seek_to = None;

        ui.add_space(10.0);
        ui.vertical_centered(|ui| {
            ui.add(
                egui::Label::new(egui::RichText::new(&track.title).size(22.0).strong()).wrap(),
            );
            ui.add_space(2.0);
            ui.add(
                egui::Label::new(
                    egui::RichText::new(&track.artist)
                        .size(14.0)
                        .color(visuals.weak_text_color()),
                )
                .wrap(),
            );
        });
        ui.add_space(18.0);

        ui.horizontal(|ui| {
            ui.label(
                egui::RichText::new(format_secs(pos))
                    .size(12.0)
                    .color(visuals.weak_text_color()),
            );
            if dur > 0.0 {
                ui.spacing_mut().slider_width = (ui.available_width() - 52.0).max(100.0);
                let resp = ui.add(
                    egui::Slider::new(&mut pos, 0.0..=dur)
                        .show_value(false)
                        .trailing_fill(true),
                );
                if resp.changed() {
                    seek_to = Some(pos);
                }
            } else {
                ui.add_space((ui.available_width() - 48.0).max(80.0));
            }
            ui.label(
                egui::RichText::new(format_secs(dur))
                    .size(12.0)
                    .color(visuals.weak_text_color()),
            );
        });
        if let Some(p) = seek_to {
            self.playback.seek(p);
        }

        ui.add_space(10.0);
        let mut action_prev = false;
        let mut action_toggle = false;
        let mut action_next = false;
        let bw = 88.0;
        let gap = 12.0;
        let pad = ((ui.available_width() - (bw * 3.0 + gap * 2.0)) / 2.0).max(0.0);
        ui.scope(|ui| {
            ui.spacing_mut().item_spacing.x = 0.0;
            ui.horizontal(|ui| {
            ui.add_space(pad);
            if ui
                .add_sized([bw, 46.0], egui::Button::new("上一首"))
                .clicked()
            {
                action_prev = true;
            }
            ui.add_space(gap);
            if ui
                .add_sized(
                    [bw, 46.0],
                    egui::Button::new(if playing { "暂停" } else { "播放" }),
                )
                .clicked()
            {
                action_toggle = true;
            }
            ui.add_space(gap);
            if ui
                .add_sized([bw, 46.0], egui::Button::new("下一首"))
                .clicked()
            {
                action_next = true;
            }
            });
        });

        ui.add_space(4.0);
        let bw2 = 116.0;
        let gap2 = 12.0;
        let pad2 = ((ui.available_width() - (bw2 * 2.0 + gap2)) / 2.0).max(0.0);
        let mut action_like = false;
        let mut action_queue = false;
        ui.scope(|ui| {
            ui.spacing_mut().item_spacing.x = 0.0;
            ui.horizontal(|ui| {
            ui.add_space(pad2);
            if ui
                .add_sized(
                    [bw2, 40.0],
                    egui::Button::new(if liked { "已喜欢" } else { "喜欢" }),
                )
                .clicked()
            {
                action_like = true;
            }
            ui.add_space(gap2);
            if ui
                .add_sized([bw2, 40.0], egui::Button::new("播放队列"))
                .clicked()
            {
                action_queue = true;
            }
            });
        });

        if !self.audio_status.is_empty() {
            ui.add_space(4.0);
            ui.vertical_centered(|ui| {
                let failed = self.audio_status.contains("失败")
                    || self.audio_status.contains("错误")
                    || self.audio_status.contains("error");
                let color = if failed {
                    egui::Color32::from_rgb(240, 140, 110)
                } else {
                    visuals.weak_text_color()
                };
                ui.add(
                    egui::Label::new(
                        egui::RichText::new(&self.audio_status)
                            .size(12.0)
                            .color(color),
                    )
                    .wrap(),
                );
            });
        }

        ui.add_space(10.0);
        let lyrics = self.lyrics.clone();
        let position_ms = (self.playback.position() * 1000.0) as u64;
        let current_idx = lyrics.as_ref().and_then(|l| l.current_index(position_ms));
        let mut lyric_seek = None;
        ui.horizontal(|ui| {
            ui.label(egui::RichText::new("歌词").size(14.0).strong());
            if let Some(l) = &lyrics {
                ui.label(
                    egui::RichText::new(lyric_status_text(l))
                        .size(11.0)
                        .color(visuals.weak_text_color()),
                );
            }
        });

        let avail_h = (ui.available_height() - 4.0).max(140.0);
        egui::ScrollArea::vertical()
            .id_salt("lyrics_scroll")
            .auto_shrink([false, false])
            .max_height(avail_h)
            .show(ui, |ui| {
                if let Some(lines) = lyrics.as_ref().and_then(|l| l.lines.as_ref()) {
                    if !lines.is_empty() {
                        ui.vertical_centered(|ui| {
                            for (i, line) in lines.iter().enumerate() {
                                let is_cur = Some(i) == current_idx;
                                let mut rich = egui::RichText::new(&line.s).size(if is_cur {
                                    18.0
                                } else {
                                    15.0
                                });
                                rich = if is_cur {
                                    rich.strong().color(visuals.selection.stroke.color)
                                } else {
                                    rich.color(visuals.weak_text_color().gamma_multiply(0.9))
                                };
                                let resp = ui.add(
                                    egui::Label::new(rich).wrap().sense(egui::Sense::click()),
                                );
                                if resp.clicked() {
                                    lyric_seek = Some(line.t as f64 / 1000.0);
                                }
                                ui.add_space(if is_cur { 10.0 } else { 6.0 });
                            }
                        });
                        return;
                    }
                }
                let msg = if !self.lyrics_status.is_empty() {
                    self.lyrics_status.clone()
                } else {
                    "暂无歌词（同视频无可用字幕，或尚未解析完成）".to_string()
                };
                ui.add_space(16.0);
                ui.vertical_centered(|ui| {
                    ui.label(egui::RichText::new(msg).weak());
                });
            });

        if let Some(p) = lyric_seek {
            self.playback.seek(p);
        }
        if action_prev {
            self.play_prev(ctx);
        }
        if action_next {
            self.play_next(ctx);
        }
        if action_toggle {
            self.toggle_play(ctx);
        }
        if action_like {
            self.toggle_like(&track.bvid);
        }
        if action_queue {
            self.go_subpage(Page::Playlist);
        }
    }

    fn ui_playlist(&mut self, ui: &mut egui::Ui, ctx: &egui::Context) {
        ui.label(
            egui::RichText::new(format!("共 {} 首", self.tracks.len()))
                .weak()
                .small(),
        );
        if self.tracks.is_empty() {
            ui.add_space(24.0);
            ui.vertical_centered(|ui| {
                ui.label(egui::RichText::new("播放队列还是空的").weak());
            });
            return;
        }
        let tracks = self.tracks.clone();
        let mut play_idx = None;
        let mut remove_idx = None;
        for (i, track) in tracks.iter().enumerate() {
            let action = track_row(ui, track, self.current == Some(i), false, false, true);
            if action.play {
                play_idx = Some(i);
            }
            if action.remove {
                remove_idx = Some(i);
            }
        }
        if let Some(i) = play_idx {
            self.select_playlist(i, ctx);
        }
        if let Some(i) = remove_idx {
            self.remove_from_playlist(i);
        }
    }

    fn ui_favorites(&mut self, ui: &mut egui::Ui, ctx: &egui::Context) {
        let logged_in = self
            .account
            .as_ref()
            .map(|a| a.is_login && a.mid != 0)
            .unwrap_or(false);
        if !logged_in {
            ui.add_space(28.0);
            ui.vertical_centered(|ui| {
                ui.label(
                    egui::RichText::new(if self.account_loading {
                        "正在检查登录状态…"
                    } else {
                        "登录 B 站账号后可浏览收藏夹"
                    })
                    .weak(),
                );
                if !self.account_loading {
                    ui.add_space(8.0);
                    if ui.button("去登录").clicked() {
                        self.go_subpage(Page::Login);
                    }
                }
            });
            return;
        }
        if self.folders.is_none() && !self.folders_loading {
            self.load_folders(ctx);
        }

        let mut picked: Option<FavoriteFolder> = None;
        if let Some(folders) = &self.folders {
            if folders.is_empty() {
                ui.label(egui::RichText::new("没有找到收藏夹（或加载失败）").weak());
            } else {
                let folders = folders.clone();
                egui::ComboBox::from_id_salt("fav_folder_combo")
                    .width(ui.available_width())
                    .selected_text(
                        self.fav_folder
                            .as_ref()
                            .map(|f| f.title.clone())
                            .unwrap_or_else(|| "选择收藏夹".into()),
                    )
                    .show_ui(ui, |ui| {
                        for folder in &folders {
                            let selected = self.fav_folder.as_ref().map(|f| f.id) == Some(folder.id);
                            let label = format!(
                                "{}（{}{}）",
                                folder.title,
                                folder.media_count,
                                if folder.private { " · 私密" } else { "" }
                            );
                            if ui.selectable_label(selected, label).clicked() {
                                picked = Some(folder.clone());
                            }
                        }
                    });
            }
        } else if self.folders_loading {
            ui.horizontal(|ui| {
                ui.spinner();
                ui.label("正在加载收藏夹…");
            });
        }
        if let Some(folder) = picked {
            self.fav_folder = Some(folder.clone());
            self.fav_songs.clear();
            self.fav_has_more = false;
            self.fav_page = 1;
            self.load_fav_songs(folder.id, 1, false, ctx);
        }
        if self.fav_loading {
            ui.horizontal(|ui| {
                ui.spinner();
                ui.label(egui::RichText::new("正在加载收藏视频…").weak());
            });
        } else if !self.fav_status.is_empty() {
            ui.label(egui::RichText::new(&self.fav_status).weak().small());
        }
        ui.add_space(4.0);

        let songs = self.fav_songs.clone();
        let mut play_idx = None;
        for (i, track) in songs.iter().enumerate() {
            let current = self.current_track().map(|t| t.bvid == track.bvid).unwrap_or(false);
            let action = track_row(ui, track, current, false, false, false);
            if action.play {
                play_idx = Some(i);
            }
        }
        if let Some(i) = play_idx {
            if let Some(track) = songs.get(i).cloned() {
                self.play_track(track, ctx);
            }
        }
        if self.fav_has_more {
            let folder_id = self.fav_folder.as_ref().map(|f| f.id).unwrap_or(0);
            if folder_id != 0
                && ui
                    .add_sized(
                        [ui.available_width(), 42.0],
                        egui::Button::new("加载更多"),
                    )
                    .clicked()
            {
                self.load_fav_songs(folder_id, self.fav_page + 1, true, ctx);
            }
        }
        if let Some(folder) = &self.fav_folder {
            ui.add_space(8.0);
            ui.label(
                egui::RichText::new(format!("当前收藏夹：{}（共 {} 首）", folder.title, self.fav_total))
                    .weak()
                    .small(),
            );
        }
    }

    fn ui_login(&mut self, ui: &mut egui::Ui, ctx: &egui::Context) {
        let account = self.account.clone().unwrap_or_default();
        if account.is_login {
            ui.add_space(16.0);
            ui.vertical_centered(|ui| {
                ui.label(egui::RichText::new(&account.uname).size(20.0).strong());
                ui.label(
                    egui::RichText::new(format!("UID {}", account.mid))
                        .weak()
                        .small(),
                );
                ui.add_space(12.0);
                if ui.button("退出登录").clicked() {
                    self.logout(ctx);
                }
            });
            return;
        }
        ui.add_space(10.0);
        ui.vertical_centered(|ui| {
            ui.label(egui::RichText::new("使用 B 站 App 扫码登录").weak());
            ui.add_space(8.0);
            if self.qr_loading {
                ui.spinner();
                ui.label("正在生成二维码…");
            }
            if let Some(tex) = &self.qr_texture {
                ui.add(egui::Image::new(egui::load::SizedTexture::new(
                    tex.id(),
                    egui::vec2(220.0, 220.0),
                )));
            }
            if !self.qr_status.is_empty() {
                ui.add_space(4.0);
                ui.label(&self.qr_status);
            }
            if self.qr_polling {
                ui.add_space(4.0);
                ui.horizontal(|ui| {
                    ui.spinner();
                    ui.label("等待扫码确认…");
                });
            }
            ui.add_space(8.0);
            let label = if self.qr.is_some() {
                "刷新二维码"
            } else {
                "生成登录二维码"
            };
            if ui.button(label).clicked() {
                self.start_qr_login(ctx);
            }
            if !self.account_error.is_empty() {
                ui.add_space(4.0);
                ui.colored_label(
                    egui::Color32::from_rgb(240, 160, 100),
                    &self.account_error,
                );
            }
        });
    }

    fn ui_account(&mut self, ui: &mut egui::Ui, ctx: &egui::Context) {
        let account = self.account.clone().unwrap_or_default();
        ui.add_space(4.0);
        if account.is_login {
            ui.label(egui::RichText::new(&account.uname).size(22.0).strong());
            ui.label(
                egui::RichText::new(format!("UID {}", account.mid))
                    .weak()
                    .small(),
            );
        } else if self.account_loading {
            ui.label(egui::RichText::new("正在检查登录状态…").weak());
        } else {
            ui.label(egui::RichText::new("未登录").size(18.0).strong());
            ui.add_space(4.0);
            if ui
                .add_sized([ui.available_width(), 44.0], egui::Button::new("登录 B 站账号"))
                .clicked()
            {
                self.go_subpage(Page::Login);
            }
        }
        if !self.account_error.is_empty() {
            ui.label(
                egui::RichText::new(&self.account_error)
                    .color(egui::Color32::from_rgb(240, 160, 100))
                    .small(),
            );
        }
        ui.add_space(16.0);

        if ui
            .add_sized([ui.available_width(), 46.0], egui::Button::new("我的收藏"))
            .clicked()
        {
            self.switch_tab(Page::Favorites, ctx);
        }
        if ui
            .add_sized([ui.available_width(), 46.0], egui::Button::new("播放队列"))
            .clicked()
        {
            self.go_subpage(Page::Playlist);
        }
        if ui
            .add_sized([ui.available_width(), 46.0], egui::Button::new("设置"))
            .clicked()
        {
            self.go_subpage(Page::Settings);
        }

        if account.is_login {
            ui.add_space(12.0);
            if ui
                .add_sized([ui.available_width(), 46.0], egui::Button::new("退出登录"))
                .clicked()
            {
                self.logout(ctx);
            }
        }
        ui.add_space(18.0);
        ui.label(
            egui::RichText::new(format!("BiliMusic · v{}", env!("CARGO_PKG_VERSION")))
                .weak()
                .small(),
        );
    }

    fn ui_settings(&mut self, ui: &mut egui::Ui) {
        let mut changed = false;
        ui.spacing_mut().slider_width = (ui.available_width() - 18.0).max(120.0);

        section_title(ui, "声场均衡");
        changed |= ui
            .checkbox(&mut self.prefs.fx.fx_enabled, "开启音效链路")
            .changed();
        changed |= ui
            .checkbox(&mut self.prefs.fx.loudness_leveling, "自动响度均衡")
            .changed();
        let old_preset = self.prefs.fx.eq_preset.clone();
        let selected_label = EQ_PRESETS
            .iter()
            .find(|p| p.key == normalize_eq_preset(&old_preset))
            .map_or("默认", |p| p.label);
        ui.label("均衡预设");
        egui::ComboBox::from_id_salt("eq_preset_combo")
            .width(ui.available_width())
            .selected_text(selected_label)
            .show_ui(ui, |ui| {
                for preset in EQ_PRESETS {
                    if ui
                        .selectable_value(
                            &mut self.prefs.fx.eq_preset,
                            preset.key.to_string(),
                            preset.label,
                        )
                        .changed()
                    {
                        changed = true;
                    }
                }
            });
        if self.prefs.fx.eq_preset != old_preset {
            let key = self.prefs.fx.eq_preset.clone();
            self.prefs.fx.apply_preset(&key);
        }
        ui.add_space(4.0);
        ui.label(format!("音量增强：{} dB", self.prefs.fx.boost_db));
        ui.spacing_mut().slider_width = (ui.available_width() - 18.0).max(120.0);
        if ui
            .add(
                egui::Slider::new(&mut self.prefs.fx.boost_db, 0..=10)
                    .show_value(false),
            )
            .changed()
        {
            changed = true;
        }
        let gains = if self.prefs.fx.eq_bands == [0; 10] {
            preset_gain_list(&self.prefs.fx.eq_preset)
        } else {
            self.prefs.fx.eq_bands
        };
        wrap_note(
            ui,
            &format!(
                "10 段均衡：{} · 前置余量 {:.1} dB · 响度目标 {:.0} dBFS RMS · 限幅阈值 {:.1} dB",
                gains
                    .iter()
                    .map(i32::to_string)
                    .collect::<Vec<_>>()
                    .join(" / "),
                preamp_db(&gains, self.prefs.fx.fx_enabled),
                LOUDNESS_TARGET_DB,
                limiter_threshold_db(
                    self.prefs.fx.fx_enabled,
                    self.prefs.fx.boost_db,
                    &gains,
                    self.prefs.fx.loudness_leveling,
                )
            ),
        );
        wrap_note(
            ui,
            "自动响度均衡会在约 2 秒有效声音后锁定整首固定补偿；桌面骨架暂未接入音频分析帧。",
        );
        if ui.button("恢复默认").clicked() {
            self.prefs.fx.reset_all();
            changed = true;
        }

        section_title(ui, "自动缓存");
        changed |= ui
            .checkbox(&mut self.prefs.auto_cache, "开启自动缓存")
            .changed();
        let old_limit = self.prefs.cache_limit_mb;
        let mut limit = old_limit;
        let label = cache_limit_label(limit);
        ui.label("缓存上限");
        egui::ComboBox::from_id_salt("cache_limit_combo")
            .width(ui.available_width())
            .selected_text(label)
            .show_ui(ui, |ui| {
                for mb in CACHE_LIMIT_CHOICES_MB {
                    ui.selectable_value(&mut limit, mb, cache_limit_label(mb));
                }
            });
        if limit != old_limit {
            self.prefs.cache_limit_mb = limit;
            if let Some(cache) = &mut self.cache {
                cache.set_limit_mb(limit);
            }
            changed = true;
        }
        if let Some(cache) = &self.cache {
            ui.label(format!(
                "已用 {} / 上限 {}（{} 个缓存文件）",
                format_bytes(cache.total_bytes()),
                format_bytes(cache.limit_bytes()),
                cache.count()
            ));
            wrap_note(ui, &cache.dir().display().to_string());
        }
        ui.horizontal(|ui| {
            if ui.button("清空缓存").clicked() {
                if let Some(cache) = &mut self.cache {
                    cache.clear();
                    self.cache_status = "缓存已清空".into();
                }
            }
            if ui.button("刷新").clicked() {
                self.cache = AutoCache::open(
                    self.data_dir.join("cache"),
                    self.prefs.cache_limit_mb,
                )
                .ok();
                self.cache_status = "已重新读取缓存目录".into();
            }
        });
        if !self.cache_status.is_empty() {
            wrap_note(ui, &self.cache_status);
        }

        section_title(ui, "界面与数据");
        ui.label(format!("版本：v{}", env!("CARGO_PKG_VERSION")));
        wrap_note(ui, &format!("数据目录：{}", self.data_dir.display()));
        wrap_note(ui, &format!("偏好文件：{}", self.prefs_path.display()));
        wrap_note(
            ui,
            "歌词规则：同视频 B 站字幕优先，平台 AI 中文字幕优先；不做内容不匹配回退。",
        );
        if !self.prefs_status.is_empty() {
            wrap_note(ui, &self.prefs_status);
        }
        if changed {
            self.save_prefs();
        }
    }
}

impl eframe::App for BiliMusicApp {
    fn ui(&mut self, ui: &mut egui::Ui, _frame: &mut eframe::Frame) {
        // eframe 0.38：App::ui 直接收到根 Ui；各个 Panel 也在根 Ui 内嵌套显示。
        let ctx = ui.ctx().clone();
        #[cfg(target_os = "android")]
        self.poll_android_text(&ctx);
        #[cfg(target_os = "android")]
        {
            for cmd in crate::android_bridge::take_commands() {
                if cmd == "next" {
                    self.play_next(&ctx);
                } else if cmd == "prev" {
                    self.play_prev(&ctx);
                } else if let Some(detail) = cmd.strip_prefix("error:") {
                    self.audio_status = format!("音频播放失败：{detail}");
                    self.playback.pause();
                }
            }
        }
        self.poll_messages(&ctx);
        self.maybe_poll_qr(&ctx);
        self.playback.tick();
        if self.page == Page::Favorites {
            let logged_in = self
                .account
                .as_ref()
                .map(|a| a.is_login && a.mid != 0)
                .unwrap_or(false);
            if logged_in && self.folders.is_none() && !self.folders_loading {
                self.load_folders(&ctx);
            }
        }
        if self.playback.is_playing() {
            ctx.request_repaint_after(Duration::from_millis(120));
        }

        let panel_fill = ui.visuals().panel_fill;
        let faint_fill = ui.visuals().faint_bg_color;

        egui::Panel::top("top_panel")
            .resizable(false)
            .frame(
                egui::Frame::NONE
                    .fill(panel_fill)
                    .inner_margin(egui::Margin::symmetric(16, 2)),
            )
            .show(ui, |ui| {
                self.ui_header(ui, &ctx);
            });

        egui::Panel::bottom("nav_panel")
            .resizable(false)
            .frame(
                egui::Frame::NONE
                    .fill(panel_fill)
                    .inner_margin(egui::Margin::symmetric(4, 2)),
            )
            .show(ui, |ui| {
                self.ui_nav(ui, &ctx);
            });

        if self.current_track().is_some() && self.page != Page::Player {
            egui::Panel::bottom("mini_player_panel")
                .resizable(false)
                .frame(
                    egui::Frame::NONE
                        .fill(faint_fill)
                        .inner_margin(egui::Margin::symmetric(12, 4)),
                )
                .show(ui, |ui| {
                    self.ui_mini_player(ui, &ctx);
                });
        }

        egui::CentralPanel::default()
            .frame(
                egui::Frame::NONE
                    .fill(panel_fill)
                    .inner_margin(egui::Margin::symmetric(16, 6)),
            )
            .show(ui, |ui| {
                let page = self.page;
                match page {
                    Page::Player => self.ui_player(ui, &ctx),
                    _ => {
                        egui::ScrollArea::vertical()
                            .id_salt("page_scroll")
                            .auto_shrink([false, false])
                            .show(ui, |ui| match page {
                                Page::Home => self.ui_home(ui, &ctx),
                                Page::Search => self.ui_search(ui, &ctx),
                                Page::Playlist => self.ui_playlist(ui, &ctx),
                                Page::Favorites => self.ui_favorites(ui, &ctx),
                                Page::Login => self.ui_login(ui, &ctx),
                                Page::Account => self.ui_account(ui, &ctx),
                                Page::Settings => self.ui_settings(ui),
                                Page::Player => {}
                            });
                    }
                }
            });
    }
}

/* ================= 辅助函数 ================= */

#[derive(Default)]
struct RowAction {
    play: bool,
    like: bool,
    remove: bool,
}

/// 移动端列表行：整行可点播放，右侧可带喜欢/移除按钮。
fn track_row(
    ui: &mut egui::Ui,
    track: &Track,
    current: bool,
    show_like: bool,
    liked: bool,
    show_remove: bool,
) -> RowAction {
    let mut action = RowAction::default();
    let width = ui.available_width();
    let (rect, resp) = ui.allocate_exact_size(egui::vec2(width, 60.0), egui::Sense::click());
    let visuals = ui.visuals().clone();
    if current {
        ui.painter()
            .rect_filled(rect, 8.0, visuals.selection.bg_fill.gamma_multiply(0.32));
    } else if resp.hovered() {
        ui.painter()
            .rect_filled(rect, 8.0, visuals.widgets.hovered.weak_bg_fill);
    }
    let right_w = if show_like || show_remove { 62.0 } else { 8.0 };
    let text_clip = egui::Rect::from_min_max(
        egui::pos2(rect.left() + 12.0, rect.top()),
        egui::pos2(rect.right() - right_w, rect.bottom()),
    );
    let title_color = if current {
        visuals.selection.stroke.color
    } else {
        visuals.strong_text_color()
    };
    let title_text = track.title.clone();
    let painter = ui.painter().with_clip_rect(text_clip);
    painter.text(
        egui::pos2(text_clip.left(), rect.top() + 21.0),
        egui::Align2::LEFT_CENTER,
        title_text,
        egui::FontId::proportional(16.0),
        title_color,
    );
    painter.text(
        egui::pos2(text_clip.left(), rect.top() + 42.0),
        egui::Align2::LEFT_CENTER,
        format!("{} · {}", track.artist, track.duration_text()),
        egui::FontId::proportional(12.0),
        visuals.weak_text_color(),
    );

    if show_like {
        let heart_rect = egui::Rect::from_center_size(
            egui::pos2(rect.right() - 30.0, rect.center().y),
            egui::vec2(52.0, 48.0),
        );
        let heart_resp = ui.interact(
            heart_rect,
            ui.scope_id().with(("like_row", &track.bvid)),
            egui::Sense::click(),
        );
        ui.painter().text(
            heart_rect.center(),
            egui::Align2::CENTER_CENTER,
            if liked { "已喜欢" } else { "喜欢" },
            egui::FontId::proportional(13.0),
            if liked {
                visuals.selection.stroke.color
            } else {
                visuals.weak_text_color()
            },
        );
        if heart_resp.clicked() {
            action.like = true;
        } else if resp.clicked() {
            action.play = true;
        }
    } else if show_remove {
        let rm_rect = egui::Rect::from_center_size(
            egui::pos2(rect.right() - 34.0, rect.center().y),
            egui::vec2(58.0, 44.0),
        );
        let rm_resp = ui.interact(
            rm_rect,
            ui.scope_id().with(("remove_row", &track.bvid)),
            egui::Sense::click(),
        );
        ui.painter().text(
            rm_rect.center(),
            egui::Align2::CENTER_CENTER,
            "移除",
            egui::FontId::proportional(13.0),
            visuals.weak_text_color(),
        );
        if rm_resp.clicked() {
            action.remove = true;
        } else if resp.clicked() {
            action.play = true;
        }
    } else if resp.clicked() {
        action.play = true;
    }

    let line_y = rect.bottom() - 0.5;
    ui.painter().line_segment(
        [
            egui::pos2(rect.left(), line_y),
            egui::pos2(rect.right(), line_y),
        ],
        egui::Stroke::new(
            1.0,
            visuals.widgets.noninteractive.bg_stroke.color.gamma_multiply(0.5),
        ),
    );
    action
}

fn wrap_note(ui: &mut egui::Ui, text: &str) {
    ui.add(
        egui::Label::new(
            egui::RichText::new(text)
                .size(12.0)
                .color(ui.visuals().weak_text_color()),
        )
        .wrap(),
    );
}

fn section_title(ui: &mut egui::Ui, title: &str) {
    ui.add_space(12.0);
    ui.label(
        egui::RichText::new(title)
            .size(13.0)
            .strong()
            .color(ui.visuals().weak_text_color()),
    );
    ui.separator();
    ui.add_space(2.0);
}

#[cfg(not(target_os = "android"))]
fn desktop_search_row(ui: &mut egui::Ui, text: &mut String, hint: &str) -> bool {
    let w = (ui.available_width() - 76.0).max(120.0);
    let mut submit = false;
    ui.horizontal(|ui| {
        let resp = ui.add_sized([w, 44.0], egui::TextEdit::singleline(text).hint_text(hint));
        if resp.lost_focus() && ui.input(|i| i.key_pressed(egui::Key::Enter)) {
            submit = true;
        }
        if ui
            .add_sized([68.0, 44.0], egui::Button::new("搜索"))
            .clicked()
        {
            submit = true;
        }
    });
    submit
}

fn app_data_dir() -> PathBuf {
    if let Ok(dir) = std::env::var("BILIMUSIC_DATA_DIR") {
        if !dir.trim().is_empty() {
            return PathBuf::from(dir);
        }
    }
    if let Ok(dir) = std::env::var("XDG_DATA_HOME") {
        if !dir.trim().is_empty() {
            return PathBuf::from(dir).join("bilimusic-rs");
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        if !home.trim().is_empty() {
            return PathBuf::from(home).join(".local/share/bilimusic-rs");
        }
    }
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    std::env::temp_dir().join(format!("bilimusic-rs-{stamp}"))
}

#[cfg(target_os = "android")]
fn playback_note() -> &'static str {
    "Android · Media3 ExoPlayer"
}

#[cfg(not(target_os = "android"))]
fn playback_note() -> &'static str {
    "桌面预览：计时模拟"
}

#[cfg(target_os = "android")]
fn playback_engine_note() -> &'static str {
    "Android 端由 Media3 ExoPlayer 前台媒体服务播放；通知栏与锁屏可控制播放。"
}

#[cfg(not(target_os = "android"))]
fn playback_engine_note() -> &'static str {
    "桌面骨架使用计时模拟播放；真实音频由 Android Media3 媒体桥提供。"
}

fn lyric_status_text(result: &LyricResult) -> String {
    match result.source {
        LyricSource::Bili => format!(
            "B站字幕 {} 条（{}）",
            result.line_count(),
            if result.meta.lang.is_empty() {
                "未知轨道"
            } else {
                result.meta.lang.as_str()
            }
        ),
        LyricSource::Qq => format!("歌词库 {} 条", result.line_count()),
        LyricSource::None => "无可用字幕".into(),
    }
}

fn format_secs(seconds: f64) -> String {
    let secs = seconds.max(0.0).round() as u64;
    format!("{:02}:{:02}", secs / 60, secs % 60)
}

fn format_bytes(bytes: u64) -> String {
    const KB: f64 = 1024.0;
    const MB: f64 = KB * 1024.0;
    const GB: f64 = MB * 1024.0;
    let b = bytes as f64;
    if b >= GB {
        format!("{:.2} GB", b / GB)
    } else if b >= MB {
        format!("{:.1} MB", b / MB)
    } else if b >= KB {
        format!("{:.1} KB", b / KB)
    } else {
        format!("{bytes} B")
    }
}

fn cache_limit_label(mb: u64) -> String {
    if mb >= 1024 {
        format!("{} GB", mb / 1024)
    } else {
        format!("{mb} MB")
    }
}

fn make_qr_texture(ctx: &egui::Context, data: &str) -> Option<egui::TextureHandle> {
    let code = qrcode::QrCode::new(data.as_bytes()).ok()?;
    let width = code.width();
    let modules = code.to_colors();
    let quiet = 4usize;
    let scale = 6usize;
    let side = (width + quiet * 2) * scale;
    let mut rgba = vec![255u8; side * side * 4];
    for y in 0..width {
        for x in 0..width {
            if matches!(modules[y * width + x], qrcode::Color::Dark) {
                let px = (x + quiet) * scale;
                let py = (y + quiet) * scale;
                for dy in 0..scale {
                    for dx in 0..scale {
                        let idx = ((py + dy) * side + px + dx) * 4;
                        rgba[idx] = 0;
                        rgba[idx + 1] = 0;
                        rgba[idx + 2] = 0;
                    }
                }
            }
        }
    }
    let image = egui::ColorImage::from_rgba_unmultiplied([side, side], &rgba);
    Some(ctx.load_texture("bili_login_qr", image, egui::TextureOptions::NEAREST))
}
