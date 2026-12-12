import { getInstrumentDefinition } from '../constants/instruments.js';
import { TONE_PRESETS, DYNAMIC_TONE_OVERRIDES } from '../constants/tonePresets.js';
import * as Tone from 'tone';

const DEFAULT_RENDER_CONFIG = {
  tone: 'piano',
  velocity: 0.85,
  outputGain: 0.58,
  reverbAmount: 0.34,
};
const LIVE_NOTE_RELEASE_SEC = 0.16;
const SAMPLE_LOAD_TIMEOUT_MS = 8000;
const SOUNDFONT_LOAD_TIMEOUT_MS = 6000;
const TONE_SAMPLER_LOAD_TIMEOUT_MS = 8000;
const AUDIO_SAMPLE_CACHE_NAME = 'hina-audio-samples-v1';
export const MAX_AUDIO_SAMPLE_CACHE_ENTRIES = 160;
const DEFAULT_MIDI_JS_SOUNDFONT_BASE_URL = 'https://gleitz.github.io/midi-js-soundfonts/FluidR3_GM';
const DEFAULT_TONEJS_INSTRUMENTS_BASE_URL = 'https://nbrosowsky.github.io/tonejs-instruments/samples';

function normalizeBaseUrl(rawUrl, fallback) {
  const trimmed = String(rawUrl ?? '').trim().replace(/\/+$/u, '');
  if (!trimmed) return fallback;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return trimmed;
    }
  } catch {}
  return fallback;
}

export function resolveAudioSampleBaseUrls(envMap = import.meta.env ?? {}) {
  return {
    soundfontBaseUrl: normalizeBaseUrl(envMap?.VITE_SOUNDFONT_BASE_URL, DEFAULT_MIDI_JS_SOUNDFONT_BASE_URL),
    toneSamplesBaseUrl: normalizeBaseUrl(envMap?.VITE_TONE_SAMPLES_BASE_URL, DEFAULT_TONEJS_INSTRUMENTS_BASE_URL),
  };
}

const RESOLVED_SAMPLE_BASE_URLS = resolveAudioSampleBaseUrls();
const MIDI_JS_SOUNDFONT_BASE_URL = RESOLVED_SAMPLE_BASE_URLS.soundfontBaseUrl;
const TONEJS_INSTRUMENTS_BASE_URL = RESOLVED_SAMPLE_BASE_URLS.toneSamplesBaseUrl;
const MIDI_JS_SAMPLE_NOTES = [
  'A0', 'C1', 'F1', 'A1',
  'C2', 'F2', 'A2',
  'C3', 'F3', 'A3',
  'C4', 'F4', 'A4',
  'C5', 'F5', 'A5',
  'C6', 'F6', 'A6',
  'C7', 'F7', 'C8',
];
const DENSE_NOTE_GAIN_FLOOR = 0.16;
const DENSE_NOTE_GAIN_ATTACK_SEC = 0.008;
const VOICE_STEAL_FADE_SEC = 0.05;
const MOBILE_MAX_VOICES = 32;
const DESKTOP_MAX_VOICES = 72;
const TONE_SAMPLER_SOURCE = 'tone-sampler';
const TONE_POLYSYNTH_SOURCE = 'tone-polysynth';
const PIANO_TONE_SHAPING = {
  highShelfFrequency: 3000,
  highShelfMinGain: -6,
  highShelfMaxGain: -12,
  lowpassMinFrequency: 3000,
  lowpassMaxFrequency: 13200,
};

const VALID_OSCILLATOR_TYPES = new Set(['sine', 'square', 'sawtooth', 'triangle']);

// Complete GM Drum Map (MIDI 35..81) -> verified Pearl Master Studio kit pieces with natural fixed playbackRate
const GM_DRUM_PIECE_MAP = {
  35: { piece: 'kick', rate: 0.94 },
  36: { piece: 'kick', rate: 1.0 },
  37: { piece: 'snare', rate: 1.28, gain: 0.72 },
  38: { piece: 'snare', rate: 1.0 },
  39: { piece: 'snare', rate: 1.18, gain: 0.85 },
  40: { piece: 'snare', rate: 1.08 },
  41: { piece: 'tom-low', rate: 0.88 },
  42: { piece: 'hihat-closed', rate: 1.0 },
  43: { piece: 'tom-low', rate: 1.0 },
  44: { piece: 'hihat-closed', rate: 0.92, gain: 0.85 },
  45: { piece: 'tom-mid', rate: 0.92 },
  46: { piece: 'hihat-open', rate: 1.0 },
  47: { piece: 'tom-mid', rate: 1.04 },
  48: { piece: 'tom-high', rate: 0.98 },
  49: { piece: 'crash', rate: 1.0 },
  50: { piece: 'tom-high', rate: 1.14 },
  51: { piece: 'ride', rate: 1.0 },
  52: { piece: 'crash', rate: 0.86 },
  53: { piece: 'ride', rate: 1.22 },
  54: { piece: 'hihat-open', rate: 1.26, gain: 0.72 },
  55: { piece: 'crash', rate: 1.18, gain: 0.85 },
  56: { piece: 'snare', rate: 1.38, gain: 0.65 },
  57: { piece: 'crash', rate: 1.08 },
  59: { piece: 'ride', rate: 1.08 },
};

function resolveGmDrumPiece(midi) {
  const rounded = Math.round(Number(midi) || 36);
  if (GM_DRUM_PIECE_MAP[rounded]) {
    return GM_DRUM_PIECE_MAP[rounded];
  }
  if (rounded <= 36) return { piece: 'kick', rate: 1.0 };
  if (rounded <= 40) return { piece: 'snare', rate: 1.0 };
  if (rounded === 42 || rounded === 44) return { piece: 'hihat-closed', rate: 1.0 };
  if (rounded === 46) return { piece: 'hihat-open', rate: 1.0 };
  if (rounded <= 45) return { piece: 'tom-low', rate: 1.0 };
  if (rounded <= 48) return { piece: 'tom-mid', rate: 1.0 };
  if (rounded <= 50) return { piece: 'tom-high', rate: 1.0 };
  if (rounded === 51 || rounded === 53 || rounded === 59) return { piece: 'ride', rate: 1.0 };
  if (rounded >= 52 && rounded <= 58) return { piece: 'crash', rate: 1.0 };
  if (rounded >= 60 && rounded <= 68) return { piece: 'tom-high', rate: 1.18, gain: 0.82 };
  return { piece: 'hihat-closed', rate: 1.15, gain: 0.78 };
}

export const SAMPLE_LIBRARY_CONFIG = {
  // Core resident 88-key Piano — exact verified ToneJS Instruments WAV files (all HTTP 200)
  piano: {
    source: 'direct',
    pinned: true,
    baseUrl: `${TONEJS_INSTRUMENTS_BASE_URL}/piano/`,
    samples: [
      { noteName: 'C1', url: 'C1.wav' },
      { noteName: 'A1', url: 'A1.wav' },
      { noteName: 'C2', url: 'C2.wav' },
      { noteName: 'F2', url: 'F2.wav' },
      { noteName: 'A2', url: 'A2.wav' },
      { noteName: 'C3', url: 'C3.wav' },
      { noteName: 'F3', url: 'F3.wav' },
      { noteName: 'A3', url: 'A3.wav' },
      { noteName: 'C4', url: 'C4.wav' },
      { noteName: 'F4', url: 'F4.wav' },
      { noteName: 'A4', url: 'A4.wav' },
      { noteName: 'C5', url: 'C5.wav' },
      { noteName: 'F5', url: 'F5.wav' },
      { noteName: 'A5', url: 'A5.wav' },
      { noteName: 'C6', url: 'C6.wav' },
      { noteName: 'C7', url: 'C7.wav' },
      { noteName: 'A7', url: 'A7.wav' },
      { noteName: 'C8', url: 'C8.wav' },
    ],
  },
  'acoustic-guitar': {
    source: 'direct',
    baseUrl: `${TONEJS_INSTRUMENTS_BASE_URL}/guitar-acoustic/`,
    samples: [
      { noteName: 'D2', url: 'D2.wav' },
      { noteName: 'E2', url: 'E2.wav' },
      { noteName: 'F2', url: 'F2.wav' },
      { noteName: 'A2', url: 'A2.wav' },
      { noteName: 'D3', url: 'D3.wav' },
      { noteName: 'F3', url: 'F3.wav' },
      { noteName: 'G3', url: 'G3.wav' },
      { noteName: 'B3', url: 'B3.wav' },
      { noteName: 'C4', url: 'C4.wav' },
      { noteName: 'D4', url: 'D4.wav' },
      { noteName: 'E4', url: 'E4.wav' },
      { noteName: 'G4', url: 'G4.wav' },
      { noteName: 'A4', url: 'A4.wav' },
      { noteName: 'B4', url: 'B4.wav' },
      { noteName: 'C5', url: 'C5.wav' },
    ],
  },
  cello: {
    source: 'direct',
    baseUrl: `${TONEJS_INSTRUMENTS_BASE_URL}/cello/`,
    samples: [
      { noteName: 'C2', url: 'C2.wav' },
      { noteName: 'E2', url: 'E2.wav' },
      { noteName: 'G2', url: 'G2.wav' },
      { noteName: 'A2', url: 'A2.wav' },
      { noteName: 'C3', url: 'C3.wav' },
      { noteName: 'E3', url: 'E3.wav' },
      { noteName: 'G3', url: 'G3.wav' },
      { noteName: 'A3', url: 'A3.wav' },
      { noteName: 'C4', url: 'C4.wav' },
      { noteName: 'E4', url: 'E4.wav' },
      { noteName: 'G4', url: 'G4.wav' },
      { noteName: 'A4', url: 'A4.wav' },
      { noteName: 'C5', url: 'C5.wav' },
    ],
  },
  harp: {
    source: 'direct',
    baseUrl: `${TONEJS_INSTRUMENTS_BASE_URL}/harp/`,
    samples: [
      { noteName: 'C3', url: 'C3.wav' },
      { noteName: 'E3', url: 'E3.wav' },
      { noteName: 'G3', url: 'G3.wav' },
      { noteName: 'B3', url: 'B3.wav' },
      { noteName: 'D4', url: 'D4.wav' },
      { noteName: 'F4', url: 'F4.wav' },
      { noteName: 'A4', url: 'A4.wav' },
      { noteName: 'C5', url: 'C5.wav' },
      { noteName: 'E5', url: 'E5.wav' },
      { noteName: 'G5', url: 'G5.wav' },
      { noteName: 'B5', url: 'B5.wav' },
    ],
  },
  flute: {
    source: 'direct',
    baseUrl: `${TONEJS_INSTRUMENTS_BASE_URL}/flute/`,
    samples: [
      { noteName: 'C4', url: 'C4.wav' },
      { noteName: 'E4', url: 'E4.wav' },
      { noteName: 'A4', url: 'A4.wav' },
      { noteName: 'C5', url: 'C5.wav' },
      { noteName: 'E5', url: 'E5.wav' },
      { noteName: 'A5', url: 'A5.wav' },
      { noteName: 'C6', url: 'C6.wav' },
      { noteName: 'E6', url: 'E6.wav' },
      { noteName: 'A6', url: 'A6.wav' },
      { noteName: 'C7', url: 'C7.wav' },
    ],
  },
  'tongue-drum': {
    source: 'midi-js-mp3',
    instrument: 'vibraphone',
    samples: MIDI_JS_SAMPLE_NOTES,
  },
  'steel-drums': {
    source: 'midi-js-mp3',
    instrument: 'steel_drums',
    samples: MIDI_JS_SAMPLE_NOTES,
  },
  'electric-guitar-clean': {
    source: 'midi-js-mp3',
    instrument: 'electric_guitar_clean',
    samples: MIDI_JS_SAMPLE_NOTES,
  },
  'pearl-acoustic-drums': {
    source: 'direct',
    isDrumKit: true,
    baseUrl: 'https://oramics.github.io/sampled/DRUMS/pearl-master-studio/samples/',
    samples: [
      { noteName: 'C2', midi: 36, piece: 'kick', url: 'kick-01.wav' },
      { noteName: 'D2', midi: 38, piece: 'snare', url: 'snare-01.wav' },
      { noteName: 'F2', midi: 41, piece: 'tom-low', url: 'tom-03.wav' },
      { noteName: 'F#2', midi: 42, piece: 'hihat-closed', url: 'hihat-closed.wav' },
      { noteName: 'G2', midi: 43, piece: 'tom-mid', url: 'tom-02.wav' },
      { noteName: 'A#2', midi: 46, piece: 'hihat-open', url: 'hihat-open.wav' },
      { noteName: 'B2', midi: 47, piece: 'tom-high', url: 'tom-01.wav' },
      { noteName: 'C#3', midi: 49, piece: 'crash', url: 'crash-01.wav' },
      { noteName: 'D#3', midi: 51, piece: 'ride', url: 'ride-01.wav' },
    ],
  },
};

const GM_PROGRAM_SOUNDFONTS = [
  'acoustic_grand_piano', 'bright_acoustic_piano', 'electric_grand_piano', 'honkytonk_piano',
  'electric_piano_1', 'electric_piano_2', 'harpsichord', 'clavinet',
  'celesta', 'glockenspiel', 'music_box', 'vibraphone', 'marimba', 'xylophone', 'tubular_bells', 'dulcimer',
  'drawbar_organ', 'percussive_organ', 'rock_organ', 'church_organ', 'reed_organ', 'accordion', 'harmonica', 'tango_accordion',
  'acoustic_guitar_nylon', 'acoustic_guitar_steel', 'electric_guitar_jazz', 'electric_guitar_clean', 'electric_guitar_muted', 'overdriven_guitar', 'distortion_guitar', 'guitar_harmonics',
  'acoustic_bass', 'electric_bass_finger', 'electric_bass_pick', 'fretless_bass', 'slap_bass_1', 'slap_bass_2', 'synth_bass_1', 'synth_bass_2',
  'violin', 'viola', 'cello', 'contrabass', 'tremolo_strings', 'pizzicato_strings', 'orchestral_harp', 'timpani',
  'string_ensemble_1', 'string_ensemble_2', 'synth_strings_1', 'synth_strings_2', 'choir_aahs', 'voice_oohs', 'synth_choir', 'orchestra_hit',
  'trumpet', 'trombone', 'tuba', 'muted_trumpet', 'french_horn', 'brass_section', 'synth_brass_1', 'synth_brass_2',
  'soprano_sax', 'alto_sax', 'tenor_sax', 'baritone_sax', 'oboe', 'english_horn', 'bassoon', 'clarinet',
  'piccolo', 'flute', 'recorder', 'pan_flute', 'blown_bottle', 'shakuhachi', 'whistle', 'ocarina',
  'lead_1_square', 'lead_2_sawtooth', 'lead_3_calliope', 'lead_4_chiff', 'lead_5_charang', 'lead_6_voice', 'lead_7_fifths', 'lead_8_bass__lead',
  'pad_1_new_age', 'pad_2_warm', 'pad_3_polysynth', 'pad_4_choir', 'pad_5_bowed', 'pad_6_metallic', 'pad_7_halo', 'pad_8_sweep',
  'fx_1_rain', 'fx_2_soundtrack', 'fx_3_crystal', 'fx_4_atmosphere', 'fx_5_brightness', 'fx_6_goblins', 'fx_7_echoes', 'fx_8_scifi',
  'sitar', 'banjo', 'shamisen', 'koto', 'kalimba', 'bagpipe', 'fiddle', 'shanai',
  'tinkle_bell', 'agogo', 'steel_drums', 'woodblock', 'taiko_drum', 'melodic_tom', 'synth_drum', 'reverse_cymbal',
  'guitar_fret_noise', 'breath_noise', 'seashore', 'bird_tweet', 'telephone_ring', 'helicopter', 'applause', 'gunshot',
];

function soundfontNameFromMidiInstrument(instrumentName, programNumber) {
  const programIndex = Number(programNumber);
  if (Number.isInteger(programIndex) && programIndex >= 0 && programIndex < GM_PROGRAM_SOUNDFONTS.length) {
    return GM_PROGRAM_SOUNDFONTS[programIndex];
  }

  const normalized = String(instrumentName || '')
    .trim()
    .toLowerCase()
    .replace(/\(([^)]+)\)/gu, '$1')
    .replace(/[^a-z0-9]+/gu, '_')
    .replace(/^_+|_+$/gu, '');

  return normalized || 'acoustic_grand_piano';
}

class BaseInstrumentAdapter {
  constructor(engine, id) {
    this.engine = engine;
    this.id = id;
    this.definition = getInstrumentDefinition(id);
  }

  getRenderPreset(presets = TONE_PRESETS) {
    return presets[this.id] ?? null;
  }

  async prepare() {
    return null;
  }
}

class SampledInstrumentAdapter extends BaseInstrumentAdapter {
  async prepare(presets = TONE_PRESETS) {
    const preset = this.getRenderPreset(presets);
    if (!preset?.sampleSet) {
      return null;
    }

    if (preset.nonBlockingSampleLoad) {
      this.engine.loadSampleSet(preset.sampleSet).catch((error) => {
        console.warn(`Sampler "${preset.sampleSet}" is unavailable. Using synth fallback.`, error);
        return null;
      });
      return null;
    }

    return this.engine.loadSampleSet(preset.sampleSet);
  }
}

class SynthesizedInstrumentAdapter extends BaseInstrumentAdapter {
  async prepare() {
    return null;
  }
}

function createImpulseResponse(context, duration = 2.6, decay = 2.4) {
  const safeDuration = Math.max(Number(duration) || 0, 0.2);
  const safeDecay = Math.max(Number(decay) || 0, 0.1);
  const frameCount = Math.floor(context.sampleRate * safeDuration);
  const impulse = context.createBuffer(2, frameCount, context.sampleRate);

  for (let channel = 0; channel < impulse.numberOfChannels; channel += 1) {
    const data = impulse.getChannelData(channel);
    for (let index = 0; index < frameCount; index += 1) {
      const decayPosition = 1 - index / frameCount;
      const stereoSkew = channel === 0 ? 0.92 : 1;
      data[index] = (Math.random() * 2 - 1) * (decayPosition ** safeDecay) * stereoSkew;
    }
  }

  return impulse;
}

function compareVoicePriority(a, b, now) {
  if (a.isReleased !== b.isReleased) {
    return a.isReleased ? -1 : 1;
  }

  const aImp = Number(a.importance ?? 0);
  const bImp = Number(b.importance ?? 0);
  if (aImp !== bImp) {
    return aImp - bImp;
  }

  const aRemaining = Math.max(0, (a.endTime ?? Infinity) - now);
  const bRemaining = Math.max(0, (b.endTime ?? Infinity) - now);
  if (aRemaining !== bRemaining) {
    return aRemaining - bRemaining;
  }

  return (a.startTime ?? 0) - (b.startTime ?? 0);
}

function normalizeOscillatorType(type, fallback = 'triangle') {
  return VALID_OSCILLATOR_TYPES.has(type) ? type : fallback;
}

function noteNameToMidi(noteName) {
  const match = /^([A-G])([sb#]?)(-?\d+)$/u.exec(String(noteName || ''));
  if (!match) return null;

  const [, letter, accidental, octaveText] = match;
  const semitones = {
    C: 0,
    D: 2,
    E: 4,
    F: 5,
    G: 7,
    A: 9,
    B: 11,
  };
  let midi = (Number(octaveText) + 1) * 12 + semitones[letter];
  if (accidental === '#' || accidental === 's') midi += 1;
  if (accidental === 'b') midi -= 1;
  return midi;
}

function midiToFrequency(midi) {
  return 440 * 2 ** ((midi - 69) / 12);
}

function frequencyToMidi(frequency) {
  return 69 + (12 * Math.log2(frequency / 440));
}

function midiToNoteName(midi) {
  const safeMidi = Math.max(0, Math.min(127, Math.round(Number(midi) || 0)));
  const octave = Math.floor(safeMidi / 12) - 1;
  const pitchClass = ((safeMidi % 12) + 12) % 12;
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  return `${names[pitchClass] ?? 'C'}${octave}`;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function getPianoTimbreCurve(frequency, velocity = DEFAULT_RENDER_CONFIG.velocity) {
  const midi = frequencyToMidi(frequency);
  const normalizedVelocity = clamp(Number(velocity) || DEFAULT_RENDER_CONFIG.velocity, 0.05, 1);
  const lowWeight = clamp((60 - midi) / 24, 0, 1);
  const highWeight = clamp((midi - 68) / 24, 0, 1);
  const bodyWeight = 1 - clamp(Math.abs(midi - 52) / 30, 0, 1);
  const upperRegisterWeight = clamp((midi - 72) / 24, 0, 1);
  const softTouchWeight = 1 - normalizedVelocity;
  const velocityBrightness = 0.58 + normalizedVelocity * 0.62;
  const lowpassFrequency = clamp(
    frequency * (9.2 - upperRegisterWeight * 4.6) * velocityBrightness,
    PIANO_TONE_SHAPING.lowpassMinFrequency,
    PIANO_TONE_SHAPING.lowpassMaxFrequency,
  );

  return {
    midi,
    velocity: normalizedVelocity,
    gain: 0.96 + lowWeight * 0.13 - upperRegisterWeight * 0.24 - softTouchWeight * 0.05,
    lowShelfGain: 1.5 + lowWeight * 3.2,
    bodyGain: 1.2 + bodyWeight * 2.1,
    presenceGain: 0.7 + highWeight * 0.9 - upperRegisterWeight * 1.35 - softTouchWeight * 0.55,
    highShelfFrequency: PIANO_TONE_SHAPING.highShelfFrequency,
    highShelfGain: PIANO_TONE_SHAPING.highShelfMinGain
      + (PIANO_TONE_SHAPING.highShelfMaxGain - PIANO_TONE_SHAPING.highShelfMinGain)
        * clamp(upperRegisterWeight + softTouchWeight * 0.35, 0, 1),
    lowpassFrequency,
    lowpassQ: 0.38 - upperRegisterWeight * 0.12,
    hammerBandFrequency: clamp(1450 + highWeight * 2100 - lowWeight * 420, 900, 3900),
    hammerHighpassFrequency: clamp(380 + highWeight * 420, 320, 900),
    hammerGain: 1.08 - lowWeight * 0.16 - upperRegisterWeight * 0.38 + normalizedVelocity * 0.18,
    releaseScale: 1 - upperRegisterWeight * 0.62 - softTouchWeight * 0.08,
  };
}

function createPianoToneNodes(context, timbreCurve) {
  if (!timbreCurve) {
    return [];
  }

  const lowShelf = context.createBiquadFilter();
  lowShelf.type = 'lowshelf';
  lowShelf.frequency.value = 180;
  lowShelf.gain.value = timbreCurve.lowShelfGain;

  const bodyPeak = context.createBiquadFilter();
  bodyPeak.type = 'peaking';
  bodyPeak.frequency.value = 360;
  bodyPeak.Q.value = 0.85;
  bodyPeak.gain.value = timbreCurve.bodyGain;

  const presencePeak = context.createBiquadFilter();
  presencePeak.type = 'peaking';
  presencePeak.frequency.value = 2600;
  presencePeak.Q.value = 0.75;
  presencePeak.gain.value = timbreCurve.presenceGain;

  const highShelf = context.createBiquadFilter();
  highShelf.type = 'highshelf';
  highShelf.frequency.value = timbreCurve.highShelfFrequency;
  highShelf.gain.value = timbreCurve.highShelfGain;

  const toneLimit = context.createBiquadFilter();
  toneLimit.type = 'lowpass';
  toneLimit.frequency.value = timbreCurve.lowpassFrequency;
  toneLimit.Q.value = timbreCurve.lowpassQ;

  // Piano tuning guide:
  // - highShelfGain spans about -6 to -12 dB above 3 kHz; lower it for darker treble.
  // - Lower lowpassFrequency if high notes still feel digital or piercing.
  // - Velocity feeds lowpassFrequency, so soft notes stay warmer and hard notes open up.
  // - Raise presenceGain only if notes lose definition around the melody range.
  return [lowShelf, bodyPeak, presencePeak, highShelf, toneLimit];
}

function connectNodeChain(sourceNode, nodes, destinationNode) {
  if (!nodes.length) {
    sourceNode.connect(destinationNode);
    return;
  }

  sourceNode.connect(nodes[0]);
  nodes.forEach((node, index) => {
    node.connect(nodes[index + 1] ?? destinationNode);
  });
}

async function fetchWithTimeout(url, options = {}, timeoutMs = SAMPLE_LOAD_TIMEOUT_MS) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timeoutId = controller
    ? window.setTimeout(() => controller.abort(), timeoutMs)
    : null;

  try {
    return await fetch(url, {
      ...options,
      ...(controller ? { signal: controller.signal } : {}),
    });
  } finally {
    if (timeoutId !== null) {
      window.clearTimeout(timeoutId);
    }
  }
}

function canUseAudioCache(url, options = {}) {
  return typeof caches !== 'undefined'
    && (!options.method || String(options.method).toUpperCase() === 'GET')
    && /^https?:\/\//iu.test(String(url || ''));
}

export async function trimAudioSampleCache(cache, maxEntries = MAX_AUDIO_SAMPLE_CACHE_ENTRIES) {
  if (!cache || typeof cache.keys !== 'function' || typeof cache.delete !== 'function') {
    return 0;
  }
  const safeMax = Math.max(1, Number(maxEntries) || MAX_AUDIO_SAMPLE_CACHE_ENTRIES);
  const keys = await cache.keys();
  if (keys.length <= safeMax) {
    return 0;
  }
  const excessCount = keys.length - safeMax;
  await Promise.all(keys.slice(0, excessCount).map((key) => cache.delete(key)));
  return excessCount;
}

async function fetchCachedWithTimeout(url, options = {}, timeoutMs = SAMPLE_LOAD_TIMEOUT_MS) {
  if (!canUseAudioCache(url, options)) {
    return fetchWithTimeout(url, options, timeoutMs);
  }

  let cache;
  let request;
  try {
    request = new Request(url, options);
    cache = await caches.open(AUDIO_SAMPLE_CACHE_NAME);
    const cached = await cache.match(request);
    if (cached) {
      return cached;
    }
  } catch {
    cache = null;
    request = null;
  }

  const response = await fetchWithTimeout(url, options, timeoutMs);
  if (response.ok && cache && request) {
    try {
      await cache.put(request, response.clone());
      await trimAudioSampleCache(cache, MAX_AUDIO_SAMPLE_CACHE_ENTRIES);
    } catch (error) {
      // If browser storage quota was hit, prune oldest half of cached samples and retry once
      try {
        await trimAudioSampleCache(cache, Math.floor(MAX_AUDIO_SAMPLE_CACHE_ENTRIES / 2));
        await cache.put(request, response.clone());
      } catch (retryError) {
        console.warn(`Audio sample cache write failed for "${url}".`, retryError || error);
      }
    }
  }

  return response;
}

function rampAudioParamToSilence(param, releaseStartTime, stopAtTime, fallbackValue = 0.0001) {
  if (!param) return;

  const safeStart = Math.max(Number(releaseStartTime) || 0, 0);
  const safeEnd = Math.max(Number(stopAtTime) || 0, safeStart + 0.005);
  const floor = 0.0001;

  if (typeof param.cancelAndHoldAtTime === 'function') {
    param.cancelAndHoldAtTime(safeStart);
  } else {
    param.cancelScheduledValues(safeStart);
    param.setValueAtTime(Math.max(Number(param.value) || fallbackValue, floor), safeStart);
  }

  param.linearRampToValueAtTime(floor, safeEnd);
}

function normalizeMidiJsNoteName(noteName) {
  return String(noteName || '').replace('s', '#');
}

function resolveSampleUrl(baseUrl, url) {
  if (!url) {
    return null;
  }

  if (/^(?:https?:)?\/\//iu.test(url) || String(url).startsWith('data:')) {
    return url;
  }

  if (!baseUrl) {
    return url;
  }

  return `${String(baseUrl).replace(/\/?$/u, '/')}${String(url).replace(/^\/+/u, '')}`;
}

function parseLooseJsonObject(rawSource) {
  const source = String(rawSource || '').trim();
  try {
    return JSON.parse(source);
  } catch {
    // Strip trailing commas before closing braces/brackets while preserving string literals.
    let normalized = '';
    let inQuote = null;
    let escaped = false;

    for (let index = 0; index < source.length; index += 1) {
      const char = source[index];
      if (inQuote) {
        if (escaped) {
          normalized += char;
          escaped = false;
          continue;
        }
        if (char === '\\') {
          normalized += char;
          escaped = true;
          continue;
        }
        if (char === inQuote) {
          normalized += '"';
          inQuote = null;
          continue;
        }
        normalized += (char === '"' && inQuote === '\'') ? '\\"' : char;
        continue;
      }

      if (char === '"' || char === '\'') {
        inQuote = char;
        normalized += '"';
        continue;
      }

      if (char === ',') {
        let lookahead = index + 1;
        while (lookahead < source.length && /\s/u.test(source[lookahead])) {
          lookahead += 1;
        }
        if (source[lookahead] === '}' || source[lookahead] === ']') {
          continue;
        }
      }

      normalized += char;
    }

    return JSON.parse(normalized);
  }
}

function parseMidiJsSoundfont(text, instrument) {
  const source = String(text || '').trim();
  const assignment = `MIDI.Soundfont.${instrument} =`;
  const assignmentIndex = source.lastIndexOf(assignment);
  if (assignmentIndex < 0) {
    throw new Error(`SoundFont assignment for "${instrument}" was not found.`);
  }

  const objectStart = source.indexOf('{', assignmentIndex + assignment.length);
  if (objectStart < 0) {
    throw new Error(`SoundFont data for "${instrument}" is empty.`);
  }

  const soundfontSource = source.slice(objectStart).trim().replace(/;\s*$/u, '');
  const soundfont = parseLooseJsonObject(soundfontSource);
  if (!soundfont || typeof soundfont !== 'object' || Array.isArray(soundfont) || !Object.keys(soundfont).length) {
    throw new Error(`SoundFont data for "${instrument}" contains no samples.`);
  }

  return soundfont;
}

export class AudioEngine {
  static get MAX_VOICES() {
    if (typeof window === 'undefined') return DESKTOP_MAX_VOICES;
    return ('ontouchstart' in window || Number(window.innerWidth) <= 768)
      ? MOBILE_MAX_VOICES
      : DESKTOP_MAX_VOICES;
  }

  constructor() {
    this.audioContext = null;
    this.compressor = null;
    this.masterOutput = null;
    this.reverbConvolver = null;
    this.reverbBus = null;
    this.reverbWetGain = null;
    this.noiseBuffer = null;
    this.shortNoiseBuffer = null;
    this.breathNoiseBuffer = null;
    this.activeVoices = new Set();
    this.activeLiveVoices = new Map();
    this.sampleSets = new Map();
    this.sampleSetLoads = new Map();
    this.failedSampleLoads = new Map();
    this.toneSamplers = new Map();
    this.toneSamplerLoads = new Map();
    this.tonePolySynths = new Map();
    this.toneContext = null;
    this.instrumentAdapters = new Map();
    this.sourcePreference = 'auto';
  }

  setSourcePreference(preference = 'auto') {
    const allowed = new Set(['auto', 'sampled', 'synthesized']);
    this.sourcePreference = allowed.has(preference) ? preference : 'auto';
    return this.sourcePreference;
  }

  getSourcePreference() {
    return this.sourcePreference || 'auto';
  }

  init() {
    if (this.audioContext) return this.audioContext;

    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) {
      throw new Error('Web Audio API is not supported in this browser.');
    }

    const context = new AudioContextClass();

    const compressor = context.createDynamicsCompressor();
    compressor.threshold.value = -10;
    compressor.knee.value = 8;
    compressor.ratio.value = 12;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.16;

    const reverbBus = context.createGain();
    reverbBus.gain.value = 1;

    const convolver = context.createConvolver();
    convolver.buffer = createImpulseResponse(context, 2.8, 2.6);

    const reverbTone = context.createBiquadFilter();
    reverbTone.type = 'lowpass';
    reverbTone.frequency.value = 4600;
    reverbTone.Q.value = 0.4;

    const reverbWetGain = context.createGain();
    reverbWetGain.gain.value = 1;

    reverbBus.connect(convolver);
    convolver.connect(reverbTone);
    reverbTone.connect(reverbWetGain);
    const masterOutput = context.createGain();
    masterOutput.gain.value = 0.86;

    reverbWetGain.connect(compressor);
    compressor.connect(masterOutput);
    masterOutput.connect(context.destination);

    this.audioContext = context;
    this.bindToneContext(context);
    this.compressor = compressor;
    this.masterOutput = masterOutput;
    this.reverbConvolver = convolver;
    this.reverbBus = reverbBus;
    this.reverbWetGain = reverbWetGain;
    this.noiseBuffer = this.createNoiseBuffer(context, 0.06, true);
    this.shortNoiseBuffer = this.createNoiseBuffer(context, 0.015, false);
    this.breathNoiseBuffer = this.createNoiseBuffer(context, 0.8, false);

    return this.audioContext;
  }

  isInitialized() {
    return Boolean(this.audioContext);
  }

  bindToneContext(context) {
    if (!context || this.toneContext === context) {
      return;
    }

    try {
      Tone.setContext(context, true);
    } catch {
      Tone.setContext(context);
    }
    this.toneContext = context;
  }

  unlockSync() {
    const context = this.init();
    this.bindToneContext(context);

    const tasks = [];
    if (context.state === 'suspended' || context.state === 'interrupted') {
      try {
        const resumePromise = context.resume();
        if (resumePromise && typeof resumePromise.then === 'function') {
          tasks.push(resumePromise.catch(() => null));
        }
      } catch {}
    }

    try {
      const tonePromise = Tone.start?.();
      if (tonePromise && typeof tonePromise.then === 'function') {
        tasks.push(tonePromise.catch(() => null));
      }
    } catch {}

    if (!tasks.length) {
      return Promise.resolve(context);
    }

    return Promise.all(tasks).then(() => context);
  }

  async resume() {
    return this.unlockSync();
  }

  preloadCorePiano() {
    if (this.sourcePreference === 'synthesized') {
      return Promise.resolve(null);
    }
    return this.loadSampleSet('piano').catch((error) => {
      console.warn('Core resident piano preload failed.', error);
      return null;
    });
  }

  async prepareTone(tone, playback = {}) {
    const context = this.init();
    const effectivePreference = playback?.sourcePreference ?? this.sourcePreference ?? 'auto';
    if (effectivePreference === 'synthesized') {
      return context;
    }

    // Keep the core grand piano permanently warm & resident in memory
    if (!this.sampleSets.has('piano') && !this.sampleSetLoads.has('piano')) {
      this.preloadCorePiano();
    }

    const requestedToneNames = this.normalizeToneList(tone);
    const toneNames = [...new Set([
      ...requestedToneNames,
      ...(Array.isArray(playback?.extraToneNames) ? playback.extraToneNames : []),
    ].filter((toneName) => getInstrumentDefinition(toneName) || TONE_PRESETS[toneName]))];
    const midiOriginalSampleSets = requestedToneNames.includes('midi-original')
      ? [...new Set((playback?.midiOriginalSampleSets ?? []).filter(Boolean))]
      : [];

    // Deduplicated single-fetch loading into Web Audio AudioBuffers (avoids redundant Tone.Sampler double-fetch
    // and ensures every instrument passes through reverbBus, pianoTimbre, and accurate drum mapping).
    await Promise.all([
      ...toneNames.map((toneName) => {
        const adapter = this.getInstrumentAdapter(toneName);
        if (adapter) {
          return adapter.prepare(TONE_PRESETS).catch((error) => {
            console.warn(`Instrument "${toneName}" is unavailable. Falling back to synth playback.`, error);
            return null;
          });
        }

        const config = this.resolveRenderConfig({ tone: toneName }, 1);
        if (config.engine === 'polysynth') {
          return this.getTonePolySynth(toneName, config);
        }
        if (config.engine !== 'sampler' || !config.sampleSet) {
          return null;
        }

        return this.loadSampleSet(config.sampleSet).catch((error) => {
          console.warn(`Sampler "${config.sampleSet}" is unavailable. Falling back to synth playback.`, error);
          return null;
        });
      }),
      ...midiOriginalSampleSets.map((sampleSet) => this.loadSampleSet(sampleSet).catch((error) => {
        console.warn(`MIDI original sampler "${sampleSet}" is unavailable.`, error);
        return null;
      })),
    ]);
    return context;
  }

  getCurrentTime() {
    return this.audioContext ? this.audioContext.currentTime : 0;
  }

  setReverbEnabled(enabled, wetLevel = 1) {
    if (!this.audioContext || !this.reverbWetGain) return;

    const now = this.audioContext.currentTime;
    const nextValue = enabled ? Math.max(Number(wetLevel) || 0, 0) : 0;

    try {
      this.reverbWetGain.gain.cancelScheduledValues(now);
      this.reverbWetGain.gain.setTargetAtTime(nextValue, now, enabled ? 0.12 : 0.06);
    } catch {}
  }

  getToneLoadStatus(tone, playback = {}) {
    const effectivePreference = playback?.sourcePreference ?? this.sourcePreference ?? 'auto';
    if (effectivePreference === 'synthesized') {
      return 'synthesized';
    }
    const toneNames = this.normalizeToneList(tone);
    const statuses = toneNames.map((toneName) => {
      const definition = getInstrumentDefinition(toneName);
      const preset = this.getTonePreset(toneName);
      if (definition?.type === 'synthesized' || preset?.engine === 'polysynth' || !preset?.sampleSet) {
        return 'synthesized';
      }
      const sampleSetId = preset.sampleSet;
      if (this.toneSamplers.get(sampleSetId)?.loaded || this.sampleSets.has(sampleSetId)) {
        return 'ready';
      }
      if (this.toneSamplerLoads.has(sampleSetId) || this.sampleSetLoads.has(sampleSetId)) {
        return 'loading';
      }
      return 'idle';
    });
    if (statuses.includes('loading')) return 'loading';
    if (statuses.every((s) => s === 'synthesized')) return 'synthesized';
    if (statuses.some((s) => s === 'ready')) return 'ready';
    return 'idle';
  }

  async prepareToneWithDeadline(tone, playback = {}, maxWaitMs = 3200) {
    const context = this.init();
    const effectivePreference = playback?.sourcePreference ?? this.sourcePreference ?? 'auto';
    if (effectivePreference === 'synthesized') {
      return context;
    }

    const loadStatus = this.getToneLoadStatus(tone, playback);
    const preparePromise = this.prepareTone(tone, playback).catch((error) => {
      console.warn(`Failed to prepare tone "${tone}". Continuing with synth fallback.`, error);
      return context;
    });

    if (loadStatus === 'ready' || loadStatus === 'synthesized' || maxWaitMs <= 0) {
      return context;
    }

    let timeoutId = null;
    await Promise.race([
      preparePromise,
      new Promise((resolve) => {
        timeoutId = window.setTimeout(resolve, maxWaitMs);
      }),
    ]);
    if (timeoutId !== null) {
      window.clearTimeout(timeoutId);
    }

    return context;
  }

  async previewTone(tone, options = {}) {
    const unlockPromise = this.unlockSync();
    const context = await unlockPromise;
    const targetTone = tone || DEFAULT_RENDER_CONFIG.tone;
    const toneNames = this.normalizeToneList(targetTone);
    const primaryDef = getInstrumentDefinition(toneNames[0]);
    const defaultNote = options.noteName || primaryDef?.defaultTestNote || 'C4';
    const midi = noteNameToMidi(defaultNote) ?? 60;
    const freq = Number(options.frequency) || midiToFrequency(midi);
    const sourcePreference = options.sourcePreference ?? this.sourcePreference ?? 'auto';
    const safeOutputGain = Number.isFinite(Number(options.outputGain))
      ? Math.max(0, Math.min(1.4, Number(options.outputGain)))
      : 0.68;

    if (sourcePreference !== 'synthesized') {
      await this.prepareToneWithDeadline(targetTone, {
        sourcePreference,
        ...(options.sampleSet ? { midiOriginalSampleSets: [options.sampleSet] } : {}),
      }, 2800).catch(() => null);
    }

    const now = context.currentTime + 0.01;
    const isDrums = toneNames.includes('drums') || toneNames.includes('acoustic-drums') || options.sampleSet === 'pearl-acoustic-drums';
    if (isDrums) {
      // Audition a crisp 4-beat band groove (Kick -> Hi-Hat -> Snare -> Kick+Crash)
      const groove = [
        { midi: 36, offset: 0.0, velocity: 0.96 },
        { midi: 42, offset: 0.14, velocity: 0.72 },
        { midi: 38, offset: 0.28, velocity: 0.92 },
        { midi: 42, offset: 0.42, velocity: 0.7 },
        { midi: 36, offset: 0.56, velocity: 0.95 },
        { midi: 49, offset: 0.56, velocity: 0.8 },
      ];
      groove.forEach((hit) => {
        this.scheduleNote(midiToFrequency(hit.midi), now + hit.offset, 0.28, {
          tone: targetTone,
          ...(options.sampleSet ? { engine: 'sampler', sampleSet: options.sampleSet } : {}),
          sourcePreference,
          outputGain: safeOutputGain,
          reverb: options.reverb ?? true,
          velocity: hit.velocity,
        });
      });
      return true;
    }

    this.scheduleNote(freq, now, options.duration ?? 0.55, {
      tone: targetTone,
      ...(options.sampleSet ? { engine: 'sampler', sampleSet: options.sampleSet } : {}),
      sourcePreference,
      outputGain: safeOutputGain,
      reverb: options.reverb ?? true,
      velocity: 0.88,
    });
    return true;
  }

  scheduleNote(freq, absoluteTime, duration, noteConfig = {}) {
    const context = this.init();
    const safeFreq = Number(freq);
    const startTime = Math.max(Number(absoluteTime) || context.currentTime, context.currentTime);
    const noteDuration = Math.max(Number(duration) || 0.1, 0.02);

    if (!Number.isFinite(safeFreq) || safeFreq <= 0) return null;

    const toneNames = this.normalizeToneList(noteConfig.tone);
    if (toneNames.length > 1) {
      return this.buildLayeredVoices(toneNames, context, safeFreq, startTime, noteDuration, noteConfig, {
        mode: noteConfig.mode ?? 'scheduled',
        importance: noteConfig.importance ?? 100,
      });
    }

    const config = this.resolveRenderConfig(noteConfig, noteDuration);
    this.enforceVoiceLimit(startTime);
    const voice = this.buildVoice(context, safeFreq, startTime, noteDuration, config, {
      mode: noteConfig.mode ?? 'scheduled',
      importance: noteConfig.importance ?? 100,
    });

    return voice;
  }

  playLiveNote(freq, noteConfig = {}) {
    const context = this.init();
    const safeFreq = Number(freq);
    if (!Number.isFinite(safeFreq) || safeFreq <= 0) return null;

    const now = context.currentTime;
    const voiceKey = noteConfig.voiceId ?? freq;

    if (this.activeLiveVoices.has(voiceKey)) {
      this.releaseLiveVoice(voiceKey);
    }

    const toneNames = this.normalizeToneList(noteConfig.tone);
    if (toneNames.length > 1) {
      const bundle = this.buildLayeredVoices(toneNames, context, safeFreq, now, 30, noteConfig, {
        mode: 'live',
        importance: noteConfig.importance ?? 80,
        liveVoiceKey: voiceKey,
        endTime: Infinity,
      });

      if (bundle) {
        this.activeLiveVoices.set(voiceKey, bundle);
      }

      return bundle;
    }

    const config = this.resolveRenderConfig(noteConfig, 30);
    this.enforceVoiceLimit(now);
    const voice = this.buildVoice(context, safeFreq, now, 30, config, {
      mode: 'live',
      importance: noteConfig.importance ?? 80,
      liveVoiceKey: voiceKey,
      endTime: Infinity,
    });

    if (voice) {
      this.activeLiveVoices.set(voiceKey, voice);
    }

    return voice;
  }

  releaseLiveVoice(voiceOrKey, releaseTime = LIVE_NOTE_RELEASE_SEC) {
    const key = typeof voiceOrKey === 'string' || typeof voiceOrKey === 'number'
      ? voiceOrKey
      : voiceOrKey?.liveVoiceKey;

    const voice = key !== undefined ? this.activeLiveVoices.get(key) : voiceOrKey;
    if (!voice) return;

    this.activeLiveVoices.delete(key ?? voice.liveVoiceKey);

    const now = this.audioContext?.currentTime ?? 0;
    const stopAt = now + Math.max(releaseTime, 0.02);
    const voices = Array.isArray(voice?.voices)
      ? voice.voices
      : Array.isArray(voice)
        ? voice
        : [voice];

    voices.forEach((entry) => {
      this.releaseVoice(entry, now, stopAt, true);
    });
  }

  async loadImpulseResponse(url) {
    const context = this.init();
    if (!url || !this.reverbConvolver) {
      return null;
    }

    const response = await fetch(url, { mode: 'cors' });
    if (!response.ok) {
      throw new Error(`Failed to load impulse response: ${url}`);
    }

    const arrayBuffer = await response.arrayBuffer();
    const buffer = await context.decodeAudioData(arrayBuffer.slice(0));
    this.reverbConvolver.buffer = buffer;
    return buffer;
  }

  stopAll(releaseTime = LIVE_NOTE_RELEASE_SEC) {
    if (!this.audioContext || this.activeVoices.size === 0) {
      this.activeLiveVoices.clear();
      return;
    }

    const now = this.audioContext.currentTime;
    const stopAt = now + Math.max(releaseTime, 0.02);
    const releaseAllInstruments = new Set();
    this.activeVoices.forEach((voice) => {
      const instrument = voice?.toneInstrument;
      if ((voice?.sourceType === TONE_SAMPLER_SOURCE || voice?.sourceType === TONE_POLYSYNTH_SOURCE)
        && typeof instrument?.releaseAll === 'function') {
        releaseAllInstruments.add(instrument);
      }
    });
    releaseAllInstruments.forEach((instrument) => {
      try { instrument.releaseAll(now); } catch {}
    });

    this.activeVoices.forEach((voice) => {
      if (releaseAllInstruments.has(voice?.toneInstrument)) {
        voice.isReleased = true;
        voice.releaseAt = now;
        voice.endTime = Math.min(voice.endTime ?? stopAt, stopAt);
        this.scheduleToneVoiceCleanup(voice, stopAt);
      } else {
        this.releaseVoice(voice, now, stopAt, true);
      }
    });

    this.activeLiveVoices.clear();
  }

  buildVoice(context, safeFrequency, startTime, noteDuration, config, voiceMeta = {}) {
    const isDrumVoice = Boolean(
      config.isDrumKit
      || config.sampleSet === 'pearl-acoustic-drums'
      || config.tone === 'drums'
      || config.tone === 'acoustic-drums',
    );

    if (config.engine === 'sampler') {
      // Prefer Web Audio AudioBuffer sampler first so pianoTimbre, hammerNoise, reverbBus,
      // and zero-pitch-shift GM drum mapping are always honored cleanly.
      const sampledVoice = this._buildSamplerVoice(
        context,
        safeFrequency,
        startTime,
        noteDuration,
        config,
        voiceMeta,
      );
      if (sampledVoice) {
        return sampledVoice;
      }

      if (!isDrumVoice) {
        const toneVoice = this._buildToneSamplerVoice(
          context,
          safeFrequency,
          startTime,
          noteDuration,
          config,
          voiceMeta,
        );
        if (toneVoice) {
          return toneVoice;
        }
      }
    }

    if (isDrumVoice) {
      return this._buildDrumSynthVoice(context, safeFrequency, startTime, noteDuration, config, voiceMeta);
    }

    if (config.engine === 'polysynth') {
      const toneVoice = this._buildTonePolySynthVoice(
        context,
        safeFrequency,
        startTime,
        noteDuration,
        config,
        voiceMeta,
      );
      if (toneVoice) {
        return toneVoice;
      }
    }

    return this._buildSynthVoice(context, safeFrequency, startTime, noteDuration, config, voiceMeta);
  }

  _buildDrumSynthVoice(context, safeFrequency, startTime, noteDuration, config, voiceMeta = {}) {
    const midi = Math.round(frequencyToMidi(safeFrequency));
    const { piece, gain: pieceGain = 1 } = resolveGmDrumPiece(midi);
    const noteVelocity = clamp(Number(config.velocity ?? DEFAULT_RENDER_CONFIG.velocity) || 0.85, 0.05, 1);
    const outputGain = Math.max(Number(config.outputGain) || DEFAULT_RENDER_CONFIG.outputGain, 0);
    const reverbAmount = Math.max(Number(config.reverbAmount) || 0, 0) * 0.45;
    const denseGain = Math.max(Number(config.denseGainScale) || 1, DENSE_NOTE_GAIN_FLOOR);
    const baseGain = Math.max(0.0001, noteVelocity * outputGain * denseGain * pieceGain * (config.pk ?? 0.9));

    const envelopeGain = context.createGain();
    const dryGain = context.createGain();
    dryGain.gain.value = 1;
    const wetGain = context.createGain();
    wetGain.gain.value = reverbAmount;
    envelopeGain.connect(dryGain);
    envelopeGain.connect(wetGain);
    dryGain.connect(this.compressor);
    wetGain.connect(this.reverbBus);

    const oscillators = [];
    const extraNodes = [];
    let noiseSource = null;
    let noiseGain = null;
    let stopTime = startTime + 0.35;

    if (piece === 'kick') {
      const osc = context.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(148, startTime);
      osc.frequency.exponentialRampToValueAtTime(44, startTime + 0.085);
      osc.frequency.exponentialRampToValueAtTime(34, startTime + 0.28);
      envelopeGain.gain.setValueAtTime(0.0001, startTime);
      envelopeGain.gain.linearRampToValueAtTime(baseGain * 1.15, startTime + 0.003);
      envelopeGain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.3);
      osc.connect(envelopeGain);
      oscillators.push(osc);
      stopTime = startTime + 0.32;
    } else if (piece === 'snare') {
      const bodyOsc = context.createOscillator();
      bodyOsc.type = 'triangle';
      bodyOsc.frequency.setValueAtTime(215, startTime);
      bodyOsc.frequency.exponentialRampToValueAtTime(128, startTime + 0.075);
      const bodyGain = context.createGain();
      bodyGain.gain.setValueAtTime(baseGain * 0.55, startTime);
      bodyGain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.14);
      bodyOsc.connect(bodyGain);
      bodyGain.connect(envelopeGain);
      oscillators.push(bodyOsc);
      extraNodes.push(bodyGain);

      if (this.breathNoiseBuffer) {
        noiseSource = context.createBufferSource();
        noiseSource.buffer = this.breathNoiseBuffer;
        const snareFilter = context.createBiquadFilter();
        snareFilter.type = 'bandpass';
        snareFilter.frequency.value = 2100;
        snareFilter.Q.value = 0.85;
        noiseGain = context.createGain();
        noiseGain.gain.setValueAtTime(0.0001, startTime);
        noiseGain.gain.linearRampToValueAtTime(baseGain * 2.2, startTime + 0.002);
        noiseGain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.2);
        noiseSource.connect(snareFilter);
        snareFilter.connect(noiseGain);
        noiseGain.connect(envelopeGain);
        extraNodes.push(snareFilter);
      }

      envelopeGain.gain.setValueAtTime(1, startTime);
      envelopeGain.gain.setValueAtTime(1, startTime + 0.22);
      stopTime = startTime + 0.24;
    } else if (piece === 'hihat-closed' || piece === 'hihat-open' || piece === 'crash' || piece === 'ride') {
      const decaySec = piece === 'hihat-closed' ? 0.065 : (piece === 'hihat-open' ? 0.32 : (piece === 'ride' ? 0.45 : 0.68));
      const hpFreq = piece === 'crash' ? 4600 : (piece === 'ride' ? 5800 : 7200);
      if (this.breathNoiseBuffer) {
        noiseSource = context.createBufferSource();
        noiseSource.buffer = this.breathNoiseBuffer;
        const hp = context.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = hpFreq;
        noiseGain = context.createGain();
        noiseGain.gain.setValueAtTime(0.0001, startTime);
        noiseGain.gain.linearRampToValueAtTime(baseGain * 1.9, startTime + 0.002);
        noiseGain.gain.exponentialRampToValueAtTime(0.0001, startTime + decaySec);
        noiseSource.connect(hp);
        hp.connect(noiseGain);
        noiseGain.connect(envelopeGain);
        extraNodes.push(hp);
      }
      // Subtle metallic shimmer oscillator
      const metalOsc = context.createOscillator();
      metalOsc.type = 'square';
      metalOsc.frequency.setValueAtTime(piece === 'ride' ? 840 : 620, startTime);
      const metalFilter = context.createBiquadFilter();
      metalFilter.type = 'highpass';
      metalFilter.frequency.value = hpFreq;
      const metalGain = context.createGain();
      metalGain.gain.setValueAtTime(baseGain * 0.14, startTime);
      metalGain.gain.exponentialRampToValueAtTime(0.0001, startTime + decaySec * 0.85);
      metalOsc.connect(metalFilter);
      metalFilter.connect(metalGain);
      metalGain.connect(envelopeGain);
      oscillators.push(metalOsc);
      extraNodes.push(metalFilter, metalGain);

      envelopeGain.gain.setValueAtTime(1, startTime);
      stopTime = startTime + decaySec + 0.04;
    } else {
      // Resonant acoustic tom (low / mid / high)
      const startFreq = piece === 'tom-low' ? 125 : (piece === 'tom-mid' ? 172 : 230);
      const endFreq = piece === 'tom-low' ? 68 : (piece === 'tom-mid' ? 96 : 132);
      const osc = context.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(startFreq, startTime);
      osc.frequency.exponentialRampToValueAtTime(endFreq, startTime + 0.18);
      envelopeGain.gain.setValueAtTime(0.0001, startTime);
      envelopeGain.gain.linearRampToValueAtTime(baseGain * 0.95, startTime + 0.003);
      envelopeGain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.28);
      osc.connect(envelopeGain);
      oscillators.push(osc);
      stopTime = startTime + 0.3;
    }

    const primaryOsc = oscillators[0] ?? null;
    const voice = {
      sourceType: 'oscillator',
      mode: voiceMeta.mode ?? 'scheduled',
      importance: voiceMeta.importance ?? 0,
      liveVoiceKey: voiceMeta.liveVoiceKey ?? null,
      startTime,
      endTime: voiceMeta.endTime ?? stopTime,
      stopTime,
      releaseAt: null,
      isReleased: false,
      cleaned: false,
      oscillator: primaryOsc,
      oscillators,
      envelopeGain,
      dryGain,
      wetGain,
      noiseSource,
      noiseGain,
      timbreNodes: extraNodes,
    };

    this.activeVoices.add(voice);
    if (primaryOsc) {
      primaryOsc.onended = () => this.cleanupVoice(voice);
    } else if (noiseSource) {
      noiseSource.onended = () => this.cleanupVoice(voice);
    }
    oscillators.forEach((osc) => {
      osc.start(startTime);
      osc.stop(stopTime);
    });
    if (noiseSource) {
      noiseSource.start(startTime);
      noiseSource.stop(stopTime);
    }
    return voice;
  }

  buildLayeredVoices(toneNames, context, safeFrequency, startTime, noteDuration, noteConfig = {}, voiceMeta = {}) {
    const normalizedToneNames = this.normalizeToneList(toneNames);
    const layerGainScale = 1 / Math.sqrt(Math.max(normalizedToneNames.length, 1));
    const outputGain = Math.max(Number(noteConfig.outputGain ?? DEFAULT_RENDER_CONFIG.outputGain) || 0, 0);
    const voices = normalizedToneNames
      .map((toneName, index) => {
        this.enforceVoiceLimit(startTime);
        const config = this.resolveRenderConfig({
          ...noteConfig,
          tone: toneName,
          outputGain: outputGain * layerGainScale * (this.getTonePreset(toneName)?.layerGain ?? 1),
        }, noteDuration);

        return this.buildVoice(context, safeFrequency, startTime, noteDuration, config, {
          ...voiceMeta,
          layerIndex: index,
          layerCount: normalizedToneNames.length,
        });
      })
      .filter(Boolean);

    if (!voices.length) {
      return null;
    }

    return {
      sourceType: 'layered',
      voices,
      toneNames: normalizedToneNames,
      liveVoiceKey: voiceMeta.liveVoiceKey ?? null,
      startTime,
      endTime: voiceMeta.endTime ?? Math.max(...voices.map((voice) => Number(voice?.endTime) || startTime)),
    };
  }

  getToneSampleUrls(sampleConfig, soundfontEntries = null) {
    const urls = {};

    (sampleConfig.samples ?? []).forEach((sampleEntry) => {
      const noteName = typeof sampleEntry === 'string' ? sampleEntry : sampleEntry?.noteName;
      const toneNoteName = normalizeMidiJsNoteName(noteName);
      if (!toneNoteName) {
        return;
      }

      if (sampleConfig.source === 'midi-js') {
        const sourceUrl = soundfontEntries?.[toneNoteName] ?? soundfontEntries?.[noteName];
        if (sourceUrl) {
          urls[toneNoteName] = sourceUrl;
        }
        return;
      }

      urls[toneNoteName] = sampleEntry?.url ?? `${noteName}.mp3`;
    });

    return urls;
  }

  async loadToneSampler(sampleSetId, config = {}) {
    if (!sampleSetId) {
      return null;
    }

    if (this.toneSamplers.has(sampleSetId)) {
      return this.toneSamplers.get(sampleSetId);
    }

    if (this.toneSamplerLoads.has(sampleSetId)) {
      return this.toneSamplerLoads.get(sampleSetId);
    }

    const toneFailKey = `tone:${sampleSetId}`;
    const lastToneFailure = this.failedSampleLoads.get(toneFailKey) ?? 0;
    if (Date.now() - lastToneFailure < 30000) {
      return null;
    }

    this.init();
    const sampleConfig = SAMPLE_LIBRARY_CONFIG[sampleSetId];
    const resolvedSampleConfig = sampleConfig ?? (
      String(sampleSetId).startsWith('gm:')
        ? {
          source: 'midi-js',
          instrument: String(sampleSetId).slice(3) || 'acoustic_grand_piano',
          samples: MIDI_JS_SAMPLE_NOTES,
        }
        : null
    );

    if (!resolvedSampleConfig) {
      return null;
    }

    const loadPromise = (async () => {
      const soundfontEntries = resolvedSampleConfig.source === 'midi-js'
        ? await this.loadMidiJsSoundfont(resolvedSampleConfig.instrument)
        : null;
      const urls = this.getToneSampleUrls(resolvedSampleConfig, soundfontEntries);

      if (!Object.keys(urls).length) {
        throw new Error(`No Tone.Sampler URLs for "${sampleSetId}".`);
      }

      const sampler = await new Promise((resolve, reject) => {
        const timeoutId = window.setTimeout(() => {
          reject(new Error(`Tone.Sampler "${sampleSetId}" load timed out.`));
        }, TONE_SAMPLER_LOAD_TIMEOUT_MS);
        const instance = new Tone.Sampler({
          urls,
          baseUrl: resolvedSampleConfig.baseUrl ?? '',
          attack: Math.max(Number(config.atk) || 0.003, DENSE_NOTE_GAIN_ATTACK_SEC),
          release: Math.max(Number(config.release) || 0.28, 0.02),
          curve: 'exponential',
          onload: () => {
            window.clearTimeout(timeoutId);
            resolve(instance);
          },
          onerror: (error) => {
            window.clearTimeout(timeoutId);
            reject(error);
          },
        });
        instance.connect(this.compressor);
      });

      this.toneSamplers.set(sampleSetId, sampler);
      this.toneSamplerLoads.delete(sampleSetId);
      return sampler;
    })().catch((error) => {
      this.toneSamplerLoads.delete(sampleSetId);
      this.failedSampleLoads.set(toneFailKey, Date.now());
      throw error;
    });

    this.toneSamplerLoads.set(sampleSetId, loadPromise);
    return loadPromise;
  }

  getTonePolySynth(toneName, config = {}) {
    this.init();

    if (this.tonePolySynths.has(toneName)) {
      return this.tonePolySynths.get(toneName);
    }

    const synth = new Tone.PolySynth({
      voice: Tone.Synth,
      maxPolyphony: Math.min(AudioEngine.MAX_VOICES, 48),
      options: {
        oscillator: {
          type: normalizeOscillatorType(config.type, 'triangle'),
        },
        envelope: {
          attack: Math.max(Number(config.atk) || 0.01, DENSE_NOTE_GAIN_ATTACK_SEC),
          decay: Math.max(Number(config.dec) || 0.2, 0.001),
          sustain: clamp(Number(config.sus) || 0.45, 0.001, 1),
          release: Math.max(Number(config.release) || 0.35, 0.02),
        },
      },
    });

    synth.connect(this.compressor);
    this.tonePolySynths.set(toneName, synth);
    return synth;
  }

  scheduleToneVoiceCleanup(voice, stopTime) {
    if (!voice || voice.cleaned) {
      return;
    }

    const now = this.audioContext?.currentTime ?? 0;
    const delayMs = Math.max((stopTime - now) * 1000, 0) + 80;
    if (voice.cleanupTimer) {
      window.clearTimeout(voice.cleanupTimer);
    }

    voice.cleanupTimer = window.setTimeout(() => this.cleanupVoice(voice), delayMs);
  }

  _buildToneSamplerVoice(context, safeFrequency, startTime, noteDuration, config, voiceMeta = {}) {
    const sampler = this.toneSamplers.get(config.sampleSet);
    if (!sampler?.loaded) {
      return null;
    }

    const noteVelocity = clamp(Number(config.velocity ?? DEFAULT_RENDER_CONFIG.velocity) || 0, 0.001, 1);
    const rawGain = Number.isFinite(Number(config.outputGain))
      ? Number(config.outputGain)
      : DEFAULT_RENDER_CONFIG.outputGain;
    const outputGain = clamp(rawGain, 0, 1.4);
    const denseGain = Math.max(Number(config.denseGainScale) || 1, DENSE_NOTE_GAIN_FLOOR);
    const instrumentGain = Math.max(Number(config.layerGain) || 1, 0);
    const velocity = clamp(noteVelocity * outputGain * denseGain * instrumentGain, 0.001, 1);
    const releaseDuration = Math.max(Number(config.release) || 0.28, 0.02);
    const safeStartTime = Math.max(startTime, context.currentTime + 0.002);
    const stopTime = safeStartTime + Math.max(noteDuration, 0.02) + releaseDuration;
    const noteName = midiToNoteName(frequencyToMidi(safeFrequency));

    try {
      if (voiceMeta.mode === 'live') {
        sampler.triggerAttack(noteName, safeStartTime, velocity);
      } else {
        sampler.triggerAttackRelease(noteName, Math.max(noteDuration, 0.02), safeStartTime, velocity);
      }
    } catch (error) {
      console.warn(`Tone.Sampler voice trigger failed for "${config.sampleSet}". Falling back.`, error);
      return null;
    }

    const voice = {
      sourceType: TONE_SAMPLER_SOURCE,
      mode: voiceMeta.mode ?? 'scheduled',
      importance: voiceMeta.importance ?? 0,
      liveVoiceKey: voiceMeta.liveVoiceKey ?? null,
      startTime: safeStartTime,
      endTime: voiceMeta.endTime ?? stopTime,
      stopTime,
      releaseAt: null,
      isReleased: false,
      cleaned: false,
      toneInstrument: sampler,
      noteName,
      cleanupTimer: null,
    };

    this.activeVoices.add(voice);
    this.scheduleToneVoiceCleanup(voice, stopTime);
    return voice;
  }

  _buildTonePolySynthVoice(context, safeFrequency, startTime, noteDuration, config, voiceMeta = {}) {
    const synth = this.getTonePolySynth(config.tone, config);
    if (!synth) {
      return null;
    }

    const noteVelocity = clamp(Number(config.velocity ?? DEFAULT_RENDER_CONFIG.velocity) || 0, 0.001, 1);
    const rawGain = Number.isFinite(Number(config.outputGain))
      ? Number(config.outputGain)
      : DEFAULT_RENDER_CONFIG.outputGain;
    const outputGain = clamp(rawGain, 0, 1.4);
    const denseGain = Math.max(Number(config.denseGainScale) || 1, DENSE_NOTE_GAIN_FLOOR);
    const instrumentGain = Math.max(Number(config.layerGain) || 1, 0);
    const velocity = clamp(noteVelocity * outputGain * denseGain * instrumentGain, 0.001, 1);
    const releaseDuration = Math.max(Number(config.release) || 0.35, 0.02);
    const safeStartTime = Math.max(startTime, context.currentTime + 0.002);
    const stopTime = safeStartTime + Math.max(noteDuration, 0.02) + releaseDuration;
    const noteName = midiToNoteName(frequencyToMidi(safeFrequency));

    try {
      if (voiceMeta.mode === 'live') {
        synth.triggerAttack(noteName, safeStartTime, velocity);
      } else {
        synth.triggerAttackRelease(noteName, Math.max(noteDuration, 0.02), safeStartTime, velocity);
      }
    } catch (error) {
      console.warn(`Tone.PolySynth voice trigger failed for "${config.tone}". Falling back.`, error);
      return null;
    }

    const voice = {
      sourceType: TONE_POLYSYNTH_SOURCE,
      mode: voiceMeta.mode ?? 'scheduled',
      importance: voiceMeta.importance ?? 0,
      liveVoiceKey: voiceMeta.liveVoiceKey ?? null,
      startTime: safeStartTime,
      endTime: voiceMeta.endTime ?? stopTime,
      stopTime,
      releaseAt: null,
      isReleased: false,
      cleaned: false,
      toneInstrument: synth,
      noteName,
      cleanupTimer: null,
    };

    this.activeVoices.add(voice);
    this.scheduleToneVoiceCleanup(voice, stopTime);
    return voice;
  }

  _buildSynthVoice(context, safeFrequency, startTime, noteDuration, config, voiceMeta = {}) {
    const noteVelocity = Math.max(Number(config.velocity ?? DEFAULT_RENDER_CONFIG.velocity) || 0, 0);
    const timbreCurve = config.pianoTimbre ? getPianoTimbreCurve(safeFrequency, noteVelocity) : null;
    const keyGainMod = timbreCurve?.gain ?? Math.min(1, 800 / (safeFrequency + 200));
    const outputGain = Math.max(Number(config.outputGain) || 0, 0);
    const reverbAmount = Math.max(Number(config.reverbAmount) || 0, 0);
    const denseGain = Math.max(Number(config.denseGainScale) || 1, DENSE_NOTE_GAIN_FLOOR);
    const peak = Math.max(0.0001, noteVelocity * config.pk * keyGainMod * outputGain * denseGain);
    const sustainLevel = Math.max(peak * config.sus, 0.0001);
    const sustainUntil = Math.max(startTime + noteDuration, startTime + config.dec + 0.01);
    const releaseDuration = Math.max(
      (config.release ?? Math.min(config.dur * 0.35, 0.45)) * (timbreCurve?.releaseScale ?? 1),
      0.04,
    );
    const stopTime = sustainUntil + releaseDuration;
    const endTime = voiceMeta.endTime ?? stopTime;

    const oscillator = context.createOscillator();
    oscillator.type = normalizeOscillatorType(config.type);
    oscillator.frequency.setValueAtTime(safeFrequency, startTime);
    oscillator.detune.setValueAtTime(Number(config.detune) || 0, startTime);

    const oscillators = [oscillator];

    const envelopeGain = context.createGain();
    const attackDuration = Math.max(Number(config.atk) || 0, DENSE_NOTE_GAIN_ATTACK_SEC);
    envelopeGain.gain.setValueAtTime(0.0001, startTime);
    envelopeGain.gain.linearRampToValueAtTime(peak, startTime + attackDuration);
    envelopeGain.gain.exponentialRampToValueAtTime(sustainLevel, startTime + Math.max(Number(config.dec) || 0, attackDuration + 0.001));
    envelopeGain.gain.setValueAtTime(sustainLevel, sustainUntil);
    envelopeGain.gain.exponentialRampToValueAtTime(0.0001, stopTime);

    const dryGain = context.createGain();
    dryGain.gain.value = 1;
    const wetGain = context.createGain();
    wetGain.gain.value = reverbAmount;

    let filter = null;
    if (config.flt) {
      filter = context.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(
        Math.min(safeFrequency * config.fltStartMult, 20000),
        startTime,
      );
      filter.frequency.exponentialRampToValueAtTime(
        Math.max(safeFrequency * config.fltEndMult, 100),
        startTime + config.fltDec,
      );
    }
    const timbreNodes = createPianoToneNodes(context, timbreCurve);
    const sourceDestination = filter || (timbreNodes[0] ?? envelopeGain);

    let noiseSource = null;
    let noiseGain = null;
    if (config.nBuf) {
      noiseSource = context.createBufferSource();
      noiseSource.buffer = config.nBuf;
      noiseGain = context.createGain();
      noiseGain.gain.setValueAtTime(0.0001, startTime);
      noiseGain.gain.linearRampToValueAtTime(
        Math.max(0.0001, (config.nVol ?? 0.05) * noteVelocity * outputGain),
        startTime + 0.002,
      );
      noiseGain.gain.exponentialRampToValueAtTime(0.0001, startTime + (config.nDur ?? 0.05));
    }

    oscillator.connect(sourceDestination);
    if (Array.isArray(config.harmonics)) {
      config.harmonics.forEach((harmonic) => {
        const ratio = Math.max(Number(harmonic?.ratio) || 1, 0.25);
        const gainValue = Math.max(Number(harmonic?.gain) || 0, 0);
        if (gainValue <= 0) {
          return;
        }

        const harmonicOscillator = context.createOscillator();
        const harmonicGain = context.createGain();
        harmonicOscillator.type = normalizeOscillatorType(harmonic?.type, 'sine');
        harmonicOscillator.frequency.setValueAtTime(safeFrequency * ratio, startTime);
        harmonicOscillator.detune.setValueAtTime(Number(harmonic?.detune) || 0, startTime);
        harmonicGain.gain.value = gainValue;
        harmonicOscillator.connect(harmonicGain);
        harmonicGain.connect(sourceDestination);
        oscillators.push(harmonicOscillator);
      });
    }
    if (noiseSource && noiseGain) {
      noiseSource.connect(noiseGain);
      noiseGain.connect(sourceDestination);
    }
    if (filter) {
      connectNodeChain(filter, timbreNodes, envelopeGain);
    } else if (timbreNodes.length) {
      connectNodeChain(timbreNodes[0], timbreNodes.slice(1), envelopeGain);
    }
    envelopeGain.connect(dryGain);
    envelopeGain.connect(wetGain);
    dryGain.connect(this.compressor);
    wetGain.connect(this.reverbBus);

    let vibratoOscillator = null;
    let vibratoGain = null;
    if (Number(config.vibratoDepth) > 0) {
      vibratoOscillator = context.createOscillator();
      vibratoGain = context.createGain();
      vibratoOscillator.type = 'sine';
      vibratoOscillator.frequency.setValueAtTime(Math.max(Number(config.vibratoRate) || 5.5, 0.1), startTime);
      vibratoGain.gain.setValueAtTime(0.0001, startTime);
      vibratoGain.gain.linearRampToValueAtTime(
        Math.max(Number(config.vibratoDepth) || 0, 0),
        startTime + Math.max(Number(config.vibratoDelay) || 0, 0),
      );
      vibratoOscillator.connect(vibratoGain);
      oscillators.forEach((item) => {
        vibratoGain.connect(item.detune);
      });
    }

    const voice = {
      sourceType: 'oscillator',
      mode: voiceMeta.mode ?? 'scheduled',
      importance: voiceMeta.importance ?? 0,
      liveVoiceKey: voiceMeta.liveVoiceKey ?? null,
      startTime,
      endTime,
      stopTime,
      releaseAt: null,
      isReleased: false,
      cleaned: false,
      oscillator,
      envelopeGain,
      dryGain,
      wetGain,
      filter,
      timbreNodes,
      noiseSource,
      noiseGain,
      vibratoOscillator,
      vibratoGain,
      oscillators,
    };

    this.activeVoices.add(voice);

    oscillator.onended = () => this.cleanupVoice(voice);
    oscillators.forEach((item) => {
      item.start(startTime);
      item.stop(stopTime);
    });

    if (noiseSource) {
      noiseSource.start(startTime);
      noiseSource.stop(Math.min(stopTime, startTime + (config.nDur ?? 0.05) + 0.02));
    }
    if (vibratoOscillator) {
      vibratoOscillator.start(startTime);
      vibratoOscillator.stop(stopTime);
    }

    return voice;
  }

  _buildSamplerVoice(context, safeFrequency, startTime, noteDuration, config, voiceMeta = {}) {
    const isDrumKit = Boolean(
      config.isDrumKit
      || config.sampleSet === 'pearl-acoustic-drums'
      || SAMPLE_LIBRARY_CONFIG[config.sampleSet]?.isDrumKit,
    );
    const drumMapping = isDrumKit ? resolveGmDrumPiece(frequencyToMidi(safeFrequency)) : null;
    const sample = isDrumKit
      ? this.pickDrumSample(config.sampleSet, drumMapping?.piece)
      : this.pickSample(config.sampleSet, safeFrequency);
    if (!sample?.buffer) {
      return null;
    }

    const outputGain = Math.max(Number(config.outputGain) || 0, 0);
    const reverbAmount = Math.max(Number(config.reverbAmount) || 0, 0) * (isDrumKit ? 0.45 : 1);
    const playbackRate = isDrumKit
      ? clamp(Number(drumMapping?.rate) || 1, 0.5, 2)
      : Math.max(safeFrequency / sample.frequency, 0.125);
    const noteVelocity = Math.max(Number(config.velocity ?? DEFAULT_RENDER_CONFIG.velocity) || 0, 0);
    const timbreCurve = config.pianoTimbre ? getPianoTimbreCurve(safeFrequency, noteVelocity) : null;
    const denseGain = Math.max(Number(config.denseGainScale) || 1, DENSE_NOTE_GAIN_FLOOR);
    const drumPieceGain = isDrumKit ? (drumMapping?.gain ?? 1) : 1;
    const peak = Math.max(
      0.0001,
      noteVelocity * (config.pk ?? 1) * outputGain * denseGain * drumPieceGain * (timbreCurve?.gain ?? 1),
    );
    const sustainUntil = isDrumKit
      ? startTime + Math.max(sample.buffer.duration / playbackRate, 0.12)
      : Math.max(startTime + noteDuration, startTime + 0.04);
    const releaseDuration = Math.max((config.release ?? 0.28) * (timbreCurve?.releaseScale ?? 1), 0.05);
    const sampleStartOffset = Math.min(
      Math.max(Number(config.sampleStartOffset) || 0, 0),
      Math.max(sample.buffer.duration - 0.02, 0),
    );
    const naturalDuration = Math.max(0.02, (sample.buffer.duration - sampleStartOffset) / playbackRate);
    const stopTime = Math.min(sustainUntil + releaseDuration, startTime + naturalDuration);
    const endTime = voiceMeta.endTime ?? stopTime;

    const source = context.createBufferSource();
    source.buffer = sample.buffer;
    source.playbackRate.setValueAtTime(playbackRate, startTime);
    if (source.detune && Number.isFinite(Number(config.samplerDetune ?? config.detune))) {
      source.detune.setValueAtTime(Number(config.samplerDetune ?? config.detune), startTime);
    }

    const envelopeGain = context.createGain();
    const attackDuration = Math.max(Number(config.atk) || 0, DENSE_NOTE_GAIN_ATTACK_SEC);
    envelopeGain.gain.setValueAtTime(0.0001, startTime);
    envelopeGain.gain.linearRampToValueAtTime(peak, startTime + attackDuration);
    envelopeGain.gain.exponentialRampToValueAtTime(
      Math.max(peak * Math.max(config.sus ?? 0.82, 0.05), 0.0001),
      startTime + Math.max(Number(config.dec) || 0, attackDuration + 0.001, 0.05),
    );
    envelopeGain.gain.setValueAtTime(Math.max(peak * Math.max(config.sus ?? 0.82, 0.05), 0.0001), sustainUntil);
    envelopeGain.gain.exponentialRampToValueAtTime(0.0001, stopTime);

    const dryGain = context.createGain();
    dryGain.gain.value = 1;
    const wetGain = context.createGain();
    wetGain.gain.value = reverbAmount;
    let hammerSource = null;
    let hammerGain = null;
    let hammerBandpass = null;
    let hammerHighpass = null;

    let samplerFilter = null;
    if (config.samplerFilterFrequency || (config.flt && config.fltEndMult)) {
      samplerFilter = context.createBiquadFilter();
      samplerFilter.type = config.samplerFilterType || 'lowpass';
      samplerFilter.frequency.setValueAtTime(
        Math.max(
          Number(config.samplerFilterFrequency) || safeFrequency * Math.max(Number(config.fltEndMult) || 1, 1),
          80,
        ),
        startTime,
      );
      samplerFilter.Q.value = Math.max(Number(config.samplerFilterQ) || 0.3, 0.0001);
    }
    const timbreNodes = createPianoToneNodes(context, timbreCurve);

    let noiseSource = null;
    let noiseGain = null;
    if (config.nBuf && Number(config.nVol) > 0) {
      noiseSource = context.createBufferSource();
      noiseSource.buffer = config.nBuf;
      noiseGain = context.createGain();
      noiseGain.gain.setValueAtTime(0.0001, startTime);
      noiseGain.gain.linearRampToValueAtTime(
        Math.max(0.0001, Number(config.nVol) * noteVelocity * outputGain),
        startTime + 0.002,
      );
      noiseGain.gain.exponentialRampToValueAtTime(0.0001, startTime + Math.max(Number(config.nDur) || 0.03, 0.006));
    }

    if (config.hammerNoise && this.shortNoiseBuffer && timbreCurve) {
      const hammerDuration = Math.max(Number(config.hammerDur) || 0.016, 0.006);
      hammerSource = context.createBufferSource();
      hammerSource.buffer = this.shortNoiseBuffer;

      hammerBandpass = context.createBiquadFilter();
      hammerBandpass.type = 'bandpass';
      hammerBandpass.frequency.value = timbreCurve.hammerBandFrequency;
      hammerBandpass.Q.value = 1.8;

      hammerHighpass = context.createBiquadFilter();
      hammerHighpass.type = 'highpass';
      hammerHighpass.frequency.value = timbreCurve.hammerHighpassFrequency;
      hammerHighpass.Q.value = 0.55;

      hammerGain = context.createGain();
      hammerGain.gain.setValueAtTime(0.0001, startTime);
      hammerGain.gain.linearRampToValueAtTime(
        Math.max(0.0001, (config.hammerVol ?? 0.08) * noteVelocity * outputGain * timbreCurve.hammerGain),
        startTime + 0.0015,
      );
      hammerGain.gain.exponentialRampToValueAtTime(0.0001, startTime + hammerDuration);

      hammerSource.connect(hammerBandpass);
      hammerBandpass.connect(hammerHighpass);
      hammerHighpass.connect(hammerGain);
      hammerGain.connect(dryGain);
      hammerGain.connect(wetGain);
    }

    const samplerToneNodes = samplerFilter ? [samplerFilter, ...timbreNodes] : timbreNodes;
    connectNodeChain(source, samplerToneNodes, envelopeGain);
    if (noiseSource && noiseGain) {
      noiseSource.connect(noiseGain);
      connectNodeChain(noiseGain, timbreNodes, envelopeGain);
    }
    envelopeGain.connect(dryGain);
    envelopeGain.connect(wetGain);
    dryGain.connect(this.compressor);
    wetGain.connect(this.reverbBus);

    const voice = {
      sourceType: 'sample',
      mode: voiceMeta.mode ?? 'scheduled',
      importance: voiceMeta.importance ?? 0,
      liveVoiceKey: voiceMeta.liveVoiceKey ?? null,
      startTime,
      endTime,
      stopTime,
      releaseAt: null,
      isReleased: false,
      cleaned: false,
      sampleMeta: sample,
      envelopeGain,
      dryGain,
      wetGain,
      filter: samplerFilter,
      noiseSource,
      noiseGain,
      timbreNodes,
      hammerSource,
      hammerGain,
      hammerBandpass,
      hammerHighpass,
      sourceNodes: [source, hammerSource].filter(Boolean),
    };

    this.activeVoices.add(voice);
    source.onended = () => this.cleanupVoice(voice);
    source.start(startTime, sampleStartOffset);
    source.stop(stopTime);
    if (noiseSource) {
      noiseSource.start(startTime);
      noiseSource.stop(Math.min(stopTime, startTime + Math.max(Number(config.nDur) || 0.03, 0.006) + 0.02));
    }
    if (hammerSource) {
      hammerSource.start(startTime);
      hammerSource.stop(Math.min(stopTime, startTime + Math.max(Number(config.hammerDur) || 0.018, 0.006) + 0.01));
    }

    return voice;
  }

  enforceVoiceLimit(time) {
    while (this.activeVoices.size >= AudioEngine.MAX_VOICES) {
      const victim = this.findVoiceToSteal(time);
      if (!victim) return;
      this.stealVoice(victim, time);
    }
  }

  findVoiceToSteal(time) {
    const candidates = Array.from(this.activeVoices).filter((v) => !v.cleaned);
    if (!candidates.length) return null;
    candidates.sort((a, b) => compareVoicePriority(a, b, time));
    return candidates[0] ?? null;
  }

  stealVoice(voice, time) {
    if (!voice || voice.cleaned) return;
    this.activeVoices.delete(voice);
    if (voice.liveVoiceKey != null) {
      this.activeLiveVoices.delete(voice.liveVoiceKey);
    }
    const releaseStart = voice.startTime > time ? voice.startTime : time;
    const stopAt = releaseStart + VOICE_STEAL_FADE_SEC;
    this.releaseVoice(voice, releaseStart, stopAt, true);
  }

  releaseVoice(voice, releaseStartTime, stopAtTime, force = false) {
    if (!voice || voice.cleaned) return;
    if (voice.isReleased && !force) return;

    const now = this.audioContext?.currentTime ?? 0;
    const safeReleaseStart = Math.max(releaseStartTime, now);
    const safeStopAt = Math.max(stopAtTime, safeReleaseStart + 0.005);

    voice.isReleased = true;
    voice.releaseAt = safeReleaseStart;
    voice.endTime = Math.min(voice.endTime ?? safeStopAt, safeStopAt);

    if (voice.sourceType === TONE_SAMPLER_SOURCE || voice.sourceType === TONE_POLYSYNTH_SOURCE) {
      try {
        voice.toneInstrument?.triggerRelease?.(voice.noteName, safeReleaseStart);
      } catch {}
      this.scheduleToneVoiceCleanup(voice, safeStopAt);
      return;
    }

    try {
      rampAudioParamToSilence(voice.envelopeGain.gain, safeReleaseStart, safeStopAt);
      rampAudioParamToSilence(voice.noiseGain?.gain, safeReleaseStart, safeStopAt);
      rampAudioParamToSilence(voice.hammerGain?.gain, safeReleaseStart, safeStopAt);
    } catch {}

    const sourceNodes = Array.isArray(voice.sourceNodes)
      ? voice.sourceNodes
      : Array.isArray(voice.oscillators)
        ? voice.oscillators
        : [voice.oscillator].filter(Boolean);
    sourceNodes.forEach((item) => {
      try { item.stop(safeStopAt); } catch {}
    });
    if (voice.noiseSource) {
      try { voice.noiseSource.stop(safeStopAt); } catch {}
    }
  }

  cleanupVoice(voice) {
    if (!voice || voice.cleaned) return;
    voice.cleaned = true;
    this.activeVoices.delete(voice);

    if (voice.cleanupTimer) {
      window.clearTimeout(voice.cleanupTimer);
      voice.cleanupTimer = null;
    }

    if (voice.sourceType === TONE_SAMPLER_SOURCE || voice.sourceType === TONE_POLYSYNTH_SOURCE) {
      return;
    }

    try { voice.oscillator.onended = null; } catch {}
    const sourceNodes = Array.isArray(voice.sourceNodes)
      ? voice.sourceNodes
      : Array.isArray(voice.oscillators)
        ? voice.oscillators
        : [voice.oscillator].filter(Boolean);
    sourceNodes.forEach((item) => {
      try { item.onended = null; } catch {}
      try { item.disconnect(); } catch {}
    });
    try {
      voice.envelopeGain.disconnect();
      voice.dryGain.disconnect();
      voice.wetGain.disconnect();
    } catch {}
    try {
      voice.filter?.disconnect();
      voice.timbreNodes?.forEach((node) => node.disconnect());
      voice.hammerSource?.disconnect();
      voice.hammerGain?.disconnect();
      voice.hammerBandpass?.disconnect();
      voice.hammerHighpass?.disconnect();
      voice.noiseSource?.disconnect();
      voice.noiseGain?.disconnect();
      voice.vibratoOscillator?.disconnect();
      voice.vibratoGain?.disconnect();
    } catch {}
  }

  resolveRenderConfig(renderConfig, duration) {
    const baseDuration = duration ?? 0.5;
    const normalized = typeof renderConfig === 'string'
      ? { tone: renderConfig }
      : renderConfig;

    const toneName = this.normalizeToneName(normalized.tone || DEFAULT_RENDER_CONFIG.tone);
    const preset = this.getTonePreset(toneName);
    const dynamicOverrides = this.getDynamicToneOverrides(toneName, baseDuration);

    const resolved = {
      ...DEFAULT_RENDER_CONFIG,
      ...preset,
      ...dynamicOverrides,
      ...normalized,
      tone: toneName,
    };

    if (resolved.outputGain === undefined || resolved.outputGain === null || !Number.isFinite(Number(resolved.outputGain))) {
      resolved.outputGain = DEFAULT_RENDER_CONFIG.outputGain;
    }
    if (resolved.velocity === undefined || resolved.velocity === null || !Number.isFinite(Number(resolved.velocity))) {
      resolved.velocity = DEFAULT_RENDER_CONFIG.velocity;
    }

    const effectivePreference = normalized.sourcePreference ?? this.sourcePreference ?? 'auto';
    if (effectivePreference === 'synthesized' && resolved.engine === 'sampler') {
      resolved.engine = 'synth';
    }

    const density = Math.max(Number(normalized.density ?? normalized.simultaneousNotes) || 1, 1);
    resolved.denseGainScale = clamp(1 / Math.sqrt(density), DENSE_NOTE_GAIN_FLOOR, 1);

    if (typeof resolved.reverb === 'boolean') {
      resolved.reverbAmount = resolved.reverb ? DEFAULT_RENDER_CONFIG.reverbAmount : 0;
    } else if (resolved.reverbAmount === undefined) {
      resolved.reverbAmount = DEFAULT_RENDER_CONFIG.reverbAmount;
    }

    if (normalized.nBuf === undefined) {
      const bufKey = normalized.nBufKey ?? resolved.nBufKey ?? null;
      resolved.nBuf = this.resolveNoiseBuffer(bufKey);
    }
    delete resolved.nBufKey;

    return resolved;
  }

  normalizeToneName(tone) {
    if (getInstrumentDefinition(tone) || TONE_PRESETS[tone]) {
      return tone;
    }

    return DEFAULT_RENDER_CONFIG.tone;
  }

  normalizeToneList(tone) {
    const rawTones = Array.isArray(tone) ? tone : [tone ?? DEFAULT_RENDER_CONFIG.tone];
    const seen = new Set();
    return rawTones
      .map((entry) => this.normalizeToneName(entry))
      .filter((entry) => {
        if (!entry || seen.has(entry)) {
          return false;
        }
        seen.add(entry);
        return true;
      });
  }

  getTonePreset(tone) {
    const adapter = this.getInstrumentAdapter(tone);
    return adapter?.getRenderPreset(TONE_PRESETS) || TONE_PRESETS[tone] || TONE_PRESETS.classic;
  }

  getInstrumentAdapter(tone) {
    const definition = getInstrumentDefinition(tone);
    if (!definition) {
      return null;
    }

    if (this.instrumentAdapters.has(tone)) {
      return this.instrumentAdapters.get(tone);
    }

    const AdapterClass = definition.type === 'sampled'
      ? SampledInstrumentAdapter
      : SynthesizedInstrumentAdapter;
    const adapter = new AdapterClass(this, tone);
    this.instrumentAdapters.set(tone, adapter);
    return adapter;
  }

  getDynamicToneOverrides(tone, duration) {
    const fn = DYNAMIC_TONE_OVERRIDES[tone];
    return fn ? fn(duration) : {};
  }

  resolveNoiseBuffer(bufferKey) {
    if (bufferKey === 'noise') return this.noiseBuffer;
    if (bufferKey === 'shortNoise') return this.shortNoiseBuffer;
    if (bufferKey === 'breathNoise') return this.breathNoiseBuffer;
    return null;
  }

  createNoiseBuffer(context, durationSeconds, taper) {
    const frameCount = Math.floor(context.sampleRate * durationSeconds);
    const buffer = context.createBuffer(1, frameCount, context.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      const raw = Math.random() * 2 - 1;
      data[i] = taper ? raw * (1 - i / data.length) : raw * 0.08;
    }
    return buffer;
  }

  async loadSampleSet(sampleSetId) {
    if (!sampleSetId) {
      return null;
    }

    if (this.sampleSets.has(sampleSetId)) {
      return this.sampleSets.get(sampleSetId);
    }

    if (this.sampleSetLoads.has(sampleSetId)) {
      return this.sampleSetLoads.get(sampleSetId);
    }

    const sampleFailKey = `sample:${sampleSetId}`;
    const lastSampleFailure = this.failedSampleLoads.get(sampleFailKey) ?? 0;
    if (Date.now() - lastSampleFailure < 30000) {
      return null;
    }

    const sampleConfig = SAMPLE_LIBRARY_CONFIG[sampleSetId];
    if (!sampleConfig) {
      if (!String(sampleSetId).startsWith('gm:')) {
        return null;
      }
    }
    const resolvedSampleConfig = sampleConfig ?? {
      source: 'midi-js-mp3',
      instrument: String(sampleSetId).slice(3) || 'acoustic_grand_piano',
      samples: MIDI_JS_SAMPLE_NOTES,
    };

    const context = this.init();
    const soundfontEntriesPromise = resolvedSampleConfig.source === 'midi-js'
      ? this.loadMidiJsSoundfont(resolvedSampleConfig.instrument)
      : Promise.resolve(null);

    const loadPromise = soundfontEntriesPromise.then(async (soundfontEntries) => {
      const decodeEntries = async (entriesSource, mode) => Promise.allSettled(
        resolvedSampleConfig.samples.map(async (sampleEntry) => {
          const noteName = typeof sampleEntry === 'string' ? sampleEntry : sampleEntry?.noteName;
          const midi = Number(sampleEntry?.midi) || noteNameToMidi(noteName);
          if (!Number.isFinite(midi)) {
            return null;
          }

          const normalizedNoteName = normalizeMidiJsNoteName(noteName);
          let url;
          if (mode === 'midi-js-mp3') {
            url = `${MIDI_JS_SOUNDFONT_BASE_URL}/${resolvedSampleConfig.instrument}-mp3/${encodeURIComponent(normalizedNoteName)}.mp3`;
          } else if (mode === 'midi-js') {
            url = entriesSource?.[normalizedNoteName] ?? entriesSource?.[noteName];
          } else {
            url = resolveSampleUrl(
              resolvedSampleConfig.baseUrl,
              sampleEntry?.url ?? `${noteName}.mp3`,
            );
          }

          if (!url) {
            return null;
          }

          const response = await fetchCachedWithTimeout(url, { mode: 'cors' }, SAMPLE_LOAD_TIMEOUT_MS);

          if (!response.ok) {
            throw new Error(`Failed to load sample: ${url}`);
          }

          const arrayBuffer = await response.arrayBuffer();
          const buffer = await context.decodeAudioData(arrayBuffer.slice(0));

          return {
            id: normalizedNoteName,
            midi,
            piece: sampleEntry?.piece ?? null,
            frequency: midiToFrequency(midi),
            buffer,
          };
        }),
      );

      let results = await decodeEntries(soundfontEntries, resolvedSampleConfig.source);
      let loadedSet = results
        .filter((result) => result.status === 'fulfilled' && result.value)
        .map((result) => result.value)
        .sort((left, right) => left.midi - right.midi);

      // Automatic fallback from individual MP3s to monolithic -mp3.js if a mirror only serves bundles
      if (!loadedSet.length && resolvedSampleConfig.source === 'midi-js-mp3') {
        const fallbackEntries = await this.loadMidiJsSoundfont(resolvedSampleConfig.instrument);
        results = await decodeEntries(fallbackEntries, 'midi-js');
        loadedSet = results
          .filter((result) => result.status === 'fulfilled' && result.value)
          .map((result) => result.value)
          .sort((left, right) => left.midi - right.midi);
      }

      if (!loadedSet.length) {
        throw new Error(`No usable samples loaded for "${sampleSetId}".`);
      }

      this.sampleSets.set(sampleSetId, loadedSet);
      this.sampleSetLoads.delete(sampleSetId);
      return loadedSet;
    })
      .catch((error) => {
        this.sampleSetLoads.delete(sampleSetId);
        this.failedSampleLoads.set(sampleFailKey, Date.now());
        console.warn(`Sampler load failed for "${sampleSetId}". Falling back to synth.`, error);
        throw error;
      });

    this.sampleSetLoads.set(sampleSetId, loadPromise);
    return loadPromise;
  }

  async loadMidiJsSoundfont(instrument) {
    if (!instrument) {
      return {};
    }

    const cacheKey = `midi-js:${instrument}`;
    if (this.sampleSets.has(cacheKey)) {
      return this.sampleSets.get(cacheKey);
    }

    if (this.sampleSetLoads.has(cacheKey)) {
      return this.sampleSetLoads.get(cacheKey);
    }

    const url = `${MIDI_JS_SOUNDFONT_BASE_URL}/${instrument}-mp3.js`;
    const loadPromise = fetchCachedWithTimeout(url, { mode: 'cors' }, SOUNDFONT_LOAD_TIMEOUT_MS)
      .then((response) => {
        if (!response.ok) {
          throw new Error(`Failed to load soundfont: ${url}`);
        }
        return response.text();
      })
      .then((text) => {
        const parsed = parseMidiJsSoundfont(text, instrument);
        this.sampleSets.set(cacheKey, parsed);
        this.sampleSetLoads.delete(cacheKey);
        return parsed;
      })
      .catch((error) => {
        this.sampleSetLoads.delete(cacheKey);
        console.warn(`MIDI.js soundfont load failed for "${instrument}".`, error);
        throw error;
      });

    this.sampleSetLoads.set(cacheKey, loadPromise);
    return loadPromise;
  }

  pickDrumSample(sampleSetId, piece) {
    const samples = this.sampleSets.get(sampleSetId);
    if (!Array.isArray(samples) || !samples.length) {
      return null;
    }
    if (piece) {
      const exact = samples.find((sample) => sample.piece === piece);
      if (exact) return exact;
    }
    return samples[0];
  }

  pickSample(sampleSetId, targetFrequency) {
    const samples = this.sampleSets.get(sampleSetId);
    if (!Array.isArray(samples) || !samples.length) {
      return null;
    }

    const targetMidi = frequencyToMidi(targetFrequency);
    let bestSample = samples[0];
    let bestDistance = Infinity;

    samples.forEach((sample) => {
      const distance = Math.abs(sample.midi - targetMidi);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestSample = sample;
      }
    });

    return bestSample;
  }
}

export { soundfontNameFromMidiInstrument };

export default new AudioEngine();
