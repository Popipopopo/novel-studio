import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import { useEffect, useRef, useState, useCallback } from 'react';
import { MessageCircle, Sparkles } from 'lucide-react';
import { CommentMark, RevInsertMark, RevDeleteMark } from './marks';
import type { Chapter, ProposedRevision } from '../../models/types';
import { markOrphanedComments, saveChapterContent } from '../../db/repo';
import { useAppStore } from '../../store/useAppStore';
import { collectCommentIds } from './revisionOps';
import { useProposeRevisionDialog } from '../revisions/ProposeRevisionDialog';
import { useCommentComposer } from '../comments/CommentComposer';
import { db } from '../../db/database';
import { useLiveQuery } from 'dexie-react-hooks';
import { materializePendingRevisions } from './overlay';
import { buildAnchor } from '../../services/anchor';
import { docPlainText } from './docOps';

interface Props {
  chapter: Chapter;
  onEditorReady?: (editor: any) => void;
}

const SAVE_DEBOUNCE_MS = 700;

export default function ChapterEditor({ chapter, onEditorReady }: Props) {
  const setSaveStatus = useAppStore((s) => s.setSaveStatus);
  const setActiveCommentId = useAppStore((s) => s.setActiveCommentId);
  const setRightTab = useAppStore((s) => s.setRightTab);
  const writeMode = useAppStore((s) => s.writeMode);
  const revisionViewMode = useAppStore((s) => s.revisionViewMode);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [selectionRange, setSelectionRange] = useState<{
    from: number;
    to: number;
    text: string;
    coords: { x: number; y: number } | null;
  } | null>(null);
  const propose = useProposeRevisionDialog();
  const composeComment = useCommentComposer();

  // Pending revisions for this chapter — used to build the overlay on open.
  const pendingRevisions = useLiveQuery(
    () =>
      db.revisions
        .where('chapterId')
        .equals(chapter.id)
        .and((r) => r.state === 'pending' || r.state === 'conflict')
        .toArray(),
    [chapter.id]
  );

  const editor = useEditor(
    {
      extensions: [
        StarterKit.configure({ heading: { levels: [1, 2, 3] } }),
        Placeholder.configure({ placeholder: '从这里开始写作……' }),
        CommentMark,
        RevInsertMark,
        RevDeleteMark,
      ],
      content: chapter.contentJSON as any,
      editable: writeMode !== 'read',
      onUpdate({ editor }) {
        if (saveTimer.current) clearTimeout(saveTimer.current);
        setSaveStatus('saving');
        saveTimer.current = setTimeout(async () => {
          try {
            // saveChapterContent strips pending revision marks before persisting.
            await saveChapterContent(chapter.id, editor.getJSON());
            const ids = collectCommentIds(editor);
            await markOrphanedComments(chapter.id, ids);
            setSaveStatus('saved');
          } catch (e) {
            console.error('[save]', e);
            setSaveStatus('error');
          }
        }, SAVE_DEBOUNCE_MS);
      },
      onSelectionUpdate({ editor }) {
        const { from, to, empty } = editor.state.selection;
        if (empty) {
          setSelectionRange(null);
          return;
        }
        const text = editor.state.doc.textBetween(from, to, ' ');
        try {
          const coords = editor.view.coordsAtPos(from);
          setSelectionRange({
            from,
            to,
            text,
            coords: { x: coords.left, y: coords.top },
          });
        } catch {
          setSelectionRange({ from, to, text, coords: null });
        }
      },
      editorProps: {
        attributes: { class: 'manuscript focus:outline-none' },
        handleClickOn(_view, _pos, _node, _nodePos, event) {
          const target = event.target as HTMLElement;
          const el = target.closest('[data-comment-id]') as HTMLElement | null;
          if (el) {
            const id = el.getAttribute('data-comment-id');
            if (id) {
              setActiveCommentId(id);
              setRightTab('comments');
              return true;
            }
          }
          return false;
        },
      },
    },
    [chapter.id]
  );

  // Rebuild the pending-revision overlay whenever the revisions list for
  // this chapter changes (new / accepted / rejected / pulled). We first
  // reset the editor content to the canonical doc, then materialize
  // overlays — this avoids compounding marks on successive renders.
  const overlayAppliedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!editor || !pendingRevisions) return;
    const key = chapter.id + '|' + pendingRevisions.map((r) => r.id).sort().join(',');
    if (overlayAppliedFor.current === key) return;
    // Reset to canonical (silent — don't trigger autosave).
    editor.commands.setContent(chapter.contentJSON as any, false);
    materializePendingRevisions(editor, pendingRevisions as ProposedRevision[]);
    overlayAppliedFor.current = key;
  }, [editor, pendingRevisions, chapter.id, chapter.contentJSON]);

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(writeMode !== 'read');
  }, [editor, writeMode]);

  useEffect(() => {
    if (editor && onEditorReady) onEditorReady(editor);
  }, [editor, onEditorReady]);

  useEffect(() => {
    if (!editor) return;
    const handler = () => {
      const commentIds = collectCommentIds(editor);
      markOrphanedComments(chapter.id, commentIds);
    };
    editor.on('update', handler);
    handler();
    return () => {
      editor.off('update', handler);
    };
  }, [editor, chapter.id]);

  const onAddComment = useCallback(() => {
    if (!editor || !selectionRange) return;
    const { from, to, text } = selectionRange;
    // Compute anchor envelope from the plain-text view of the doc.
    const plain = docPlainText(editor.getJSON());
    // The plain-text offsets differ from ProseMirror positions; count text
    // characters before `from` in the doc.
    const plainFrom = plainOffsetFromDocPos(editor.getJSON(), from);
    const plainTo = plainFrom + text.length;
    const anchor = buildAnchor(plain, plainFrom, plainTo);
    composeComment({
      selectedText: text,
      anchor,
      onSubmit: async (threadId) => {
        editor
          .chain()
          .focus()
          .setTextSelection({ from, to })
          .setMark('comment', { commentId: threadId, resolved: false })
          .run();
      },
    });
  }, [editor, selectionRange, composeComment]);

  const onProposeRevision = useCallback(() => {
    if (!editor || !selectionRange) return;
    propose({
      selectedText: selectionRange.text,
      from: selectionRange.from,
      to: selectionRange.to,
      editor,
      chapterId: chapter.id,
    });
  }, [editor, selectionRange, propose, chapter.id]);

  if (!editor) return null;

  return (
    <div className={`relative h-full overflow-y-auto thin-scroll view-${revisionViewMode}`}>
      <div className="mx-auto w-full max-w-[720px] px-10 py-10">
        <EditorContent editor={editor} />
      </div>

      {selectionRange && selectionRange.coords && writeMode !== 'read' && (
        <div
          className="fixed z-30 bubble-menu"
          style={{
            left: Math.max(16, selectionRange.coords.x),
            top: Math.max(16, selectionRange.coords.y - 44),
          }}
        >
          <button className="ghost flex items-center gap-1" onClick={onAddComment}>
            <MessageCircle size={14} /> 添加评论
          </button>
          <div className="w-px h-4 bg-paper-200" />
          <button
            className="ghost flex items-center gap-1"
            onClick={onProposeRevision}
          >
            <Sparkles size={14} /> 提议修订
          </button>
        </div>
      )}
    </div>
  );
}

/** Walk the doc counting characters until we hit a given doc position. */
function plainOffsetFromDocPos(doc: any, docPos: number): number {
  let plain = 0;
  let pos = 0;
  let done = false;
  let result = 0;
  const walk = (node: any) => {
    if (done) return;
    if (!node) return;
    if (node.type === 'doc') {
      for (const c of node.content ?? []) walk(c);
      return;
    }
    if (node.type === 'text') {
      const len = (node.text ?? '').length;
      if (docPos <= pos + len) {
        result = plain + (docPos - pos);
        done = true;
        return;
      }
      plain += len;
      pos += len;
      return;
    }
    pos += 1; // open token
    for (const c of node.content ?? []) {
      walk(c);
      if (done) return;
    }
    pos += 1; // close token
  };
  walk(doc);
  return done ? result : plain;
}
