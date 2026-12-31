//! BiliMusic Android 启动壳：NativeActivity 加载 `libmain.so` 后进入同一套 egui 界面。

#[cfg(target_os = "android")]
mod android {
    use winit::platform::android::activity::AndroidApp;

    #[no_mangle]
    #[allow(improper_ctypes_definitions)]
    pub extern "C" fn android_main(app: AndroidApp) {
        android_logger::init_once(
            android_logger::Config::default()
                .with_max_level(log::LevelFilter::Info)
                .with_tag("BiliMusicRust"),
        );
        log::info!("android_main 启动");
        if let Err(err) = bilimusic_app::run_android(app) {
            log::error!("BiliMusic Android 启动失败：{err}");
        }
    }
}
