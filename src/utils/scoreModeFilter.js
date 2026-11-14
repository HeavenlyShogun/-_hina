import { normalizeScoreSource } from './score.js';

const NATURAL_NOTE_MIDI = new Set(Array.from({ length: 36 }, (_, index) => index + 48)
  .filter((midi) => [0, 2, 4, 5, 7, 9, 11].includes(midi % 12)));
const NATURAL_NAMES = ['C', null, 'D', null, 'E', 'F', null, 'G', null, 'A', null, 'B'];
const SEMITONE_TO_NATURAL_OFFSET = [0, -1, 0, -1, 0, 0, -1, 0, -1, 0, -1, 0];
const LYRE_KEYS = {
  C3: 'z', D3: 'x', E3: 'c', F3: 'v', G3: 'b', A3: 'n', B3: 'm',
  C4: 'a', D4: 's', E4: 'd', F4: 'f', G4: 'g', A4: 'h', B4: 'j',
  C5: 'q', D5: 'w', E5: 'e', F5: 'r', G5: 't', A5: 'y', B5: 'u',
};
export const BAND_SLOT_FAMILIES = ['melody', 'chords', 'bass', 'drums', 'melody', 'melody', 'melody', 'melody', 'melody', 'melody', 'melody', 'bass', 'melody', 'drums', 'chords', 'melody'];

export const SOLO_PITCH_MODES = [
  { id: 'natural', label: '21鍵自然音 (預設)', description: '僅保留 C3–B5 白鍵自然音，過濾黑鍵升降音' },
  { id: 'snap', label: '21鍵半音吸附', description: '將黑鍵升降音自動吸附至鄰近琴鍵，保留完整旋律線' },
  { id: 'chromatic', label: '全音域原音高', description: '完整保留原始 MIDI 半音與八度音域，不折疊音高' },
];

export const BAND_PRESETS = [
  {
    id: 'standard-4',
    label: '標準四件套 Band',
    bandCount: 4,
    bandSlots: {
      'slot-1': { active: true, family: 'melody', tone: 'piano', volume: 1, solo: false },
      'slot-2': { active: true, family: 'chords', tone: 'electric-guitar-clean', volume: 0.85, solo: false },
      'slot-3': { active: true, family: 'bass', tone: 'bass', volume: 0.9, solo: false },
      'slot-4': { active: true, family: 'drums', tone: 'drums', volume: 0.85, solo: false },
    },
  },
  {
    id: 'rock-5',
    label: '搖滾雙吉他五件套',
    bandCount: 5,
    bandSlots: {
      'slot-1': { active: true, family: 'melody', tone: 'retro-saw-synth', volume: 0.9, solo: false },
      'slot-2': { active: true, family: 'chords', tone: 'electric-guitar', volume: 0.85, solo: false },
      'slot-3': { active: true, family: 'bass', tone: 'bass', volume: 0.95, solo: false },
      'slot-4': { active: true, family: 'drums', tone: 'drums', volume: 0.9, solo: false },
      'slot-5': { active: true, family: 'melody', tone: 'electric-guitar-clean', volume: 0.75, solo: false },
    },
  },
  {
    id: 'acoustic-ensemble',
    label: '空靈木質四重奏',
    bandCount: 4,
    bandSlots: {
      'slot-1': { active: true, family: 'melody', tone: 'concert-flute', volume: 0.9, solo: false },
      'slot-2': { active: true, family: 'chords', tone: 'orchestral-harp', volume: 0.85, solo: false },
      'slot-3': { active: true, family: 'bass', tone: 'electric-guitar-clean', volume: 0.85, solo: false },
      'slot-4': { active: true, family: 'drums', tone: 'tongue-drum', volume: 0.8, solo: false },
    },
  },
  {
    id: 'full-8',
    label: '八聲部大編制',
    bandCount: 8,
    bandSlots: {
      'slot-1': { active: true, family: 'melody', tone: 'piano', volume: 0.95, solo: false },
      'slot-2': { active: true, family: 'chords', tone: 'electric-guitar-clean', volume: 0.8, solo: false },
      'slot-3': { active: true, family: 'bass', tone: 'bass', volume: 0.9, solo: false },
      'slot-4': { active: true, family: 'drums', tone: 'drums', volume: 0.85, solo: false },
      'slot-5': { active: true, family: 'melody', tone: 'violin', volume: 0.75, solo: false },
      'slot-6': { active: true, family: 'melody', tone: 'concert-flute', volume: 0.7, solo: false },
      'slot-7': { active: true, family: 'melody', tone: 'glockenspiel', volume: 0.65, solo: false },
      'slot-8': { active: true, family: 'melody', tone: 'cozy-triangle-lead', volume: 0.6, solo: false },
    },
  },
];

function foldMidiIntoLyreRange(value) {
  if (value === null || value === undefined || value === '') return null;
  let midi = Math.round(Number(value));
  if (!Number.isFinite(midi)) return null;
  while (midi < 48) midi += 12;
  while (midi > 83) midi -= 12;
  return midi >= 48 && midi <= 83 ? midi : null;
}

function snapMidiToNaturalLyre(midi) {
  if (!Number.isFinite(midi)) return null;
  const pitchClass = ((midi % 12) + 12) % 12;
  const snapped = midi + (SEMITONE_TO_NATURAL_OFFSET[pitchClass] ?? 0);
  return foldMidiIntoLyreRange(snapped);
}

function countSimultaneous(events) {
  const counts = new Map();
  events.forEach((event) => counts.set(event.tick, (counts.get(event.tick) ?? 0) + 1));
  return events.map((event) => ({ ...event, simultaneousNotes: counts.get(event.tick) ?? 1 }));
}

export function detectEventFamily(event) {
  const text = `${event.trackId ?? ''} ${event.midiInstrument ?? ''}`.toLowerCase();
  if (event.isPercussion || event.channel === 9 || event.channel === 10 || /drum|percussion/u.test(text)) return 'drums';
  const hasMidi = event.midi !== null && event.midi !== undefined && Number.isFinite(Number(event.midi));
  if (/bass|contrabass|tuba/u.test(text) || (hasMidi && Number(event.midi) < 48)) return 'bass';
  if (/guitar|harp|strum|chord|accomp|comping/u.test(text)) return 'chords';
  return 'melody';
}

function mergeOrchestraSourceEvents(base, instrumentConfig) {
  const baseEvents = Array.isArray(base?.events) ? base.events : [];
  const sources = Object.values(instrumentConfig?.orchestraSources ?? {});
  if (!sources.length) {
    return { events: baseEvents, maxTime: base?.maxTime ?? 0 };
  }

  const existingSourceIds = new Set(baseEvents.map((event) => event?.sourceId).filter(Boolean));
  const baseResolution = Math.max(Number(base?.playback?.resolution) || 480, 1);
  const baseBpm = Number(base?.playback?.bpm) || 120;
  let mergedEvents = [...baseEvents];
  let maxTime = Number(base?.maxTime) || 0;

  sources.forEach((source) => {
    if (!source?.id || source.active === false || existingSourceIds.has(source.id) || !source.content) {
      return;
    }
    try {
      const normalizedSource = normalizeScoreSource(source.content, {
        bpm: baseBpm,
        timeSigNum: base?.playback?.timeSigNum ?? 4,
        timeSigDen: base?.playback?.timeSigDen ?? 4,
        globalKeyOffset: base?.playback?.globalKeyOffset ?? 0,
        scaleMode: base?.playback?.scaleMode ?? 'major',
      });
      const sourceResolution = Math.max(Number(normalizedSource?.playback?.resolution) || baseResolution, 1);
      const scaleRatio = baseResolution / sourceResolution;
      const mapped = (normalizedSource?.events ?? []).map((event, idx) => {
        const scaledTick = Math.max(0, Math.round((Number(event.tick ?? event.startTick) || 0) * scaleRatio));
        const scaledDuration = Math.max(1, Math.round((Number(event.durationTicks ?? event.durationTick) || 1) * scaleRatio));
        return {
          ...event,
          id: `imported-${source.id}-${event.id ?? idx}`,
          sourceId: source.id,
          trackId: `imported:${source.id}:${event.trackId ?? '0'}`,
          tick: scaledTick,
          startTick: scaledTick,
          durationTicks: scaledDuration,
        };
      });
      mergedEvents = mergedEvents.concat(mapped);
      maxTime = Math.max(maxTime, Number(normalizedSource?.maxTime) || 0);
    } catch (error) {
      console.warn(`Failed to normalize imported orchestra source "${source?.title || source?.id}":`, error);
    }
  });

  mergedEvents.sort((a, b) => (a.tick ?? 0) - (b.tick ?? 0));
  return { events: mergedEvents, maxTime };
}

export function applyPlaybackMode(normalized, mode = 'solo', selectedTone = 'piano', instrumentConfig = {}) {
  if (selectedTone && typeof selectedTone === 'object') {
    instrumentConfig = selectedTone;
    selectedTone = 'piano';
  }
  const safeMode = ['solo', 'band', 'orchestra'].includes(mode) ? mode : 'solo';
  const base = normalized ?? { events: [], playback: {} };
  let events = base.events ?? [];

  if (safeMode === 'solo') {
    const soloPitchMode = instrumentConfig?.soloPitchMode || 'natural';
    events = events.flatMap((event) => {
      if (event.isPercussion || event.channel === 9 || event.channel === 10) return [];
      if (event.midi === null || event.midi === undefined || !Number.isFinite(Number(event.midi))) {
        return [{ ...event, trackId: 'main', midiSampleSet: null }];
      }
      const rawMidi = Math.round(Number(event.midi));
      if (soloPitchMode === 'chromatic') {
        const snappedForVisual = snapMidiToNaturalLyre(rawMidi);
        const visualPitch = snappedForVisual !== null ? NATURAL_NAMES[snappedForVisual % 12] : null;
        const visualOctave = snappedForVisual !== null ? Math.floor(snappedForVisual / 12) - 1 : null;
        const visualNoteName = visualPitch && visualOctave !== null ? `${visualPitch}${visualOctave}` : null;
        return [{
          ...event,
          trackId: 'main',
          midi: rawMidi,
          k: visualNoteName ? (LYRE_KEYS[visualNoteName] ?? event.k) : event.k,
          frequency: 440 * (2 ** ((rawMidi - 69) / 12)),
          midiSampleSet: null,
          simultaneousNotes: 1,
        }];
      }

      const foldedMidi = foldMidiIntoLyreRange(rawMidi);
      const midi = soloPitchMode === 'snap'
        ? snapMidiToNaturalLyre(foldedMidi)
        : foldedMidi;
      if (midi === null || !NATURAL_NOTE_MIDI.has(midi)) return [];
      const pitchName = NATURAL_NAMES[midi % 12];
      const octave = Math.floor(midi / 12) - 1;
      const noteName = `${pitchName}${octave}`;
      return [{
        ...event,
        trackId: 'main',
        midi,
        noteName,
        k: LYRE_KEYS[noteName],
        frequency: 440 * (2 ** ((midi - 69) / 12)),
        midiSampleSet: null,
        simultaneousNotes: 1,
      }];
    });
    return { ...base, events, playback: { ...base.playback, tone: selectedTone, midiOriginalSampleSets: [] } };
  }

  if (safeMode === 'band') {
    const sampleSets = {
      melody: 'gm:acoustic_grand_piano',
      chords: 'gm:electric_guitar_clean',
      bass: 'gm:electric_bass_pick',
      drums: 'pearl-acoustic-drums',
    };
    const bandCount = Math.max(1, Math.min(16, Number(instrumentConfig.bandCount) || 4));
    const slots = Array.from({ length: bandCount }, (_, index) => {
      const slotId = `slot-${index + 1}`;
      const slotConfig = instrumentConfig.bandSlots?.[slotId]
        ?? instrumentConfig.band?.[BAND_SLOT_FAMILIES[index]]
        ?? {};
      return [slotId, slotConfig, BAND_SLOT_FAMILIES[index]];
    });
    const hasSoloSlot = slots.some(([, slotConfig]) => slotConfig?.active !== false && Boolean(slotConfig?.solo));

    events = events.flatMap((event) => {
      const part = detectEventFamily(event);
      const matchingSlots = slots.filter(([, slotConfig, defaultFamily]) => {
        if (slotConfig?.active === false) return false;
        if (hasSoloSlot && !slotConfig?.solo) return false;
        return (slotConfig?.family ?? defaultFamily) === part;
      });
      return matchingSlots.map(([slotId, slotConfig]) => ({
        ...event,
        trackId: `band-${slotId}`,
        midiInstrument: part,
        midiSampleSet: sampleSets[part],
        isPercussion: part === 'drums' || slotConfig?.tone === 'drums' || slotConfig?.tone === 'acoustic-drums',
        ...(slotConfig.tone ? { tone: slotConfig.tone, midiSampleSet: null } : {}),
        channelGain: Number.isFinite(Number(slotConfig.volume)) ? Math.max(0, Math.min(1, Number(slotConfig.volume))) : 1,
      }));
    }).filter(Boolean);
    events = countSimultaneous(events);
    return {
      ...base,
      events,
      playback: {
        ...base.playback,
        tone: 'midi-original',
        midiOriginalSampleSets: [...new Set(events.map((event) => event.midiSampleSet).filter(Boolean))],
        extraToneNames: [...new Set(events.map((event) => event.tone).filter(Boolean))],
      },
    };
  }

  const merged = mergeOrchestraSourceEvents(base, instrumentConfig);
  events = merged.events;

  const hasSoloTrack = Object.values(instrumentConfig?.orchestra ?? {}).some(
    (cfg) => cfg?.active !== false && Boolean(cfg?.solo),
  ) || Object.values(instrumentConfig?.orchestraSources ?? {}).some(
    (cfg) => cfg?.active !== false && Boolean(cfg?.solo),
  );

  events = events.map((event) => {
    const sourceConfig = event.sourceId
      ? instrumentConfig.orchestraSources?.[event.sourceId] ?? {}
      : {};
    if (sourceConfig.active === false) return null;
    const channelConfig = instrumentConfig.orchestra?.[event.trackId] ?? {};
    if (channelConfig.active === false) return null;
    if (hasSoloTrack && !channelConfig.solo && !sourceConfig.solo) return null;
    const sourceVolume = Number.isFinite(Number(sourceConfig.volume)) ? Number(sourceConfig.volume) : 1;
    const channelVolume = Number.isFinite(Number(channelConfig.volume)) ? Number(channelConfig.volume) : 1;
    const resolvedTone = channelConfig.tone || sourceConfig.tone || null;
    const isPerc = Boolean(
      event.isPercussion
      || event.channel === 9
      || event.channel === 10
      || resolvedTone === 'drums'
      || resolvedTone === 'acoustic-drums'
      || event.midiSampleSet === 'pearl-acoustic-drums',
    );
    return {
      ...event,
      isPercussion: isPerc,
      ...(resolvedTone ? { tone: resolvedTone, midiSampleSet: null } : {}),
      channelGain: Math.max(0, Math.min(1, sourceVolume * channelVolume)),
    };
  }).filter(Boolean);
  return {
    ...base,
    maxTime: Math.max(Number(base.maxTime) || 0, merged.maxTime),
    events: countSimultaneous(events),
    playback: {
      ...base.playback,
      tone: 'midi-original',
      midiOriginalSampleSets: [...new Set(events.filter((event) => !event.tone).map((event) => event.midiSampleSet).filter(Boolean))],
      extraToneNames: [...new Set(events.map((event) => event.tone).filter(Boolean))],
    },
  };
}
