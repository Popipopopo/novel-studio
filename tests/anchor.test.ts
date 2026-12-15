import { describe, expect, it } from 'vitest';
import { buildAnchor, matchAnchor, rangesOverlap } from '../src/services/anchor';

describe('Anchor envelope', () => {
  const text = '霜站在岔路口，等了很久。脚步声从左边的小路传来。她没有回头。她知道来的是谁。';

  it('builds and matches a unique anchor', () => {
    const idx = text.indexOf('她没有回头。');
    const anchor = buildAnchor(text, idx, idx + '她没有回头。'.length);
    const m = matchAnchor(text, anchor);
    expect(m.kind).toBe('unique');
    if (m.kind === 'unique') {
      expect(text.slice(m.from, m.to)).toBe('她没有回头。');
    }
  });

  it('reports missing when target is gone', () => {
    const anchor = { prefix: 'x', target: '不存在的句子', suffix: 'y' };
    expect(matchAnchor(text, anchor).kind).toBe('missing');
  });

  it('reports ambiguous when target occurs multiple times without disambiguating context', () => {
    const t = '她说。他说。她说。他说。';
    const anchor = { prefix: '', target: '她说。', suffix: '' };
    expect(matchAnchor(t, anchor).kind).toBe('ambiguous');
  });

  it('disambiguates via prefix+suffix when target repeats', () => {
    const t = '她说。他说。她说。他说。';
    // Target "她说。" surrounded by context "" prefix and "他说。他说。" suffix
    // should match the FIRST instance uniquely.
    const anchor = { prefix: '', target: '她说。', suffix: '他说。她说。' };
    const m = matchAnchor(t, anchor);
    expect(m.kind).toBe('unique');
    if (m.kind === 'unique') expect(m.from).toBe(0);
  });

  it('survives small prefix/suffix drift if target match is still unique', () => {
    // Someone edited the prefix. The target itself still appears once.
    const t = '(刚刚改过的开头) 关键句子出现。随后的文字。';
    const anchor = {
      prefix: '原本的前缀',
      target: '关键句子出现。',
      suffix: '原本的后缀',
    };
    expect(matchAnchor(t, anchor).kind).toBe('unique');
  });

  it('rangesOverlap detects overlapping edit windows', () => {
    expect(rangesOverlap([0, 5], [3, 8])).toBe(true);
    expect(rangesOverlap([0, 5], [5, 10])).toBe(false);
    expect(rangesOverlap([5, 10], [0, 4])).toBe(false);
  });
});
