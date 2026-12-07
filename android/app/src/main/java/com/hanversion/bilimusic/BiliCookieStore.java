package com.hanversion.bilimusic;

import android.content.Context;
import android.content.SharedPreferences;
import android.webkit.CookieManager;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;

/**
 * B 站登录态（SESSDATA / bili_jct 等）独立持久化。
 *
 * 背景：WebView 的 CookieManager 在进程冷启动早期是从磁盘异步恢复的，
 * 首次 getCookie() 可能返回空，导致启动时的 nav 检查被判成「未登录」；
 * 而且 cookie 只在少数时机 flush，进程被直接杀掉时可能丢失。
 * 这里在 SharedPreferences 里单独存一份，启动时回灌 CookieManager，
 * 请求时也能直接兜底拼出 Cookie 头。
 */
public final class BiliCookieStore {

    private static final String PREF = "bili_cookie_store";
    private static final String BILI_HOST_URL = "https://www.bilibili.com/";

    /** 只持久化登录相关 cookie，避免把访客标识也塞进来 */
    private static final String[] LOGIN_COOKIES = {
        "SESSDATA", "bili_jct", "DedeUserID", "DedeUserID__ckMd5", "sid"
    };

    private static SharedPreferences prefs;

    private BiliCookieStore() {}

    public static void init(Context context) {
        if (prefs == null) {
            prefs = context.getApplicationContext().getSharedPreferences(PREF, Context.MODE_PRIVATE);
        }
    }

    private static boolean isLoginCookie(String name) {
        for (String key : LOGIN_COOKIES) {
            if (key.equals(name)) return true;
        }
        return false;
    }

    /** 写入单个 name=value（value 为空视为删除） */
    public static synchronized void put(String name, String value) {
        if (prefs == null || name == null || name.isEmpty()) return;
        if (!isLoginCookie(name)) return;
        SharedPreferences.Editor editor = prefs.edit();
        if (value == null || value.isEmpty()) editor.remove(name);
        else editor.putString(name, value);
        editor.apply();
    }

    /** 清空登录态 */
    public static synchronized void clear() {
        if (prefs == null) return;
        prefs.edit().clear().apply();
    }

    /** 把 Cookie 头字符串（"a=1; b=2"）合并进持久层 */
    public static synchronized void mergeCookieHeader(String cookieHeader) {
        if (prefs == null || cookieHeader == null) return;
        SharedPreferences.Editor editor = prefs.edit();
        for (String part : cookieHeader.split(";")) {
            String item = part.trim();
            int idx = item.indexOf('=');
            if (idx <= 0) continue;
            String name = item.substring(0, idx).trim();
            String value = item.substring(idx + 1).trim();
            if (!isLoginCookie(name)) continue;
            if (value.isEmpty()) editor.remove(name);
            else editor.putString(name, value);
        }
        editor.apply();
    }

    /** 解析单条 Set-Cookie，取 name=value 落盘 */
    public static void acceptSetCookie(String setCookie) {
        if (setCookie == null) return;
        String pair = setCookie.split(";")[0].trim();
        int idx = pair.indexOf('=');
        if (idx <= 0) return;
        put(pair.substring(0, idx).trim(), pair.substring(idx + 1).trim());
    }

    /** 持久层里的 Cookie 头；没有登录态时返回 null */
    public static synchronized String storedHeader() {
        if (prefs == null) return null;
        List<String> parts = new ArrayList<>();
        for (String name : LOGIN_COOKIES) {
            String value = prefs.getString(name, null);
            if (value != null && !value.isEmpty()) parts.add(name + "=" + value);
        }
        if (parts.isEmpty()) return null;
        return join(parts);
    }

    private static String join(List<String> parts) {
        StringBuilder sb = new StringBuilder();
        for (String part : parts) {
            if (sb.length() > 0) sb.append("; ");
            sb.append(part);
        }
        return sb.toString();
    }

    /**
     * CookieManager 与持久层合并后的 Cookie 头。
     * CookieManager 优先（可能是本次会话刚刷新的），缺失的用持久层补齐。
     */
    public static String requestCookie() {
        LinkedHashSet<String> merged = new LinkedHashSet<>();
        String live = null;
        CookieManager manager = CookieManager.getInstance();
        try {
            live = manager.getCookie(BILI_HOST_URL);
            // 读的时候顺手同步一次，避免登录后马上被系统杀掉进程而丢 cookie
            if (live != null && !live.isEmpty()) mergeCookieHeader(live);
        } catch (Exception ignored) {
        }
        if (live != null && !live.isEmpty()) {
            for (String part : live.split(";")) {
                String item = part.trim();
                int idx = item.indexOf('=');
                if (idx > 0 && isLoginCookie(item.substring(0, idx).trim())) merged.add(item);
            }
        }
        // 持久层补齐（同名不覆盖已有值）
        String stored = storedHeader();
        if (stored != null) {
            for (String part : stored.split(";")) {
                String item = part.trim();
                int idx = item.indexOf('=');
                if (idx <= 0) continue;
                String name = item.substring(0, idx).trim();
                boolean exists = false;
                for (String m : merged) {
                    if (m.startsWith(name + "=")) { exists = true; break; }
                }
                if (!exists) merged.add(item);
            }
        }
        if (merged.isEmpty()) return null;
        return join(new ArrayList<>(merged));
    }

    /** 启动时把持久 cookie 回灌 CookieManager（同步写入，不依赖磁盘恢复） */
    public static void injectInto(CookieManager manager) {
        String stored = storedHeader();
        if (manager == null || stored == null) return;
        for (String part : stored.split(";")) {
            String item = part.trim();
            if (item.isEmpty()) continue;
            manager.setCookie(BILI_HOST_URL, item + "; Domain=.bilibili.com; Path=/; Secure");
        }
        manager.flush();
    }

    /** 把 CookieManager 里当前的登录 cookie 同步回持久层（退出/切后台时调用） */
    public static void captureFrom(CookieManager manager) {
        if (manager == null) return;
        try {
            String live = manager.getCookie(BILI_HOST_URL);
            if (live != null && !live.isEmpty()) mergeCookieHeader(live);
        } catch (Exception ignored) {
        }
    }
}
