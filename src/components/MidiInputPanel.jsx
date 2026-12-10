import React, { memo, useState } from 'react';
import { Activity, ChevronDown, ChevronUp, Cable, Power, RefreshCw, ShieldAlert, Sliders, VolumeX } from 'lucide-react';
import { MIDI_MAPPING_MODES, MIDI_VELOCITY_CURVES } from '../utils/midiInputHandler';

const STATUS_META = {
  connected: {
    label: 'MIDI 已連線',
    badgeClass: 'border-emerald-300/45 bg-emerald-400/15 text-emerald-100',
    dotClass: 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.9)]',
  },
  waiting: {
    label: '等待外接 MIDI 鍵盤',
    badgeClass: 'border-cyan-300/40 bg-cyan-400/15 text-cyan-100',
    dotClass: 'bg-cyan-300 animate-pulse',
  },
  connecting: {
    label: 'MIDI 掃描連線中...',
    badgeClass: 'border-amber-300/40 bg-amber-400/15 text-amber-100',
    dotClass: 'bg-amber-300 animate-pulse',
  },
  denied: {
    label: 'MIDI 權限未授權',
    badgeClass: 'border-rose-300/45 bg-rose-500/15 text-rose-100',
    dotClass: 'bg-rose-400',
  },
  unsupported: {
    label: 'Web MIDI 未支援 (可用模擬測試)',
    badgeClass: 'border-slate-400/35 bg-slate-800/70 text-slate-200',
    dotClass: 'bg-slate-400',
  },
  disabled: {
    label: 'MIDI 輸入已停用',
    badgeClass: 'border-slate-500/35 bg-slate-900/60 text-slate-400',
    dotClass: 'bg-slate-500',
  },
  idle: {
    label: 'MIDI 待命中',
    badgeClass: 'border-slate-400/35 bg-slate-800/70 text-slate-200',
    dotClass: 'bg-slate-400',
  },
};

const TEST_MIDI_NOTES = [
  { label: 'C3 低音', midi: 48, velocity: 100 },
  { label: 'C4 中央Do', midi: 60, velocity: 108 },
  { label: 'C#4 黑鍵', midi: 61, velocity: 104 },
  { label: 'E4 Mi', midi: 64, velocity: 108 },
  { label: 'G4 Sol', midi: 67, velocity: 112 },
  { label: 'C5 高音Do', midi: 72, velocity: 115 },
];

const OCTAVE_OPTIONS = [-2, -1, 0, 1, 2];

const MidiInputPanel = memo(({
  midiInput,
  embedded = false,
  uiMode = 'normal',
  onPanelPointerDown,
}) => {
  const [isExpanded, setIsExpanded] = useState(false);

  if (!midiInput) {
    return null;
  }

  const {
    status = 'idle',
    devices = [],
    settings = {},
    updateSettings,
    lastActivity,
    activeNoteCount = 0,
    sustainActive = false,
    releaseAllNotes,
    reconnect,
    triggerSimulatedMidiNote,
  } = midiInput;

  const statusInfo = STATUS_META[status] ?? STATUS_META.idle;
  const connectedCount = devices.length;
  const currentOctaveShift = Number(settings.octaveShift) || 0;

  const handleChordTest = () => {
    triggerSimulatedMidiNote?.(60, 102, 420);
    triggerSimulatedMidiNote?.(64, 106, 420);
    triggerSimulatedMidiNote?.(67, 110, 420);
    triggerSimulatedMidiNote?.(72, 114, 420);
  };

  return (
    <section
      id="midi-input-panel"
      aria-label="External MIDI Keyboard Controller"
      data-ui-panel={embedded ? undefined : 'true'}
      data-panel-mode={uiMode}
      onPointerDown={onPanelPointerDown}
      className={
        embedded
          ? 'relative z-10 w-full text-slate-100'
          : 'ui-panel relative z-20 w-full rounded-[26px] border border-cyan-200/25 bg-slate-950/75 px-4 py-3 text-slate-100 shadow-[0_20px_60px_rgba(2,6,23,0.45)] backdrop-blur-xl sm:px-5 sm:py-3.5'
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex min-h-9 items-center gap-2 rounded-full border border-cyan-300/30 bg-cyan-400/10 px-3 py-1 text-[11px] font-bold tracking-[0.1em] text-cyan-100">
            <Cable size={14} className="text-cyan-300" />
            <span>外接 MIDI 鍵盤</span>
          </div>

          <div
            role="status"
            aria-label="MIDI 連線狀態"
            className={`inline-flex min-h-9 items-center gap-2 rounded-full border px-3 py-1 text-[11px] font-bold ${statusInfo.badgeClass}`}
          >
            <span className={`h-2 w-2 rounded-full ${statusInfo.dotClass}`} />
            <span>
              {status === 'connected'
                ? `${statusInfo.label} (${connectedCount} 台)`
                : statusInfo.label}
            </span>
          </div>

          <div
            data-testid="midi-activity-monitor"
            className="inline-flex min-h-9 items-center gap-2 rounded-full border border-sky-300/15 bg-[#040d21]/70 px-3 py-1 font-mono text-[11px] text-slate-200"
          >
            <Activity size={13} className={lastActivity?.type === 'noteon' ? 'text-emerald-400' : 'text-cyan-300/70'} />
            {lastActivity?.type === 'noteon' || lastActivity?.type === 'noteoff' ? (
              <span>
                <strong className="text-emerald-300">{lastActivity.noteName}</strong>
                {' '}
                (MIDI {lastActivity.note}) → 鍵 [{String(lastActivity.key || '').toUpperCase()}]
                {' · '}
                VEL {Math.round((Number(lastActivity.velocity) || 0) * 100)}%
                {' · '}
                CH{lastActivity.channel || 1}
              </span>
            ) : lastActivity?.type === 'sustain' ? (
              <span>
                延音踏板 (CC64): <strong className="text-amber-300">{lastActivity.sustained ? 'ON' : 'OFF'}</strong>
              </span>
            ) : (
              <span className="text-slate-400">尚未收到 MIDI 訊號</span>
            )}
          </div>

          {sustainActive && (
            <span className="rounded-full border border-amber-300/40 bg-amber-400/15 px-2.5 py-1 text-[10px] font-black tracking-wider text-amber-200">
              SUSTAIN HOLD
            </span>
          )}

          {activeNoteCount > 0 && (
            <span className="rounded-full border border-emerald-300/40 bg-emerald-400/15 px-2.5 py-1 font-mono text-[10px] font-black text-emerald-200">
              發聲中: {activeNoteCount}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={reconnect}
            title="重新掃描並請求 Web MIDI 裝置連線"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-cyan-300/30 bg-cyan-400/12 px-3.5 text-xs font-bold text-cyan-100 transition hover:bg-cyan-400/22 active:scale-[0.98]"
          >
            <RefreshCw size={14} />
            <span>重新掃描 MIDI</span>
          </button>

          <button
            type="button"
            onClick={releaseAllNotes}
            title="立即釋放所有外接 MIDI 發聲中的音符 (All Notes Off / Panic)"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-300/30 bg-rose-400/12 px-3.5 text-xs font-bold text-rose-100 transition hover:bg-rose-400/22 active:scale-[0.98]"
          >
            <VolumeX size={14} />
            <span>釋放全鍵</span>
          </button>

          <button
            type="button"
            aria-expanded={isExpanded}
            onClick={() => setIsExpanded((prev) => !prev)}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-sky-300/20 bg-white/[0.06] px-3.5 text-xs font-bold text-slate-100 transition hover:bg-white/[0.12] active:scale-[0.98]"
          >
            <Sliders size={14} />
            <span>{isExpanded ? '收合 MIDI 設定' : 'MIDI 設定與測試'}</span>
            {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
        </div>
      </div>

      {isExpanded && (
        <div className="mt-3.5 border-t border-sky-300/15 pt-3.5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-sky-300/15 bg-[#040d21]/60 p-3">
              <div className="mb-2 flex items-center justify-between gap-2 text-[11px] font-bold tracking-wide text-cyan-200/85">
                <span>MIDI 裝置來源</span>
                <button
                  type="button"
                  aria-pressed={settings.enabled !== false}
                  onClick={() => updateSettings?.({ enabled: settings.enabled === false })}
                  className={`inline-flex min-h-9 items-center gap-1 rounded-lg px-2.5 text-[11px] font-bold transition ${
                    settings.enabled !== false
                      ? 'border border-emerald-400/35 bg-emerald-400/15 text-emerald-100'
                      : 'border border-white/10 bg-slate-800/70 text-slate-300'
                  }`}
                >
                  <Power size={12} />
                  {settings.enabled !== false ? '已啟用' : '已停用'}
                </button>
              </div>
              <select
                aria-label="MIDI 輸入裝置"
                value={settings.deviceId || 'all'}
                onChange={(event) => updateSettings?.({ deviceId: event.target.value })}
                className="h-10 w-full rounded-xl border border-sky-300/20 bg-slate-950/85 px-2.5 text-xs font-bold text-slate-100 outline-none focus:border-cyan-300"
              >
                <option value="all" className="bg-slate-950 text-slate-100">
                  全部已連線裝置 ({connectedCount})
                </option>
                {devices.map((device) => (
                  <option key={device.id} value={device.id} className="bg-slate-950 text-slate-100">
                    {device.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="rounded-xl border border-sky-300/15 bg-[#040d21]/60 p-3">
              <label className="mb-2 block text-[11px] font-bold tracking-wide text-cyan-200/85">
                接收通道與延音踏板
              </label>
              <div className="flex items-center gap-2">
                <select
                  aria-label="MIDI 接收通道"
                  value={String(settings.channel || 'all')}
                  onChange={(event) => {
                    const val = event.target.value;
                    updateSettings?.({ channel: val === 'all' ? 'all' : Number(val) });
                  }}
                  className="h-10 min-w-0 flex-1 rounded-xl border border-sky-300/20 bg-slate-950/85 px-2.5 text-xs font-bold text-slate-100 outline-none focus:border-cyan-300"
                >
                  <option value="all" className="bg-slate-950 text-slate-100">全通道 (Omni 1–16)</option>
                  {Array.from({ length: 16 }, (_, idx) => idx + 1).map((ch) => (
                    <option key={ch} value={String(ch)} className="bg-slate-950 text-slate-100">
                      Channel {ch}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  aria-pressed={settings.sustainEnabled !== false}
                  onClick={() => updateSettings?.({ sustainEnabled: settings.sustainEnabled === false })}
                  title="啟用或停用 MIDI CC 64 延音踏板"
                  className={`h-10 min-w-[74px] shrink-0 rounded-xl border px-3 text-xs font-bold transition ${
                    settings.sustainEnabled !== false
                      ? 'border-cyan-300/45 bg-cyan-400/15 text-cyan-100'
                      : 'border-white/10 bg-slate-950 text-slate-400'
                  }`}
                >
                  踏板 {settings.sustainEnabled !== false ? 'ON' : 'OFF'}
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-sky-300/15 bg-[#040d21]/60 p-3">
              <label className="mb-2 block text-[11px] font-bold tracking-wide text-cyan-200/85">
                鍵位與音域映射模式
              </label>
              <select
                aria-label="MIDI 鍵位映射模式"
                value={settings.mappingMode || 'chromatic'}
                onChange={(event) => updateSettings?.({ mappingMode: event.target.value })}
                className="h-10 w-full rounded-xl border border-sky-300/20 bg-slate-950/85 px-2.5 text-xs font-bold text-slate-100 outline-none focus:border-cyan-300"
              >
                {MIDI_MAPPING_MODES.map((mode) => (
                  <option key={mode.id} value={mode.id} className="bg-slate-950 text-slate-100">
                    {mode.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="rounded-xl border border-sky-300/15 bg-[#040d21]/60 p-3">
              <div className="mb-2 flex items-center justify-between text-[11px] font-bold tracking-wide text-cyan-200/85">
                <span>力度曲線 &amp; 八度移位</span>
                <span className="font-mono text-cyan-300 tabular-nums">
                  {currentOctaveShift > 0 ? `+${currentOctaveShift}` : currentOctaveShift} Oct
                </span>
              </div>
              <div className="flex flex-col gap-2">
                <select
                  aria-label="MIDI 力度曲線"
                  value={settings.velocityCurve || 'linear'}
                  onChange={(event) => updateSettings?.({ velocityCurve: event.target.value })}
                  className="h-10 w-full rounded-xl border border-sky-300/20 bg-slate-950/85 px-2.5 text-xs font-bold text-slate-100 outline-none focus:border-cyan-300"
                >
                  {MIDI_VELOCITY_CURVES.map((curve) => (
                    <option key={curve.id} value={curve.id} className="bg-slate-950 text-slate-100">
                      {curve.label}
                    </option>
                  ))}
                </select>
                <div className="grid grid-cols-5 gap-1 rounded-xl border border-sky-300/15 bg-slate-950/80 p-1" role="group" aria-label="MIDI 八度移位">
                  {OCTAVE_OPTIONS.map((oct) => {
                    const active = currentOctaveShift === oct;
                    return (
                      <button
                        key={oct}
                        type="button"
                        aria-pressed={active}
                        onClick={() => updateSettings?.({ octaveShift: oct })}
                        className={`min-h-9 rounded-lg font-mono text-xs font-bold transition ${
                          active
                            ? 'bg-cyan-400/25 text-cyan-100 ring-1 ring-inset ring-cyan-300/40'
                            : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
                        }`}
                      >
                        {oct > 0 ? `+${oct}` : oct}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-sky-300/15 bg-[#040d21]/55 px-3.5 py-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-300">
              <ShieldAlert size={14} className="shrink-0 text-cyan-300" />
              <span>MIDI 訊號測試鍵（直接觸發目前音源模組）：</span>
            </div>
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="MIDI 訊號模擬測試鍵">
              {TEST_MIDI_NOTES.map((item) => (
                <button
                  key={item.midi}
                  type="button"
                  onClick={() => triggerSimulatedMidiNote?.(item.midi, item.velocity, 340)}
                  className="min-h-10 rounded-xl border border-cyan-300/30 bg-cyan-400/12 px-3 font-mono text-xs font-bold text-cyan-100 transition hover:bg-cyan-400/25 active:scale-95"
                >
                  {item.label}
                </button>
              ))}
              <button
                type="button"
                onClick={handleChordTest}
                className="min-h-10 rounded-xl border border-indigo-300/40 bg-indigo-400/18 px-3.5 text-xs font-bold text-indigo-100 transition hover:bg-indigo-400/30 active:scale-95"
              >
                C大調和弦測試
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
});

export default MidiInputPanel;
