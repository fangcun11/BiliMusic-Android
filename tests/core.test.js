import { describe, it, expect, vi } from 'vitest';
import { cleanText, parseDuration, mixinKey, signedQuery, mapSearchItem, mapRankingItem, extractAudioStreams } from '../server/biliApi.mjs';
import { getIconRuns, ICON_NAMES } from '../src/ui/icons.js';
import { getRoundRectSpans } from '../src/ui/draw.js';
import { fmtHMS, fmtMS, lineAt } from '../src/mp3/app.js';
import * as native from '../src/bili/native.js';

describe('哔哩哔哩服务端适配纯函数', () => {
  it('cleanText 去除 HTML 标签与实体', () => {
    expect(cleanText('<em class="keyword">周杰伦</em> &amp; 晴天')).toBe('周杰伦 & 晴天');
  });

  it('parseDuration 支持 mm:ss 与 hh:mm:ss', () => {
    expect(parseDuration('03:26')).toBe(206);
    expect(parseDuration('1:02:03')).toBe(3723);
    expect(parseDuration('')).toBe(0);
  });

  it('WBI mixinKey/signedQuery 生成稳定 md5 与 w_rid', () => {
    const key = mixinKey(
      '7cd084941338484aae1ad9425b84077c',
      '4932caff0ff746eab6f01bf08b70ac45',
    );
    expect(key).toHaveLength(32);
    const query = signedQuery({ search_type: 'video', keyword: '周杰伦', wts: 1766000000 }, key);
    const params = new URLSearchParams(query);
    expect(params.get('keyword')).toBe('周杰伦');
    expect(params.get('w_rid')).toMatch(/^[0-9a-f]{32}$/);
    expect(params.get('wts')).toBe('1766000000');
  });

  it('mapSearchItem 清洗标题并生成可读作者', () => {
    const item = mapSearchItem({
      bvid: 'BV1xx', title: '<em class="keyword">晴天</em>', author: '周杰伦',
      duration: '04:29', pic: '//i0.hdslb.com/a.jpg',
    });
    expect(item).toMatchObject({ bvid: 'BV1xx', title: '晴天', artist: '周杰伦', duration: 269 });
    expect(item.cover).toContain('https://');
  });

  it('mapRankingItem 保留歌手/UP 主字段', () => {
    const item = mapRankingItem({ bvid: 'BV2yy', title: '夜曲', owner: { name: 'UP主' }, duration: 226 });
    expect(item).toMatchObject({ bvid: 'BV2yy', title: '夜曲', artist: 'UP主', duration: 226 });
  });

  it('extractAudioStreams 按带宽升序输出三档并去重', () => {
    const streams = extractAudioStreams({
      dash: {
        audio: [
          { id: 30280, bandwidth: 192000, codecs: 'mp4a.40.2', mimeType: 'audio/mp4', baseUrl: 'http://a/192' },
          { id: 30216, bandwidth: 64000, codecs: 'mp4a.40.2', mimeType: 'audio/mp4', baseUrl: 'http://a/64' },
          { id: 30232, bandwidth: 132000, codecs: 'mp4a.40.2', mimeType: 'audio/mp4', baseUrl: 'http://a/132' },
          { id: 30232, bandwidth: 132000, codecs: 'mp4a.40.2', mimeType: 'audio/mp4', baseUrl: 'http://a/132' },
        ],
      },
    });
    expect(streams.map((s) => s.id)).toEqual([30216, 30232, 30280]);
    expect(streams.map((s) => s.kbps)).toEqual([64, 132, 192]);
    expect(streams[0].urls[0]).toMatch(/a\/64$/);
  });
});

describe('点阵绘制基础', () => {
  it('全部内置图标都能生成有效 run', () => {
    expect(ICON_NAMES.length).toBe(23);
    for (const name of ICON_NAMES) {
      const icon = getIconRuns(name, 16);
      expect(icon.w).toBe(16);
      expect(icon.h).toBe(16);
      expect(icon.runs.length).toBeGreaterThan(0);
      for (const [y, x, w] of icon.runs) {
        expect(y).toBeGreaterThanOrEqual(0);
        expect(x).toBeGreaterThanOrEqual(0);
        expect(w).toBeGreaterThan(0);
      }
    }
  });

  it('硬边圆角矩形 span 不越界且对称', () => {
    const spans = getRoundRectSpans(20, 12, 8);
    expect(spans.length).toBe(12);
    expect(spans[0][1]).toBeGreaterThan(0);
    expect(spans[Math.floor(12 / 2)][1]).toBe(0);
    for (const [row, x0, x1] of spans) {
      expect(row).toBeGreaterThanOrEqual(0);
      expect(x0).toBeGreaterThanOrEqual(0);
      expect(x1).toBeLessThanOrEqual(20);
      expect(x1).toBeGreaterThan(x0);
    }
  });

  it('时间与歌词行计算', () => {
    expect(fmtHMS(206000)).toBe('00:03:26');
    expect(fmtMS(206000)).toBe('03:26');
    const lines = [{ t: 0, s: 'a' }, { t: 1000, s: 'b' }, { t: 2500, s: 'c' }];
    expect(lineAt(0, lines)).toBe(0);
    expect(lineAt(1500, lines)).toBe(1);
    expect(lineAt(99999, lines)).toBe(2);
    expect(lineAt(10, null)).toBe(0);
    // 第一句之前不应把第一句判为当前行
    const delayed = [{ t: 10000, s: '第一句' }, { t: 12000, s: '第二句' }];
    expect(lineAt(0, delayed)).toBe(-1);
    expect(lineAt(9999, delayed)).toBe(-1);
    expect(lineAt(10000, delayed)).toBe(0);
  });
});

describe('Android 原生直连适配纯函数', () => {
  it('纯 JS MD5 与 Node crypto 结果一致', () => {
    expect(native.md5('')).toBe('d41d8cd98f00b204e9800998ecf8427e');
    expect(native.md5('abc')).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(native.md5('The quick brown fox jumps over the lazy dog')).toBe('9e107d9d372bb6826bd81d3542a419d6');
  });

  it('原生 WBI 签名与服务端结果一致', () => {
    const key = native.mixinKey(
      '7cd084941338484aae1ad9425b84077c',
      '4932caff0ff746eab6f01bf08b70ac45',
    );
    const params = { search_type: 'video', keyword: '周杰伦', page: 1, page_size: 20, wts: 1766000000 };
    expect(native.signedQuery(params, key)).toBe(signedQuery(params, key));
  });

  it('原生搜索/榜单映射与音频流提取', () => {
    expect(native.mapSearchItem({
      bvid: 'BV1xx', title: '<em>晴天</em>', author: '周杰伦', duration: '04:29', pic: '//i0.hdslb.com/a.jpg',
    })).toMatchObject({ bvid: 'BV1xx', title: '晴天', artist: '周杰伦', duration: 269 });
    expect(native.mapRankingItem({ bvid: 'BV2yy', title: '夜曲', owner: { name: 'UP主' }, duration: 226 }))
      .toMatchObject({ bvid: 'BV2yy', title: '夜曲', artist: 'UP主', duration: 226 });
    const streams = native.extractAudioStreams({
      dash: { audio: [
        { id: 30280, bandwidth: 192000, baseUrl: 'http://a/192' },
        { id: 30216, bandwidth: 64000, baseUrl: 'http://a/64' },
        { id: 30232, bandwidth: 132000, baseUrl: 'http://a/132' },
      ] },
    });
    expect(streams.map((s) => s.id)).toEqual([30216, 30232, 30280]);
    expect(streams[0].urls[0]).toBe('https://a/64');
    expect(native.buildAudioUrl(streams[0])).toBe('https://a/64');
  });

  it('中文字幕筛选与行转换', () => {
    const chosen = native.pickChineseSubtitle([
      { lan: 'en', subtitle_url: '//a/en.json' },
      { lan: 'ai-zh', subtitle_url: '//a/ai.json' },
      { lan: 'zh-CN', subtitle_url: '//a/zh.json' },
    ]);
    expect(chosen.lan).toBe('ai-zh');
    const lines = native.subtitleToLines({ body: [
      { from: 2.5, content: '第二句' },
      { from: 0.5, content: ' <b>第一句</b> ' },
    ] });
    expect(lines).toEqual([{ t: 500, s: '第一句' }, { t: 2500, s: '第二句' }]);
  });
});