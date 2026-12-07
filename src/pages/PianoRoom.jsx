import React, { memo } from 'react';
import { ChevronDown, ListMusic, PlugZap } from 'lucide-react';
import ControlPanel from '../components/ControlPanel';
import DynamicTransport from '../components/DynamicTransport';
import InstrumentSelector from '../components/InstrumentSelector';
import MidiInputPanel from '../components/MidiInputPanel';
import PianoKeys from '../components/PianoKeys';
import PlaylistManager from '../components/PlaylistManager';

const PianoRoom = memo(({
  featuredScores,
  activeKeys,
  accidentals,
  onKeyActivate,
  onKeyDeactivate,
  onToggleSharp,
  progressBarRef,
  scoreTitle,
  bpm = 90,
  isBusy,
  isPlaying = false,
  performanceMode = 'solo',
  onPerformanceModeChange,
  instrumentConfig = { band: {}, bandSlots: {} },
  onInstrumentConfigChange,
  midiInput,
  uiMode = 'normal',
  onPanelPointerDown,
  onSelectQueueItem,
  queue = [],
  currentQueueIndex = -1,
  playlist = {},
  onAddDefaultsToPlaylist,
}) => {
  const midiDeviceCount = Array.isArray(midiInput?.devices) ? midiInput.devices.length : 0;
  const playlistCount = Array.isArray(playlist?.queue) ? playlist.queue.length : 0;

  return (
    <section
      id="workspace-panel-stage"
      role="tabpanel"
      aria-labelledby="workspace-tab-stage"
      className="universe-workspace universe-stage-workspace flex w-full scroll-mt-6 flex-col items-center"
    >
      <div className="universe-stage-heading" data-ui-panel="true" aria-hidden="true">
        <span className="workspace-kicker">COSMIC PERFORMANCE STAGE</span>
        <span className="stage-heading-note">21-KEY HOLOGRAPHIC LYRE</span>
      </div>

      <div className="universe-transport-wrap">
        <DynamicTransport
          title={scoreTitle}
          queue={queue}
          currentIndex={currentQueueIndex}
          onSelectQueueItem={onSelectQueueItem}
          bpm={bpm}
          onPanelPointerDown={onPanelPointerDown}
        />
      </div>

      <PianoKeys
        activeKeys={activeKeys}
        accidentals={accidentals}
        onKeyActivate={onKeyActivate}
        onKeyDeactivate={onKeyDeactivate}
        onToggleSharp={onToggleSharp}
        progressBarRef={progressBarRef}
        uiMode={uiMode}
        onPanelPointerDown={onPanelPointerDown}
      />

      <div
        id="rhythm-controls"
        className="universe-support-controls relative z-20 mt-5 flex w-full max-w-[96rem] scroll-mt-6 flex-col gap-4 px-3 sm:mt-6 sm:px-4"
      >
        <div id="performance-setup" className="scroll-mt-6" data-ui-panel="true" onPointerDown={onPanelPointerDown}>
          <InstrumentSelector
            disabled={isBusy || isPlaying}
            performanceMode={performanceMode}
            onPerformanceModeChange={onPerformanceModeChange}
            instrumentConfig={instrumentConfig}
            onInstrumentConfigChange={onInstrumentConfigChange}
          />
        </div>

        <details className="universe-advanced-panel group" data-ui-panel="true" onPointerDown={onPanelPointerDown}>
          <summary className="universe-advanced-summary">
            <span>進階演奏設定</span>
            <span className="advanced-summary-meta tabular-nums">{bpm} BPM · 拍號 · 移調 · 主音量</span>
            <ChevronDown size={16} className="advanced-summary-chevron" />
          </summary>
          <div className="universe-advanced-content">
            <ControlPanel embedded uiMode={uiMode} onPanelPointerDown={onPanelPointerDown} />
          </div>
        </details>

        <div className="universe-optional-tools grid gap-3 font-sans">
          <details
            data-ui-panel="true"
            onPointerDown={onPanelPointerDown}
            className="group rounded-2xl border border-slate-700/60 bg-[#0F172A]/68 backdrop-blur-md"
          >
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-xs font-semibold text-slate-200 transition-colors hover:text-white">
              <span className="inline-flex items-center gap-2">
                <PlugZap size={15} className="text-emerald-300" />
                <span>外接 MIDI 鍵盤</span>
                <span className="text-slate-400 tabular-nums">
                  · {midiDeviceCount > 0 ? `已偵測 ${midiDeviceCount} 台裝置` : '未連線'}
                </span>
              </span>
              <ChevronDown size={15} className="text-slate-400 transition-transform group-open:rotate-180" />
            </summary>
            <div className="border-t border-slate-800/80 p-3 sm:p-4">
              <MidiInputPanel
                midiInput={midiInput}
                uiMode={uiMode}
                onPanelPointerDown={onPanelPointerDown}
              />
            </div>
          </details>

          <details
            data-drawer="playlist"
            data-ui-panel="true"
            onPointerDown={onPanelPointerDown}
            className="group rounded-2xl border border-slate-700/60 bg-[#0F172A]/68 backdrop-blur-md"
          >
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-xs font-semibold text-slate-200 transition-colors hover:text-white">
              <span className="inline-flex items-center gap-2">
                <ListMusic size={15} className="text-amber-300" />
                <span>我的歌單與排程</span>
                <span className="text-slate-400 tabular-nums">· {playlistCount} 首排程</span>
              </span>
              <ChevronDown size={15} className="text-slate-400 transition-transform group-open:rotate-180" />
            </summary>
            <div className="border-t border-slate-800/80 p-3 sm:p-4">
              <PlaylistManager
                {...playlist}
                featuredScores={featuredScores}
                onAddDefaults={onAddDefaultsToPlaylist}
              />
            </div>
          </details>
        </div>
      </div>
    </section>
  );
});

export default PianoRoom;
