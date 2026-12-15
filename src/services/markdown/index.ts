/**
 * Minimal, round-trippable Markdown subset for Novel Studio's canonical
 * manuscript files. We OWN this converter so the output is predictable
 * byte-for-byte, which matters for content hashing & diffing.
 *
 * Supported subset:
 *   - paragraphs (blank-line separated)
 *   - headings 1-3 (`#`, `##`, `###`)
 *   - bold (`**x**`), italic (`*x*`), bold+italic
 *   - blockquote (lines prefixed `> `)
 *   - horizontal rule (standalone `---`)
 *
 * Anything else is preserved as literal paragraph text.
 *
 * Comment & revision marks are NOT serialized into Markdown — they live in
 * sidecar JSONs and are re-attached to the doc after parsing, using the
 * anchor envelope (prefix / target / suffix).
 */

type Node = any;

const BOLD = 'bold';
const ITALIC = 'italic';

/* ------------------------------------------------------------------ */
/* Doc → Markdown                                                      */
/* ------------------------------------------------------------------ */

export function docToMarkdown(doc: Node): string {
  if (!doc || !Array.isArray(doc.content)) return '';
  const out: string[] = [];
  for (const node of doc.content) {
    out.push(blockToMd(node));
  }
  // Collapse accidental triple blank lines and trim trailing whitespace.
  return out
    .join('\n\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\s+$/, '') + '\n';
}

function blockToMd(node: Node): string {
  switch (node.type) {
    case 'heading': {
      const level = Math.max(1, Math.min(3, node.attrs?.level ?? 1));
      return '#'.repeat(level) + ' ' + inlineToMd(node.content ?? []);
    }
    case 'blockquote': {
      const inner = (node.content ?? [])
        .map((c: Node) => blockToMd(c))
        .join('\n\n');
      return inner
        .split('\n')
        .map((l: string) => '> ' + l)
        .join('\n');
    }
    case 'horizontalRule':
      return '---';
    case 'paragraph':
      return inlineToMd(node.content ?? []);
    default:
      // Fallback: try to render inline, else empty.
      return inlineToMd(node.content ?? []);
  }
}

function inlineToMd(nodes: Node[]): string {
  let out = '';
  for (const n of nodes) {
    if (n.type !== 'text') continue;
    const marks = new Set((n.marks ?? []).map((m: any) => m.type));
    let t = escapeMdInline(n.text ?? '');
    const b = marks.has(BOLD);
    const i = marks.has(ITALIC);
    // Order matters so round-trip is stable: ***x*** means bold+italic.
    if (b && i) t = `***${t}***`;
    else if (b) t = `**${t}**`;
    else if (i) t = `*${t}*`;
    out += t;
  }
  return out;
}

function escapeMdInline(s: string): string {
  return s.replace(/([\\`*_])/g, '\\$1');
}

/* ------------------------------------------------------------------ */
/* Markdown → Doc                                                      */
/* ------------------------------------------------------------------ */

export function markdownToDoc(md: string): Node {
  // Normalize line endings and BOM; keep internal \n only.
  const text = md.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');

  const content: Node[] = [];
  let i = 0;
  while (i < lines.length) {
    // Skip blank lines
    while (i < lines.length && lines[i].trim() === '') i++;
    if (i >= lines.length) break;

    const line = lines[i];

    // Horizontal rule
    if (/^\s*---\s*$/.test(line)) {
      content.push({ type: 'horizontalRule' });
      i++;
      continue;
    }

    // Heading
    const h = /^(#{1,3})\s+(.+?)\s*$/.exec(line);
    if (h) {
      content.push({
        type: 'heading',
        attrs: { level: h[1].length },
        content: parseInline(h[2]),
      });
      i++;
      continue;
    }

    // Blockquote block
    if (/^>\s?/.test(line)) {
      const buf: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        buf.push(lines[i].replace(/^>\s?/, ''));
        i++;
      }
      // Blockquote contains paragraphs
      const inner = markdownToDoc(buf.join('\n'));
      content.push({
        type: 'blockquote',
        content: inner.content,
      });
      continue;
    }

    // Paragraph: consume until blank line or next block boundary
    const buf: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,3})\s+/.test(lines[i]) &&
      !/^>\s?/.test(lines[i]) &&
      !/^\s*---\s*$/.test(lines[i])
    ) {
      buf.push(lines[i]);
      i++;
    }
    content.push({ type: 'paragraph', content: parseInline(buf.join(' ')) });
  }

  if (content.length === 0) content.push({ type: 'paragraph' });
  return { type: 'doc', content };
}

/** Parse inline bold / italic / bold+italic. */
function parseInline(raw: string): Node[] {
  const text = unescapeMdInline(raw);
  const runs: Array<{ text: string; marks: string[] }> = [];
  const re = /(\*\*\*([^*]+)\*\*\*|\*\*([^*]+)\*\*|\*([^*]+)\*)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) runs.push({ text: text.slice(last, m.index), marks: [] });
    if (m[2] !== undefined) runs.push({ text: m[2], marks: [BOLD, ITALIC] });
    else if (m[3] !== undefined) runs.push({ text: m[3], marks: [BOLD] });
    else if (m[4] !== undefined) runs.push({ text: m[4], marks: [ITALIC] });
    last = re.lastIndex;
  }
  if (last < text.length) runs.push({ text: text.slice(last), marks: [] });

  return runs
    .filter((r) => r.text.length > 0)
    .map((r) => ({
      type: 'text',
      text: r.text,
      ...(r.marks.length ? { marks: r.marks.map((m) => ({ type: m })) } : {}),
    }));
}

function unescapeMdInline(s: string): string {
  return s.replace(/\\([\\`*_])/g, '$1');
}

/* ------------------------------------------------------------------ */
/* Canonical hash                                                      */
/* ------------------------------------------------------------------ */

/**
 * Canonical hash for a Markdown MANUSCRIPT BODY ONLY.
 *
 * Rules (documented so external AIs can reproduce them):
 *   - YAML frontmatter is NOT part of the hash.
 *   - Line endings normalized to \n.
 *   - UTF-8 NFC normalization (handles CJK presentation variants).
 *   - Trailing whitespace on each line is trimmed.
 *   - Trailing newlines at EOF are trimmed, then exactly one \n appended.
 *   - BOM stripped.
 */
export function stripFrontmatter(md: string): { body: string; frontmatter: string | null } {
  const text = md.replace(/^﻿/, '');
  if (!/^---\r?\n/.test(text)) return { body: text, frontmatter: null };
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!m) return { body: text, frontmatter: null };
  return { body: text.slice(m[0].length), frontmatter: m[1] };
}

export function canonicalizeBody(body: string): string {
  const nfc = body.normalize('NFC');
  const nl = nfc.replace(/\r\n?/g, '\n');
  const trimmed = nl.replace(/[ \t]+$/gm, '');
  return trimmed.replace(/\s+$/, '') + '\n';
}

/** Non-cryptographic, deterministic 64-bit-ish hash (hex). */
export function canonicalHash(markdownBody: string): string {
  const { body } = stripFrontmatter(markdownBody);
  const canon = canonicalizeBody(body);
  let h1 = 0xdeadbeef ^ 0;
  let h2 = 0x41c6ce57 ^ 0;
  for (let i = 0; i < canon.length; i++) {
    const ch = canon.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}
