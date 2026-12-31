package com.hanversion.bilimusic.rust;

import android.app.Activity;
import android.app.Dialog;
import android.content.Context;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.lang.ref.WeakReference;

/**
 * Rust + egui 原生壳的文字输入桥。
 *
 * winit 0.30 的 Android 后端没有实现 InputConnection，软键盘的消息无法进入 egui 的 TextEdit；
 * 这里用原生 Dialog + EditText 承接输入：点击 Rust 界面上的输入框后弹出原生输入框，
 * 实时把文字通过 JNI 回传给 Rust，按键盘“搜索/完成”提交，取消则关闭。
 */
public final class TextInputBridge {

    private static final String TAG = "BiliMusicTextInput";

    private static WeakReference<Activity> activityRef;
    private static Session current;

    private static native void nativeOnTextChanged(String text);

    private static native void nativeOnSubmitted(String text);

    private static native void nativeOnClosed();

    private TextInputBridge() {}

    public static void init(Activity activity) {
        activityRef = new WeakReference<>(activity);
    }

    /** Rust 调用：弹出输入框。可在 android_main 线程调用。 */
    public static void open(String initial, String hint, String title) {
        Activity activity = activityRef == null ? null : activityRef.get();
        if (activity == null) {
            Log.w(TAG, "open ignored: no activity");
            return;
        }
        activity.runOnUiThread(() -> show(activity, initial, hint, title));
    }

    /** Rust 调用：关闭输入框且不再回报 closed 事件。 */
    public static void hide() {
        Activity activity = activityRef == null ? null : activityRef.get();
        if (activity == null) return;
        activity.runOnUiThread(() -> {
            Session s = current;
            current = null;
            if (s != null) {
                s.suppressed = true;
                try {
                    s.dialog.dismiss();
                } catch (Throwable ignored) {}
            }
        });
    }

    private static float dp(Context ctx, float value) {
        return value * ctx.getResources().getDisplayMetrics().density;
    }

    private static void show(Activity activity, String initial, String hint, String title) {
        Session old = current;
        current = null;
        if (old != null) {
            old.suppressed = true;
            try {
                old.dialog.dismiss();
            } catch (Throwable ignored) {}
        }

        Dialog dialog = new Dialog(activity);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);

        LinearLayout root = new LinearLayout(activity);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding((int) dp(activity, 18), (int) dp(activity, 14),
                (int) dp(activity, 18), (int) dp(activity, 14));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.rgb(32, 35, 39));
        bg.setCornerRadius(dp(activity, 16));
        root.setBackground(bg);

        TextView label = new TextView(activity);
        label.setText(title == null || title.isEmpty() ? "输入" : title);
        label.setTextColor(Color.rgb(154, 160, 166));
        label.setTextSize(13);
        root.addView(label, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        EditText edit = new EditText(activity);
        edit.setSingleLine(true);
        edit.setInputType(InputType.TYPE_CLASS_TEXT);
        edit.setImeOptions(EditorInfo.IME_ACTION_SEARCH | EditorInfo.IME_FLAG_NO_EXTRACT_UI);
        edit.setTextSize(17);
        edit.setTextColor(Color.rgb(235, 237, 240));
        edit.setHintTextColor(Color.rgb(130, 136, 143));
        edit.setHint(hint == null ? "" : hint);
        edit.setSelectAllOnFocus(false);
        edit.setShowSoftInputOnFocus(true);
        edit.setPadding((int) dp(activity, 12), (int) dp(activity, 10),
                (int) dp(activity, 12), (int) dp(activity, 10));
        GradientDrawable fieldBg = new GradientDrawable();
        fieldBg.setColor(Color.rgb(20, 22, 25));
        fieldBg.setCornerRadius(dp(activity, 10));
        fieldBg.setStroke((int) dp(activity, 1), Color.rgb(58, 63, 70));
        edit.setBackground(fieldBg);
        LinearLayout.LayoutParams editLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        editLp.topMargin = (int) dp(activity, 10);
        root.addView(edit, editLp);

        if (initial != null && !initial.isEmpty()) {
            edit.setText(initial);
            edit.setSelection(initial.length());
        }

        dialog.setContentView(root);
        Window window = dialog.getWindow();
        if (window != null) {
            window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
            DisplayMetrics dm = activity.getResources().getDisplayMetrics();
            int width = Math.min(dm.widthPixels - (int) dp(activity, 28), (int) dp(activity, 460));
            window.setLayout(width, WindowManager.LayoutParams.WRAP_CONTENT);
            window.setGravity(Gravity.TOP | Gravity.CENTER_HORIZONTAL);
            WindowManager.LayoutParams lp = window.getAttributes();
            lp.y = (int) dp(activity, 96);
            lp.softInputMode = WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE
                    | WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE;
            window.setAttributes(lp);
            window.addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
            WindowManager.LayoutParams attrs = window.getAttributes();
            attrs.dimAmount = 0.55f;
            window.setAttributes(attrs);
        }

        Session session = new Session(dialog);
        current = session;

        edit.addTextChangedListener(new TextWatcher() {
            @Override
            public void beforeTextChanged(CharSequence s, int start, int count, int after) {}

            @Override
            public void onTextChanged(CharSequence s, int start, int before, int count) {}

            @Override
            public void afterTextChanged(Editable s) {
                if (current == session && !session.suppressed && !session.submitted) {
                    nativeOnTextChanged(s == null ? "" : s.toString());
                }
            }
        });

        edit.setOnEditorActionListener((v, actionId, event) -> {
            boolean enter = event != null && event.getKeyCode() == KeyEvent.KEYCODE_ENTER
                    && event.getAction() == KeyEvent.ACTION_DOWN;
            if (actionId == EditorInfo.IME_ACTION_SEARCH
                    || actionId == EditorInfo.IME_ACTION_DONE
                    || actionId == EditorInfo.IME_ACTION_GO
                    || enter) {
                session.submitted = true;
                String text = edit.getText() == null ? "" : edit.getText().toString();
                if (current == session) {
                    current = null;
                }
                nativeOnSubmitted(text);
                try {
                    dialog.dismiss();
                } catch (Throwable ignored) {}
                return true;
            }
            return false;
        });

        dialog.setOnDismissListener(d -> {
            if (current == session) {
                current = null;
            }
            if (!session.submitted && !session.suppressed) {
                nativeOnClosed();
            }
        });

        dialog.setOnShowListener(d -> {
            edit.requestFocus();
            edit.post(() -> {
                InputMethodManager imm = (InputMethodManager) activity.getSystemService(Context.INPUT_METHOD_SERVICE);
                if (imm != null) {
                    imm.showSoftInput(edit, InputMethodManager.SHOW_IMPLICIT);
                }
            });
            edit.postDelayed(() -> {
                if (current == session) {
                    InputMethodManager imm = (InputMethodManager) activity.getSystemService(Context.INPUT_METHOD_SERVICE);
                    if (imm != null) {
                        imm.showSoftInput(edit, InputMethodManager.SHOW_IMPLICIT);
                    }
                }
            }, 150L);
        });

        dialog.show();
        edit.requestFocus();
    }

    private static final class Session {
        final Dialog dialog;
        boolean submitted;
        boolean suppressed;

        Session(Dialog dialog) {
            this.dialog = dialog;
        }
    }
}
