import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle } from 'lucide-react';
import ActiveScoreBar from './components/ActiveScoreBar';
import AppHeader from './components/AppHeader';
import CosmicDiscCard from './components/CosmicDiscCard';
import GalaxyBackground from './components/GalaxyBackground';
import ImportExportHub from './components/ImportExportHub';
import ScoreLibrary from './components/ScoreLibrary';
import UserManualDrawer from './components/UserManualDrawer';
import PianoRoom from './pages/PianoRoom';
import galaxyBackgroundUrl from './assets/galaxy-background.jpg';
import { AudioConfigProvider, useAudioConfig } from './contexts/AudioConfigContext';
import { PlaybackProvider } from './contexts/PlaybackContext';
import { getInstrumentDefinition } from './constants/instruments';
import { useCloudScores } from './hooks/useCloudScores';
import useKeyboardMatcher from './hooks/useKeyboardMatcher';
import useMidiInput from './hooks/useMidiInput';
import { usePerformanceRecorder } from './hooks/usePerformanceRecorder';
import useScoreLibraryList from './hooks/useScoreLibraryList';
import { usePlaylistQueue } from './hooks/usePlaylistQueue';
import { useScorePlayback } from './hooks/useScorePlayback';
import { useScoreState } from './hooks/useScoreState';
import { APP_NAME } from './config/branding';
import {
  clearActiveKeysDOM,
  createRippleDOM,
  toggleKeyDOM,
} from './utils/domEffects';
import {
  applyScoreSettingsToJsonContent,
  createScoreDocument,
  parseScoreContent,
  SCORE_SOURCE_TYPES,
} from './utils/scoreDocument';
import { applyScoreRecommendation } from './utils/scoreRecommendations';
import { scoreJsonToMidiBytes } from './utils/scoreToMidi';
import { downloadEsp32SongTxt } from './utils/esp32SongExporter';
import { BAND_FIXED_SLOT_COUNT } from './utils/scoreModeFilter';
import playbackController from './services/playbackController';

function quantizeScorePayload(payload, gridSize) {
  const numericGrid = Number(gridSize);
  if (!payload || typeof payload !== 'object' || !Number.isFinite(numericGrid) || numericGrid <= 0) {
    return payload;
  }

  const resolution = Number(payload?.transport?.resolution ?? payload?.r ?? 480) || 480;
  const stepTicks = Math.max(1, Math.round((resolution * 4) / numericGrid));
  const snapTick = (tick) => Math.max(0, Math.round((Number(tick) || 0) / stepTicks) * stepTicks);

  // JSON v2.0 tracks[].events[]
  if (Array.isArray(payload.tracks)) {
    return {
      ...payload,
      tracks: payload.tracks.map((track) => ({
        ...track,
        events: Array.isArray(track?.events)
          ? track.events.map((event) => ({
              ...event,
              tick: snapTick(event.tick),
            }))
          : track?.events,
      })),
    };
  }

  // Ultra-slim 3.2-ultra-slim format (notes array or [tick, ...] tuples)
  if (Array.isArray(payload.notes)) {
    return {
      ...payload,
      notes: payload.notes.map((entry) => {
        if (Array.isArray(entry)) {
          return [snapTick(entry[0]), ...entry.slice(1)];
        }
        if (entry && typeof entry === 'object') {
          return { ...entry, tick: snapTick(entry.tick ?? entry.t) };
        }
        return entry;
      }),
    };
  }

  return payload;
}

function normalizePerformanceMode(mode) {
  if (mode === 'band' || mode === 'orchestra') return 'band';
  return 'solo';
}


function AppContent({
  score,
  scoreTitle,
  setScoreTitle,
  scoreDocument,
  bpm,
  setBpm,
  timeSigNum,
  setTimeSigNum,
  timeSigDen,
  setTimeSigDen,
  charResolution,
  setCharResolution,
  accidentals,
  setAccidentals,
  user,
  savedScores,
  publicScores,
  cloudStatus,
  cloudError,
  isSaving,
  isAuthenticating,
  uploadProgress,
  signInGoogle,
  signOutCloud,
  saveCloudScore,
  deleteCloudScore,
  clearAllCloudScores,
  uploadCloudScores,
  uploadLocalScoreEntries,
  loadCloudScore,
  loadSharedScore,
  shareCloudScore,
  unpublishCloudScore,
  copyPublicScore,
  deleteCloudAccount,
  loadScoreSource,
  applySavedScore,
  updateScoreDocument,
}) {
  const [activeWorkspaceTab, setActiveWorkspaceTab] = useState('stage');
  const [uiMode, setUiMode] = useState('normal');
  const [clearKeyboardOpen, setClearKeyboardOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const audioConfig = useAudioConfig();
  const [playHotkey, setPlayHotkey] = useState('Space');
  const [toast, setToast] = useState(null);
  const [activeKeys, setActiveKeys] = useState(() => new Set());
  const [featuredLoadState, setFeaturedLoadState] = useState({ isLoading: false, message: '' });
  const [performanceMode, setPerformanceMode] = useState('solo');
  const [instrumentConfig, setInstrumentConfig] = useState({
    band: {},
    bandSlots: {},
    bandCount: BAND_FIXED_SLOT_COUNT,
  });
  const [pendingConvertedScores, setPendingConvertedScores] = useState([]);
  const [autoSyncStatus, setAutoSyncStatus] = useState('idle');
  const [shareUrl, setShareUrl] = useState('');
  const [isSharing, setIsSharing] = useState(false);
  const {
    scores: libraryScores,
    groups: libraryGroups,
    isLoading: isScoreLibraryLoading,
    error: scoreLibraryError,
  } = useScoreLibraryList();
  const toastTimerRef = useRef(null);
  const autoSaveTimerRef = useRef(null);
  const lastAutoSaveSignatureRef = useRef(null);
  const sharedScoreLoadedRef = useRef(false);
  const visualEventQueueRef = useRef([]);
  const visualFlushFrameRef = useRef(0);
  const featuredRequestIdRef = useRef(0);
  const playlistActionsRef = useRef(null);
  const mediaSessionHandlersRef = useRef({});
  const showToast = useCallback((message, type = 'info') => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }

    setToast({ message, type });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 3000);
  }, []);

  const onPlaylistPlaybackEnd = useCallback(() => {
    const actions = playlistActionsRef.current;
    if (!actions) return;
    const advance = actions.playlist.queue.length
      ? actions.playlist.playNextScore({ automatic: true })
      : actions.playLibraryNext();
    advance?.catch((error) => {
      console.error('Automatic playlist advance failed.', error);
      showToast(error?.message ?? '無法播放下一首曲目', 'error');
    });
  }, [showToast]);

  useEffect(() => () => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    if (autoSaveTimerRef.current) {
      window.clearTimeout(autoSaveTimerRef.current);
    }
    if (visualFlushFrameRef.current) {
      window.cancelAnimationFrame(visualFlushFrameRef.current);
    }
  }, []);

  useEffect(() => {
    const playback = scoreDocument?.content?.playback ?? {};
    const storedMode = scoreDocument?.playbackMode ?? playback.playbackMode ?? playback.performanceMode;
    if (['solo', 'band', 'orchestra'].includes(storedMode)) {
      setPerformanceMode(normalizePerformanceMode(storedMode));
    }
    const storedConfig = scoreDocument?.instrumentConfig ?? playback.instrumentConfig;
    if (storedConfig && typeof storedConfig === 'object' && !Array.isArray(storedConfig)) {
      setInstrumentConfig({
        ...storedConfig,
        bandCount: BAND_FIXED_SLOT_COUNT,
      });
    }
  }, [scoreDocument?.content, scoreDocument?.instrumentConfig, scoreDocument?.playbackMode]);

  const flushVisualEvents = useCallback(() => {
    visualFlushFrameRef.current = 0;
    const queuedEvents = visualEventQueueRef.current;
    visualEventQueueRef.current = [];

    if (!queuedEvents.length) {
      return;
    }

    const nextActiveKeys = new Set();
    const releasedKeys = new Set();

    queuedEvents.forEach((entry) => {
      if (entry.type === 'release') {
        releasedKeys.add(entry.key);
        nextActiveKeys.delete(entry.key);
        return;
      }

      releasedKeys.delete(entry.key);
      nextActiveKeys.add(entry.key);
    });

    if (nextActiveKeys.size || releasedKeys.size) {
      setActiveKeys((prev) => {
        const next = new Set(prev);
        releasedKeys.forEach((key) => next.delete(key));
        nextActiveKeys.forEach((key) => next.add(key));
        return next;
      });
    }

  }, []);

  const queueVisualEvent = useCallback((entry) => {
    visualEventQueueRef.current.push(entry);
    if (!visualFlushFrameRef.current) {
      visualFlushFrameRef.current = window.requestAnimationFrame(flushVisualEvents);
    }
  }, [flushVisualEvents]);

  const onKeyVisualAttack = useCallback((key, eventMeta = {}) => {
    if (key) {
      toggleKeyDOM(key, true);
      createRippleDOM(key);
    }
    queueVisualEvent({ type: 'attack', key, eventMeta });
  }, [queueVisualEvent]);

  const onKeyVisualRelease = useCallback((key) => {
    if (key) {
      toggleKeyDOM(key, false);
    }
    queueVisualEvent({ type: 'release', key });
  }, [queueVisualEvent]);

  const onVisualReset = useCallback(() => {
    clearActiveKeysDOM();
    visualEventQueueRef.current = [];
    if (visualFlushFrameRef.current) {
      window.cancelAnimationFrame(visualFlushFrameRef.current);
      visualFlushFrameRef.current = 0;
    }
    setActiveKeys(new Set());
  }, []);

  const handlePanelPointerDown = useCallback((event) => {
    event.stopPropagation();
  }, []);

  const handleToggleUiMode = useCallback(() => {
    setUiMode((prev) => {
      if (prev === 'clear') {
        setClearKeyboardOpen(false);
        return 'normal';
      }
      setClearKeyboardOpen(false);
      return 'clear';
    });
  }, []);

  const handleCollapseKeyboardToZen = useCallback(() => {
    setActiveWorkspaceTab('stage');
    setUiMode('clear');
    setClearKeyboardOpen(false);
  }, []);

  const handleToggleTransparentKeyboard = useCallback(() => {
    setActiveWorkspaceTab('stage');
    setUiMode('clear');
    setClearKeyboardOpen((prev) => !prev);
  }, []);

  const handleRestoreFullUi = useCallback(() => {
    setUiMode('normal');
    setClearKeyboardOpen(false);
  }, []);

  const handleWorkspaceTabChange = useCallback((nextTab) => {
    setActiveWorkspaceTab(nextTab);
    if (uiMode === 'clear') {
      setUiMode('normal');
      setClearKeyboardOpen(false);
    }
  }, [uiMode]);

  const handleShellPointerDown = useCallback((event) => {
    if (event.target === event.currentTarget && uiMode === 'clear' && !clearKeyboardOpen) {
      setUiMode('normal');
    }
  }, [clearKeyboardOpen, uiMode]);

  const selectableScores = libraryScores;
  const currentScoreFilename = String(scoreDocument.sourcePath ?? '').split(/[\\/]/u).pop();
  const currentQueueIndex = selectableScores.findIndex((item) => (
    item.title === scoreTitle
    || item.displayTitle === scoreTitle
    || item.filename === currentScoreFilename
  ));
  const pendingConvertedScoreOptions = useMemo(() => (
    pendingConvertedScores.map((result, index) => {
      const payload = result.payload;
      const title = payload?.meta?.displayTitle ?? payload?.meta?.title ?? result.file?.name ?? `本機暫存 ${index + 1}`;

      return {
        id: `pending-converted-${index}-${result.file?.name ?? title}`,
        filename: result.file?.name,
        title,
        displayTitle: title,
        subtitle: result.sourceType ?? 'Converted score',
        versionLabel: result.sourceType ?? 'Converted',
        groupLabel: '本機暫存轉檔',
        sourceType: SCORE_SOURCE_TYPES.JSON,
        bpm: payload?.transport?.bpm ?? payload?.playback?.bpm,
        timeSigNum: payload?.transport?.timeSigNum,
        timeSigDen: payload?.transport?.timeSigDen,
        charResolution: payload?.transport?.resolution,
        globalKeyOffset: payload?.playback?.globalKeyOffset,
        scaleMode: payload?.playback?.scaleMode,
        tone: payload?.playback?.tone,
        reverb: payload?.playback?.reverb,
        accidentals: payload?.playback?.accidentals ?? {},
        load: async () => ({
          title,
          displayTitle: title,
          content: payload,
          sourceType: SCORE_SOURCE_TYPES.JSON,
          ...payload?.transport,
          ...payload?.playback,
        }),
      };
    })
  ), [pendingConvertedScores]);
  const selectableScoreGroups = useMemo(() => (
    pendingConvertedScoreOptions.length
      ? [
        ...libraryGroups,
        {
          id: 'pending-converted',
          label: '本機暫存轉檔',
          files: pendingConvertedScoreOptions,
        },
      ]
      : libraryGroups
  ), [libraryGroups, pendingConvertedScoreOptions]);

  const allLocalScoreEntries = useMemo(
    () => [...libraryScores, ...pendingConvertedScoreOptions],
    [libraryScores, pendingConvertedScoreOptions],
  );

  const playbackScore = useMemo(() => {
    if (
      scoreDocument.sourceType === SCORE_SOURCE_TYPES.JSON
      && scoreDocument.content
      && typeof scoreDocument.content === 'object'
    ) {
      return scoreDocument.content;
    }

    try {
      return parseScoreContent(scoreDocument.rawText, scoreDocument.sourceType);
    } catch {
      return scoreDocument.rawText;
    }
  }, [scoreDocument.content, scoreDocument.rawText, scoreDocument.sourceType]);

  const {
    isPlaying,
    isPaused,
    isBusy: isPlaybackBusy,
    busyMessage: playbackBusyMessage,
    playbackState,
    progressBarRef,
    playScoreAction,
    playScoreSourceAction,
    pauseScoreAction,
    resumeScoreAction,
    restartScoreAction,
    seekToTime,
    scrubToTime,
    seekToTick,
    scrubToTick,
    setPlaybackRate,
    stopAll,
    handleKeyActivate,
    handleKeyDeactivate,
  } = useScorePlayback({
    score: playbackScore,
    bpm,
    timeSigNum,
    timeSigDen,
    charResolution,
    audioConfig,
    playbackMode: performanceMode,
    instrumentConfig,
    accidentals,
    showToast,
    onKeyVisualAttack,
    onKeyVisualRelease,
    onVisualReset,
    onPlaybackEnd: onPlaylistPlaybackEnd,
  });

  const loadScoreData = useCallback(async (loadedScore) => {
    const content = loadedScore?.content ?? loadedScore?.score ?? loadedScore;
    const source = {
      id: loadedScore?.id ?? loadedScore?.slug,
      title: loadedScore?.displayTitle ?? loadedScore?.title ?? content?.meta?.displayTitle ?? content?.meta?.title,
      sourcePath: loadedScore?.sourcePath ?? loadedScore?.localPath ?? loadedScore?.filename,
      content,
      sourceType: loadedScore?.sourceType ?? SCORE_SOURCE_TYPES.JSON,
      ...content?.transport,
      ...content?.playback,
      bpm: loadedScore?.bpm ?? content?.transport?.bpm,
      timeSigNum: loadedScore?.timeSigNum ?? content?.transport?.timeSigNum,
      timeSigDen: loadedScore?.timeSigDen ?? content?.transport?.timeSigDen,
      charResolution: loadedScore?.charResolution ?? content?.transport?.resolution,
      globalKeyOffset: loadedScore?.globalKeyOffset ?? content?.playback?.globalKeyOffset,
      scaleMode: loadedScore?.scaleMode ?? content?.playback?.scaleMode,
      playbackMode: loadedScore?.playbackMode ?? content?.playback?.playbackMode ?? content?.playback?.performanceMode,
      instrumentConfig: loadedScore?.instrumentConfig ?? content?.playback?.instrumentConfig,
      tone: audioConfig.tone,
      reverb: loadedScore?.reverb ?? content?.playback?.reverb,
    };
    loadScoreSource(applyScoreRecommendation(source, { force: true }));
    return source;
  }, [audioConfig.tone, loadScoreSource]);

  const playlist = usePlaylistQueue({
    scores: libraryScores,
    loadScoreData,
    startScore: playScoreSourceAction,
    playbackState,
    seekToTick,
    resumePlayback: resumeScoreAction,
    stopPlayback: stopAll,
  });

  const handleLoadRecordedScore = useCallback((recordedPayload) => {
    if (!recordedPayload || typeof recordedPayload !== 'object') return;
    const source = {
      id: `recording-${Date.now()}`,
      title: recordedPayload.meta?.displayTitle ?? recordedPayload.meta?.title ?? '即興錄製',
      rawText: JSON.stringify(recordedPayload, null, 2),
      content: recordedPayload,
      sourceType: SCORE_SOURCE_TYPES.JSON,
      ...recordedPayload.transport,
      ...recordedPayload.playback,
      tone: audioConfig.tone,
    };
    loadScoreSource(source);
    void playScoreSourceAction(source);
  }, [audioConfig.tone, loadScoreSource, playScoreSourceAction]);

  const recorder = usePerformanceRecorder({
    bpm,
    timeSigNum,
    timeSigDen,
    audioConfig,
    accidentals,
    onLoadRecordedScore: handleLoadRecordedScore,
    showToast,
  });

  const handleStageKeyActivate = useCallback((keyK, meta = {}) => {
    recorder.captureNoteOn(keyK, meta);
    handleKeyActivate(keyK, meta);
  }, [handleKeyActivate, recorder]);

  const handleStageKeyDeactivate = useCallback((keyK, meta = {}) => {
    recorder.captureNoteOff(keyK, meta);
    handleKeyDeactivate(keyK, meta);
  }, [handleKeyDeactivate, recorder]);

  useKeyboardMatcher({
    scoreDocument,
    playbackState,
    playHotkey,
    onTogglePlay: playScoreAction,
    onKeyActivate: handleStageKeyActivate,
    onKeyDeactivate: handleStageKeyDeactivate,
    enabled: !manualOpen,
  });

  const midiInput = useMidiInput({
    onKeyActivate: handleStageKeyActivate,
    onKeyDeactivate: handleStageKeyDeactivate,
    onTransportToggle: playScoreAction,
    onVolumeChange: audioConfig.setVol,
  });

  const handleDownloadEsp32SongTxt = useCallback((exportOptions = {}) => {
    try {
      const polyphonic = exportOptions.polyphonic !== false;
      const includePercussion = exportOptions.includePercussion === true;
      const snapToLyre21 = exportOptions.snapToLyre21 === true;
      const result = downloadEsp32SongTxt(playbackScore, {
        title: scoreTitle.trim() || scoreDocument.title,
        bpm,
        timeSigNum,
        timeSigDen,
        charResolution,
        globalKeyOffset: audioConfig.globalKeyOffset,
        accidentals,
        polyphonic,
        includePercussion,
        snapToLyre21,
        filename: exportOptions.filename,
      });
      showToast(
        `已開始下載 ${result.filename}（ESP32 完整原曲音域${polyphonic ? '和弦' : '單音'}格式）`,
        'success',
      );
    } catch (error) {
      console.error('ESP32 song.txt export failed.', error);
      showToast(error?.message || 'ESP32 譜面匯出失敗', 'error');
    }
  }, [accidentals, audioConfig.globalKeyOffset, bpm, charResolution, playbackScore, scoreDocument.title, scoreTitle, showToast, timeSigDen, timeSigNum]);

  const isUiBusy = isPlaybackBusy || featuredLoadState.isLoading;
  const uiBusyMessage = featuredLoadState.isLoading
    ? featuredLoadState.message
    : playbackBusyMessage;

  const handleToggleSharp = useCallback((key) => {
    setAccidentals((prev) => ({
      ...prev,
      [key]: prev[key] ? 0 : 1,
    }));
  }, [setAccidentals]);

  const buildCurrentScoreSnapshot = useCallback((titleOverride = scoreTitle.trim() || scoreDocument.title) => {
    const effectiveScoreDocument = {
      ...scoreDocument,
      bpm,
      timeSigNum,
      timeSigDen,
      charResolution,
      accidentals,
      tone: audioConfig.tone,
      vol: audioConfig.vol,
      reverb: audioConfig.reverb,
      globalKeyOffset: audioConfig.globalKeyOffset,
      scaleMode: audioConfig.scaleMode,
      playbackMode: performanceMode,
      instrumentConfig,
    };

    const currentContent = effectiveScoreDocument.content ?? parseScoreContent(
      effectiveScoreDocument.rawText,
      SCORE_SOURCE_TYPES.JSON,
    );
    const content = applyScoreSettingsToJsonContent(currentContent, {
      ...effectiveScoreDocument,
      title: titleOverride,
    });

    return createScoreDocument({
      ...effectiveScoreDocument,
      title: titleOverride,
      content,
      rawText: JSON.stringify(content, null, 2),
      sourceType: SCORE_SOURCE_TYPES.JSON,
    });
  }, [
    accidentals,
    audioConfig.globalKeyOffset,
    audioConfig.reverb,
    audioConfig.scaleMode,
    audioConfig.tone,
    audioConfig.vol,
    bpm,
    charResolution,
    instrumentConfig,
    performanceMode,
    scoreDocument,
    scoreTitle,
    timeSigDen,
    timeSigNum,
  ]);

  const handleApplyCurrentSettingsToScore = useCallback(() => {
    const title = scoreTitle.trim() || scoreDocument.title;
    const snapshot = buildCurrentScoreSnapshot(title);

    updateScoreDocument(snapshot);
    showToast('已將目前節奏與調性寫入譜面', 'success');
  }, [buildCurrentScoreSnapshot, scoreDocument.title, scoreTitle, showToast, updateScoreDocument]);

  const handleSignInGoogle = useCallback(async () => {
    const signedInUser = await signInGoogle?.();
    if (!signedInUser) {
      if (cloudError) {
        showToast(cloudError, 'error');
      }
      return;
    }
    showToast(`已登入 Google 帳號：${signedInUser.displayName || signedInUser.email || '雲端同步已啟用'}`, 'success');
  }, [cloudError, showToast, signInGoogle]);

  const handleSignOutCloud = useCallback(async () => {
    const ok = await signOutCloud?.();
    if (ok) {
      showToast('已登出 Google 帳號，仍可繼續離線演奏與匯入匯出', 'success');
    }
  }, [showToast, signOutCloud]);

  const createShareUrl = useCallback((publicId) => {
    const url = new URL(window.location.href);
    url.search = '';
    url.hash = '';
    url.searchParams.set('scoreId', publicId);
    return url.toString();
  }, []);

  const copyShareUrl = useCallback(async (url) => {
    try {
      await navigator.clipboard?.writeText(url);
    } catch {
      // Clipboard can be unavailable on non-secure previews; the URL remains visible in the UI.
    }
  }, []);

  const handleLoadScore = useCallback(async (savedScore) => {
    const fullScore = savedScore?.rawText ? savedScore : await loadCloudScore(savedScore.id);

    if (!fullScore) {
      showToast('雲端譜面載入失敗', 'error');
      return;
    }

    applySavedScore(fullScore);
    lastAutoSaveSignatureRef.current = null;
    setShareUrl(fullScore.publicId ? createShareUrl(fullScore.publicId) : '');
    stopAll();
    showToast(`已載入 ${fullScore.title}`, 'success');
  }, [applySavedScore, createShareUrl, loadCloudScore, showToast, stopAll]);

  const handleLoadPublicScore = useCallback(async (savedScore) => {
    const fullScore = await loadSharedScore(savedScore.id);

    if (!fullScore) {
      showToast('共享譜面載入失敗', 'error');
      return;
    }

    applySavedScore(fullScore);
    lastAutoSaveSignatureRef.current = null;
    setShareUrl(createShareUrl(savedScore.id));
    stopAll();
    showToast(`已載入共享譜面 ${fullScore.title}`, 'success');
  }, [applySavedScore, createShareUrl, loadSharedScore, showToast, stopAll]);

  const handleSaveScore = useCallback(async () => {
    const title = scoreTitle.trim();

    if (!title) {
      showToast('請先輸入譜面名稱', 'error');
      return;
    }

    const saved = await saveCloudScore(title, buildCurrentScoreSnapshot(title));
    if (!saved) {
      showToast(cloudError || 'Firebase 存檔失敗', 'error');
      return;
    }

    showToast('已存入雲端曲庫，節奏與調性也已寫入譜面', 'success');
  }, [buildCurrentScoreSnapshot, cloudError, saveCloudScore, scoreTitle, showToast]);

  const handleShareSnapshot = useCallback(async (title, snapshot) => {
    if (!title.trim()) {
      showToast('請先輸入譜面名稱', 'error');
      return null;
    }

    setIsSharing(true);
    try {
      const result = await shareCloudScore(title, snapshot);
      if (!result?.publicId) {
        showToast(cloudError || '分享連結生成失敗', 'error');
        return null;
      }

      const url = createShareUrl(result.publicId);
      setShareUrl(url);
      await copyShareUrl(url);
      showToast('分享連結已生成並複製', 'success');
      return url;
    } finally {
      setIsSharing(false);
    }
  }, [cloudError, copyShareUrl, createShareUrl, shareCloudScore, showToast]);

  const handleShareCurrentScore = useCallback(async () => {
    const title = scoreTitle.trim() || scoreDocument.title;
    await handleShareSnapshot(title, buildCurrentScoreSnapshot(title));
  }, [buildCurrentScoreSnapshot, handleShareSnapshot, scoreDocument.title, scoreTitle]);

  const handleShareSavedScore = useCallback(async (savedScore) => {
    const fullScore = savedScore?.rawText ? savedScore : await loadCloudScore(savedScore.id);

    if (!fullScore) {
      showToast('雲端譜面載入失敗，無法分享', 'error');
      return;
    }

    await handleShareSnapshot(fullScore.title, fullScore);
  }, [handleShareSnapshot, loadCloudScore, showToast]);

  const handleCopyPublicScore = useCallback(async (publicId) => {
    const copied = await copyPublicScore(publicId);
    showToast(copied ? '已複製到我的雲端曲庫' : '複製共享譜面失敗', copied ? 'success' : 'error');
  }, [copyPublicScore, showToast]);

  useEffect(() => {
    if (sharedScoreLoadedRef.current) {
      return;
    }

    const params = new URLSearchParams(window.location.search);
    const scoreId = params.get('scoreId');
    if (!scoreId) {
      return;
    }

    sharedScoreLoadedRef.current = true;
    let isCancelled = false;

    const loadSharedScoreFromUrl = async () => {
      const fullScore = await loadSharedScore(scoreId);
      if (isCancelled) {
        return;
      }

      if (!fullScore) {
        showToast('分享譜面不存在或尚未公開', 'error');
        return;
      }

      applySavedScore(fullScore);
      lastAutoSaveSignatureRef.current = null;
      setShareUrl(createShareUrl(scoreId));
      stopAll();
      showToast(`已載入分享譜面 ${fullScore.title}`, 'success');
    };

    void loadSharedScoreFromUrl();

    return () => {
      isCancelled = true;
    };
  }, [applySavedScore, createShareUrl, loadSharedScore, showToast, stopAll]);

  useEffect(() => {
    if (autoSaveTimerRef.current) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }

    if (cloudStatus !== 'ready' || !user || !scoreTitle.trim()) {
      setAutoSyncStatus('idle');
      return undefined;
    }

    let snapshot;
    let signature;
    try {
      snapshot = buildCurrentScoreSnapshot(scoreTitle.trim() || scoreDocument.title);
      signature = JSON.stringify({
        title: snapshot.title,
        rawText: snapshot.rawText,
        bpm: snapshot.bpm,
        timeSigNum: snapshot.timeSigNum,
        timeSigDen: snapshot.timeSigDen,
        charResolution: snapshot.charResolution,
        tone: snapshot.tone,
        reverb: snapshot.reverb,
        globalKeyOffset: snapshot.globalKeyOffset,
        scaleMode: snapshot.scaleMode,
        accidentals: snapshot.accidentals,
        references: snapshot.references,
        referenceNotes: snapshot.referenceNotes,
      });
    } catch (error) {
      console.error(error);
      setAutoSyncStatus('error');
      return undefined;
    }

    if (lastAutoSaveSignatureRef.current === null) {
      lastAutoSaveSignatureRef.current = signature;
      setAutoSyncStatus('synced');
      return undefined;
    }

    if (lastAutoSaveSignatureRef.current === signature) {
      return undefined;
    }

    setAutoSyncStatus('pending');
    autoSaveTimerRef.current = window.setTimeout(async () => {
      setAutoSyncStatus('syncing');
      const saved = await saveCloudScore(snapshot.title, snapshot);
      if (saved) {
        lastAutoSaveSignatureRef.current = signature;
        setAutoSyncStatus('synced');
      } else {
        setAutoSyncStatus('error');
      }
    }, 3000);

    return () => {
      if (autoSaveTimerRef.current) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, [
    buildCurrentScoreSnapshot,
    cloudStatus,
    saveCloudScore,
    scoreDocument.title,
    scoreTitle,
    user,
  ]);

  const handleUnpublishScore = useCallback(async (saved) => {
    const targetId = typeof saved === 'string' ? saved : saved?.id;
    if (!targetId) return;
    const removed = await unpublishCloudScore?.(targetId);
    showToast(
      removed ? '已取消公開並移除共享譜面與公開檔' : '取消公開失敗',
      removed ? 'success' : 'error',
    );
  }, [showToast, unpublishCloudScore]);

  const handleDeleteScore = useCallback(async (id) => {
    const deleted = await deleteCloudScore(id);
    showToast(deleted ? '已刪除雲端譜面' : '刪除失敗', deleted ? 'success' : 'error');
  }, [deleteCloudScore, showToast]);

  const handleClearAllScores = useCallback(async () => {
    const cleared = await clearAllCloudScores();
    showToast(cleared ? '雲端曲庫已清空' : '清空失敗', cleared ? 'success' : 'error');
  }, [clearAllCloudScores, showToast]);

  const handleUploadAllLocalScores = useCallback(async () => {
    if (uploadProgress) return;
    if (!allLocalScoreEntries.length) {
      showToast('目前沒有可上傳的本機譜面', 'error');
      return;
    }

    const result = await uploadLocalScoreEntries?.(allLocalScoreEntries, { skipExisting: true });
    if (!result) return;

    if (result.canceled) {
      showToast('請先完成 Google 登入以同步本機譜面至雲端', 'info');
      return;
    }

    if (result.failed === 0 && result.uploaded > 0) {
      const skippedText = result.skipped > 0 ? `（略過 ${result.skipped} 首已存在）` : '';
      showToast(`已上傳 ${result.uploaded} 首本機譜面至雲端${skippedText}`, 'success');
      return;
    }

    if (result.failed === 0 && result.uploaded === 0 && result.skipped > 0) {
      showToast(`全部 ${result.skipped} 首本機譜面皆已在雲端曲庫中`, 'success');
      return;
    }

    showToast(
      `本機譜面上傳完成：成功 ${result.uploaded} 首、略過 ${result.skipped} 首、失敗 ${result.failed} 首`,
      result.uploaded > 0 ? 'info' : 'error',
    );
  }, [allLocalScoreEntries, showToast, uploadLocalScoreEntries, uploadProgress]);



  const handleDeleteCloudAccount = useCallback(async () => {
    const deleted = await deleteCloudAccount?.();
    if (deleted) {
      showToast('已刪除雲端帳號與所有雲端曲庫資料', 'success');
    } else {
      showToast('刪除雲端帳號與資料失敗', 'error');
    }
  }, [deleteCloudAccount, showToast]);


  const handleExportLocal = useCallback((format = 'midi', exportOptions = {}) => {
    try {
      const fallbackTitle = scoreTitle.trim() || scoreDocument.title || 'score';
      const customFilename = typeof exportOptions?.filename === 'string'
        ? exportOptions.filename.trim()
        : '';
      const rawBase = customFilename || fallbackTitle;
      const safeStem = rawBase
        .replace(/\.(mid|midi|json|txt)$/iu, '')
        .replace(/[\\/:*?"<>|\r\n]+/gu, '_')
        .replace(/^\.+|\.+$/gu, '')
        .trim() || 'score';
      const snapshot = buildCurrentScoreSnapshot(fallbackTitle);
      let filename;
      let blob;

      if (format === 'midi') {
        const midiBytes = scoreJsonToMidiBytes(snapshot.content ?? {});
        if (!midiBytes || midiBytes.length === 0) {
          showToast('目前譜面沒有可匯出的音符', 'error');
          return;
        }
        filename = `${safeStem}.mid`;
        blob = new Blob([midiBytes], { type: 'audio/midi' });
      } else {
        filename = `${safeStem}.json`;
        blob = new Blob([JSON.stringify(snapshot.content ?? {}, null, 2)], { type: 'application/json;charset=utf-8' });
      }

      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      showToast(`已匯出 ${filename}`, 'success');
    } catch (error) {
      console.error('Export failed:', error);
      showToast(error?.message || '譜面匯出失敗', 'error');
    }
  }, [buildCurrentScoreSnapshot, scoreDocument, scoreTitle, showToast]);

  const handlePlayFeaturedScore = useCallback(async (featuredScore, { autoPlay = false } = {}) => {
    const requestId = featuredRequestIdRef.current + 1;
    featuredRequestIdRef.current = requestId;
    setFeaturedLoadState({
      isLoading: true,
      message: `載入曲目 ${featuredScore.displayTitle ?? featuredScore.title} 中...`,
    });

    try {
    const nextScore = await featuredScore.load();
    if (featuredRequestIdRef.current !== requestId) {
      return;
    }
    const storedPlayback = nextScore?.content?.playback ?? {};
    const source = {
      title: nextScore.title,
      rawText: nextScore.rawText,
      content: nextScore.content,
      sourceType: nextScore.sourceType,
      bpm: nextScore.bpm,
      timeSigNum: nextScore.timeSigNum,
      timeSigDen: nextScore.timeSigDen,
      charResolution: nextScore.charResolution,
      storageFormat: nextScore.storageFormat,
      filename: nextScore.filename,
      globalKeyOffset: nextScore.globalKeyOffset,
      scaleMode: nextScore.scaleMode,
      reverb: nextScore.reverb,
      tone: audioConfig.tone,
      accidentals: nextScore.accidentals,
      playbackMode: nextScore.playbackMode ?? storedPlayback.playbackMode ?? storedPlayback.performanceMode,
      instrumentConfig: nextScore.instrumentConfig ?? storedPlayback.instrumentConfig,
    };

    if (['solo', 'band', 'orchestra'].includes(source.playbackMode)) {
      setPerformanceMode(normalizePerformanceMode(source.playbackMode));
    }
    if (source.instrumentConfig && typeof source.instrumentConfig === 'object') {
      setInstrumentConfig({
        ...source.instrumentConfig,
        bandCount: BAND_FIXED_SLOT_COUNT,
      });
    }

    loadScoreSource(applyScoreRecommendation(source, { force: true }));
    stopAll();
    let playbackResult = null;
    if (autoPlay) {
      playbackResult = await playScoreSourceAction(source);
    }
    showToast(`已載入 ${nextScore.displayTitle ?? nextScore.title}`, 'success');
    return playbackResult;
    } catch (error) {
      console.error(error);
      if (featuredRequestIdRef.current === requestId) {
        showToast('載入曲目失敗', 'error');
      }
    } finally {
      if (featuredRequestIdRef.current === requestId) {
        setFeaturedLoadState({ isLoading: false, message: '' });
      }
    }
  }, [audioConfig.tone, loadScoreSource, playScoreSourceAction, showToast, stopAll]);

  const handleSelectQueueItem = useCallback((index, options = { autoPlay: true }) => {
    const item = selectableScores[index];
    if (item) return handlePlayFeaturedScore(item, options);
    return undefined;
  }, [handlePlayFeaturedScore, selectableScores]);

  const handleAddDefaultsToPlaylist = useCallback(() => {
    selectableScores.forEach((score) => playlist.addToQueue(score));
  }, [playlist.addToQueue, selectableScores]);

  const playLibraryNext = useCallback(async () => {
    const activeIndex = currentQueueIndex;
    if (activeIndex < 0 || !selectableScores.length) return;
    if (playlist.playMode === 'loop-one') {
      await handleSelectQueueItem(activeIndex);
      return;
    }
    if (playlist.playMode === 'shuffle' && selectableScores.length > 1) {
      const choices = selectableScores.map((_, index) => index).filter((index) => index !== activeIndex);
      await handleSelectQueueItem(choices[Math.floor(Math.random() * choices.length)]);
      return;
    }
    if (activeIndex + 1 < selectableScores.length) {
      await handleSelectQueueItem(activeIndex + 1);
    } else if (playlist.playMode === 'loop-all') {
      await handleSelectQueueItem(0);
    }
  }, [currentQueueIndex, handleSelectQueueItem, playlist.playMode, selectableScores]);

  const playLibraryPrevious = useCallback(async () => {
    if (Number(playbackState.currentTime) > 3) {
      await seekToTime(0);
      return;
    }
    if (currentQueueIndex > 0) {
      await handleSelectQueueItem(currentQueueIndex - 1);
      return;
    }
    if (playlist.playMode === 'loop-all' && selectableScores.length) {
      await handleSelectQueueItem(selectableScores.length - 1);
      return;
    }
    await restartScoreAction();
  }, [currentQueueIndex, handleSelectQueueItem, playbackState.currentTime, playlist.playMode, restartScoreAction, seekToTime, selectableScores.length]);

  const runTrackChangeAndEnsurePlayback = useCallback(async (changeTrack) => {
    return changeTrack();
  }, []);

  const playPlaylistTrack = useCallback((index) => (
    runTrackChangeAndEnsurePlayback(() => playlist.playQueueIndex(index))
  ), [playlist.playQueueIndex, runTrackChangeAndEnsurePlayback]);

  const playPlaylistNext = useCallback(() => runTrackChangeAndEnsurePlayback(() => (
    playlist.queue.length ? playlist.playNextScore() : playLibraryNext()
  )), [playLibraryNext, playlist.playNextScore, playlist.queue.length, runTrackChangeAndEnsurePlayback]);

  const playPlaylistPrevious = useCallback(() => (
    runTrackChangeAndEnsurePlayback(() => (
      playlist.queue.length ? playlist.playPrevScore() : playLibraryPrevious()
    ))
  ), [playLibraryPrevious, playlist.playPrevScore, playlist.queue.length, runTrackChangeAndEnsurePlayback]);

  const togglePlaylistPlayback = useCallback(() => {
    if (isPlaying) pauseScoreAction();
    else if (isPaused) resumeScoreAction();
    else playScoreAction();
  }, [isPaused, isPlaying, pauseScoreAction, playScoreAction, resumeScoreAction]);

  mediaSessionHandlersRef.current = {
    play: () => {
      if (isPaused) resumeScoreAction();
      else if (!isPlaying) playScoreAction();
    },
    pause: () => {
      if (isPlaying) pauseScoreAction();
    },
    previoustrack: () => playPlaylistPrevious()?.catch((error) => console.error('Media previous-track action failed.', error)),
    nexttrack: () => playPlaylistNext()?.catch((error) => console.error('Media next-track action failed.', error)),
    seekto: (details) => seekToTime(details.seekTime),
    seekbackward: (details) => seekToTime(Math.max(0, Number(playbackState.currentTime) - (details.seekOffset || 10))),
    seekforward: (details) => seekToTime(Math.min(Number(playbackState.maxTime) || Infinity, Number(playbackState.currentTime) + (details.seekOffset || 10))),
  };

  useEffect(() => {
    const mediaSession = navigator.mediaSession;
    if (!mediaSession?.setActionHandler) return undefined;

    const actionNames = ['play', 'pause', 'previoustrack', 'nexttrack', 'seekto', 'seekbackward', 'seekforward'];
    actionNames.forEach((actionName) => {
      try {
        mediaSession.setActionHandler(actionName, (details) => mediaSessionHandlersRef.current[actionName]?.(details));
      } catch {}
    });

    return () => actionNames.forEach((actionName) => {
      try { mediaSession.setActionHandler(actionName, null); } catch {}
    });
  }, []);

  const mediaTrack = playlist.queue[playlist.currentIndex]
    ?? selectableScores[currentQueueIndex]
    ?? null;
  const mediaTrackTitle = mediaTrack?.displayTitle ?? mediaTrack?.title ?? mediaTrack?.filename ?? scoreTitle;

  useEffect(() => {
    const mediaSession = navigator.mediaSession;
    if (!mediaSession) return;

    if (typeof window.MediaMetadata === 'function' && mediaTrackTitle) {
      mediaSession.metadata = new window.MediaMetadata({
        title: mediaTrackTitle,
        artist: mediaTrack?.artist ?? 'Universe Rhythm Recorder',
        album: playlist.currentIndex >= 0 ? '我的歌單' : '曲庫',
      });
    }

    mediaSession.playbackState = isPlaying ? 'playing' : isPaused ? 'paused' : 'none';
  }, [isPaused, isPlaying, mediaTrack, mediaTrackTitle, playbackState.currentTime, playbackState.maxTime, playlist.currentIndex]);

  useEffect(() => {
    const mediaSession = navigator.mediaSession;
    if (!mediaSession?.setPositionState || !Number(playbackState.maxTime)) return undefined;

    const updatePosition = () => {
      const state = playbackController.getState();
      const duration = Math.max(0, Number(state.maxTime) || 0);
      if (!duration) return;
      try {
        mediaSession.setPositionState({
          duration,
          playbackRate: state.playbackRate || 1,
          position: Math.min(Math.max(0, Number(state.currentTime) || 0), duration),
        });
      } catch {}
    };

    updatePosition();
    if (!isPlaying) return undefined;
    const intervalId = window.setInterval(updatePosition, 1000);
    return () => window.clearInterval(intervalId);
  }, [isPlaying, playbackState.generation, playbackState.maxTime]);

  playlistActionsRef.current = { playlist, playLibraryNext };

  const handleLoadLocalConvertedScore = useCallback((payload, options = {}) => {
    if (!payload || typeof payload !== 'object') return;
    const processedPayload = options?.gridSize
      ? quantizeScorePayload(payload, options.gridSize)
      : payload;
    loadScoreSource({
      id: processedPayload?.meta?.id ?? processedPayload?.id,
      title: processedPayload?.meta?.title ?? 'Converted score',
      rawText: JSON.stringify(processedPayload, null, 2),
      content: processedPayload,
      sourceType: SCORE_SOURCE_TYPES.JSON,
      ...processedPayload?.transport,
      ...processedPayload?.playback,
      tone: audioConfig.tone,
    });
    stopAll();
  }, [audioConfig.tone, loadScoreSource, stopAll]);

  const activeToneLabel = useMemo(() => {
    if (performanceMode === 'band') return '樂團 5 槽位';
    const tones = Array.isArray(audioConfig.tone) ? audioConfig.tone : [audioConfig.tone || 'piano'];
    const names = tones.map((id) => {
      const def = getInstrumentDefinition(id);
      if (!def?.label) return id;
      const parts = def.label.split('/');
      return (parts[1] || parts[0]).trim();
    });
    return names.length > 2 ? `${names.slice(0, 2).join(' + ')} 等 ${names.length} 音色` : names.join(' + ');
  }, [audioConfig.tone, performanceMode]);

  const handleExtractCardAndPlay = useCallback(() => {
    if (isPaused) {
      resumeScoreAction();
    } else if (!isPlaying) {
      void playScoreAction();
    }
  }, [isPaused, isPlaying, playScoreAction, resumeScoreAction]);

  const songCardProps = useMemo(() => ({
    title: scoreTitle || scoreDocument.title || '未命名曲目',
    bpm,
    timeSigNum,
    timeSigDen,
    performanceMode,
    toneLabel: activeToneLabel,
    isPlaying,
    isPaused,
    onTogglePlayPause: togglePlaylistPlayback,
    onExtractPlay: handleExtractCardAndPlay,
    onDockStop: stopAll,
  }), [
    activeToneLabel,
    bpm,
    handleExtractCardAndPlay,
    isPaused,
    isPlaying,
    performanceMode,
    scoreDocument.title,
    scoreTitle,
    stopAll,
    timeSigDen,
    timeSigNum,
    togglePlaylistPlayback,
  ]);

  const editorScore = useMemo(() => {
    if (scoreDocument.sourceType === SCORE_SOURCE_TYPES.JSON) {
      if (scoreDocument.content && typeof scoreDocument.content === 'object') {
        return scoreDocument.content;
      }

      try {
        return parseScoreContent(scoreDocument.rawText, SCORE_SOURCE_TYPES.JSON);
      } catch {
        return score;
      }
    }

    return score;
  }, [score, scoreDocument.content, scoreDocument.rawText, scoreDocument.sourceType]);

  const playbackValue = useMemo(() => ({
    bpm,
    setBpm,
    timeSigNum,
    setTimeSigNum,
    timeSigDen,
    setTimeSigDen,
    charResolution,
    setCharResolution,
    isPlaying,
    isPaused,
    playbackState,
    onTogglePlay: playScoreAction,
    onPause: pauseScoreAction,
    onResume: resumeScoreAction,
    onRestart: restartScoreAction,
    onSeekToTime: seekToTime,
    onScrubToTime: scrubToTime,
    onSeekToTick: seekToTick,
    onScrubToTick: scrubToTick,
    onSetPlaybackRate: setPlaybackRate,
    onApplySettingsToScore: handleApplyCurrentSettingsToScore,
    playlist,
  }), [
    bpm,
    charResolution,
    handleApplyCurrentSettingsToScore,
    isPlaying,
    isPaused,
    playlist,
    playbackState,
    pauseScoreAction,
    playScoreAction,
    restartScoreAction,
    resumeScoreAction,
    scrubToTick,
    scrubToTime,
    seekToTick,
    seekToTime,
    setBpm,
    setPlaybackRate,
    setCharResolution,
    setTimeSigDen,
    setTimeSigNum,
    timeSigDen,
    timeSigNum,
  ]);

  return (
    <PlaybackProvider value={playbackValue}>
      <div
        id="main-screen"
        data-ui-mode={uiMode}
        onPointerDown={handleShellPointerDown}
        className="app-shell universe-shell relative isolate flex min-h-screen select-none flex-col items-center pb-16 font-sans text-slate-50 touch-pan-y"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 -z-10"
          style={{
            backgroundImage: `linear-gradient(180deg, rgba(3, 8, 23, 0.42) 0%, rgba(3, 8, 23, 0.28) 45%, rgba(3, 8, 23, 0.50) 100%), url(${galaxyBackgroundUrl})`,
            backgroundPosition: 'center',
            backgroundRepeat: 'no-repeat',
            backgroundSize: 'cover',
          }}
        />
        <GalaxyBackground collapsed={uiMode === 'clear'} />
        <CosmicDiscCard
          title={songCardProps.title}
          bpm={songCardProps.bpm}
          timeSigNum={songCardProps.timeSigNum}
          timeSigDen={songCardProps.timeSigDen}
          performanceMode={songCardProps.performanceMode}
          toneLabel={songCardProps.toneLabel}
          isPlaying={isPlaying}
          isPaused={isPaused}
          uiMode={uiMode}
          activeWorkspaceTab={activeWorkspaceTab}
          onExtractAndPlay={handleExtractCardAndPlay}
          onPanelPointerDown={handlePanelPointerDown}
        />

        {toast ? (
          <div
            role="status"
            className={`fixed right-5 top-16 z-50 flex items-center gap-2.5 rounded-xl border px-4 py-3 font-sans text-xs font-semibold shadow-2xl ${
              toast.type === 'error'
                ? 'border-rose-400/50 bg-slate-950/95 text-rose-100'
                : 'border-emerald-400/50 bg-slate-950/95 text-emerald-100'
            }`}
          >
            {toast.type === 'error' ? <AlertCircle size={16} className="shrink-0 text-rose-400" /> : <CheckCircle size={16} className="shrink-0 text-emerald-400" />}
            <span>{toast.message}</span>
          </div>
        ) : null}

        <AppHeader
          activeTab={activeWorkspaceTab}
          onTabChange={handleWorkspaceTabChange}
          user={user}
          isAuthenticating={isAuthenticating}
          onSignInGoogle={handleSignInGoogle}
          onSignOut={handleSignOutCloud}
          uiMode={uiMode}
          onToggleUiMode={handleToggleUiMode}
          isTransparentKeyboardOpen={clearKeyboardOpen}
          onToggleTransparentKeyboard={handleToggleTransparentKeyboard}
          isManualOpen={manualOpen}
          onToggleManual={() => setManualOpen((prev) => !prev)}
        />

        <UserManualDrawer
          isOpen={manualOpen}
          onClose={() => setManualOpen(false)}
          onNavigateTab={handleWorkspaceTabChange}
        />

        {uiMode !== 'clear' ? (
          <ActiveScoreBar
            playHotkey={playHotkey}
            setPlayHotkey={setPlayHotkey}
            featuredScores={selectableScores}
            scoreGroups={selectableScoreGroups}
            isScoreLibraryLoading={isScoreLibraryLoading}
            scoreLibraryError={scoreLibraryError}
            onPlayFeaturedScore={handlePlayFeaturedScore}
            scoreTitle={scoreTitle}
            isBusy={isUiBusy}
            busyMessage={uiBusyMessage}
            onPanelPointerDown={handlePanelPointerDown}
          />
        ) : null}

        <main className="universe-main flex w-full flex-1 flex-col items-center">
          {activeWorkspaceTab === 'stage' ? (
            <PianoRoom
              featuredScores={selectableScores}
              activeKeys={activeKeys}
              accidentals={accidentals}
              onKeyActivate={handleStageKeyActivate}
              onKeyDeactivate={handleStageKeyDeactivate}
              onToggleSharp={handleToggleSharp}
              progressBarRef={progressBarRef}
              scoreTitle={scoreTitle}
              bpm={bpm}
              isBusy={isUiBusy}
              isPlaying={isPlaying}
              performanceMode={performanceMode}
              onPerformanceModeChange={setPerformanceMode}
              instrumentConfig={instrumentConfig}
              onInstrumentConfigChange={setInstrumentConfig}
              midiInput={midiInput}
              uiMode={uiMode}
              onPanelPointerDown={handlePanelPointerDown}
              queue={selectableScores}
              currentQueueIndex={currentQueueIndex}
              onSelectQueueItem={handleSelectQueueItem}
              keyboardCollapsed={false}
              clearKeyboardOpen={clearKeyboardOpen}
              onToggleKeyboardCollapsed={handleCollapseKeyboardToZen}
              onRestoreFullUi={handleRestoreFullUi}
              recorder={recorder}
              songCard={songCardProps}
              playlist={{
                queue: playlist.queue,
                currentIndex: playlist.currentIndex,
                playMode: playlist.playMode,
                isLoading: playlist.isLoading,
                isPlaying,
                isPaused,
                currentTitle: scoreTitle,
                bpm,
                removeFromQueue: playlist.removeFromQueue,
                reorderQueue: playlist.reorderQueue,
                clearQueue: playlist.clearQueue,
                playTrack: playPlaylistTrack,
                playNext: () => playPlaylistNext().catch((error) => console.error('Failed to play next playlist item.', error)),
                playPrevious: () => playPlaylistPrevious().catch((error) => console.error('Failed to play previous playlist item.', error)),
                changePlayMode: playlist.changePlayMode,
                onTogglePlayback: togglePlaylistPlayback,
                onSeekToTime: seekToTime,
                addTrack: playlist.addToQueue,
              }}
              onAddDefaultsToPlaylist={handleAddDefaultsToPlaylist}
            />
          ) : null}

          {activeWorkspaceTab === 'io' ? (
            <ImportExportHub
              score={editorScore}
              scoreTitle={scoreTitle}
              bpm={bpm}
              timeSigNum={timeSigNum}
              timeSigDen={timeSigDen}
              audioConfig={audioConfig}
              accidentals={accidentals}
              performanceMode={performanceMode}
              user={user}
              cloudStatus={cloudStatus}
              showToast={showToast}
              onLoadLocalScore={handleLoadLocalConvertedScore}
              onBatchUpload={uploadCloudScores}
              localScoreCount={allLocalScoreEntries.length}
              uploadProgress={uploadProgress}
              onUploadAllLocalScores={handleUploadAllLocalScores}
              convertedResults={pendingConvertedScores}
              onConvertedResultsChange={setPendingConvertedScores}
              onExport={handleExportLocal}
              onDownloadEsp32SongTxt={handleDownloadEsp32SongTxt}
              onGoToStage={() => setActiveWorkspaceTab('stage')}
              onPanelPointerDown={handlePanelPointerDown}
            />
          ) : null}

          {activeWorkspaceTab === 'cloud' ? (
            <section
              id="workspace-panel-cloud"
              role="tabpanel"
              aria-labelledby="workspace-tab-cloud"
              data-ui-panel="true"
              onPointerDown={handlePanelPointerDown}
              className="universe-workspace universe-archive-workspace z-20 mt-4 w-full max-w-[96rem] px-3 sm:px-4"
            >
              <div className="workspace-identity">
                <span className="workspace-kicker">UNIVERSE ARCHIVE</span>
                <h2>雲端曲庫</h2>
                <p>收藏、整理與分享你的音樂宇宙</p>
              </div>
              <ScoreLibrary
                user={user}
                scoreTitle={scoreTitle}
                setScoreTitle={setScoreTitle}
                savedScores={savedScores}
                publicScores={publicScores}
                onSaveCurrentScore={handleSaveScore}
                onShareCurrentScore={handleShareCurrentScore}
                isSaving={isSaving}
                isSharing={isSharing}
                shareUrl={shareUrl}
                autoSyncStatus={autoSyncStatus}
                onLoadScore={handleLoadScore}
                onLoadPublicScore={handleLoadPublicScore}
                onCopyPublicScore={handleCopyPublicScore}
                onShareScore={handleShareSavedScore}
                onUnpublishScore={handleUnpublishScore}
                onClearAll={handleClearAllScores}
                onDeleteScore={handleDeleteScore}
                onSignInGoogle={handleSignInGoogle}
                onSignOut={handleSignOutCloud}
                onDeleteCloudAccount={handleDeleteCloudAccount}
                localScoreCount={allLocalScoreEntries.length}
                uploadProgress={uploadProgress}
                onUploadAllLocalScores={handleUploadAllLocalScores}
                cloudStatus={cloudStatus}
                isAuthenticating={isAuthenticating}
                cloudError={cloudError}
              />
            </section>
          ) : null}
        </main>

        {uiMode !== 'clear' ? (
          <footer className="universe-footer z-20 mt-14 font-sans text-[11px] tracking-[0.26em] text-slate-500">
            {APP_NAME}
          </footer>
        ) : null}

        <style>{`
          input[type=range] { -webkit-appearance: none; background: rgba(148,163,184,0.22); height: 3px; border-radius: 999px; }
          input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; height: 14px; width: 14px; border-radius: 50%; background: currentColor; cursor: pointer; transition: transform 0.15s; border: 2px solid rgba(2,6,23,0.75); }
          .custom-scrollbar::-webkit-scrollbar { width: 5px; }
          .custom-scrollbar::-webkit-scrollbar-thumb { background: rgba(148, 163, 184, 0.28); border-radius: 10px; }
          .touch-pan-y { touch-action: pan-y; }
          input[type="number"].no-spinners::-webkit-inner-spin-button, input[type="number"].no-spinners::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
          input[type="number"].no-spinners { -moz-appearance: textfield; }
        `}</style>
      </div>
    </PlaybackProvider>
  );
}

export default function App() {
  const {
    score,
    scoreTitle,
    setScoreTitle,
    scoreDocument,
    accidentals,
    setAccidentals,
    bpm,
    setBpm,
    timeSigNum,
    setTimeSigNum,
    timeSigDen,
    setTimeSigDen,
    charResolution,
    setCharResolution,
    updateScoreDocument,
    loadScoreSource,
    applySavedScore,
  } = useScoreState();

  const {
    savedScores,
    publicScores,
    user,
    cloudStatus,
    cloudError,
    isSaving,
    isAuthenticating,
    uploadProgress,
    ensureCloudConnection,
    signInGoogle,
    signOutCloud,
    saveCloudScore,
    deleteCloudScore,
    clearAllCloudScores,
    uploadCloudScores,
    uploadLocalScoreEntries,
    loadCloudScore,
    loadSharedScore,
    shareCloudScore,
    unpublishCloudScore,
    copyPublicScore,
    deleteCloudAccount,
  } = useCloudScores();

  useEffect(() => {
    void ensureCloudConnection();
  }, [ensureCloudConnection]);

  const handleAudioConfigChange = useCallback((patch) => {
    const nextPatch = {};

    if (patch.tone !== undefined) {
      nextPatch.tone = patch.tone;
    }
    if (patch.vol !== undefined) {
      nextPatch.vol = patch.vol;
    }
    if (patch.reverb !== undefined) {
      nextPatch.reverb = patch.reverb;
    }
    if (patch.globalKeyOffset !== undefined) {
      nextPatch.globalKeyOffset = patch.globalKeyOffset;
    }
    if (patch.scaleMode !== undefined) {
      nextPatch.scaleMode = patch.scaleMode;
    }

    if (Object.keys(nextPatch).length > 0) {
      updateScoreDocument((prev) => ({ ...prev, ...nextPatch }));
    }
  }, [updateScoreDocument]);

  const initialAudioConfig = useMemo(() => ({
    ...(scoreDocument.vol === undefined ? {} : { vol: scoreDocument.vol }),
    tone: scoreDocument.tone,
    reverb: scoreDocument.reverb,
    globalKeyOffset: scoreDocument.globalKeyOffset,
    scaleMode: scoreDocument.scaleMode,
  }), [
    scoreDocument.globalKeyOffset,
    scoreDocument.reverb,
    scoreDocument.scaleMode,
    scoreDocument.tone,
    scoreDocument.vol,
  ]);

  return (
    <AudioConfigProvider
      initialConfig={initialAudioConfig}
      onConfigChange={handleAudioConfigChange}
    >
      <AppContent
        score={score}
        scoreTitle={scoreTitle}
        setScoreTitle={setScoreTitle}
        scoreDocument={scoreDocument}
        bpm={bpm}
        setBpm={setBpm}
        timeSigNum={timeSigNum}
        setTimeSigNum={setTimeSigNum}
        timeSigDen={timeSigDen}
        setTimeSigDen={setTimeSigDen}
        charResolution={charResolution}
        setCharResolution={setCharResolution}
        accidentals={accidentals}
        setAccidentals={setAccidentals}
        user={user}
        savedScores={savedScores}
        publicScores={publicScores}
        cloudStatus={cloudStatus}
        cloudError={cloudError}
        isSaving={isSaving}
        isAuthenticating={isAuthenticating}
        uploadProgress={uploadProgress}
        signInGoogle={signInGoogle}
        signOutCloud={signOutCloud}
        saveCloudScore={saveCloudScore}
        deleteCloudScore={deleteCloudScore}
        clearAllCloudScores={clearAllCloudScores}
        uploadCloudScores={uploadCloudScores}
        uploadLocalScoreEntries={uploadLocalScoreEntries}
        loadCloudScore={loadCloudScore}
        loadSharedScore={loadSharedScore}
        shareCloudScore={shareCloudScore}
        unpublishCloudScore={unpublishCloudScore}
        copyPublicScore={copyPublicScore}
        deleteCloudAccount={deleteCloudAccount}
        loadScoreSource={loadScoreSource}
        applySavedScore={applySavedScore}
        updateScoreDocument={updateScoreDocument}
      />
    </AudioConfigProvider>
  );
}

