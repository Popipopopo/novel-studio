/**
 * Produce the full set of (path, content) pairs this project should own in
 * the remote repo, from current Dexie state. Used by push to diff against
 * what's already there.
 */

import { db } from '../../db/database';
import { canonicalHash } from '../markdown';
import {
  AGENTS_MD_PATH,
  PROJECT_JSON_PATH,
  arcMetadataPath,
  chapterMdPath,
  chapterMetadataPath,
  commentPath,
  revisionPath,
  volumeMetadataPath,
} from './paths';
import {
  arcToJson,
  chapterMetadataToJson,
  chapterToMarkdown,
  commentToJson,
  projectToJson,
  revisionToJson,
  volumeToJson,
} from './serialize';
import { renderAgentsMd } from './agents-md';

export interface LocalSnapshotEntry {
  path: string;
  content: string;
  /** Local hash; for chapters this is the canonical body hash; for JSON it hashes the serialized content. */
  hash: string;
}

export interface LocalSnapshot {
  entries: LocalSnapshotEntry[];
  pathIndex: Map<string, LocalSnapshotEntry>;
}

function textHash(s: string): string {
  return canonicalHash(s);
}

export async function buildLocalSnapshot(projectId: string): Promise<LocalSnapshot> {
  const project = await db.projects.get(projectId);
  if (!project) throw new Error('项目不存在：' + projectId);
  const [volumes, arcs, chapters, comments, revisions, cfg] = await Promise.all([
    db.volumes.where('projectId').equals(projectId).toArray(),
    db.arcs.where('projectId').equals(projectId).toArray(),
    db.chapters
      .where('projectId')
      .equals(projectId)
      .and((c) => !c.deletedAt)
      .toArray(),
    db.comments.where('projectId').equals(projectId).toArray(),
    db.revisions.where('projectId').equals(projectId).toArray(),
    db.syncConfigs.get(projectId),
  ]);

  const chaptersByUid = new Map(chapters.map((c) => [c.uid, c]));

  const entries: LocalSnapshotEntry[] = [];

  entries.push({
    path: PROJECT_JSON_PATH,
    content: projectToJson(project, { directEditAllowed: cfg?.directEditAllowed ?? false }),
    hash: '',
  });

  entries.push({
    path: AGENTS_MD_PATH,
    content: renderAgentsMd({
      projectTitle: project.title,
      directEditAllowed: cfg?.directEditAllowed ?? false,
    }),
    hash: '',
  });

  for (const v of volumes) {
    entries.push({ path: volumeMetadataPath(v.id), content: volumeToJson(v), hash: '' });
  }
  for (const a of arcs) {
    entries.push({ path: arcMetadataPath(a.id), content: arcToJson(a), hash: '' });
  }
  for (const ch of chapters) {
    entries.push({
      path: chapterMdPath(ch),
      content: chapterToMarkdown(ch),
      hash: '',
    });
    entries.push({
      path: chapterMetadataPath(ch),
      content: chapterMetadataToJson(ch),
      hash: '',
    });
  }
  for (const c of comments) {
    const chUid = chaptersByUid.get(c.chapterId)?.uid ??
      chapters.find((ch) => ch.id === c.chapterId)?.uid;
    if (!chUid) continue;
    entries.push({
      path: commentPath(c, chUid),
      content: commentToJson(c),
      hash: '',
    });
  }
  for (const r of revisions) {
    entries.push({ path: revisionPath(r), content: revisionToJson(r), hash: '' });
  }

  for (const e of entries) e.hash = textHash(e.content);

  return {
    entries,
    pathIndex: new Map(entries.map((e) => [e.path, e])),
  };
}
