import { DEFAULT_SCORE_PARAMS, KEY_INFO_MAP } from '../constants/music.js';
import { KEY_TO_MIDI_NOTE_MAP, LYRE_21_MIDI_NOTE_MAP } from './midiInputHandler.js';
import { normalizeScoreSource } from './score.js';
import { applyPlaybackMode } from './scoreModeFilter.js';

const LYRE_NATURAL_MIDI_NOTES = Object.freeze(
  Array.from(LYRE_21_MIDI_NOTE_MAP.keys()).sort((left, right) => left - right),
);

function frequencyToMidi(frequency) {
  const numeric = Number(frequency);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return null;
  }
  return Math.round(69 + 12 * Math.log2(numeric / 440));
}

function snapToNearestLyreMidi(midiNote) {
  const clamped = Math.max(48, Math.min(83, Math.round(Number(midiNote) || 60)));
  if (LYRE_21_MIDI_NOTE_MAP.has(clamped)) {
    return clamped;
  }

  let bestNote = LYRE_NATURAL_MIDI_NOTES[0];
  let bestDistance = Math.abs(clamped - bestNote);
  for (const candidate of LYRE_NATURAL_MIDI_NOTES) {
    const distance = Math.abs(clamped - candidate);
    if (distance < bestDistance) {
      bestNote = candidate;
      bestDistance = distance;
    }
  }
  return bestNote;
}

function resolveEventMidiNote(event, { globalKeyOffset = 0, accidentals = {}, snapToLyre21 = true } = {}) {
  const key = event?.k ?? event?.key;
  const baseKeyMidi = key ? KEY_TO_MIDI_NOTE_MAP.get(key) : null;
  const rawMidi = Number.isFinite(Number(event?.midi)) && Number(event.midi) > 0
    ? Math.round(Number(event.midi))
    : baseKeyMidi ?? frequencyToMidi(event?.frequency ?? KEY_INFO_MAP[key]?.f);

  if (!Number.isFinite(rawMidi) || rawMidi <= 0) {
    return null;
  }

  const accidentalShift = key && accidentals?.[key] ? 1 : 0;
  const shiftedMidi = rawMidi + Math.round(Number(globalKeyOffset) || 0) + accidentalShift;

  if (snapToLyre21) {
    return snapToNearestLyreMidi(shiftedMidi);
  }

  return Math.max(0, Math.min(127, shiftedMidi));
}

function createTempoMap(playback) {
  const bpm = Math.max(Number(playback?.bpm) || DEFAULT_SCORE_PARAMS.bpm, 1);
  const resolution = Math.max(Number(playback?.resolution) || DEFAULT_SCORE_PARAMS.charResolution, 1);
  const fallback = (60 / bpm) / resolution;
  const entries = (Array.isArray(playback?.tempoMap) ? playback.tempoMap : [])
    .map((entry) => ({
      startTick: Math.max(Number(entry?.startTick ?? entry?.[0]) || 0, 0),
      secondsPerTick: Number(entry?.secondsPerTick) > 0
        ? Number(entry.secondsPerTick)
        : Number(entry?.bpm ?? entry?.[1]) > 0
          ? (60 / Number(entry.bpm ?? entry[1])) / resolution
          : fallback,
    }))
    .sort((left, right) => left.startTick - right.startTick);

  if (!entries.length || entries[0].startTick !== 0) {
    entries.unshift({ startTick: 0, secondsPerTick: fallback });
  }
  return { resolution, entries };
}

function ticksToSeconds(tick, tempo) {
  const target = Math.max(Number(tick) || 0, 0);
  let currentTick = 0;
  let seconds = 0;
  for (let index = 0; index < tempo.entries.length && currentTick < target; index += 1) {
    const segment = tempo.entries[index];
    const nextTick = tempo.entries[index + 1]?.startTick ?? target;
    const endTick = Math.min(target, Math.max(nextTick, currentTick));
    seconds += (endTick - currentTick) * segment.secondsPerTick;
    currentTick = endTick;
  }
  return seconds;
}

/**
 * Converts a score into the ESP32 Hina Lyre SD card `/song.txt` format:
 * Each line is `MIDI_NOTE,DURATION_MS,GAP_MS`.
 *
 * @param {object|string} score - Score source (V2 JSON, Slim V3.2, or text).
 * @param {object} [options] - Export options.
 * @returns {string} Formatted `/song.txt` content.
 */
export function exportScoreToEsp32SongTxt(score, options = {}) {
  const normalizeOptions = {};
  if (options.bpm !== undefined) normalizeOptions.bpm = options.bpm;
  if (options.timeSigNum !== undefined) normalizeOptions.timeSigNum = options.timeSigNum;
  if (options.timeSigDen !== undefined) normalizeOptions.timeSigDen = options.timeSigDen;
  if (options.charResolution !== undefined) normalizeOptions.charResolution = options.charResolution;
  if (options.globalKeyOffset !== undefined) normalizeOptions.globalKeyOffset = options.globalKeyOffset;

  const baseNormalized = normalizeScoreSource(score, normalizeOptions);
  const normalized = options.playbackMode
    ? applyPlaybackMode(
      baseNormalized,
      options.playbackMode,
      options.tone ?? baseNormalized.playback?.tone ?? DEFAULT_SCORE_PARAMS.tone,
      options.instrumentConfig,
    )
    : baseNormalized;

  const tempo = createTempoMap(normalized.playback);
  const snapToLyre21 = options.snapToLyre21 !== false;
  const chordStrategy = options.chordStrategy || 'highest';
  const rawNotes = (normalized.events || [])
    .filter((event) => (
      !event?.isRest
      && (
        options.includePercussion === true
        || (!event?.isPercussion && Number(event?.channel) !== 9 && Number(event?.channel) !== 10)
      )
      && (event?.channelGain === undefined || Number(event.channelGain) > 0)
    ))
    .map((event) => {
      const startTick = Math.max(0, Math.round(Number(event.startTick ?? event.tick) || 0));
      const durationTicks = Math.max(1, Math.round(Number(event.durationTicks ?? event.durationTick) || 1));
      const startSec = Number.isFinite(Number(event.time)) && Number(event.time) >= 0
        ? Number(event.time)
        : ticksToSeconds(startTick, tempo);
      const endSec = ticksToSeconds(startTick + durationTicks, tempo);
      const durationSec = Math.max(
        0.03,
        Number(event.durationSec ?? event.playDurationSec) || (endSec - startSec),
      );
      const midiNote = resolveEventMidiNote(event, {
        globalKeyOffset: options.globalKeyOffset ?? normalized.playback?.globalKeyOffset ?? 0,
        accidentals: options.accidentals ?? normalized.playback?.accidentals ?? {},
        snapToLyre21,
      });

      if (!Number.isFinite(midiNote)) {
        return null;
      }

      return {
        startTick,
        startMs: Math.max(0, Math.round(startSec * 1000)),
        durationMs: Math.max(25, Math.round(durationSec * 1000)),
        midiNote,
      };
    })
    .filter(Boolean)
    .sort((left, right) => (
      left.startMs - right.startMs
      || left.startTick - right.startTick
      || right.midiNote - left.midiNote
    ));

  if (!rawNotes.length) {
    throw new Error('目前譜面沒有可匯出的有效音符。');
  }

  // Group simultaneous notes (within 8ms window) into monophonic events for VS1053B /song.txt
  const groupedEvents = [];
  for (const note of rawNotes) {
    const previousGroup = groupedEvents[groupedEvents.length - 1];
    if (previousGroup && Math.abs(note.startMs - previousGroup.startMs) <= 8) {
      previousGroup.notes.push(note);
    } else {
      groupedEvents.push({
        startMs: note.startMs,
        notes: [note],
      });
    }
  }

  const monophonicSeq = [];
  if ( groupedEvents[0].startMs > 20 ) {
    monophonicSeq.push({
      midiNote: 0,
      durationMs: groupedEvents[0].startMs,
      gapMs: 0,
    });
  }

  for (let index = 0; index < groupedEvents.length; index += 1) {
    const group = groupedEvents[index];
    const nextGroup = groupedEvents[index + 1] ?? null;
    const sortedCandidates = [...group.notes].sort((a, b) => (
      chordStrategy === 'lowest' ? a.midiNote - b.midiNote : b.midiNote - a.midiNote
    ));
    const chosen = sortedCandidates[0];
    const availableWindowMs = nextGroup
      ? Math.max(25, nextGroup.startMs - group.startMs)
      : chosen.durationMs;

    const durationMs = nextGroup
      ? Math.max(20, Math.min(chosen.durationMs, Math.max(20, availableWindowMs - 5)))
      : Math.max(25, chosen.durationMs);
    const gapMs = nextGroup
      ? Math.max(0, nextGroup.startMs - (group.startMs + durationMs))
      : 120;

    monophonicSeq.push({
      midiNote: chosen.midiNote,
      durationMs: Math.round(durationMs),
      gapMs: Math.round(gapMs),
    });
  }

  const title = String(options.title || score?.meta?.displayTitle || score?.meta?.title || 'Hina Lyre Score')
    .replace(/[\r\n]+/gu, ' ')
    .trim();
  const headerLines = [
    `# Hina Lyre ESP32 SD Card Song (/song.txt)`,
    `# Title: ${title}`,
    `# Format: MIDI_NOTE,DURATION_MS,GAP_MS`,
  ];
  const bodyLines = monophonicSeq.map(
    (entry) => `${entry.midiNote},${entry.durationMs},${entry.gapMs}`,
  );

  return `${[...headerLines, ...bodyLines].join('\n')}\n`;
}

export function downloadEsp32SongTxt(score, options = {}) {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    throw new Error('Browser download is only available in a window environment.');
  }
  const textContent = exportScoreToEsp32SongTxt(score, options);
  const blob = new Blob([textContent], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = options.filename || 'song.txt';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return textContent;
}
