//! B 站字幕清洗、AI 字幕识别、LRC 解析与歌词来源选择。
//!
//! 与旧版 `src/bili/lyrics.js` 保持同一规则：
//! - 不把 `is_lock` 当不可用过滤；
//! - 平台 AI 中文字幕（`ai-zh`、`aisubtitle.hdslb.com`、文档含“自动生成/AI 字幕”）
//!   优先于人工中文字幕；
//! - 同视频字幕与音频天然共用一条时间轴，不做内容不匹配回退。

use serde_json::Value;

use crate::model::{LyricLine, LyricSource, SubtitleTrack};
use crate::text::clean_text;

pub fn clean_lyric_text(input: &str) -> String {
    clean_text(input)
}

pub fn clean_subtitle_line(raw: &str) -> String {
    let is_note = |c: char| c.is_whitespace() || matches!(c, '♪' | '♫' | '♬' | '♩');
    raw.trim_matches(is_note).to_string()
}

pub fn is_subtitle_marker(text: &str) -> bool {
    let s = text.trim();
    if s.is_empty() {
        return true;
    }
    if s.starts_with('[') && s.ends_with(']') {
        return true;
    }
    if (s.starts_with('(') || s.starts_with('（'))
        && (s.ends_with(')') || s.ends_with('）'))
        && s.chars().count() >= 2
    {
        return true;
    }
    false
}

/// 字幕 JSON（`body: [{from, content}]`）转换为毫秒时间轴歌词行。
pub fn subtitle_to_lines(sub_json: &Value) -> Vec<LyricLine> {
    let Some(body) = sub_json.get("body").and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut lines: Vec<LyricLine> = body
        .iter()
        .filter_map(|row| {
            let from = row.get("from").and_then(value_as_f64).unwrap_or(0.0);
            let content = row.get("content").and_then(Value::as_str).unwrap_or("");
            let s = clean_lyric_text(&clean_subtitle_line(content));
            if s.is_empty() || is_subtitle_marker(&s) {
                return None;
            }
            Some(LyricLine {
                t: (from * 1000.0).round().max(0.0) as u64,
                s,
            })
        })
        .collect();
    lines.sort_by_key(|line| line.t);
    lines
}

pub fn is_platform_ai_subtitle(track: &SubtitleTrack) -> bool {
    let url = track.url().to_ascii_lowercase();
    let doc = track.lan_doc.to_lowercase();
    url.contains("aisubtitle.hdslb.com")
        || doc.contains("自动生成")
        || doc.contains("ai字幕")
        || doc.contains("ai 字幕")
}

pub fn is_ai_subtitle(lan: &str) -> bool {
    let lan = lan.trim().to_ascii_lowercase();
    lan == "ai" || lan.starts_with("ai-")
}

fn subtitle_score(track: &SubtitleTrack) -> u8 {
    let lan = track.lan.to_ascii_lowercase();
    let chinese = lan.starts_with("zh") || lan.starts_with("ai-zh");
    if chinese && (lan.starts_with("ai-zh") || is_platform_ai_subtitle(track)) {
        0
    } else if matches!(lan.as_str(), "zh-cn" | "zh-hans" | "zh") {
        1
    } else if lan.starts_with("zh") {
        2
    } else {
        3
    }
}

/// 按旧版优先级排序（AI 中文 > 人工中文 > 其他中文变体 > 其他），且不因 `is_lock` 过滤。
pub fn rank_chinese_subtitles(subtitles: &[SubtitleTrack]) -> Vec<SubtitleTrack> {
    let mut list: Vec<SubtitleTrack> = subtitles
        .iter()
        .filter(|s| s.has_url())
        .cloned()
        .collect();
    list.sort_by_key(subtitle_score);
    list
}

pub fn pick_chinese_subtitle(subtitles: &[SubtitleTrack]) -> Option<SubtitleTrack> {
    rank_chinese_subtitles(subtitles).into_iter().next()
}

/// 校验 `player/v2` 返回确实属于当前视频，避免缓存或异常响应带入别的视频字幕。
pub fn player_payload_matches(json: &Value, bvid: &str, cid: u64) -> bool {
    let Some(data) = json.get("data").filter(|d| d.is_object()) else {
        return false;
    };
    let got_cid = data.get("cid").map(value_as_u64).unwrap_or(0);
    if got_cid != 0 && got_cid != cid {
        return false;
    }
    let got_bvid = data
        .get("bvid")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    if !got_bvid.is_empty() && got_bvid != bvid.trim() {
        return false;
    }
    true
}

/// 歌词来源选择：同视频 B 站字幕优先，只有完全无字幕时才允许歌词库兜底。
pub fn choose_lyric_result(
    subtitle_lines: Vec<LyricLine>,
    qq_lines: Option<Vec<LyricLine>>,
) -> (Option<Vec<LyricLine>>, LyricSource, String) {
    let sub: Vec<LyricLine> = subtitle_lines
        .into_iter()
        .filter(|line| !line.s.trim().is_empty())
        .collect();
    if !sub.is_empty() {
        return (Some(sub), LyricSource::Bili, "bili".to_string());
    }
    if let Some(lines) = qq_lines.filter(|lines| !lines.is_empty()) {
        return (Some(lines), LyricSource::Qq, "qq_no_subtitle".to_string());
    }
    (None, LyricSource::None, "none".to_string())
}

/* ================= LRC 解析（歌词库兜底备用） ================= */

fn norm_key(input: &str) -> String {
    input
        .chars()
        .flat_map(char::to_lowercase)
        .filter(|c| c.is_alphanumeric())
        .collect()
}

fn is_meta_line(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    const PREFIXES: [&str; 8] = [
        "ti:", "ar:", "al:", "by:", "offset:", "kana:", "tool:", "length:",
    ];
    PREFIXES.iter().any(|p| lower.starts_with(p))
}

fn is_credit_line(text: &str) -> bool {
    let trimmed = text.trim();
    let compact: String = trimmed
        .chars()
        .filter(|c| !c.is_whitespace())
        .take(8)
        .collect();
    let compact_upper = compact.to_ascii_uppercase();
    const CREDIT_WORDS: [&str; 33] = [
        "作词", "作曲", "编曲", "制作人", "监制", "混音", "母带", "统筹", "出品", "发行", "OP",
        "SP", "特别鸣谢", "未经", "词:", "曲:", "演唱:", "原唱:", "翻唱:", "吉他", "贝斯", "鼓",
        "弦乐", "录音", "和声", "策划", "封面", "PV", "MV", "词：", "曲：", "演唱：", "原唱：",
    ];
    if CREDIT_WORDS
        .iter()
        .any(|w| compact.starts_with(w) || compact_upper.starts_with(w))
    {
        return true;
    }
    // “角色：人名”式制作名单
    if let Some(pos) = trimmed.find(['：', ':']) {
        let left_len = trimmed[..pos].chars().count();
        if (1..=12).contains(&left_len) && !trimmed[..pos].contains(['：', ':']) {
            return true;
        }
    }
    false
}

fn parse_time_tag(inner: &str) -> Option<f64> {
    let (min_part, rest) = inner.split_once(':')?;
    if min_part.is_empty() || min_part.len() > 2 || !min_part.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let min: u32 = min_part.parse().ok()?;
    let (sec_part, frac_part) = match rest.find(['.', ':']) {
        Some(idx) => (&rest[..idx], Some(&rest[idx + 1..])),
        None => (rest, None),
    };
    if sec_part.len() != 2 || !sec_part.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let sec: u32 = sec_part.parse().ok()?;
    let frac = match frac_part {
        None => 0.0,
        Some(frac) => {
            if frac.is_empty() || frac.len() > 3 || !frac.chars().all(|c| c.is_ascii_digit()) {
                return None;
            }
            let mut padded = frac.to_string();
            while padded.len() < 3 {
                padded.push('0');
            }
            padded.parse::<u32>().ok()? as f64 / 1000.0
        }
    };
    Some(min as f64 * 60.0 + sec as f64 + frac)
}

fn extract_time_tags(line: &str) -> (Vec<f64>, String) {
    let mut times = Vec::new();
    let mut rest = String::new();
    let mut chars = line.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '[' {
            let mut inner = String::new();
            let mut closed = false;
            for next in chars.by_ref() {
                if next == ']' {
                    closed = true;
                    break;
                }
                inner.push(next);
            }
            if closed {
                if let Some(sec) = parse_time_tag(&inner) {
                    times.push(sec);
                    continue;
                }
                rest.push('[');
                rest.push_str(&inner);
                rest.push(']');
            } else {
                rest.push('[');
                rest.push_str(&inner);
            }
        } else {
            rest.push(ch);
        }
    }
    (times, rest)
}

/// 解析 LRC，过滤标题行、元信息与制作名单，保留时间轴。
pub fn parse_lrc(lrc: &str, title: &str) -> Vec<LyricLine> {
    let title_norm = norm_key(title);
    let mut out = Vec::new();
    for raw_line in lrc.lines() {
        let (times, rest) = extract_time_tags(raw_line.trim_end_matches('\r'));
        if times.is_empty() {
            continue;
        }
        let text = clean_lyric_text(rest.trim());
        if text.is_empty() || is_meta_line(&text) || is_credit_line(&text) {
            continue;
        }
        if let Some(pos) = text.find("未经") {
            let tail: String = text[pos..].chars().take(25).collect();
            if tail.contains("许可") || tail.contains("授权") {
                continue;
            }
        }
        if times[0] < 15.0 && text.contains(['-', '–', '—']) {
            let left_raw = text
                .split(['-', '–', '—'])
                .next()
                .unwrap_or("")
                .trim();
            let left = norm_key(left_raw);
            if left.chars().count() >= 2
                && title_norm.chars().count() >= 2
                && (left == title_norm
                    || title_norm.contains(&left)
                    || left.contains(&title_norm))
            {
                continue;
            }
        }
        for t in &times {
            out.push(LyricLine {
                t: (t * 1000.0).round().max(0.0) as u64,
                s: text.clone(),
            });
        }
    }
    out.sort_by_key(|line| line.t);
    out
}

fn value_as_f64(value: &Value) -> Option<f64> {
    match value {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().parse::<f64>().ok(),
        _ => None,
    }
}

fn value_as_u64(value: &Value) -> u64 {
    match value {
        Value::Number(n) => n
            .as_u64()
            .or_else(|| n.as_f64().filter(|v| *v >= 0.0).map(|v| v.round() as u64))
            .unwrap_or(0),
        Value::String(s) => s.trim().parse::<u64>().unwrap_or(0),
        _ => 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn track(lan: &str, doc: &str, url: &str, locked: bool) -> SubtitleTrack {
        SubtitleTrack {
            lan: lan.into(),
            lan_doc: doc.into(),
            subtitle_url: url.into(),
            subtitle_url_v2: String::new(),
            is_lock: locked,
        }
    }

    #[test]
    fn parses_lrc_and_filters_credits() {
        let lrc = [
            "[ti:择日飞仙]",
            "[offset:0]",
            "[00:00.00]择日飞仙-王朝1982/朱旭BooBoo",
            "[00:01.17]作词：王朝1982",
            "[00:02.93]老生戏腔：朱旭BooBoo",
            "[00:09.96]【未经著作权人许可不得翻唱翻录或使用】",
            "[00:25.74]红尘的世界没有岸",
            "[00:27.78]秋天的月色无边",
            "[00:31.26]世人总在长吁短叹",
        ]
        .join("\n");
        let lines = parse_lrc(&lrc, "择日飞仙 完整版");
        let got: Vec<(u64, &str)> = lines.iter().map(|l| (l.t, l.s.as_str())).collect();
        assert_eq!(
            got,
            vec![
                (25740, "红尘的世界没有岸"),
                (27780, "秋天的月色无边"),
                (31260, "世人总在长吁短叹"),
            ]
        );
    }

    #[test]
    fn subtitle_lines_strip_notes_and_markers() {
        let json = json!({
            "body": [
                {"from": 0, "content": "[音乐]"},
                {"from": 1, "content": "♪ 第一句 ♪"},
                {"from": 2, "content": "（掌声）"},
                {"from": 3, "content": "第二句"}
            ]
        });
        let lines = subtitle_to_lines(&json);
        assert_eq!(
            lines,
            vec![
                LyricLine { t: 1000, s: "第一句".into() },
                LyricLine { t: 3000, s: "第二句".into() },
            ]
        );
    }

    #[test]
    fn locked_platform_ai_track_wins_over_manual_track() {
        let manual = track(
            "zh-CN",
            "中文（中国）",
            "//i0.hdslb.com/bfs/subtitle/quote.json",
            false,
        );
        let ai = track(
            "zh-Hans",
            "中文（简体）",
            "//aisubtitle.hdslb.com/bfs/subtitle/asr.json?auth_key=1",
            true,
        );
        assert!(!is_platform_ai_subtitle(&manual));
        assert!(is_platform_ai_subtitle(&ai));
        let picked = pick_chinese_subtitle(&[manual.clone(), ai.clone()]).unwrap();
        assert_eq!(picked.lan, "zh-Hans");
        let ranked = rank_chinese_subtitles(&[manual, ai]);
        assert_eq!(ranked[0].lan, "zh-Hans");
    }

    #[test]
    fn is_lock_does_not_hide_ai_zh() {
        let tracks = [
            track("zh-CN", "", "//i0.hdslb.com/bfs/subtitle/quote.json", false),
            track("ai-zh", "", "//aisubtitle.hdslb.com/bfs/subtitle/ai.json", true),
        ];
        assert_eq!(pick_chinese_subtitle(&tracks).unwrap().lan, "ai-zh");
    }

    #[test]
    fn payload_ownership_check() {
        assert!(player_payload_matches(&json!({"data": {"bvid": "BV1", "cid": 2}}), "BV1", 2));
        assert!(player_payload_matches(&json!({"data": {"subtitle": {}}}), "BV1", 2));
        assert!(!player_payload_matches(&json!({"data": {"bvid": "BV1", "cid": 3}}), "BV1", 2));
        assert!(!player_payload_matches(&json!({"data": {"bvid": "BV9", "cid": 2}}), "BV1", 2));
        assert!(!player_payload_matches(&json!({}), "BV1", 2));
    }

    #[test]
    fn choose_lyric_prefers_bilibili_without_content_fallback() {
        let sub = vec![
            LyricLine { t: 1000, s: "生气的时候".into() },
            LyricLine { t: 20000, s: "踢石头疼的是自己的脚".into() },
        ];
        let qq = vec![LyricLine { t: 25740, s: "不同版本歌词".into() }];
        let (lines, source, reason) = choose_lyric_result(sub.clone(), Some(qq.clone()));
        assert_eq!(source, LyricSource::Bili);
        assert_eq!(reason, "bili");
        assert_eq!(lines.unwrap(), sub);
        let (lines, source, reason) = choose_lyric_result(vec![], Some(qq.clone()));
        assert_eq!(source, LyricSource::Qq);
        assert_eq!(reason, "qq_no_subtitle");
        assert_eq!(lines.unwrap(), qq);
        let (lines, source, reason) = choose_lyric_result(vec![], None);
        assert_eq!(source, LyricSource::None);
        assert_eq!(reason, "none");
        assert!(lines.is_none());
    }
}
