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
    const ALL: [Page; 8] = [
        Page::Home,
        Page::Search,
        Page::Player,
        Page::Playlist,
        Page::Favorites,
        Page::Login,
        Page::Account,
        Page::Settings,
    ];

    fn title(self) -> &'static str {
        match self {
            Page::Home => "首页",
            Page::Search => "搜索",
            Page::Player => "播放",
            Page::Playlist => "播放列表",
            Page::Favorites => "收藏夹",
            Page::Login => "登录",
            Page::Account => "账号",
            Page::Settings => "设置",
        }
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
        crate::android_bridge::set_ui_context(cc.egui_ctx.clone());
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
        if let Some(pos) = self.tracks.iter().position(|t| t.bvid == track.bvid) {
            self.current = Some(pos);
        } else {
            self.tracks.push(track.clone());
            self.current = Some(self.tracks.len() - 1);
        }
        self.start_play(track, ctx);
    }

    fn start_play(&mut self, track: Track, ctx: &egui::Context) {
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
                            if let Some(url) = prepared_url {
                                let cookie = self
                                    .client
                                    .as_deref()
                                    .map(|c| c.cookie_header_value())
                                    .unwrap_or_default();
                                self.playback.prepare(&track, &url, &cookie);
                            }
                            self.resolved = Some(res);
                            self.playback.play();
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

    /* ================= 主循环与面板 ================= */

    fn ui_top(&mut self, ui: &mut egui::Ui) {
        ui.add_space(3.0);
        ui.horizontal(|ui| {
            ui.heading("BiliMusic");
            ui.label(egui::RichText::new("Rust + egui").weak().small());
        });
        ui.horizontal_wrapped(|ui| {
            ui.spacing_mut().item_spacing.x = 4.0;
            ui.spacing_mut().button_padding = egui::vec2(6.0, 3.0);
            for page in Page::ALL {
                if ui.selectable_label(self.page == page, page.title()).clicked() {
                    self.page = page;
                }
            }
        });
        ui.add_space(2.0);
        if let Some(err) = &self.init_error {
            ui.colored_label(egui::Color32::from_rgb(240, 120, 100), err);
        }
    }

    fn ui_bottom(&mut self, ui: &mut egui::Ui, ctx: &egui::Context) {
        let track = self.current_track().cloned();
        ui.horizontal(|ui| {
            if let Some(track) = &track {
                ui.label(egui::RichText::new(&track.title).strong());
                ui.label(egui::RichText::new(&track.artist).weak());
                if self.is_liked(&track.bvid) {
                    ui.label("♥");
                }
            } else {
                ui.label(egui::RichText::new("未播放").weak());
            }
            ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                ui.label(egui::RichText::new(playback_note()).weak().small());
            });
        });
        ui.horizontal(|ui| {
            if ui.button("上一首").clicked() {
                self.play_prev(ctx);
            }
            let label = if self.playback.is_playing() { "暂停" } else { "播放" };
            if ui.button(label).clicked() {
                self.toggle_play(ctx);
            }
            if ui.button("下一首").clicked() {
                self.play_next(ctx);
            }
            let dur = self.playback.duration().max(0.0);
            let mut pos = self.playback.position().min(dur);
            if dur > 0.0 {
                let resp = ui.add(
                    egui::Slider::new(&mut pos, 0.0..=dur)
                        .show_value(false)
                        .trailing_fill(true),
                );
                if resp.changed() {
                    self.playback.seek(pos);
                }
            }
            ui.label(format!(
                "{} / {}",
                format_secs(pos),
                format_secs(dur)
            ));
        });
    }

    fn ui_home(&mut self, ui: &mut egui::Ui, ctx: &egui::Context) {
        ui.heading("BiliMusic");
        ui.label("Rust + egui 重写骨架 · 页面仅使用 egui 默认工具风组件");
        ui.add_space(4.0);
        ui.separator();

        ui.group(|ui| {
            ui.strong("搜索歌曲");
            ui.horizontal(|ui| {
                let resp = ui.add(
                    egui::TextEdit::singleline(&mut self.home_query)
                        .hint_text("歌名 / UP 主")
                        .desired_width(240.0),
                );
                let enter = resp.lost_focus() && ui.input(|i| i.key_pressed(egui::Key::Enter));
                if ui.button("搜索").clicked() || enter {
                    self.query = self.home_query.trim().to_string();
                    self.page = Page::Search;
                    self.start_search(ctx);
                }
            });
            ui.label(egui::RichText::new("初始不预载播放队列；榜单只在点击按钮时加载。").weak().small());
        });
        ui.add_space(6.0);

        ui.group(|ui| {
            ui.horizontal(|ui| {
                ui.strong("音乐区榜单");
                if ui.button("加载音乐区榜单").clicked() {
                    self.load_ranking(ctx);
                }
                if self.ranking_loading {
                    ui.spinner();
                }
            });
            if !self.ranking_status.is_empty() {
                ui.label(egui::RichText::new(&self.ranking_status).weak());
            }
            let tracks = self.ranking_results.clone();
            let mut play_idx = None;
            for (i, track) in tracks.iter().enumerate() {
                ui.separator();
                ui.horizontal_wrapped(|ui| {
                    ui.label(egui::RichText::new(format!("{:02}", i + 1)).monospace().weak());
                    ui.label(egui::RichText::new(&track.title).strong());
                    ui.label(egui::RichText::new(&track.artist).weak());
                    ui.label(format!("[{}]", track.duration_text()));
                    if ui.button("播放").clicked() {
                        play_idx = Some(i);
                    }
                });
            }
            if let Some(i) = play_idx {
                if let Some(track) = tracks.get(i).cloned() {
                    self.play_track(track, ctx);
                }
            }
        });
        ui.add_space(6.0);

        ui.group(|ui| {
            ui.strong("当前状态");
            ui.label(format!("播放列表：{} 首", self.tracks.len()));
            match self.current_track() {
                Some(t) => ui.label(format!("当前曲目：{} - {}", t.title, t.artist)),
                None => ui.label("当前曲目：无"),
            };
            match &self.account {
                Some(acc) if acc.is_login => ui.label(format!("B 站账号：{}（UID {}）", acc.uname, acc.mid)),
                _ if self.account_loading => ui.label("B 站账号：检查中…"),
                _ => ui.label("B 站账号：未登录"),
            };
            if let Some(cache) = &self.cache {
                ui.label(format!(
                    "自动缓存：{} · 已用 {}（{} 个文件）",
                    if self.prefs.auto_cache { "开" } else { "关" },
                    format_bytes(cache.total_bytes()),
                    cache.count()
                ));
            }
            if !self.account_error.is_empty() {
                ui.colored_label(egui::Color32::from_rgb(240, 160, 100), &self.account_error);
            }
        });
    }

    fn ui_search(&mut self, ui: &mut egui::Ui, ctx: &egui::Context) {
        ui.heading("搜索");
        ui.horizontal(|ui| {
            let resp = ui.add(
                egui::TextEdit::singleline(&mut self.query)
                    .hint_text("歌名 / UP 主 / BV 号")
                    .desired_width(260.0),
            );
            let enter = resp.lost_focus() && ui.input(|i| i.key_pressed(egui::Key::Enter));
            if ui.button("搜索").clicked() || enter {
                self.start_search(ctx);
            }
            if self.search_loading {
                ui.spinner();
            }
        });
        if !self.search_status.is_empty() {
            ui.label(egui::RichText::new(&self.search_status).weak());
        }
        ui.separator();
        let tracks = self.search_results.clone();
        let mut play_idx = None;
        let mut like_idx = None;
        for (i, track) in tracks.iter().enumerate() {
            ui.horizontal_wrapped(|ui| {
                ui.label(egui::RichText::new(format!("{:02}", i + 1)).monospace().weak());
                ui.label(egui::RichText::new(&track.title).strong());
            });
            ui.horizontal_wrapped(|ui| {
                ui.label(egui::RichText::new(&track.artist).weak());
                ui.label(egui::RichText::new(format!("[{}]", track.duration_text())).weak());
                if ui.button("播放").clicked() {
                    play_idx = Some(i);
                }
                let liked = self.is_liked(&track.bvid);
                if ui.button(if liked { "已喜欢" } else { "喜欢" }).clicked() {
                    like_idx = Some(i);
                }
            });
            ui.separator();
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
            ui.heading("播放");
            ui.label("播放列表为空。请先在「搜索」或首页「音乐区榜单」选择一首歌曲。");
            return;
        };

        ui.heading(&track.title);
        ui.horizontal_wrapped(|ui| {
            ui.label(egui::RichText::new(&track.artist).weak());
            ui.separator();
            ui.label(format!("BV {}", track.bvid));
            ui.separator();
            ui.label(format!("时长 {}", track.duration_text()));
        });
        ui.horizontal(|ui| {
            let liked = self.is_liked(&track.bvid);
            if ui.button(if liked { "♥ 已喜欢" } else { "♡ 喜欢" }).clicked() {
                self.toggle_like(&track.bvid);
            }
            let label = if self.playback.is_playing() { "暂停" } else { "播放" };
            if ui.button(label).clicked() {
                self.toggle_play(ctx);
            }
            if ui.button("打开播放列表").clicked() {
                self.page = Page::Playlist;
            }
        });

        let dur = self.playback.duration().max(0.0);
        let mut pos = self.playback.position().min(dur);
        ui.horizontal(|ui| {
            ui.label(format_secs(pos));
            if dur > 0.0 {
                let width = (ui.available_width() - 54.0).max(120.0);
                let resp = ui.add_sized(
                    [width, 24.0],
                    egui::Slider::new(&mut pos, 0.0..=dur)
                        .show_value(false)
                        .trailing_fill(true),
                );
                if resp.changed() {
                    self.playback.seek(pos);
                }
            }
            ui.label(format_secs(dur));
        });

        ui.add_space(4.0);
        ui.group(|ui| {
            ui.strong("音频");
            if !self.audio_status.is_empty() {
                ui.label(&self.audio_status);
            }
            if let Some(res) = &self.resolved {
                ui.label(
                    egui::RichText::new(format!(
                        "cid {} · {} 条音频流 · 当前偏好 {} kbps",
                        res.cid,
                        res.streams.len(),
                        self.prefs.quality_kbps
                    ))
                    .weak()
                    .small(),
                );
            }
            ui.label(
                egui::RichText::new(playback_engine_note())
                    .weak()
                    .small(),
            );
        });

        ui.add_space(4.0);
        ui.group(|ui| {
            ui.horizontal(|ui| {
                ui.strong("歌词");
                if let Some(lyrics) = &self.lyrics {
                    ui.label(egui::RichText::new(lyric_status_text(lyrics)).weak().small());
                }
            });
            if let Some(lyrics) = &self.lyrics {
                let meta = &lyrics.meta;
                let detail = match lyrics.source {
                    LyricSource::Bili => format!(
                        "来源：B站字幕 · 轨道 {} · 字幕 {} 条{} · 末句 {} · 已校验 bvid/cid 归属（同视频字幕）",
                        if meta.lang.is_empty() { "无" } else { meta.lang.as_str() },
                        lyrics.line_count(),
                        if meta.is_ai() { "（平台 AI 字幕）" } else { "" },
                        format_secs(meta.sub_last_ms as f64 / 1000.0),
                    ),
                    LyricSource::Qq => format!(
                        "来源：QQ歌词库 · 字幕 {} 条 · 末句 {}",
                        lyrics.line_count(),
                        format_secs(meta.sub_last_ms as f64 / 1000.0),
                    ),
                    LyricSource::None => format!(
                        "来源：无 · 未获取到同视频 B 站字幕（{}）",
                        if meta.reason.is_empty() { "无可用字幕" } else { meta.reason.as_str() }
                    ),
                };
                ui.label(egui::RichText::new(detail).weak().small());
            } else if !self.lyrics_status.is_empty() {
                ui.label(&self.lyrics_status);
            }
            ui.separator();
            let position_ms = (self.playback.position() * 1000.0) as u64;
            let lyrics = self.lyrics.clone();
            let current_idx = lyrics.as_ref().and_then(|l| l.current_index(position_ms));
            let accent = ui.visuals().hyperlink_color;
            let weak = ui.visuals().weak_text_color();
            egui::ScrollArea::vertical()
                .auto_shrink([false, false])
                .max_height(300.0)
                .show(ui, |ui| {
                    match lyrics.as_ref().and_then(|l| l.lines.as_ref()) {
                        Some(lines) if !lines.is_empty() => {
                            for (i, line) in lines.iter().enumerate() {
                                let stamp = format_secs(line.t as f64 / 1000.0);
                                let text = format!("{stamp}  {}", line.s);
                                let rich = if Some(i) == current_idx {
                                    egui::RichText::new(text).strong().color(accent)
                                } else {
                                    egui::RichText::new(text).color(weak)
                                };
                                ui.label(rich);
                            }
                        }
                        _ => {
                            ui.label("暂无歌词（同视频无可用字幕，或尚未解析完成）");
                        }
                    }
                });
        });
    }

    fn ui_playlist(&mut self, ui: &mut egui::Ui, ctx: &egui::Context) {
        ui.heading("播放列表");
        ui.label(
            egui::RichText::new(format!(
                "共 {} 首 · 初始不预载队列，选择歌曲后才加入",
                self.tracks.len()
            ))
            .weak(),
        );
        ui.separator();
        if self.tracks.is_empty() {
            ui.label("播放列表为空。");
            return;
        }
        let tracks = self.tracks.clone();
        let mut play_idx = None;
        let mut remove_idx = None;
        for (i, track) in tracks.iter().enumerate() {
            let playing = self.current == Some(i);
            ui.horizontal_wrapped(|ui| {
                let marker = if playing { "▶" } else { "  " };
                ui.label(egui::RichText::new(format!("{marker} {:02}", i + 1)).monospace());
                ui.label(egui::RichText::new(&track.title).strong());
                ui.label(egui::RichText::new(&track.artist).weak());
                ui.label(format!("[{}]", track.duration_text()));
                if ui.button("播放").clicked() {
                    play_idx = Some(i);
                }
                if ui.button("移除").clicked() {
                    remove_idx = Some(i);
                }
            });
            ui.separator();
        }
        if let Some(i) = play_idx {
            self.select_playlist(i, ctx);
        }
        if let Some(i) = remove_idx {
            self.remove_from_playlist(i);
        }
    }

    fn ui_favorites(&mut self, ui: &mut egui::Ui, ctx: &egui::Context) {
        ui.heading("B站收藏夹");
        let logged_in = self
            .account
            .as_ref()
            .map(|a| a.is_login && a.mid != 0)
            .unwrap_or(false);
        if !logged_in {
            ui.label(if self.account_loading {
                "正在检查登录状态…"
            } else {
                "登录 B 站账号后可浏览收藏夹。"
            });
            if ui.button("去登录").clicked() {
                self.page = Page::Login;
            }
            return;
        }
        if self.folders.is_none() && !self.folders_loading {
            self.load_folders(ctx);
        }
        if let Some(folders) = &self.folders {
            if folders.is_empty() {
                ui.label("没有找到收藏夹（或加载失败）。");
            } else {
                ui.label(egui::RichText::new("选择收藏夹：").weak());
                let folders = folders.clone();
                let mut picked = None;
                for folder in &folders {
                    let selected = self.fav_folder.as_ref().map(|f| f.id) == Some(folder.id);
                    let label = format!("{}（{} 个视频{}）", folder.title, folder.media_count, if folder.private { " · 私密" } else { "" });
                    if ui.selectable_label(selected, label).clicked() {
                        picked = Some(folder.clone());
                    }
                }
                if let Some(folder) = picked {
                    self.fav_folder = Some(folder.clone());
                    self.fav_songs.clear();
                    self.fav_has_more = false;
                    self.fav_page = 1;
                    self.load_fav_songs(folder.id, 1, false, ctx);
                }
            }
        } else if self.folders_loading {
            ui.horizontal(|ui| {
                ui.spinner();
                ui.label("正在加载收藏夹…");
            });
        }
        if !self.fav_status.is_empty() {
            ui.label(egui::RichText::new(&self.fav_status).weak());
        }
        ui.separator();

        let songs = self.fav_songs.clone();
        let mut play_idx = None;
        for (i, track) in songs.iter().enumerate() {
            ui.horizontal_wrapped(|ui| {
                ui.label(egui::RichText::new(format!("{:02}", i + 1)).monospace().weak());
                ui.label(egui::RichText::new(&track.title).strong());
                ui.label(egui::RichText::new(&track.artist).weak());
                ui.label(format!("[{}]", track.duration_text()));
                if ui.button("播放").clicked() {
                    play_idx = Some(i);
                }
            });
            ui.separator();
        }
        if let Some(i) = play_idx {
            if let Some(track) = songs.get(i).cloned() {
                self.play_track(track, ctx);
            }
        }
        if self.fav_has_more {
            let folder_id = self.fav_folder.as_ref().map(|f| f.id).unwrap_or(0);
            if ui.button("加载更多").clicked() && folder_id != 0 {
                self.load_fav_songs(folder_id, self.fav_page + 1, true, ctx);
            }
        }
        if let Some(folder) = &self.fav_folder {
            ui.label(
                egui::RichText::new(format!(
                    "当前收藏夹：{}（共 {} 首）",
                    folder.title, self.fav_total
                ))
                .weak()
                .small(),
            );
        }
    }

    fn ui_login(&mut self, ui: &mut egui::Ui, ctx: &egui::Context) {
        ui.heading("B站扫码登录");
        let account = self.account.clone().unwrap_or_default();
        if account.is_login {
            ui.group(|ui| {
                ui.label(format!("已登录：{}", account.uname));
                ui.label(format!("UID：{}", account.mid));
            });
            if ui.button("退出登录").clicked() {
                self.logout(ctx);
            }
            return;
        }
        ui.label("使用 B站 App 扫码，在手机上确认后自动完成登录。");
        ui.add_space(4.0);
        if self.qr_loading {
            ui.horizontal(|ui| {
                ui.spinner();
                ui.label("正在生成二维码…");
            });
        }
        if let Some(tex) = &self.qr_texture {
            ui.vertical_centered(|ui| {
                ui.add(egui::Image::new(egui::load::SizedTexture::new(
                    tex.id(),
                    egui::vec2(220.0, 220.0),
                )));
            });
        }
        if !self.qr_status.is_empty() {
            ui.label(&self.qr_status);
        }
        ui.horizontal(|ui| {
            let label = if self.qr.is_some() { "刷新二维码" } else { "生成登录二维码" };
            if ui.button(label).clicked() {
                self.start_qr_login(ctx);
            }
            if self.qr_polling {
                ui.spinner();
                ui.label("等待扫码确认…");
            }
        });
        if !self.account_error.is_empty() {
            ui.colored_label(egui::Color32::from_rgb(240, 160, 100), &self.account_error);
        }
    }

    fn ui_account(&mut self, ui: &mut egui::Ui, ctx: &egui::Context) {
        ui.heading("我的账号");
        let account = self.account.clone().unwrap_or_default();
        ui.group(|ui| {
            if account.is_login {
                ui.label(egui::RichText::new(&account.uname).heading());
                ui.label(format!("UID {}", account.mid));
                if !account.face.is_empty() {
                    ui.label(egui::RichText::new(&account.face).weak().small());
                }
            } else if self.account_loading {
                ui.label("正在检查登录状态…");
            } else {
                ui.label("未登录");
            }
        });
        if !self.account_error.is_empty() {
            ui.colored_label(egui::Color32::from_rgb(240, 160, 100), &self.account_error);
        }
        ui.horizontal(|ui| {
            if account.is_login {
                if ui.button("B站收藏夹").clicked() {
                    self.page = Page::Favorites;
                }
                if ui.button("退出登录").clicked() {
                    self.logout(ctx);
                }
            } else if ui.button("登录 B 站账号").clicked() {
                self.page = Page::Login;
            }
        });
    }

    fn ui_settings(&mut self, ui: &mut egui::Ui) {
        ui.heading("设置");
        ui.label(egui::RichText::new("仅迁移原系统已有玩法；界面为 egui 默认工具风。").weak());
        ui.separator();
        let mut changed = false;

        ui.group(|ui| {
            ui.strong("声场均衡");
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
            egui::ComboBox::from_label("均衡预设")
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

            if ui
                .add(egui::Slider::new(&mut self.prefs.fx.boost_db, 0..=10).text("音量增强 (dB)"))
                .changed()
            {
                changed = true;
            }
            let gains = if self.prefs.fx.eq_bands == [0; 10] {
                preset_gain_list(&self.prefs.fx.eq_preset)
            } else {
                self.prefs.fx.eq_bands
            };
            ui.label(
                egui::RichText::new(format!(
                    "10 段均衡：{} · 前置余量 {:.1} dB · 响度目标 {:.0} dBFS RMS · 限幅阈值 {:.1} dB",
                    gains.iter().map(i32::to_string).collect::<Vec<_>>().join(" / "),
                    preamp_db(&gains, self.prefs.fx.fx_enabled),
                    LOUDNESS_TARGET_DB,
                    limiter_threshold_db(
                        self.prefs.fx.fx_enabled,
                        self.prefs.fx.boost_db,
                        &gains,
                        self.prefs.fx.loudness_leveling,
                    )
                ))
                .weak()
                .small(),
            );
            ui.label(
                egui::RichText::new(
                    "自动响度均衡会在约 2 秒有效声音后锁定整首固定补偿；桌面骨架暂未接入音频分析帧。",
                )
                .weak()
                .small(),
            );
            if ui.button("恢复默认").clicked() {
                self.prefs.fx.reset_all();
                changed = true;
            }
        });
        ui.add_space(6.0);

        ui.group(|ui| {
            ui.strong("自动缓存");
            changed |= ui.checkbox(&mut self.prefs.auto_cache, "开启自动缓存").changed();
            let old_limit = self.prefs.cache_limit_mb;
            let mut limit = old_limit;
            let label = cache_limit_label(limit);
            egui::ComboBox::from_label("缓存上限")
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
                ui.label(egui::RichText::new(cache.dir().display().to_string()).weak().small());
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
                ui.label(egui::RichText::new(&self.cache_status).weak().small());
            }
        });
        ui.add_space(6.0);

        ui.group(|ui| {
            ui.strong("界面与数据");
            ui.label(format!("版本：v{}", env!("CARGO_PKG_VERSION")));
            ui.label(format!("数据目录：{}", self.data_dir.display()));
            ui.label(format!("偏好文件：{}", self.prefs_path.display()));
            ui.label("歌词规则：同视频 B 站字幕优先，平台 AI 中文字幕优先；不做内容不匹配回退。");
            if !self.prefs_status.is_empty() {
                ui.label(egui::RichText::new(&self.prefs_status).weak().small());
            }
        });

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

        egui::Panel::top("top_panel").show(ui, |ui| {
            self.ui_top(ui);
        });
        egui::Panel::bottom("player_bar").show(ui, |ui| {
            self.ui_bottom(ui, &ctx);
        });
        egui::CentralPanel::default().show(ui, |ui| {
            egui::ScrollArea::vertical()
                .auto_shrink([false, false])
                .show(ui, |ui| match self.page {
                    Page::Home => self.ui_home(ui, &ctx),
                    Page::Search => self.ui_search(ui, &ctx),
                    Page::Player => self.ui_player(ui, &ctx),
                    Page::Playlist => self.ui_playlist(ui, &ctx),
                    Page::Favorites => self.ui_favorites(ui, &ctx),
                    Page::Login => self.ui_login(ui, &ctx),
                    Page::Account => self.ui_account(ui, &ctx),
                    Page::Settings => self.ui_settings(ui),
                });
        });
    }
}

/* ================= 辅助函数 ================= */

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
