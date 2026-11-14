import React, { memo, useEffect, useRef, useState } from 'react';
import { Award, Repeat, RotateCcw, Sparkles, Target } from 'lucide-react';

function formatSeconds(sec) {
  const safe = Math.max(0, Number(sec) || 0);
  const mins = Math.floor(safe / 60);
  const rem = (safe % 60).toFixed(1).padStart(4, '0');
  return `${mins}:${rem}`;
}

const GRADE_STYLE_MAP = {
  PERFECT: 'border-emerald-300/45 bg-emerald-400/20 text-emerald-100 shadow-[0_0_24px_rgba(16,185,129,0.28)]',
  GOOD: 'border-amber-300/45 bg-amber-400/20 text-amber-100 shadow-[0_0_24px_rgba(245,158,11,0.24)]',
  MISS: 'border-rose-300/45 bg-rose-500/20 text-rose-100 shadow-[0_0_24px_rgba(244,63,94,0.24)]',
};

const PracticeHud = memo(({
  scoreTitle,
  practiceStats,
  lastJudgement,
  onResetStats,
  playbackState,
  onSeekToTime,
  uiMode = 'normal',
  onPanelPointerDown,
}) => {
  const [loopA, setLoopA] = useState(null);
  const [loopB, setLoopB] = useState(null);
  const [isLoopEnabled, setIsLoopEnabled] = useState(false);
  const lastLoopSeekAtRef = useRef(0);

  const currentTime = Math.max(0, Number(playbackState?.currentTime) || 0);
  const maxTime = Math.max(0, Number(playbackState?.maxTime) || 0);

  useEffect(() => {
    setLoopA(null);
    setLoopB(null);
    setIsLoopEnabled(false);
    lastLoopSeekAtRef.current = 0;
  }, [scoreTitle]);

  useEffect(() => {
    if (
      maxTime > 0
      && ((loopA !== null && loopA >= maxTime) || (loopB !== null && loopB > maxTime + 0.5))
    ) {
      setLoopA(null);
      setLoopB(null);
      setIsLoopEnabled(false);
      lastLoopSeekAtRef.current = 0;
    }
  }, [loopA, loopB, maxTime]);

  useEffect(() => {
    if (
      !isLoopEnabled
      || loopA === null
      || loopB === null
      || loopB <= loopA + 0.25
      || playbackState?.status !== 'playing'
    ) {
      return;
    }

    if (currentTime >= loopB) {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (now - lastLoopSeekAtRef.current < 250) {
        return;
      }
      lastLoopSeekAtRef.current = now;
      void onSeekToTime?.(loopA);
    }
  }, [currentTime, isLoopEnabled, loopA, loopB, onSeekToTime, playbackState?.status]);

  const totals = practiceStats?.totals ?? { perfect: 0, good: 0, miss: 0 };
  const resolved = Math.max(0, Number(practiceStats?.resolvedNotes) || 0);
  const accuracy = resolved > 0
    ? Math.round(((totals.perfect + totals.good * 0.7) / resolved) * 100)
    : 100;
  const currentMeasure = practiceStats?.currentMeasure ?? { index: 0, resolved: 0, total: 0 };

  const handleSetLoopA = () => {
    const nextA = Number(currentTime.toFixed(2));
    setLoopA(nextA);
    if (loopB !== null && loopB <= nextA + 0.25) {
      setLoopB(null);
      setIsLoopEnabled(false);
    }
  };

  const handleSetLoopB = () => {
    const startA = loopA ?? 0;
    const nextB = Number(Math.max(startA + 0.5, currentTime).toFixed(2));
    if (loopA === null) {
      setLoopA(0);
    }
    setLoopB(nextB);
    setIsLoopEnabled(true);
  };

  const handleClearLoop = () => {
    setLoopA(null);
    setLoopB(null);
    setIsLoopEnabled(false);
  };

  return (
    <section
      data-ui-panel="true"
      data-panel-mode={uiMode}
      onPointerDown={onPanelPointerDown}
      aria-label="跟彈練習與 A-B 段落循環面板"
      className="ui-panel rounded-[28px] border border-sky-200/20 bg-slate-950/65 px-4 py-3.5 text-slate-100 shadow-[0_18px_50px_rgba(2,6,23,0.38)] backdrop-blur-xl sm:px-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-2xl border border-emerald-300/30 bg-emerald-400/10 text-emerald-200">
            <Target size={18} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-black uppercase tracking-[0.28em] text-emerald-200/80">
                Practice HUD
              </span>
              <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] font-bold text-slate-300">
                小節 #{currentMeasure.index + 1} ({currentMeasure.resolved}/{currentMeasure.total || 0})
              </span>
            </div>
            <div className="mt-0.5 text-xs font-semibold text-slate-300">
              跟彈即時判定 · 支援電腦鍵盤與外接 MIDI 鍵盤同步計分
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {lastJudgement?.grade ? (
            <div
              key={`${lastJudgement.id}-${lastJudgement.judgedAt}`}
              className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1 text-xs font-black tracking-[0.16em] transition-all ${GRADE_STYLE_MAP[lastJudgement.grade] ?? GRADE_STYLE_MAP.GOOD}`}
            >
              <Sparkles size={13} />
              <span>{lastJudgement.grade}</span>
              <span className="text-[10px] font-bold opacity-85">
                {lastJudgement.noteName || lastJudgement.key?.toUpperCase()}
              </span>
            </div>
          ) : (
            <div className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] font-bold text-slate-300">
              <Award size={13} className="text-sky-300" />
              <span>按琴鍵開始跟彈計分</span>
            </div>
          )}

          <button
            type="button"
            onClick={onResetStats}
            title="重設跟彈統計"
            className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-[11px] font-bold text-slate-200 transition hover:bg-white/12"
          >
            <RotateCcw size={12} />
            重設統計
          </button>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
        <div className="rounded-2xl border border-white/10 bg-slate-900/65 px-3 py-2">
          <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">Combo 連擊</div>
          <div className="mt-0.5 text-sm font-black text-sky-100">
            {practiceStats?.currentCombo ?? 0}
            <span className="ml-1.5 text-[11px] font-semibold text-slate-400">
              最高 {practiceStats?.maxCombo ?? 0}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border border-white/10 bg-slate-900/65 px-3 py-2">
          <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">Accuracy 準確率</div>
          <div className="mt-0.5 text-sm font-black text-emerald-200">
            {accuracy}%
            <span className="ml-1.5 text-[11px] font-semibold text-slate-400">
              ({resolved}/{practiceStats?.totalNotes ?? 0})
            </span>
          </div>
        </div>

        <div className="rounded-2xl border border-emerald-300/20 bg-emerald-500/10 px-3 py-2">
          <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-emerald-200/80">PERFECT</div>
          <div className="mt-0.5 text-sm font-black text-emerald-100">{totals.perfect}</div>
        </div>

        <div className="rounded-2xl border border-amber-300/20 bg-amber-500/10 px-3 py-2">
          <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-amber-200/80">GOOD</div>
          <div className="mt-0.5 text-sm font-black text-amber-100">{totals.good}</div>
        </div>

        <div className="col-span-2 rounded-2xl border border-rose-300/20 bg-rose-500/10 px-3 py-2 sm:col-span-1">
          <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-rose-200/80">MISS</div>
          <div className="mt-0.5 text-sm font-black text-rose-100">{totals.miss}</div>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3 text-xs">
        <div className="flex items-center gap-2 text-slate-300">
          <Repeat size={14} className={isLoopEnabled ? 'text-cyan-300' : 'text-slate-400'} />
          <span className="font-bold">A-B 段落循環練習：</span>
          <span className="rounded-full border border-white/10 bg-slate-900/80 px-2.5 py-0.5 font-mono text-[11px] text-cyan-100">
            A: {loopA !== null ? formatSeconds(loopA) : '--:--'} → B: {loopB !== null ? formatSeconds(loopB) : (maxTime ? formatSeconds(maxTime) : '--:--')}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleSetLoopA}
            className="rounded-xl border border-cyan-300/25 bg-cyan-500/10 px-2.5 py-1 text-[11px] font-bold text-cyan-100 transition hover:bg-cyan-500/20"
          >
            設 A 點 ({formatSeconds(currentTime)})
          </button>
          <button
            type="button"
            onClick={handleSetLoopB}
            className="rounded-xl border border-cyan-300/25 bg-cyan-500/10 px-2.5 py-1 text-[11px] font-bold text-cyan-100 transition hover:bg-cyan-500/20"
          >
            設 B 點
          </button>
          <button
            type="button"
            disabled={loopA === null || loopB === null}
            onClick={() => setIsLoopEnabled((prev) => !prev)}
            className={`rounded-xl border px-2.5 py-1 text-[11px] font-bold transition disabled:opacity-45 ${
              isLoopEnabled
                ? 'border-emerald-300/45 bg-emerald-500/20 text-emerald-100'
                : 'border-white/15 bg-white/5 text-slate-200 hover:bg-white/10'
            }`}
          >
            {isLoopEnabled ? '循環中' : '啟用循環'}
          </button>
          {(loopA !== null || loopB !== null) ? (
            <button
              type="button"
              onClick={handleClearLoop}
              className="rounded-xl border border-rose-300/25 bg-rose-500/10 px-2.5 py-1 text-[11px] font-bold text-rose-100 transition hover:bg-rose-500/20"
            >
              清除 A-B
            </button>
          ) : null}
        </div>
      </div>
    </section>
  );
});

export default PracticeHud;
