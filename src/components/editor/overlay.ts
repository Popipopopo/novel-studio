/**
 * Materialize pending revisions as editor overlay marks.
 *
 * The CANONICAL manuscript (chapter.contentJSON) never carries revInsert
 * or revDelete marks. On chapter open, we take the pending revisions from
 * the DB, find each one's anchor in the canonical plain text, and inject
 * the overlay marks into the editor.
 *
 * Any revision whose anchor can't be uniquely located is flagged
 * "conflict" and skipped (the Revisions panel surfaces it).
 */

import type { Editor } from '@tiptap/core';
import type { ProposedRevision } from '../../models/types';
import { matchAnchor, type Anchor } from '../../services/anchor';
import { docPlainText } from './docOps';

/** Pure fn: convert a plain-text offset into a ProseMirror doc position. */
export function plainTextOffsetToDocPos(doc: any, offset: number): number {
  // ProseMirror position 0 is before the first node. Text node positions
  // are the resolved positions of their first character.
  let remaining = offset;
  let docPos = 0;
  let found = -1;
  const walk = (node: any) => {
    if (found !== -1) return;
    if (!node) return;
    if (node.type === 'doc') {
      docPos = 0;
      for (const child of node.content ?? []) {
        walk(child);
      }
      return;
    }
    if (node.type === 'text') {
      const len = (node.text ?? '').length;
      if (remaining <= len) {
        found = docPos + remaining;
        return;
      }
      remaining -= len;
      docPos += len;
      return;
    }
    // Block nodes contribute one "open" and one "close" position token in
    // ProseMirror's addressing scheme.
    docPos += 1;
    for (const child of node.content ?? []) {
      walk(child);
      if (found !== -1) return;
    }
    docPos += 1;
  };
  walk(doc);
  if (found !== -1) return found;
  return docPos;
}

export interface MaterializeResult {
  applied: string[];
  conflicts: string[];
}

export function materializePendingRevisions(
  editor: Editor,
  revisions: ProposedRevision[]
): MaterializeResult {
  const applied: string[] = [];
  const conflicts: string[] = [];
  const doc = editor.getJSON();
  const plain = docPlainText(doc);

  const revInsert = editor.schema.marks['revInsert'];
  const revDelete = editor.schema.marks['revDelete'];
  if (!revInsert || !revDelete) return { applied, conflicts };

  // Apply in reverse plain-text order so earlier position arithmetic
  // doesn't shift later ranges we still need to locate.
  const ordered: Array<{
    rev: ProposedRevision;
    match: { from: number; to: number };
  }> = [];
  for (const r of revisions) {
    if (r.state !== 'pending' && r.state !== 'conflict') continue;
    const anchor: Anchor =
      r.anchor ?? { prefix: '', target: r.originalText ?? '', suffix: '' };
    const m = matchAnchor(plain, anchor);
    if (m.kind !== 'unique') {
      conflicts.push(r.id);
      continue;
    }
    ordered.push({ rev: r, match: { from: m.from, to: m.to } });
  }
  ordered.sort((a, b) => b.match.from - a.match.from);

  editor
    .chain()
    .command(({ tr, dispatch }) => {
      for (const { rev, match } of ordered) {
        const fromPlain = match.from;
        const toPlain = match.to;
        const fromDoc = plainTextOffsetToDocPos(doc, fromPlain);
        const toDoc = plainTextOffsetToDocPos(doc, toPlain);
        if (fromDoc < toDoc) {
          tr.addMark(fromDoc, toDoc, revDelete.create({ revId: rev.id }));
        }
        if (rev.proposedText) {
          const insertAt = toDoc;
          tr.insertText(rev.proposedText, insertAt);
          tr.addMark(
            insertAt,
            insertAt + rev.proposedText.length,
            revInsert.create({ revId: rev.id })
          );
        }
        applied.push(rev.id);
      }
      if (dispatch) dispatch(tr);
      return true;
    })
    .run();

  return { applied, conflicts };
}
