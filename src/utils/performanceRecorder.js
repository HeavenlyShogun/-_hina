import { DEFAULT_SCORE_PARAMS, KEY_INFO_MAP } from '../constants/music.js';
import { KEY_TO_MIDI_NOTE_MAP } from './midiInputHandler.js';

const RECORDER_PPQ = 480;
const MIN_NOTE_DURATION_MS = 45;
const MAX_NOTE_DURATION_MS = 12000;

const TONE_TO_GM_PROGRAM = Object.freeze({
  piano: { program: 0, name: 'Acoustic Grand Piano', channel: 0, family: 'melody' },
  'acoustic-guitar': { program: 24, name: 'Acoustic Guitar', channel: 0, family: 'chords' },
  'electric-guitar': { program: 27, name: 'Electric Guitar', channel: 0, family: 'chords' },
  bass: { program: 33, name: 'Electric Bass', channel: 0, family: 'bass' },
  drums: { program: 0, name: 'Standard Drum Kit', channel: 9, family: 'drums' },
  violin: { program: 40, name: 'Violin', channel: 0, family: 'melody' },
  cello: { program: 42, name: 'Cello', channel: 0, family: 'bass' },
  'orchestral-harp': { program: 46, name: 'Orchestral Harp', channel: 0, family: 'chords' },
  'concert-flute': { program: 73, name: 'Concert Flute', channel: 0, family: 'melody' },
  glockenspiel: { program: 9, name: 'Glockenspiel', channel: 0, family: 'melody' },
  'tongue-drum': { program: 11, name: 'Steel Tongue Drum', channel: 0, family: 'melody' },
  'retro-saw-synth': { program: 81, name: 'Sawtooth Lead Synth', channel: 0, family: 'melody' },
});

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function msToTicks(ms, bpm, ppq = RECORDER_PPQ) {
  const safeMs = Math.max(0, Number(ms) || 0);
  const safeBpm = Math.max(20, Math.min(300, Number(bpm) || DEFAULT_SCORE_PARAMS.bpm));
  return Math.round((safeMs / 1000) * (safeBpm / 60) * ppq);
}

/**
 * Resolves a MIDI pitch number (0-127) from a live key press event.
 */
export function resolveRecordedMidi({ midi, frequency, key, globalKeyOffset = 0, accidentals = {} } = {}) {
  const offset = Math.round(Number(globalKeyOffset) || 0);
  if (Number.isFinite(Number(midi)) && Number(midi) >= 0 && Number(midi) <= 127) {
    return clamp(Math.round(Number(midi)), 0, 127);
  }
  if (Number.isFinite(Number(frequency)) && Number(frequency) > 0) {
    return clamp(Math.round(69 + 12 * Math.log2(Number(frequency) / 440)), 0, 127);
  }
  if (key && KEY_TO_MIDI_NOTE_MAP.has(key)) {
    const sharpShift = accidentals?.[key] ? 1 : 0;
    return clamp(KEY_TO_MIDI_NOTE_MAP.get(key) + offset + sharpShift, 0, 127);
  }
  if (key && KEY_INFO_MAP[key]?.f) {
    const sharpShift = accidentals?.[key] ? 1 : 0;
    return clamp(Math.round(69 + 12 * Math.log2(KEY_INFO_MAP[key].f / 440)) + offset + sharpShift, 0, 127);
  }
  return null;
}

/**
 * Converts a list of recorded live-playing notes into a valid Slim 3.2 score JSON
 * ready for immediate playback, editing, MIDI export, ESP32 `.txt` export, or JSON backup.
 *
 * @param {Array<{ midi: number, startMs: number, endMs?: number, velocity?: number }>} recordedNotes
 * @param {object} [options]
 * @returns {object} Slim 3.2 score JSON
 */
export function buildRecordedSlimScore(recordedNotes = [], options = {}) {
  const validNotes = (Array.isArray(recordedNotes) ? recordedNotes : [])
    .filter((entry) => entry && Number.isFinite(Number(entry.midi)) && Number.isFinite(Number(entry.startMs)))
    .map((entry) => {
      const startMs = Math.max(0, Number(entry.startMs));
      const rawDuration = Number.isFinite(Number(entry.endMs))
        ? Number(entry.endMs) - startMs
        : Number(entry.durationMs) || 320;
      const durationMs = clamp(rawDuration, MIN_NOTE_DURATION_MS, MAX_NOTE_DURATION_MS);
      const velocity = Number.isFinite(Number(entry.velocity))
        ? clamp(Number(entry.velocity), 0.1, 1)
        : 0.85;
      return {
        midi: clamp(Math.round(Number(entry.midi)), 0, 127),
        startMs,
        durationMs,
        velocity: Math.round(velocity * 100) / 100,
      };
    })
    .sort((a, b) => a.startMs - b.startMs || a.midi - b.midi);

  if (validNotes.length === 0) {
    throw new Error('尚未錄製到任何音符，請先彈奏琴鍵後再停止錄製。');
  }

  const bpm = clamp(Math.round(Number(options.bpm) || DEFAULT_SCORE_PARAMS.bpm), 30, 260);
  const timeSigNum = Math.max(1, Math.min(12, Math.round(Number(options.timeSigNum) || DEFAULT_SCORE_PARAMS.timeSigNum)));
  const timeSigDen = [2, 4, 8, 16].includes(Number(options.timeSigDen)) ? Number(options.timeSigDen) : DEFAULT_SCORE_PARAMS.timeSigDen;
  const primaryTone = Array.isArray(options.tone) ? (options.tone[0] || 'piano') : (options.tone || 'piano');
  const gmMeta = TONE_TO_GM_PROGRAM[primaryTone] ?? TONE_TO_GM_PROGRAM.piano;
  const trimLeadingSilence = options.trimLeadingSilence !== false;
  const originMs = trimLeadingSilence ? validNotes[0].startMs : 0;

  const slimNotes = validNotes.map((entry) => {
    const startTick = Math.max(0, msToTicks(entry.startMs - originMs, bpm, RECORDER_PPQ));
    const durationTicks = Math.max(1, msToTicks(entry.durationMs, bpm, RECORDER_PPQ));
    return [startTick, durationTicks, entry.midi, entry.velocity, 0];
  });

  const timestampLabel = options.timestampLabel
    || new Date().toLocaleTimeString('zh-TW', { hour12: false, hour: '2-digit', minute: '2-digit' }).replace(':', '');
  const title = String(options.title || `即興錄製_${timestampLabel}`).trim() || '即興錄製';

  return {
    version: '3.2-ultra-slim',
    columns: ['startTick', 'durationTicks', 'note', 'velocity', 'trackId'],
    meta: {
      title,
      displayTitle: title,
      sourceType: 'recording',
      originalFormat: 'recording',
      storageFormat: 'hina-slim-score@3.2',
      recordedAt: new Date().toISOString(),
    },
    transport: {
      bpm,
      timeSigNum,
      timeSigDen,
      resolution: RECORDER_PPQ,
    },
    playback: {
      tone: primaryTone,
      globalKeyOffset: 0,
      scaleMode: options.scaleMode ?? DEFAULT_SCORE_PARAMS.scaleMode,
      reverb: options.reverb ?? DEFAULT_SCORE_PARAMS.reverb,
      accidentals: {},
      fixedPitch: true,
      tempoMap: [{ startTick: 0, bpm }],
    },
    tracks: [[gmMeta.name, gmMeta.channel, gmMeta.name, gmMeta.program, gmMeta.family, 0]],
    notes: slimNotes,
  };
}

/**
 * Formats recording duration in milliseconds into `MM:SS.d` with tabular stability.
 */
export function formatRecordingDuration(ms) {
  const safeMs = Math.max(0, Number(ms) || 0);
  const totalSeconds = Math.floor(safeMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const tenths = Math.floor((safeMs % 1000) / 100);
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${tenths}`;
}
