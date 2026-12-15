/** Template for the AGENTS.md file we write into every novel-manuscript repo. */

export function renderAgentsMd(opts: {
  projectTitle: string;
  directEditAllowed: boolean;
}): string {
  return `# AGENTS.md — ${opts.projectTitle}

This repository is a Novel Studio manuscript store.
External AI assistants (ChatGPT, Claude, etc.) read and update it here;
the human author reviews changes in Novel Studio (https://popipopopo.github.io/novel-studio/).

## Canonical source of truth

- The only authoritative manuscript text is in \`manuscript/**/*.md\` (one file per chapter).
- Everything else (metadata, comments, revisions) is derived data in sidecar JSON.
- Do NOT edit TipTap JSON representations. Do NOT invent a parallel source.

## Directory layout

\`\`\`
project.json                       ← project settings (incl. directEditAllowed)
manuscript/
  <line>-line/
    ch-<uid>.md                    ← chapter body, YAML frontmatter at top
metadata/
  chapters/<uid>.json              ← order, outline, timestamps
  volumes/<uid>.json
  arcs/<uid>.json
comments/<chapterUid>/<id>.json    ← inline + chapter-level comments
revisions/<id>.json                ← AI Inbox: proposals waiting for author review
\`\`\`

## Chapter identity

- A chapter's stable identity is its \`uid\` (frontmatter + filename).
- \`title\`, \`line\`, volume, order can change WITHOUT changing \`uid\`.
- Never rename a file to "update" a chapter; edit the file in place.
- A new chapter = a new file named \`ch-<uid>.md\` where \`uid\` is any
  unique string you generate (nanoid-style is fine, avoid slashes).

## Reading

1. Open \`project.json\` for the project title and whether direct edits are
   allowed (see below).
2. List \`manuscript/<line>-line/\` for the story line you want to read.
3. For a chapter's narrative context (outline, small events, foreshadowing),
   open \`metadata/chapters/<uid>.json\`.
4. For un-resolved author questions on a chapter, open
   \`comments/<chapterUid>/*.json\` and filter \`resolved: false\`.

## Proposing a revision (the default protocol)

Create a new file \`revisions/rev-<timestamp>-<slug>.json\`:

\`\`\`json
{
  "schemaVersion": 2,
  "id": "rev-2026-12-14-7f3a",
  "projectId": "<project id from project.json>",
  "chapterId": "<chapter uid, same as filename>",
  "author": "chatgpt",
  "operation": "replace",
  "originalText": "\\u201c我爱你。\\u201d",
  "proposedText": "\\u201c我爱你。我们一定还能再见的。\\u201d",
  "anchor": {
    "prefix": "霜将她的手贴在脸上。",
    "target": "\\u201c我爱你。\\u201d",
    "suffix": "珏望着她，眼前的光越来越亮。"
  },
  "reason": "调整人物最后的心理预期及情绪表达",
  "baseManuscriptHash": "<hash printed at the end of this file for that chapter>",
  "state": "pending",
  "createdAt": "2026-12-14T10:30:00Z",
  "origin": "remote"
}
\`\`\`

- \`anchor.prefix\` and \`anchor.suffix\` are ~20 chars of surrounding text,
  unmodified. Novel Studio locates the target by matching
  \`prefix + target + suffix\`. Offsets are NOT used.
- If \`target\` occurs multiple times, your prefix and suffix must make the
  intended occurrence unique. If you cannot, split the change into
  multiple proposals, each with a distinct anchor.
- \`baseManuscriptHash\` is the canonical hash for the chapter body at the
  commit you read from. Novel Studio uses it to detect whether the author
  has edited the chapter since then; if so, the anchor is re-verified.
- For \`operation: "insert"\`, \`originalText\` is empty and the anchor's
  \`target\` is the insertion point marker (an existing sentence after which
  the new text should appear).
- For \`operation: "delete"\`, \`proposedText\` is empty.
- To group related edits across one AI turn, set the same \`batchId\` on all
  of them. The author can accept/reject them individually.

## Adding a new chapter

1. Generate a fresh \`uid\` (e.g. 12-char nanoid). Do not reuse an existing
   one.
2. Write \`manuscript/<line>-line/ch-<uid>.md\` with frontmatter:

\`\`\`
---
uid: <uid>
title: 第 X 章 · 标题
line: B
status: draft
---

正文内容。
\`\`\`

3. Also write \`metadata/chapters/<uid>.json\` with order/arcId. If you
   don't know \`arcId\`, create the chapter as "unassigned" — the human will
   place it.

## Direct edits to canonical text

- Direct edits (bypassing the revision flow) are ${
    opts.directEditAllowed ? 'ALLOWED' : 'NOT ALLOWED'
  } for this project per \`project.json → directEditAllowed\`.
${
  opts.directEditAllowed
    ? '- Even when allowed, prefer revisions for substantive prose changes.\n- Always create a Git commit per logical change; one commit per chapter.'
    : '- Submit every prose change as a revision in \\`revisions/*.json\\`.\n- The only direct edits permitted are: adding new chapter files, writing new revision/comment sidecars, and fixing typos in your own earlier revision JSON.'
}

## Hard rules (please respect)

1. Do not overwrite a chapter you have not just re-read at the current HEAD.
2. Do not delete, resolve, or rewrite unresolved comment threads.
3. Do not delete snapshot files.
4. Do not touch chapters outside the one you were asked about.
5. Do not invent canonical worldbuilding facts; if you need setting info
   that isn't in the metadata, ask the author in a comment.
6. If an anchor you want to use occurs more than once, DO NOT GUESS.
   Return \`"state": "conflict"\` instead and explain in \`reason\`.

## Reading the author's decisions

After the author reviews your revisions, Novel Studio pushes updated JSONs
with \`state\` set to \`accepted\` or \`rejected\`. Re-read \`revisions/\` to
see outcomes. For accepted changes, the corresponding chapter \`.md\` now
contains the new text, and \`baseManuscriptHash\` has changed.
`;
}
