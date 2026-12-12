import React, { memo, useCallback, useMemo, useState } from 'react';
import { AudioLines, Drum, Guitar, Headphones, Music2, Piano, RotateCcw, Sparkles, Volume2, Waves } from 'lucide-react';
import { useAudioConfig } from '../contexts/AudioConfigContext';
import {
  AUDIO_SOURCE_CATEGORIES,
  SUPPORTED_TONES,
  getInstrumentDefinition,
  listAvailableInstruments,
} from '../constants/instruments';
import audioEngine from '../services/audioEngine';
import {
  BAND_FIXED_SLOT_COUNT,
  BAND_PRESETS,
  BAND_SLOT_FAMILIES,
  SOLO_PITCH_MODES,
} from '../utils/scoreModeFilter';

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
  { id: 'band', label: '樂團 Band (5 槽位)' },
];

const BAND_PARTS = [
  { id: 'melody', label: 'Melody 主旋律', tone: 'piano', sampleSet: 'piano', testNote: 'C4' },
  { id: 'chords', label: 'Chords 和弦伴奏', tone: 'acoustic-guitar', sampleSet: 'guitar-acoustic', testNote: 'G3' },
  { id: 'bass', label: 'Bass 低音貝斯', tone: 'bass', sampleSet: 'gm:electric_bass_finger', testNote: 'E2' },
  { id: 'drums', label: 'Drums 爵士鼓組', tone: 'drums', sampleSet: 'pearl-acoustic-drums', testNote: 'C2' },
];

const FIXED_BAND_SLOT_LABELS = ['Slot 1 · Melody', 'Slot 2 · Chords', 'Slot 3 · Bass', 'Slot 4 · Drums', 'Slot 5 · Harmony'];

const InstrumentSelector = memo(({
  disabled = false,
  performanceMode = 'solo',
  onPerformanceModeChange,
  instrumentConfig = { band: {}, bandSlots: {} },
  onInstrumentConfigChange,
}) => {
  const {
    tone,
    setTone,
    vol,
    reverb,
    sourcePreference = 'auto',
  } = useAudioConfig();
  const activeMode = performanceMode === 'band' ? 'band' : 'solo';
  const selectedTones = useMemo(() => normalizeToneList(tone), [tone]);
  const [isBlendMode, setIsBlendMode] = useState(Array.isArray(tone) && tone.length > 1);
  const [sourceCategoryFilter, setSourceCategoryFilter] = useState('all');
  const soloPitchMode = instrumentConfig?.soloPitchMode || 'chromatic';

  const categoryCounts = useMemo(() => {
    const counts = { all: ALL_INSTRUMENTS.length };
    AUDIO_SOURCE_CATEGORIES.forEach((cat) => {
      if (cat.id === 'all') return;
      counts[cat.id] = ALL_INSTRUMENTS.filter(
        (inst) => inst.sourceCategory === cat.id || inst.instrumentFamily === cat.id,
      ).length;
    });
    return counts;
  }, []);

  const visibleInstruments = useMemo(() => {
    if (sourceCategoryFilter === 'all') return ALL_INSTRUMENTS;
    return ALL_INSTRUMENTS.filter(
      (inst) => inst.sourceCategory === sourceCategoryFilter || inst.instrumentFamily === sourceCategoryFilter,
    );
  }, [sourceCategoryFilter]);

  const updateChannelConfig = useCallback((group, channelId, field, value) => {
    onInstrumentConfigChange?.((previous) => ({
      ...previous,
      bandCount: BAND_FIXED_SLOT_COUNT,
      [group]: {
        ...(previous?.[group] ?? {}),
        [channelId]: {
          ...(previous?.[group]?.[channelId] ?? {}),
          [field]: value,
        },
      },
    }));
  }, [onInstrumentConfigChange]);

  const handleApplyBandPreset = useCallback((preset) => {
    onInstrumentConfigChange?.((previous) => ({
      ...previous,
      bandCount: BAND_FIXED_SLOT_COUNT,
      bandSlots: { ...preset.bandSlots },
    }));
  }, [onInstrumentConfigChange]);

  const handleResetBandConfig = useCallback(() => {
    onInstrumentConfigChange?.((previous) => ({
      ...previous,
      bandCount: BAND_FIXED_SLOT_COUNT,
      band: {},
      bandSlots: {},
    }));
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

  const renderBandSlotRow = (slotIndex) => {
    const channelId = `slot-${slotIndex + 1}`;
    const label = FIXED_BAND_SLOT_LABELS[slotIndex] ?? `Slot ${slotIndex + 1}`;
    const defaultFamily = BAND_SLOT_FAMILIES[slotIndex] ?? 'melody';
    const config = instrumentConfig?.bandSlots?.[channelId] ?? {};
    const activeFamily = config.family ?? defaultFamily;
    const isSolo = Boolean(config.solo);

    const handleAuditionChannel = () => {
      const partMeta = BAND_PARTS.find((part) => part.id === activeFamily) ?? BAND_PARTS[0];
      const auditionTone = config.tone || partMeta.tone;
      if (auditionTone) {
        const def = getInstrumentDefinition(auditionTone);
        handlePreviewCurrentTone(auditionTone, {
          noteName: def?.defaultTestNote ?? partMeta.testNote,
          outputGain: (vol ?? 0.65) * (config.volume ?? 1),
        });
        return;
      }
      handlePreviewCurrentTone('midi-original', {
        sampleSet: partMeta.sampleSet,
        noteName: partMeta.testNote,
        outputGain: (vol ?? 0.65) * (config.volume ?? 1),
      });
    };

    return (
      <div className={`channel-config-row channel-config-row-band ${isSolo ? 'is-solo' : ''}`} key={channelId}>
        <div className="channel-config-head">
          <label className="channel-config-name" title={label}>
            <input
              type="checkbox"
              checked={config.active !== false}
              disabled={disabled}
              onChange={(event) => updateChannelConfig('bandSlots', channelId, 'active', event.target.checked)}
            />
            <span className="channel-config-title-wrap">
              <span className="channel-config-title">{label}</span>
            </span>
          </label>
          <div className="channel-quick-actions">
            <button
              type="button"
              className={`channel-solo-btn ${isSolo ? 'active' : ''}`}
              disabled={disabled || config.active === false}
              aria-label={`獨奏 ${label}`}
              aria-pressed={isSolo}
              title="獨奏此聲部 (Solo)"
              onClick={() => updateChannelConfig('bandSlots', channelId, 'solo', !isSolo)}
            >
              S
            </button>
            <button
              type="button"
              className="channel-preview-btn"
              disabled={disabled || config.active === false}
              aria-label={`試聽 ${label}`}
              title="試聽此聲部音色"
              onClick={handleAuditionChannel}
            >
              <Volume2 size={13} />
            </button>
          </div>
        </div>
        <select
          aria-label={`${label} 聲部角色`}
          disabled={disabled || config.active === false}
          value={activeFamily}
          onChange={(event) => updateChannelConfig('bandSlots', channelId, 'family', event.target.value)}
          title="分配樂團聲部角色"
        >
          {BAND_PARTS.map((part) => (
            <option key={part.id} value={part.id}>{part.label}</option>
          ))}
        </select>
        <select
          aria-label={`${label} 樂器音色`}
          disabled={disabled || config.active === false}
          value={config.tone ?? ''}
          onChange={(event) => updateChannelConfig('bandSlots', channelId, 'tone', event.target.value)}
        >
          <option value="">預設原軌樂器</option>
          {ALL_INSTRUMENTS.map((instrument) => (
            <option key={instrument.id} value={instrument.id}>
              {instrument.label} ({instrument.sourceLabel})
            </option>
          ))}
        </select>
        <label className="channel-volume">
          <span>VOL</span>
          <input
            aria-label={`${label} 音量`}
            type="range"
            min="0"
            max="1"
            step="0.05"
            disabled={disabled || config.active === false}
            value={config.volume ?? 1}
            onChange={(event) => updateChannelConfig('bandSlots', channelId, 'volume', Number(event.target.value))}
          />
        </label>
      </div>
    );
  };

  const handlePerformanceModeChange = useCallback((nextMode) => {
    if (nextMode === activeMode) return;

    if (nextMode === 'band') {
      setTone(normalizeToneList(tone));
      setIsBlendMode(true);
      onInstrumentConfigChange?.((previous) => ({
        ...previous,
        bandCount: BAND_FIXED_SLOT_COUNT,
      }));
    } else {
      setTone(normalizeToneList(tone)[0]);
      setIsBlendMode(false);
    }

    onPerformanceModeChange?.(nextMode);
  }, [activeMode, onInstrumentConfigChange, onPerformanceModeChange, setTone, tone]);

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

  const activeBandSlotCount = Array.from(
    { length: BAND_FIXED_SLOT_COUNT },
    (_, index) => instrumentConfig?.bandSlots?.[`slot-${index + 1}`]?.active !== false,
  ).filter(Boolean).length;

  return (
    <div className="instrument-selector-wrap">
      <div className="instrument-toolbar">
        <div className="performance-modes" role="group" aria-label="演奏模式">
          {PERFORMANCE_MODES.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              aria-pressed={activeMode === id}
              disabled={disabled}
              onClick={() => handlePerformanceModeChange(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <button
          type="button"
          className="audition-tone-button"
          disabled={disabled}
          title="試聽目前選擇的音源音色"
          onClick={() => handlePreviewCurrentTone(activeMode === 'solo' ? selectedTones : 'piano')}
        >
          <Headphones size={14} />
          <span>試聽音源</span>
        </button>

        {activeMode === 'solo' ? (
          <label className="blend-toggle" title="允許同時選取多種音色疊加合成">
            <input type="checkbox" checked={isBlendMode} disabled={disabled} onChange={handleToggleBlendMode} />
            <span className="blend-toggle-track" aria-hidden="true" />
            <span>疊音</span>
          </label>
        ) : null}
      </div>

      {activeMode === 'solo' ? (
        <div className="solo-subtoolbar">
          <div className="source-category-tabs" role="group" aria-label="樂器家族分類篩選">
            {AUDIO_SOURCE_CATEGORIES.map((category) => (
              <button
                key={category.id}
                type="button"
                aria-pressed={sourceCategoryFilter === category.id}
                disabled={disabled}
                onClick={() => setSourceCategoryFilter(category.id)}
              >
                <span>{category.label}</span>
                <span className="category-count tabular-nums">{categoryCounts[category.id] ?? 0}</span>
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

      {activeMode === 'band' ? (
        <div className="channel-config-list" aria-label="樂團 5 槽位編制">
          <div className="channel-count">
            <span className="tabular-nums">
              啟用聲部：{activeBandSlotCount} / {BAND_FIXED_SLOT_COUNT} 槽位
            </span>
            <div className="band-preset-bar">
              {BAND_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className="band-preset-btn"
                  disabled={disabled}
                  onClick={() => handleApplyBandPreset(preset)}
                >
                  <Sparkles size={12} />
                  <span>{preset.label}</span>
                </button>
              ))}
              <button
                type="button"
                className="band-preset-btn reset"
                disabled={disabled}
                onClick={handleResetBandConfig}
                title="重設 5 槽位樂團配置"
              >
                <RotateCcw size={12} />
                <span>重設</span>
              </button>
            </div>
          </div>
          {Array.from({ length: BAND_FIXED_SLOT_COUNT }, (_, index) => renderBandSlotRow(index))}
        </div>
      ) : null}

      {activeMode === 'solo' ? (
        <div className="instrument-selector">
          {visibleInstruments.map(({ id, label, Icon, sub, sourceLabel, pinned }) => {
            const active = selectedTones.includes(id);

            return (
              <button
                key={id}
                type="button"
                disabled={disabled}
                className={`instrument-btn ${active ? 'active' : ''} ${pinned ? 'is-pinned' : ''}`}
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
          gap: 12px;
          border-radius: 20px;
          border: 1px solid rgba(110, 190, 239, 0.22);
          background: linear-gradient(125deg, rgba(8, 20, 45, 0.8), rgba(12, 23, 51, 0.66));
          box-shadow: 0 20px 50px rgba(0, 0, 0, 0.2), inset 0 1px 0 rgba(255, 255, 255, 0.045);
          padding: 16px 18px;
          backdrop-filter: blur(18px);
          -webkit-backdrop-filter: blur(18px);
        }
        .instrument-toolbar {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 8px;
          width: 100%;
          justify-content: flex-end;
        }
        .performance-modes {
          display: inline-flex;
          gap: 4px;
          margin-right: auto;
          padding: 3px;
          border: 1px solid rgba(126, 185, 255, 0.2);
          border-radius: 12px;
          background: rgba(4, 11, 29, 0.72);
        }
        .performance-modes button {
          min-height: 40px;
          border: 0;
          border-radius: 9px;
          background: transparent;
          padding: 0 14px;
          color: rgba(196, 218, 245, 0.74);
          font-size: 12px;
          font-weight: 700;
          cursor: pointer;
          white-space: nowrap;
          transition: color 160ms ease, background 160ms ease, box-shadow 160ms ease;
        }
        .performance-modes button[aria-pressed="true"] {
          background: linear-gradient(135deg, rgba(48, 193, 225, 0.24), rgba(99, 102, 241, 0.2));
          color: #e8fcff;
          box-shadow: inset 0 0 0 1px rgba(99, 231, 245, 0.34);
        }
        .performance-modes button:disabled {
          cursor: wait;
          opacity: 0.55;
        }
        .audition-tone-button {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          min-height: 40px;
          border: 1px solid rgba(99, 231, 245, 0.34);
          border-radius: 11px;
          background: rgba(54, 180, 218, 0.13);
          padding: 0 14px;
          color: #ccf7ff;
          font-size: 12px;
          font-weight: 700;
          cursor: pointer;
          white-space: nowrap;
          transition: background 160ms ease, border-color 160ms ease;
        }
        .audition-tone-button:hover:not(:disabled) {
          border-color: rgba(99, 231, 245, 0.55);
          background: rgba(54, 180, 218, 0.24);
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
          width: 100%;
        }
        .source-category-tabs {
          display: inline-flex;
          flex-wrap: wrap;
          gap: 4px;
          padding: 3px;
          border: 1px solid rgba(126, 185, 255, 0.16);
          border-radius: 11px;
          background: rgba(4, 11, 29, 0.6);
        }
        .source-category-tabs button {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          min-height: 36px;
          border: 0;
          border-radius: 8px;
          background: transparent;
          padding: 0 12px;
          color: rgba(196, 218, 245, 0.72);
          font-size: 11px;
          font-weight: 700;
          white-space: nowrap;
          cursor: pointer;
          transition: color 160ms ease, background 160ms ease;
        }
        .source-category-tabs .category-count {
          font-size: 10px;
          font-weight: 600;
          color: rgba(148, 163, 184, 0.8);
        }
        .source-category-tabs button[aria-pressed="true"] {
          background: rgba(56, 189, 248, 0.22);
          color: #e8fcff;
          box-shadow: inset 0 0 0 1px rgba(99, 231, 245, 0.26);
        }
        .source-category-tabs button[aria-pressed="true"] .category-count {
          color: #a5f3fc;
        }
        .solo-pitch-select-wrap {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          color: rgba(196, 218, 245, 0.84);
          font-size: 11px;
          font-weight: 700;
        }
        .solo-pitch-select-wrap select {
          min-height: 38px;
          border: 1px solid rgba(126, 185, 255, 0.24);
          border-radius: 10px;
          background: rgba(4, 13, 33, 0.85);
          padding: 0 10px;
          color: #e8fcff;
          font-size: 12px;
          font-weight: 600;
        }
        .channel-config-list {
          display: grid;
          width: 100%;
          grid-template-columns: repeat(auto-fit, minmax(min(100%, 440px), 1fr));
          gap: 10px;
        }
        .channel-config-row {
          display: grid;
          grid-template-columns: minmax(130px, 1.15fr) minmax(110px, 0.95fr) minmax(125px, 1.15fr) minmax(82px, 0.75fr);
          align-items: center;
          gap: 8px;
          min-width: 0;
          padding: 10px 12px;
          border: 1px solid rgba(126, 185, 255, 0.16);
          border-radius: 14px;
          background: rgba(4, 13, 33, 0.58);
          color: rgba(219, 234, 254, 0.88);
          transition: border-color 160ms ease, box-shadow 160ms ease;
        }
        .channel-config-row.is-solo {
          border-color: rgba(99, 231, 245, 0.62);
          box-shadow: 0 0 20px rgba(99, 231, 245, 0.16);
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
          gap: 8px;
          min-width: 0;
          overflow: hidden;
          font-size: 12px;
          font-weight: 700;
          cursor: pointer;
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
        }
        .channel-config-name input {
          width: 16px;
          height: 16px;
          accent-color: #63e7f5;
        }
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
          min-width: 36px;
          min-height: 36px;
          border: 1px solid rgba(126, 185, 255, 0.22);
          border-radius: 9px;
          background: rgba(10, 22, 48, 0.78);
          color: rgba(207, 225, 250, 0.82);
          font-size: 11px;
          font-weight: 800;
          cursor: pointer;
          transition: border-color 160ms ease, background 160ms ease, color 160ms ease;
        }
        .channel-solo-btn.active {
          border-color: rgba(99, 231, 245, 0.78);
          background: rgba(56, 189, 248, 0.26);
          color: #e8fcff;
        }
        .channel-preview-btn:hover:not(:disabled),
        .channel-solo-btn:hover:not(:disabled) {
          border-color: rgba(99, 231, 245, 0.55);
          background: rgba(56, 189, 248, 0.16);
          color: #e8fcff;
        }
        .channel-count {
          grid-column: 1 / -1;
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 10px;
          padding: 2px 2px 4px;
          color: rgba(186, 230, 253, 0.9);
          font-size: 12px;
          font-weight: 700;
        }
        .band-preset-bar {
          display: inline-flex;
          flex-wrap: wrap;
          gap: 6px;
          margin-left: auto;
        }
        .band-preset-btn {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          min-height: 36px;
          border: 1px solid rgba(99, 231, 245, 0.3);
          border-radius: 10px;
          background: rgba(56, 189, 248, 0.12);
          padding: 0 12px;
          color: #e0f2fe;
          font-size: 11px;
          font-weight: 700;
          cursor: pointer;
          transition: border-color 160ms ease, background 160ms ease;
        }
        .band-preset-btn:hover:not(:disabled) {
          border-color: rgba(99, 231, 245, 0.55);
          background: rgba(56, 189, 248, 0.22);
        }
        .band-preset-btn.reset {
          border-color: rgba(148, 163, 184, 0.26);
          background: rgba(15, 23, 42, 0.68);
          color: rgba(219, 234, 254, 0.82);
        }
        .band-preset-btn:disabled { cursor: wait; opacity: 0.55; }
        .channel-config-row select {
          min-width: 0;
          min-height: 38px;
          border: 1px solid rgba(126, 185, 255, 0.22);
          border-radius: 10px;
          background: rgba(4, 13, 33, 0.88);
          padding: 0 9px;
          color: #e8fcff;
          font-size: 12px;
        }
        .channel-volume {
          display: flex;
          align-items: center;
          gap: 6px;
          font-size: 10px;
          font-weight: 700;
          color: rgba(148, 163, 184, 0.9);
        }
        .channel-volume input { width: 100%; min-width: 36px; accent-color: #63e7f5; }
        .blend-toggle {
          display: inline-flex;
          align-items: center;
          gap: 7px;
          min-height: 40px;
          border: 1px solid rgba(126, 185, 255, 0.2);
          border-radius: 11px;
          background: rgba(4, 11, 29, 0.7);
          padding: 4px 12px;
          color: rgba(219, 234, 254, 0.86);
          font-size: 12px;
          font-weight: 700;
          cursor: pointer;
        }
        .blend-toggle input {
          position: absolute;
          opacity: 0;
          pointer-events: none;
        }
        .blend-toggle-track {
          position: relative;
          width: 34px;
          height: 18px;
          border-radius: 999px;
          background: rgba(15, 23, 42, 0.86);
          box-shadow: inset 0 0 0 1px rgba(126, 185, 255, 0.26);
        }
        .blend-toggle-track::after {
          content: '';
          position: absolute;
          left: 3px;
          top: 3px;
          width: 12px;
          height: 12px;
          border-radius: 999px;
          background: rgba(226, 232, 240, 0.92);
          transition: transform 160ms ease, background 160ms ease;
        }
        .blend-toggle input:checked + .blend-toggle-track {
          background: rgba(56, 189, 248, 0.36);
        }
        .blend-toggle input:checked + .blend-toggle-track::after {
          transform: translateX(16px);
          background: #9bf5ff;
        }
        .instrument-selector {
          display: flex;
          gap: 8px;
          justify-content: center;
          flex-wrap: wrap;
          width: 100%;
        }
        .instrument-btn {
          position: relative;
          overflow: hidden;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 4px;
          padding: 10px 14px;
          border-radius: 14px;
          border: 1px solid rgba(126, 185, 255, 0.2);
          background: rgba(4, 13, 33, 0.62);
          color: rgba(207, 225, 250, 0.78);
          cursor: pointer;
          transition: transform 160ms ease, border-color 180ms ease, color 180ms ease, background 180ms ease, box-shadow 180ms ease;
          font-family: inherit;
          min-width: 88px;
          min-height: 70px;
        }
        .instrument-btn:disabled {
          cursor: wait;
          opacity: 0.55;
        }
        .instrument-btn:hover:not(:disabled) {
          transform: translateY(-1px);
          background: rgba(12, 28, 60, 0.88);
          color: #ffffff;
          border-color: rgba(99, 231, 245, 0.45);
        }
        .instrument-btn.is-pinned {
          border-color: rgba(251, 191, 36, 0.34);
          background: linear-gradient(150deg, rgba(16, 30, 58, 0.78), rgba(24, 34, 62, 0.68));
        }
        .instrument-btn.active {
          background: linear-gradient(150deg, rgba(44, 179, 218, 0.24), rgba(99, 102, 241, 0.18));
          border-color: rgba(99, 231, 245, 0.72);
          color: #e8fcff;
          box-shadow: inset 0 0 18px rgba(99, 231, 245, 0.1), 0 0 22px rgba(45, 177, 224, 0.14);
        }
        .instrument-icon {
          display: flex;
          align-items: center;
          justify-content: center;
        }
        .instrument-label {
          font-size: 11px;
          font-weight: 700;
          white-space: nowrap;
        }
        .instrument-source-badge {
          font-size: 9px;
          font-weight: 600;
          color: rgba(148, 163, 184, 0.85);
          white-space: nowrap;
        }
        .instrument-btn.active .instrument-source-badge {
          color: rgba(165, 243, 252, 0.92);
        }
        @media (max-width: 640px) {
          .channel-config-row {
            grid-template-columns: minmax(0, 1fr);
          }
        }
        @media (pointer: coarse) {
          .performance-modes button,
          .audition-tone-button,
          .blend-toggle,
          .source-category-tabs button,
          .band-preset-btn,
          .channel-solo-btn,
          .channel-preview-btn {
            min-height: 44px;
          }
          .channel-solo-btn,
          .channel-preview-btn {
            min-width: 44px;
          }
        }
      `}</style>
    </div>
  );
});

InstrumentSelector.displayName = 'InstrumentSelector';

export default InstrumentSelector;
