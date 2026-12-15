import { db } from './database';
import { newId, nowISO } from '../utils/id';
import { countChinese, docToPlainText } from '../utils/wordCount';
import type {
  Anchor,
  Chapter,
  ChapterOutline,
  ChapterSnapshot,
  CommentMessage,
  CommentThread,
  NovelProject,
  ProposedRevision,
  RevisionOperation,
  SceneEvent,
  StoryArc,
  Volume,
} from '../models/types';
import { SCHEMA_VERSION } from '../models/types';
import { stripPendingRevisions, docPlainText } from '../components/editor/docOps';
import { docToMarkdown, canonicalHash } from '../services/markdown';

export const defaultOutline = (): ChapterOutline => ({
  summary: '',
  narrativeGoal: '',
  characterDevelopment: '',
  foreshadowingPlanted: '',
  foreshadowingResolved: '',
  endingHook: '',
  notes: '',
  events: [],
});

export const emptyDoc = () => ({
  type: 'doc',
  content: [{ type: 'paragraph' }],
});

/* ---------- Projects ---------- */
export async function createProject(
  title: string,
  options: { isDemo?: boolean } = {}
): Promise<NovelProject> {
  const now = nowISO();
  const maxOrder = ((await db.projects.toArray()).reduce(
    (m, p) => Math.max(m, p.order),
    -1
  ));
  const proj: NovelProject = {
    id: newId(),
    title,
    synopsis: '',
    schemaVersion: SCHEMA_VERSION,
    isDemo: options.isDemo,
    archived: false,
    createdAt: now,
    updatedAt: now,
    order: maxOrder + 1,
  };
  await db.projects.add(proj);
  return proj;
}

export async function updateProject(id: string, patch: Partial<NovelProject>) {
  await db.projects.update(id, { ...patch, updatedAt: nowISO() });
}

/* ---------- Volumes ---------- */
export async function createVolume(
  projectId: string,
  title: string
): Promise<Volume> {
  const now = nowISO();
  const vols = await db.volumes.where('projectId').equals(projectId).toArray();
  const vol: Volume = {
    id: newId(),
    projectId,
    title,
    description: '',
    order: vols.reduce((m, v) => Math.max(m, v.order), -1) + 1,
    createdAt: now,
    updatedAt: now,
  };
  await db.volumes.add(vol);
  return vol;
}

export async function updateVolume(id: string, patch: Partial<Volume>) {
  await db.volumes.update(id, { ...patch, updatedAt: nowISO() });
}

export async function deleteVolume(id: string) {
  const arcs = await db.arcs.where('volumeId').equals(id).toArray();
  for (const arc of arcs) await deleteArc(arc.id);
  await db.volumes.delete(id);
}

/* ---------- Arcs ---------- */
export async function createArc(
  projectId: string,
  volumeId: string,
  title: string
): Promise<StoryArc> {
  const now = nowISO();
  const arcs = await db.arcs.where('volumeId').equals(volumeId).toArray();
  const arc: StoryArc = {
    id: newId(),
    projectId,
    volumeId,
    title,
    summary: '',
    status: 'not_started',
    order: arcs.reduce((m, a) => Math.max(m, a.order), -1) + 1,
    createdAt: now,
    updatedAt: now,
  };
  await db.arcs.add(arc);
  return arc;
}

export async function updateArc(id: string, patch: Partial<StoryArc>) {
  await db.arcs.update(id, { ...patch, updatedAt: nowISO() });
}

export async function deleteArc(id: string) {
  const chapters = await db.chapters.where('arcId').equals(id).toArray();
  for (const ch of chapters) await hardDeleteChapter(ch.id);
  await db.arcs.delete(id);
}

/* ---------- Chapters ---------- */
export async function createChapter(
  projectId: string,
  arcId: string,
  title: string,
  opts: { line?: string; uid?: string } = {}
): Promise<Chapter> {
  const now = nowISO();
  const chapters = await db.chapters.where('arcId').equals(arcId).toArray();
  const id = newId();
  const ch: Chapter = {
    id,
    uid: opts.uid ?? id,
    line: opts.line ?? 'B',
    projectId,
    arcId,
    title,
    contentJSON: emptyDoc(),
    plainText: '',
    wordCount: 0,
    status: 'not_started',
    outline: defaultOutline(),
    order: chapters.reduce((m, c) => Math.max(m, c.order), -1) + 1,
    createdAt: now,
    updatedAt: now,
  };
  await db.chapters.add(ch);
  return ch;
}

/**
 * Save the CANONICAL manuscript. The caller may pass the live editor doc
 * (which could contain pending revision marks from the overlay view);
 * we strip those marks here so what lands in `contentJSON` is ALWAYS the
 * clean, already-accepted doc. Word count / search / export all read
 * from this.
 */
export async function saveChapterContent(
  chapterId: string,
  contentJSON: unknown
) {
  const clean = stripPendingRevisions(contentJSON);
  const plain = docPlainText(clean);
  const { characters } = countChinese(plain);
  await db.chapters.update(chapterId, {
    contentJSON: clean,
    plainText: plain,
    wordCount: characters,
    updatedAt: nowISO(),
  });
}

/** Markdown canonical body (no frontmatter) for the given chapter id. */
export async function chapterMarkdown(chapterId: string): Promise<string> {
  const ch = await db.chapters.get(chapterId);
  if (!ch) return '';
  return docToMarkdown(ch.contentJSON);
}

export async function chapterCanonicalHash(chapterId: string): Promise<string> {
  const md = await chapterMarkdown(chapterId);
  return canonicalHash(md);
}

export async function updateChapter(id: string, patch: Partial<Chapter>) {
  await db.chapters.update(id, { ...patch, updatedAt: nowISO() });
}

export async function updateChapterOutline(
  id: string,
  patch: Partial<ChapterOutline>
) {
  const ch = await db.chapters.get(id);
  if (!ch) return;
  await db.chapters.update(id, {
    outline: { ...ch.outline, ...patch },
    updatedAt: nowISO(),
  });
}

export async function duplicateChapter(id: string): Promise<Chapter | null> {
  const ch = await db.chapters.get(id);
  if (!ch) return null;
  const sibs = await db.chapters.where('arcId').equals(ch.arcId).toArray();
  const newChapterId = newId();
  const copy: Chapter = {
    ...ch,
    id: newChapterId,
    uid: newChapterId, // unique uid; the copy is a new chapter in the remote repo
    title: ch.title + '（副本）',
    order: sibs.reduce((m, c) => Math.max(m, c.order), -1) + 1,
    createdAt: nowISO(),
    updatedAt: nowISO(),
  };
  await db.chapters.add(copy);
  return copy;
}

export async function softDeleteChapter(id: string) {
  await db.chapters.update(id, { deletedAt: nowISO() });
}

export async function restoreChapter(id: string) {
  await db.chapters.update(id, { deletedAt: undefined });
}

export async function hardDeleteChapter(id: string) {
  await db.transaction(
    'rw',
    [db.chapters, db.comments, db.revisions, db.snapshots],
    async () => {
      await db.comments.where('chapterId').equals(id).delete();
      await db.revisions.where('chapterId').equals(id).delete();
      await db.snapshots.where('chapterId').equals(id).delete();
      await db.chapters.delete(id);
    }
  );
}

/* ---------- Scene Events ---------- */
export async function addSceneEvent(
  chapterId: string,
  title: string
): Promise<SceneEvent | null> {
  const ch = await db.chapters.get(chapterId);
  if (!ch) return null;
  const ev: SceneEvent = {
    id: newId(),
    title,
    description: '',
    purpose: '',
    characters: [],
    status: 'todo',
    order: ch.outline.events.reduce((m, e) => Math.max(m, e.order), -1) + 1,
  };
  await db.chapters.update(chapterId, {
    outline: { ...ch.outline, events: [...ch.outline.events, ev] },
    updatedAt: nowISO(),
  });
  return ev;
}

export async function updateSceneEvent(
  chapterId: string,
  eventId: string,
  patch: Partial<SceneEvent>
) {
  const ch = await db.chapters.get(chapterId);
  if (!ch) return;
  const events = ch.outline.events.map((e) =>
    e.id === eventId ? { ...e, ...patch } : e
  );
  await db.chapters.update(chapterId, {
    outline: { ...ch.outline, events },
    updatedAt: nowISO(),
  });
}

export async function removeSceneEvent(chapterId: string, eventId: string) {
  const ch = await db.chapters.get(chapterId);
  if (!ch) return;
  await db.chapters.update(chapterId, {
    outline: {
      ...ch.outline,
      events: ch.outline.events.filter((e) => e.id !== eventId),
    },
    updatedAt: nowISO(),
  });
}

export async function reorderSceneEvents(chapterId: string, ids: string[]) {
  const ch = await db.chapters.get(chapterId);
  if (!ch) return;
  const map = new Map(ch.outline.events.map((e) => [e.id, e]));
  const events = ids
    .map((id, i) => {
      const e = map.get(id);
      return e ? { ...e, order: i } : null;
    })
    .filter(Boolean) as SceneEvent[];
  await db.chapters.update(chapterId, {
    outline: { ...ch.outline, events },
    updatedAt: nowISO(),
  });
}

/* ---------- Comments ---------- */
export async function createCommentThread(
  projectId: string,
  chapterId: string,
  firstMessage: string,
  options: { chapterLevel?: boolean; anchor?: Anchor; anchorText?: string } = {}
): Promise<CommentThread> {
  const now = nowISO();
  const msg: CommentMessage = {
    id: newId(),
    authorKind: 'human',
    body: firstMessage,
    createdAt: now,
  };
  const anchor =
    options.anchor ??
    (options.anchorText
      ? { prefix: '', target: options.anchorText, suffix: '' }
      : undefined);
  const thread: CommentThread = {
    id: newId(),
    projectId,
    chapterId,
    chapterLevel: options.chapterLevel,
    anchor,
    anchorText: anchor?.target ?? options.anchorText,
    orphaned: false,
    resolved: false,
    messages: [msg],
    createdAt: now,
    updatedAt: now,
  };
  await db.comments.add(thread);
  return thread;
}

export async function addCommentReply(threadId: string, body: string) {
  const t = await db.comments.get(threadId);
  if (!t) return;
  const msg: CommentMessage = {
    id: newId(),
    authorKind: 'human',
    body,
    createdAt: nowISO(),
  };
  await db.comments.update(threadId, {
    messages: [...t.messages, msg],
    updatedAt: nowISO(),
  });
}

export async function updateComment(threadId: string, patch: Partial<CommentThread>) {
  await db.comments.update(threadId, { ...patch, updatedAt: nowISO() });
}

export async function deleteComment(threadId: string) {
  await db.comments.delete(threadId);
}

export async function markOrphanedComments(
  chapterId: string,
  presentIds: Set<string>
) {
  const threads = await db.comments
    .where('chapterId')
    .equals(chapterId)
    .toArray();
  for (const t of threads) {
    if (t.chapterLevel) continue;
    const should = !presentIds.has(t.id);
    if (!!t.orphaned !== should) {
      await db.comments.update(t.id, { orphaned: should });
    }
  }
}

/* ---------- Revisions ---------- */
export type CreateRevisionInput = Omit<
  ProposedRevision,
  'id' | 'createdAt' | 'state' | 'author' | 'operation' | 'origin'
> &
  Partial<
    Pick<ProposedRevision, 'state' | 'author' | 'operation' | 'origin' | 'id'>
  >;

export async function createRevision(r: CreateRevisionInput): Promise<ProposedRevision> {
  const rev: ProposedRevision = {
    ...r,
    id: r.id ?? newId(),
    createdAt: nowISO(),
    state: r.state ?? 'pending',
    author: r.author ?? 'human',
    operation: (r.operation ?? 'replace') as RevisionOperation,
    origin: r.origin ?? 'local',
  } as ProposedRevision;
  await db.revisions.add(rev);
  return rev;
}

/** Upsert — used by sync when pulling remote revisions that may already exist. */
export async function upsertRevision(rev: ProposedRevision) {
  await db.revisions.put(rev);
}

export async function updateRevision(id: string, patch: Partial<ProposedRevision>) {
  await db.revisions.update(id, patch);
}

export async function deleteRevision(id: string) {
  await db.revisions.delete(id);
}

/* ---------- Snapshots ---------- */
export async function createSnapshot(
  chapterId: string,
  reason: string
): Promise<ChapterSnapshot | null> {
  const ch = await db.chapters.get(chapterId);
  if (!ch) return null;
  const snap: ChapterSnapshot = {
    id: newId(),
    projectId: ch.projectId,
    chapterId,
    reason,
    contentJSON: ch.contentJSON,
    wordCount: ch.wordCount,
    createdAt: nowISO(),
  };
  await db.snapshots.add(snap);
  // Retention: keep newest 30 per chapter.
  const all = await db.snapshots
    .where('chapterId')
    .equals(chapterId)
    .toArray();
  all.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const excess = all.length - 30;
  for (let i = 0; i < excess; i++) await db.snapshots.delete(all[i].id);
  return snap;
}
