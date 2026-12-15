import { create } from 'zustand';

/**
 * In-memory PAT — intentionally NOT persisted. Reason: the public
 * popipopopo.github.io origin is shared across all of the user's Pages
 * projects, so anything in localStorage / IndexedDB is readable by other
 * projects at the same origin. Re-entering the token after reload is a
 * deliberate trade-off.
 *
 * The store also tracks the current pull/push status and the last error
 * message so the UI can render feedback.
 */

export type SyncPhase =
  | 'idle'
  | 'verifying'
  | 'pulling'
  | 'pushing'
  | 'error'
  | 'ok';

interface SyncState {
  pat: string | null;
  phase: SyncPhase;
  lastError: string | null;
  lastMessage: string | null;

  setPat: (pat: string | null) => void;
  clearPat: () => void;
  setPhase: (p: SyncPhase, msg?: string | null) => void;
  setError: (msg: string | null) => void;
}

export const useSyncStore = create<SyncState>((set) => ({
  pat: null,
  phase: 'idle',
  lastError: null,
  lastMessage: null,
  setPat: (pat) => set({ pat }),
  clearPat: () => set({ pat: null }),
  setPhase: (p, msg) =>
    set({
      phase: p,
      lastMessage: msg ?? null,
      lastError: p === 'error' ? msg ?? null : null,
    }),
  setError: (m) => set({ lastError: m, phase: 'error' }),
}));

// Defensive: clear the PAT when the tab becomes hidden for a long time? No —
// keep until explicit sign-out / reload. User-facing "退出" button clears it.
