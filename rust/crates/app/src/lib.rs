//! BiliMusic egui 界面库。
//!
//! 第一版为桌面预览骨架：使用 egui 默认工具风组件，不绘制自定义皮肤。
//! 真实音频后端将在 Android 媒体桥（Media3 / MediaSession）接入后替换桌面模拟时钟。

pub mod app;
pub mod fonts;

pub use app::BiliMusicApp;
pub use fonts::configure_fonts;

/// 启动桌面预览窗口（Android 壳后续通过 eframe Android 后端复用同一 `BiliMusicApp`）。
pub fn run_desktop() -> eframe::Result {
    let options = eframe::NativeOptions {
        viewport: eframe::egui::ViewportBuilder::default()
            .with_inner_size([440.0, 780.0])
            .with_min_inner_size([360.0, 600.0])
            .with_title("BiliMusic · egui"),
        ..Default::default()
    };
    eframe::run_native(
        "BiliMusic",
        options,
        Box::new(|cc| Ok(Box::new(BiliMusicApp::new(cc)))),
    )
}
