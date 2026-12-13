import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEsp32SongFilename,
  exportScoreToEsp32SongTxt,
} from '../src/utils/esp32SongExporter.js';
import {
  BAND_FIXED_SLOT_COUNT,
  BAND_PRESETS,
  applyPlaybackMode,
} from '../src/utils/scoreModeFilter.js';

function extractDataLines(txt) {
  return txt
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
}

test('ESP32 exporter preserves full MIDI 0-127 range and exact semitones by default (snapToLyre21=false)', () => {
  const score = {
    version: '3.2-ultra-slim',
    meta: { title: 'Full Range Test' },
    transport: { bpm: 120, resolution: 480 },
    tracks: [['Piano', 0, 'Piano', 0, 'melody', 0]],
    notes: [
      [0, 240, 33, 0.85, 0],    // A1 (below 48)
      [480, 240, 61, 0.85, 0],  // C#4 (sharp black key)
      [960, 240, 103, 0.85, 0], // G7 (above 83)
    ],
  };

  const txt = exportScoreToEsp32SongTxt(score);
  const lines = extractDataLines(txt);
  assert.equal(lines.length, 3);
  assert.equal(lines[0].split(',')[0], '33');
  assert.equal(lines[1].split(',')[0], '61');
  assert.equal(lines[2].split(',')[0], '103');
});

test('ESP32 exporter outputs polyphonic chords (up to 6 voices by default, configurable cap) and keeps single notes in legacy format', () => {
  const score = {
    version: '3.2-ultra-slim',
    meta: { title: 'Chord Test' },
    transport: { bpm: 120, resolution: 480 },
    tracks: [['Piano', 0, 'Piano', 0, 'melody', 0]],
    notes: [
      // Simultaneous 3-note triad at tick 0 -> 60+64+67
      [0, 480, 60, 0.85, 0],
      [0, 480, 64, 0.85, 0],
      [0, 480, 67, 0.85, 0],
      // Single note at tick 480 -> 73 (C#5)
      [480, 480, 73, 0.85, 0],
      // Simultaneous 7-note dense chord at tick 960 -> capped to 6 voices keeping lowest (36) & highest (96)
      [960, 480, 36, 0.85, 0],
      [960, 480, 48, 0.85, 0],
      [960, 480, 60, 0.85, 0],
      [960, 480, 64, 0.85, 0],
      [960, 480, 67, 0.85, 0],
      [960, 480, 72, 0.85, 0],
      [960, 480, 96, 0.85, 0],
    ],
  };

  const polyTxt = exportScoreToEsp32SongTxt(score, { polyphonic: true });
  const polyLines = extractDataLines(polyTxt);
  assert.equal(polyLines.length, 3);
  assert.equal(polyLines[0].split(',')[0], '60+64+67');
  assert.equal(polyLines[1].split(',')[0], '73');

  const cappedVoices6 = polyLines[2].split(',')[0].split('+').map(Number);
  assert.equal(cappedVoices6.length, 6);
  assert.equal(cappedVoices6[0], 36);
  assert.equal(cappedVoices6[cappedVoices6.length - 1], 96);

  // Explicit 4-voice cap still works for older firmware
  const poly4Txt = exportScoreToEsp32SongTxt(score, { polyphonic: true, maxPolyphony: 4 });
  const poly4Lines = extractDataLines(poly4Txt);
  const cappedVoices4 = poly4Lines[2].split(',')[0].split('+').map(Number);
  assert.equal(cappedVoices4.length, 4);
  assert.equal(cappedVoices4[0], 36);
  assert.equal(cappedVoices4[cappedVoices4.length - 1], 96);

  // Monophonic compatibility mode keeps single highest note per event while still preserving full 0-127 range
  const monoTxt = exportScoreToEsp32SongTxt(score, { polyphonic: false });
  const monoLines = extractDataLines(monoTxt);
  assert.equal(monoLines.length, 3);
  assert.equal(monoLines[0].split(',')[0], '67');
  assert.equal(monoLines[1].split(',')[0], '73');
  assert.equal(monoLines[2].split(',')[0], '96');
});

test('ESP32 exporter carries sustained bass notes across subsequent melody slices and supports optional D: percussion', () => {
  const sustainScore = {
    version: '3.2-ultra-slim',
    meta: { title: 'Sustain Carry Test' },
    transport: { bpm: 120, resolution: 480 },
    tracks: [
      ['Piano', 0, 'Piano', 0, 'melody', 0],
      ['Drums', 9, 'Drums', 0, 'drums', 0],
    ],
    notes: [
      [0, 960, 36, 0.85, 0],    // Held C2 bass for 1000ms
      [0, 480, 60, 0.85, 0],    // C4 for 500ms
      [480, 480, 67, 0.85, 0],  // G4 enters while C2 bass is still held!
      [480, 120, 38, 0.9, 1],   // Snare drum on channel 9 at tick 480
    ],
  };

  // Default excludes percussion, carries bass 36 into the second slice with G4 (67)
  const txt = exportScoreToEsp32SongTxt(sustainScore);
  const lines = extractDataLines(txt);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].split(',')[0], '36+60');
  assert.equal(lines[1].split(',')[0], '36+67');

  // Optional includePercussion emits D:38 alongside sustained 36+67
  const txtWithDrums = exportScoreToEsp32SongTxt(sustainScore, { includePercussion: true });
  const drumLines = extractDataLines(txtWithDrums);
  assert.equal(drumLines[1].split(',')[0], '36+67+D:38');
});

test('buildEsp32SongFilename sanitizes titles into valid .txt names', () => {
  assert.equal(buildEsp32SongFilename('夜に駆ける / YOASOBI'), '夜に駆ける___YOASOBI.txt');
  assert.equal(buildEsp32SongFilename('Canon in D.txt'), 'Canon_in_D.txt');
  assert.equal(buildEsp32SongFilename('   '), 'song.txt');
});

test('Band mode defaults to fixed 5 slots and all Band presets configure 5 slots', () => {
  assert.equal(BAND_FIXED_SLOT_COUNT, 5);
  for (const preset of BAND_PRESETS) {
    assert.equal(preset.bandCount, 5);
    assert.equal(Object.keys(preset.bandSlots).length, 5);
  }

  const baseScore = {
    events: [
      { id: 'm1', tick: 0, durationTicks: 240, midi: 67, trackId: '0', midiInstrument: 'Piano' },
    ],
    maxTime: 1,
    playback: { bpm: 120, resolution: 480 },
  };
  const routed = applyPlaybackMode(baseScore, 'band', 'piano', {
    bandSlots: {
      'slot-1': { active: true, family: 'melody', tone: 'piano', volume: 1 },
      'slot-5': { active: true, family: 'melody', tone: 'violin', volume: 0.7 },
    },
  });
  const trackIds = routed.events.map((event) => event.trackId);
  assert.ok(trackIds.includes('band-slot-1'));
  assert.ok(trackIds.includes('band-slot-5'));
});
