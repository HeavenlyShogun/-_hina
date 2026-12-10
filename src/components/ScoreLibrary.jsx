import React, { memo, useMemo, useState } from 'react';
import {
  Check,
  Cloud,
  Copy,
  EyeOff,
  FolderOpen,
  Link2,
  ListX,
  LogIn,
  LogOut,
  Save,
  Search,
  Share2,
  Trash2,
  UploadCloud,
  Users,
  X,
} from 'lucide-react';
import { KEY_OPTIONS } from '../constants/music';

function formatKeyLabel(offset) {
  const matched = KEY_OPTIONS.find((option) => option.offset === Number(offset));
  return matched?.displayName ?? matched?.name ?? 'C';
}

function formatContentLength(length) {
  if (!Number.isFinite(length) || length <= 0) return '0 B';
  if (length < 1024) return `${length} B`;
  if (length < 1024 * 1024) return `${(length / 1024).toFixed(1)} KB`;
  return `${(length / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(score) {
  const seconds = score.updatedAt?.seconds ?? score.sharedAt?.seconds ?? Date.now() / 1000;
  return new Date(seconds * 1000).toLocaleDateString('zh-TW', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

const ScoreLibrary = memo(({
  user,
  scoreTitle = '',
  setScoreTitle,
  savedScores = [],
  publicScores = [],
  onSaveCurrentScore,
  onShareCurrentScore,
  isSaving = false,
  isSharing = false,
  shareUrl = '',
  autoSyncStatus = 'idle',
  onLoadScore,
  onLoadPublicScore,
  onCopyPublicScore,
  onShareScore,
  onUnpublishScore,
  onClearAll,
  onDeleteScore,
  onSignInGoogle,
  onSignOut,
  onDeleteCloudAccount,
  localScoreCount = 0,
  uploadProgress = null,
  onUploadAllLocalScores,
  cloudStatus = 'signed-out',
  isAuthenticating = false,
  cloudError = '',
}) => {
  const [activeTab, setActiveTab] = useState('mine');
  const [searchQuery, setSearchQuery] = useState('');
  const [confirmingClearAll, setConfirmingClearAll] = useState(false);
  const [confirmingDeleteAccount, setConfirmingDeleteAccount] = useState(false);
  const [copiedShareUrl, setCopiedShareUrl] = useState(false);

  const isSignedIn = Boolean(user && !user.isAnonymous && cloudStatus === 'ready');
  const rawVisibleScores = activeTab === 'public' ? publicScores : savedScores;
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const visibleScores = useMemo(() => {
    if (!normalizedQuery) return rawVisibleScores;
    return rawVisibleScores.filter((item) => String(item?.title ?? '').toLowerCase().includes(normalizedQuery));
  }, [rawVisibleScores, normalizedQuery]);

  const handleTabKeyDown = (event) => {
    const tabs = ['mine', 'public'];
    const currentIndex = tabs.indexOf(activeTab);
    let nextIndex;

    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') nextIndex = (currentIndex + tabs.length - 1) % tabs.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = tabs.length - 1;
    else return;

    event.preventDefault();
    const nextTab = tabs[nextIndex];
    setActiveTab(nextTab);
    document.getElementById(`cloud-library-tab-${nextTab}`)?.focus();
  };

  const handleCopyShareLink = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard?.writeText(shareUrl);
      setCopiedShareUrl(true);
      window.setTimeout(() => setCopiedShareUrl(false), 1800);
    } catch {
      // Clipboard may be unavailable; user can still copy directly from input.
    }
  };

  const syncLabel = autoSyncStatus === 'syncing'
    ? '自動同步中...'
    : autoSyncStatus === 'pending'
      ? '待同步變更'
      : autoSyncStatus === 'synced'
        ? '已同步雲端'
        : null;

  return (
    <div className="universe-library-grid grid gap-6 font-sans lg:grid-cols-[380px_minmax(0,1fr)] lg:items-start">
      {/* 左欄：Google 帳號、目前曲目存雲端／公開分享與一鍵批次同步 */}
      <div className="flex flex-col gap-4 rounded-2xl border border-slate-700/60 bg-[#0F172A]/72 p-5 backdrop-blur-md">
        <div>
          <div className="text-[10px] font-black uppercase tracking-[0.22em] text-cyan-300/80">
            01 · ACCOUNT &amp; SYNC
          </div>
          <div className="mt-1 flex items-center gap-2 text-base font-bold text-slate-50">
            <Cloud size={17} className="text-cyan-300" />
            <span>雲端帳號與同步</span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-slate-400">
            登入 Google 帳號即可將目前曲目備份至雲端，並產生連結分享給其他玩家。
          </p>
        </div>

        {isSignedIn ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-300/15 bg-[#040d21]/70 px-3.5 py-2.5 text-xs">
            <div className="min-w-0 truncate font-medium text-slate-100">
              {user.displayName || user.email || user.uid.slice(0, 8)}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {onSignOut ? (
                <button
                  type="button"
                  onClick={onSignOut}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-sky-300/20 bg-slate-900/90 px-3 text-xs font-semibold text-slate-200 hover:border-cyan-300/45"
                >
                  <LogOut size={13} />
                  <span>登出</span>
                </button>
              ) : null}
              {onDeleteCloudAccount ? (
                <button
                  type="button"
                  onClick={() => setConfirmingDeleteAccount(true)}
                  className="inline-flex min-h-10 items-center rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 text-xs font-semibold text-rose-200 hover:bg-rose-500/20"
                >
                  刪除帳號
                </button>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3 rounded-xl border border-sky-300/15 bg-[#040d21]/60 p-4">
            <div className="text-xs font-semibold text-slate-200">
              尚未登入 Google 雲端帳號
            </div>
            <p className="text-xs leading-relaxed text-slate-400">
              本機演奏、MIDI 匯入與 MIDI／ESP32 匯出完全不受影響；登入後即可同步個人譜庫與產生分享連結。
            </p>
            {cloudError && cloudStatus === 'error' ? (
              <div className="text-xs text-amber-200/90">{cloudError}</div>
            ) : null}
            <div>
              <button
                type="button"
                onClick={onSignInGoogle}
                disabled={isAuthenticating || cloudStatus === 'loading'}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-cyan-400 px-4 text-xs font-bold text-slate-950 transition-colors hover:bg-cyan-300 disabled:cursor-wait disabled:opacity-60"
              >
                <LogIn size={14} />
                <span>{isAuthenticating ? '登入中...' : '使用 Google 帳號登入'}</span>
              </button>
            </div>
          </div>
        )}

        {confirmingDeleteAccount ? (
          <div
            role="alertdialog"
            aria-label="確認刪除雲端帳號與資料"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-400/40 bg-rose-500/10 px-3.5 py-3 text-xs text-rose-100"
          >
            <span>確定要刪除所有雲端譜面與帳號紀錄嗎？</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmingDeleteAccount(false)}
                className="min-h-10 rounded-xl border border-slate-700 bg-slate-900 px-3.5 text-xs font-semibold text-slate-200 hover:bg-slate-800"
              >
                取消
              </button>
              <button
                type="button"
                onClick={async () => {
                  setConfirmingDeleteAccount(false);
                  await onDeleteCloudAccount?.();
                }}
                className="min-h-10 rounded-xl bg-rose-500 px-3.5 text-xs font-bold text-white hover:bg-rose-400"
              >
                確認刪除
              </button>
            </div>
          </div>
        ) : null}

        {/* 目前譜面快速存檔與分享 */}
        <div className="space-y-3 rounded-xl border border-sky-300/15 bg-[#040d21]/60 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-200">目前曲目雲端存檔</span>
            {syncLabel ? (
              <span className="text-[11px] text-cyan-200/80">{syncLabel}</span>
            ) : null}
          </div>
          <label className="block">
            <span className="sr-only">目前譜面名稱</span>
            <input
              type="text"
              value={scoreTitle}
              onChange={(event) => setScoreTitle?.(event.target.value)}
              placeholder="輸入要儲存的曲目名稱..."
              className="h-10 w-full rounded-xl border border-sky-300/20 bg-slate-950/85 px-3 text-xs font-semibold text-slate-100 outline-none focus:border-cyan-300"
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => (isSignedIn ? onSaveCurrentScore?.() : onSignInGoogle?.())}
              disabled={isSaving || isAuthenticating}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-cyan-400/40 bg-cyan-500/15 px-3 text-xs font-semibold text-cyan-100 transition-colors hover:bg-cyan-500/25 disabled:opacity-50"
            >
              <Save size={14} />
              <span>{isSaving ? '儲存中...' : '存入我的雲端'}</span>
            </button>
            <button
              type="button"
              onClick={() => (isSignedIn ? onShareCurrentScore?.() : onSignInGoogle?.())}
              disabled={isSharing || isAuthenticating}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-indigo-400/40 bg-indigo-500/15 px-3 text-xs font-semibold text-indigo-100 transition-colors hover:bg-indigo-500/25 disabled:opacity-50"
            >
              <Share2 size={14} />
              <span>{isSharing ? '產生中...' : '公開分享連結'}</span>
            </button>
          </div>

          {shareUrl ? (
            <div className="flex items-center gap-1.5 rounded-xl border border-cyan-400/35 bg-cyan-500/10 p-1.5">
              <Link2 size={14} className="ml-1.5 shrink-0 text-cyan-300" />
              <input
                type="text"
                readOnly
                value={shareUrl}
                aria-label="公開分享網址"
                className="min-w-0 flex-1 bg-transparent font-mono text-[11px] text-cyan-100 outline-none"
              />
              <button
                type="button"
                onClick={handleCopyShareLink}
                className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-lg bg-cyan-400 px-3 text-[11px] font-bold text-slate-950 hover:bg-cyan-300"
              >
                {copiedShareUrl ? <Check size={12} /> : <Copy size={12} />}
                <span>{copiedShareUrl ? '已複製' : '複製'}</span>
              </button>
            </div>
          ) : null}
        </div>

        {/* 一鍵上傳全部本機譜面 */}
        {onUploadAllLocalScores ? (
          <div className="rounded-xl border border-sky-300/15 bg-[#040d21]/60 p-3.5">
            <button
              type="button"
              onClick={onUploadAllLocalScores}
              disabled={Boolean(uploadProgress) || localScoreCount === 0 || isAuthenticating}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-3.5 text-xs font-bold text-emerald-100 transition-colors hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <UploadCloud size={15} />
              <span className="tabular-nums">
                {uploadProgress
                  ? `正在上傳本機譜面 ${uploadProgress.completed} / ${uploadProgress.total}...`
                  : `上傳全部本機譜面（${localScoreCount} 首）`}
              </span>
            </button>

            {uploadProgress ? (
              <div className="mt-2.5 space-y-1.5" aria-live="polite">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full rounded-full bg-emerald-400 transition-[width] duration-200"
                    style={{
                      width: `${Math.min(100, Math.round((uploadProgress.completed / Math.max(uploadProgress.total, 1)) * 100))}%`,
                    }}
                  />
                </div>
                <div className="truncate text-[11px] text-slate-300 tabular-nums">
                  {uploadProgress.currentTitle} · 成功 {uploadProgress.uploaded} · 略過 {uploadProgress.skipped}
                  {uploadProgress.failed > 0 ? ` · 失敗 ${uploadProgress.failed}` : ''}
                </div>
              </div>
            ) : (
              <p className="mt-2 text-[11px] leading-relaxed text-slate-400">
                {isSignedIn
                  ? '一次將所有內建與本機匯入譜面同步到你的雲端曲庫，已存在的曲目會自動略過。'
                  : '點擊將自動引導 Google 登入並同步全部本機譜面，已存在的曲目會自動略過。'}
              </p>
            )}
          </div>
        ) : null}
      </div>

      {/* 右欄：我的樂譜 & 玩家共享清單 */}
      <div className="flex flex-col rounded-2xl border border-slate-700/60 bg-[#0F172A]/72 p-5 backdrop-blur-md">
        <div className="mb-1 text-[10px] font-black uppercase tracking-[0.22em] text-indigo-300/80">
          02 · ARCHIVE CATALOG
        </div>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div
            className="grid grid-cols-2 gap-1 rounded-xl border border-sky-300/15 bg-slate-950/75 p-1"
            role="tablist"
            aria-label="雲端曲庫分類"
            onKeyDown={handleTabKeyDown}
          >
            <button
              id="cloud-library-tab-mine"
              type="button"
              role="tab"
              aria-selected={activeTab === 'mine'}
              aria-controls="cloud-library-panel"
              tabIndex={activeTab === 'mine' ? 0 : -1}
              onClick={() => setActiveTab('mine')}
              className={`inline-flex min-h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 text-xs font-semibold transition-colors ${
                activeTab === 'mine'
                  ? 'bg-cyan-500/20 text-cyan-100 ring-1 ring-inset ring-cyan-400/35'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <FolderOpen size={14} />
              <span className="tabular-nums">我的樂譜 ({savedScores.length})</span>
            </button>
            <button
              id="cloud-library-tab-public"
              type="button"
              role="tab"
              aria-selected={activeTab === 'public'}
              aria-controls="cloud-library-panel"
              tabIndex={activeTab === 'public' ? 0 : -1}
              onClick={() => setActiveTab('public')}
              className={`inline-flex min-h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 text-xs font-semibold transition-colors ${
                activeTab === 'public'
                  ? 'bg-indigo-500/25 text-indigo-100 ring-1 ring-inset ring-indigo-400/40'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <Users size={14} />
              <span className="tabular-nums">玩家共享 ({publicScores.length})</span>
            </button>
          </div>

          {isSignedIn && activeTab === 'mine' && savedScores.length > 0 ? (
            <button
              type="button"
              onClick={() => setConfirmingClearAll(true)}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3.5 text-xs font-semibold text-slate-300 transition-colors hover:border-rose-400/50 hover:text-rose-200"
              title="清空我的雲端曲庫"
            >
              <ListX size={14} />
              <span>清空全部</span>
            </button>
          ) : null}
        </div>

        {confirmingClearAll ? (
          <div
            role="alertdialog"
            aria-label="確認清空雲端曲庫"
            className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-400/40 bg-rose-500/10 px-3.5 py-3 text-xs text-rose-100"
          >
            <span>確定要刪除所有個人雲端譜面嗎？此操作無法復原。</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmingClearAll(false)}
                className="min-h-10 rounded-xl border border-slate-700 bg-slate-900 px-3.5 text-xs font-semibold text-slate-200 hover:bg-slate-800"
              >
                取消
              </button>
              <button
                type="button"
                onClick={async () => {
                  setConfirmingClearAll(false);
                  await onClearAll?.();
                }}
                className="min-h-10 rounded-xl bg-rose-500 px-3.5 text-xs font-bold text-white hover:bg-rose-400"
              >
                確認清空
              </button>
            </div>
          </div>
        ) : null}

        <div className="mb-3 flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1">
            <Search size={14} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="搜尋已載入曲目名稱..."
              aria-label="搜尋已載入曲目名稱"
              className="universe-library-search h-11 w-full rounded-xl border border-sky-300/20 bg-[#040d21]/80 pl-10 pr-11 text-xs text-slate-100 placeholder:text-slate-400 outline-none focus:border-cyan-400/70"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="清除搜尋"
                title="清除搜尋"
                className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800/80 hover:text-slate-100"
              >
                <X size={14} />
              </button>
            ) : null}
          </div>
          <div className="shrink-0 text-[11px] text-slate-400 tabular-nums">
            {normalizedQuery
              ? `符合 ${visibleScores.length} / ${rawVisibleScores.length} 首（已載入上限 200 筆）`
              : `已載入 ${rawVisibleScores.length} 首（上限 200 筆）`}
          </div>
        </div>

        <div
          id="cloud-library-panel"
          role="tabpanel"
          aria-labelledby={`cloud-library-tab-${activeTab}`}
          tabIndex={0}
          className="custom-scrollbar max-h-[560px] flex-1 space-y-2 overflow-y-auto pr-0.5"
        >
          {visibleScores.length === 0 ? (
            <div className="rounded-xl border border-dashed border-sky-300/15 bg-[#040d21]/35 px-4 py-12 text-center">
              <div className="text-xs font-semibold text-slate-300">
                {normalizedQuery
                  ? `找不到符合「${searchQuery.trim()}」的曲目`
                  : activeTab === 'public'
                    ? '目前尚無公開共享譜面'
                    : isSignedIn
                      ? '尚未儲存任何個人雲端譜面'
                      : '登入 Google 帳號後即可檢視個人雲端譜面'}
              </div>
              <div className="mt-1.5 text-xs text-slate-500">
                {normalizedQuery
                  ? '搜尋範圍僅涵蓋目前已載入的曲目（最多 200 筆），可清除關鍵字檢視完整清單。'
                  : activeTab === 'public'
                    ? '在左側點擊「公開分享連結」，公開譜面就會顯示在此。'
                    : '在左側點擊「存入我的雲端」或「上傳全部本機譜面」即可開始備份。'}
              </div>
            </div>
          ) : (
            <div className="divide-y divide-slate-800/80 overflow-hidden rounded-xl border border-sky-300/15 bg-[#040d21]/55">
              {visibleScores.map((saved) => (
                <div
                  key={saved.id}
                  className="flex items-center justify-between gap-2 px-3.5 py-2.5 transition-colors hover:bg-slate-900/70"
                >
                  <button
                    type="button"
                    onClick={() => (activeTab === 'public' ? onLoadPublicScore?.(saved) : onLoadScore?.(saved))}
                    aria-label={`載入譜面 ${saved.title}`}
                    className="min-h-[44px] min-w-0 flex-1 py-1 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-400"
                  >
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-semibold text-slate-100">
                        {saved.title}
                      </span>
                      {saved.isPublic ? (
                        <span className="shrink-0 rounded-full border border-indigo-300/30 bg-indigo-400/15 px-2 py-0.5 text-[10px] font-bold text-indigo-200">
                          已公開
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-400 tabular-nums">
                      <span>{formatDate(saved)}</span>
                      {saved.bpm ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-slate-300">{saved.bpm} BPM</span>
                        </>
                      ) : null}
                      <span aria-hidden="true">·</span>
                      <span>{formatKeyLabel(saved.globalKeyOffset)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatContentLength(saved.contentLength)}</span>
                      {activeTab === 'public' ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{saved.copiedCount ?? 0} 次複製</span>
                        </>
                      ) : null}
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-1">
                    {activeTab === 'public' ? (
                      <button
                        type="button"
                        onClick={() => (isSignedIn ? onCopyPublicScore?.(saved.id) : onSignInGoogle?.())}
                        aria-label={`複製到我的曲庫 ${saved.title}`}
                        className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-slate-300 transition-colors hover:bg-emerald-500/15 hover:text-emerald-200"
                        title={isSignedIn ? '複製到我的曲庫' : '登入後複製'}
                      >
                        <Copy size={16} />
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => onShareScore?.(saved)}
                          aria-label={`生成分享連結 ${saved.title}`}
                          className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-slate-300 transition-colors hover:bg-indigo-500/15 hover:text-indigo-200"
                          title="生成分享連結"
                        >
                          <Share2 size={16} />
                        </button>
                        {saved.isPublic && onUnpublishScore ? (
                          <button
                            type="button"
                            onClick={() => onUnpublishScore(saved)}
                            aria-label={`取消公開 ${saved.title}`}
                            className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-slate-300 transition-colors hover:bg-cyan-500/15 hover:text-cyan-200"
                            title="取消公開"
                          >
                            <EyeOff size={16} />
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => onDeleteScore?.(saved.id)}
                          aria-label={`刪除 ${saved.title}`}
                          className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-slate-400 transition-colors hover:bg-rose-500/15 hover:text-rose-200"
                          title="刪除"
                        >
                          <Trash2 size={16} />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
});

export default ScoreLibrary;
