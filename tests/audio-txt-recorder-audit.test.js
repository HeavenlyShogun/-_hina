import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUDIO_SOURCE_CATEGORIES,
  listAvailableInstruments,
  getInstrumentDefinition,
  AVAILABLE_INSTRUMENTS,
} from '../src/constants/instruments.js';
import { TONE_PRESETS } from '../src/constants/tonePresets.js';
import { applyPlaybackMode } from '../src/utils/scoreModeFilter.js';
import { convertTxtScoreToSlim, normalizeScoreSource } from '../src/utils/score.js';
import { isEsp32SongTxt, parseEsp32SongTxtToSlim } from '../src/utils/txtScoreParser.js';
import { validateScoreInput } from '../src/utils/scoreValidator.js';
import { exportScoreToEsp32SongTxt } from '../src/utils/esp32SongExporter.js';
import { buildRecordedSlimScore, formatRecordingDuration, resolveRecordedMidi } from '../src/utils/performanceRecorder.js';
import { scoreJsonToMidiBytes } from '../src/utils/scoreToMidi.js';
import {
  findBestStaffEntryT,
  getVinylCenterViewport,
  sampleStaffSpline,
} from '../src/utils/cosmicGeometry.js';

test('Curated instrument catalog has exact 12 selectable instruments with Piano pinned and legacy aliases preserved', () => {
  const selectable = listAvailableInstruments('all');
  const selectableIds = selectable.map((item) => item.id);

  assert.equal(selectable.length, 12);
  assert.deepEqual(selectableIds, [
    'piano',
    'acoustic-guitar',
    'electric-guitar',
    'bass',
    'drums',
    'violin',
    'cello',
    'orchestral-harp',
    'concert-flute',
    'glockenspiel',
    'tongue-drum',
    'retro-saw-synth',
  ]);

  const pianoDef = getInstrumentDefinition('piano');
  assert.equal(pianoDef.pinned, true);

  // Every selectable instrument has a valid tone preset and drums is marked as a drum kit
  for (const id of selectableIds) {
    assert.ok(TONE_PRESETS[id], `Missing tone preset for "${id}"`);
  }
  assert.equal(TONE_PRESETS.drums.isDrumKit, true);

  // Musical family categories replace legacy format-based tabs cleanly
  assert.deepEqual(
    AUDIO_SOURCE_CATEGORIES.map((c) => c.id),
    ['all', 'core-band', 'orchestral', 'ethereal-synth'],
  );
  assert.equal(listAvailableInstruments('core-band').length, 5);
  assert.equal(listAvailableInstruments('orchestral').length, 4);
  assert.equal(listAvailableInstruments('ethereal-synth').length, 3);

  // Legacy aliases remain resolvable for backward compatibility with cloud scores
  assert.ok(AVAILABLE_INSTRUMENTS['electric-guitar-clean']);
  assert.ok(AVAILABLE_INSTRUMENTS['acoustic-drums']);
  assert.ok(AVAILABLE_INSTRUMENTS['midi-original']);
});

test('Cosmic staff-to-vinyl spline produces finite coordinates, unit tangents, and forward entry t converging at vinyl center', () => {
  const vw = 1440;
  const vh = 900;
  const vinyl = getVinylCenterViewport(vw, vh);

  assert.ok(Number.isFinite(vinyl.x) && Number.isFinite(vinyl.y));

  for (const t of [0, 0.25, 0.5, 0.75, 1]) {
    const pt = sampleStaffSpline(t, vw, vh, 0.6);
    assert.ok(Number.isFinite(pt.x) && Number.isFinite(pt.y));
    assert.ok(Math.abs(Math.hypot(pt.tx, pt.ty) - 1) < 1e-4);
  }

  const entryT = findBestStaffEntryT(vw * 0.35, vh * 0.52, vw, vh);
  assert.ok(entryT >= 0.16 && entryT <= 0.64);

  const endPt = sampleStaffSpline(1, vw, vh, 0.8);
  assert.ok(Math.abs(endPt.x - vinyl.x) < 1e-3);
  assert.ok(Math.abs(endPt.y - vinyl.y) < 1e-3);
});

test('Solo playback mode defaults to chromatic full-range pitch without 21-key folding while preserving visual key mapping', () => {
  const fullRangeScore = {
    version: '3.2-ultra-slim',
    meta: { title: 'Full Range Solo Audit', originalFormat: 'midi' },
    transport: { bpm: 120, resolution: 480 },
    tracks: [['Piano', 0, 'Piano', 0, 'melody', 0]],
    notes: [
      [0, 480, 28, 0.85, 0],   // E1 (below C3=48)
      [0, 480, 61, 0.85, 0],   // C#4 (sharp black key)
      [480, 480, 102, 0.85, 0], // F#7 (above B5=83)
    ],
  };

  const normalized = normalizeScoreSource(fullRangeScore);
  const soloDefault = applyPlaybackMode(normalized, 'solo', 'piano', {});

  assert.equal(soloDefault.events.length, 3);
  assert.deepEqual([...soloDefault.events.map((e) => e.midi)].sort((a, b) => a - b), [28, 61, 102]);
  // Simultaneous chord notes at tick 0 report accurate polyphony count (2)
  assert.equal(soloDefault.events[0].simultaneousNotes, 2);
  assert.equal(soloDefault.events[1].simultaneousNotes, 2);
  // Visual 21-key mapping is still present for on-screen lighting
  assert.ok(soloDefault.events.every((e) => typeof e.k === 'string' && e.k.length === 1));

  // Optional 21-key natural folded mode still filters black keys and folds octaves
  const soloFolded = applyPlaybackMode(normalized, 'solo', 'piano', { soloPitchMode: 'natural' });
  assert.equal(soloFolded.events.length, 1);
  assert.equal(soloFolded.events[0].midi, 52); // E1 folded up into E3 (52)
});

test('TXT parser and scoreValidator handle ESP32 chords, mixed D: drums, plain text scores, and invalid files', () => {
  const esp32Txt = [
    '# Hina Lyre ESP32 SD Card Song (v4.3 Polyphonic)',
    '# Title: Starlight Roundtrip',
    '# BPM: 128',
    '36+60+64,400,20',
    '0,200,0',
    '36+67+D:38,400,20',
    '99,300,100',
  ].join('\n');

  assert.equal(isEsp32SongTxt(esp32Txt), true);
  const slim = parseEsp32SongTxtToSlim(esp32Txt, { fileName: 'starlight.txt' });
  assert.equal(slim.meta.title, 'Starlight Roundtrip');
  assert.equal(slim.transport.bpm, 128);
  assert.equal(slim.tracks.length, 2); // Melody + Drums

  const midiPitches = slim.notes.filter((n) => n[4] === 0).map((n) => n[2]);
  assert.ok(midiPitches.includes(36));
  assert.ok(midiPitches.includes(64));
  assert.ok(midiPitches.includes(99));

  const drumPitches = slim.notes.filter((n) => n[4] === 1).map((n) => n[2]);
  assert.deepEqual(drumPitches, [38]);

  const validCheck = validateScoreInput(esp32Txt, { sourceName: 'starlight.txt' });
  assert.equal(validCheck.valid, true);
  assert.equal(validCheck.format, 'esp32-txt');

  // Plain text jianpu/letter score support
  const plainTxt = '1 2 3 5 | +1 -5 (135)';
  assert.equal(isEsp32SongTxt(plainTxt), false);
  const plainSlim = convertTxtScoreToSlim(plainTxt, { title: 'Plain Melody', bpm: 100 });
  assert.equal(plainSlim.version, '3.2-ultra-slim');
  assert.ok(plainSlim.notes.length >= 6);
  assert.equal(validateScoreInput(plainSlim, { sourceName: 'plain.json' }).valid, true);

  // Invalid score fails validation with clear errors
  const invalidCheck = validateScoreInput({ version: '3.2-ultra-slim', notes: [] }, { sourceName: 'broken.json' });
  assert.equal(invalidCheck.valid, false);
  assert.ok(invalidCheck.errors.length > 0);
});

test('Live performance recorder converts captured notes into valid Slim 3.2, MIDI bytes, and ESP32 TXT round-trip', () => {
  assert.equal(resolveRecordedMidi({ key: 'a', globalKeyOffset: 0 }), 60); // C4
  assert.equal(resolveRecordedMidi({ key: 'a', globalKeyOffset: 2 }), 62); // D4
  assert.equal(resolveRecordedMidi({ midi: 88 }), 88);
  assert.equal(formatRecordingDuration(65430), '01:05.4');

  const recorded = buildRecordedSlimScore(
    [
      { midi: 36, startMs: 500, endMs: 1500, velocity: 0.8 },
      { midi: 60, startMs: 500, endMs: 1000, velocity: 0.9 },
      { midi: 64, startMs: 1000, endMs: 1500, velocity: 0.85 },
      { midi: 79, startMs: 1500, endMs: 2000, velocity: 0.95 },
    ],
    {
      title: 'Night Improv',
      bpm: 120,
      tone: 'orchestral-harp',
    },
  );

  // Leading silence (500ms) trimmed so first note begins at tick 0
  assert.equal(recorded.notes[0][0], 0);
  assert.equal(recorded.notes.length, 4);
  assert.equal(recorded.tracks[0][3], 46); // GM Orchestral Harp program

  // Passes scoreValidator cleanly
  const report = validateScoreInput(recorded, { sourceName: 'recording.json' });
  assert.equal(report.valid, true);

  // Exports to valid MIDI binary header ("MThd")
  const midiBytes = scoreJsonToMidiBytes(recorded, { title: 'Night Improv', bpm: 120 });
  assert.ok(midiBytes.length > 32);
  assert.equal(String.fromCharCode(midiBytes[0], midiBytes[1], midiBytes[2], midiBytes[3]), 'MThd');

  // Exports to ESP32 .txt preserving sustained bass 36 alongside E4 (64)
  const esp32Txt = exportScoreToEsp32SongTxt(recorded, { polyphonic: true });
  const dataLines = esp32Txt.split('\n').filter((line) => line.trim() && !line.trim().startsWith('#'));
  assert.equal(dataLines.length, 3);
  assert.equal(dataLines[0].split(',')[0], '36+60');
  assert.equal(dataLines[1].split(',')[0], '36+64');
  assert.equal(dataLines[2].split(',')[0], '79');
});
