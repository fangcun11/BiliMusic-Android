//! Android JNI 桥：Rust 界面调用 Java `AudioBridge`（Media3 ExoPlayer 服务），
//! 并接收服务/通知栏发回的命令回调。

use std::collections::VecDeque;
use std::sync::{Mutex, OnceLock};

use eframe::egui;
use jni::objects::{JClass, JObject, JString, JValue};
use jni::sys::jobject;
use jni::{JNIEnv, JavaVM};
use log::{warn, error};
use winit::platform::android::activity::AndroidApp;

const BRIDGE_CLASS: &str = "com/hanversion/bilimusic/rust/AudioBridge";
const BRIDGE_CLASS_DOT: &str = "com.hanversion.bilimusic.rust.AudioBridge";

static JVM: OnceLock<JavaVM> = OnceLock::new();
static UI_CTX: OnceLock<egui::Context> = OnceLock::new();
static COMMANDS: OnceLock<Mutex<VecDeque<String>>> = OnceLock::new();

fn commands() -> &'static Mutex<VecDeque<String>> {
    COMMANDS.get_or_init(|| Mutex::new(VecDeque::new()))
}

fn with_env<R>(f: impl FnOnce(&mut JNIEnv<'_>) -> jni::errors::Result<R>) -> Option<R> {
    let vm = JVM.get()?;
    let mut guard = match vm.attach_current_thread() {
        Ok(g) => g,
        Err(err) => {
            warn!("attach JVM 线程失败：{err}");
            return None;
        }
    };
    // 用局部引用帧包住每次调用，避免字符串/对象引用在 UI 线程的 JNI 表里累积。
    match guard.with_local_frame(32, |env| f(env)) {
        Ok(v) => Some(v),
        Err(err) => {
            warn!("JNI 调用失败：{err}");
            let _ = guard.exception_clear();
            None
        }
    }
}

/// 在 android_main 启动时登记 JavaVM 并把 Activity 交给 Java 侧初始化。
pub fn init_from_android_app(app: &AndroidApp) {
    let vm = match unsafe { JavaVM::from_raw(app.vm_as_ptr().cast()) } {
        Ok(vm) => vm,
        Err(err) => {
            error!("获取 JavaVM 失败：{err}");
            return;
        }
    };
    let _ = JVM.set(vm);
    let raw_activity = app.activity_as_ptr() as jobject;
    let ok = with_env(|env| {
        // Activity 是 JVM 持有的全局引用，这里只借用，不删除。
        let activity = unsafe { JObject::from_raw(raw_activity) };
        env.call_static_method(
            BRIDGE_CLASS,
            "init",
            "(Landroid/content/Context;)V",
            &[JValue::Object(&activity)],
        )
        .map(|_| ())
    });
    match ok {
        Some(()) => log::info!("AudioBridge.init 完成"),
        None => error!("AudioBridge.init 失败，Android 媒体桥不可用"),
    }
}

/// 记录 egui 上下文，供媒体服务/通知栏回调时唤醒重绘。
pub fn set_ui_context(ctx: egui::Context) {
    let _ = UI_CTX.set(ctx);
}

fn push_command(cmd: String) {
    if let Ok(mut q) = commands().lock() {
        q.push_back(cmd);
    }
    if let Some(ctx) = UI_CTX.get() {
        ctx.request_repaint();
    }
}

pub fn take_commands() -> Vec<String> {
    let Ok(mut q) = commands().lock() else {
        return Vec::new();
    };
    q.drain(..).collect()
}

/// Java `AudioBridge.nativeOnMediaCommand(String)` 的 JNI 实现。
#[no_mangle]
pub extern "system" fn Java_com_hanversion_bilimusic_rust_AudioBridge_nativeOnMediaCommand<'local>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    command: JString<'local>,
) {
    let cmd: String = match env.get_string(&command) {
        Ok(s) => s.into(),
        Err(_) => return,
    };
    push_command(cmd);
}

pub fn prepare(title: &str, artist: &str, cover_url: &str, url: &str, cookie: &str) {
    let result = with_env(|env| {
        let title = env.new_string(title)?;
        let artist = env.new_string(artist)?;
        let cover = env.new_string(cover_url)?;
        let url = env.new_string(url)?;
        let cookie = env.new_string(cookie)?;
        env.call_static_method(
            BRIDGE_CLASS,
            "prepare",
            "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)V",
            &[
                JValue::Object(&title),
                JValue::Object(&artist),
                JValue::Object(&cover),
                JValue::Object(&url),
                JValue::Object(&cookie),
            ],
        )
        .map(|_| ())
    });
    if result.is_none() {
        warn!("AudioBridge.prepare 调用失败");
    }
}

fn simple_void(method: &str, sig: &str) {
    let _ = with_env(|env| env.call_static_method(BRIDGE_CLASS, method, sig, &[]).map(|_| ()));
}

pub fn play() {
    simple_void("play", "()V");
}

pub fn pause() {
    simple_void("pause", "()V");
}

pub fn stop() {
    simple_void("stop", "()V");
}

pub fn seek_to(ms: i64) {
    let _ = with_env(|env| {
        env.call_static_method(BRIDGE_CLASS, "seekTo", "(J)V", &[JValue::Long(ms)])
            .map(|_| ())
    });
}

pub fn position_ms() -> i64 {
    with_env(|env| {
        env.call_static_method(BRIDGE_CLASS, "positionMs", "()J", &[])?
            .j()
    })
    .unwrap_or(0)
}

pub fn duration_ms() -> i64 {
    with_env(|env| {
        env.call_static_method(BRIDGE_CLASS, "durationMs", "()J", &[])?
            .j()
    })
    .unwrap_or(0)
}

pub fn is_playing() -> bool {
    with_env(|env| {
        env.call_static_method(BRIDGE_CLASS, "isPlaying", "()Z", &[])?
            .z()
    })
    .unwrap_or(false)
}

/// 调试用：确认桥类在 JVM 中可见。
pub fn probe_class() -> bool {
    with_env(|env| env.find_class(BRIDGE_CLASS).map(|_| true)).unwrap_or(false)
}

/// 预留：调试时输出类名。
pub fn class_name() -> &'static str {
    BRIDGE_CLASS_DOT
}
