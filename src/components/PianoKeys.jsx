import React, { memo, useCallback } from 'react';
import { NOTES_MAP, getSolfege } from '../constants/music';
import { useAudioConfig } from '../contexts/AudioConfigContext';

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
    <div className="key-wrapper group relative w-full min-w-0 max-w-none sm:max-w-[5.9rem] md:max-w-[5.5rem]">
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
}) => {
  const { globalKeyOffset } = useAudioConfig();

  return (
    <div id="lyre-keyboard" className="universe-keyboard relative z-20 mt-2 w-full max-w-[96rem] scroll-mt-6 px-2 sm:mt-3 sm:px-4">
      <div
        data-ui-panel="true"
        data-panel-mode={uiMode}
        onPointerDown={onPanelPointerDown}
        className="ui-panel universe-keyboard-frame group relative overflow-hidden rounded-[24px] border border-sky-200/25 p-3 text-slate-100 shadow-[0_35px_120px_rgba(2,6,23,0.42)] transition-colors duration-300 sm:rounded-[32px] sm:p-6 md:rounded-[44px] md:p-10"
      >
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top_left,rgba(34,211,238,0.08),transparent_30%),radial-gradient(circle_at_80%_22%,rgba(250,204,21,0.05),transparent_24%),linear-gradient(180deg,rgba(2,6,23,0.22),rgba(15,23,42,0.30))]" />
        <div className="pointer-events-none absolute inset-x-0 top-0 z-20 h-[3px] overflow-hidden rounded-t-[inherit] bg-slate-900/50">
          <div
            ref={progressBarRef}
            className="h-full w-0 bg-gradient-to-r from-sky-500 via-cyan-300 to-amber-300 will-change-[width]"
          />
        </div>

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
      </div>
    </div>
  );
});

export default PianoKeys;
