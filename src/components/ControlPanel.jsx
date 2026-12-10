import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Clock, Globe, Headphones, Save, Volume2, Zap } from 'lucide-react';
import { KEY_OPTIONS } from '../constants/music';
import { useAudioConfig } from '../contexts/AudioConfigContext';
import { usePlayback } from '../contexts/PlaybackContext';
import audioEngine from '../services/audioEngine';

const BPM_MIN = 20;
const BPM_MAX = 300;

function normalizeNumber(value, min, max, fallback) {
  const numeric = Number(value);
  const safeValue = Number.isFinite(numeric) ? numeric : fallback;
  const clamped = Math.min(max, Math.max(min, safeValue));
  return Number(clamped.toFixed(1));
}

function normalizeBpm(value, fallback = 90) {
  return normalizeNumber(value, BPM_MIN, BPM_MAX, fallback);
}

function formatDecimal(value, min = BPM_MIN, max = BPM_MAX, fallback = 90) {
  return normalizeNumber(value, min, max, fallback).toFixed(1);
}

const ControlPanel = memo(({
  embedded = false,
  uiMode = 'normal',
  onPanelPointerDown,
}) => {
  const {
    vol,
    setVol,
    tone,
    reverb,
    globalKeyOffset,
    setGlobalKeyOffset,
    sourcePreference = 'auto',
  } = useAudioConfig();
  const {
    bpm,
    setBpm,
    timeSigNum,
    setTimeSigNum,
    timeSigDen,
    setTimeSigDen,
    onApplySettingsToScore,
  } = usePlayback();

  const [bpmDraft, setBpmDraft] = useState(() => formatDecimal(bpm));
  const lastValidBpmRef = useRef(Number(bpm) || 90);
  const pendingBpmFrameRef = useRef(null);
  const pendingBpmValueRef = useRef(null);

  useEffect(() => {
    const numericBpm = Number(bpm);
    if (Number.isFinite(numericBpm) && numericBpm >= BPM_MIN && numericBpm <= BPM_MAX) {
      lastValidBpmRef.current = normalizeBpm(numericBpm);
    }
    setBpmDraft(formatDecimal(bpm));
  }, [bpm]);

  useEffect(() => () => {
    if (pendingBpmFrameRef.current !== null) {
      window.cancelAnimationFrame(pendingBpmFrameRef.current);
      pendingBpmFrameRef.current = null;
    }
  }, []);

  const applyBpm = useCallback((nextBpm) => {
    const numericBpm = normalizeBpm(nextBpm, lastValidBpmRef.current);
    lastValidBpmRef.current = numericBpm;
    setBpmDraft(formatDecimal(numericBpm));
    pendingBpmValueRef.current = numericBpm;

    if (pendingBpmFrameRef.current !== null) {
      return;
    }

    pendingBpmFrameRef.current = window.requestAnimationFrame(() => {
      pendingBpmFrameRef.current = null;
      setBpm(pendingBpmValueRef.current);
    });
  }, [setBpm]);

  const commitBpmDraft = useCallback(() => {
    const numericDraft = Number(bpmDraft);
    if (Number.isFinite(numericDraft) && numericDraft >= BPM_MIN) {
      applyBpm(numericDraft);
      return;
    }

    const fallbackBpm = normalizeBpm(lastValidBpmRef.current);
    setBpmDraft(formatDecimal(fallbackBpm));
    setBpm(fallbackBpm);
  }, [applyBpm, bpmDraft, setBpm]);

  return (
    <section
      data-ui-panel={embedded ? undefined : 'true'}
      data-panel-mode={uiMode}
      onPointerDown={onPanelPointerDown}
      aria-label="節奏與譜面設定"
      className={embedded ? 'w-full font-sans' : 'z-30 my-6 w-full max-w-6xl px-4 font-sans'}
    >
      <div
        className={
          embedded
            ? 'pt-2 text-slate-100'
            : 'rounded-2xl border border-sky-300/20 bg-[#08132b]/80 p-4 text-slate-100 backdrop-blur-md sm:p-5'
        }
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 text-xs font-bold tracking-wide text-slate-100">
            <Zap size={15} className="text-cyan-300" />
            <span>節奏與 MIDI 譜面參數</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                void audioEngine.previewTone(tone, {
                  outputGain: vol,
                  reverb,
                  sourcePreference,
                });
              }}
              className="inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap rounded-xl border border-cyan-300/35 bg-cyan-400/12 px-3.5 text-xs font-semibold text-cyan-100 transition-colors hover:bg-cyan-400/22"
              title="試聽目前主音色"
            >
              <Headphones size={14} />
              <span>試聽音色</span>
            </button>

            <button
              type="button"
              onClick={onApplySettingsToScore}
              disabled={!onApplySettingsToScore}
              className="inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-3.5 text-xs font-semibold text-emerald-100 transition-colors hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Save size={14} />
              <span>寫入設定至譜面</span>
            </button>
          </div>
        </div>

        <div className="grid gap-3.5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          {/* BPM 控制 */}
          <div className="flex flex-col gap-3 rounded-xl border border-sky-300/15 bg-[#040d21]/60 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-200">速度 (BPM)</span>
              <div className="flex items-center gap-1 rounded-xl border border-sky-300/20 bg-slate-950/80 p-1">
                <button
                  type="button"
                  onClick={() => applyBpm(lastValidBpmRef.current - 1)}
                  aria-label="降低 BPM"
                  className="flex h-9 w-9 items-center justify-center rounded-lg text-base font-bold text-cyan-300 transition-colors hover:bg-cyan-400/15 active:scale-95"
                >
                  -
                </button>
                <input
                  type="number"
                  aria-label="BPM value"
                  min={BPM_MIN}
                  max={BPM_MAX}
                  step="0.1"
                  value={bpmDraft}
                  onChange={(event) => setBpmDraft(event.target.value)}
                  onBlur={commitBpmDraft}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.currentTarget.blur();
                    }
                  }}
                  className="no-spinners h-9 w-16 bg-transparent text-center font-mono text-sm font-bold text-slate-50 outline-none tabular-nums"
                />
                <button
                  type="button"
                  onClick={() => applyBpm(lastValidBpmRef.current + 1)}
                  aria-label="提高 BPM"
                  className="flex h-9 w-9 items-center justify-center rounded-lg text-base font-bold text-cyan-300 transition-colors hover:bg-cyan-400/15 active:scale-95"
                >
                  +
                </button>
              </div>
            </div>
            <input
              type="range"
              aria-label="BPM"
              min={BPM_MIN}
              max={BPM_MAX}
              step="0.1"
              value={normalizeBpm(bpm, BPM_MIN)}
              onChange={(event) => applyBpm(Number(event.target.value))}
              className="h-2 w-full cursor-pointer accent-cyan-300"
            />
          </div>

          {/* 拍號 + 全域移調 */}
          <div className="grid gap-3.5 sm:grid-cols-2">
            <div className="flex flex-col justify-between gap-2.5 rounded-xl border border-sky-300/15 bg-[#040d21]/60 p-3.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                <Clock size={14} className="text-cyan-300" />
                <span>拍號</span>
              </div>
              <div className="flex items-center gap-1.5">
                <select
                  aria-label="Time signature numerator"
                  value={timeSigNum}
                  onChange={(event) => setTimeSigNum(Number(event.target.value))}
                  className="h-10 min-w-0 flex-1 rounded-xl border border-sky-300/20 bg-slate-950/85 px-2 text-center font-mono text-sm font-bold text-slate-100 outline-none transition-colors focus:border-cyan-300"
                >
                  {[2, 3, 4, 5, 6, 7, 8, 9, 12].map((value) => (
                    <option key={value} value={value} className="bg-slate-950 text-slate-50">{value}</option>
                  ))}
                </select>
                <span className="font-bold text-slate-400">/</span>
                <select
                  aria-label="Time signature denominator"
                  value={timeSigDen}
                  onChange={(event) => setTimeSigDen(Number(event.target.value))}
                  className="h-10 min-w-0 flex-1 rounded-xl border border-sky-300/20 bg-slate-950/85 px-2 text-center font-mono text-sm font-bold text-slate-100 outline-none transition-colors focus:border-cyan-300"
                >
                  {[2, 4, 8, 16].map((value) => (
                    <option key={value} value={value} className="bg-slate-950 text-slate-50">{value}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-col justify-between gap-2.5 rounded-xl border border-sky-300/15 bg-[#040d21]/60 p-3.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                <Globe size={14} className="text-indigo-300" />
                <span>全域移調</span>
              </div>
              <select
                aria-label="Global key offset"
                value={globalKeyOffset}
                onChange={(event) => setGlobalKeyOffset(Number(event.target.value))}
                className="h-10 w-full rounded-xl border border-sky-300/20 bg-slate-950/85 px-2.5 text-xs font-semibold text-slate-100 outline-none transition-colors focus:border-cyan-300"
              >
                {KEY_OPTIONS.map((option) => (
                  <option key={option.offset} value={option.offset} className="bg-slate-950 text-slate-50">
                    {option.displayName ?? option.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <div className="mt-3.5 flex items-center gap-3 rounded-xl border border-sky-300/15 bg-[#040d21]/60 px-3.5 py-3">
          <Volume2 size={15} className="shrink-0 text-cyan-300" />
          <span className="shrink-0 text-xs font-semibold text-slate-200">主音量</span>
          <input
            type="range"
            aria-label="主音量"
            min="0"
            max="1"
            step="0.01"
            value={vol}
            onChange={(event) => setVol(Number(event.target.value))}
            className="h-2 min-w-0 flex-1 cursor-pointer accent-cyan-300"
          />
          <span className="w-11 shrink-0 text-right font-mono text-xs font-semibold text-cyan-100 tabular-nums">
            {Math.round((Number(vol) || 0) * 100)}%
          </span>
        </div>
      </div>
    </section>
  );
});

export default ControlPanel;
