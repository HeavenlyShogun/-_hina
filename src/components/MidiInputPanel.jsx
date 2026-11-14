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
    badgeClass: 'border-sky-300/40 bg-sky-400/15 text-sky-100',
    dotClass: 'bg-sky-300 animate-pulse',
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
      data-ui-panel="true"
      data-panel-mode={uiMode}
      onPointerDown={onPanelPointerDown}
      className="ui-panel relative z-20 w-full rounded-[26px] border border-cyan-200/25 bg-slate-950/75 px-4 py-3 text-slate-100 shadow-[0_20px_60px_rgba(2,6,23,0.45)] backdrop-blur-xl sm:px-5 sm:py-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-2 rounded-full border border-cyan-300/30 bg-cyan-400/10 px-3 py-1.5 text-[11px] font-black tracking-[0.14em] text-cyan-100">
            <Cable size={14} className="text-cyan-300" />
            <span>外接 MIDI 鍵盤</span>
          </div>

          <div
            role="status"
            aria-label="MIDI 連線狀態"
            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[11px] font-bold ${statusInfo.badgeClass}`}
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
            className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-slate-900/80 px-3 py-1 font-mono text-[11px] text-slate-200"
          >
            <Activity size={13} className={lastActivity?.type === 'noteon' ? 'text-emerald-400' : 'text-sky-300/70'} />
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
            <span className="rounded-full border border-amber-300/40 bg-amber-400/15 px-2.5 py-0.5 text-[10px] font-black tracking-wider text-amber-200">
              SUSTAIN HOLD
            </span>
          )}

          {activeNoteCount > 0 && (
            <span className="rounded-full border border-emerald-300/40 bg-emerald-400/15 px-2.5 py-0.5 font-mono text-[10px] font-black text-emerald-200">
              發聲中: {activeNoteCount}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={reconnect}
            title="重新掃描並請求 Web MIDI 裝置連線"
            className="inline-flex items-center gap-1.5 rounded-full border border-sky-300/30 bg-sky-400/12 px-3 py-1.5 text-[10px] font-black tracking-[0.12em] text-sky-100 transition hover:bg-sky-400/22"
          >
            <RefreshCw size={12} />
            <span>重新掃描 MIDI</span>
          </button>

          <button
            type="button"
            onClick={releaseAllNotes}
            title="立即釋放所有外接 MIDI 發聲中的音符 (All Notes Off / Panic)"
            className="inline-flex items-center gap-1.5 rounded-full border border-rose-300/30 bg-rose-400/12 px-3 py-1.5 text-[10px] font-black tracking-[0.12em] text-rose-100 transition hover:bg-rose-400/22"
          >
            <VolumeX size={12} />
            <span>釋放全鍵</span>
          </button>

          <button
            type="button"
            aria-expanded={isExpanded}
            onClick={() => setIsExpanded((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-[10px] font-black tracking-[0.12em] text-slate-100 transition hover:bg-white/20"
          >
            <Sliders size={12} />
            <span>{isExpanded ? '收合 MIDI 設定' : 'MIDI 設定與測試'}</span>
            {isExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          </button>
        </div>
      </div>

      {isExpanded && (
        <div className="mt-3.5 border-t border-white/10 pt-3.5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-white/10 bg-slate-900/65 p-3">
              <div className="mb-1.5 flex items-center justify-between text-[10px] font-black uppercase tracking-[0.16em] text-cyan-200/80">
                <span>MIDI 裝置來源</span>
                <button
                  type="button"
                  aria-pressed={settings.enabled !== false}
                  onClick={() => updateSettings?.({ enabled: settings.enabled === false })}
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[9px] font-black ${
                    settings.enabled !== false
                      ? 'bg-emerald-400/20 text-emerald-200'
                      : 'bg-slate-700/70 text-slate-300'
                  }`}
                >
                  <Power size={10} />
                  {settings.enabled !== false ? '已啟用' : '已停用'}
                </button>
              </div>
              <select
                aria-label="MIDI 輸入裝置"
                value={settings.deviceId || 'all'}
                onChange={(event) => updateSettings?.({ deviceId: event.target.value })}
                className="h-9 w-full rounded-xl border border-white/10 bg-slate-950 px-2.5 text-xs font-bold text-slate-100 outline-none focus:border-cyan-300/60"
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

            <div className="rounded-2xl border border-white/10 bg-slate-900/65 p-3">
              <label className="mb-1.5 block text-[10px] font-black uppercase tracking-[0.16em] text-cyan-200/80">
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
                  className="h-9 min-w-0 flex-1 rounded-xl border border-white/10 bg-slate-950 px-2.5 text-xs font-bold text-slate-100 outline-none focus:border-cyan-300/60"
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
                  className={`h-9 shrink-0 rounded-xl border px-2.5 text-[10px] font-black transition ${
                    settings.sustainEnabled !== false
                      ? 'border-amber-300/45 bg-amber-400/15 text-amber-100'
                      : 'border-white/10 bg-slate-950 text-slate-400'
                  }`}
                >
                  踏板 {settings.sustainEnabled !== false ? 'ON' : 'OFF'}
                </button>
              </div>
            </div>

            <div className="rounded-2xl border border-white/10 bg-slate-900/65 p-3">
              <label className="mb-1.5 block text-[10px] font-black uppercase tracking-[0.16em] text-cyan-200/80">
                鍵位與音域映射模式
              </label>
              <select
                aria-label="MIDI 鍵位映射模式"
                value={settings.mappingMode || 'chromatic'}
                onChange={(event) => updateSettings?.({ mappingMode: event.target.value })}
                className="h-9 w-full rounded-xl border border-white/10 bg-slate-950 px-2.5 text-xs font-bold text-slate-100 outline-none focus:border-cyan-300/60"
              >
                {MIDI_MAPPING_MODES.map((mode) => (
                  <option key={mode.id} value={mode.id} className="bg-slate-950 text-slate-100">
                    {mode.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="rounded-2xl border border-white/10 bg-slate-900/65 p-3">
              <div className="mb-1.5 flex items-center justify-between text-[10px] font-black uppercase tracking-[0.16em] text-cyan-200/80">
                <span>力度曲線 & 八度移位</span>
                <span className="font-mono text-cyan-300">
                  {currentOctaveShift > 0 ? `+${currentOctaveShift}` : currentOctaveShift} Oct
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <select
                  aria-label="MIDI 力度曲線"
                  value={settings.velocityCurve || 'linear'}
                  onChange={(event) => updateSettings?.({ velocityCurve: event.target.value })}
                  className="h-9 min-w-0 flex-1 rounded-xl border border-white/10 bg-slate-950 px-2 text-[11px] font-bold text-slate-100 outline-none focus:border-cyan-300/60"
                >
                  {MIDI_VELOCITY_CURVES.map((curve) => (
                    <option key={curve.id} value={curve.id} className="bg-slate-950 text-slate-100">
                      {curve.label}
                    </option>
                  ))}
                </select>
                <div className="inline-flex rounded-xl border border-white/10 bg-slate-950 p-0.5" role="group" aria-label="MIDI 八度移位">
                  {OCTAVE_OPTIONS.map((oct) => {
                    const active = currentOctaveShift === oct;
                    return (
                      <button
                        key={oct}
                        type="button"
                        aria-pressed={active}
                        onClick={() => updateSettings?.({ octaveShift: oct })}
                        className={`rounded-lg px-1.5 py-1 font-mono text-[10px] font-black transition ${
                          active
                            ? 'bg-cyan-400/25 text-cyan-100'
                            : 'text-slate-400 hover:text-slate-200'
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

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-slate-900/50 px-3.5 py-2.5">
            <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-300">
              <ShieldAlert size={13} className="text-amber-300" />
              <span>MIDI 訊號測試鍵（直接發送 Note On/Off 觸發目前音源模組）：</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="MIDI 訊號模擬測試鍵">
              {TEST_MIDI_NOTES.map((item) => (
                <button
                  key={item.midi}
                  type="button"
                  onClick={() => triggerSimulatedMidiNote?.(item.midi, item.velocity, 340)}
                  className="rounded-xl border border-cyan-300/30 bg-cyan-400/12 px-2.5 py-1 font-mono text-[11px] font-bold text-cyan-100 transition hover:bg-cyan-400/25 active:scale-95"
                >
                  {item.label}
                </button>
              ))}
              <button
                type="button"
                onClick={handleChordTest}
                className="rounded-xl border border-amber-300/40 bg-amber-400/15 px-3 py-1 text-[11px] font-black text-amber-100 transition hover:bg-amber-400/28 active:scale-95"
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
