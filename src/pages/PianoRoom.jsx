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
  keyboardCollapsed = false,
  clearKeyboardOpen = false,
  onToggleKeyboardCollapsed,
  onRestoreFullUi,
  recorder = null,
  songCard = null,
}) => {
  const midiDeviceCount = Array.isArray(midiInput?.devices) ? midiInput.devices.length : 0;
  const playlistCount = Array.isArray(playlist?.queue) ? playlist.queue.length : 0;
  const isClearMode = uiMode === 'clear';

  if (isClearMode) {
    return (
      <section
        id="workspace-panel-stage"
        role="tabpanel"
        aria-labelledby="workspace-tab-stage"
        className="flex min-h-[calc(100vh-88px)] w-full flex-col items-center justify-end pb-4"
      >
        {clearKeyboardOpen ? (
          <PianoKeys
            activeKeys={activeKeys}
            accidentals={accidentals}
            onKeyActivate={onKeyActivate}
            onKeyDeactivate={onKeyDeactivate}
            onToggleSharp={onToggleSharp}
            progressBarRef={progressBarRef}
            uiMode={uiMode}
            onPanelPointerDown={onPanelPointerDown}
            isCollapsed={false}
            isTransparentOverlay
            onToggleCollapsed={onToggleKeyboardCollapsed}
            onRestoreFullUi={onRestoreFullUi}
            recorder={recorder}
            songCard={songCard}
          />
        ) : null}
      </section>
    );
  }

  return (
    <section
      id="workspace-panel-stage"
      role="tabpanel"
      aria-labelledby="workspace-tab-stage"
      className="universe-workspace universe-stage-workspace flex w-full scroll-mt-6 flex-col items-center"
    >
      <div className="universe-stage-heading" data-ui-panel="true" aria-hidden="true">
        <span className="workspace-kicker">COSMIC PERFORMANCE STAGE</span>
        <span className="stage-heading-note">FULL-RANGE HOLOGRAPHIC LYRE</span>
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
        isCollapsed={keyboardCollapsed}
        onToggleCollapsed={onToggleKeyboardCollapsed}
        recorder={recorder}
        songCard={songCard}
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
            data-drawer="midi"
            data-ui-panel="true"
            onPointerDown={onPanelPointerDown}
            className="universe-drawer group"
          >
            <summary className="universe-drawer-summary">
              <span className="inline-flex items-center gap-2.5">
                <PlugZap size={15} className="text-cyan-300" />
                <span>外接 MIDI 鍵盤</span>
                <span className="text-slate-400 tabular-nums">
                  · {midiDeviceCount > 0 ? `已偵測 ${midiDeviceCount} 台裝置` : '未連線'}
                </span>
              </span>
              <ChevronDown size={16} className="universe-drawer-chevron" />
            </summary>
            <div className="universe-drawer-body">
              <MidiInputPanel
                embedded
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
            className="universe-drawer group"
          >
            <summary className="universe-drawer-summary">
              <span className="inline-flex items-center gap-2.5">
                <ListMusic size={15} className="text-cyan-300" />
                <span>我的歌單與排程</span>
                <span className="text-slate-400 tabular-nums">· {playlistCount} 首排程</span>
              </span>
              <ChevronDown size={16} className="universe-drawer-chevron" />
            </summary>
            <div className="universe-drawer-body">
              <PlaylistManager
                embedded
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
