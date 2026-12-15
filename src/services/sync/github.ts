/**
 * Minimal GitHub Git Data API client for Novel Studio sync.
 *
 * Why Git Data (not Contents): one atomic commit covers many files, which
 * matters when a sync touches a chapter + its sidecars (comments,
 * revisions, metadata) and when we eventually push 200+ chapters at once.
 * Fewer requests, no partial-write states.
 *
 * All calls take a PAT via the Authorization header. The PAT lives only in
 * memory (see store/syncStore.ts).
 */

const API = 'https://api.github.com';

export interface GhRepoRef {
  owner: string;
  repo: string;
  branch: string;
}

export interface GhTreeEntry {
  path: string;
  mode: '100644' | '100755' | '040000' | '160000' | '120000';
  type: 'blob' | 'tree' | 'commit';
  sha?: string | null;
  content?: string;
}

export class GitHubError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function ghFetch(
  pat: string,
  path: string,
  init: RequestInit = {}
): Promise<Response> {
  const res = await fetch(API + path, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      Authorization: `Bearer ${pat}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });
  if (!res.ok) {
    let msg = res.statusText;
    try {
      const j = await res.json();
      msg = j.message ?? msg;
    } catch {
      /* ignore */
    }
    throw new GitHubError(res.status, msg);
  }
  return res;
}

/* ------------------------------------------------------------------ */
/* Repo + branch inspection                                            */
/* ------------------------------------------------------------------ */

export interface GhRepoInfo {
  private: boolean;
  defaultBranch: string;
  fullName: string;
}

export async function getRepoInfo(pat: string, owner: string, repo: string): Promise<GhRepoInfo> {
  const res = await ghFetch(pat, `/repos/${owner}/${repo}`);
  const j = await res.json();
  return {
    private: !!j.private,
    defaultBranch: j.default_branch,
    fullName: j.full_name,
  };
}

/**
 * Hard safety rule: never write to a public repo. If the repo isn't private,
 * throw before any blob is uploaded.
 */
export async function assertPrivate(pat: string, owner: string, repo: string): Promise<void> {
  const info = await getRepoInfo(pat, owner, repo);
  if (!info.private) {
    throw new GitHubError(
      0,
      `目标仓库 ${info.fullName} 不是私有仓库，拒绝写入。` +
        `请在 GitHub 把仓库改为 Private 后重试，或换一个私有仓库作为同步目标。`
    );
  }
}

export async function getRef(
  pat: string,
  { owner, repo, branch }: GhRepoRef
): Promise<{ sha: string }> {
  const res = await ghFetch(pat, `/repos/${owner}/${repo}/git/refs/heads/${encodeURIComponent(branch)}`);
  const j = await res.json();
  return { sha: j.object.sha };
}

export async function getCommit(
  pat: string,
  { owner, repo }: Pick<GhRepoRef, 'owner' | 'repo'>,
  sha: string
): Promise<{ sha: string; tree: string }> {
  const res = await ghFetch(pat, `/repos/${owner}/${repo}/git/commits/${sha}`);
  const j = await res.json();
  return { sha: j.sha, tree: j.tree.sha };
}

export async function getTree(
  pat: string,
  { owner, repo }: Pick<GhRepoRef, 'owner' | 'repo'>,
  treeSha: string
): Promise<Array<{ path: string; sha: string; type: 'blob' | 'tree'; size?: number }>> {
  const res = await ghFetch(
    pat,
    `/repos/${owner}/${repo}/git/trees/${treeSha}?recursive=1`
  );
  const j = await res.json();
  return (j.tree ?? []).map((t: any) => ({
    path: t.path,
    sha: t.sha,
    type: t.type,
    size: t.size,
  }));
}

export async function getBlobUtf8(
  pat: string,
  { owner, repo }: Pick<GhRepoRef, 'owner' | 'repo'>,
  blobSha: string
): Promise<string> {
  const res = await ghFetch(pat, `/repos/${owner}/${repo}/git/blobs/${blobSha}`);
  const j = await res.json();
  if (j.encoding === 'base64') {
    const binary = atob(j.content.replace(/\n/g, ''));
    // Decode UTF-8 from binary string
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  }
  return j.content;
}

/* ------------------------------------------------------------------ */
/* Writing                                                             */
/* ------------------------------------------------------------------ */

export async function createBlob(
  pat: string,
  { owner, repo }: Pick<GhRepoRef, 'owner' | 'repo'>,
  utf8: string
): Promise<string> {
  const b64 = toBase64Utf8(utf8);
  const res = await ghFetch(pat, `/repos/${owner}/${repo}/git/blobs`, {
    method: 'POST',
    body: JSON.stringify({ content: b64, encoding: 'base64' }),
  });
  const j = await res.json();
  return j.sha;
}

function toBase64Utf8(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  // btoa is available in both browser and jsdom; chunk if ever a problem.
  return btoa(bin);
}

export async function createTree(
  pat: string,
  { owner, repo }: Pick<GhRepoRef, 'owner' | 'repo'>,
  baseTree: string | null,
  entries: GhTreeEntry[]
): Promise<string> {
  const res = await ghFetch(pat, `/repos/${owner}/${repo}/git/trees`, {
    method: 'POST',
    body: JSON.stringify({
      ...(baseTree ? { base_tree: baseTree } : {}),
      tree: entries,
    }),
  });
  const j = await res.json();
  return j.sha;
}

export async function createCommit(
  pat: string,
  { owner, repo }: Pick<GhRepoRef, 'owner' | 'repo'>,
  message: string,
  tree: string,
  parents: string[]
): Promise<string> {
  const res = await ghFetch(pat, `/repos/${owner}/${repo}/git/commits`, {
    method: 'POST',
    body: JSON.stringify({ message, tree, parents }),
  });
  const j = await res.json();
  return j.sha;
}

/**
 * Non-force ref update. If the remote HEAD moved, GitHub returns 422 and
 * this fn throws; the caller then treats that as a conflict and preserves
 * local state.
 */
export async function updateRef(
  pat: string,
  { owner, repo, branch }: GhRepoRef,
  sha: string
): Promise<void> {
  await ghFetch(
    pat,
    `/repos/${owner}/${repo}/git/refs/heads/${encodeURIComponent(branch)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ sha, force: false }),
    }
  );
}

/** Bootstrap: create the branch pointing at a first commit if it doesn't exist. */
export async function ensureBranch(
  pat: string,
  { owner, repo, branch }: GhRepoRef
): Promise<'exists' | 'created'> {
  try {
    await getRef(pat, { owner, repo, branch });
    return 'exists';
  } catch (e: any) {
    if (e instanceof GitHubError && e.status === 404) {
      // Create an empty tree, an initial commit, and the ref.
      const emptyTree = await createTree(pat, { owner, repo }, null, []);
      const initial = await createCommit(
        pat,
        { owner, repo },
        'init novel-studio project',
        emptyTree,
        []
      );
      await ghFetch(pat, `/repos/${owner}/${repo}/git/refs`, {
        method: 'POST',
        body: JSON.stringify({
          ref: `refs/heads/${branch}`,
          sha: initial,
        }),
      });
      return 'created';
    }
    throw e;
  }
}
