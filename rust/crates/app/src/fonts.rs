use std::sync::Arc;

use eframe::egui;

/// 注册内置中文字体，保证 Android/桌面都不出现豆腐块。
pub fn configure_fonts(ctx: &egui::Context) {
    let mut fonts = egui::FontDefinitions::default();
    let cjk = egui::FontData::from_static(include_bytes!("../assets/DroidSansFallbackFull.ttf"));
    fonts
        .font_data
        .insert("droid_cjk".to_owned(), Arc::new(cjk));
    for family in [egui::FontFamily::Proportional, egui::FontFamily::Monospace] {
        fonts
            .families
            .entry(family)
            .or_default()
            .push("droid_cjk".to_owned());
    }
    ctx.set_fonts(fonts);

    // 返璞归真：使用 egui 默认深色工具风，不叠加自定义皮肤/纹理。
    ctx.set_theme(egui::Theme::Dark);
    // 移动端优先的默认工具风：只调整间距与字号，不叠加自定义皮肤。
    ctx.all_styles_mut(|style| {
        style.spacing.item_spacing = egui::vec2(10.0, 10.0);
        style.spacing.button_padding = egui::vec2(12.0, 8.0);
        style.spacing.interact_size = egui::vec2(44.0, 44.0);
        style.spacing.slider_width = 200.0;
        style.spacing.slider_rail_height = 4.0;
        style.text_styles.insert(
            egui::TextStyle::Heading,
            egui::FontId::new(22.0, egui::FontFamily::Proportional),
        );
        style.text_styles.insert(
            egui::TextStyle::Body,
            egui::FontId::new(15.0, egui::FontFamily::Proportional),
        );
        style.text_styles.insert(
            egui::TextStyle::Button,
            egui::FontId::new(15.0, egui::FontFamily::Proportional),
        );
        style.text_styles.insert(
            egui::TextStyle::Small,
            egui::FontId::new(12.0, egui::FontFamily::Proportional),
        );
    });
}
