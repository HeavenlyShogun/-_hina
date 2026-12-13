import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_SCORE_PARAMS, KEY_INFO_MAP } from '../constants/music';
import audioEngine from '../services/audioEngine';
import playbackController from '../services/playbackController';
import { dispatchCosmicNoteEvent } from '../utils/domEffects';
import { normalizeScoreSource } from '../utils/score';
import { applyPlaybackMode } from '../utils/scoreModeFilter';

const LIVE_NOTE_MIN_HOLD_SEC = 0.22;
const LIVE_NOTE_RELEASE_SEC = 0.16;

function resolveCharResolution(source = {}) {
  const explicitCharResolution = Number(source?.charResolution);
  if (Number.isFinite(explicitCharResolution) && explicitCharResolution > 0) {
    return explicitCharResolution;
  }

  return DEFAULT_SCORE_PARAMS.charResolution;
}

function transposeFrequency(baseFrequency, semitoneOffset) {
  return baseFrequency * 2 ** (semitoneOffset / 12);
}

function cloneValue(value) {
  if (typeof structuredClone === 'function') {
    return structuredClone(value);
  }

  return JSON.parse(JSON.stringify(value));
}

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) {
    return value;
  }

  Object.freeze(value);
  Object.values(value).forEach((child) => {
    deepFreeze(child);
  });

  return value;
}

export function useScorePlayback({
  score,
  bpm,
  timeSigNum,
  timeSigDen,
  charResolution,
  audioConfig,
  playbackMode = 'solo',
  instrumentConfig = {},
  accidentals,
  showToast,
  onKeyVisualAttack,
  onKeyVisualRelease,
  onVisualReset,
  onPlaybackEnd,
}) {
  const [playbackState, setPlaybackState] = useState(() => playbackController.getState());
  const [busyState, setBusyState] = useState({ isBusy: false, message: '' });
  const progressBarRef = useRef(null);
  const isPlayingRef = useRef(false);
  const busyRef = useRef(false);
  const activeLiveVoicesRef = useRef(new Map());
  const pendingLiveKeysRef = useRef(new Map());
  const queuedSeekJobRef = useRef(null);
  const seekLoopPromiseRef = useRef(null);
  const busyOperationIdRef = useRef(0);
  const lastOrchestraVisualAtRef = useRef(0);
  const playbackConfigRef = useRef({
    score,
    bpm,
    timeSigNum,
    timeSigDen,
    charResolution,
    audioConfig,
    playbackMode,
    instrumentConfig,
    accidentals,
  });

  useEffect(() => {
    playbackConfigRef.current = {
      score,
      bpm,
      timeSigNum,
      timeSigDen,
      charResolution,
      audioConfig,
      playbackMode,
      instrumentConfig,
      accidentals,
    };
  }, [accidentals, audioConfig, bpm, charResolution, instrumentConfig, playbackMode, score, timeSigDen, timeSigNum]);

  useEffect(() => {
    isPlayingRef.current = playbackState.isPlaying;
  }, [playbackState.isPlaying]);

  useEffect(() => {
    busyRef.current = busyState.isBusy;
  }, [busyState.isBusy]);

  useEffect(() => {
    const unregister = playbackController.setCallbacks({
      onVisualAttack: (key, event) => {
        if (playbackConfigRef.current.playbackMode === 'orchestra') {
          const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
          if (now - lastOrchestraVisualAtRef.current < 40) return;
          lastOrchestraVisualAtRef.current = now;
        }
        onKeyVisualAttack?.(key, event);
      },
      onVisualCosmicNote: (event) => {
        dispatchCosmicNoteEvent({
          key: event?.k ?? null,
          midi: event?.midi ?? null,
          frequency: event?.frequency ?? null,
          velocity: event?.v ?? 0.85,
          isPercussion: Boolean(event?.isPercussion),
          durationSec: event?.durationSec ?? 0.35,
          tone: event?.tone ?? playbackConfigRef.current.audioConfig?.tone ?? 'piano',
          source: 'playback',
        });
      },
      onVisualRelease: onKeyVisualRelease,
      onVisualReset,
      onProgressUpdate: (progress) => {
        if (progressBarRef.current) {
          progressBarRef.current.style.width = `${progress}%`;
        }
      },
      onStateChange: (nextState) => {
        setPlaybackState(nextState);
      },
      onPlaybackEnd,
    });

    setPlaybackState(playbackController.getState());

    return unregister;
  }, [onKeyVisualAttack, onKeyVisualRelease, onPlaybackEnd, onVisualReset]);

  useEffect(() => () => {
    queuedSeekJobRef.current = null;
    seekLoopPromiseRef.current = null;
    playbackController.stop();
    activeLiveVoicesRef.current.forEach((activeVoice) => {
      if (activeVoice?.releaseTimer) {
        window.clearTimeout(activeVoice.releaseTimer);
      }
    });
    activeLiveVoicesRef.current.clear();
    pendingLiveKeysRef.current.clear();
    audioEngine.stopAll();
  }, []);

  const buildSnapshot = useCallback((overrides = {}) => {
    const current = playbackConfigRef.current;
    const nextAudioConfig = {
      ...current.audioConfig,
      ...(overrides.audioConfig ?? {}),
    };
    const playbackMode = overrides.playbackMode ?? current.playbackMode;

    return deepFreeze(cloneValue({
      tone: playbackMode === 'orchestra' || playbackMode === 'band' ? 'midi-original' : nextAudioConfig?.tone,
      vol: nextAudioConfig?.vol,
      reverb: nextAudioConfig?.reverb,
      globalKeyOffset: nextAudioConfig?.globalKeyOffset,
      sourcePreference: nextAudioConfig?.sourcePreference ?? 'auto',
      accidentals: overrides.accidentals ?? current.accidentals,
    }));
  }, []);

  const runBusyTask = useCallback(async (message, task) => {
    const operationId = busyOperationIdRef.current + 1;
    busyOperationIdRef.current = operationId;
    busyRef.current = true;
    setBusyState({ isBusy: true, message });

    try {
      return await task();
    } finally {
      if (busyOperationIdRef.current === operationId) {
        busyRef.current = false;
        setBusyState({ isBusy: false, message: '' });
      }
    }
  }, []);

  useEffect(() => {
    audioEngine.setSourcePreference(audioConfig?.sourcePreference ?? 'auto');
    playbackController.updateSnapshot(buildSnapshot());
    audioEngine.setReverbEnabled(audioConfig?.reverb);
  }, [
    accidentals,
    audioConfig?.globalKeyOffset,
    audioConfig?.reverb,
    audioConfig?.sourcePreference,
    audioConfig?.tone,
    audioConfig?.vol,
    buildSnapshot,
    playbackMode,
  ]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }

    let unlocked = false;
    const handleFirstUserGesture = () => {
      if (unlocked) {
        return;
      }
      unlocked = true;
      window.removeEventListener('pointerdown', handleFirstUserGesture, true);
      window.removeEventListener('keydown', handleFirstUserGesture, true);
      window.removeEventListener('touchstart', handleFirstUserGesture, true);

      void audioEngine.unlockSync().then(() => {
        const current = playbackConfigRef.current;
        audioEngine.setReverbEnabled(current.audioConfig?.reverb);
        audioEngine.preloadCorePiano();
        if (current.audioConfig?.tone) {
          audioEngine.prepareTone(current.audioConfig.tone, {
            sourcePreference: current.audioConfig?.sourcePreference ?? 'auto',
          }).catch(() => null);
        }
      });
    };

    window.addEventListener('pointerdown', handleFirstUserGesture, { capture: true, passive: true });
    window.addEventListener('keydown', handleFirstUserGesture, { capture: true, passive: true });
    window.addEventListener('touchstart', handleFirstUserGesture, { capture: true, passive: true });

    return () => {
      window.removeEventListener('pointerdown', handleFirstUserGesture, true);
      window.removeEventListener('keydown', handleFirstUserGesture, true);
      window.removeEventListener('touchstart', handleFirstUserGesture, true);
    };
  }, []);

  useEffect(() => {
    if (!audioConfig?.tone || !audioEngine.isInitialized()) {
      return;
    }

    audioEngine.prepareTone(audioConfig.tone, {
      sourcePreference: audioConfig?.sourcePreference ?? 'auto',
    }).catch((error) => {
      console.warn(`Failed to prepare tone "${audioConfig.tone}".`, error);
    });
  }, [audioConfig?.sourcePreference, audioConfig?.tone]);

  const computeCurrentFilteredScore = useCallback(() => {
    const current = playbackConfigRef.current;
    const normalizedBpm = Number(current.bpm) || DEFAULT_SCORE_PARAMS.bpm;
    const normalized = normalizeScoreSource(current.score, {
      bpm: normalizedBpm,
      timeSigNum: current.timeSigNum,
      timeSigDen: current.timeSigDen,
      charResolution: current.charResolution,
      globalKeyOffset: current.audioConfig?.globalKeyOffset,
      scaleMode: current.audioConfig?.scaleMode,
    });
    const filtered = applyPlaybackMode(normalized, current.playbackMode, current.audioConfig?.tone, current.instrumentConfig);
    return {
      events: filtered.events,
      maxTime: filtered.maxTime,
      playback: {
        ...filtered.playback,
        sourcePreference: current.audioConfig?.sourcePreference ?? 'auto',
      },
    };
  }, []);

  const loadCurrentScore = useCallback(() => {
    const { events, maxTime, playback } = computeCurrentFilteredScore();
    playbackController.load(events, maxTime, playback);
    return { events, maxTime, playback };
  }, [computeCurrentFilteredScore]);

  useEffect(() => {
    const state = playbackController.getState();
    if (!state.isPlaying && !state.isPaused) {
      return;
    }

    const { events, maxTime, playback } = computeCurrentFilteredScore();
    audioEngine.prepareTone(
      playback?.tone ?? playbackConfigRef.current.audioConfig?.tone,
      playback,
    ).catch(() => null);
    void playbackController.replaceEventsLive(events, maxTime, playback, buildSnapshot());
  }, [
    audioConfig?.globalKeyOffset,
    audioConfig?.scaleMode,
    audioConfig?.sourcePreference,
    audioConfig?.tone,
    bpm,
    buildSnapshot,
    charResolution,
    computeCurrentFilteredScore,
    instrumentConfig,
    playbackMode,
    timeSigDen,
    timeSigNum,
  ]);

  const loadProvidedScore = useCallback((source) => {
    const normalizedBpm = Number(source?.bpm) || DEFAULT_SCORE_PARAMS.bpm;
    const scoreSource = source?.score ?? source?.content ?? source?.rawText ?? source ?? '';
    let parsedSource = scoreSource;
    if (typeof parsedSource === 'string') {
      try {
        parsedSource = JSON.parse(parsedSource);
      } catch {
        parsedSource = scoreSource;
      }
    }

    const normalized = parsedSource
      && typeof parsedSource === 'object'
      && Array.isArray(parsedSource.events)
      && parsedSource.playback
      ? parsedSource
      : normalizeScoreSource(parsedSource, {
        bpm: normalizedBpm,
        timeSigNum: source?.timeSigNum ?? DEFAULT_SCORE_PARAMS.timeSigNum,
        timeSigDen: source?.timeSigDen ?? DEFAULT_SCORE_PARAMS.timeSigDen,
        charResolution: resolveCharResolution(source),
        globalKeyOffset:
          source?.audioConfig?.globalKeyOffset
          ?? source?.globalKeyOffset
          ?? DEFAULT_SCORE_PARAMS.globalKeyOffset,
        scaleMode:
          source?.audioConfig?.scaleMode
          ?? source?.scaleMode
          ?? DEFAULT_SCORE_PARAMS.scaleMode,
      });
    const savedPlayback = parsedSource && typeof parsedSource === 'object' ? parsedSource.playback ?? {} : {};
    const resolvedPlaybackMode = source?.playbackMode
      ?? source?.performanceMode
      ?? savedPlayback.playbackMode
      ?? savedPlayback.performanceMode
      ?? playbackConfigRef.current.playbackMode;
    const resolvedInstrumentConfig = source?.instrumentConfig
      ?? savedPlayback.instrumentConfig
      ?? playbackConfigRef.current.instrumentConfig;
    const filtered = applyPlaybackMode(
      normalized,
      resolvedPlaybackMode,
      source?.audioConfig?.tone ?? playbackConfigRef.current.audioConfig?.tone,
      resolvedInstrumentConfig,
    );
    const { events, maxTime, playback } = filtered;

    playbackController.load(events, maxTime, playback);
    return { events, maxTime, playback, playbackMode: resolvedPlaybackMode, instrumentConfig: resolvedInstrumentConfig };
  }, []);

  const stopAll = useCallback(() => {
    queuedSeekJobRef.current = null;
    playbackController.stop();
    activeLiveVoicesRef.current.forEach((activeVoice) => {
      if (activeVoice?.releaseTimer) {
        window.clearTimeout(activeVoice.releaseTimer);
      }
    });
    activeLiveVoicesRef.current.clear();
    pendingLiveKeysRef.current.clear();
    audioEngine.stopAll();
  }, []);

  const drainQueuedSeek = useCallback(async () => {
    if (seekLoopPromiseRef.current) {
      return seekLoopPromiseRef.current;
    }

    const run = (async () => {
      while (queuedSeekJobRef.current) {
        const job = queuedSeekJobRef.current;
        queuedSeekJobRef.current = null;

        try {
          const result = await playbackController.seek(job.target, job.snapshot);
          job.resolve?.(result);
        } catch (error) {
          job.reject?.(error);
        }
      }
    })();

    seekLoopPromiseRef.current = run;

    try {
      await run;
    } finally {
      seekLoopPromiseRef.current = null;
    }

    if (queuedSeekJobRef.current) {
      return drainQueuedSeek();
    }

    return playbackController.getState();
  }, []);

  const queueSeek = useCallback((target, options = {}) => {
    const snapshot = buildSnapshot();
    const { silent = false } = options;

    return new Promise((resolve, reject) => {
      queuedSeekJobRef.current = {
        target,
        snapshot,
        resolve,
        reject: silent ? null : reject,
      };

      drainQueuedSeek().catch((error) => {
        if (!silent) {
          reject(error);
        }
      });
    });
  }, [buildSnapshot, drainQueuedSeek]);

  const playFromStart = useCallback(async (unlockPromise = null) => {
    const activeUnlock = unlockPromise ?? audioEngine.unlockSync();
    const { events, playback } = loadCurrentScore();

    if (!events.length) {
      stopAll();
      showToast('沒有可播放的音符。', 'error');
      return;
    }

    await activeUnlock;
    audioEngine.setReverbEnabled(playbackConfigRef.current.audioConfig?.reverb);
    await audioEngine.prepareToneWithDeadline(
      playback?.tone ?? playbackConfigRef.current.audioConfig?.tone,
      playback,
      3200,
    );
    await playbackController.play(audioEngine.audioContext, buildSnapshot());
  }, [buildSnapshot, loadCurrentScore, showToast, stopAll]);

  const playScoreAction = useCallback(async () => {
    try {
      if (busyRef.current) {
        return;
      }

      if (playbackState.isPlaying) {
        stopAll();
        return;
      }

      const unlockPromise = audioEngine.unlockSync();

      if (playbackState.isPaused) {
        await runBusyTask('重新接續播放中...', async () => {
          const playback = playbackController.playback;
          await unlockPromise;
          await audioEngine.prepareToneWithDeadline(
            playback?.tone ?? playbackConfigRef.current.audioConfig?.tone,
            playback,
            3200,
          );
          await playbackController.resume(buildSnapshot());
        });
        return;
      }

      await runBusyTask('載入音色與譜面中...', async () => {
        await playFromStart(unlockPromise);
      });
    } catch (error) {
      console.error(error);
      stopAll();
      showToast('播放失敗。', 'error');
    }
  }, [buildSnapshot, playbackState.isPaused, playbackState.isPlaying, playFromStart, runBusyTask, showToast, stopAll]);

  const restartScoreAction = useCallback(async () => {
    try {
      if (busyRef.current) {
        return;
      }

      const unlockPromise = audioEngine.unlockSync();
      await runBusyTask('從頭播放中...', async () => {
        stopAll();
        await playFromStart(unlockPromise);
      });
    } catch (error) {
      console.error(error);
      stopAll();
      showToast('從頭播放失敗。', 'error');
    }
  }, [playFromStart, runBusyTask, showToast, stopAll]);

  const playScoreSourceAction = useCallback(async (source) => {
    try {
      const unlockPromise = audioEngine.unlockSync();
      stopAll();
      const { events, playback, playbackMode } = loadProvidedScore(source);

      if (!events.length) {
        showToast('沒有可播放的音符。', 'error');
        return playbackController.getState();
      }

      await unlockPromise;
      await audioEngine.prepareToneWithDeadline(
        playback?.tone ?? source?.audioConfig?.tone ?? playbackConfigRef.current.audioConfig?.tone,
        playback,
        3200,
      );
      audioEngine.setReverbEnabled(
        source?.audioConfig?.reverb
        ?? source?.reverb
        ?? playback?.reverb
        ?? playbackConfigRef.current.audioConfig?.reverb,
      );
      await playbackController.play(audioEngine.audioContext, buildSnapshot({
        audioConfig: source?.audioConfig,
        accidentals: source?.accidentals,
        playbackMode,
      }));
      return playbackController.getState();
    } catch (error) {
      console.error(error);
      stopAll();
      showToast('播放失敗。', 'error');
    }
  }, [buildSnapshot, loadProvidedScore, showToast, stopAll]);

  const pauseScoreAction = useCallback(() => {
    queuedSeekJobRef.current = null;
    playbackController.pause();
  }, []);

  const resumeScoreAction = useCallback(async () => {
    try {
      if (busyRef.current) {
        return;
      }

      const unlockPromise = audioEngine.unlockSync();
      await runBusyTask('重新接續播放中...', async () => {
        const playback = playbackController.playback;
        await unlockPromise;
        await audioEngine.prepareToneWithDeadline(
          playback?.tone ?? playbackConfigRef.current.audioConfig?.tone,
          playback,
          3200,
        );
        await playbackController.resume(buildSnapshot());
      });
    } catch (error) {
      console.error(error);
      stopAll();
      showToast('恢復播放失敗。', 'error');
    }
  }, [buildSnapshot, runBusyTask, showToast, stopAll]);

  const seekToTime = useCallback(async (seconds) => {
    try {
      await queueSeek({ time: seconds });
    } catch (error) {
      console.error(error);
      showToast('定位失敗。', 'error');
    }
  }, [queueSeek, showToast]);

  const scrubToTime = useCallback((seconds) => {
    void queueSeek({ time: seconds }, { silent: true });
  }, [queueSeek]);

  const seekToTick = useCallback(async (tick) => {
    try {
      await queueSeek({ tick });
    } catch (error) {
      console.error(error);
      showToast('定位失敗。', 'error');
    }
  }, [queueSeek, showToast]);

  const scrubToTick = useCallback((tick) => {
    void queueSeek({ tick }, { silent: true });
  }, [queueSeek]);

  const seekToIndex = useCallback(async (index) => {
    try {
      await queueSeek({ index });
    } catch (error) {
      console.error(error);
      showToast('定位失敗。', 'error');
    }
  }, [queueSeek, showToast]);

  const setPlaybackRate = useCallback(async (rate) => {
    try {
      await playbackController.setPlaybackRate(rate);
    } catch (error) {
      console.error(error);
      showToast('播放速度更新失敗。', 'error');
    }
  }, [showToast]);

  const resolveLiveTone = useCallback((current) => {
    const fallbackTone = current.audioConfig?.tone;
    if (current.playbackMode === 'band') {
      const bandEntries = Object.values(current.instrumentConfig?.bandSlots ?? current.instrumentConfig?.band ?? {});
      const hasSolo = bandEntries.some((slot) => slot?.solo && slot?.active !== false);
      const activeSlots = bandEntries.filter((slot) => slot?.active !== false && (!hasSolo || slot?.solo));
      const melodicTones = activeSlots
        .filter((slot) => hasSolo || (slot?.family !== 'drums' && slot?.tone !== 'drums' && slot?.tone !== 'acoustic-drums'))
        .map((slot) => slot?.tone)
        .filter((toneId) => toneId && toneId !== 'midi-original');
      if (melodicTones.length > 0) {
        return Array.from(new Set(melodicTones));
      }
      const anyTones = activeSlots
        .map((slot) => slot?.tone)
        .filter((toneId) => toneId && toneId !== 'midi-original');
      if (anyTones.length > 0) {
        return Array.from(new Set(anyTones));
      }
    } else if (current.playbackMode === 'orchestra') {
      const orchEntries = Object.values(current.instrumentConfig?.orchestra ?? {});
      const hasSolo = orchEntries.some((track) => track?.solo && track?.active !== false);
      const activeTones = orchEntries
        .filter((track) => track?.active !== false && (!hasSolo || track?.solo))
        .map((track) => track?.tone)
        .filter((toneId) => toneId && toneId !== 'midi-original');
      if (activeTones.length > 0) {
        return Array.from(new Set(activeTones));
      }
    }
    return fallbackTone;
  }, []);

  const handleKeyActivate = useCallback((keyK, meta = {}) => {
    const unlockPromise = audioEngine.unlockSync();
    const info = KEY_INFO_MAP[keyK];
    const current = playbackConfigRef.current;
    const globalOffset = Number(current.audioConfig?.globalKeyOffset || 0);
    const keyAccidental = current.accidentals?.[keyK] ? 1 : 0;
    const explicitFrequency = Number(meta?.frequency);
    const frequency = Number.isFinite(explicitFrequency) && explicitFrequency > 0
      ? transposeFrequency(explicitFrequency, globalOffset)
      : (info ? transposeFrequency(info.f, globalOffset + keyAccidental) : null);

    const voiceKey = String(meta?.voiceId || keyK);
    const activeVoice = activeLiveVoicesRef.current.get(voiceKey);
    if (activeVoice?.releaseTimer) {
      window.clearTimeout(activeVoice.releaseTimer);
      activeLiveVoicesRef.current.delete(voiceKey);
      audioEngine.releaseLiveVoice(activeVoice.voice ?? voiceKey, LIVE_NOTE_RELEASE_SEC);
    }

    const resolvedTone = meta?.tone ?? resolveLiveTone(current);
    const resolvedVelocity = Number.isFinite(Number(meta?.velocity))
      ? Math.min(1, Math.max(0.05, Number(meta.velocity)))
      : 0.9;

    const triggerVoice = (releasedBeforeStart = false) => {
      if (!frequency || activeLiveVoicesRef.current.has(voiceKey)) {
        return;
      }

      audioEngine.setReverbEnabled(current.audioConfig?.reverb);
      audioEngine.prepareTone(resolvedTone, {
        sourcePreference: current.audioConfig?.sourcePreference ?? 'auto',
      }).catch((error) => {
        console.warn(`Failed to preload tone "${resolvedTone}".`, error);
      });

      const voice = audioEngine.playLiveNote(frequency, {
        tone: resolvedTone,
        sourcePreference: current.audioConfig?.sourcePreference ?? 'auto',
        outputGain: current.audioConfig?.vol,
        reverb: current.audioConfig?.reverb,
        velocity: resolvedVelocity,
        voiceId: voiceKey,
      });

      if (!voice) {
        return;
      }

      const entry = {
        voice,
        key: keyK,
        voiceKey,
        startedAt: audioEngine.getCurrentTime(),
        releaseTimer: null,
      };
      activeLiveVoicesRef.current.set(voiceKey, entry);

      if (releasedBeforeStart) {
        entry.releaseTimer = window.setTimeout(() => {
          if (activeLiveVoicesRef.current.get(voiceKey) !== entry) {
            return;
          }
          activeLiveVoicesRef.current.delete(voiceKey);
          audioEngine.releaseLiveVoice(entry.voice ?? voiceKey, LIVE_NOTE_RELEASE_SEC);
        }, LIVE_NOTE_MIN_HOLD_SEC * 1000);
      }
    };

    const resolvedMidi = Number.isFinite(Number(meta?.midi))
      ? Math.max(0, Math.min(127, Math.round(Number(meta.midi) + globalOffset)))
      : (frequency ? Math.max(0, Math.min(127, Math.round(69 + 12 * Math.log2(frequency / 440)))) : null);

    // Fire tactile key visual + cosmic starlight synchronously before Web Audio scheduling
    if (keyK || resolvedMidi !== null) {
      onKeyVisualAttack(keyK, {
        source: meta?.source ?? 'manual',
        frequency,
        midi: resolvedMidi,
        velocity: resolvedVelocity,
        tone: resolvedTone,
        ...meta,
      });
    }

    dispatchCosmicNoteEvent({
      key: keyK ?? null,
      midi: resolvedMidi,
      frequency,
      velocity: resolvedVelocity,
      isPercussion: resolvedTone === 'drums' || resolvedTone === 'acoustic-drums',
      tone: resolvedTone,
      source: meta?.source ?? 'manual',
    });

    if (frequency && !activeLiveVoicesRef.current.has(voiceKey)) {
      if (audioEngine.audioContext?.state === 'running') {
        pendingLiveKeysRef.current.delete(voiceKey);
        triggerVoice(false);
      } else {
        const pendingEntry = { released: false };
        pendingLiveKeysRef.current.set(voiceKey, pendingEntry);
        void unlockPromise.then(() => {
          if (pendingLiveKeysRef.current.get(voiceKey) !== pendingEntry) {
            return;
          }
          pendingLiveKeysRef.current.delete(voiceKey);
          triggerVoice(pendingEntry.released);
        });
      }
    }
  }, [onKeyVisualAttack, resolveLiveTone]);

  const handleKeyDeactivate = useCallback((keyK, meta = {}) => {
    const voiceKey = String(meta?.voiceId || keyK);
    const pendingEntry = pendingLiveKeysRef.current.get(voiceKey);
    if (pendingEntry) {
      pendingEntry.released = true;
    }

    const activeVoice = activeLiveVoicesRef.current.get(voiceKey);

    const hasOtherActiveVoiceForKey = (targetKey) => {
      for (const [id, entry] of activeLiveVoicesRef.current.entries()) {
        if (id !== voiceKey && entry?.key === targetKey && !entry?.releaseTimer) {
          return true;
        }
      }
      return false;
    };

    if (!activeVoice) {
      if (keyK && !hasOtherActiveVoiceForKey(keyK)) {
        onKeyVisualRelease(keyK);
      }
      return;
    }

    const now = audioEngine.getCurrentTime();
    const elapsed = Math.max(now - (Number(activeVoice.startedAt) || now), 0);
    const releaseAfterMs = Math.max((LIVE_NOTE_MIN_HOLD_SEC - elapsed) * 1000, 0);

    const release = () => {
      const latestVoice = activeLiveVoicesRef.current.get(voiceKey);
      if (latestVoice !== activeVoice) {
        return;
      }

      activeLiveVoicesRef.current.delete(voiceKey);
      audioEngine.releaseLiveVoice(activeVoice.voice ?? voiceKey, LIVE_NOTE_RELEASE_SEC);
      const targetKey = activeVoice.key ?? keyK;
      if (targetKey && !hasOtherActiveVoiceForKey(targetKey)) {
        onKeyVisualRelease(targetKey);
      }
    };

    if (releaseAfterMs > 0) {
      activeVoice.releaseTimer = window.setTimeout(release, releaseAfterMs);
      return;
    }

    release();
  }, [onKeyVisualRelease]);

  return {
    isPlaying: playbackState.isPlaying,
    isPaused: playbackState.isPaused,
    isBusy: busyState.isBusy,
    busyMessage: busyState.message,
    playbackState,
    progressBarRef,
    isPlayingRef,
    playScoreAction,
    playScoreFromStart: playFromStart,
    playScoreSourceAction,
    pauseScoreAction,
    resumeScoreAction,
    restartScoreAction,
    seekToTime,
    scrubToTime,
    seekToTick,
    scrubToTick,
    seekToIndex,
    setPlaybackRate,
    stopAll,
    handleKeyActivate,
    handleKeyDeactivate,
  };
}
