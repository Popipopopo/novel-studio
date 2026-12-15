/**
 * Serialize Novel Studio DB entities to/from remote repo files.
 *
 * Chapter remote form = Markdown with YAML frontmatter (canonical body is
 * what you see below the frontmatter). Comments, revisions, volumes, arcs,
 * and project-level metadata are JSON sidecars.
 *
 * Field ownership rule (documented in AGENTS.md too):
 *   - The frontmatter owns: uid, title, line, status.
 *   - The chapter metadata JSON owns: order (within volume), volumeId, arcId,
 *     outline, timestamps.
 *   - If frontmatter and metadata JSON disagree, frontmatter wins for
 *     title/status (because the AI sees it first when reading the .md),
 *     and metadata wins for ordering fields (because reordering shouldn't
 *     require re-reading every chapter file).
 */

import type {
  Chapter,
  CommentThread,
  NovelProject,
  ProposedRevision,
  StoryArc,
  Volume,
} from '../../models/types';
import {
  canonicalHash,
  docToMarkdown,
  markdownToDoc,
  stripFrontmatter,
} from '../markdown';

const SCHEMA_VERSION = 2;

/* ------------------------------------------------------------------ */
/* Chapter .md                                                          */
/* ------------------------------------------------------------------ */

export function chapterToMarkdown(ch: Chapter): string {
  const fm = yamlFrontmatter({
    uid: ch.uid,
    title: ch.title,
    line: ch.line ?? 'B',
    status: ch.status,
  });
  const body = docToMarkdown(ch.contentJSON);
  return fm + body;
}

export interface ParsedChapterMd {
  uid: string;
  title: string;
  line: string;
  status?: string;
  body: string;
  contentJSON: any;
  canonicalHash: string;
}

export function parseChapterMarkdown(md: string): ParsedChapterMd {
  const { body, frontmatter } = stripFrontmatter(md);
  const fm = parseYamlFrontmatter(frontmatter ?? '');
  return {
    uid: String(fm.uid ?? ''),
    title: String(fm.title ?? '未命名'),
    line: String(fm.line ?? 'B'),
    status: fm.status ? String(fm.status) : undefined,
    body,
    contentJSON: markdownToDoc(body),
    canonicalHash: canonicalHash(md),
  };
}

/* ------------------------------------------------------------------ */
/* Chapter metadata sidecar                                            */
/* ------------------------------------------------------------------ */

export function chapterMetadataToJson(
  ch: Chapter
): string {
  return (
    JSON.stringify(
      {
        schemaVersion: SCHEMA_VERSION,
        uid: ch.uid,
        id: ch.id,
        projectId: ch.projectId,
        arcId: ch.arcId,
        order: ch.order,
        status: ch.status,
        outline: ch.outline,
        createdAt: ch.createdAt,
        updatedAt: ch.updatedAt,
      },
      null,
      2
    ) + '\n'
  );
}

export function parseChapterMetadata(s: string): Partial<Chapter> {
  const j = JSON.parse(s);
  return {
    uid: j.uid,
    id: j.id,
    projectId: j.projectId,
    arcId: j.arcId,
    order: j.order,
    status: j.status,
    outline: j.outline,
    createdAt: j.createdAt,
    updatedAt: j.updatedAt,
  };
}

/* ------------------------------------------------------------------ */
/* Volume / Arc / Project                                              */
/* ------------------------------------------------------------------ */

export function volumeToJson(v: Volume): string {
  return JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...v }, null, 2) + '\n';
}
export function arcToJson(a: StoryArc): string {
  return JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...a }, null, 2) + '\n';
}
export function projectToJson(
  p: NovelProject,
  config: { directEditAllowed: boolean }
): string {
  return (
    JSON.stringify(
      {
        schemaVersion: SCHEMA_VERSION,
        id: p.id,
        title: p.title,
        synopsis: p.synopsis,
        directEditAllowed: config.directEditAllowed,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
      },
      null,
      2
    ) + '\n'
  );
}

export function parseVolume(s: string): Volume {
  const j = JSON.parse(s);
  delete j.schemaVersion;
  return j as Volume;
}
export function parseArc(s: string): StoryArc {
  const j = JSON.parse(s);
  delete j.schemaVersion;
  return j as StoryArc;
}

/* ------------------------------------------------------------------ */
/* Comment / Revision                                                  */
/* ------------------------------------------------------------------ */

export function commentToJson(c: CommentThread): string {
  return JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...c }, null, 2) + '\n';
}
export function parseComment(s: string): CommentThread {
  const j = JSON.parse(s);
  delete j.schemaVersion;
  return j as CommentThread;
}

export function revisionToJson(r: ProposedRevision): string {
  return JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...r }, null, 2) + '\n';
}
export function parseRevision(s: string): ProposedRevision {
  const j = JSON.parse(s);
  delete j.schemaVersion;
  return j as ProposedRevision;
}

/* ------------------------------------------------------------------ */
/* Minimal YAML frontmatter (we only emit/consume flat scalars)        */
/* ------------------------------------------------------------------ */

function yamlFrontmatter(o: Record<string, string | number | boolean | undefined | null>): string {
  const lines = ['---'];
  for (const [k, v] of Object.entries(o)) {
    if (v === undefined || v === null) continue;
    const s = String(v);
    // quote if contains ": or #, or starts with special chars
    const q = /[:#\n]|^[!&*>|%@`]/.test(s);
    lines.push(`${k}: ${q ? JSON.stringify(s) : s}`);
  }
  lines.push('---');
  lines.push('');
  return lines.join('\n');
}

function parseYamlFrontmatter(src: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!src) return out;
  for (const raw of src.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^([A-Za-z0-9_]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    ) {
      try {
        v = JSON.parse(v.replace(/^'/, '"').replace(/'$/, '"'));
      } catch {
        v = v.slice(1, -1);
      }
    }
    out[m[1]] = v;
  }
  return out;
}
