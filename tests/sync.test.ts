import { beforeEach, describe, expect, it } from 'vitest';
import {
  chapterToMarkdown,
  commentToJson,
  parseChapterMarkdown,
  parseComment,
  parseRevision,
  revisionToJson,
} from '../src/services/sync/serialize';
import {
  chapterMdPath,
  parsePath,
  revisionPath,
} from '../src/services/sync/paths';
import type {
  Chapter,
  CommentThread,
  ProposedRevision,
} from '../src/models/types';
import { db } from '../src/db/database';
import {
  createArc,
  createChapter,
  createProject,
  createVolume,
  saveChapterContent,
} from '../src/db/repo';
import { buildLocalSnapshot } from '../src/services/sync/snapshot';
import { markdownToDoc } from '../src/services/markdown';

async function reset() {
  await db.delete();
  await db.open();
}
beforeEach(reset);

const sampleChapter = (): Chapter => ({
  id: 'ch-id',
  uid: 'ch-uid-001',
  projectId: 'p',
  arcId: 'a',
  title: '第 1 章 · 又是你',
  line: 'B',
  contentJSON: markdownToDoc('第一段。\n\n第二段。\n'),
  plainText: '第一段。第二段。',
  wordCount: 8,
  status: 'draft',
  outline: {
    summary: '',
    narrativeGoal: '',
    characterDevelopment: '',
    foreshadowingPlanted: '',
    foreshadowingResolved: '',
    endingHook: '',
    notes: '',
    events: [],
  },
  order: 0,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
});

describe('chapter MD round-trip', () => {
  it('preserves uid/title/line via frontmatter', () => {
    const ch = sampleChapter();
    const md = chapterToMarkdown(ch);
    const parsed = parseChapterMarkdown(md);
    expect(parsed.uid).toBe('ch-uid-001');
    expect(parsed.title).toBe(ch.title);
    expect(parsed.line).toBe('B');
    expect(parsed.body.trim()).toContain('第一段');
  });

  it('is idempotent after a second round-trip', () => {
    const ch = sampleChapter();
    const md1 = chapterToMarkdown(ch);
    const parsed = parseChapterMarkdown(md1);
    const ch2 = { ...ch, contentJSON: parsed.contentJSON };
    const md2 = chapterToMarkdown(ch2);
    expect(md2).toBe(md1);
  });

  it('frontmatter carrying a colon in the title is round-safe', () => {
    const ch = sampleChapter();
    ch.title = '第 7 章 · 抵达：城市';
    const md = chapterToMarkdown(ch);
    expect(parseChapterMarkdown(md).title).toBe('第 7 章 · 抵达：城市');
  });
});

describe('revision & comment JSON round-trip', () => {
  const rev: ProposedRevision = {
    id: 'rev-1',
    projectId: 'p',
    chapterId: 'ch-uid-001',
    author: 'chatgpt',
    operation: 'replace',
    origin: 'remote',
    originalText: '"我爱你。"',
    proposedText: '"我爱你。我们一定还能再见的。"',
    anchor: {
      prefix: '霜将她的手贴在脸上。',
      target: '"我爱你。"',
      suffix: '珏望着她，眼前的光越来越亮。',
    },
    baseManuscriptHash: 'abc123',
    state: 'pending',
    createdAt: '2026-12-14T10:30:00Z',
  };

  it('revision JSON round-trips', () => {
    const j = revisionToJson(rev);
    const back = parseRevision(j);
    expect(back).toEqual(rev);
  });

  it('comment JSON round-trips', () => {
    const c: CommentThread = {
      id: 'cmt-1',
      projectId: 'p',
      chapterId: 'ch-uid-001',
      anchor: { prefix: 'a', target: 'b', suffix: 'c' },
      resolved: false,
      messages: [
        { id: 'm1', authorKind: 'human', body: 'hi', createdAt: '2026-12-14T00:00:00Z' },
      ],
      createdAt: '2026-12-14T00:00:00Z',
      updatedAt: '2026-12-14T00:00:00Z',
    };
    const j = commentToJson(c);
    const back = parseComment(j);
    expect(back).toEqual(c);
  });
});

describe('path parsing', () => {
  it('reverses chapterMdPath', () => {
    const p = chapterMdPath({ uid: 'abc', line: 'A1' });
    expect(p).toBe('manuscript/A1-line/ch-abc.md');
    const parsed = parsePath(p);
    expect(parsed.kind).toBe('chapter-md');
    if (parsed.kind === 'chapter-md') {
      expect(parsed.uid).toBe('abc');
      expect(parsed.line).toBe('A1');
    }
  });

  it('reverses revisionPath', () => {
    const p = revisionPath({ id: 'rev-xyz' });
    const parsed = parsePath(p);
    expect(parsed.kind).toBe('revision');
    if (parsed.kind === 'revision') expect(parsed.revId).toBe('rev-xyz');
  });

  it('returns other for unknown paths', () => {
    expect(parsePath('foo/bar.txt').kind).toBe('other');
  });
});

describe('local snapshot', () => {
  it('emits a chapter .md plus metadata JSON for every non-trash chapter', async () => {
    const p = await createProject('a');
    const v = await createVolume(p.id, 'v');
    const a = await createArc(p.id, v.id, 'a');
    const ch = await createChapter(p.id, a.id, 'ch1');
    await saveChapterContent(ch.id, markdownToDoc('一些内容。\n'));

    const snap = await buildLocalSnapshot(p.id);
    const paths = snap.entries.map((e) => e.path);
    expect(paths).toContain(`manuscript/B-line/ch-${ch.uid}.md`);
    expect(paths).toContain(`metadata/chapters/${ch.uid}.json`);
    expect(paths).toContain('project.json');
    expect(paths).toContain('AGENTS.md');
  });
});
