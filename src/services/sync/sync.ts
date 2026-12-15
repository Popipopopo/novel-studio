/**
 * Pull + Push orchestration.
 *
 * Correctness properties we must preserve:
 *   - Pull is pinned to a specific commit SHA; concurrent remote changes
 *     don't poison a running pull.
 *   - Pull applies DB updates via a single Dexie transaction. Partial
 *     writes on error are impossible.
 *   - Pull never overwrites a locally-dirty file silently. If the remote
 *     and local both changed a file since last sync, we keep the local
 *     edit and surface the conflict.
 *   - Push uses non-force ref update. If the remote HEAD moved, the PATCH
 *     fails; we surface the error and keep local state intact. SyncConfig
 *     is only updated after full success.
 *   - Already-resolved revisions are NOT revived on re-pull.
 */

import { db } from '../../db/database';
import type {
  Chapter,
  CommentThread,
  ProposedRevision,
  SyncConfig,
  SyncedFile,
  Volume,
  StoryArc,
} from '../../models/types';
import {
  GhRepoRef,
  GitHubError,
  assertPrivate,
  createBlob,
  createCommit,
  createTree,
  ensureBranch,
  getBlobUtf8,
  getCommit,
  getRef,
  getTree,
  updateRef,
} from './github';
import { buildLocalSnapshot } from './snapshot';
import { parsePath } from './paths';
import {
  parseArc,
  parseChapterMarkdown,
  parseChapterMetadata,
  parseComment,
  parseRevision,
  parseVolume,
} from './serialize';
import { nowISO, newId } from '../../utils/id';
import { canonicalHash } from '../markdown';
import { docPlainText } from '../../components/editor/docOps';
import { countChinese } from '../../utils/wordCount';

export type ConflictKind =
  | 'remote-also-changed'
  | 'anchor-missing'
  | 'anchor-ambiguous';

export interface PushResult {
  commitSha: string;
  changed: number;
  deleted: number;
  message: string;
}

export interface PullResult {
  commitSha: string;
  applied: number;
  conflicts: Array<{ path: string; kind: ConflictKind }>;
  skippedLocalDirty: string[];
  message: string;
}

interface SyncCtx {
  pat: string;
  cfg: SyncConfig;
  ref: GhRepoRef;
}

async function buildCtx(pat: string, projectId: string): Promise<SyncCtx> {
  const cfg = await db.syncConfigs.get(projectId);
  if (!cfg) throw new Error('该项目尚未配置 GitHub 同步。');
  return {
    pat,
    cfg,
    ref: { owner: cfg.owner, repo: cfg.repo, branch: cfg.branch },
  };
}

/* ------------------------------------------------------------------ */
/* PUSH                                                                 */
/* ------------------------------------------------------------------ */

export async function pushProject(
  pat: string,
  projectId: string,
  message?: string
): Promise<PushResult> {
  const ctx = await buildCtx(pat, projectId);

  // Hard guard: only private repos.
  await assertPrivate(ctx.pat, ctx.ref.owner, ctx.ref.repo);

  await ensureBranch(ctx.pat, ctx.ref);

  const snap = await buildLocalSnapshot(projectId);

  // Fetch known-remote blob shas from syncedFiles. Compute diff.
  const synced = await db.syncedFiles
    .where('projectId')
    .equals(projectId)
    .toArray();
  const syncedByPath = new Map(synced.map((s) => [s.path, s]));

  const additions: Array<{ path: string; content: string }> = [];
  for (const e of snap.entries) {
    const prev = syncedByPath.get(e.path);
    if (!prev || prev.localHash !== e.hash) additions.push(e);
  }

  // Deletions: paths we had synced but no longer produce.
  const currentPaths = new Set(snap.entries.map((e) => e.path));
  const deletions: string[] = [];
  for (const s of synced) {
    if (!currentPaths.has(s.path)) deletions.push(s.path);
  }

  if (additions.length === 0 && deletions.length === 0) {
    return {
      commitSha: ctx.cfg.lastCommitSha ?? '',
      changed: 0,
      deleted: 0,
      message: '没有待同步的改动。',
    };
  }

  // Pre-upload blobs for additions so the tree call is lean.
  const blobShas = new Map<string, string>();
  for (const a of additions) {
    const sha = await createBlob(ctx.pat, ctx.ref, a.content);
    blobShas.set(a.path, sha);
  }

  // Find the base tree: if we have a known commit, use its tree; else the
  // current HEAD's tree.
  const head = await getRef(ctx.pat, ctx.ref);
  const base = await getCommit(ctx.pat, ctx.ref, head.sha);

  const treeEntries = [
    ...additions.map((a) => ({
      path: a.path,
      mode: '100644' as const,
      type: 'blob' as const,
      sha: blobShas.get(a.path)!,
    })),
    ...deletions.map((p) => ({
      path: p,
      mode: '100644' as const,
      type: 'blob' as const,
      sha: null,
    })),
  ];

  const newTree = await createTree(ctx.pat, ctx.ref, base.tree, treeEntries);

  // Only one parent — we extend linearly from current HEAD.
  const msg =
    message ??
    `novel-studio sync: ${additions.length} changed, ${deletions.length} removed`;
  const commitSha = await createCommit(ctx.pat, ctx.ref, msg, newTree, [head.sha]);

  // Non-force ref update. If this fails, local state is untouched.
  try {
    await updateRef(ctx.pat, ctx.ref, commitSha);
  } catch (e) {
    if (e instanceof GitHubError && e.status === 422) {
      throw new Error(
        '远端分支在本次 push 过程中又有新提交。本地未改动；请先执行 Pull 合并再 Push。'
      );
    }
    throw e;
  }

  // Persist new sync state AFTER the ref update succeeds.
  await db.transaction('rw', [db.syncConfigs, db.syncedFiles], async () => {
    for (const a of additions) {
      const id = projectId + '|' + a.path;
      const row: SyncedFile = {
        id,
        projectId,
        path: a.path,
        blobSha: blobShas.get(a.path)!,
        localHash: snap.pathIndex.get(a.path)!.hash,
        lastSyncedAt: nowISO(),
      };
      await db.syncedFiles.put(row);
    }
    for (const p of deletions) {
      await db.syncedFiles.delete(projectId + '|' + p);
    }
    await db.syncConfigs.put({
      ...ctx.cfg,
      lastCommitSha: commitSha,
      lastPushedAt: nowISO(),
    });
  });

  return {
    commitSha,
    changed: additions.length,
    deleted: deletions.length,
    message: `已推送：${additions.length} 个改动，${deletions.length} 个删除。`,
  };
}

/* ------------------------------------------------------------------ */
/* PULL                                                                 */
/* ------------------------------------------------------------------ */

export async function pullProject(
  pat: string,
  projectId: string
): Promise<PullResult> {
  const ctx = await buildCtx(pat, projectId);

  // 1. Pin HEAD SHA.
  const head = await getRef(ctx.pat, ctx.ref);
  const pinned = head.sha;

  // 2. Short-circuit: nothing to pull.
  if (ctx.cfg.lastCommitSha === pinned) {
    return {
      commitSha: pinned,
      applied: 0,
      conflicts: [],
      skippedLocalDirty: [],
      message: '本地已是最新。',
    };
  }

  const commit = await getCommit(ctx.pat, ctx.ref, pinned);
  const remoteTree = await getTree(ctx.pat, ctx.ref, commit.tree);

  const snap = await buildLocalSnapshot(projectId);
  const localByPath = snap.pathIndex;
  const synced = await db.syncedFiles.where('projectId').equals(projectId).toArray();
  const syncedByPath = new Map(synced.map((s) => [s.path, s]));

  // 3. Decide what to apply.
  const toDownload: Array<{ path: string; blobSha: string }> = [];
  const conflicts: PullResult['conflicts'] = [];
  const skippedLocalDirty: string[] = [];

  const remotePaths = new Set<string>();
  for (const t of remoteTree) {
    if (t.type !== 'blob') continue;
    remotePaths.add(t.path);
    const prev = syncedByPath.get(t.path);
    const localNow = localByPath.get(t.path);
    const remoteChanged = !prev || prev.blobSha !== t.sha;
    const localDirty = localNow && prev && localNow.hash !== prev.localHash;

    if (!remoteChanged) continue; // same on both sides
    if (localDirty) {
      // Local edits AND remote edits since last sync: don't silently apply.
      conflicts.push({ path: t.path, kind: 'remote-also-changed' });
      skippedLocalDirty.push(t.path);
      continue;
    }
    toDownload.push({ path: t.path, blobSha: t.sha });
  }

  // Remote deletions (paths we have synced but remote tree no longer contains).
  const remoteDeletions: string[] = [];
  for (const s of synced) {
    if (!remotePaths.has(s.path)) {
      const localNow = localByPath.get(s.path);
      const localDirty = localNow && localNow.hash !== s.localHash;
      if (localDirty) {
        conflicts.push({ path: s.path, kind: 'remote-also-changed' });
        skippedLocalDirty.push(s.path);
      } else {
        remoteDeletions.push(s.path);
      }
    }
  }

  // 4. Download blobs (outside transaction; network I/O).
  const blobContents = new Map<string, string>();
  for (const d of toDownload) {
    blobContents.set(d.path, await getBlobUtf8(ctx.pat, ctx.ref, d.blobSha));
  }

  // 5. Apply atomically.
  let applied = 0;
  await db.transaction(
    'rw',
    [
      db.chapters,
      db.comments,
      db.revisions,
      db.volumes,
      db.arcs,
      db.projects,
      db.syncConfigs,
      db.syncedFiles,
    ],
    async () => {
      // Helper to look up a chapter by uid within this project.
      const chapterByUid = async (uid: string): Promise<Chapter | undefined> => {
        return db.chapters
          .where('uid')
          .equals(uid)
          .and((c) => c.projectId === projectId)
          .first();
      };

      for (const d of toDownload) {
        const content = blobContents.get(d.path)!;
        const parsed = parsePath(d.path);
        switch (parsed.kind) {
          case 'chapter-md': {
            const ch = await chapterByUid(parsed.uid);
            const info = parseChapterMarkdown(content);
            const plain = docPlainText(info.contentJSON);
            const { characters } = countChinese(plain);
            if (ch) {
              await db.chapters.update(ch.id, {
                title: info.title,
                line: info.line,
                contentJSON: info.contentJSON,
                plainText: plain,
                wordCount: characters,
                updatedAt: nowISO(),
              });
            } else {
              // New chapter from remote. Use a placeholder arcId; the metadata
              // sidecar below will fix it if present.
              const id = newId();
              const newCh: Chapter = {
                id,
                uid: info.uid || id,
                projectId,
                arcId: '',
                title: info.title,
                line: info.line,
                contentJSON: info.contentJSON,
                plainText: plain,
                wordCount: characters,
                status: (info.status as any) ?? 'draft',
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
                order: 9999,
                createdAt: nowISO(),
                updatedAt: nowISO(),
              };
              await db.chapters.add(newCh);
            }
            break;
          }
          case 'chapter-meta': {
            const patch = parseChapterMetadata(content);
            const ch = await chapterByUid(parsed.uid);
            if (ch) {
              await db.chapters.update(ch.id, {
                order: patch.order ?? ch.order,
                arcId: patch.arcId ?? ch.arcId,
                status: patch.status ?? ch.status,
                outline: patch.outline ?? ch.outline,
                updatedAt: nowISO(),
              });
            }
            break;
          }
          case 'volume-meta': {
            const v = parseVolume(content) as Volume;
            if (v.projectId !== projectId) break;
            await db.volumes.put(v);
            break;
          }
          case 'arc-meta': {
            const a = parseArc(content) as StoryArc;
            if (a.projectId !== projectId) break;
            await db.arcs.put(a);
            break;
          }
          case 'comment': {
            const c = parseComment(content) as CommentThread;
            if (c.projectId !== projectId) break;
            await db.comments.put(c);
            break;
          }
          case 'revision': {
            const r = parseRevision(content) as ProposedRevision;
            if (r.projectId !== projectId) break;
            // Idempotency: do not revive an already-resolved local revision
            // just because the remote JSON is still "pending".
            const existing = await db.revisions.get(r.id);
            if (
              existing &&
              (existing.state === 'accepted' ||
                existing.state === 'rejected' ||
                existing.state === 'superseded')
            ) {
              break;
            }
            await db.revisions.put({ ...r, origin: 'remote' });
            break;
          }
          default:
            break;
        }
        applied++;
      }

      // Apply remote deletions.
      for (const p of remoteDeletions) {
        const parsed = parsePath(p);
        if (parsed.kind === 'comment') {
          const prev = await db.comments
            .where('chapterId')
            .anyOf([]) // dummy
            .first();
          // We don't have a direct index by path; walk comments with matching id.
          await db.comments.delete(parsed.commentId);
        } else if (parsed.kind === 'revision') {
          await db.revisions.delete(parsed.revId);
        }
        // Chapter / metadata deletions: ignore in MVP (would be destructive).
        await db.syncedFiles.delete(projectId + '|' + p);
      }

      // Update syncedFiles for applied downloads.
      for (const d of toDownload) {
        const localNow = localByPath.get(d.path);
        const content = blobContents.get(d.path)!;
        await db.syncedFiles.put({
          id: projectId + '|' + d.path,
          projectId,
          path: d.path,
          blobSha: d.blobSha,
          localHash: localNow?.hash ?? canonicalHash(content),
          lastSyncedAt: nowISO(),
        });
      }

      // Advance sync state ONLY on full success.
      await db.syncConfigs.put({
        ...ctx.cfg,
        lastCommitSha: pinned,
        lastPulledAt: nowISO(),
      });
    }
  );

  return {
    commitSha: pinned,
    applied,
    conflicts,
    skippedLocalDirty,
    message:
      `已从 ${pinned.slice(0, 7)} 拉取 ${applied} 个变更。` +
      (conflicts.length ? ` ⚠ ${conflicts.length} 个冲突已保留本地。` : ''),
  };
}

/* ------------------------------------------------------------------ */
/* Configuration                                                        */
/* ------------------------------------------------------------------ */

export async function saveSyncConfig(cfg: SyncConfig) {
  await db.syncConfigs.put(cfg);
}

export async function clearSyncState(projectId: string) {
  await db.transaction('rw', [db.syncConfigs, db.syncedFiles], async () => {
    await db.syncedFiles.where('projectId').equals(projectId).delete();
    await db.syncConfigs.delete(projectId);
  });
}

export async function getSyncConfig(projectId: string): Promise<SyncConfig | undefined> {
  return db.syncConfigs.get(projectId);
}

/** Verify PAT + repo accessibility + private flag. Returns a display string. */
export async function verifyConnection(
  pat: string,
  owner: string,
  repo: string
): Promise<string> {
  await assertPrivate(pat, owner, repo);
  return `已连接 ${owner}/${repo}（私有）`;
}
