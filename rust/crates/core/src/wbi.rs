use std::collections::BTreeMap;

use md5::{Digest, Md5};
use percent_encoding::{utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};

const WBI_TAB: [usize; 64] = [
    46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19,
    29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4,
    22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
];

/// 等价 JavaScript `encodeURIComponent` 去掉 `!'()*` 后的编码集合。
const URI_COMPONENT: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'_')
    .remove(b'.')
    .remove(b'~');

pub fn md5_hex(input: &str) -> String {
    format!("{:x}", Md5::digest(input.as_bytes()))
}

/// 按固定置换表从 imgKey + subKey 生成 32 位 mixin key。
pub fn mixin_key(img_key: &str, sub_key: &str) -> String {
    let raw: Vec<char> = format!("{img_key}{sub_key}").chars().collect();
    let mut out = String::with_capacity(32);
    for &idx in &WBI_TAB {
        if let Some(ch) = raw.get(idx) {
            out.push(*ch);
        }
        if out.len() >= 32 {
            break;
        }
    }
    out
}

pub fn encode_component(value: &str) -> String {
    utf8_percent_encode(value, URI_COMPONENT).to_string()
}

/// 对参数按字典序排序、去掉 WBI 敏感字符后拼接并签名。
pub fn signed_query(params: &BTreeMap<String, String>, mixin: &str) -> String {
    let mut query = String::new();
    for (idx, (key, value)) in params.iter().enumerate() {
        if idx > 0 {
            query.push('&');
        }
        let clean: String = value
            .chars()
            .filter(|c| !matches!(c, '!' | '\'' | '(' | ')' | '*'))
            .collect();
        query.push_str(&encode_component(key));
        query.push('=');
        query.push_str(&encode_component(&clean));
    }
    let w_rid = md5_hex(&format!("{query}{mixin}"));
    format!("{query}&w_rid={w_rid}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn md5_matches_reference() {
        assert_eq!(md5_hex("hello"), "5d41402abc4b2a76b9719d911017c592");
        assert_eq!(md5_hex(""), "d41d8cd98f00b204e9800998ecf8427e");
    }

    #[test]
    fn mixin_key_uses_permutation_and_truncates() {
        let img = "7cd084941338484aae1ad9425b84077c";
        let sub = "4932caff0ff746eab6f01bf08b70ac45";
        let mixin = mixin_key(img, sub);
        assert_eq!(mixin.len(), 32);
        assert_eq!(mixin, "ea1db124af3c7062474693fa704f4ff8");
    }

    #[test]
    fn signed_query_is_sorted_and_escaped() {
        let mut params = BTreeMap::new();
        params.insert("keyword".to_string(), "择日 飞仙!".to_string());
        params.insert("page".to_string(), "1".to_string());
        let mixin = "0123456789abcdef0123456789abcdef";
        let signed = signed_query(&params, mixin);
        assert!(signed.starts_with("keyword=%E6%8B%A9%E6%97%A5%20%E9%A3%9E%E4%BB%99&page=1&w_rid="));
        assert_eq!(signed.rsplit('=').next().unwrap().len(), 32);
    }
}
