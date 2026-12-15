import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import {
  CloudUpload,
  CloudDownload,
  LogOut,
  AlertTriangle,
  CheckCircle2,
  KeyRound,
} from 'lucide-react';
import { db } from '../../db/database';
import { useAppStore } from '../../store/useAppStore';
import { useSyncStore } from '../../store/syncStore';
import {
  clearSyncState,
  pullProject,
  pushProject,
  saveSyncConfig,
  verifyConnection,
} from '../../services/sync/sync';
import { Button } from '../ui/Modal';

export default function SyncPanel() {
  const projectId = useAppStore((s) => s.activeProjectId);
  const cfg = useLiveQuery(
    () => (projectId ? db.syncConfigs.get(projectId) : undefined),
    [projectId]
  );
  const { pat, setPat, clearPat, phase, lastError, lastMessage, setPhase } =
    useSyncStore();

  const [owner, setOwner] = useState('');
  const [repo, setRepo] = useState('');
  const [branch, setBranch] = useState('main');
  const [directEditAllowed, setDirectEditAllowed] = useState(false);
  const [patInput, setPatInput] = useState('');

  // Seed form fields from stored config whenever it changes
  const [seededFor, setSeededFor] = useState<string | null>(null);
  if (cfg && seededFor !== cfg.projectId) {
    setOwner(cfg.owner);
    setRepo(cfg.repo);
    setBranch(cfg.branch);
    setDirectEditAllowed(cfg.directEditAllowed);
    setSeededFor(cfg.projectId);
  }

  if (!projectId)
    return (
      <div className="p-4 text-sm text-ink-300">请先选择一个项目。</div>
    );

  const verify = async () => {
    if (!pat || !owner || !repo) return;
    setPhase('verifying');
    try {
      const msg = await verifyConnection(pat, owner, repo);
      setPhase('ok', msg);
    } catch (e: any) {
      setPhase('error', e.message);
    }
  };

  const save = async () => {
    if (!projectId) return;
    await saveSyncConfig({
      projectId,
      owner: owner.trim(),
      repo: repo.trim(),
      branch: branch.trim() || 'main',
      directEditAllowed,
      lastCommitSha: cfg?.lastCommitSha,
      lastPulledAt: cfg?.lastPulledAt,
      lastPushedAt: cfg?.lastPushedAt,
    });
    setPhase('ok', '同步配置已保存。');
  };

  const push = async () => {
    if (!pat || !projectId) return;
    setPhase('pushing');
    try {
      const r = await pushProject(pat, projectId);
      setPhase('ok', r.message);
    } catch (e: any) {
      setPhase('error', e.message);
    }
  };

  const pull = async () => {
    if (!pat || !projectId) return;
    setPhase('pulling');
    try {
      const r = await pullProject(pat, projectId);
      let msg = r.message;
      if (r.conflicts.length) {
        msg +=
          '\n冲突文件（本地已保留，未被远端覆盖）:\n' +
          r.conflicts.map((c) => '  · ' + c.path).join('\n');
      }
      setPhase('ok', msg);
    } catch (e: any) {
      setPhase('error', e.message);
    }
  };

  const disconnect = async () => {
    if (!window.confirm('断开同步并删除本地同步记录？（不会删除小说内容。）'))
      return;
    await clearSyncState(projectId);
    setPhase('idle', '已断开同步。');
  };

  return (
    <div className="space-y-6 text-sm">
      {/* PAT */}
      <section className="rounded-lg border border-paper-200 dark:border-ink-500 p-4 bg-white dark:bg-ink-800">
        <div className="flex items-center gap-2 mb-2 font-serif">
          <KeyRound size={14} className="text-accent-500" />
          <span>GitHub Token</span>
          {pat ? (
            <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-accent-500">
              <CheckCircle2 size={11} /> 已载入
            </span>
          ) : (
            <span className="ml-auto text-[11px] text-ink-300">未提供</span>
          )}
        </div>
        {pat ? (
          <div className="flex items-center gap-2">
            <div className="text-xs text-ink-300 flex-1">
              Token 只保存在当前页面的内存中。刷新页面或点击下方「退出」后需要重新输入。
            </div>
            <Button variant="ghost" onClick={clearPat}>
              <span className="inline-flex items-center gap-1">
                <LogOut size={12} /> 退出
              </span>
            </Button>
          </div>
        ) : (
          <div className="space-y-2">
            <input
              type="password"
              autoComplete="off"
              value={patInput}
              onChange={(e) => setPatInput(e.target.value)}
              placeholder="ghp_… 或 github_pat_…"
              className="w-full px-3 py-1.5 rounded border border-paper-200 dark:border-ink-500 bg-paper-50 dark:bg-ink-700 outline-none focus:border-accent-300 text-xs"
            />
            <Button
              variant="primary"
              onClick={() => {
                setPat(patInput.trim() || null);
                setPatInput('');
              }}
            >
              载入 Token
            </Button>
            <p className="text-[11px] text-ink-300">
              推荐使用 <b>Fine-grained PAT</b>，权限仅勾选 <code>Contents → Read and write</code>，仅授权目标私有仓库。
              该 Token 不会写入 localStorage / IndexedDB / 日志，刷新页面即清除。
            </p>
          </div>
        )}
      </section>

      {/* Repo config */}
      <section className="rounded-lg border border-paper-200 dark:border-ink-500 p-4 bg-white dark:bg-ink-800">
        <div className="font-serif mb-2">目标仓库</div>
        <div className="grid grid-cols-3 gap-2">
          <Field label="Owner" value={owner} onChange={setOwner} placeholder="popipopopo" />
          <Field label="Repo" value={repo} onChange={setRepo} placeholder="novel-manuscript" />
          <Field label="Branch" value={branch} onChange={setBranch} placeholder="main" />
        </div>
        <label className="mt-3 flex items-center gap-2 text-[12.5px]">
          <input
            type="checkbox"
            checked={directEditAllowed}
            onChange={(e) => setDirectEditAllowed(e.target.checked)}
          />
          允许外部 AI 直接修改正式正文（Direct Edit Mode）
          <span className="text-[11px] text-ink-300 ml-2">
            仅作为协作约定写入 AGENTS.md，不构成 GitHub 权限限制。
          </span>
        </label>
        <div className="mt-3 flex gap-2 items-center">
          <Button variant="primary" onClick={save}>
            保存配置
          </Button>
          <Button variant="ghost" onClick={verify} disabled={!pat}>
            验证连接
          </Button>
          {cfg && (
            <Button variant="ghost" onClick={disconnect}>
              断开同步
            </Button>
          )}
        </div>
      </section>

      {/* Actions */}
      <section className="rounded-lg border border-paper-200 dark:border-ink-500 p-4 bg-white dark:bg-ink-800">
        <div className="font-serif mb-2">同步</div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="primary"
            disabled={!pat || !cfg}
            onClick={pull}
          >
            <span className="inline-flex items-center gap-1">
              <CloudDownload size={13} /> Pull
            </span>
          </Button>
          <Button
            variant="primary"
            disabled={!pat || !cfg}
            onClick={push}
          >
            <span className="inline-flex items-center gap-1">
              <CloudUpload size={13} /> Push
            </span>
          </Button>
        </div>
        <div className="mt-3 text-[11px] text-ink-300 space-y-1">
          <div>阶段：{phase}</div>
          {cfg?.lastPulledAt && (
            <div>上次 Pull：{new Date(cfg.lastPulledAt).toLocaleString('zh-CN')}</div>
          )}
          {cfg?.lastPushedAt && (
            <div>上次 Push：{new Date(cfg.lastPushedAt).toLocaleString('zh-CN')}</div>
          )}
          {cfg?.lastCommitSha && (
            <div>HEAD：{cfg.lastCommitSha.slice(0, 10)}…</div>
          )}
        </div>
        {lastMessage && phase !== 'error' && (
          <pre className="mt-3 text-[11px] whitespace-pre-wrap text-accent-500 bg-accent-50 dark:bg-accent-600/10 p-2 rounded">
            {lastMessage}
          </pre>
        )}
        {lastError && (
          <pre className="mt-3 text-[11px] whitespace-pre-wrap text-red-700 bg-red-50 dark:bg-red-900/20 p-2 rounded flex items-start gap-2">
            <AlertTriangle size={12} className="mt-0.5 shrink-0" />
            {lastError}
          </pre>
        )}
      </section>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <div>
      <label className="text-[11px] text-ink-300">{label}</label>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="mt-0.5 w-full px-2 py-1 rounded border border-paper-200 dark:border-ink-500 bg-paper-50 dark:bg-ink-700 outline-none focus:border-accent-300 text-xs"
      />
    </div>
  );
}
