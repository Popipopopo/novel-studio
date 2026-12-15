// Core entity types. All IDs are UUID-like strings (nanoid).
// Schema version is incremented whenever the persisted shape changes.

export const SCHEMA_VERSION = 2;

export type ID = string;
export type ISO = string; // ISO-8601 timestamp

export type WritingStatus =
  | 'not_started'
  | 'outline'
  | 'draft'
  | 'revising'
  | 'done';

export const WritingStatusLabel: Record<WritingStatus, string> = {
  not_started: '未开始',
  outline: '大纲中',
  draft: '初稿',
  revising: '修改中',
  done: '已完成',
};

export type EventStatus = 'todo' | 'done' | 'revise';
export const EventStatusLabel: Record<EventStatus, string> = {
  todo: '待写',
  done: '已写',
  revise: '待修改',
};

export interface NovelProject {
  id: ID;
  title: string;
  synopsis?: string;
  schemaVersion: number;
  isDemo?: boolean;
  archived?: boolean;
  createdAt: ISO;
  updatedAt: ISO;
  order: number;
}

export interface Volume {
  id: ID;
  projectId: ID;
  title: string;
  description?: string;
  order: number;
  collapsed?: boolean;
  createdAt: ISO;
  updatedAt: ISO;
}

export interface StoryArc {
  id: ID;
  projectId: ID;
  volumeId: ID;
  title: string;
  summary?: string;
  centralConflict?: string;
  startingState?: string;
  keyDevelopments?: string;
  endingState?: string;
  status?: WritingStatus;
  order: number;
  collapsed?: boolean;
  createdAt: ISO;
  updatedAt: ISO;
}

export interface SceneEvent {
  id: ID;
  title: string;
  description?: string;
  purpose?: string;
  characters?: string[];
  status: EventStatus;
  order: number;
}

export interface ChapterOutline {
  summary?: string;
  narrativeGoal?: string;
  characterDevelopment?: string;
  foreshadowingPlanted?: string;
  foreshadowingResolved?: string;
  endingHook?: string;
  notes?: string;
  events: SceneEvent[];
}

export interface Chapter {
  id: ID;
  /**
   * Stable UID used as the chapter's filename in the remote repo. Independent
   * of `id` so we can migrate legacy rows (where uid === id). Changing the
   * chapter title or moving the chapter between volumes does NOT change uid.
   */
  uid: ID;
  projectId: ID;
  arcId: ID;
  title: string;
  /**
   * Optional story-line tag (e.g. "B", "A", "A1"). Used in the remote repo
   * path `manuscript/<line>-line/ch-<uid>.md`. Defaults to "B".
   */
  line?: string;
  /**
   * TipTap JSON document for the CANONICAL (clean, already-accepted) manuscript.
   * Must NEVER contain `revInsert` / `revDelete` marks — those live only on
   * the live editor view and inside `ProposedRevision` rows.
   */
  contentJSON: unknown;
  /** Plain text cache of canonical content for word count & search. */
  plainText: string;
  wordCount: number;
  status: WritingStatus;
  outline: ChapterOutline;
  order: number;
  deletedAt?: ISO;
  createdAt: ISO;
  updatedAt: ISO;
}

export interface CommentMessage {
  id: ID;
  authorKind: 'human' | 'ai';
  body: string;
  createdAt: ISO;
}

/** prefix+target+suffix envelope — see services/anchor.ts */
export interface Anchor {
  prefix: string;
  target: string;
  suffix: string;
}

export interface CommentThread {
  id: ID; // same id used in the `data-comment-id` attribute in the editor
  projectId: ID;
  chapterId: ID;
  /**
   * Persisted anchor envelope. We use prefix+target+suffix instead of a raw
   * offset so comments survive sync round-trips (markdown → doc).
   * Legacy rows may have only `anchorText`; the v2 migration back-fills
   * `anchor = { prefix:'', target: anchorText, suffix:'' }`.
   */
  anchor?: Anchor;
  /** Legacy field kept for compatibility. */
  anchorText?: string;
  /** Whether the anchor is still present in the document. */
  orphaned?: boolean;
  /** Chapter-level comment (no inline anchor). */
  chapterLevel?: boolean;
  resolved: boolean;
  messages: CommentMessage[];
  createdAt: ISO;
  updatedAt: ISO;
}

/**
 * A proposed revision. Instead of keeping fragile character offsets we store
 * ProseMirror step-like operations embedded directly as marks in a
 * "pending" view of the chapter content. The accepted manuscript stays in
 * `Chapter.contentJSON`; the pending-view JSON is kept here.
 */
export type RevisionState =
  | 'pending'
  | 'accepted'
  | 'rejected'
  | 'conflict'
  | 'superseded';

export type RevisionOperation = 'replace' | 'insert' | 'delete' | 'new_chapter';

export type RevisionOrigin = 'local' | 'remote';

export interface ProposedRevision {
  id: ID;
  projectId: ID;
  chapterId: ID;
  /** "human" for author-created, "chatgpt"/"claude"/… for remote AI drafts. */
  author: string;
  reason?: string;
  operation: RevisionOperation;
  /** Snapshot of the original selected text (what the AI was asked about). */
  originalText: string;
  /** Snapshot of the proposed replacement. */
  proposedText: string;
  /**
   * Anchor envelope (preferred).  Legacy rows may lack this — the editor will
   * fall back to `originalText` as `target`.
   */
  anchor?: Anchor;
  /**
   * Hash of the canonical markdown body at the time the proposal was created.
   * See services/markdown canonicalHash().
   */
  baseManuscriptHash: string;
  /**
   * The remote blob SHA the AI saw. If the local chapter's `syncedBlobSha` no
   * longer matches, we revalidate via anchor before applying.
   */
  baseChapterBlobSha?: string;
  /** Links back to the comment that motivated this revision, if any. */
  commentId?: ID;
  /** Group id for a batch of related revisions (one AI turn → one batch). */
  batchId?: ID;
  /** Where this revision came from. */
  origin: RevisionOrigin;
  /** Remote sidecar path (for round-tripping state updates). */
  remotePath?: string;
  state: RevisionState;
  createdAt: ISO;
  resolvedAt?: ISO;
}

export interface ChapterSnapshot {
  id: ID;
  projectId: ID;
  chapterId: ID;
  reason: string;
  contentJSON: unknown;
  wordCount: number;
  createdAt: ISO;
}

export interface AppMeta {
  key: string;
  value: unknown;
}

/* ------------------------------------------------------------------ */
/* GitHub Sync                                                         */
/* ------------------------------------------------------------------ */

export interface SyncConfig {
  projectId: ID;
  owner: string;
  repo: string;
  branch: string; // e.g. "main"
  /** `refs/heads/<branch>` SHA at last successful sync. */
  lastCommitSha?: string;
  lastPulledAt?: ISO;
  lastPushedAt?: ISO;
  /**
   * Agreed convention: whether direct edits by external AI are allowed.
   * Copied into `project.json` in the remote repo. NOT a security mechanism
   * — only an honor-system flag that AGENTS.md documents.
   */
  directEditAllowed: boolean;
}

/** Per-file blob SHA cache from the last known state of the remote tree. */
export interface SyncedFile {
  id: ID; // projectId + '|' + path
  projectId: ID;
  path: string;
  blobSha: string;
  /** Hash of the canonical content we wrote locally. */
  localHash?: string;
  lastSyncedAt: ISO;
}

export interface BackupFile {
  kind: 'novel-studio-backup';
  schemaVersion: number;
  exportedAt: ISO;
  projects: NovelProject[];
  volumes: Volume[];
  arcs: StoryArc[];
  chapters: Chapter[];
  comments: CommentThread[];
  revisions: ProposedRevision[];
  snapshots: ChapterSnapshot[];
}
