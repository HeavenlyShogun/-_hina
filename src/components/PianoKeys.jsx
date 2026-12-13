import React, { memo, useCallback } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Circle,
  Cpu,
  Download,
  FileJson,
  Pause,
  Play,
  Square,
  Trash2,
} from 'lucide-react';
import { NOTES_MAP, getSolfege } from '../constants/music';
import { useAudioConfig } from '../contexts/AudioConfigContext';
import { formatRecordingDuration } from '../utils/performanceRecorder';

const FLAT_LYRE_KEYS = NOTES_MAP.flatMap((row) => row.keys);

const PianoKey = memo(({
  keyInfo,
  isSharp,
  globalOffset,
  isActive,
  onActivate,
  onDeactivate,
  onToggleSharp,
}) => {
  const totalOffset = globalOffset + (isSharp ? 1 : 0);
  const displayOffset =
    totalOffset !== 0
      ? (Math.abs(totalOffset) <= 2
          ? (totalOffset > 0 ? '#' : 'b').repeat(Math.abs(totalOffset))
          : `${totalOffset > 0 ? '#' : 'b'}${Math.abs(totalOffset)}`)
      : null;

  const handleToggle = useCallback((event) => {
    event.stopPropagation();
    onToggleSharp(keyInfo.k);
  }, [onToggleSharp, keyInfo.k]);

  const handleDown = useCallback((event) => {
    if (event.pointerType !== 'touch') {
      event.preventDefault();
    }
    if (event.pointerType !== 'touch' && event.currentTarget.setPointerCapture) {
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {}
    }
    onActivate(keyInfo.k);
  }, [onActivate, keyInfo.k]);

  const handleUp = useCallback((event) => {
    if (event.pointerType !== 'touch') {
      event.preventDefault();
    }
    if (event.currentTarget.releasePointerCapture && event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {}
    }
    onDeactivate(keyInfo.k);
  }, [onDeactivate, keyInfo.k]);

  return (
    <div
      id={`key-container-${keyInfo.k}`}
      className="key-wrapper group relative w-full min-w-0 max-w-none sm:max-w-[5.9rem] md:max-w-[5.5rem]"
    >
      <div className="lyre-key-aura" data-active={isActive} />
      <button
        type="button"
        onClick={handleToggle}
        aria-label={`${keyInfo.k.toUpperCase()} 鍵切換升半音`}
        aria-pressed={isSharp}
        title="切換此琴鍵升半音 (#)"
        className="lyre-sharp-btn absolute -right-1.5 -top-5 z-30 flex h-11 w-11 min-h-[44px] min-w-[44px] items-end justify-end p-1 [touch-action:manipulation] sm:-right-2 sm:-top-4"
      >
        <span
          aria-hidden="true"
          className={`lyre-sharp-pill flex h-5 w-5 items-center justify-center rounded-full border text-[8px] font-black transition-all md:h-6 md:w-6 md:text-[9px] ${isSharp ? 'scale-110 border-amber-200 bg-amber-400 text-amber-950 shadow-[0_0_14px_rgba(251,191,36,0.42)]' : 'border-white/10 bg-black/55 text-white/70 hover:bg-white/10 group-hover:text-white/90'}`}
        >
          #
        </span>
      </button>
      <button
        id={`key-${keyInfo.k}`}
        type="button"
        onPointerDown={handleDown}
        onPointerUp={handleUp}
        onPointerLeave={handleUp}
        onPointerCancel={handleUp}
        onLostPointerCapture={handleUp}
        data-active={isActive}
        className={`lyre-key-button relative flex aspect-square min-h-[2.6rem] w-full min-w-[2.6rem] select-none flex-col items-center justify-center rounded-[0.95rem] border [touch-action:manipulation] sm:min-h-[5rem] sm:min-w-0 sm:rounded-[1.35rem] md:min-h-[5.4rem] ${isActive ? 'playing-active' : ''}`}
      >
        <span className="lyre-key-note-wrap">
          <span className="lyre-key-note flex items-start font-sans text-[0.95rem] font-black tracking-normal sm:text-[1.55rem] md:text-[1.75rem]">
            {getSolfege(keyInfo.n)}
            {displayOffset && <sup className="lyre-key-offset ml-0.5 text-[9px] sm:text-[10px]">{displayOffset}</sup>}
          </span>
        </span>
        <span className="lyre-key-label mt-0.5 font-mono text-[8px] font-bold uppercase tracking-[0.14em] sm:mt-1 sm:text-[10px] sm:tracking-[0.24em] md:text-[11px]">{keyInfo.k}</span>
      </button>
    </div>
  );
});

const PianoKeys = memo(({
  accidentals,
  activeKeys,
  onKeyActivate,
  onKeyDeactivate,
  onToggleSharp,
  progressBarRef,
  uiMode = 'normal',
  onPanelPointerDown,
  isCollapsed = false,
  isTransparentOverlay = false,
  onToggleCollapsed,
  onRestoreFullUi,
  recorder = null,
  songCard = null,
}) => {
  const { globalKeyOffset } = useAudioConfig();
  const isRecording = Boolean(recorder?.isRecording);
  const hasRecordedScore = Boolean(recorder?.recordedScore);
  const isPlayingScore = Boolean(songCard?.isPlaying);

  return (
    <div
      id="lyre-keyboard"
      className={`universe-keyboard relative z-20 w-full max-w-[96rem] scroll-mt-6 px-2 sm:px-4 ${
        isTransparentOverlay ? 'mt-auto pt-4' : 'mt-2 sm:mt-3'
      }`}
    >
      <div
        data-ui-panel="true"
        data-panel-mode={uiMode}
        data-collapsed={isCollapsed ? 'true' : 'false'}
        data-transparent-overlay={isTransparentOverlay ? 'true' : 'false'}
        onPointerDown={onPanelPointerDown}
        className={`ui-panel universe-keyboard-frame group relative overflow-hidden border border-sky-200/25 text-slate-100 shadow-[0_35px_120px_rgba(2,6,23,0.42)] transition-all duration-300 ${
          isCollapsed
            ? 'rounded-[20px] px-3 py-2.5 sm:px-5 sm:py-3'
            : 'rounded-[24px] p-3 sm:rounded-[32px] sm:p-6 md:rounded-[44px] md:p-10'
        }`}
      >
        {!isTransparentOverlay ? (
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top_left,rgba(34,211,238,0.08),transparent_30%),radial-gradient(circle_at_80%_22%,rgba(250,204,21,0.05),transparent_24%),linear-gradient(180deg,rgba(2,6,23,0.22),rgba(15,23,42,0.30))]" />
        ) : null}
        <div className="pointer-events-none absolute inset-x-0 top-0 z-20 h-[3px] overflow-hidden rounded-t-[inherit] bg-slate-900/50">
          <div
            ref={progressBarRef}
            className="h-full w-0 bg-gradient-to-r from-sky-500 via-cyan-300 to-amber-300 will-change-[width]"
          />
        </div>

        {/* Play-zone recording, translucent Song ID card reader dock & keyboard collapse toolbar */}
        <div className={`relative z-20 flex flex-wrap items-center justify-between gap-2 ${isCollapsed ? '' : 'mb-3 border-b border-sky-200/12 pb-2.5 sm:mb-5 sm:pb-3'}`}>
          <div className="flex flex-wrap items-center gap-2">
            {recorder ? (
              <>
                <button
                  type="button"
                  onClick={isRecording ? recorder.stopRecording : recorder.startRecording}
                  aria-pressed={isRecording}
                  className={`inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-xs font-bold transition-colors ${
                    isRecording
                      ? 'border-rose-400/70 bg-rose-500/25 text-rose-100 hover:bg-rose-500/35'
                      : 'border-sky-300/25 bg-slate-950/60 text-sky-100 hover:border-cyan-300/50 hover:bg-slate-900/80'
                  }`}
                >
                  {isRecording ? (
                    <>
                      <Square size={12} fill="currentColor" className="text-rose-300" />
                      <span>停止錄製</span>
                    </>
                  ) : (
                    <>
                      <Circle size={11} fill="currentColor" className="text-rose-400" />
                      <span>錄製彈奏</span>
                    </>
                  )}
                </button>

                {isRecording ? (
                  <span className="inline-flex items-center gap-2 font-mono text-xs font-semibold text-rose-200 tabular-nums">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-rose-400" aria-hidden="true" />
                    <span>{formatRecordingDuration(recorder.elapsedMs)}</span>
                    <span className="text-slate-300">· {recorder.noteCount} 音符</span>
                  </span>
                ) : null}

                {!isRecording && hasRecordedScore ? (
                  <div className="flex flex-wrap items-center gap-1.5" aria-label="錄製成品操作">
                    <span className="mr-0.5 font-mono text-[11px] font-semibold text-cyan-200/90 tabular-nums">
                      已錄 {recorder.noteCount} 音符
                    </span>
                    <button
                      type="button"
                      onClick={recorder.loadRecordedIntoPlayer}
                      className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-emerald-400/45 bg-emerald-500/20 px-2.5 text-xs font-bold text-emerald-100 transition-colors hover:bg-emerald-500/30"
                      title="載入錄音至播放器並立即播放"
                    >
                      <Play size={12} fill="currentColor" />
                      <span>載入播放</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => recorder.exportRecorded('midi')}
                      className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-sky-400/35 bg-sky-500/15 px-2.5 text-xs font-semibold text-sky-100 transition-colors hover:bg-sky-500/25"
                      title="下載錄音為標準 MIDI (.mid)"
                    >
                      <Download size={12} />
                      <span>MIDI</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => recorder.exportRecorded('txt')}
                      className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-emerald-400/30 bg-emerald-500/12 px-2.5 text-xs font-semibold text-emerald-100 transition-colors hover:bg-emerald-500/22"
                      title="下載錄音為 ESP32 .txt 曲譜"
                    >
                      <Cpu size={12} />
                      <span>TXT</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => recorder.exportRecorded('json')}
                      className="inline-flex min-h-9 items-center gap-1 rounded-xl border border-indigo-400/30 bg-indigo-500/12 px-2.5 text-xs font-semibold text-indigo-100 transition-colors hover:bg-indigo-500/22"
                      title="下載錄音為 Slim JSON 譜面"
                    >
                      <FileJson size={12} />
                      <span>JSON</span>
                    </button>
                    <button
                      type="button"
                      onClick={recorder.clearRecording}
                      aria-label="清除錄製片段"
                      title="清除目前錄製片段"
                      className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-700/80 bg-slate-950/60 text-slate-400 transition-colors hover:border-rose-400/45 hover:text-rose-200"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ) : null}
              </>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {songCard ? (
              <button
                id="song-id-card-dock"
                type="button"
                data-card-state={isPlayingScore ? 'inserted' : 'docked'}
                onClick={songCard.onTogglePlayPause}
                aria-pressed={isPlayingScore}
                title={isPlayingScore ? '暫停播放（透明 ID 卡歸位唱片）' : '開始播放（從星河唱片抽出透明 ID 卡）'}
                className={`inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-xs font-bold backdrop-blur-md transition-all duration-200 ${
                  isPlayingScore
                    ? 'border-cyan-300/65 bg-cyan-500/25 text-cyan-50 shadow-[0_0_20px_rgba(56,189,248,0.28)] hover:bg-cyan-500/35'
                    : 'border-sky-300/30 bg-slate-950/60 text-sky-100 hover:border-cyan-300/55 hover:bg-slate-900/80'
                }`}
              >
                {isPlayingScore ? (
                  <>
                    <Pause size={12} fill="currentColor" className="shrink-0 text-cyan-200" />
                    <span>暫停播放</span>
                  </>
                ) : (
                  <>
                    <Play size={12} fill="currentColor" className="shrink-0 text-cyan-300" />
                    <span>開始播放</span>
                  </>
                )}
              </button>
            ) : null}

            {isTransparentOverlay && onRestoreFullUi ? (
              <button
                type="button"
                onClick={onRestoreFullUi}
                className="inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-xl border border-cyan-300/35 bg-slate-950/55 px-3 text-xs font-semibold text-sky-100 transition-colors hover:border-cyan-300/65 hover:bg-slate-900/75"
                title="恢復顯示完整演奏台介面"
              >
                <span>恢復完整介面</span>
              </button>
            ) : null}

            {onToggleCollapsed ? (
              <button
                type="button"
                onClick={onToggleCollapsed}
                aria-expanded={!isCollapsed}
                className="inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-xl border border-sky-300/25 bg-slate-950/60 px-3 text-xs font-semibold text-cyan-100 transition-colors hover:border-cyan-300/50 hover:bg-slate-900/80"
                title={isTransparentOverlay ? '收合透明琴鍵，回到純頂部導覽列背景欣賞狀態' : '收合琴鍵並切換為僅保留頂部導覽列的沉浸背景狀態'}
              >
                {isCollapsed ? (
                  <>
                    <ChevronDown size={14} />
                    <span>展開琴鍵</span>
                  </>
                ) : (
                  <>
                    <ChevronUp size={14} />
                    <span>收合琴鍵</span>
                  </>
                )}
              </button>
            ) : null}
          </div>
        </div>

        {/* Miniature glowing star-horizon keys when collapsed */}
        {isCollapsed ? (
          <div className="relative z-10 mt-2 flex items-center justify-between gap-1 px-1" aria-hidden="true">
            {FLAT_LYRE_KEYS.map((keyInfo) => {
              const lit = activeKeys.has(keyInfo.k);
              return (
                <span
                  key={keyInfo.k}
                  className={`h-1.5 flex-1 rounded-full transition-all duration-150 ${
                    lit
                      ? 'scale-y-150 bg-cyan-300 shadow-[0_0_12px_rgba(103,232,249,0.95)]'
                      : 'bg-sky-200/15'
                  }`}
                />
              );
            })}
          </div>
        ) : (
          <div className="mobile-keyboard-grid relative z-10 pt-2">
            {NOTES_MAP.map((row, rowIndex) => (
              <div key={rowIndex} className="relative mb-3 grid grid-cols-1 gap-1.5 last:mb-0 sm:mb-6 sm:gap-4 md:mb-8 md:gap-6 lg:grid-cols-[104px_1fr] lg:items-center">
                <div className="flex w-full items-center justify-between px-1 text-center lg:flex-col lg:items-end lg:justify-center lg:px-0 lg:text-right">
                  <span className="text-[10px] font-bold text-sky-100 sm:text-xs">{row.label}</span>
                  <span className="text-[10px] font-medium tracking-wider text-slate-400">{row.sub}</span>
                </div>
                <div className="grid grid-cols-7 items-center justify-items-stretch gap-1.5 sm:gap-4 md:gap-5">
                  {row.keys.map((key) => (
                    <PianoKey
                      key={key.k}
                      keyInfo={key}
                      isSharp={!!accidentals[key.k]}
                      globalOffset={globalKeyOffset}
                      isActive={activeKeys.has(key.k)}
                      onActivate={onKeyActivate}
                      onDeactivate={onKeyDeactivate}
                      onToggleSharp={onToggleSharp}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
});

export default PianoKeys;
