import React, { memo, useMemo, useState } from 'react';
import { ListMusic, Pause, Play, Repeat, Repeat1, RotateCcw, Shuffle, SkipBack, SkipForward } from 'lucide-react';
import useLivePlaybackFrame from '../hooks/useLivePlaybackFrame';
import { usePlayback } from '../contexts/PlaybackContext';

const secondsLabel = (value) => {
  const seconds = Math.max(0, Math.floor(Number(value) || 0));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
};

const DynamicTransport = memo(({
  title = '',
  queue: libraryScores = [],
  bpm = 90,
  currentIndex = -1,
  onSelectQueueItem,
  onPanelPointerDown,
}) => {
  const {
    isPlaying, isPaused, bpm: contextBpm, onTogglePlay, onPause, onResume, onRestart,
    onSeekToTime, onScrubToTime, playlist,
  } = usePlayback();
  const frame = useLivePlaybackFrame();
  const [scrub, setScrub] = useState(null);
  const [queueOpen, setQueueOpen] = useState(false);
  const actualBpm = Number(contextBpm ?? bpm) || 90;
  const duration = Math.max(Number(frame.maxTime) || 0, 0);
  const current = scrub ?? Math.min(Number(frame.currentTime) || 0, duration);
  const customQueue = playlist?.queue ?? [];
  const usingCustomQueue = customQueue.length > 0;
  const visibleQueue = usingCustomQueue ? customQueue : libraryScores;
  const activeIndex = usingCustomQueue ? playlist.currentIndex : currentIndex;
  const playMode = playlist?.playMode ?? 'sequence';
  const isActive = isPlaying || isPaused;
  const modeText = playMode === 'loop-all' ? '清單循環' : playMode === 'loop-one' ? '單曲循環' : playMode === 'shuffle' ? '隨機播放' : '依序播放';
  const nextRepeatMode = useMemo(() => ({ sequence: 'loop-all', 'loop-all': 'loop-one', 'loop-one': 'sequence' }), []);
  const canPrevious = activeIndex > 0 || current > 3;
  const canNext = activeIndex >= 0 && (activeIndex < visibleQueue.length - 1 || playMode !== 'sequence');

  const chooseTrack = (index) => {
    if (usingCustomQueue) {
      playlist.playQueueIndex(index).catch((error) => console.error('Failed to load playlist track.', error));
    } else {
      onSelectQueueItem?.(index);
    }
    setQueueOpen(false);
  };

  const previous = () => {
    if (current > 3) {
      onRestart?.();
    } else if (usingCustomQueue) {
      playlist.playPrevScore().catch((error) => console.error('Failed to play previous track.', error));
    } else if (activeIndex > 0) {
      chooseTrack(activeIndex - 1);
    } else {
      onRestart?.();
    }
  };

  const next = () => {
    if (playMode === 'loop-one') {
      if (usingCustomQueue) {
        playlist.playQueueIndex(activeIndex).catch((error) => console.error('Failed to repeat playlist track.', error));
      } else {
        onRestart?.();
      }
      return;
    }
    if (usingCustomQueue) {
      playlist.playNextScore().catch((error) => console.error('Failed to play next track.', error));
      return;
    }
    if (playMode === 'shuffle' && visibleQueue.length > 1) {
      const candidates = visibleQueue.map((_, index) => index).filter((index) => index !== activeIndex);
      chooseTrack(candidates[Math.floor(Math.random() * candidates.length)]);
    } else if (activeIndex < visibleQueue.length - 1) {
      chooseTrack(activeIndex + 1);
    } else if (playMode === 'loop-all' && visibleQueue.length) {
      chooseTrack(0);
    }
  };

  const setMode = (mode) => playlist?.changePlayMode?.(mode);
  const previewTime = (value) => {
    const nextTime = Math.max(0, Math.min(Number(value) || 0, duration));
    setScrub(nextTime);
    onScrubToTime?.(nextTime);
  };
  const commitTime = (value) => {
    const nextTime = Math.max(0, Math.min(Number(value) || 0, duration));
    setScrub(null);
    onSeekToTime?.(nextTime);
  };

  return (
    <section
      data-ui-panel="true"
      onPointerDown={onPanelPointerDown}
      className="universe-transport relative z-20 w-full rounded-2xl border border-slate-700/60 bg-[#0F172A]/75 p-4 font-sans text-slate-50 shadow-[0_24px_70px_rgba(2,6,23,.38)] backdrop-blur-md sm:p-5"
      aria-label="主播放控制列"
    >
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:gap-4">
        <div className="min-w-0">
          <div className={`truncate text-sm font-bold ${isPlaying ? 'transport-title-active' : 'text-slate-100'}`} title={title}>
            {title || '尚未選擇樂曲'}
          </div>
          <div className="mt-1 flex items-center gap-2 text-xs text-slate-400 tabular-nums">
            <span className="text-sky-300">{actualBpm} BPM</span>
            <span aria-hidden="true">·</span>
            <span>{modeText}</span>
          </div>
        </div>

        <div className="col-span-2 flex items-center justify-center gap-2 sm:col-span-1 sm:gap-3">
          <button
            type="button"
            aria-label="隨機播放"
            aria-pressed={playMode === 'shuffle'}
            onClick={() => setMode(playMode === 'shuffle' ? 'sequence' : 'shuffle')}
            className={`relative rounded-xl p-2 transition active:scale-95 ${playMode === 'shuffle' ? 'bg-sky-500/20 text-sky-200' : 'text-slate-400 hover:bg-slate-800/70 hover:text-white'}`}
            title="切換隨機播放"
          >
            <Shuffle size={17} />
          </button>

          <button
            type="button"
            aria-label="上一首"
            disabled={!canPrevious}
            onClick={previous}
            className="rounded-xl p-2 text-slate-300 transition hover:bg-slate-800/70 hover:text-white active:scale-95 disabled:opacity-30"
            title="上一首 / 回到開頭"
          >
            <SkipBack size={19} fill="currentColor" />
          </button>

          <button
            type="button"
            aria-label={isPlaying ? '暫停' : '播放'}
            onClick={() => (isPlaying ? onPause?.() : isPaused ? onResume?.() : onTogglePlay?.())}
            className="relative grid h-12 w-12 shrink-0 place-items-center rounded-full bg-gradient-to-br from-amber-200 via-cyan-100 to-sky-400 text-slate-950 shadow-[0_0_20px_rgba(34,211,238,.28)] transition hover:brightness-105 active:scale-95 sm:h-14 sm:w-14"
            title={isPlaying ? '暫停播放' : isPaused ? '繼續播放' : '開始播放'}
          >
            {isActive && <span className="transport-pulse" style={{ animationDuration: `${60 / actualBpm}s` }} />}
            <span className="relative">
              {isPlaying ? <Pause size={21} fill="currentColor" /> : <Play size={21} className="translate-x-0.5" fill="currentColor" />}
            </span>
          </button>

          <button
            type="button"
            aria-label="從頭重播"
            onClick={() => onRestart?.()}
            className="rounded-xl p-2 text-slate-300 transition hover:bg-slate-800/70 hover:text-white active:scale-95"
            title="從頭開始播放"
          >
            <RotateCcw size={17} />
          </button>

          <button
            type="button"
            aria-label="下一首"
            disabled={!canNext}
            onClick={next}
            className="rounded-xl p-2 text-slate-300 transition hover:bg-slate-800/70 hover:text-white active:scale-95 disabled:opacity-30"
            title="下一首"
          >
            <SkipForward size={19} fill="currentColor" />
          </button>

          <button
            type="button"
            aria-label={`循環模式：${modeText}`}
            aria-pressed={playMode === 'loop-all' || playMode === 'loop-one'}
            onClick={() => setMode(nextRepeatMode[playMode] ?? 'loop-all')}
            className={`relative rounded-xl p-2 transition active:scale-95 ${playMode === 'loop-all' || playMode === 'loop-one' ? 'bg-sky-500/20 text-sky-200' : 'text-slate-400 hover:bg-slate-800/70 hover:text-white'}`}
            title={`循環模式：${modeText}`}
          >
            {playMode === 'loop-one' ? <Repeat1 size={17} /> : <Repeat size={17} />}
          </button>
        </div>

        <div className="col-span-2 flex min-w-0 justify-center sm:col-span-1 sm:justify-end">
          <button
            type="button"
            onClick={() => setQueueOpen((open) => !open)}
            aria-expanded={queueOpen}
            className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs text-slate-300 transition hover:border-slate-600 hover:text-white tabular-nums"
          >
            <ListMusic size={15} className="text-sky-300" />
            <span className="font-mono">{secondsLabel(current)} / {secondsLabel(duration)}</span>
            <span className="hidden text-slate-400 md:inline">· 佇列 {visibleQueue.length}</span>
          </button>
        </div>
      </div>

      <div className="mt-3 flex items-center gap-3">
        <span className="w-10 shrink-0 text-right font-mono text-[11px] text-slate-400 tabular-nums sm:hidden">{secondsLabel(current)}</span>
        <input
          aria-label="播放進度條"
          type="range"
          min="0"
          max={duration || 1}
          step="0.1"
          value={current}
          onChange={(event) => previewTime(event.target.value)}
          onPointerUp={(event) => commitTime(event.currentTarget.value)}
          onKeyUp={(event) => commitTime(event.currentTarget.value)}
          className="h-1.5 min-w-0 flex-1 cursor-pointer accent-sky-400"
        />
        <span className="w-10 shrink-0 font-mono text-[11px] text-slate-400 tabular-nums sm:hidden">{secondsLabel(duration)}</span>
      </div>

      {scrub !== null ? (
        <div className="mt-1 text-center font-mono text-[11px] text-sky-200 tabular-nums">
          預覽 {secondsLabel(scrub)}
        </div>
      ) : null}

      {queueOpen ? (
        <div className="custom-scrollbar mt-3 max-h-56 overflow-auto rounded-xl border border-slate-800 bg-slate-950/85 p-1.5">
          {visibleQueue.length ? visibleQueue.map((item, index) => (
            <button
              key={item.id ?? item.slug ?? item.filename ?? index}
              type="button"
              onClick={() => chooseTrack(index)}
              className={`flex w-full items-center gap-3 truncate rounded-lg px-3 py-2 text-left text-xs transition-colors ${
                index === activeIndex
                  ? 'bg-sky-500/20 text-sky-100'
                  : 'text-slate-300 hover:bg-slate-800/70'
              }`}
            >
              <span className="w-6 shrink-0 font-mono text-slate-400 tabular-nums">
                {String(index + 1).padStart(2, '0')}
              </span>
              <span className="truncate">{item.displayTitle ?? item.title ?? item.filename}</span>
              {index === activeIndex ? (
                <span className="equalizer ml-auto flex h-4 shrink-0 items-end gap-0.5" aria-label="正在播放">
                  <i />
                  <i />
                  <i />
                </span>
              ) : null}
            </button>
          )) : (
            <p className="px-3 py-2 text-xs text-slate-400">佇列目前為空</p>
          )}
        </div>
      ) : null}
    </section>
  );
});

export default DynamicTransport;
