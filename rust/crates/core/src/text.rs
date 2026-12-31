use serde_json::Value;

/// 去掉 HTML 标签、解常见实体并压缩空白（对应旧版 `cleanText`）。
pub fn clean_text(input: &str) -> String {
    let no_tags = strip_tags(input);
    let decoded = decode_entities(&no_tags);
    collapse_whitespace(&decoded)
}

pub fn strip_tags(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut in_tag = false;
    for ch in input.chars() {
        match ch {
            '<' => in_tag = true,
            '>' if in_tag => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    if in_tag {
        // 未闭合的 `<` 按普通文本保留，避免吞掉正文。
        if let Some(pos) = input.rfind('<') {
            out.push_str(&input[pos..]);
        }
    }
    out
}

pub fn decode_entities(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let chars: Vec<char> = input.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '&' {
            if let Some((decoded, consumed)) = parse_entity(&chars[i..]) {
                out.push_str(&decoded);
                i += consumed;
                continue;
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

fn parse_entity(rest: &[char]) -> Option<(String, usize)> {
    // &amp; &lt; &gt; &quot; &#39;
    let max = rest.len().min(12);
    let semi = rest[..max].iter().position(|&c| c == ';')?;
    let body: String = rest[1..semi].iter().collect();
    let decoded = match body.as_str() {
        "amp" => "&".to_owned(),
        "lt" => "<".to_owned(),
        "gt" => ">".to_owned(),
        "quot" => "\"".to_owned(),
        "apos" => "'".to_owned(),
        _ if body.starts_with("#39") => "'".to_owned(),
        _ if body.starts_with("#x") || body.starts_with("#X") => {
            u32::from_str_radix(&body[2..], 16)
                .ok()
                .and_then(char::from_u32)
                .map(|c| c.to_string())?
        }
        _ if body.starts_with('#') => body[1..]
            .parse::<u32>()
            .ok()
            .and_then(char::from_u32)
            .map(|c| c.to_string())?,
        _ => return None,
    };
    Some((decoded, semi + 1))
}

pub fn collapse_whitespace(input: &str) -> String {
    input.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// 对应旧版 `parseDuration`：数字秒或 `mm:ss` / `hh:mm:ss` 字符串。
pub fn parse_duration_value(value: &Value) -> u32 {
    match value {
        Value::Number(n) => n
            .as_f64()
            .filter(|v| v.is_finite())
            .map(|v| v.max(0.0).round() as u32)
            .unwrap_or(0),
        Value::String(s) => parse_duration_str(s),
        _ => 0,
    }
}

pub fn parse_duration_str(input: &str) -> u32 {
    let s = input.trim();
    if s.is_empty() {
        return 0;
    }
    if s.chars().all(|c| c.is_ascii_digit() || c == '.') {
        return s
            .parse::<f64>()
            .ok()
            .filter(|v| v.is_finite())
            .map(|v| v.max(0.0).round() as u32)
            .unwrap_or(0);
    }
    let mut total = 0f64;
    for part in s.split(':') {
        let Ok(n) = part.trim().parse::<f64>() else {
            return 0;
        };
        if !n.is_finite() {
            return 0;
        }
        total = total * 60.0 + n;
    }
    total.max(0.0).round() as u32
}

/// 仅接受 http(s) 地址；`//` 与 `http://` 统一升级为 https。
pub fn absolute_url(input: &str) -> String {
    let s = input.trim();
    if s.is_empty() {
        return String::new();
    }
    if let Some(rest) = s.strip_prefix("//") {
        return format!("https://{rest}");
    }
    if let Some(rest) = s.strip_prefix("http://") {
        return format!("https://{rest}");
    }
    if s.starts_with("https://") {
        return s.to_owned();
    }
    String::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cleans_html_entities_and_whitespace() {
        assert_eq!(
            clean_text("<em class=\"keyword\">晴天</em> &amp;  &#39;Live&#39;"),
            "晴天 & 'Live'"
        );
        assert_eq!(clean_text("  a\n\t b  "), "a b");
    }

    #[test]
    fn parses_durations_like_legacy() {
        assert_eq!(parse_duration_value(&serde_json::json!("04:29")), 269);
        assert_eq!(parse_duration_value(&serde_json::json!(226)), 226);
        assert_eq!(parse_duration_value(&serde_json::json!("1:02:03")), 3723);
        assert_eq!(parse_duration_value(&serde_json::json!("bad")), 0);
        assert_eq!(parse_duration_str("202.4"), 202);
    }

    #[test]
    fn normalizes_urls() {
        assert_eq!(absolute_url("//i0.hdslb.com/a.jpg"), "https://i0.hdslb.com/a.jpg");
        assert_eq!(absolute_url("http://i0.hdslb.com/a.jpg"), "https://i0.hdslb.com/a.jpg");
        assert_eq!(absolute_url("ftp://x"), "");
    }
}
