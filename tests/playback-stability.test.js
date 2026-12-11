import test from 'node:test';
import assert from 'node:assert/strict';
import { PlaybackController } from '../src/services/playbackController.js';
import { AudioEngine } from '../src/services/audioEngine.js';
import { midiBytesToSlim } from '../src/utils/midiToSlim.js';
import midiFile from 'midi-file';
import { normalizeScoreSource } from '../src/utils/score.js';
import { applyPlaybackMode } from '../src/utils/scoreModeFilter.js';

let originalWindow;
let nextId;
let timers;
let frames;
let cancelledTimers;
let cancelledFrames;

function installWindowMock() {
  originalWindow = globalThis.window;
  nextId = 0;
  timers = new Map();
  frames = new Map();
  cancelledTimers = [];
  cancelledFrames = [];
  globalThis.window = {
    setTimeout(callback) { const id = ++nextId; timers.set(id, callback); return id; },
    clearTimeout(id) { cancelledTimers.push(id); timers.delete(id); },
    requestAnimationFrame(callback) { const id = ++nextId; frames.set(id, callback); return id; },
    cancelAnimationFrame(id) { cancelledFrames.push(id); frames.delete(id); },
  };
}

function restoreWindowMock() {
  if (originalWindow === undefined) delete globalThis.window;
  else globalThis.window = originalWindow;
}

function fakeEngine(resume = async () => {}) {
  return {
    currentTime: 1,
    stopCount: 0,
    scheduled: [],
    getCurrentTime() { return this.currentTime; },
    async resume() { await resume(); },
    stopAll() { this.stopCount += 1; },
    scheduleNote(...args) { this.scheduled.push(args); },
  };
}

function makeController(engine) {
  const controller = new PlaybackController(engine);
  controller.load([
    { tick: 0, durationTicks: 120, frequency: 440 },
    { tick: 480, durationTicks: 120, frequency: 493.88 },
  ], 1, { bpm: 120, resolution: 480 });
  return controller;
}

test('play-stop during async audio resume cannot start a stale scheduler', async () => {
  installWindowMock();
  try {
    let resolveResume;
    const resumeGate = new Promise((resolve) => { resolveResume = resolve; });
    const engine = fakeEngine(() => resumeGate);
    const controller = makeController(engine);
    const starting = controller.play();
    controller.stop();
    resolveResume();
    await starting;
    assert.equal(controller.getState().status, 'stopped');
    assert.equal(engine.scheduled.length, 0);
    assert.equal(controller.schedulerTimer, null);
    assert.equal(controller.visualFrame, null);
  } finally { restoreWindowMock(); }
});

test('concurrent play requests schedule one event loop; stop clears its timer and frame', async () => {
  installWindowMock();
  try {
    let resolveResume;
    const resumeGate = new Promise((resolve) => { resolveResume = resolve; });
    const engine = fakeEngine(() => resumeGate);
    const controller = makeController(engine);
    const firstPlay = controller.play();
    const secondPlay = controller.play();
    resolveResume();
    await Promise.all([firstPlay, secondPlay]);
    assert.equal(controller.getState().status, 'playing');
    assert.equal(engine.scheduled.length, 1);
    assert.equal(timers.size, 1);
    assert.equal(frames.size, 1);
    controller.stop();
    assert.equal(controller.schedulerTimer, null);
    assert.equal(controller.visualFrame, null);
    assert.equal(timers.size, 0);
    assert.equal(frames.size, 0);
    assert.equal(cancelledTimers.length, 1);
    assert.equal(cancelledFrames.length, 1);
  } finally { restoreWindowMock(); }
});

test('pause, seek, and reload release audio and invalidate controller timers', async () => {
  installWindowMock();
  try {
    const engine = fakeEngine();
    const controller = makeController(engine);
    await controller.play();
    controller.pause();
    assert.equal(controller.getState().status, 'paused');
    assert.equal(timers.size, 0);
    assert.equal(frames.size, 0);
    const stopCountAfterPause = engine.stopCount;
    await controller.seek({ tick: 240 });
    assert.equal(controller.getState().currentTick, 240);
    assert.ok(engine.stopCount > stopCountAfterPause);
    await controller.play();
    controller.load([{ tick: 0, durationTicks: 100, frequency: 330 }], 0.5, { bpm: 120, resolution: 480 });
    assert.equal(controller.getState().status, 'stopped');
    assert.equal(timers.size, 0);
    assert.equal(frames.size, 0);
  } finally { restoreWindowMock(); }
});

test('stop during async seek resume cannot restart the previous transport', async () => {
  installWindowMock();
  try {
    let resolveSeekResume;
    let resumeCalls = 0;
    const seekGate = new Promise((resolve) => { resolveSeekResume = resolve; });
    const engine = fakeEngine(() => (++resumeCalls === 1 ? undefined : seekGate));
    const controller = makeController(engine);
    await controller.play();
    const seeking = controller.seek({ tick: 240 });
    controller.stop();
    resolveSeekResume();
    await seeking;
    assert.equal(controller.getState().status, 'stopped');
    assert.equal(controller.schedulerTimer, null);
    assert.equal(controller.visualFrame, null);
    assert.equal(timers.size, 0);
    assert.equal(frames.size, 0);
  } finally { restoreWindowMock(); }
});

test('AudioEngine releases each shared Tone instrument with releaseAll and clears live tracking', () => {
  installWindowMock();
  try {
    const engine = new AudioEngine();
    let releases = 0;
    const instrument = { releaseAll() { releases += 1; } };
    const voice = { sourceType: 'tone-sampler', toneInstrument: instrument, endTime: 3, cleanupTimer: null };
    engine.audioContext = { currentTime: 1 };
    engine.activeVoices.add(voice);
    engine.activeLiveVoices.set('manual', voice);
    engine.scheduleToneVoiceCleanup = () => {};
    engine.stopAll();
    assert.equal(releases, 1);
    assert.equal(engine.activeLiveVoices.size, 0);
    assert.equal(voice.isReleased, true);
  } finally { restoreWindowMock(); }
});

test('Slim MIDI import normalizes the source program and channel for runtime playback', () => {
  let previous = 0;
  const tracks = [[
    { type: 'trackName', text: 'Strings', tick: 0 },
    { type: 'programChange', channel: 2, programNumber: 48, tick: 0 },
    { type: 'noteOn', channel: 2, noteNumber: 67, velocity: 100, tick: 0 },
    { type: 'noteOff', channel: 2, noteNumber: 67, velocity: 0, tick: 240 },
    { type: 'endOfTrack', tick: 240 },
  ].map((event) => { const next = { ...event, deltaTime: event.tick - previous }; previous = event.tick; delete next.tick; return next; })];
  const bytes = midiFile.writeMidi({ header: { format: 0, numTracks: 1, ticksPerBeat: 480 }, tracks });
  const slim = midiBytesToSlim(bytes, { fileName: 'strings.mid' });
  const runtime = normalizeScoreSource(slim);
  assert.equal(slim.version, '3.2-ultra-slim');
  assert.equal(slim.tracks[0][5], 0);
  assert.equal(runtime.events.length, 1);
  assert.equal(runtime.events[0].midi, 67);
  assert.equal(runtime.events[0].channel, 2);
  assert.equal(runtime.events[0].midiProgramNumber, 48);
  assert.equal(runtime.events[0].frequency, 440 * 2 ** ((67 - 69) / 12));
});

test('applyPlaybackMode supports solo pitch modes, band slot roles/solo, and orchestra source merging', () => {
  const baseScore = {
    events: [
      { id: 'n1', tick: 0, durationTicks: 240, midi: 60, trackId: '0', midiInstrument: 'Piano', midiSampleSet: 'gm:acoustic_grand_piano' },
      { id: 'n2', tick: 0, durationTicks: 240, midi: 61, trackId: '0', midiInstrument: 'Piano', midiSampleSet: 'gm:acoustic_grand_piano' },
      { id: 'n3', tick: 0, durationTicks: 240, midi: 40, trackId: '1', midiInstrument: 'Bass', midiSampleSet: 'gm:electric_bass_finger' },
      { id: 'n4', tick: 0, durationTicks: 240, midi: 36, trackId: '2', channel: 9, isPercussion: true, midiSampleSet: 'pearl-acoustic-drums' },
    ],
    maxTime: 1,
    playback: { bpm: 120, resolution: 480 },
  };

  // Solo default mode (chromatic) preserves full-range original MIDI pitches and accidentals without folding
  const soloDefault = applyPlaybackMode(baseScore, 'solo', 'violin');
  assert.equal(soloDefault.events.length, 3);
  assert.deepEqual(soloDefault.events.map((e) => e.midi), [60, 61, 40]);

  // Solo natural mode drops percussion and accidentals (61 = C#4), folds 40 (E2) to 52 (E3)
  const soloNatural = applyPlaybackMode(baseScore, 'solo', 'violin', { soloPitchMode: 'natural' });
  assert.equal(soloNatural.events.length, 2);
  assert.equal(soloNatural.events[0].midi, 60);
  assert.equal(soloNatural.events[1].midi, 52);

  // Solo snap mode keeps accidental 61 snapped to 60 (C4)
  const soloSnap = applyPlaybackMode(baseScore, 'solo', 'violin', { soloPitchMode: 'snap' });
  assert.equal(soloSnap.events.length, 3);
  assert.deepEqual(soloSnap.events.map((e) => e.midi), [60, 60, 52]);

  // Band mode respects slot custom family, tone, volume, and solo flag
  const bandSolo = applyPlaybackMode(baseScore, 'band', 'piano', {
    bandCount: 4,
    bandSlots: {
      'slot-1': { active: true, family: 'melody', tone: 'violin', volume: 0.7, solo: false },
      'slot-2': { active: true, family: 'bass', tone: 'bass', volume: 0.5, solo: true },
    },
  });
  assert.equal(bandSolo.events.length, 1);
  assert.equal(bandSolo.events[0].trackId, 'band-slot-2');
  assert.equal(bandSolo.events[0].tone, 'bass');
  assert.equal(bandSolo.events[0].channelGain, 0.5);

  // Orchestra mode merges imported orchestraSources and respects track solo and custom tone
  const orchestraMerged = applyPlaybackMode(baseScore, 'orchestra', 'midi-original', {
    orchestra: {
      0: { active: true, tone: 'orchestral-harp', volume: 0.8 },
      1: { active: false },
      2: { active: true, volume: 0.6 },
    },
    orchestraSources: {
      'src-1': {
        id: 'src-1',
        title: 'Extra Flute',
        active: true,
        volume: 0.5,
        tone: 'concert-flute',
        content: {
          version: '3.2-ultra-slim',
          transport: { bpm: 120, resolution: 480 },
          tracks: [['Flute', 0, 'Flute', 73, 'melody', 0]],
          notes: [[120, 240, 72, 0.8, 0]],
        },
      },
    },
  });
  const importedEvent = orchestraMerged.events.find((e) => e.sourceId === 'src-1');
  assert.ok(importedEvent);
  assert.equal(importedEvent.trackId, 'imported:src-1:0');
  assert.equal(importedEvent.tone, 'concert-flute');
  assert.equal(importedEvent.channelGain, 0.5);
});

test('PlaybackController preserves custom event tone, channelGain, and sourcePreference during scheduling', async () => {
  installWindowMock();
  try {
    const engine = fakeEngine();
    const controller = new PlaybackController(engine);
    controller.load([
      {
        tick: 0,
        durationTicks: 240,
        frequency: 440,
        tone: 'violin',
        channelGain: 0.5,
        isPercussion: false,
      },
    ], 1, { bpm: 120, resolution: 480 });

    await controller.play(null, {
      tone: 'midi-original',
      vol: 0.8,
      reverb: true,
      sourcePreference: 'synthesized',
    });

    assert.equal(engine.scheduled.length, 1);
    const [, , , scheduledConfig] = engine.scheduled[0];
    assert.equal(scheduledConfig.tone, 'violin');
    assert.ok(Math.abs(scheduledConfig.outputGain - 0.4) < 0.0001);
    assert.equal(scheduledConfig.sourcePreference, 'synthesized');
    controller.stop();
  } finally {
    restoreWindowMock();
  }
});

test('long-running playback over 10 minutes with jittery timer callbacks exhibits zero cumulative beat drift and no duplicate/dropped notes', async () => {
  installWindowMock();
  try {
    const engine = fakeEngine();
    const controller = new PlaybackController(engine);
    // 1,200 quarter notes at 120 BPM (480 PPQ) = 600 seconds (10 minutes)
    const totalNotes = 1200;
    const events = Array.from({ length: totalNotes }, (_, idx) => ({
      id: `note-${idx}`,
      tick: idx * 480,
      durationTicks: 240,
      frequency: 440,
    }));
    controller.load(events, 600, { bpm: 120, resolution: 480 });
    await controller.play();

    const anchorTime = controller.transport.anchorAudioTime;
    // Simulate jittery scheduler wakeups (between 18ms and 62ms) across 601 seconds
    let step = 0;
    while (engine.currentTime < anchorTime + 601) {
      const jitterSec = 0.018 + ((step * 17) % 45) / 1000;
      engine.currentTime += jitterSec;
      step += 1;
      const pendingCallbacks = [...timers.values()];
      timers.clear();
      pendingCallbacks.forEach((cb) => cb());
      if (controller.getState().status === 'stopped') break;
    }

    assert.equal(engine.scheduled.length, totalNotes);
    // Check first, middle, and final note (at 599.5s) for exact mathematical scheduling time (zero drift)
    const firstScheduledTime = engine.scheduled[0][1];
    const middleScheduledTime = engine.scheduled[600][1];
    const lastScheduledTime = engine.scheduled[totalNotes - 1][1];
    assert.ok(Math.abs(firstScheduledTime - (anchorTime + 0)) < 1e-9);
    assert.ok(Math.abs(middleScheduledTime - (anchorTime + 300)) < 1e-9);
    assert.ok(Math.abs(lastScheduledTime - (anchorTime + 599.5)) < 1e-9);
  } finally {
    restoreWindowMock();
  }
});

test('rapid stop-and-replay cycles never re-trigger stale notes from prior transport generations', async () => {
  installWindowMock();
  try {
    const engine = fakeEngine();
    const controller = makeController(engine);

    for (let cycle = 0; cycle < 5; cycle += 1) {
      await controller.play();
      controller.stop();
    }

    // Stale timers collected before stop must be no-ops if invoked
    assert.equal(timers.size, 0);
    engine.scheduled.length = 0;

    await controller.play();
    assert.equal(engine.scheduled.length, 1);
    controller.stop();
  } finally {
    restoreWindowMock();
  }
});

test('multi-segment Tempo Map transitions and pause/resume/seek schedule exact times without duplicate or dropped notes', async () => {
  installWindowMock();
  try {
    const engine = fakeEngine();
    const controller = new PlaybackController(engine);
    // Tick 0..480 at 120 BPM (0.5s), Tick 480..960 at 60 BPM (1.0s), Tick 960..1440 at 240 BPM (0.25s)
    const events = [
      { id: 't0', tick: 0, durationTicks: 240, frequency: 261.63 },
      { id: 't1', tick: 480, durationTicks: 240, frequency: 329.63 },
      { id: 't2', tick: 960, durationTicks: 240, frequency: 392.00 },
    ];
    controller.load(events, 2, {
      bpm: 120,
      resolution: 480,
      tempoMap: [
        { startTick: 0, bpm: 120 },
        { startTick: 480, bpm: 60 },
        { startTick: 960, bpm: 240 },
      ],
    });

    await controller.play();
    assert.equal(engine.scheduled.length, 1); // Only t0 is within the initial 0.18s window

    // Seek directly to tick 480 (start of 60 BPM section) while playing
    await controller.seek({ tick: 480 });
    const anchorAfterSeek = controller.transport.anchorAudioTime;
    assert.equal(engine.scheduled.length, 2); // t1 scheduled at anchorAfterSeek
    assert.ok(Math.abs(engine.scheduled[1][1] - anchorAfterSeek) < 1e-9);
    // At 60 BPM, 240 ticks = 0.5s duration
    assert.ok(Math.abs(engine.scheduled[1][2] - 0.5) < 1e-6);

    // Advance 0.95s into the 60 BPM section so t2 (at +1.0s from tick 480) enters the 0.18s lookahead window
    engine.currentTime = anchorAfterSeek + 0.95;
    const pending = [...timers.values()];
    timers.clear();
    pending.forEach((cb) => cb());

    assert.equal(engine.scheduled.length, 3);
    assert.ok(Math.abs(engine.scheduled[2][1] - (anchorAfterSeek + 1.0)) < 1e-9);
    // At 240 BPM, 240 ticks = 0.125s duration
    assert.ok(Math.abs(engine.scheduled[2][2] - 0.125) < 1e-6);
    controller.stop();
  } finally {
    restoreWindowMock();
  }
});

test('PLAYBACK_SCHEDULER_PROFILES supports A/B switching between target (40ms/0.18s/0.06s) and conservative (25ms/0.12s/0.30s)', async () => {
  const { PLAYBACK_SCHEDULER_PROFILES } = await import('../src/services/playbackController.js');
  assert.deepEqual(PLAYBACK_SCHEDULER_PROFILES.target, {
    lookaheadIntervalMs: 40,
    scheduleAheadSec: 0.18,
    playStartDelaySec: 0.06,
  });
  assert.deepEqual(PLAYBACK_SCHEDULER_PROFILES.conservative, {
    lookaheadIntervalMs: 25,
    scheduleAheadSec: 0.12,
    playStartDelaySec: 0.3,
  });

  installWindowMock();
  try {
    const engine = fakeEngine();
    const controller = new PlaybackController(engine, { profile: 'target' });
    controller.load([{ tick: 0, durationTicks: 120, frequency: 440 }], 1, { bpm: 120, resolution: 480 });

    await controller.play();
    assert.ok(Math.abs(controller.transport.anchorAudioTime - (engine.currentTime + 0.06)) < 1e-9);
    controller.stop();

    controller.setSchedulerProfile('conservative');
    await controller.play();
    assert.ok(Math.abs(controller.transport.anchorAudioTime - (engine.currentTime + 0.3)) < 1e-9);
    controller.stop();
  } finally {
    restoreWindowMock();
  }
});

