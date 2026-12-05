import { DEFAULT_SCORE_PARAMS, KEY_INFO_MAP } from '../constants/music.js';
import { TONE_PRESETS } from '../constants/tonePresets.js';
import { isPercussionEvent } from '../utils/midiChannel.js';
import { normalizeScoreSource } from '../utils/score.js';
import { applyPlaybackMode } from '../utils/scoreModeFilter.js';
import { downloadEsp32SongTxt, exportScoreToEsp32SongTxt } from '../utils/esp32SongExporter.js';

const TAIL_SECONDS = 1.6;
const MIN_DURATION_SECONDS = 0.08;
const VALID_OSC_TYPES = new Set(['sine', 'square', 'sawtooth', 'triangle']);

function getOfflineAudioContext(duration, sampleRate) {
  const OfflineContext = window.OfflineAudioContext ?? window.webkitOfflineAudioContext;
  if (!OfflineContext) throw new Error('This browser does not support OfflineAudioContext.');
  return new OfflineContext(2, Math.ceil(duration * sampleRate), sampleRate);
}

function frequencyForEvent(event, globalKeyOffset, accidentals) {
  const fromEvent = Number(event?.frequency);
  const fromKey = KEY_INFO_MAP[event?.k]?.f;
  if (Number.isFinite(fromEvent) && fromEvent > 0) {
    return fromEvent;
  }

  const base = fromKey;
  if (!Number.isFinite(base) || base <= 0) return null;
  return base * 2 ** ((Number(globalKeyOffset) + (accidentals?.[event?.k] ? 1 : 0)) / 12);
}

function createTempoMap(playback) {
  const bpm = Math.max(Number(playback?.bpm) || DEFAULT_SCORE_PARAMS.bpm, 1);
  const resolution = Math.max(Number(playback?.resolution) || DEFAULT_SCORE_PARAMS.charResolution, 1);
  const fallback = (60 / bpm) / resolution;
  const entries = (Array.isArray(playback?.tempoMap) ? playback.tempoMap : [])
    .map((entry) => ({
      startTick: Math.max(Number(entry?.startTick) || 0, 0),
      secondsPerTick: Number(entry?.secondsPerTick) > 0
        ? Number(entry.secondsPerTick)
        : Number(entry?.bpm) > 0 ? (60 / Number(entry.bpm)) / resolution : fallback,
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

function createReverbImpulseBuffer(context, durationSeconds = 1.6, decay = 2.4) {
  const sampleRate = context.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * durationSeconds));
  const impulse = context.createBuffer(2, length, sampleRate);
  for (let channel = 0; channel < 2; channel += 1) {
    const data = impulse.getChannelData(channel);
    let seed = 1337 + channel * 997;
    for (let i = 0; i < length; i += 1) {
      seed = (seed * 16807) % 2147483647;
      const white = (seed / 1073741823.5) - 1;
      data[i] = white * ((1 - i / length) ** decay);
    }
  }
  return impulse;
}

function resolveTonePreset(toneName) {
  if (toneName && TONE_PRESETS[toneName]) {
    return TONE_PRESETS[toneName];
  }
  return TONE_PRESETS.piano;
}

function scheduleSynthesizedNote(context, destination, event, options) {
  const frequency = frequencyForEvent(event, options.globalKeyOffset, options.accidentals);
  if (!frequency) return;

  const preset = resolveTonePreset(event?.tone || options.tone);
  const start = Math.max(Number(event.time) || 0, 0);
  const rawDuration = Math.max(Number(event.playDurationSec ?? event.durationSec) || 0, MIN_DURATION_SECONDS);
  const attack = Math.max(0.002, Number(preset?.atk) || 0.008);
  const decay = Math.max(0.04, Number(preset?.dec) || 0.24);
  const sustainValue = Number.isFinite(Number(preset?.sus)) ? Number(preset.sus) : 0.55;
  const sustain = Math.max(0.001, Math.min(1, sustainValue));
  const release = Math.max(0.06, Math.min(1.2, Number(preset?.release) || 0.24));
  const peakScale = Math.max(0.15, Math.min(1, Number(preset?.pk) || 0.72));
  const layerGain = Math.max(0.15, Math.min(1, Number(preset?.layerGain) || 0.85));
  const velocity = Math.min(1, Math.max(0.04, Number(event.v ?? preset?.velocity) || 0.85));
  const channelGain = event?.channelGain !== undefined && Number.isFinite(Number(event.channelGain))
    ? Math.max(0, Math.min(1, Number(event.channelGain)))
    : 1;
  if (channelGain <= 0) return;

  const releaseStart = Math.max(start + attack + 0.015, start + rawDuration);
  const stopAt = releaseStart + release;
  const peakGain = Math.max(0.001, 0.22 * velocity * peakScale * layerGain * channelGain);
  const sustainGain = Math.max(0.0002, peakGain * sustain);

  const voiceGain = context.createGain();
  voiceGain.gain.setValueAtTime(0.0001, start);
  voiceGain.gain.exponentialRampToValueAtTime(peakGain, start + attack);
  voiceGain.gain.exponentialRampToValueAtTime(sustainGain, Math.min(releaseStart, start + attack + decay));
  voiceGain.gain.setValueAtTime(sustainGain, releaseStart);
  voiceGain.gain.exponentialRampToValueAtTime(0.0001, stopAt);

  let voiceOutput = voiceGain;
  if (preset?.flt && typeof context.createBiquadFilter === 'function') {
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    const startMult = Math.max(1.5, Number(preset.fltStartMult) || 6);
    const endMult = Math.max(1, Number(preset.fltEndMult) || 2.2);
    const fltDec = Math.max(0.08, Number(preset.fltDec) || 0.35);
    const startFreq = Math.min(18000, Math.max(220, frequency * startMult));
    const endFreq = Math.min(16000, Math.max(180, frequency * endMult));
    filter.frequency.setValueAtTime(startFreq, start);
    filter.frequency.exponentialRampToValueAtTime(endFreq, start + fltDec);
    voiceGain.connect(filter);
    voiceOutput = filter;
  }

  voiceOutput.connect(destination);

  const oscType = VALID_OSC_TYPES.has(preset?.type) ? preset.type : 'triangle';
  const fundamental = context.createOscillator();
  fundamental.type = oscType;
  fundamental.frequency.setValueAtTime(frequency, start);
  fundamental.connect(voiceGain);
  fundamental.start(start);
  fundamental.stop(stopAt);

  const harmonics = Array.isArray(preset?.harmonics) && preset.harmonics.length > 0
    ? preset.harmonics
    : [{ ratio: 2, gain: 0.18, type: 'sine', detune: 0 }];

  harmonics.forEach((harmonicSpec) => {
    const ratio = Number(harmonicSpec?.ratio) || 2;
    const harmFreq = frequency * ratio;
    if (harmFreq >= (context.sampleRate / 2) * 0.92) return;
    const harmonicOsc = context.createOscillator();
    const harmonicGain = context.createGain();
    harmonicOsc.type = VALID_OSC_TYPES.has(harmonicSpec?.type) ? harmonicSpec.type : 'sine';
    harmonicOsc.frequency.setValueAtTime(harmFreq, start);
    if (Number.isFinite(Number(harmonicSpec?.detune)) && harmonicOsc.detune) {
      harmonicOsc.detune.setValueAtTime(Number(harmonicSpec.detune), start);
    }
    const initialHarmonicGain = Math.max(0.001, Math.min(0.6, Number(harmonicSpec?.gain) || 0.15));
    harmonicGain.gain.setValueAtTime(initialHarmonicGain, start);
    harmonicGain.gain.exponentialRampToValueAtTime(0.0001, Math.min(start + Math.max(0.25, decay * 1.4), stopAt));
    harmonicOsc.connect(harmonicGain);
    harmonicGain.connect(voiceGain);
    harmonicOsc.start(start);
    harmonicOsc.stop(stopAt);
  });
}

function audioBufferToWav(buffer) {
  const channels = Math.min(buffer.numberOfChannels, 2);
  const frameCount = buffer.length;
  const blockAlign = channels * 2;
  const output = new ArrayBuffer(44 + frameCount * blockAlign);
  const view = new DataView(output);
  const writeText = (offset, value) => [...value].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)));
  writeText(0, 'RIFF'); view.setUint32(4, 36 + frameCount * blockAlign, true);
  writeText(8, 'WAVE'); writeText(12, 'fmt '); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, channels, true);
  view.setUint32(24, buffer.sampleRate, true); view.setUint32(28, buffer.sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true); view.setUint16(34, 16, true);
  writeText(36, 'data'); view.setUint32(40, frameCount * blockAlign, true);
  const channelData = Array.from({ length: channels }, (_, index) => buffer.getChannelData(index));
  let offset = 44;
  for (let frame = 0; frame < frameCount; frame += 1) {
    channelData.forEach((data) => {
      const sample = Math.max(-1, Math.min(1, data[frame]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    });
  }
  return new Blob([output], { type: 'audio/wav' });
}

export function filterRenderableWavEvents(events = [], { includePercussion = false } = {}) {
  return (Array.isArray(events) ? events : []).filter((event) => (
    !event?.isRest
    && (includePercussion === true || !isPercussionEvent(event))
    && (event?.channelGain === undefined || Number(event.channelGain) > 0)
  ));
}

/** Render the supplied score with browser-native synthesis and return a WAV Blob. */
export async function renderScoreToWav(score, options = {}) {
  if (typeof window === 'undefined') throw new Error('WAV rendering is only available in a browser.');
  const baseNormalized = normalizeScoreSource(score, {
    bpm: options.bpm ?? DEFAULT_SCORE_PARAMS.bpm,
    timeSigNum: options.timeSigNum ?? DEFAULT_SCORE_PARAMS.timeSigNum,
    timeSigDen: options.timeSigDen ?? DEFAULT_SCORE_PARAMS.timeSigDen,
    charResolution: options.charResolution ?? DEFAULT_SCORE_PARAMS.charResolution,
    globalKeyOffset: options.globalKeyOffset ?? DEFAULT_SCORE_PARAMS.globalKeyOffset,
  });
  const normalized = options.playbackMode
    ? applyPlaybackMode(
      baseNormalized,
      options.playbackMode,
      options.tone ?? baseNormalized.playback?.tone ?? DEFAULT_SCORE_PARAMS.tone,
      options.instrumentConfig,
    )
    : baseNormalized;
  const tempo = createTempoMap(normalized.playback);
  const events = filterRenderableWavEvents(normalized.events, {
    includePercussion: options.includePercussion === true,
  });
  if (!events.length) throw new Error('The current score has no playable notes.');
  const endTime = events.reduce((end, event) => {
    const start = ticksToSeconds(event.startTick ?? event.tick, tempo);
    const finish = ticksToSeconds(
      (event.startTick ?? event.tick ?? 0) + (event.durationTicks ?? event.durationTick ?? 1),
      tempo,
    );
    event.time = start;
    event.durationSec = Math.max(finish - start, MIN_DURATION_SECONDS);
    return Math.max(end, finish);
  }, 0);
  const context = getOfflineAudioContext(Math.max(endTime + TAIL_SECONDS, 1), options.sampleRate ?? 44100);
  const master = context.createGain();
  master.gain.value = Math.min(1, Math.max(0.05, Number(options.gain) || 0.72));
  master.connect(context.destination);

  const dryBus = context.createGain();
  dryBus.gain.value = 1;
  dryBus.connect(master);

  const useReverb = options.reverb ?? normalized.playback?.reverb ?? false;
  if (useReverb && typeof context.createConvolver === 'function') {
    try {
      const convolver = context.createConvolver();
      convolver.buffer = createReverbImpulseBuffer(context);
      const wetGain = context.createGain();
      wetGain.gain.value = 0.24;
      dryBus.connect(convolver);
      convolver.connect(wetGain);
      wetGain.connect(master);
    } catch {
      // Fallback to dry signal if ConvolverNode is unsupported in test mocks.
    }
  }

  const effectiveOptions = {
    ...options,
    tone: options.tone ?? normalized.playback?.tone ?? DEFAULT_SCORE_PARAMS.tone,
  };
  events.forEach((event) => scheduleSynthesizedNote(context, dryBus, event, effectiveOptions));
  return audioBufferToWav(await context.startRendering());
}

export async function downloadTrack01Wav(score, options = {}) {
  const blob = await renderScoreToWav(score, options);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = 'TRACK01.WAV';
  document.body.appendChild(link); link.click(); link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return blob;
}

export { downloadEsp32SongTxt, exportScoreToEsp32SongTxt };

