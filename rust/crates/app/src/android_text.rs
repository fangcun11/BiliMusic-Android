//! Android 原生输入框桥：winit 0.30 Android 没有 InputConnection，egui TextEdit 收不到软键盘文字；
//! 点击界面上的搜索框后弹出 Java `TextInputBridge` 的原生 Dialog+EditText，实时回传文字。

use std::sync::{Mutex, OnceLock};

use eframe::egui;
use jni::objects::{JClass, JString};
use jni::{JNIEnv, JavaVM};

const TEXT_BRIDGE_CLASS: &str = "com/hanversion/bilimusic/rust/TextInputBridge";

static JVM: OnceLock<JavaVM> = OnceLock::new();
static UI_CTX: OnceLock<egui::Context> = OnceLock::new();
static EVENTS: OnceLock<Mutex<TextEvents>> = OnceLock::new();

#[derive(Default)]
struct TextEvents {
    latest: Option<String>,
    submitted: Option<String>,
    closed: bool,
}

pub enum TextEvent {
    Changed(String),
    Submitted(String),
    Closed,
}

fn events() -> &'static Mutex<TextEvents> {
    EVENTS.get_or_init(|| Mutex::new(TextEvents::default()))
}

/// 在 android_main 启动时登记 JavaVM（与 AudioBridge 共用同一个进程 VM）。
pub fn init_from_android_app(app: &winit::platform::android::activity::AndroidApp) {
    match unsafe { JavaVM::from_raw(app.vm_as_ptr().cast()) } {
        Ok(vm) => {
            let _ = JVM.set(vm);
        }
        Err(err) => log::error!("text bridge 获取 JavaVM 失败：{err}"),
    }
}

pub fn set_ui_context(ctx: egui::Context) {
    let _ = UI_CTX.set(ctx);
}

fn request_repaint() {
    if let Some(ctx) = UI_CTX.get() {
        ctx.request_repaint();
    }
}

fn with_env<R>(f: impl FnOnce(&mut JNIEnv<'_>) -> jni::errors::Result<R>) -> Option<R> {
    let vm = JVM.get()?;
    let mut guard = match vm.attach_current_thread() {
        Ok(g) => g,
        Err(err) => {
            log::warn!("text bridge attach JVM 失败：{err}");
            return None;
        }
    };
    match guard.with_local_frame(16, |env| f(env)) {
        Ok(v) => Some(v),
        Err(err) => {
            log::warn!("text bridge JNI 调用失败：{err}");
            let _ = guard.exception_clear();
            None
        }
    }
}

pub fn open(initial: &str, hint: &str, title: &str) {
    let ok = with_env(|env| {
        let initial = env.new_string(initial)?;
        let hint = env.new_string(hint)?;
        let title = env.new_string(title)?;
        env.call_static_method(
            TEXT_BRIDGE_CLASS,
            "open",
            "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)V",
            &[
                jni::objects::JValue::Object(&initial),
                jni::objects::JValue::Object(&hint),
                jni::objects::JValue::Object(&title),
            ],
        )
        .map(|_| ())
    });
    if ok.is_none() {
        log::warn!("TextInputBridge.open 调用失败");
    }
}

pub fn hide() {
    let _ = with_env(|env| {
        env.call_static_method(TEXT_BRIDGE_CLASS, "hide", "()V", &[])
            .map(|_| ())
    });
}

pub fn take_event() -> Option<TextEvent> {
    let mut guard = events().lock().ok()?;
    if let Some(text) = guard.submitted.take() {
        guard.latest = None;
        guard.closed = false;
        return Some(TextEvent::Submitted(text));
    }
    if let Some(text) = guard.latest.take() {
        return Some(TextEvent::Changed(text));
    }
    if guard.closed {
        guard.closed = false;
        return Some(TextEvent::Closed);
    }
    None
}

fn jstring_to_string(env: &mut JNIEnv<'_>, value: &JString<'_>) -> String {
    match env.get_string(value) {
        Ok(s) => s.into(),
        Err(_) => String::new(),
    }
}

#[no_mangle]
pub extern "system" fn Java_com_hanversion_bilimusic_rust_TextInputBridge_nativeOnTextChanged<'local>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    text: JString<'local>,
) {
    let text = jstring_to_string(&mut env, &text);
    if let Ok(mut guard) = events().lock() {
        guard.latest = Some(text);
    }
    request_repaint();
}

#[no_mangle]
pub extern "system" fn Java_com_hanversion_bilimusic_rust_TextInputBridge_nativeOnSubmitted<'local>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    text: JString<'local>,
) {
    let text = jstring_to_string(&mut env, &text);
    if let Ok(mut guard) = events().lock() {
        guard.submitted = Some(text);
        guard.latest = None;
    }
    request_repaint();
}

#[no_mangle]
pub extern "system" fn Java_com_hanversion_bilimusic_rust_TextInputBridge_nativeOnClosed<'local>(
    _env: JNIEnv<'local>,
    _class: JClass<'local>,
) {
    if let Ok(mut guard) = events().lock() {
        guard.closed = true;
    }
    request_repaint();
}
