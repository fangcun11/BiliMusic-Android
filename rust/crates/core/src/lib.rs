//! BiliMusic 纯 Rust 核心库。
//!
//! 该 crate 不依赖任何 UI 或 Android API，负责：
//! - B 站搜索 / 榜单 / 音频流解析 / 字幕歌词 / 扫码登录 / 收藏夹接口
//! - WBI 签名
//! - 自动缓存与 LRU 淘汰
//! - 本地偏好与声场均衡纯逻辑

pub mod audio_fx;
pub mod cache;
pub mod client;
pub mod lyrics;
pub mod model;
pub mod prefs;
pub mod text;
pub mod wbi;

pub use client::{BiliClient, BiliError};
pub use model::*;
