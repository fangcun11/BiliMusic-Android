import { describe, it, expect, vi, beforeEach } from 'vitest';

const httpState = vi.hoisted(() => ({
  calls: [],
  responder: null,
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => true,
    getPlatform: () => 'android',
  },
  CapacitorHttp: {
    get: vi.fn(async (options) => {
      httpState.calls.push(options);
      if (!httpState.responder) throw new Error('no responder');
      return httpState.responder(options);
    }),
  },
}));

import * as native from '../src/bili/native.js';
import { buildAudioCandidates } from '../src/bili/client.js';

const jsonResponse = (obj, status = 200) => ({ status, data: JSON.stringify(obj) });

beforeEach(() => {
  httpState.calls.length = 0;
  globalThis.Capacitor = {
    isNativePlatform: () => true,
    getPlatform: () => 'android',
    Plugins: {
      MediaBridge: {
        getBiliCookie: vi.fn(async () => ({ cookie: 'SESSDATA=test' })),
      },
    },
  };
});

describe('Android 原生直连请求链路（mock CapacitorHttp）', () => {
  it('榜单请求带 Cookie/Referer/Origin 并映射为曲目', async () => {
    httpState.responder = () => jsonResponse({
      code: 0,
      data: { list: [
        { bvid: 'BV1rank', title: '<em>夜曲</em>', owner: { name: '周杰伦' }, duration: 226, pic: '//i0.hdslb.com/a.jpg' },
      ] },
    });
    const res = await native.getRanking(30);
    expect(res.items).toHaveLength(1);
    expect(res.items[0]).toMatchObject({ bvid: 'BV1rank', title: '夜曲', artist: '周杰伦', duration: 226 });
    const call = httpState.calls[0];
    expect(call.url).toContain('/x/web-interface/ranking/v2?rid=3');
    expect(call.headers.Cookie).toBe('SESSDATA=test');
    expect(call.headers.Referer).toBe('https://www.bilibili.com/');
    expect(call.headers.Origin).toBe('https://www.bilibili.com');
  });

  it('WBI 搜索带 wts/w_rid 签名并清洗标题', async () => {
    httpState.responder = (opts) => {
      if (opts.url.includes('/x/web-interface/nav')) {
        return jsonResponse({ code: -101, data: { wbi_img: {
          img_url: 'https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png',
          sub_url: 'https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png',
        } } });
      }
      return jsonResponse({ code: 0, data: {
        numResults: 1,
        result: [{ bvid: 'BV1search', title: '<em class="keyword">晴天</em>', author: '周杰伦', duration: '04:29', pic: '//i0.hdslb.com/a.jpg' }],
      } });
    };
    const res = await native.searchTracks('周杰伦', 20);
    expect(res.items).toEqual([
      { bvid: 'BV1search', title: '晴天', artist: '周杰伦', duration: 269, cover: 'https://i0.hdslb.com/a.jpg' },
    ]);
    const searchCall = httpState.calls.find((c) => c.url.includes('/wbi/search/type'));
    expect(searchCall).toBeTruthy();
    const url = new URL(searchCall.url);
    expect(url.searchParams.get('keyword')).toBe('周杰伦');
    expect(url.searchParams.get('w_rid')).toMatch(/^[0-9a-f]{32}$/);
    expect(Number(url.searchParams.get('wts'))).toBeGreaterThan(1700000000);
  });

  it('解析 playurl 音频流并生成直连音频地址', async () => {
    httpState.responder = (opts) => {
      if (opts.url.includes('/x/player/pagelist')) {
        return jsonResponse({ code: 0, data: [{ cid: 29167322421, duration: 15, page: 1 }] });
      }
      if (opts.url.includes('/x/player/playurl')) {
        return jsonResponse({ code: 0, data: { dash: { audio: [
          { id: 30216, bandwidth: 53000, mimeType: 'audio/mp4', baseUrl: 'https://upos-sz-mirror.bilivideo.com/64.m4s' },
          { id: 30280, bandwidth: 172000, mimeType: 'audio/mp4', baseUrl: 'https://upos-sz-mirror.bilivideo.com/192.m4s', backupUrl: ['https://backup.bilivideo.com/192.m4s'] },
        ] } } });
      }
      throw new Error('unexpected ' + opts.url);
    };
    const resolved = await native.resolveTrack('BV17VZpY1ENA');
    expect(resolved.cid).toBe(29167322421);
    expect(resolved.duration).toBe(15);
    expect(resolved.streams.map((s) => s.id)).toEqual([30216, 30280]);
    expect(native.buildAudioUrl(resolved.streams[1])).toBe('https://upos-sz-mirror.bilivideo.com/192.m4s');
    const playCall = httpState.calls.find((c) => c.url.includes('/x/player/playurl'));
    expect(playCall.url).toContain('fnval=4048');
  });

  it('Android 音频候选走本地代理，按主地址 → 备用 CDN → 相邻音质排序', () => {
    const streams = [
      { id: 30216, kbps: 64, urls: ['https://cdn.example/64.m4s'] },
      { id: 30280, kbps: 192, urls: ['https://cdn.example/192.m4s', 'https://backup.example/192.m4s'] },
    ];
    const candidates = buildAudioCandidates('BV1', 1, 1, streams);
    expect(candidates).toHaveLength(3);
    expect(candidates[0]).toMatchObject({ streamIndex: 1, urlIndex: 0 });
    expect(candidates[0].url).toBe(`https://localhost/__bili_audio?u=${encodeURIComponent('https://cdn.example/192.m4s')}`);
    expect(candidates[1].url).toBe(`https://localhost/__bili_audio?u=${encodeURIComponent('https://backup.example/192.m4s')}`);
    expect(candidates[2]).toMatchObject({ streamIndex: 0, urlIndex: 0 });
  });

  it('原生歌词：保留同视频 AI 字幕，不被 QQ 歌词库替换', async () => {
    httpState.responder = (opts) => {
      const u = opts.url;
      if (u.includes('/x/player/v2')) {
        return jsonResponse({ code: 0, data: { subtitle: { subtitles: [
          { lan: 'ai-zh', subtitle_url: '//aisubtitle.hdslb.com/bfs/subtitle/ai.json' },
        ] } } });
      }
      if (u.includes('aisubtitle.hdslb.com')) {
        return { status: 200, data: JSON.stringify({ body: [
          { from: 0.2, content: '[音乐]' },
          { from: 1.0, content: '识别错的歌词一' },
          { from: 2.0, content: '识别错的歌词二' },
          { from: 3.0, content: '识别错的歌词三' },
        ] }) };
      }
      if (u.includes('QQMusicLyric') && u.includes('keyword=')) {
        return jsonResponse({ code: 1, data: { items: [
          { id: 415251127, name: '择日飞仙', singer: ['王朝1982'], duration: 200 },
        ] } });
      }
      if (u.includes('QQMusicLyric') && u.includes('id=415251127')) {
        return jsonResponse({ code: 1, data: { content: [
          '[00:00.00]择日飞仙-王朝1982',
          '[00:01.00]作词：王朝1982',
          '[00:25.74]红尘的世界没有岸',
          '[00:27.78]秋天的月色无边',
        ].join('\n') } });
      }
      throw new Error('unexpected ' + u);
    };
    const res = await native.getLyrics('BV1ic411u79d', 1156107948, {
      title: '择日飞仙 完整版', artist: '', duration: 202,
    });
    expect(res.source).toBe('bili');
    expect(res.lines.map((l) => l.s)).toEqual(['识别错的歌词一', '识别错的歌词二', '识别错的歌词三']);
  });

  it('原生歌词：B 站字幕整轨是别的视频文案时，自动回退到强匹配歌词库', async () => {
    httpState.responder = (opts) => {
      const u = opts.url;
      if (u.includes('/x/player/v2')) {
        return jsonResponse({ code: 0, data: { subtitle: { subtitles: [
          { lan: 'ai-zh', subtitle_url: '//aisubtitle.hdslb.com/bfs/subtitle/wrong.json' },
        ] } } });
      }
      if (u.includes('wrong.json')) {
        return { status: 200, data: JSON.stringify({ body: [
          { from: 1, to: 8, content: '生气的时候' },
          { from: 20, to: 26, content: '踢石头疼的是自己的脚' },
          { from: 30, to: 36, content: '有些人有些事只要你不在乎' },
        ] }) };
      }
      if (u.includes('QQMusicLyric') && u.includes('keyword=')) {
        return jsonResponse({ code: 1, data: { items: [
          { id: 415251127, name: '择日飞仙', singer: ['王朝1982'], duration: 200 },
        ] } });
      }
      if (u.includes('QQMusicLyric') && u.includes('id=415251127')) {
        return jsonResponse({ code: 1, data: { content: [
          '[00:25.74]红尘的世界没有岸',
          '[03:12.00]何不择日再飞仙',
        ].join('\n') } });
      }
      throw new Error('unexpected ' + u);
    };
    const res = await native.getLyrics('BV1ic411u79d', 1156107948, {
      title: '择日飞仙 完整版', artist: '', duration: 202,
    });
    expect(res.source).toBe('qq');
    expect(res.reason).toBe('bili_title_mismatch');
    expect(res.lines.map((l) => l.s)).toEqual(['红尘的世界没有岸', '何不择日再飞仙']);
  });

  it('原生歌词：多条字幕轨时跳过串轨字幕，继续尝试下一条正确中文字幕', async () => {
    httpState.responder = (opts) => {
      const u = opts.url;
      if (u.includes('/x/player/v2')) {
        return jsonResponse({ code: 0, data: { subtitle: { subtitles: [
          { lan: 'ai-zh', subtitle_url: '//aisubtitle.hdslb.com/bfs/subtitle/wrong2.json' },
          { lan: 'zh-CN', subtitle_url: '//aisubtitle.hdslb.com/bfs/subtitle/right.json' },
        ] } } });
      }
      if (u.includes('wrong2.json')) {
        return { status: 200, data: JSON.stringify({ body: [
          { from: 1, to: 30, content: '完全无关的语录字幕' },
        ] }) };
      }
      if (u.includes('right.json')) {
        return { status: 200, data: JSON.stringify({ body: [
          { from: 25, to: 28, content: '红尘的世界没有岸' },
          { from: 190, to: 195, content: '何不择日再飞仙' },
        ] }) };
      }
      if (u.includes('QQMusicLyric') && u.includes('keyword=')) {
        return jsonResponse({ code: 1, data: { items: [
          { id: 415251127, name: '择日飞仙', singer: ['王朝1982'], duration: 200 },
        ] } });
      }
      if (u.includes('QQMusicLyric') && u.includes('id=415251127')) {
        return jsonResponse({ code: 1, data: { content: '[00:25.74]红尘的世界没有岸\n[03:12.00]何不择日再飞仙' } });
      }
      throw new Error('unexpected ' + u);
    };
    const res = await native.getLyrics('BV1ic411u79d', 1156107948, {
      title: '择日飞仙 完整版', artist: '', duration: 202,
    });
    expect(res.source).toBe('bili');
    expect(res.reason).toBe('bili');
    expect(res.meta.lang).toBe('zh-CN');
    expect(res.lines.map((l) => l.s)).toEqual(['红尘的世界没有岸', '何不择日再飞仙']);
  });

  it('读取 B 站中文字幕并转成歌词行', async () => {
    httpState.responder = (opts) => {
      if (opts.url.includes('/x/player/v2')) {
        return jsonResponse({ code: 0, data: { subtitle: { subtitles: [
          { lan: 'ai-zh', subtitle_url: '//aisubtitle.hdslb.com/bfs/subtitle/ai.json' },
          { lan: 'en', subtitle_url: '//aisubtitle.hdslb.com/bfs/subtitle/en.json' },
        ] } } });
      }
      if (opts.url.includes('aisubtitle.hdslb.com')) {
        return jsonResponse({ body: [{ from: 1.2, content: '第一句' }, { from: 3.4, content: '第二句' }] });
      }
      throw new Error('unexpected ' + opts.url);
    };
    const res = await native.getLyrics('BV17VZpY1ENA', 29167322421);
    expect(res.lines).toEqual([{ t: 1200, s: '第一句' }, { t: 3400, s: '第二句' }]);
    const subCall = httpState.calls.find((c) => c.url.includes('aisubtitle.hdslb.com'));
    expect(subCall.url).toBe('https://aisubtitle.hdslb.com/bfs/subtitle/ai.json');
    expect(subCall.headers.Referer).toContain('/video/BV17VZpY1ENA');
  });
});