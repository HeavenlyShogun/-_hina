import test from 'node:test';
import assert from 'node:assert/strict';
import { writeMidi } from 'midi-file';

import {
  STANDARD_MIDI_PERCUSSION_CHANNEL,
  filterPercussionTracks,
  isPercussionEvent,
  isPercussionMetadata,
  isPercussionTrack,
  isStandardMidiPercussionChannel,
  normalizeMidiChannel,
} from '../src/utils/midiChannel.js';
import { midiBytesToSlim } from '../src/utils/midiToSlim.js';
import { clearNormalizeScoreSourceCache, normalizeScoreSource } from '../src/utils/score.js';
import { applyPlaybackMode, detectEventFamily } from '../src/utils/scoreModeFilter.js';
import { getScoreTracks } from '../src/utils/scoreTracks.js';
import { exportScoreToEsp32SongTxt } from '../src/utils/esp32SongExporter.js';
import { filterRenderableWavEvents, renderScoreToWav } from '../src/services/audioOfflineRenderer.js';
import { PlaybackController } from '../src/services/playbackController.js';

function createChannelMatrixMidiBytes() {
  return Uint8Array.from(writeMidi({
    header: {
      format: 1,
      numTracks: 4,
      ticksPerBeat: 480,
    },
    tracks: [
      [
        { deltaTime: 0, meta: true, type: 'setTempo', microsecondsPerBeat: 500000 },
        { deltaTime: 0, meta: true, type: 'timeSignature', numerator: 4, denominator: 4, metronome: 24, thirtyseconds: 8 },
        { deltaTime: 0, meta: true, type: 'endOfTrack' },
      ],
      [
        { deltaTime: 0, meta: true, type: 'trackName', text: 'Channel 8 Organ' },
        { deltaTime: 0, type: 'programChange', channel: 8, programNumber: 16 },
        { deltaTime: 0, type: 'noteOn', channel: 8, noteNumber: 60, velocity: 100 },
        { deltaTime: 480, type: 'noteOff', channel: 8, noteNumber: 60, velocity: 0 },
        { deltaTime: 0, meta: true, type: 'endOfTrack' },
      ],
      [
        { deltaTime: 0, meta: true, type: 'trackName', text: 'Channel 9 GM Drums' },
        { deltaTime: 0, type: 'noteOn', channel: 9, noteNumber: 36, velocity: 110 },
        { deltaTime: 480, type: 'noteOff', channel: 9, noteNumber: 36, velocity: 0 },
        { deltaTime: 0, meta: true, type: 'endOfTrack' },
      ],
      [
        { deltaTime: 0, meta: true, type: 'trackName', text: 'Channel 10 Melodic Strings' },
        { deltaTime: 0, type: 'programChange', channel: 10, programNumber: 48 },
        { deltaTime: 0, type: 'noteOn', channel: 10, noteNumber: 64, velocity: 105 },
        { deltaTime: 480, type: 'noteOff', channel: 10, noteNumber: 64, velocity: 0 },
        { deltaTime: 0, meta: true, type: 'endOfTrack' },
      ],
    ],
  }));
}

test('midiChannel core helpers enforce 0-based channel 9 as the sole standard percussion channel', () => {
  assert.equal(STANDARD_MIDI_PERCUSSION_CHANNEL, 9);

  assert.equal(normalizeMidiChannel(8), 8);
  assert.equal(normalizeMidiChannel(9), 9);
  assert.equal(normalizeMidiChannel(10), 10);
  assert.equal(normalizeMidiChannel(10, { oneBased: true }), 9);
  assert.equal(normalizeMidiChannel(11, { oneBased: true }), 10);
  assert.equal(normalizeMidiChannel(null), null);
  assert.equal(normalizeMidiChannel(undefined), null);
  assert.equal(normalizeMidiChannel(''), null);
  assert.equal(normalizeMidiChannel(Number.NaN), null);
  assert.equal(normalizeMidiChannel(16), null);
  assert.equal(normalizeMidiChannel(-1), null);

  assert.equal(isStandardMidiPercussionChannel(8), false);
  assert.equal(isStandardMidiPercussionChannel(9), true);
  assert.equal(isStandardMidiPercussionChannel(10), false);
  assert.equal(isStandardMidiPercussionChannel(10, { oneBased: true }), true);
  assert.equal(isStandardMidiPercussionChannel(null), false);
  assert.equal(isStandardMidiPercussionChannel(undefined), false);
  assert.equal(isStandardMidiPercussionChannel(''), false);

  assert.equal(isPercussionMetadata({ channel: 8 }), false);
  assert.equal(isPercussionMetadata({ channel: 9 }), true);
  assert.equal(isPercussionMetadata({ channel: 10 }), false);
  assert.equal(isPercussionMetadata({ channel: 2, isPercussion: true }), true);
  assert.equal(isPercussionMetadata({ channel: 9, isPercussion: false }), false);
  assert.equal(isPercussionMetadata({ channel: 3, instrumentFamily: 'drums' }), true);
  assert.equal(isPercussionMetadata({ channel: 10, instrument: 'Acoustic Grand Piano' }), false);
  assert.equal(isPercussionMetadata({ channel: null }), false);

  assert.equal(isPercussionTrack(['Ch8', 8, 'program-16', 16, null]), false);
  assert.equal(isPercussionTrack(['Ch9', 9, 'program-0', 0, null]), true);
  assert.equal(isPercussionTrack(['Ch10', 10, 'program-48', 48, null]), false);
  assert.equal(isPercussionTrack(['Custom Drums', 4, 'program-0', 0, 'drums']), true);
  assert.equal(isPercussionTrack({ channel: 10, instrument: 'String Ensemble' }), false);
  assert.equal(isPercussionTrack({ channel: 4, isPercussion: true }), true);
});

test('Slim MIDI import + normalizeScoreSource preserve channel 10 melody and classify channel 9 as percussion', () => {
  clearNormalizeScoreSourceCache();
  const slim = midiBytesToSlim(createChannelMatrixMidiBytes(), { fileName: 'channel-matrix.mid' });
  const normalized = normalizeScoreSource(slim);

  const byChannel = new Map(normalized.events.map((event) => [event.channel, event]));
  assert.equal(byChannel.get(8)?.isPercussion, false);
  assert.equal(byChannel.get(9)?.isPercussion, true);
  assert.equal(byChannel.get(9)?.midiSampleSet, 'pearl-acoustic-drums');
  assert.equal(byChannel.get(10)?.isPercussion, false);
  assert.equal(byChannel.get(10)?.midiSampleSet, 'gm:string_ensemble_1');

  // Explicit drums family / isPercussion on a non-9 channel must also be honored
  const v2ExplicitDrums = {
    version: '2.0',
    transport: { bpm: 120, timeSigNum: 4, timeSigDen: 4, resolution: 480 },
    playback: { tone: 'midi-original', fixedPitch: true },
    tracks: [
      {
        id: 'custom-perc',
        name: 'Custom Perc',
        channel: 2,
        instrumentFamily: 'drums',
        events: [{ type: 'note', tick: 0, durationTicks: 240, midi: 38, key: 'a', velocity: 0.9 }],
      },
      {
        id: 'ch10-melody',
        name: 'CH11 Synth',
        channel: 10,
        instrument: 'Acoustic Grand Piano',
        events: [{ type: 'note', tick: 0, durationTicks: 240, midi: 64, key: 'd', velocity: 0.9 }],
      },
      {
        id: 'missing-channel',
        name: 'No Channel',
        events: [{ type: 'note', tick: 240, durationTicks: 240, midi: 67, key: 'g', velocity: 0.9 }],
      },
    ],
  };
  const v2Normalized = normalizeScoreSource(v2ExplicitDrums);
  const customPerc = v2Normalized.events.find((e) => e.trackId === 'custom-perc');
  const ch10Melody = v2Normalized.events.find((e) => e.trackId === 'ch10-melody');
  const missingCh = v2Normalized.events.find((e) => e.trackId === 'missing-channel');
  assert.equal(customPerc?.isPercussion, true);
  assert.equal(ch10Melody?.isPercussion, false);
  assert.equal(ch10Melody?.channel, 10);
  assert.equal(missingCh?.isPercussion, false);
  assert.equal(missingCh?.channel, null);
});

test('applyPlaybackMode keeps channel 10 melody across solo, band, and orchestra while isolating channel 9 drums', () => {
  clearNormalizeScoreSourceCache();
  const slim = midiBytesToSlim(createChannelMatrixMidiBytes(), { fileName: 'channel-matrix.mid' });
  const normalized = normalizeScoreSource(slim);

  // Solo mode removes channel 9 percussion, keeps channel 8 (C4) and channel 10 (E4)
  const solo = applyPlaybackMode(normalized, 'solo', 'piano', { soloPitchMode: 'natural' });
  assert.deepEqual(
    solo.events.map((event) => event.channel).sort((a, b) => a - b),
    [8, 10],
  );

  // Band mode routes channel 9 to drums and channel 8 + 10 to melody
  assert.equal(detectEventFamily({ channel: 8, midi: 60 }), 'melody');
  assert.equal(detectEventFamily({ channel: 9, midi: 36 }), 'drums');
  assert.equal(detectEventFamily({ channel: 10, midi: 64 }), 'melody');
  assert.equal(detectEventFamily({ channel: 2, isPercussion: true, midi: 64 }), 'drums');

  const band = applyPlaybackMode(normalized, 'band', 'midi-original', { bandCount: 4 });
  const bandByChannel = new Map(band.events.map((event) => [event.channel, event]));
  assert.equal(bandByChannel.get(8)?.midiInstrument, 'melody');
  assert.equal(bandByChannel.get(8)?.isPercussion, false);
  assert.equal(bandByChannel.get(9)?.midiInstrument, 'drums');
  assert.equal(bandByChannel.get(9)?.isPercussion, true);
  assert.equal(bandByChannel.get(10)?.midiInstrument, 'melody');
  assert.equal(bandByChannel.get(10)?.isPercussion, false);

  // Orchestra mode keeps channel 10 non-percussion unless explicitly assigned drum tone
  const orchestra = applyPlaybackMode(normalized, 'orchestra', 'midi-original', {});
  const orchByChannel = new Map(orchestra.events.map((event) => [event.channel, event]));
  assert.equal(orchByChannel.get(8)?.isPercussion, false);
  assert.equal(orchByChannel.get(9)?.isPercussion, true);
  assert.equal(orchByChannel.get(10)?.isPercussion, false);
});

test('PlaybackController lights keys for channel 10 melody and suppresses visual key lighting for channel 9 percussion', () => {
  const prevWindow = globalThis.window;
  globalThis.window = {
    setTimeout: () => 1,
    clearTimeout: () => {},
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
  };

  try {
    const attacks = [];
    const controller = new PlaybackController({
      isReady: () => true,
      getCurrentTime: () => 10,
      stopAll: () => {},
      scheduleNote: () => {},
    });
    controller.setCallbacks({
      onVisualAttack: (key, event) => attacks.push({ key, channel: event.channel }),
    });
    controller.load(
      [
        { tick: 0, durationTicks: 240, k: 'a', midi: 60, channel: 8 },
        { tick: 0, durationTicks: 240, k: 's', midi: 36, channel: 9 },
        { tick: 0, durationTicks: 240, k: 'd', midi: 64, channel: 10 },
      ],
      1,
      { bpm: 120, resolution: 480 },
    );

    const loadedByChannel = new Map(controller.events.map((event) => [event.channel, event]));
    assert.equal(loadedByChannel.get(8)?.isPercussion, false);
    assert.equal(loadedByChannel.get(9)?.isPercussion, true);
    assert.equal(loadedByChannel.get(10)?.isPercussion, false);

    controller.transport.status = 'playing';
    controller.transport.anchorAudioTime = 10;
    controller.transport.anchorTick = 0;
    controller.visualTick(controller.transport.generation);

    assert.deepEqual(
      attacks.map((entry) => entry.channel).sort((a, b) => a - b),
      [8, 10],
    );
  } finally {
    globalThis.window = prevWindow;
  }
});

test('WAV offline renderer and ESP32 exporter preserve channel 10 melody and exclude channel 9 percussion by default', async () => {
  clearNormalizeScoreSourceCache();
  const slim = midiBytesToSlim(createChannelMatrixMidiBytes(), { fileName: 'channel-matrix.mid' });
  const normalized = normalizeScoreSource(slim);

  const renderableDefault = filterRenderableWavEvents(normalized.events);
  assert.deepEqual(
    renderableDefault.map((event) => event.channel).sort((a, b) => a - b),
    [8, 10],
  );
  const renderableWithDrums = filterRenderableWavEvents(normalized.events, { includePercussion: true });
  assert.deepEqual(
    renderableWithDrums.map((event) => event.channel).sort((a, b) => a - b),
    [8, 9, 10],
  );

  // Full renderScoreToWav test with a channel-10-only score must succeed (previously threw "no playable notes"!)
  const channel10OnlyScore = {
    version: '3.2-ultra-slim',
    transport: { bpm: 120, timeSigNum: 4, timeSigDen: 4, resolution: 480 },
    playback: { tone: 'midi-original', fixedPitch: true },
    tracks: [['CH11 Lead', 10, 'program-48', 48, null]],
    notes: [[0, 480, 64, 0.9, 0]],
  };

  const prevWindow = globalThis.window;
  const scheduledOscillators = [];
  class MockOfflineAudioContext {
    constructor(channels, length, sampleRate) {
      this.sampleRate = sampleRate;
      this.length = length;
      this.destination = {};
    }
    createGain() {
      return {
        gain: {
          value: 1,
          setValueAtTime() {},
          linearRampToValueAtTime() {},
          exponentialRampToValueAtTime() {},
        },
        connect() {},
      };
    }
    createBiquadFilter() {
      return {
        type: 'lowpass',
        frequency: { value: 1000, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} },
        Q: { value: 1, setValueAtTime() {} },
        connect() {},
      };
    }
    createOscillator() {
      const osc = {
        type: 'sine',
        frequency: { value: 440, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} },
        detune: { value: 0, setValueAtTime() {} },
        connect() {},
        start(t) { osc.startedAt = t; },
        stop(t) { osc.stoppedAt = t; },
      };
      scheduledOscillators.push(osc);
      return osc;
    }
    async startRendering() {
      return {
        numberOfChannels: 2,
        length: 64,
        sampleRate: this.sampleRate,
        getChannelData: () => new Float32Array(64),
      };
    }
  }
  globalThis.window = { OfflineAudioContext: MockOfflineAudioContext };
  try {
    const wavBlob = await renderScoreToWav(channel10OnlyScore, { reverb: false });
    assert.equal(wavBlob.type, 'audio/wav');
    assert.ok(wavBlob.size > 44);
    assert.ok(scheduledOscillators.length > 0, 'Channel 10 melody must schedule audio oscillators');
  } finally {
    globalThis.window = prevWindow;
  }

  // ESP32 export must also export channel 10 melody and ignore channel 9 percussion by default
  const songTxtCh10 = exportScoreToEsp32SongTxt(channel10OnlyScore, { snapToLyre21: false });
  const dataLinesCh10 = songTxtCh10.trim().split('\n').filter((line) => !line.startsWith('#'));
  assert.equal(dataLinesCh10.length, 1);
  assert.ok(dataLinesCh10[0].startsWith('64,'), `Expected MIDI 64 from channel 10, got ${dataLinesCh10[0]}`);

  const channel9OnlyScore = {
    version: '3.2-ultra-slim',
    transport: { bpm: 120, timeSigNum: 4, timeSigDen: 4, resolution: 480 },
    playback: { tone: 'midi-original', fixedPitch: true },
    tracks: [['Drums', 9, 'program-0', 0, 'drums']],
    notes: [[0, 480, 36, 0.9, 0]],
  };
  assert.throws(() => exportScoreToEsp32SongTxt(channel9OnlyScore), /沒有可匯出的有效音符/);
});

test('getScoreTracks (InstrumentSelector) and filterPercussionTracks (App import) treat only channel 9 as percussion', () => {
  const slim = midiBytesToSlim(createChannelMatrixMidiBytes(), { fileName: 'channel-matrix.mid' });

  const tracks = getScoreTracks(slim);
  assert.equal(tracks.length, 3);
  const trackByChannel = new Map(tracks.map((track) => [track.channel, track]));

  assert.equal(trackByChannel.get(8)?.isPercussion, false);
  assert.equal(trackByChannel.get(8)?.midiSampleSet, 'gm:drawbar_organ');

  assert.equal(trackByChannel.get(9)?.isPercussion, true);
  assert.equal(trackByChannel.get(9)?.midiSampleSet, 'pearl-acoustic-drums');

  assert.equal(trackByChannel.get(10)?.isPercussion, false);
  assert.equal(trackByChannel.get(10)?.midiSampleSet, 'gm:string_ensemble_1');

  const filtered = filterPercussionTracks(slim);
  assert.equal(filtered.tracks.length, 2);
  assert.deepEqual(filtered.tracks.map((track) => track[1]), [8, 10]);
  assert.equal(filtered.notes.length, 2);
  // Track index 2 (channel 10) must be remapped cleanly to track index 1 after removing channel 9
  assert.deepEqual(filtered.notes.map((entry) => entry[4]), [0, 1]);
  assert.equal(isPercussionEvent({ channel: 10 }), false);
});
