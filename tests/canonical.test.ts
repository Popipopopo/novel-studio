import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/database';
import {
  chapterCanonicalHash,
  createArc,
  createChapter,
  createProject,
  createVolume,
  saveChapterContent,
} from '../src/db/repo';
import { stripPendingRevisions } from '../src/components/editor/docOps';

async function reset() {
  await db.delete();
  await db.open();
}
beforeEach(reset);

describe('canonical invariant', () => {
  it('saveChapterContent strips revInsert and keeps revDelete text', async () => {
    const p = await createProject('a');
    const v = await createVolume(p.id, 'v');
    const a = await createArc(p.id, v.id, 'a');
    const ch = await createChapter(p.id, a.id, 'c');

    const overlayDoc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: '前面。' },
            {
              type: 'text',
              text: '旧句子。',
              marks: [{ type: 'revDelete', attrs: { revId: 'r1' } }],
            },
            {
              type: 'text',
              text: '新句子。',
              marks: [{ type: 'revInsert', attrs: { revId: 'r1' } }],
            },
            { type: 'text', text: '后面。' },
          ],
        },
      ],
    };

    await saveChapterContent(ch.id, overlayDoc);
    const saved = await db.chapters.get(ch.id);
    // Canonical should contain 前面 + 旧句子 + 后面 (no 新句子).
    expect(saved!.plainText).toContain('前面');
    expect(saved!.plainText).toContain('旧句子');
    expect(saved!.plainText).toContain('后面');
    expect(saved!.plainText).not.toContain('新句子');
    // And no revision marks in the saved doc.
    const marksInSaved: string[] = [];
    const walk = (n: any) => {
      if (n?.marks) for (const m of n.marks) marksInSaved.push(m.type);
      if (Array.isArray(n?.content)) n.content.forEach(walk);
    };
    walk(saved!.contentJSON);
    expect(marksInSaved).not.toContain('revInsert');
    expect(marksInSaved).not.toContain('revDelete');
  });

  it('keeps comment marks in canonical', async () => {
    const p = await createProject('a');
    const v = await createVolume(p.id, 'v');
    const a = await createArc(p.id, v.id, 'a');
    const ch = await createChapter(p.id, a.id, 'c');

    const doc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: '被评论的句子。',
              marks: [{ type: 'comment', attrs: { commentId: 'c1' } }],
            },
          ],
        },
      ],
    };
    await saveChapterContent(ch.id, doc);
    const saved = await db.chapters.get(ch.id);
    const found: string[] = [];
    const walk = (n: any) => {
      if (n?.marks) for (const m of n.marks) found.push(m.type);
      if (Array.isArray(n?.content)) n.content.forEach(walk);
    };
    walk(saved!.contentJSON);
    expect(found).toContain('comment');
  });

  it('chapterCanonicalHash reflects canonical body', async () => {
    const p = await createProject('a');
    const v = await createVolume(p.id, 'v');
    const a = await createArc(p.id, v.id, 'a');
    const ch = await createChapter(p.id, a.id, 'c');

    await saveChapterContent(ch.id, {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: '一段。' }] },
      ],
    });
    const h1 = await chapterCanonicalHash(ch.id);
    await saveChapterContent(ch.id, {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: '改过。' }] },
      ],
    });
    const h2 = await chapterCanonicalHash(ch.id);
    expect(h1).not.toBe(h2);
  });

  it('word count excludes dropped proposed text', async () => {
    const p = await createProject('a');
    const v = await createVolume(p.id, 'v');
    const a = await createArc(p.id, v.id, 'a');
    const ch = await createChapter(p.id, a.id, 'c');

    const overlay = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: '原文' },
            {
              type: 'text',
              text: '应当被排除的提议新增文字文字文字文字',
              marks: [{ type: 'revInsert', attrs: { revId: 'x' } }],
            },
          ],
        },
      ],
    };
    await saveChapterContent(ch.id, overlay);
    const saved = await db.chapters.get(ch.id);
    // Only "原文" (2 CJK chars) should count.
    expect(saved!.wordCount).toBe(2);
  });
});

describe('stripPendingRevisions pure fn', () => {
  it('leaves clean docs unchanged', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'hi' }] },
      ],
    };
    expect(stripPendingRevisions(doc)).toEqual(doc);
  });
});
