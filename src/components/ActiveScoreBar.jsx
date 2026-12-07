import React, { memo, useMemo } from 'react';
import { Download, Keyboard } from 'lucide-react';
import { DEFAULT_SCORE_NAME } from '../config/branding';
import { usePlayback } from '../contexts/PlaybackContext';
import usePWAInstall from '../hooks/usePWAInstall';

const ActiveScoreBar = memo(({
  playHotkey,
  setPlayHotkey,
  featuredScores = [],
  scoreGroups = [],
  isScoreLibraryLoading = false,
  scoreLibraryError = null,
  onPlayFeaturedScore,
  scoreTitle,
  isBusy = false,
  busyMessage = '',
  onPanelPointerDown,
}) => {
  const { bpm, timeSigNum, timeSigDen } = usePlayback();
  const { isInstallable, promptInstall } = usePWAInstall();

  const scoreOptions = useMemo(() => {
    if (scoreGroups.length > 0) {
      return scoreGroups;
    }
    return [{
      id: 'featured',
      label: '內建曲目',
      files: featuredScores,
    }];
  }, [featuredScores, scoreGroups]);

  const flattenedScores = useMemo(
    () => scoreOptions.flatMap((group) => group.files ?? []),
    [scoreOptions],
  );

  const activeScore = flattenedScores.find(
    (score) => score.title === scoreTitle || score.displayTitle === scoreTitle,
  );

  return (
    <div
      id="active-score-bar"
      data-ui-panel="true"
      onPointerDown={onPanelPointerDown}
      className="universe-scorebar z-30 mt-4 w-full max-w-[96rem] px-3 sm:px-4"
    >
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-700/60 bg-[#0F172A]/70 px-4 py-3 font-sans backdrop-blur-md lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1">
            <label htmlFor="active-score-selector" className="sr-only">
              選擇譜面
            </label>
            <select
              id="active-score-selector"
              aria-label="選擇譜面"
              value={activeScore?.id ?? ''}
              disabled={isBusy}
              onChange={(event) => {
                const nextScore = flattenedScores.find((score) => score.id === event.target.value);
                if (nextScore) {
                  onPlayFeaturedScore?.(nextScore);
                }
              }}
              className="h-10 w-full rounded-xl border border-slate-700/90 bg-slate-950 px-3.5 text-sm font-semibold text-slate-100 outline-none transition-colors focus:border-sky-400 disabled:cursor-wait disabled:opacity-60"
            >
              <option value="" className="bg-slate-950 text-slate-100">
                {isScoreLibraryLoading ? '載入曲庫清單中...' : (scoreTitle || DEFAULT_SCORE_NAME)}
              </option>
              {scoreOptions.map((group) => (
                <optgroup key={group.id} label={group.label}>
                  {(group.files ?? []).map((score) => (
                    <option key={score.id} value={score.id} className="bg-slate-950 text-slate-100">
                      {score.displayTitle ?? score.title}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>

          <div className="flex shrink-0 items-center gap-2 text-xs text-slate-400 tabular-nums">
            <span className="font-semibold text-slate-200">{bpm} BPM</span>
            <span aria-hidden="true">·</span>
            <span>{timeSigNum}/{timeSigDen}</span>
            <span aria-hidden="true">·</span>
            <span>{flattenedScores.length} 首曲庫</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex h-10 items-center gap-2 rounded-xl border border-slate-700/90 bg-slate-950 px-3 text-xs text-slate-200">
            <Keyboard size={14} className="shrink-0 text-slate-400" />
            <span className="sr-only">播放快捷鍵</span>
            <select
              aria-label="播放快捷鍵"
              value={playHotkey}
              onChange={(event) => setPlayHotkey(event.target.value)}
              className="cursor-pointer bg-transparent text-xs font-medium text-slate-200 outline-none"
            >
              <option value="Space" className="bg-slate-950 text-slate-100">Space 播放</option>
              <option value="Enter" className="bg-slate-950 text-slate-100">Enter 播放</option>
              <option value="None" className="bg-slate-950 text-slate-100">停用快捷鍵</option>
            </select>
          </label>

          {isInstallable ? (
            <button
              type="button"
              onClick={promptInstall}
              className="inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-700 bg-slate-900 px-3 text-xs font-semibold text-slate-200 transition-colors hover:border-sky-400/50 hover:text-sky-100"
            >
              <Download size={13} />
              <span>安裝桌面版</span>
            </button>
          ) : null}
        </div>
      </div>

      {isBusy && busyMessage ? (
        <div className="mt-2 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3.5 py-2 font-sans text-xs font-medium text-amber-100">
          {busyMessage}
        </div>
      ) : null}

      {scoreLibraryError ? (
        <div className="mt-2 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3.5 py-2 font-sans text-xs font-medium text-rose-100">
          曲庫清單載入失敗，請重新整理頁面再試。
        </div>
      ) : null}
    </div>
  );
});

export default ActiveScoreBar;
