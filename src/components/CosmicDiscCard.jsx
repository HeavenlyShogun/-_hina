import React, { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Disc3, Play, Sparkles } from 'lucide-react';
import {
  dispatchCosmicDiscCardEvent,
  getVinylCenterViewport,
} from '../utils/cosmicGeometry';

function computeSafeVinylAnchor(uiMode = 'normal') {
  if (typeof window === 'undefined') {
    return { x: 260, y: 180, showDocked: false };
  }
  const vw = window.innerWidth || 1280;
  const vh = window.innerHeight || 720;
  const vinyl = getVinylCenterViewport(vw, vh);

  // Keep docked translucent ID card anchored near the vinyl center while safely clear of the sticky header
  const minTop = uiMode === 'clear' ? 112 : 146;
  const safeX = Math.max(120, Math.min(vw - 140, vinyl.x));
  const safeY = Math.max(minTop, Math.min(vh - 220, vinyl.y));

  return {
    x: safeX,
    y: safeY,
    vinylX: vinyl.x,
    vinylY: vinyl.y,
    showDocked: uiMode === 'clear' ? vw >= 768 : vw >= 1200,
  };
}

const CosmicDiscCard = memo(({
  title = '',
  bpm = 90,
  timeSigNum = 4,
  timeSigDen = 4,
  performanceMode = 'solo',
  toneLabel = '鋼琴',
  isPlaying = false,
  isPaused = false,
  uiMode = 'normal',
  activeWorkspaceTab = 'stage',
  onExtractAndPlay,
  onPanelPointerDown,
}) => {
  const isInserted = Boolean(isPlaying);
  const [anchor, setAnchor] = useState(() => computeSafeVinylAnchor(uiMode));
  const [flight, setFlight] = useState(null);
  const prevInsertedRef = useRef(isInserted);
  const flightTimerRef = useRef(null);
  const flyingElRef = useRef(null);

  useEffect(() => {
    const syncAnchor = () => setAnchor(computeSafeVinylAnchor(uiMode));
    syncAnchor();
    window.addEventListener('resize', syncAnchor);
    window.addEventListener('orientationchange', syncAnchor);
    return () => {
      window.removeEventListener('resize', syncAnchor);
      window.removeEventListener('orientationchange', syncAnchor);
    };
  }, [uiMode]);

  useEffect(() => {
    const wasInserted = prevInsertedRef.current;
    prevInsertedRef.current = isInserted;

    if (wasInserted === isInserted || activeWorkspaceTab !== 'stage') {
      return undefined;
    }

    const action = isInserted ? 'extract' : 'dock';
    dispatchCosmicDiscCardEvent({ action });

    const prefersReducedMotion = typeof window !== 'undefined'
      && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (prefersReducedMotion || typeof document === 'undefined') {
      return undefined;
    }

    const dockEl = document.getElementById('song-id-card-dock');
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const vinyl = getVinylCenterViewport(vw, vh);

    const dockRect = dockEl?.getBoundingClientRect();
    const dockCenter = dockRect && dockRect.width > 0
      ? { x: dockRect.left + dockRect.width * 0.5, y: dockRect.top + dockRect.height * 0.5 }
      : { x: vw * 0.5, y: vh * 0.78 };

    const from = action === 'extract'
      ? { x: vinyl.x, y: vinyl.y, scale: 0.72, rotate: -14 }
      : { x: dockCenter.x, y: dockCenter.y, scale: 1.0, rotate: 0 };
    const to = action === 'extract'
      ? { x: dockCenter.x, y: dockCenter.y, scale: 1.0, rotate: 0 }
      : { x: vinyl.x, y: vinyl.y, scale: 0.68, rotate: -16 };

    if (flightTimerRef.current) {
      window.clearTimeout(flightTimerRef.current);
    }

    setFlight({ id: Date.now(), action, from, to });
    flightTimerRef.current = window.setTimeout(() => {
      setFlight(null);
      flightTimerRef.current = null;
    }, 640);

    return undefined;
  }, [activeWorkspaceTab, isInserted]);

  useEffect(() => () => {
    if (flightTimerRef.current) {
      window.clearTimeout(flightTimerRef.current);
    }
  }, []);

  useLayoutEffect(() => {
    if (!flight || !flyingElRef.current) return undefined;
    const el = flyingElRef.current;
    el.style.transition = 'none';
    el.style.transform = `translate3d(${flight.from.x}px, ${flight.from.y}px, 0) translate(-50%, -50%) scale(${flight.from.scale}) rotate(${flight.from.rotate}deg)`;
    el.style.opacity = '0.96';

    // Force style flush so the next frame smoothly transitions via GPU compositor
    void el.offsetWidth;

    const rafId = window.requestAnimationFrame(() => {
      if (!el.isConnected) return;
      el.style.transition = 'transform 600ms cubic-bezier(0.22, 1, 0.36, 1), opacity 600ms ease';
      el.style.transform = `translate3d(${flight.to.x}px, ${flight.to.y}px, 0) translate(-50%, -50%) scale(${flight.to.scale}) rotate(${flight.to.rotate}deg)`;
      el.style.opacity = flight.action === 'extract' ? '0.2' : '0.15';
    });

    return () => window.cancelAnimationFrame(rafId);
  }, [flight]);

  const modeLabel = performanceMode === 'band' ? '樂團 5 槽位' : '獨奏';

  return (
    <>
      {/* Translucent Song ID Card docked at the cosmic vinyl record when idle */}
      {activeWorkspaceTab === 'stage' && !isInserted && !flight && anchor.showDocked ? (
        <button
          type="button"
          onClick={onExtractAndPlay}
          onPointerDown={onPanelPointerDown}
          aria-label={`從星河唱片抽出《${title || '目前曲目'}》透明樂曲 ID 卡並播放`}
          title="點擊抽出透明樂曲 ID 卡並載入鍵盤區演奏"
          style={{
            transform: `translate3d(${anchor.x}px, ${anchor.y}px, 0) translate(-50%, -50%)`,
          }}
          className="group fixed left-0 top-0 z-10 flex w-56 cursor-pointer flex-col gap-1.5 rounded-2xl border border-cyan-200/35 bg-[linear-gradient(135deg,rgba(12,28,58,0.46),rgba(30,27,75,0.34))] px-3.5 py-2.5 text-left text-slate-100 shadow-[0_14px_38px_rgba(2,6,23,0.45),0_0_24px_rgba(56,189,248,0.16),inset_0_1px_0_rgba(255,255,255,0.22)] backdrop-blur-md transition-[border-color,box-shadow,background-color] duration-200 hover:border-amber-200/65 hover:bg-[linear-gradient(135deg,rgba(15,38,76,0.62),rgba(42,35,96,0.48))] hover:shadow-[0_16px_44px_rgba(2,6,23,0.5),0_0_30px_rgba(125,211,252,0.28)]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold tracking-[0.18em] text-amber-200/90">
              <Disc3 size={12} className="text-amber-300" />
              <span>VINYL ID CARD</span>
            </span>
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-cyan-200 opacity-85 transition-opacity group-hover:opacity-100">
              <Play size={10} fill="currentColor" />
              <span>抽出讀取</span>
            </span>
          </div>
          <div className="truncate text-xs font-bold text-white" title={title}>
            {title || '未命名曲目'}
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-1 font-mono text-[10px] text-sky-200/80 tabular-nums">
            <span>{bpm} BPM · {timeSigNum}/{timeSigDen}</span>
            <span className="truncate">{modeLabel} · {toneLabel}</span>
          </div>
        </button>
      ) : null}

      {/* Flying Translucent Song ID Card overlay during extract / dock transition */}
      {flight ? (
        <div
          ref={flyingElRef}
          aria-hidden="true"
          className="pointer-events-none fixed left-0 top-0 z-50 flex w-60 flex-col gap-1.5 rounded-2xl border border-cyan-200/75 bg-[linear-gradient(135deg,rgba(14,48,88,0.72),rgba(49,46,129,0.58))] px-4 py-3 text-slate-50 shadow-[0_0_42px_rgba(56,189,248,0.5),inset_0_1px_0_rgba(255,255,255,0.38)] backdrop-blur-lg will-change-transform"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold tracking-[0.2em] text-cyan-200">
              <Sparkles size={12} className="text-amber-300" />
              <span>{flight.action === 'extract' ? 'EXTRACTING ID CARD' : 'DOCKING TO VINYL'}</span>
            </span>
            <Disc3 size={13} className="animate-spin text-cyan-300" />
          </div>
          <div className="truncate text-xs font-bold text-white">
            {title || '未命名曲目'}
          </div>
          <div className="flex items-center justify-between font-mono text-[10px] text-cyan-100/85 tabular-nums">
            <span>{bpm} BPM · {timeSigNum}/{timeSigDen}</span>
            <span>{modeLabel}</span>
          </div>
        </div>
      ) : null}
    </>
  );
});

CosmicDiscCard.displayName = 'CosmicDiscCard';

export default CosmicDiscCard;
