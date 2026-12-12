import { DEFAULT_SCORE_PARAMS, KEY_INFO_MAP } from '../constants/music.js';
import { isPercussionEvent } from './midiChannel.js';
import { KEY_TO_MIDI_NOTE_MAP, LYRE_21_MIDI_NOTE_MAP } from './midiInputHandler.js';
import { normalizeScoreSource } from './score.js';
import { applyPlaybackMode } from './scoreModeFilter.js';

const LYRE_NATURAL_MIDI_NOTES = Object.freeze(
  Array.from(LYRE_21_MIDI_NOTE_MAP.keys()).sort((left, right) => left - right),
);

const DEFAULT_MAX_POLYPHONY = 6;
const SIMULTANEOUS_WINDOW_MS = 8;
const SUSTAIN_CARRY_MIN_REMAINING_MS = 30;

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

function resolveEventMidiNote(event, { globalKeyOffset = 0, accidentals = {}, snapToLyre21 = false } = {}) {
  const key = event?.k ?? event?.key;
  const baseKeyMidi = key ? KEY_TO_MIDI_NOTE_MAP.get(key) : null;
  const rawMidi = Number.isFinite(Number(event?.midi)) && Number(event.midi) >= 0
    ? Math.round(Number(event.midi))
    : baseKeyMidi ?? frequencyToMidi(event?.frequency ?? KEY_INFO_MAP[key]?.f);

  if (!Number.isFinite(rawMidi) || rawMidi < 0) {
    return null;
  }

  if (isPercussionEvent(event)) {
    return Math.max(0, Math.min(127, rawMidi));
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
 * Selects up to `maxPolyphony` distinct melodic pitches from an active chord slice.
 * Always preserves the lowest note (bass foundation) and highest note (melody),
 * preferring freshly attacked notes over carried sustains when voices are saturated.
 */
function selectPolyphonicVoices(notes, maxPolyphony = DEFAULT_MAX_POLYPHONY) {
  const safeLimit = Math.max(1, Math.min(8, Math.round(Number(maxPolyphony) || DEFAULT_MAX_POLYPHONY)));
  const byMidi = new Map();

  for (const note of notes) {
    const existing = byMidi.get(note.midiNote);
    if (
      !existing
      || (note.isNewOnset && !existing.isNewOnset)
      || (note.isNewOnset === existing.isNewOnset && note.remainingMs > existing.remainingMs)
    ) {
      byMidi.set(note.midiNote, note);
    }
  }

  const ascending = Array.from(byMidi.values()).sort((a, b) => a.midiNote - b.midiNote);
  if (ascending.length <= safeLimit) {
    return ascending;
  }

  if (safeLimit === 1) {
    return [ascending[ascending.length - 1]];
  }

  const selected = [ascending[0], ascending[ascending.length - 1]];
  const interior = ascending.slice(1, -1);

  // Prefer newly attacked interior voices first, then evenly spaced sustained interior harmonies
  const freshInterior = interior.filter((item) => item.isNewOnset);
  const sustainedInterior = interior.filter((item) => !item.isNewOnset);
  const orderedPools = [freshInterior, sustainedInterior];

  for (const pool of orderedPools) {
    if (selected.length >= safeLimit || pool.length === 0) continue;
    const slotsToFill = Math.min(pool.length, safeLimit - selected.length);
    for (let slot = 0; slot < slotsToFill; slot += 1) {
      const ratio = (slot + 1) / (slotsToFill + 1);
      const pickIdx = Math.min(pool.length - 1, Math.floor(ratio * pool.length));
      const candidate = pool[pickIdx];
      if (candidate && !selected.some((item) => item.midiNote === candidate.midiNote)) {
        selected.push(candidate);
      }
    }
  }

  // Fallback fill if rounding collided
  if (selected.length < safeLimit) {
    for (let idx = interior.length - 1; idx >= 0 && selected.length < safeLimit; idx -= 1) {
      if (!selected.some((item) => item.midiNote === interior[idx].midiNote)) {
        selected.push(interior[idx]);
      }
    }
  }

  return selected.sort((a, b) => a.midiNote - b.midiNote);
}

/**
 * Builds a clean `.txt` filename from a score title suitable for MicroSD root directories.
 */
export function buildEsp32SongFilename(title, fallback = 'song') {
  const cleaned = String(title || '')
    .replace(/\.txt$/iu, '')
    .replace(/[\\/:*?"<>|\r\n]+/gu, '_')
    .replace(/\s+/gu, '_')
    .replace(/^_+|_+$/gu, '')
    .slice(0, 64);

  const base = cleaned || fallback;
  return `${base}.txt`;
}

/**
 * Converts a score into the ESP32 Hina Lyre SD card `.txt` format (v4.3).
 *
 * Defaults to full original MIDI range (0-127, exact semitones, `snapToLyre21: false`)
 * and sustain-carrying polyphonic chord output (`polyphonic: true`, up to 6 voices):
 * - Single note: `MIDI_NOTE,DURATION_MS,GAP_MS`
 * - Multi-note chord: `NOTE1+NOTE2+NOTE3,DURATION_MS,GAP_MS`
 * - Optional percussion (when `includePercussion: true`): `D:36,DUR,GAP` or `48+60+D:36,DUR,GAP`
 * - Rest: `0,DURATION_MS,0`
 *
 * Set `{ polyphonic: false }` for legacy single-note ESP32 firmware compatibility.
 *
 * @param {object|string} score - Score source (V2 JSON, Slim V3.2, or text).
 * @param {object} [options] - Export options.
 * @returns {string} Formatted ESP32 `.txt` content.
 */
export function exportScoreToEsp32SongTxt(score, options = {}) {
  const normalizeOptions = {};
  if (options.bpm !== undefined) normalizeOptions.bpm = options.bpm;
  if (options.timeSigNum !== undefined) normalizeOptions.timeSigNum = options.timeSigNum;
  if (options.timeSigDen !== undefined) normalizeOptions.timeSigDen = options.timeSigDen;
  if (options.charResolution !== undefined) normalizeOptions.charResolution = options.charResolution;
  if (options.globalKeyOffset !== undefined) normalizeOptions.globalKeyOffset = options.globalKeyOffset;

  const baseNormalized = normalizeScoreSource(score, normalizeOptions);
  const snapToLyre21 = options.snapToLyre21 === true;
  const polyphonic = options.polyphonic !== false;
  const includePercussion = options.includePercussion === true;
  const carrySustain = polyphonic && options.carrySustain !== false;
  const maxPolyphony = Math.max(1, Math.min(8, Math.round(Number(options.maxPolyphony) || DEFAULT_MAX_POLYPHONY)));
  const chordStrategy = options.chordStrategy || 'highest';

  // Preserve full original MIDI pitches by skipping Solo's 21-key pitch folding unless explicitly requested;
  // multi-track modes ('band' / 'orchestra') do not fold pitches and are honored so muted/soloed tracks stay respected.
  const shouldApplyModeFilter = Boolean(options.playbackMode) && (
    options.applyPlaybackModeFilter === true
    || options.playbackMode === 'band'
    || options.playbackMode === 'orchestra'
  );
  const normalized = shouldApplyModeFilter
    ? applyPlaybackMode(
      baseNormalized,
      options.playbackMode,
      options.tone ?? baseNormalized.playback?.tone ?? DEFAULT_SCORE_PARAMS.tone,
      options.instrumentConfig,
    )
    : baseNormalized;

  const tempo = createTempoMap(normalized.playback);
  const rawNotes = (normalized.events || [])
    .filter((event) => (
      !event?.isRest
      && (
        includePercussion
        || !isPercussionEvent(event)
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
      const isPercussion = isPercussionEvent(event);
      const midiNote = resolveEventMidiNote(event, {
        globalKeyOffset: options.globalKeyOffset ?? normalized.playback?.globalKeyOffset ?? 0,
        accidentals: options.accidentals ?? normalized.playback?.accidentals ?? {},
        snapToLyre21,
      });

      if (!Number.isFinite(midiNote)) {
        return null;
      }

      const startMs = Math.max(0, Math.round(startSec * 1000));
      const durationMs = Math.max(25, Math.round(durationSec * 1000));
      return {
        startTick,
        startMs,
        durationMs,
        endMs: startMs + durationMs,
        midiNote,
        isPercussion,
      };
    })
    .filter(Boolean)
    .sort((left, right) => (
      left.startMs - right.startMs
      || left.startTick - right.startTick
      || Number(left.isPercussion) - Number(right.isPercussion)
      || right.midiNote - left.midiNote
    ));

  if (!rawNotes.length) {
    throw new Error('目前譜面沒有可匯出的有效音符。');
  }

  // Group simultaneous notes (within 8ms window) into onset groups
  const groupedEvents = [];
  for (const note of rawNotes) {
    const previousGroup = groupedEvents[groupedEvents.length - 1];
    if (previousGroup && Math.abs(note.startMs - previousGroup.startMs) <= SIMULTANEOUS_WINDOW_MS) {
      previousGroup.notes.push(note);
    } else {
      groupedEvents.push({
        startMs: note.startMs,
        notes: [note],
      });
    }
  }

  const outputSeq = [];
  if (groupedEvents[0].startMs > 20) {
    outputSeq.push({
      noteSpec: '0',
      durationMs: groupedEvents[0].startMs,
      gapMs: 0,
    });
  }

  let sustainingMelodic = [];

  for (let index = 0; index < groupedEvents.length; index += 1) {
    const group = groupedEvents[index];
    const nextGroup = groupedEvents[index + 1] ?? null;

    const freshMelodic = group.notes
      .filter((item) => !item.isPercussion)
      .map((item) => ({
        ...item,
        remainingMs: item.durationMs,
        isNewOnset: true,
      }));
    const freshDrums = includePercussion
      ? [...new Set(group.notes.filter((item) => item.isPercussion).map((item) => item.midiNote))]
        .slice(0, 2)
      : [];

    // Carry forward melodic notes whose endMs still extends meaningfully into this slice
    const carriedMelodic = carrySustain
      ? sustainingMelodic
        .filter((item) => item.endMs > group.startMs + SUSTAIN_CARRY_MIN_REMAINING_MS)
        .map((item) => ({
          ...item,
          remainingMs: Math.max(25, item.endMs - group.startMs),
          isNewOnset: false,
        }))
      : [];

    const activeMelodicPool = [...freshMelodic, ...carriedMelodic];

    let selectedMelodic = [];
    if (activeMelodicPool.length > 0) {
      if (polyphonic) {
        selectedMelodic = selectPolyphonicVoices(activeMelodicPool, maxPolyphony);
      } else {
        const sortedCandidates = [...freshMelodic].sort((a, b) => (
          chordStrategy === 'lowest' ? a.midiNote - b.midiNote : b.midiNote - a.midiNote
        ));
        selectedMelodic = sortedCandidates.length ? [sortedCandidates[0]] : [];
      }
    }

    // Update sustaining pool for the next slice
    if (carrySustain) {
      const nextSustaining = new Map();
      for (const note of [...carriedMelodic, ...freshMelodic]) {
        const prev = nextSustaining.get(note.midiNote);
        if (!prev || note.endMs > prev.endMs) {
          nextSustaining.set(note.midiNote, note);
        }
      }
      sustainingMelodic = Array.from(nextSustaining.values());
    }

    const tokenParts = selectedMelodic.map((item) => String(item.midiNote));
    for (const drumMidi of freshDrums) {
      tokenParts.push(`D:${drumMidi}`);
    }
    if (tokenParts.length === 0) {
      continue;
    }

    const baseDurationMs = selectedMelodic.length > 0
      ? selectedMelodic.reduce((maxDur, item) => Math.max(maxDur, item.remainingMs), selectedMelodic[0].remainingMs)
      : 80;
    const availableWindowMs = nextGroup
      ? Math.max(25, nextGroup.startMs - group.startMs)
      : baseDurationMs;

    const durationMs = nextGroup
      ? Math.max(20, Math.min(baseDurationMs, Math.max(20, availableWindowMs - 5)))
      : Math.max(25, baseDurationMs);
    const gapMs = nextGroup
      ? Math.max(0, nextGroup.startMs - (group.startMs + durationMs))
      : 120;

    outputSeq.push({
      noteSpec: tokenParts.join('+'),
      durationMs: Math.round(durationMs),
      gapMs: Math.round(gapMs),
    });
  }

  const title = String(options.title || score?.meta?.displayTitle || score?.meta?.title || 'Hina Lyre Score')
    .replace(/[\r\n]+/gu, ' ')
    .trim();
  const modeSummary = polyphonic
    ? `Full MIDI Range (0-127) · Polyphonic up to ${maxPolyphony} voices${includePercussion ? ' + Percussion' : ''}`
    : (snapToLyre21 ? 'Lyre 21-Key Snapped · Monophonic' : 'Full MIDI Range (0-127) · Monophonic');
  const formatSpec = polyphonic
    ? (includePercussion ? 'MIDI_NOTE[+MIDI_NOTE|+D:DRUM],DURATION_MS,GAP_MS' : 'MIDI_NOTE[+MIDI_NOTE...],DURATION_MS,GAP_MS')
    : 'MIDI_NOTE,DURATION_MS,GAP_MS';

  const headerLines = [
    `# Hina Lyre ESP32 SD Card Song (${polyphonic ? 'v4.3 Polyphonic' : 'Monophonic Compat'})`,
    `# Title: ${title}`,
    `# Mode: ${modeSummary}`,
    `# Format: ${formatSpec}`,
  ];
  const bodyLines = outputSeq.map(
    (entry) => `${entry.noteSpec},${entry.durationMs},${entry.gapMs}`,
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
  const filename = options.filename
    || buildEsp32SongFilename(options.title || score?.meta?.displayTitle || score?.meta?.title, 'song');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { filename, textContent };
}
