import React, { memo } from 'react';
import AppHeader from '../components/AppHeader';
import ControlPanel from '../components/ControlPanel';
import InstrumentSelector from '../components/InstrumentSelector';
import MidiInputPanel from '../components/MidiInputPanel';
import PianoKeys from '../components/PianoKeys';
import DynamicTransport from '../components/DynamicTransport';
import PlaylistManager from '../components/PlaylistManager';
import PracticeHud from '../components/PracticeHud';

const PianoRoom = memo(({
  playHotkey,
  setPlayHotkey,
  featuredScores,
  scoreGroups,
  isScoreLibraryLoading,
  scoreLibraryError,
  cloudStatus = 'idle',
  onPlayFeaturedScore,
  activeKeys,
  accidentals,
  onKeyActivate,
  onKeyDeactivate,
  onToggleSharp,
  progressBarRef,
  scoreKey,
  scoreTitle,
  score,
  bpm = 90,
  onJumpToSection,
  workspaceSections,
  isBusy,
  busyMessage,
  isPlaybackActive = false,
  isPlaying = false,
  performanceMode = 'solo',
  onPerformanceModeChange,
  instrumentConfig = { band: {}, orchestra: {} },
  onInstrumentConfigChange,
  onImportOrchestraScore,
  midiInput,
  practiceStats,
  lastJudgement,
  onResetPracticeStats,
  playbackState,
  onSeekToTime,
  onDownloadTrack01,
  onDownloadEsp32SongTxt,
  isRenderingTrack = false,
  uiMode = 'normal',
  onPanelPointerDown,
  onSelectQueueItem,
  queue = [],
  currentQueueIndex = -1,
  playlist = {},
  onAddDefaultsToPlaylist,
}) => (
  <div id="main-screen" className="flex w-full scroll-mt-6 flex-col items-center">
    <div data-ui-panel="true" onPointerDown={onPanelPointerDown} className="flex w-full justify-center">
      <AppHeader
        playHotkey={playHotkey}
        setPlayHotkey={setPlayHotkey}
        featuredScores={featuredScores}
        scoreGroups={scoreGroups}
        isScoreLibraryLoading={isScoreLibraryLoading}
        scoreLibraryError={scoreLibraryError}
        onPlayFeaturedScore={onPlayFeaturedScore}
        scoreTitle={scoreTitle}
        onJumpToSection={onJumpToSection}
        workspaceSections={workspaceSections}
        cloudStatus={cloudStatus}
        isBusy={isBusy}
        busyMessage={busyMessage}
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
    <div id="rhythm-controls" className="relative z-20 mt-4 flex w-full max-w-6xl scroll-mt-6 flex-col gap-4 px-3 sm:mt-5 sm:px-4">
      <PracticeHud
        scoreKey={scoreKey}
        scoreTitle={scoreTitle}
        practiceStats={practiceStats}
        lastJudgement={lastJudgement}
        onResetStats={onResetPracticeStats}
        playbackState={playbackState}
        onSeekToTime={onSeekToTime}
        uiMode={uiMode}
        onPanelPointerDown={onPanelPointerDown}
      />
      <MidiInputPanel
        midiInput={midiInput}
        uiMode={uiMode}
        onPanelPointerDown={onPanelPointerDown}
      />
      <DynamicTransport title={scoreTitle} queue={queue} currentIndex={currentQueueIndex} onSelectQueueItem={onSelectQueueItem} bpm={bpm} />
      <div id="performance-setup" className="scroll-mt-6">
        <InstrumentSelector
          disabled={isBusy || isPlaying}
          performanceMode={performanceMode}
          onPerformanceModeChange={onPerformanceModeChange}
          score={score}
          instrumentConfig={instrumentConfig}
          onInstrumentConfigChange={onInstrumentConfigChange}
          onImportOrchestraScore={onImportOrchestraScore}
        />
      </div>
      <ControlPanel embedded compact uiMode={uiMode} onPanelPointerDown={onPanelPointerDown} />
      <div className="flex flex-wrap items-center justify-center gap-3 self-center">
        <button
          type="button"
          onClick={onDownloadTrack01}
          disabled={isRenderingTrack}
          className="rounded-2xl border border-cyan-200/35 bg-cyan-500/15 px-5 py-3 text-xs font-black tracking-[0.16em] text-cyan-50 transition hover:bg-cyan-400/25 disabled:cursor-wait disabled:opacity-60"
        >
          {isRenderingTrack ? 'Rendering TRACK01...' : 'Download TRACK01.WAV'}
        </button>
        <button
          type="button"
          onClick={onDownloadEsp32SongTxt}
          className="rounded-2xl border border-emerald-200/35 bg-emerald-500/15 px-5 py-3 text-xs font-black tracking-[0.16em] text-emerald-50 transition hover:bg-emerald-400/25"
        >
          Download song.txt (ESP32)
        </button>
      </div>
    </div>
    <div className="mt-4 w-full max-w-6xl px-3 sm:px-4">
      <PlaylistManager {...playlist} featuredScores={featuredScores} onAddDefaults={onAddDefaultsToPlaylist} />
    </div>
  </div>
));

export default PianoRoom;

