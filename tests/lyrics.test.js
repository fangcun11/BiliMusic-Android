import { describe, it, expect, vi } from 'vitest';
import {
  cleanTitle,
  queryCandidates,
  parseLrc,
  subtitleToLines,
  extractOiRows,
  pickBestCandidate,
  resolveQqLyric,
  chooseLyricResult,
  pickChineseSubtitle,
  rankChineseSubtitles,
  isPlatformAiSubtitle,
} from '../src/bili/lyrics.js';

describe('歌词解析与歌词库匹配', () => {
  it('LRC 过滤标题行/制作名单并保留时间轴', () => {
    const lrc = [
      '[ti:择日飞仙]',
      '[offset:0]',
      '[00:00.00]择日飞仙-王朝1982/朱旭BooBoo',
      '[00:01.17]作词：王朝1982',
      '[00:02.93]老生戏腔：朱旭BooBoo',
      '[00:09.96]【未经著作权人许可不得翻唱翻录或使用】',
      '[00:25.74]红尘的世界没有岸',
      '[00:27.78]秋天的月色无边',
      '[00:31.26]世人总在长吁短叹',
    ].join('\n');
    const lines = parseLrc(lrc, { title: '择日飞仙 完整版' });
    expect(lines).toEqual([
      { t: 25740, s: '红尘的世界没有岸' },
      { t: 27780, s: '秋天的月色无边' },
      { t: 31260, s: '世人总在长吁短叹' },
    ]);
  });

  it('B 站字幕剥掉 ♪ 并过滤 [音乐]/（掌声）等标记行', () => {
    const lines = subtitleToLines({
      body: [
        { from: 0, content: '[音乐]' },
        { from: 1, content: '♪ 第一句 ♪' },
        { from: 2, content: '（掌声）' },
        { from: 3, content: '第二句' },
      ],
    });
    expect(lines).toEqual([
      { t: 1000, s: '第一句' },
      { t: 3000, s: '第二句' },
    ]);
  });

  it('兼容 OIAPI 的 data.items 新返回结构并清洗标题噪音词', () => {
    expect(cleanTitle('择日飞仙 完整版')).toBe('择日飞仙');
    expect(queryCandidates('择日飞仙 完整版')).toContain('择日飞仙');
    expect(extractOiRows({ code: 1, data: { items: [{ id: 1, name: 'A' }] } })).toHaveLength(1);
    expect(extractOiRows({ code: 1, data: [{ id: 1, name: 'A' }] })).toHaveLength(1);
    expect(extractOiRows({ code: 1, data: {} })).toEqual([]);
  });

  it('歌词候选按歌名 + 时长评分，避免选到同名不同版本', () => {
    const track = { title: '择日飞仙 完整版', artist: '', duration: 202 };
    const best = pickBestCandidate([
      { id: 1, name: '择日飞仙', singer: ['折原露露'], duration: 59 },
      { id: 2, name: '择日飞仙', singer: ['王朝1982'], duration: 200 },
      { id: 3, name: '落香', singer: ['小阿七'], duration: 201 },
    ], track);
    expect(best.candidate.id).toBe('2');
    expect(best.strong).toBe(true);
  });

  it('歌词库走旧版 OIAPI 流程：搜索 → 选候选 → 取 LRC', async () => {
    const search = vi.fn(async () => ([
      { id: 415251127, name: '择日飞仙', singer: ['王朝1982'], duration: 200 },
    ]));
    const getLyric = vi.fn(async () => '[00:25.74]红尘的世界没有岸\n[00:27.78]秋天的月色无边');
    const res = await resolveQqLyric({ title: '择日飞仙 完整版', duration: 202 }, { search, getLyric });
    expect(res.lines.map((l) => l.s)).toEqual(['红尘的世界没有岸', '秋天的月色无边']);
    expect(res.strong).toBe(true);
    expect(getLyric).toHaveBeenCalledWith('415251127');
  });

  it('来源选择：B 站字幕（含 AI 字幕）优先，无字幕才回退歌词库', () => {
    const subtitleLines = [
      { t: 1000, s: '一' }, { t: 2000, s: '二' }, { t: 3000, s: '三' },
    ];
    const qq = { strong: true, lines: [{ t: 25740, s: '不同版本歌词' }] };
    expect(chooseLyricResult({ subtitleLines, qq })).toMatchObject({ source: 'bili', lines: subtitleLines });
    expect(chooseLyricResult({ subtitleLines: [], qq })).toMatchObject({ source: 'qq', reason: 'qq_no_subtitle' });
    expect(chooseLyricResult({ subtitleLines: [], qq: null })).toEqual({ lines: null, source: 'none', reason: 'none' });
  });

  it('平台 AI 字幕被 UP 锁定(is_lock)并挂在 zh-Hans 时，仍优先于未锁定的 zh-CN 人工轨', () => {
    const subtitles = [
      {
        lan: 'zh-CN', lan_doc: '中文（中国）', is_lock: false,
        subtitle_url: '//i0.hdslb.com/bfs/subtitle/quote.json',
      },
      {
        lan: 'zh-Hans', lan_doc: '中文（简体）', is_lock: true, ai_type: 0, ai_status: 0,
        subtitle_url: '//aisubtitle.hdslb.com/bfs/subtitle/asr.json?auth_key=1',
      },
    ];
    expect(isPlatformAiSubtitle(subtitles[0])).toBe(false);
    expect(isPlatformAiSubtitle(subtitles[1])).toBe(true);
    expect(pickChineseSubtitle(subtitles)).toBe(subtitles[1]);
    expect(rankChineseSubtitles(subtitles).map((s) => s.lan)).toEqual(['zh-Hans', 'zh-CN']);
  });

  it('is_lock 不参与字幕可用性过滤：被锁定的 ai-zh 轨仍然可选', () => {
    const subtitles = [
      { lan: 'zh-CN', subtitle_url: '//i0.hdslb.com/bfs/subtitle/quote.json', is_lock: false },
      { lan: 'ai-zh', subtitle_url: '//aisubtitle.hdslb.com/bfs/subtitle/ai.json', is_lock: true },
    ];
    expect(pickChineseSubtitle(subtitles)).toBe(subtitles[1]);
  });

  it('来源选择不做内容校验回退：B 站有字幕就原样使用', () => {
    const subtitleLines = [
      { t: 1000, s: '生气的时候' },
      { t: 20000, s: '踢石头疼的是自己的脚' },
      { t: 32000, s: '有些人有些事只要你不在乎' },
    ];
    const qq = {
      strong: true,
      lines: [
        { t: 25740, s: '红尘的世界没有岸' },
        { t: 173000, s: '何不择日再飞仙' },
      ],
    };
    const res = chooseLyricResult({ subtitleLines, qq, track: { title: '择日飞仙 完整版', duration: 202 } });
    expect(res.source).toBe('bili');
    expect(res.lines).toEqual(subtitleLines);
  });
});