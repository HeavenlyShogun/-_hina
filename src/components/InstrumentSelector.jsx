import React, { memo, useCallback, useMemo, useRef, useState } from 'react';
import { AudioLines, Drum, Guitar, Headphones, Music2, Piano, RotateCcw, Sparkles, Upload, Volume2, Waves, X } from 'lucide-react';
import { useAudioConfig } from '../contexts/AudioConfigContext';
import {
  AUDIO_ENGINE_MODES,
  AUDIO_SOURCE_CATEGORIES,
  SUPPORTED_TONES,
  getInstrumentDefinition,
  listAvailableInstruments,
} from '../constants/instruments';
import audioEngine, { soundfontNameFromMidiInstrument } from '../services/audioEngine';
import { BAND_PRESETS, BAND_SLOT_FAMILIES, SOLO_PITCH_MODES } from '../utils/scoreModeFilter';

const ICONS = {
  'audio-lines': AudioLines,
  drum: Drum,
  guitar: Guitar,
  music: Music2,
  piano: Piano,
  waves: Waves,
};

const ALL_INSTRUMENTS = listAvailableInstruments('all').map((instrument) => ({
  ...instrument,
  Icon: ICONS[instrument.icon] ?? AudioLines,
  sub: `${instrument.sourceLabel ?? instrument.type} / ${instrument.description}`,
}));

function normalizeToneList(tone) {
  const entries = Array.isArray(tone) ? tone : [tone || 'piano'];
  const allowed = new Set(SUPPORTED_TONES);
  const normalized = entries.filter((entry, index) => allowed.has(entry) && entries.indexOf(entry) === index);
  return normalized.length ? normalized : ['piano'];
}

const PERFORMANCE_MODES = [
  { id: 'solo', label: '獨奏 Solo' },
  { id: 'band', label: '樂團 Band' },
  { id: 'orchestra', label: '管弦樂團 Orchestra' },
];

const BAND_PARTS = [
  { id: 'melody', label: 'Melody 主旋律', sampleSet: 'gm:acoustic_grand_piano', testNote: 'C4' },
  { id: 'chords', label: 'Chords 和弦伴奏', sampleSet: 'gm:electric_guitar_clean', testNote: 'G3' },
  { id: 'bass', label: 'Bass 低音貝斯', sampleSet: 'gm:electric_bass_pick', testNote: 'E2' },
  { id: 'drums', label: 'Drums 爵士鼓組', sampleSet: 'pearl-acoustic-drums', testNote: 'C2' },
];
const BAND_SLOT_LABELS = ['Melody', 'Chords', 'Bass', 'Drums', 'Keys 2', 'Texture', 'Counterline', 'Accent', 'Pulse', 'Pad', 'Arp', 'Low Layer', 'High Layer', 'Percussion 2', 'Support', 'FX'];

function getScoreTracks(score) {
  const tracks = Array.isArray(score?.tracks) ? score.tracks : [];
  const isSlim = score?.version === '3.2-ultra-slim';
  const slimNoteCounts = new Map();
  if (isSlim && Array.isArray(score?.notes)) {
    score.notes.forEach((entry) => {
      const trackIdx = String(Array.isArray(entry) && entry.length >= 5 ? entry[4] ?? 0 : 0);
      slimNoteCounts.set(trackIdx, (slimNoteCounts.get(trackIdx) ?? 0) + 1);
    });
  }

  const entries = tracks.map((track, index) => {
    if (Array.isArray(track)) {
      const [name, channel, instrument, programNumber, instrumentFamily] = track;
      const id = String(index);
      const isPerc = Number(channel) === 9 || Number(channel) === 10 || instrumentFamily === 'drums';
      const soundfont = soundfontNameFromMidiInstrument(instrument, programNumber);
      return {
        id,
        name: name ?? `Track ${index + 1}`,
        channel,
        instrument: instrument ?? (isPerc ? 'Standard Drum Kit' : null),
        programNumber,
        instrumentFamily: instrumentFamily ?? (isPerc ? 'drums' : null),
        midiSampleSet: isPerc ? 'pearl-acoustic-drums' : `gm:${soundfont}`,
        noteCount: slimNoteCounts.get(id) ?? 0,
      };
    }

    const id = String(isSlim ? index : (track?.id || `track-${index + 1}`));
    const channel = track?.channel;
    const isPerc = Number(channel) === 9 || Number(channel) === 10 || track?.instrumentFamily === 'drums';
    const soundfont = soundfontNameFromMidiInstrument(track?.instrument, track?.programNumber);
    const noteCount = Array.isArray(track?.events)
      ? track.events.filter((e) => e?.type !== 'rest' && !e?.isRest).length
      : (slimNoteCounts.get(id) ?? 0);

    return {
      id,
      name: track?.name ?? track?.id ?? `Track ${index + 1}`,
      channel,
      instrument: track?.instrument ?? (isPerc ? 'Standard Drum Kit' : null),
      programNumber: track?.programNumber,
      instrumentFamily: track?.instrumentFamily ?? (isPerc ? 'drums' : null),
      midiSampleSet: isPerc ? 'pearl-acoustic-drums' : `gm:${soundfont}`,
      noteCount,
    };
  });

  if (score?.version === '3.0' && Array.isArray(score.events)) {
    score.events.forEach((event) => {
      const id = String(event?.trackId ?? '0');
      if (!entries.some((track) => track.id === id)) {
        entries.push({
          id,
          name: `Track ${id}`,
          channel: event?.channel,
          instrument: event?.midiInstrument ?? null,
          midiSampleSet: event?.midiSampleSet ?? 'gm:acoustic_grand_piano',
          noteCount: 1,
        });
      }
    });
  }
  return entries;
}

const InstrumentSelector = memo(({
  disabled = false,
  performanceMode = 'solo',
  onPerformanceModeChange,
  score,
  instrumentConfig = { band: {}, orchestra: {} },
  onInstrumentConfigChange,
  onImportOrchestraScore,
}) => {
  const {
    tone,
    setTone,
    vol,
    reverb,
    sourcePreference = 'auto',
    setSourcePreference,
  } = useAudioConfig();
  const selectedTones = useMemo(() => normalizeToneList(tone), [tone]);
  const [isBlendMode, setIsBlendMode] = useState(Array.isArray(tone) && tone.length > 1);
  const [sourceCategoryFilter, setSourceCategoryFilter] = useState('all');
  const savedToneRef = useRef(null);
  const orchestraFileInputRef = useRef(null);
  const orchestraTracks = useMemo(() => getScoreTracks(score), [score]);
  const orchestraSources = Object.values(instrumentConfig?.orchestraSources ?? {});
  const bandCount = Math.max(1, Math.min(16, Number(instrumentConfig?.bandCount) || BAND_PARTS.length));
  const soloPitchMode = instrumentConfig?.soloPitchMode || 'natural';

  const visibleInstruments = useMemo(() => {
    if (sourceCategoryFilter === 'all') return ALL_INSTRUMENTS;
    return ALL_INSTRUMENTS.filter((inst) => inst.sourceCategory === sourceCategoryFilter);
  }, [sourceCategoryFilter]);

  const updateChannelConfig = useCallback((group, channelId, field, value) => {
    onInstrumentConfigChange?.((previous) => ({
      ...previous,
      [group]: {
        ...(previous?.[group] ?? {}),
        [channelId]: {
          ...(previous?.[group]?.[channelId] ?? {}),
          [field]: value,
        },
      },
    }));
  }, [onInstrumentConfigChange]);

  const updateSourceConfig = useCallback((sourceId, field, value) => {
    onInstrumentConfigChange?.((previous) => ({
      ...previous,
      orchestraSources: {
        ...(previous?.orchestraSources ?? {}),
        [sourceId]: {
          ...(previous?.orchestraSources?.[sourceId] ?? {}),
          [field]: value,
        },
      },
    }));
  }, [onInstrumentConfigChange]);

  const removeSource = useCallback((sourceId) => {
    onInstrumentConfigChange?.((previous) => {
      const nextSources = { ...(previous?.orchestraSources ?? {}) };
      delete nextSources[sourceId];
      return { ...previous, orchestraSources: nextSources };
    });
  }, [onInstrumentConfigChange]);

  const handleApplyBandPreset = useCallback((preset) => {
    onInstrumentConfigChange?.((previous) => ({
      ...previous,
      bandCount: preset.bandCount,
      bandSlots: { ...preset.bandSlots },
    }));
  }, [onInstrumentConfigChange]);

  const handleResetBandConfig = useCallback(() => {
    onInstrumentConfigChange?.((previous) => ({
      ...previous,
      bandCount: 4,
      band: {},
      bandSlots: {},
    }));
  }, [onInstrumentConfigChange]);

  const handleResetOrchestraConfig = useCallback(() => {
    onInstrumentConfigChange?.((previous) => {
      const resetSources = {};
      Object.entries(previous?.orchestraSources ?? {}).forEach(([id, src]) => {
        resetSources[id] = { ...src, active: true, solo: false, tone: '', volume: 1 };
      });
      return {
        ...previous,
        orchestra: {},
        orchestraSources: resetSources,
      };
    });
  }, [onInstrumentConfigChange]);

  const handleSetSoloPitchMode = useCallback((nextPitchMode) => {
    onInstrumentConfigChange?.((previous) => ({
      ...previous,
      soloPitchMode: nextPitchMode,
    }));
  }, [onInstrumentConfigChange]);

  const handlePreviewCurrentTone = useCallback((targetTone = tone, options = {}) => {
    void audioEngine.previewTone(targetTone, {
      outputGain: vol,
      reverb,
      sourcePreference,
      ...options,
    });
  }, [reverb, sourcePreference, tone, vol]);

  const renderSourceConfig = (source) => {
    const sourceTracks = getScoreTracks(source.content);
    const isSolo = Boolean(source.solo);
    return (
      <React.Fragment key={source.id}>
        <div className="orchestra-source-row">
          <div className="channel-config-head">
            <label className="channel-config-name" title={source.title}>
              <input
                type="checkbox"
                checked={source.active !== false}
                disabled={disabled}
                onChange={(event) => updateSourceConfig(source.id, 'active', event.target.checked)}
              />
              <span>{source.title}</span>
            </label>
            <button
              type="button"
              className={`channel-solo-btn ${isSolo ? 'active' : ''}`}
              disabled={disabled || source.active === false}
              title="獨奏此匯入譜面 (Solo)"
              onClick={() => updateSourceConfig(source.id, 'solo', !isSolo)}
            >
              S
            </button>
          </div>
          <select
            aria-label={`${source.title} source instrument`}
            disabled={disabled || source.active === false}
            value={source.tone ?? ''}
            onChange={(event) => updateSourceConfig(source.id, 'tone', event.target.value)}
          >
            <option value="">Original / source GM</option>
            {ALL_INSTRUMENTS.map((instrument) => (
              <option key={instrument.id} value={instrument.id}>
                {instrument.label} ({instrument.sourceLabel})
              </option>
            ))}
          </select>
          <label className="channel-volume">
            <span>VOL</span>
            <input
              aria-label={`${source.title} source volume`}
              type="range"
              min="0"
              max="1"
              step="0.05"
              disabled={disabled || source.active === false}
              value={source.volume ?? 1}
              onChange={(event) => updateSourceConfig(source.id, 'volume', Number(event.target.value))}
            />
          </label>
          <button
            type="button"
            className="remove-source-button"
            title="移除匯入譜面"
            disabled={disabled}
            onClick={() => removeSource(source.id)}
          >
            <X size={14} />
          </button>
        </div>
        {sourceTracks.map((track) => renderChannelConfig(
          'orchestra',
          `imported:${source.id}:${track.id}`,
          `${source.title} · ${track.name}`,
          { trackMeta: track },
        ))}
      </React.Fragment>
    );
  };

  const renderChannelConfig = (group, channelId, label, options = {}) => {
    const config = instrumentConfig?.[group]?.[channelId] ?? {};
    const isBandSlot = group === 'bandSlots';
    const defaultFamily = options.defaultFamily ?? 'melody';
    const activeFamily = config.family ?? defaultFamily;
    const isSolo = Boolean(config.solo);
    const trackMeta = options.trackMeta ?? null;
    const subtitle = trackMeta
      ? [
        trackMeta.instrument ? `${trackMeta.instrument}` : null,
        trackMeta.noteCount ? `${trackMeta.noteCount} notes` : null,
      ].filter(Boolean).join(' · ')
      : null;

    const handleAuditionChannel = () => {
      if (config.tone) {
        const def = getInstrumentDefinition(config.tone);
        handlePreviewCurrentTone(config.tone, {
          noteName: def?.defaultTestNote,
          outputGain: (vol ?? 0.65) * (config.volume ?? 1),
        });
        return;
      }
      if (isBandSlot) {
        const partMeta = BAND_PARTS.find((part) => part.id === activeFamily) ?? BAND_PARTS[0];
        handlePreviewCurrentTone('midi-original', {
          sampleSet: partMeta.sampleSet,
          noteName: partMeta.testNote,
          outputGain: (vol ?? 0.65) * (config.volume ?? 1),
        });
        return;
      }
      const sampleSet = trackMeta?.midiSampleSet ?? 'gm:acoustic_grand_piano';
      handlePreviewCurrentTone('midi-original', {
        sampleSet,
        noteName: sampleSet === 'pearl-acoustic-drums' ? 'C2' : 'C4',
        outputGain: (vol ?? 0.65) * (config.volume ?? 1),
      });
    };

    return (
      <div className={`channel-config-row ${isBandSlot ? 'channel-config-row-band' : ''} ${isSolo ? 'is-solo' : ''}`} key={channelId}>
        <div className="channel-config-head">
          <label className="channel-config-name" title={subtitle ? `${label} (${subtitle})` : label}>
            <input
              type="checkbox"
              checked={config.active !== false}
              disabled={disabled}
              onChange={(event) => updateChannelConfig(group, channelId, 'active', event.target.checked)}
            />
            <span className="channel-config-title-wrap">
              <span className="channel-config-title">{label}</span>
              {subtitle ? <span className="channel-config-subtitle">{subtitle}</span> : null}
            </span>
          </label>
          <div className="channel-quick-actions">
            <button
              type="button"
              className={`channel-solo-btn ${isSolo ? 'active' : ''}`}
              disabled={disabled || config.active === false}
              title="獨奏此聲部 (Solo)"
              onClick={() => updateChannelConfig(group, channelId, 'solo', !isSolo)}
            >
              S
            </button>
            <button
              type="button"
              className="channel-preview-btn"
              disabled={disabled || config.active === false}
              title="試聽此聲部音色"
              onClick={handleAuditionChannel}
            >
              <Volume2 size={11} />
            </button>
          </div>
        </div>
        {isBandSlot ? (
          <select
            aria-label={`${label} role`}
            disabled={disabled || config.active === false}
            value={activeFamily}
            onChange={(event) => updateChannelConfig(group, channelId, 'family', event.target.value)}
            title="分配樂團聲部角色 (Part Family)"
          >
            {BAND_PARTS.map((part) => (
              <option key={part.id} value={part.id}>{part.label}</option>
            ))}
          </select>
        ) : null}
        <select
          aria-label={`${label} instrument`}
          disabled={disabled || config.active === false}
          value={config.tone ?? ''}
          onChange={(event) => updateChannelConfig(group, channelId, 'tone', event.target.value)}
        >
          <option value="">Default / source GM</option>
          {ALL_INSTRUMENTS.map((instrument) => (
            <option key={instrument.id} value={instrument.id}>
              {instrument.label} ({instrument.sourceLabel})
            </option>
          ))}
        </select>
        <label className="channel-volume">
          <span>VOL</span>
          <input
            aria-label={`${label} volume`}
            type="range"
            min="0"
            max="1"
            step="0.05"
            disabled={disabled || config.active === false}
            value={config.volume ?? 1}
            onChange={(event) => updateChannelConfig(group, channelId, 'volume', Number(event.target.value))}
          />
        </label>
      </div>
    );
  };

  const handlePerformanceModeChange = useCallback((nextMode) => {
    if (nextMode === performanceMode) return;

    if (nextMode === 'orchestra') {
      savedToneRef.current = tone;
      setTone('midi-original');
      setIsBlendMode(false);
    } else if (performanceMode === 'orchestra') {
      const restoredTones = normalizeToneList(savedToneRef.current ?? 'piano');
      setTone(nextMode === 'band' ? restoredTones : restoredTones[0]);
      setIsBlendMode(nextMode === 'band');
    } else if (nextMode === 'band') {
      setTone(normalizeToneList(tone));
      setIsBlendMode(true);
    } else {
      setTone(normalizeToneList(tone)[0]);
      setIsBlendMode(false);
    }

    onPerformanceModeChange?.(nextMode);
  }, [onPerformanceModeChange, performanceMode, setTone, tone]);

  const handleSelectTone = useCallback((id) => {
    if (!isBlendMode) {
      setTone(id);
      return;
    }

    setTone((currentTone) => {
      const current = normalizeToneList(currentTone);
      const exists = current.includes(id);
      const next = exists
        ? current.filter((entry) => entry !== id)
        : [...current, id];

      return next.length ? next : id;
    });
  }, [isBlendMode, setTone]);

  const handleToggleBlendMode = useCallback((event) => {
    const enabled = event.target.checked;
    setIsBlendMode(enabled);
    if (!enabled) {
      setTone((currentTone) => normalizeToneList(currentTone)[0] ?? 'piano');
    } else {
      setTone((currentTone) => normalizeToneList(currentTone));
    }
  }, [setTone]);

  return (
    <div className="instrument-selector-wrap">
      <div className="instrument-toolbar">
        <div className="performance-modes" role="group" aria-label="演奏模式">
          {PERFORMANCE_MODES.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              aria-pressed={performanceMode === id}
              disabled={disabled}
              onClick={() => handlePerformanceModeChange(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="audio-source-engine-group" role="group" aria-label="音源引擎模式">
          {AUDIO_ENGINE_MODES.map((engineMode) => (
            <button
              key={engineMode.id}
              type="button"
              className="engine-mode-btn"
              aria-pressed={sourcePreference === engineMode.id}
              disabled={disabled}
              title={engineMode.description}
              onClick={() => setSourcePreference?.(engineMode.id)}
            >
              {engineMode.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          className="audition-tone-button"
          disabled={disabled}
          title="試聽目前選擇的音源音色"
          onClick={() => handlePreviewCurrentTone(performanceMode === 'solo' ? selectedTones : 'piano')}
        >
          <Headphones size={13} />
          <span>試聽音源</span>
        </button>

        {performanceMode === 'solo' || performanceMode === 'band' ? (
          <label className="blend-toggle" title="允許同時選取多種音色疊加合成">
            <input type="checkbox" checked={isBlendMode} disabled={disabled} onChange={handleToggleBlendMode} />
            <span className="blend-toggle-track" aria-hidden="true" />
            <span>Blend</span>
            <span className="blend-sublabel">/ 合成</span>
          </label>
        ) : null}
      </div>

      {performanceMode === 'solo' ? (
        <div className="solo-subtoolbar">
          <div className="source-category-tabs" role="group" aria-label="音源分類篩選">
            {AUDIO_SOURCE_CATEGORIES.map((category) => (
              <button
                key={category.id}
                type="button"
                aria-pressed={sourceCategoryFilter === category.id}
                disabled={disabled}
                onClick={() => setSourceCategoryFilter(category.id)}
              >
                {category.label}
              </button>
            ))}
          </div>
          <label className="solo-pitch-select-wrap" title="獨奏模式音域與升降音處理方式">
            <span>音高映射</span>
            <select
              aria-label="獨奏音高映射模式"
              disabled={disabled}
              value={soloPitchMode}
              onChange={(event) => handleSetSoloPitchMode(event.target.value)}
            >
              {SOLO_PITCH_MODES.map((modeOption) => (
                <option key={modeOption.id} value={modeOption.id}>
                  {modeOption.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      ) : null}

      {performanceMode === 'band' ? (
        <div className="channel-config-list" aria-label="Band instrument channels">
          <div className="channel-count">
            <span>
              Active instruments: {Array.from({ length: bandCount }, (_, index) => instrumentConfig?.bandSlots?.[`slot-${index + 1}`]?.active !== false).filter(Boolean).length} / {bandCount}
            </span>
            <label className="channel-count-control">
              聲部數量
              <input
                type="number"
                min="1"
                max="16"
                value={bandCount}
                disabled={disabled}
                onChange={(event) => onInstrumentConfigChange?.((previous) => ({
                  ...previous,
                  bandCount: Math.max(1, Math.min(16, Number(event.target.value) || 1)),
                }))}
              />
            </label>
            <div className="band-preset-bar">
              {BAND_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className="band-preset-btn"
                  disabled={disabled}
                  onClick={() => handleApplyBandPreset(preset)}
                >
                  <Sparkles size={11} />
                  <span>{preset.label}</span>
                </button>
              ))}
              <button
                type="button"
                className="band-preset-btn reset"
                disabled={disabled}
                onClick={handleResetBandConfig}
                title="重設樂團聲部配置"
              >
                <RotateCcw size={11} />
                <span>重設</span>
              </button>
            </div>
          </div>
          {Array.from({ length: bandCount }, (_, index) => {
            const slotId = `slot-${index + 1}`;
            const defaultFamily = BAND_SLOT_FAMILIES[index] ?? 'melody';
            const fallbackPart = BAND_PARTS[index] ?? BAND_PARTS[0];
            return renderChannelConfig(
              'bandSlots',
              slotId,
              BAND_SLOT_LABELS[index] ?? fallbackPart.label,
              { defaultFamily },
            );
          })}
        </div>
      ) : null}

      {performanceMode === 'orchestra' ? (
        <div className="channel-config-list" aria-label="Orchestra track instruments">
          <div className="source-import-toolbar">
            <button
              type="button"
              className="source-import-button"
              disabled={disabled}
              onClick={() => orchestraFileInputRef.current?.click()}
            >
              <Upload size={14} /> 匯入另一份多軌譜面
            </button>
            <button
              type="button"
              className="band-preset-btn reset"
              disabled={disabled}
              onClick={handleResetOrchestraConfig}
              title="恢復所有軌道為預設原始樂器與音量"
            >
              <RotateCcw size={12} /> 全部啟用 / 重設軌道
            </button>
            <input
              ref={orchestraFileInputRef}
              type="file"
              accept=".json,.mid,.midi,.xml,.musicxml,.mxl"
              hidden
              onChange={(event) => {
                const [file] = event.target.files ?? [];
                onImportOrchestraScore?.(file);
                event.target.value = '';
              }}
            />
          </div>
          {orchestraSources.length ? (
            <div className="orchestra-source-list">{orchestraSources.map(renderSourceConfig)}</div>
          ) : null}
          <div className="channel-count">
            Active tracks: {orchestraTracks.filter((track) => instrumentConfig?.orchestra?.[track.id]?.active !== false).length + orchestraSources.filter((source) => source.active !== false).length} / {orchestraTracks.length + orchestraSources.length}
          </div>
          {orchestraTracks.length
            ? orchestraTracks.map((track) => renderChannelConfig(
              'orchestra',
              track.id,
              `${track.name}${track.channel == null ? '' : ` · CH ${Number(track.channel) + 1}`}`,
              { trackMeta: track },
            ))
            : <p className="orchestra-mode-note">Load a multi-track MIDI score to configure instruments per track.</p>}
        </div>
      ) : null}

      {performanceMode === 'orchestra' ? <p className="orchestra-mode-note">依 MIDI 軌道原始樂器演奏</p> : null}

      {performanceMode === 'solo' ? (
        <div className="instrument-selector">
          {visibleInstruments.map(({ id, label, Icon, sub, sourceLabel }) => {
            const active = selectedTones.includes(id);

            return (
              <button
                key={id}
                type="button"
                disabled={disabled}
                className={`instrument-btn ${active ? 'active' : ''}`}
                onClick={() => handleSelectTone(id)}
                aria-pressed={active}
                title={sub}
              >
                <span className="instrument-icon">
                  <Icon size={18} strokeWidth={2.2} />
                </span>
                <span className="instrument-label">{label}</span>
                {sourceLabel ? <span className="instrument-source-badge">{sourceLabel}</span> : null}
              </button>
            );
          })}
        </div>
      ) : null}

      <style>{`
        .instrument-selector-wrap {
          position: relative;
          z-index: 30;
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 8px;
        }
        .instrument-toolbar {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 8px;
          width: min(100%, 980px);
          justify-content: flex-end;
          padding: 0 16px;
        }
        .performance-modes {
          display: inline-flex;
          gap: 3px;
          margin-right: auto;
          padding: 3px;
          border: 1px solid rgba(219,234,254,0.18);
          border-radius: 12px;
          background: rgba(5, 8, 28, 0.7);
        }
        .performance-modes button {
          min-height: 30px;
          border: 0;
          border-radius: 8px;
          background: transparent;
          padding: 0 12px;
          color: rgba(219,234,254,0.65);
          font-size: 10px;
          font-weight: 800;
          cursor: pointer;
        }
        .performance-modes button[aria-pressed="true"] {
          background: rgba(45, 212, 191, 0.22);
          color: #ccfbf1;
        }
        .performance-modes button:disabled {
          cursor: wait;
          opacity: 0.55;
        }
        .audio-source-engine-group {
          display: inline-flex;
          gap: 2px;
          padding: 3px;
          border: 1px solid rgba(219,234,254,0.16);
          border-radius: 11px;
          background: rgba(5, 8, 28, 0.65);
        }
        .engine-mode-btn {
          min-height: 26px;
          border: 0;
          border-radius: 7px;
          background: transparent;
          padding: 0 9px;
          color: rgba(219,234,254,0.62);
          font-size: 10px;
          font-weight: 800;
          cursor: pointer;
        }
        .engine-mode-btn[aria-pressed="true"] {
          background: rgba(56, 189, 248, 0.22);
          color: #e0f2fe;
        }
        .engine-mode-btn:disabled {
          cursor: wait;
          opacity: 0.55;
        }
        .audition-tone-button {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          min-height: 32px;
          border: 1px solid rgba(250, 204, 21, 0.35);
          border-radius: 999px;
          background: rgba(250, 204, 21, 0.12);
          padding: 0 11px;
          color: #fef08a;
          font-size: 10px;
          font-weight: 800;
          cursor: pointer;
        }
        .audition-tone-button:hover:not(:disabled) {
          background: rgba(250, 204, 21, 0.22);
        }
        .audition-tone-button:disabled {
          cursor: wait;
          opacity: 0.55;
        }
        .solo-subtoolbar {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          width: min(100%, 980px);
          padding: 0 16px;
        }
        .source-category-tabs {
          display: inline-flex;
          flex-wrap: wrap;
          gap: 4px;
          padding: 3px;
          border: 1px solid rgba(219,234,254,0.14);
          border-radius: 10px;
          background: rgba(5, 8, 28, 0.52);
        }
        .source-category-tabs button {
          min-height: 24px;
          border: 0;
          border-radius: 7px;
          background: transparent;
          padding: 0 9px;
          color: rgba(219,234,254,0.62);
          font-size: 10px;
          font-weight: 800;
          cursor: pointer;
        }
        .source-category-tabs button[aria-pressed="true"] {
          background: rgba(250, 204, 21, 0.2);
          color: #fef3c7;
        }
        .solo-pitch-select-wrap {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          color: rgba(219,234,254,0.75);
          font-size: 10px;
          font-weight: 800;
        }
        .solo-pitch-select-wrap select {
          min-height: 26px;
          border: 1px solid rgba(219,234,254,0.2);
          border-radius: 8px;
          background: #10152e;
          padding: 0 8px;
          color: #e0f2fe;
          font-size: 10px;
          font-weight: 700;
        }
        .orchestra-mode-note {
          margin: 0;
          padding: 8px 12px 0;
          color: rgba(219,234,254,0.72);
          font-size: 11px;
        }
        .channel-config-list {
          display: grid;
          width: min(100%, 980px);
          grid-template-columns: repeat(auto-fit, minmax(min(100%, 360px), 1fr));
          gap: 8px;
          padding: 4px 16px;
        }
        .channel-config-row {
          display: grid;
          grid-template-columns: minmax(110px, 1.15fr) minmax(130px, 1.2fr) minmax(84px, 0.8fr);
          align-items: center;
          gap: 8px;
          min-width: 0;
          padding: 8px 10px;
          border: 1px solid rgba(219,234,254,0.14);
          border-radius: 12px;
          background: rgba(5, 8, 28, 0.58);
          color: rgba(219,234,254,0.78);
        }
        .channel-config-row.channel-config-row-band {
          grid-template-columns: minmax(105px, 1fr) minmax(105px, 0.95fr) minmax(125px, 1.15fr) minmax(78px, 0.75fr);
        }
        .channel-config-row.is-solo {
          border-color: rgba(250, 204, 21, 0.55);
          box-shadow: 0 0 18px rgba(250, 204, 21, 0.14);
        }
        .channel-config-head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 6px;
          min-width: 0;
        }
        .channel-config-name {
          display: flex;
          align-items: center;
          gap: 7px;
          min-width: 0;
          overflow: hidden;
          font-size: 10px;
          font-weight: 900;
          letter-spacing: 0.06em;
        }
        .channel-config-title-wrap {
          display: flex;
          flex-direction: column;
          min-width: 0;
          overflow: hidden;
        }
        .channel-config-title {
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          text-transform: uppercase;
        }
        .channel-config-subtitle {
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          font-size: 8px;
          font-weight: 700;
          color: rgba(148, 163, 184, 0.9);
          letter-spacing: 0.02em;
        }
        .channel-config-name input { accent-color: #2dd4bf; }
        .channel-quick-actions {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          flex-shrink: 0;
        }
        .channel-solo-btn,
        .channel-preview-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 22px;
          height: 22px;
          border: 1px solid rgba(219,234,254,0.2);
          border-radius: 6px;
          background: rgba(15, 23, 42, 0.75);
          color: rgba(219,234,254,0.75);
          font-size: 9px;
          font-weight: 900;
          cursor: pointer;
        }
        .channel-solo-btn.active {
          border-color: rgba(250, 204, 21, 0.75);
          background: rgba(250, 204, 21, 0.25);
          color: #fef08a;
        }
        .channel-preview-btn:hover:not(:disabled),
        .channel-solo-btn:hover:not(:disabled) {
          border-color: rgba(45, 212, 191, 0.5);
          color: #ccfbf1;
        }
        .channel-count {
          grid-column: 1 / -1;
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 10px;
          padding: 2px 3px;
          color: rgba(153,246,228,0.8);
          font-size: 9px;
          font-weight: 900;
          letter-spacing: 0.14em;
          text-transform: uppercase;
        }
        .channel-count-control {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          text-transform: none;
          letter-spacing: 0;
        }
        .channel-count-control input {
          width: 48px;
          min-height: 24px;
          border: 1px solid rgba(219,234,254,0.2);
          border-radius: 7px;
          background: #10152e;
          padding: 0 5px;
          color: #e0f2fe;
          font-size: 10px;
        }
        .band-preset-bar {
          display: inline-flex;
          flex-wrap: wrap;
          gap: 6px;
          margin-left: auto;
          text-transform: none;
          letter-spacing: 0;
        }
        .band-preset-btn {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          min-height: 24px;
          border: 1px solid rgba(45, 212, 191, 0.3);
          border-radius: 7px;
          background: rgba(45, 212, 191, 0.1);
          padding: 0 8px;
          color: #ccfbf1;
          font-size: 10px;
          font-weight: 800;
          cursor: pointer;
        }
        .band-preset-btn.reset {
          border-color: rgba(219, 234, 254, 0.22);
          background: rgba(15, 23, 42, 0.65);
          color: rgba(219, 234, 254, 0.8);
        }
        .band-preset-btn:disabled { cursor: wait; opacity: 0.55; }
        .source-import-toolbar {
          grid-column: 1 / -1;
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 8px;
          justify-content: flex-start;
        }
        .source-import-button {
          display: inline-flex;
          align-items: center;
          gap: 7px;
          min-height: 30px;
          border: 1px solid rgba(45,212,191,0.35);
          border-radius: 8px;
          background: rgba(45,212,191,0.12);
          padding: 0 10px;
          color: #ccfbf1;
          font-size: 10px;
          font-weight: 800;
          cursor: pointer;
        }
        .source-import-button:disabled { cursor: wait; opacity: 0.55; }
        .orchestra-source-list {
          display: grid;
          grid-column: 1 / -1;
          gap: 8px;
        }
        .orchestra-source-row {
          display: grid;
          grid-template-columns: minmax(110px, 1.1fr) minmax(130px, 1.2fr) minmax(90px, 0.9fr) 28px;
          align-items: center;
          gap: 10px;
          min-width: 0;
          padding: 8px 10px;
          border: 1px solid rgba(45,212,191,0.2);
          border-radius: 12px;
          background: rgba(5, 8, 28, 0.48);
        }
        .remove-source-button {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 28px;
          height: 28px;
          border: 1px solid rgba(251,113,133,0.3);
          border-radius: 7px;
          background: rgba(251,113,133,0.1);
          color: #fecdd3;
          cursor: pointer;
        }
        .remove-source-button:disabled { cursor: wait; opacity: 0.55; }
        .channel-config-row select,
        .orchestra-source-row select {
          min-width: 0;
          min-height: 30px;
          border: 1px solid rgba(219,234,254,0.2);
          border-radius: 8px;
          background: #10152e;
          padding: 0 7px;
          color: #e0f2fe;
          font-size: 10px;
        }
        .channel-volume {
          display: flex;
          align-items: center;
          gap: 6px;
          font-size: 8px;
          font-weight: 900;
          letter-spacing: 0.12em;
        }
        .channel-volume input { width: 100%; min-width: 32px; accent-color: #2dd4bf; }
        .blend-toggle {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          min-height: 34px;
          border: 1px solid rgba(219,234,254,0.18);
          border-radius: 999px;
          background: rgba(5, 8, 28, 0.7);
          padding: 5px 10px;
          color: rgba(219,234,254,0.82);
          font-size: 10px;
          font-weight: 900;
          letter-spacing: 0.14em;
          text-transform: uppercase;
          cursor: pointer;
        }
        .blend-sublabel {
          font-size: 9px;
          opacity: 0.72;
        }
        .blend-toggle input {
          position: absolute;
          opacity: 0;
          pointer-events: none;
        }
        .blend-toggle:has(input:disabled) {
          cursor: wait;
          opacity: 0.55;
        }
        .blend-toggle-track {
          position: relative;
          width: 34px;
          height: 18px;
          border-radius: 999px;
          background: rgba(15,23,42,0.86);
          box-shadow: inset 0 0 0 1px rgba(219,234,254,0.2);
        }
        .blend-toggle-track::after {
          content: '';
          position: absolute;
          left: 3px;
          top: 3px;
          width: 12px;
          height: 12px;
          border-radius: 999px;
          background: rgba(226,232,240,0.92);
          transition: transform 160ms ease, background 160ms ease;
        }
        .blend-toggle input:checked + .blend-toggle-track {
          background: rgba(45, 212, 191, 0.32);
        }
        .blend-toggle input:checked + .blend-toggle-track::after {
          transform: translateX(16px);
          background: #fef3c7;
        }
        .instrument-selector {
          display: flex;
          gap: 10px;
          justify-content: center;
          padding: 4px 16px 0;
          flex-wrap: wrap;
          position: relative;
        }
        .instrument-btn {
          position: relative;
          overflow: hidden;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 4px;
          padding: 8px 14px;
          border-radius: 18px;
          border: 1px solid rgba(219,234,254,0.18);
          background:
            radial-gradient(circle at 50% 0%, rgba(125,211,252,0.1), transparent 48%),
            linear-gradient(180deg, rgba(226,232,255,0.08), rgba(196,181,253,0.025)),
            rgba(5, 8, 28, 0.76);
          color: rgba(219,234,254,0.7);
          cursor: pointer;
          transition: transform 160ms ease, border-color 180ms ease, color 180ms ease, box-shadow 180ms ease, background 180ms ease;
          font-family: inherit;
          min-width: 78px;
          min-height: 60px;
          box-shadow:
            inset 0 1px 0 rgba(255,255,255,0.08),
            0 14px 34px rgba(0,0,0,0.26),
            0 0 18px rgba(99,102,241,0.08);
          backdrop-filter: blur(14px);
        }
        .instrument-btn:disabled {
          cursor: wait;
          opacity: 0.55;
          transform: none;
        }
        .instrument-btn::before {
          content: '';
          position: absolute;
          inset: -45% -20%;
          background: linear-gradient(120deg, transparent 35%, rgba(255,255,255,0.2), transparent 65%);
          opacity: 0;
          transform: translateX(-32%);
          transition: opacity 180ms ease, transform 420ms ease;
          pointer-events: none;
        }
        .instrument-btn:hover {
          transform: translateY(-2px);
          background:
            radial-gradient(circle at 50% 0%, rgba(250,204,21,0.12), transparent 48%),
            linear-gradient(180deg, rgba(255,255,255,0.11), rgba(196,181,253,0.04)),
            rgba(8, 12, 34, 0.88);
          color: rgba(255,255,255,0.92);
          border-color: rgba(253,224,171,0.34);
          box-shadow:
            inset 0 1px 0 rgba(255,255,255,0.12),
            0 18px 38px rgba(0,0,0,0.3),
            0 0 24px rgba(250,204,21,0.12);
        }
        .instrument-btn:hover::before {
          opacity: 1;
          transform: translateX(32%);
        }
        .instrument-btn.active {
          background:
            radial-gradient(circle at 50% 0%, rgba(253,224,171,0.26), transparent 52%),
            linear-gradient(180deg, rgba(125,211,252,0.18), rgba(196,181,253,0.12)),
            rgba(6, 10, 30, 0.88);
          border-color: rgba(253,224,171,0.58);
          color: #fef3c7;
          box-shadow:
            inset 0 1px 0 rgba(255,255,255,0.14),
            0 18px 42px rgba(0,0,0,0.28),
            0 0 28px rgba(191,219,254,0.16),
            0 0 18px rgba(250,204,21,0.14);
        }
        .instrument-icon {
          display: flex;
          align-items: center;
          justify-content: center;
          line-height: 1;
          transition: transform 180ms ease, filter 180ms ease;
        }
        .instrument-btn:hover .instrument-icon,
        .instrument-btn.active .instrument-icon {
          transform: scale(1.12);
          filter: drop-shadow(0 0 10px currentColor);
        }
        .instrument-label {
          font-size: 11px;
          font-weight: 800;
          letter-spacing: 0.08em;
          white-space: nowrap;
        }
        .instrument-source-badge {
          font-size: 8px;
          font-weight: 700;
          letter-spacing: 0.04em;
          color: rgba(186, 230, 253, 0.72);
          white-space: nowrap;
        }
        .instrument-btn.active .instrument-source-badge {
          color: rgba(254, 240, 138, 0.88);
        }
      `}</style>
    </div>
  );
});

InstrumentSelector.displayName = 'InstrumentSelector';

export default InstrumentSelector;
