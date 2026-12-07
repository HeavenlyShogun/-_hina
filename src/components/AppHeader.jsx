import React, { memo, useCallback } from 'react';
import { ArrowLeftRight, Cloud, Eye, EyeOff, LogIn, LogOut, Music2, Piano } from 'lucide-react';
import { APP_NAME } from '../config/branding';

export const WORKSPACE_TABS = [
  { id: 'stage', label: '演奏台', icon: Piano },
  { id: 'io', label: '匯入匯出', icon: ArrowLeftRight },
  { id: 'cloud', label: '雲端曲庫', icon: Cloud },
];

const AppHeader = memo(({
  activeTab = 'stage',
  onTabChange,
  user = null,
  isAuthenticating = false,
  onSignInGoogle,
  onSignOut,
  uiMode = 'normal',
  onToggleUiMode,
}) => {
  const isSignedInGoogle = Boolean(user && !user.isAnonymous);

  const handleTabKeyDown = useCallback((event) => {
    const tabIds = WORKSPACE_TABS.map((tab) => tab.id);
    const currentIndex = tabIds.indexOf(activeTab);
    let nextIndex;

    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % tabIds.length;
    else if (event.key === 'ArrowLeft') nextIndex = (currentIndex + tabIds.length - 1) % tabIds.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = tabIds.length - 1;
    else return;

    event.preventDefault();
    const nextTab = tabIds[nextIndex];
    onTabChange?.(nextTab);
    document.getElementById(`workspace-tab-${nextTab}`)?.focus();
  }, [activeTab, onTabChange]);

  return (
    <header className="universe-topbar sticky top-0 z-40 w-full border-b border-slate-700/60 bg-[#0B1120]/70 text-slate-100 backdrop-blur-md">
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:flex-nowrap">
        <div className="flex shrink-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-sky-400/30 bg-sky-500/10 text-sky-300">
            <Music2 size={17} />
          </div>
          <h1 className="whitespace-nowrap font-sans text-sm font-bold tracking-tight text-slate-50 sm:text-base">
            {APP_NAME}
          </h1>
        </div>

        <nav
          role="tablist"
          aria-label="工作區分頁"
          onKeyDown={handleTabKeyDown}
          className="universe-nav order-3 flex w-full items-center justify-center gap-1 rounded-xl border border-slate-800 bg-slate-950/75 p-1 sm:order-2 sm:w-auto"
        >
          {WORKSPACE_TABS.map((tab) => {
            const Icon = tab.icon;
            const isSelected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                id={`workspace-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={isSelected}
                aria-controls={`workspace-panel-${tab.id}`}
                tabIndex={isSelected ? 0 : -1}
                onClick={() => onTabChange?.(tab.id)}
                className={`inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-2 font-sans text-xs font-semibold transition-colors sm:flex-none ${
                  isSelected
                    ? 'bg-sky-500/20 text-sky-100 shadow-sm ring-1 ring-inset ring-sky-400/35'
                    : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-100'
                }`}
              >
                <Icon size={14} className="shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="order-2 flex shrink-0 items-center gap-2 sm:order-3">
          {onToggleUiMode ? (
            <button
              type="button"
              onClick={onToggleUiMode}
              aria-label={uiMode === 'clear' ? '恢復介面顯示' : '背景欣賞模式（淡化面板）'}
              title={uiMode === 'clear' ? '恢復介面顯示' : '背景欣賞模式（淡化面板）'}
              className={`inline-flex items-center justify-center rounded-lg border p-1.5 transition-colors ${
                uiMode === 'clear'
                  ? 'border-sky-400/50 bg-sky-500/20 text-sky-200'
                  : 'border-slate-700/80 bg-slate-900/70 text-slate-300 hover:border-slate-500 hover:text-white'
              }`}
            >
              {uiMode === 'clear' ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          ) : null}
          {isSignedInGoogle ? (
            <>
              <span
                className="hidden max-w-[140px] truncate font-sans text-xs text-slate-300 md:inline"
                title={user.email || user.displayName || ''}
              >
                {user.displayName || user.email}
              </span>
              <button
                type="button"
                onClick={onSignOut}
                disabled={isAuthenticating}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-sans text-xs font-semibold text-slate-200 transition-colors hover:border-slate-500 hover:bg-slate-800 disabled:opacity-60"
              >
                <LogOut size={13} />
                <span>登出</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onSignInGoogle}
              disabled={isAuthenticating}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-sky-400/40 bg-sky-500/15 px-3.5 py-1.5 font-sans text-xs font-semibold text-sky-100 transition-colors hover:bg-sky-500/25 disabled:cursor-wait disabled:opacity-60"
            >
              <LogIn size={13} />
              <span>{isAuthenticating ? '登入中...' : 'Google 登入'}</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
});

export default AppHeader;
