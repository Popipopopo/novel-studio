import { describe, expect, it } from 'vitest';
import {
  canonicalHash,
  docToMarkdown,
  markdownToDoc,
  stripFrontmatter,
} from '../src/services/markdown';

function roundtrip(md: string): string {
  return docToMarkdown(markdownToDoc(md));
}

describe('Markdown round-trip', () => {
  it('preserves simple paragraphs', () => {
    const md = '第一段。\n\n第二段。\n';
    expect(roundtrip(md)).toBe(md);
  });

  it('preserves headings', () => {
    const md = '# 标题一\n\n## 标题二\n\n### 标题三\n';
    expect(roundtrip(md)).toBe(md);
  });

  it('preserves bold / italic / bold+italic', () => {
    const md = '这是**粗体**、*斜体*和***加粗斜体***。\n';
    expect(roundtrip(md)).toBe(md);
  });

  it('preserves blockquotes', () => {
    const md = '> 一段引用。\n> 换行继续。\n';
    const once = roundtrip(md);
    // allow a single blockquote collapse (adjacent lines fold into one para)
    expect(once).toMatch(/^> /);
    expect(markdownToDoc(once).content[0].type).toBe('blockquote');
  });

  it('preserves horizontal rules', () => {
    const md = '上一段。\n\n---\n\n下一段。\n';
    expect(roundtrip(md)).toBe(md);
  });

  it('is idempotent after two passes', () => {
    const md = '# 第一章\n\n这是**第一**段。\n\n> 引用一句话。\n\n普通段落。\n';
    const once = roundtrip(md);
    const twice = roundtrip(once);
    expect(twice).toBe(once);
  });
});

describe('canonicalHash', () => {
  it('is stable across line-ending variants', () => {
    const a = canonicalHash('一段话。\n另一段。\n');
    const b = canonicalHash('一段话。\r\n另一段。\r\n');
    expect(a).toBe(b);
  });

  it('ignores YAML frontmatter', () => {
    const body = '本体内容。\n';
    const withFrontmatter = `---\nuid: abc\ntitle: 示例\n---\n${body}`;
    expect(canonicalHash(withFrontmatter)).toBe(canonicalHash(body));
  });

  it('ignores trailing whitespace differences', () => {
    expect(canonicalHash('a\n')).toBe(canonicalHash('a  \n'));
    expect(canonicalHash('a\n')).toBe(canonicalHash('a\n\n\n'));
  });

  it('is sensitive to actual content changes', () => {
    expect(canonicalHash('一段话。\n')).not.toBe(
      canonicalHash('另一段话。\n')
    );
  });

  it('stripFrontmatter returns body and frontmatter separately', () => {
    const r = stripFrontmatter('---\nuid: 1\n---\n正文。\n');
    expect(r.frontmatter).toContain('uid: 1');
    expect(r.body).toBe('正文。\n');
  });
});
