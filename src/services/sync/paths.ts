/**
 * Remote-repo path conventions.
 *
 * Chapters are addressed by stable UID — NOT by title or volume — so title
 * renames and chapter moves between volumes never cause file renames. The
 * volume/order information lives in metadata sidecars.
 */

import type { Chapter, CommentThread, ProposedRevision } from '../../models/types';

export const PROJECT_JSON_PATH = 'project.json';
export const AGENTS_MD_PATH = 'AGENTS.md';

export function chapterMdPath(ch: Pick<Chapter, 'uid' | 'line'>): string {
  const line = (ch.line ?? 'B').trim() || 'B';
  return `manuscript/${line}-line/ch-${ch.uid}.md`;
}

export function chapterMetadataPath(ch: Pick<Chapter, 'uid'>): string {
  return `metadata/chapters/${ch.uid}.json`;
}

export function volumeMetadataPath(volumeId: string): string {
  return `metadata/volumes/${volumeId}.json`;
}

export function arcMetadataPath(arcId: string): string {
  return `metadata/arcs/${arcId}.json`;
}

export function commentPath(c: Pick<CommentThread, 'id' | 'chapterId'>, chapterUid: string): string {
  return `comments/${chapterUid}/${c.id}.json`;
}

export function revisionPath(r: Pick<ProposedRevision, 'id'>): string {
  return `revisions/${r.id}.json`;
}

/** Parse a remote path back into (kind, ids). Returns null if unrecognised. */
export type ParsedPath =
  | { kind: 'chapter-md'; uid: string; line: string }
  | { kind: 'chapter-meta'; uid: string }
  | { kind: 'volume-meta'; volumeId: string }
  | { kind: 'arc-meta'; arcId: string }
  | { kind: 'comment'; chapterUid: string; commentId: string }
  | { kind: 'revision'; revId: string }
  | { kind: 'project' }
  | { kind: 'agents' }
  | { kind: 'other'; path: string };

export function parsePath(path: string): ParsedPath {
  if (path === PROJECT_JSON_PATH) return { kind: 'project' };
  if (path === AGENTS_MD_PATH) return { kind: 'agents' };
  const chMd = /^manuscript\/([^/]+)-line\/ch-([^/]+)\.md$/.exec(path);
  if (chMd) return { kind: 'chapter-md', line: chMd[1], uid: chMd[2] };
  const chMeta = /^metadata\/chapters\/([^/]+)\.json$/.exec(path);
  if (chMeta) return { kind: 'chapter-meta', uid: chMeta[1] };
  const volMeta = /^metadata\/volumes\/([^/]+)\.json$/.exec(path);
  if (volMeta) return { kind: 'volume-meta', volumeId: volMeta[1] };
  const arcMeta = /^metadata\/arcs\/([^/]+)\.json$/.exec(path);
  if (arcMeta) return { kind: 'arc-meta', arcId: arcMeta[1] };
  const cmt = /^comments\/([^/]+)\/([^/]+)\.json$/.exec(path);
  if (cmt) return { kind: 'comment', chapterUid: cmt[1], commentId: cmt[2] };
  const rev = /^revisions\/([^/]+)\.json$/.exec(path);
  if (rev) return { kind: 'revision', revId: rev[1] };
  return { kind: 'other', path };
}
