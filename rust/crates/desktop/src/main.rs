fn main() {
    if let Err(err) = bilimusic_app::run_desktop() {
        eprintln!("BiliMusic 启动失败：{err}");
        std::process::exit(1);
    }
}
