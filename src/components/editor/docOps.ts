/**
 * Doc-level transforms that run OUTSIDE the editor instance — used when we
 * need to turn an in-memory TipTap JSON doc into a "canonical" doc (no
 * pending revision marks) before persisting, or when we rebuild the editor
 * overlay view from canonical + pending revisions.
 */

type Node = any;

/**
 * Return a NEW doc with all pending-revision overlay stripped:
 *   - delete text ranges carrying `revInsert` mark (drop the text entirely)
 *   - remove `revDelete` mark from text nodes (keep the underlying text)
 *   - leave `comment` marks alone — those are canonical
 */
export function stripPendingRevisions(doc: Node): Node {
  if (!doc || !Array.isArray(doc.content)) return doc;
  return {
    ...doc,
    content: doc.content.map(walkBlock).filter(Boolean),
  };
}

function walkBlock(node: Node): Node | null {
  if (!node) return null;
  if (!Array.isArray(node.content)) return node;
  const kids: Node[] = [];
  for (const c of node.content) {
    if (c.type === 'text') {
      const marks = c.marks ?? [];
      const isInsert = marks.some((m: any) => m.type === 'revInsert');
      if (isInsert) continue; // drop proposed-insertion text
      const kept = marks.filter((m: any) => m.type !== 'revDelete');
      kids.push({ ...c, marks: kept.length ? kept : undefined });
    } else {
      const w = walkBlock(c);
      if (w) kids.push(w);
    }
  }
  // Drop empty paragraphs that came from dropping a full line? Keep for now;
  // ProseMirror is fine with empty paragraphs.
  return { ...node, content: kids };
}

/** Extract plain NFC text from a doc (walking all text nodes). */
export function docPlainText(doc: Node): string {
  const parts: string[] = [];
  const walk = (n: Node) => {
    if (!n) return;
    if (n.type === 'text' && typeof n.text === 'string') {
      parts.push(n.text);
    }
    // insert a newline between paragraphs & headings to mimic rendered text
    if (Array.isArray(n.content)) {
      n.content.forEach(walk);
      if (n.type === 'paragraph' || n.type === 'heading') parts.push('\n');
    }
  };
  walk(doc);
  return parts.join('').normalize('NFC');
}

/** Walk every text node, yielding (text, marks). */
export function forEachTextRun(
  doc: Node,
  cb: (text: string, marks: any[], path: number[]) => void
) {
  const walk = (n: Node, path: number[]) => {
    if (!n) return;
    if (n.type === 'text') cb(n.text ?? '', n.marks ?? [], path);
    if (Array.isArray(n.content)) {
      n.content.forEach((c: Node, i: number) => walk(c, [...path, i]));
    }
  };
  walk(doc, []);
}

/** Collect every (mark-name → markId) tuple present in the doc. */
export function collectMarkIds(doc: Node, markName: string, idAttr: string): Set<string> {
  const ids = new Set<string>();
  forEachTextRun(doc, (_t, marks) => {
    for (const m of marks) if (m.type === markName && m.attrs?.[idAttr]) ids.add(m.attrs[idAttr]);
  });
  return ids;
}
