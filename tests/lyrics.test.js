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
  titleHitCount,
  lyricCoverage,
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

  it('B 站字幕整轨串到别的视频时，回退到命中歌名的强匹配歌词', () => {
    const subtitleLines = [
      { t: 1000, s: '生气的时候' },
      { t: 20000, s: '踢石头疼的是自己的脚' },
      { t: 32000, s: '有些人有些事只要你不在乎', e: 36000 },
    ];
    const qq = {
      strong: true,
      lines: [
        { t: 25740, s: '红尘的世界没有岸' },
        { t: 173000, s: '何不择日再飞仙' },
      ],
    };
    const track = { title: '择日飞仙 完整版', duration: 202 };
    const res = chooseLyricResult({ subtitleLines, qq, track });
    expect(res.source).toBe('qq');
    expect(res.reason).toBe('bili_title_mismatch');
    expect(res.lines).toBe(qq.lines);
  });

  it('字幕只覆盖音频开头一小段而歌词库覆盖完整时长时，判定串轨并回退', () => {
    const subtitleLines = [
      { t: 1000, s: '无关文案' }, { t: 20000, s: '另一段无关文案', e: 30000 },
    ];
    const qq = {
      strong: true,
      lines: [{ t: 10000, s: '第一句' }, { t: 180000, s: '最后一句' }],
    };
    const res = chooseLyricResult({
      subtitleLines, qq, track: { title: '无标题关键词的歌', duration: 202 },
    });
    expect(res.source).toBe('qq');
    expect(res.reason).toBe('bili_coverage_mismatch');
  });

  it('字幕与歌名匹配且覆盖完整时继续优先 B 站字幕', () => {
    const subtitleLines = [
      { t: 25000, s: '♪ 红尘的世界没有岸 ♪', e: 28000 },
      { t: 59000, s: '♪ 何不择日再飞仙 ♪', e: 61000 },
      { t: 190000, s: '♪ 择日成仙 ♪', e: 195000 },
    ];
    const qq = { strong: true, lines: [{ t: 25740, s: '红尘的世界没有岸' }, { t: 190000, s: '择日成仙' }] };
    const track = { title: '择日飞仙 完整版', duration: 202 };
    expect(titleHitCount(subtitleLines, track.title)).toBeGreaterThan(0);
    expect(lyricCoverage(subtitleLines, 202000)).toBeGreaterThan(0.9);
    expect(chooseLyricResult({ subtitleLines, qq, track })).toMatchObject({ source: 'bili', reason: 'bili' });
  });
});