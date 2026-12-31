//! 真实 B 站接口冒烟工具（可选）：
//! cargo run -p bilimusic-core --example live_probe -- "关键词"
//! cargo run -p bilimusic-core --example live_probe -- BV1xxxxxxxxx
//!
//! 用于确认 WBI 搜索、音频流解析和同视频字幕归属是否正常；
//! 不写入数据目录，也不会修改任何登录 Cookie。

use bilimusic_core::{BiliClient, Track};

fn main() {
    let query = std::env::args().nth(1).unwrap_or_else(|| "周杰伦".into());
    let client = BiliClient::new().expect("创建客户端");
    let (track, resolved) = if query.starts_with("BV") {
        let track = Track {
            bvid: query.clone(),
            title: query.clone(),
            artist: String::new(),
            duration: 0,
            cover: String::new(),
        };
        let resolved = client
            .resolve_track(&query, None, 1)
            .unwrap_or_else(|e| panic!("解析失败: {e:?}"));
        (track, resolved)
    } else {
        let result = client
            .search_tracks(&query, 20)
            .unwrap_or_else(|e| panic!("搜索失败: {e:?}"));
        let items = result.items;
        println!("搜索「{query}」返回 {} 条（total={}）", items.len(), result.total);
        for (i, item) in items.iter().take(5).enumerate() {
            println!(
                "  {}. {} — {} ({}) {}",
                i + 1,
                item.title,
                item.artist,
                item.bvid,
                item.duration_text()
            );
        }
        let Some(first) = items.into_iter().next() else {
            return;
        };
        let resolved = client
            .resolve_track(&first.bvid, None, 1)
            .unwrap_or_else(|e| panic!("解析失败: {e:?}"));
        (first, resolved)
    };
    println!(
        "曲目 {} cid={} 时长 {}s 音频流 {} 条，首选 {:?} kbps",
        track.title,
        resolved.cid,
        resolved.duration,
        resolved.streams.len(),
        resolved.best_stream(192).map(|s| (s.bandwidth, s.kbps))
    );
    let lyric = client
        .get_lyrics(&track.bvid, Some(resolved.cid), Some(&track))
        .unwrap_or_else(|e| panic!("歌词失败: {e:?}"));
    let count = lyric.lines.as_ref().map_or(0, Vec::len);
    println!(
        "字幕行数 {} 来源 {:?} reason={} lang={} ai={} cid={} meta_reason={}",
        count,
        lyric.source,
        lyric.reason,
        lyric.meta.lang,
        lyric.meta.is_ai(),
        lyric.meta.cid,
        lyric.meta.reason
    );
    if let Some(lines) = &lyric.lines {
        for line in lines.iter().take(8) {
            println!("  [{:>6}ms] {}", line.t, line.s);
        }
    }
}
