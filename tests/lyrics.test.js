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

  it('来源选择：人工字幕优先；AI 字幕遇到强匹配歌词时替换；无字幕回退歌词库', () => {
    const subtitleLines = [
      { t: 1000, s: '一' }, { t: 2000, s: '二' }, { t: 3000, s: '三' },
    ];
    const qq = { strong: true, lines: [{ t: 1000, s: '正确歌词' }] };
    expect(chooseLyricResult({ subtitleLines, subtitleLan: 'zh-CN', qq }).source).toBe('bili');
    expect(chooseLyricResult({ subtitleLines, subtitleLan: 'ai-zh', qq }).source).toBe('qq');
    expect(chooseLyricResult({ subtitleLines: [], subtitleLan: '', qq }).source).toBe('qq');
    expect(chooseLyricResult({ subtitleLines: [], subtitleLan: '', qq: null })).toEqual({ lines: null, source: 'none' });
  });
});