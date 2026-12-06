import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_SCORE_PARAMS, normalizeToneSelection } from '../constants/music';

const AudioConfigContext = createContext(null);

const DEFAULT_AUDIO_CONFIG = {
  vol: 0.6,
  tone: DEFAULT_SCORE_PARAMS.tone,
  reverb: DEFAULT_SCORE_PARAMS.reverb,
  globalKeyOffset: DEFAULT_SCORE_PARAMS.globalKeyOffset,
  scaleMode: DEFAULT_SCORE_PARAMS.scaleMode,
  sourcePreference: 'auto',
};
const AUDIO_CONFIG_STORAGE_KEY = 'universe-rhythm-recorder-audio@2';
const LEGACY_AUDIO_CONFIG_KEYS = [
  'hina-audio-config@2',
  'hina-audio-config',
  'hina-audio-settings',
  'universal-rhythm-recorder-audio',
];

function resolveNextValue(nextValue, currentValue) {
  return typeof nextValue === 'function' ? nextValue(currentValue) : nextValue;
}

function normalizeVolume(value, fallback = DEFAULT_AUDIO_CONFIG.vol) {
  if (value === null || value === undefined || value === '') {
    return fallback;
  }
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return fallback;
  }
  return Math.min(1, Math.max(0, numeric));
}

function readStoredAudioConfig() {
  if (typeof window === 'undefined') {
    return {};
  }

  try {
    LEGACY_AUDIO_CONFIG_KEYS.forEach((key) => window.localStorage.removeItem(key));
    const stored = JSON.parse(window.localStorage.getItem(AUDIO_CONFIG_STORAGE_KEY) || '{}');
    return stored && typeof stored === 'object'
      ? {
        ...(stored.vol === undefined ? {} : { vol: normalizeVolume(stored.vol) }),
        ...(stored.tone === undefined ? {} : { tone: normalizeToneSelection(stored.tone) }),
        ...(stored.reverb === undefined ? {} : { reverb: stored.reverb }),
        ...(stored.globalKeyOffset === undefined ? {} : { globalKeyOffset: stored.globalKeyOffset }),
        ...(stored.scaleMode === undefined ? {} : { scaleMode: stored.scaleMode }),
        ...(stored.sourcePreference === undefined ? {} : { sourcePreference: stored.sourcePreference }),
      }
      : {};
  } catch {
    return {};
  }
}

function writeStoredAudioConfig(config) {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    window.localStorage.setItem(AUDIO_CONFIG_STORAGE_KEY, JSON.stringify({
      vol: config.vol,
      tone: config.tone,
      reverb: config.reverb,
      globalKeyOffset: config.globalKeyOffset,
      scaleMode: config.scaleMode,
      sourcePreference: config.sourcePreference,
    }));
  } catch {}
}

export function AudioConfigProvider({
  initialConfig = {},
  onConfigChange,
  children,
}) {
  const onConfigChangeRef = useRef(onConfigChange);
  const [config, setConfig] = useState(() => {
    const storedConfig = readStoredAudioConfig();

    return {
      ...DEFAULT_AUDIO_CONFIG,
      ...initialConfig,
      ...storedConfig,
      tone: normalizeToneSelection(storedConfig.tone ?? initialConfig.tone ?? DEFAULT_AUDIO_CONFIG.tone),
    };
  });

  useEffect(() => {
    onConfigChangeRef.current = onConfigChange;
  }, [onConfigChange]);

  useEffect(() => {
    setConfig((prev) => ({
      ...prev,
      ...(initialConfig.vol === undefined ? {} : { vol: initialConfig.vol }),
      ...(initialConfig.reverb === undefined ? {} : { reverb: initialConfig.reverb }),
      ...(initialConfig.globalKeyOffset === undefined ? {} : { globalKeyOffset: initialConfig.globalKeyOffset }),
      ...(initialConfig.scaleMode === undefined ? {} : { scaleMode: initialConfig.scaleMode }),
      ...(initialConfig.sourcePreference === undefined ? {} : { sourcePreference: initialConfig.sourcePreference }),
    }));
  }, [
    initialConfig.globalKeyOffset,
    initialConfig.reverb,
    initialConfig.scaleMode,
    initialConfig.sourcePreference,
    initialConfig.vol,
  ]);

  useEffect(() => {
    writeStoredAudioConfig(config);
  }, [config]);

  const configRef = useRef(config);
  useEffect(() => {
    configRef.current = config;
  }, [config]);

  const updateConfig = useCallback((updater, options = {}) => {
    const prev = configRef.current;
    const patch = typeof updater === 'function' ? updater(prev) : updater;
    const next = { ...prev, ...patch };
    configRef.current = next;
    setConfig(next);

    if (!options.silent && onConfigChangeRef.current) {
      onConfigChangeRef.current(patch, next);
    }
  }, []);

  const setVol = useCallback((nextValue) => {
    updateConfig((prev) => ({ vol: normalizeVolume(resolveNextValue(nextValue, prev.vol), prev.vol) }));
  }, [updateConfig]);

  const setTone = useCallback((nextValue) => {
    updateConfig((prev) => ({ tone: normalizeToneSelection(resolveNextValue(nextValue, prev.tone)) }));
  }, [updateConfig]);

  const setReverb = useCallback((nextValue) => {
    updateConfig((prev) => ({ reverb: resolveNextValue(nextValue, prev.reverb) }));
  }, [updateConfig]);

  const onToggleReverb = useCallback(() => {
    updateConfig((prev) => ({ reverb: !prev.reverb }));
  }, [updateConfig]);

  const setGlobalKeyOffset = useCallback((nextValue) => {
    updateConfig((prev) => ({
      globalKeyOffset: resolveNextValue(nextValue, prev.globalKeyOffset),
    }));
  }, [updateConfig]);

  const setScaleMode = useCallback((nextValue) => {
    updateConfig((prev) => ({ scaleMode: resolveNextValue(nextValue, prev.scaleMode) }));
  }, [updateConfig]);

  const setSourcePreference = useCallback((nextValue) => {
    updateConfig((prev) => {
      const resolved = resolveNextValue(nextValue, prev.sourcePreference);
      const valid = ['auto', 'sampled', 'synthesized'].includes(resolved) ? resolved : 'auto';
      return { sourcePreference: valid };
    });
  }, [updateConfig]);

  const value = useMemo(() => ({
    ...config,
    setVol,
    setTone,
    setReverb,
    onToggleReverb,
    setGlobalKeyOffset,
    setScaleMode,
    setSourcePreference,
    renderConfig: {
      tone: config.tone,
      outputGain: config.vol,
      reverbAmount: config.reverb ? 0.45 : 0,
      sourcePreference: config.sourcePreference,
    },
  }), [
    config,
    onToggleReverb,
    setGlobalKeyOffset,
    setReverb,
    setScaleMode,
    setSourcePreference,
    setTone,
    setVol,
  ]);

  return (
    <AudioConfigContext.Provider value={value}>
      {children}
    </AudioConfigContext.Provider>
  );
}

export function useAudioConfig() {
  const context = useContext(AudioConfigContext);

  if (!context) {
    throw new Error('useAudioConfig must be used within an AudioConfigProvider.');
  }

  return context;
}

export default AudioConfigContext;
