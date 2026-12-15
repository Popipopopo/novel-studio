import Dexie, { Table } from 'dexie';
import type {
  Chapter,
  ChapterSnapshot,
  CommentThread,
  NovelProject,
  ProposedRevision,
  StoryArc,
  Volume,
  AppMeta,
  SyncConfig,
  SyncedFile,
} from '../models/types';

export class NovelStudioDB extends Dexie {
  projects!: Table<NovelProject, string>;
  volumes!: Table<Volume, string>;
  arcs!: Table<StoryArc, string>;
  chapters!: Table<Chapter, string>;
  comments!: Table<CommentThread, string>;
  revisions!: Table<ProposedRevision, string>;
  snapshots!: Table<ChapterSnapshot, string>;
  meta!: Table<AppMeta, string>;
  syncConfigs!: Table<SyncConfig, string>;
  syncedFiles!: Table<SyncedFile, string>;

  constructor(name = 'novel-studio-db') {
    super(name);

    // v1 — original schema
    this.version(1).stores({
      projects: 'id, order, archived, updatedAt',
      volumes: 'id, projectId, order',
      arcs: 'id, projectId, volumeId, order',
      chapters: 'id, projectId, arcId, order, deletedAt, updatedAt',
      comments: 'id, projectId, chapterId, resolved, updatedAt',
      revisions: 'id, projectId, chapterId, state, createdAt',
      snapshots: 'id, projectId, chapterId, createdAt',
      meta: 'key',
    });

    // v2 — Phase 2: GitHub sync, stable chapter uids, anchor-envelope
    // persistence on comments/revisions, revision author/origin, dedicated
    // sync tables.
    this.version(2)
      .stores({
        projects: 'id, order, archived, updatedAt',
        volumes: 'id, projectId, order',
        arcs: 'id, projectId, volumeId, order',
        chapters: 'id, &uid, projectId, arcId, order, deletedAt, updatedAt',
        comments: 'id, projectId, chapterId, resolved, updatedAt',
        revisions: 'id, projectId, chapterId, state, author, origin, batchId, createdAt',
        snapshots: 'id, projectId, chapterId, createdAt',
        meta: 'key',
        syncConfigs: 'projectId',
        syncedFiles: 'id, projectId, path',
      })
      .upgrade(async (tx) => {
        // Backfill new fields on existing rows.
        await tx
          .table('chapters')
          .toCollection()
          .modify((ch: any) => {
            if (!ch.uid) ch.uid = ch.id;
            if (!ch.line) ch.line = 'B';
          });
        await tx
          .table('comments')
          .toCollection()
          .modify((c: any) => {
            if (!c.anchor && typeof c.anchorText === 'string') {
              c.anchor = { prefix: '', target: c.anchorText, suffix: '' };
            }
          });
        await tx
          .table('revisions')
          .toCollection()
          .modify((r: any) => {
            if (!r.author) r.author = 'human';
            if (!r.origin) r.origin = 'local';
            if (!r.operation) {
              r.operation =
                r.originalText && r.proposedText
                  ? 'replace'
                  : r.proposedText
                  ? 'insert'
                  : 'delete';
            }
            if (!r.anchor && typeof r.originalText === 'string') {
              r.anchor = { prefix: '', target: r.originalText, suffix: '' };
            }
          });
      });
  }
}

export const db = new NovelStudioDB();

// Helper to reset/clear (useful for tests and the "remove demo" action).
export async function clearProject(projectId: string) {
  await db.transaction(
    'rw',
    [
      db.projects,
      db.volumes,
      db.arcs,
      db.chapters,
      db.comments,
      db.revisions,
      db.snapshots,
      db.syncConfigs,
      db.syncedFiles,
    ],
    async () => {
      await db.comments.where('projectId').equals(projectId).delete();
      await db.revisions.where('projectId').equals(projectId).delete();
      await db.snapshots.where('projectId').equals(projectId).delete();
      await db.chapters.where('projectId').equals(projectId).delete();
      await db.arcs.where('projectId').equals(projectId).delete();
      await db.volumes.where('projectId').equals(projectId).delete();
      await db.syncConfigs.where('projectId').equals(projectId).delete();
      await db.syncedFiles.where('projectId').equals(projectId).delete();
      await db.projects.delete(projectId);
    }
  );
}
