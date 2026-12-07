import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyVelocityCurve,
  createMidiInputController,
  LYRE_21_MIDI_NOTE_MAP,
  midiNoteToFrequency,
  midiNoteToName,
  parseMidiMessage,
  resolveMidiNoteMapping,
} from '../src/utils/midiInputHandler.js';

test('LYRE_21_MIDI_NOTE_MAP maps the 21 natural notes (C3=48 to B5=83) to website keys', () => {
  assert.equal(LYRE_21_MIDI_NOTE_MAP.size, 21);
  assert.equal(LYRE_21_MIDI_NOTE_MAP.get(48), 'z'); // C3
  assert.equal(LYRE_21_MIDI_NOTE_MAP.get(59), 'm'); // B3
  assert.equal(LYRE_21_MIDI_NOTE_MAP.get(60), 'a'); // C4
  assert.equal(LYRE_21_MIDI_NOTE_MAP.get(69), 'h'); // A4 (440Hz)
  assert.equal(LYRE_21_MIDI_NOTE_MAP.get(72), 'q'); // C5
  assert.equal(LYRE_21_MIDI_NOTE_MAP.get(83), 'u'); // B5
  assert.equal(LYRE_21_MIDI_NOTE_MAP.has(61), false); // C#4 is not in natural 21
});

test('resolveMidiNoteMapping supports chromatic, lyre-snap, and strict lyre-21 modes', () => {
  // Strict lyre-21 mode ignores black keys and out-of-range notes
  assert.equal(resolveMidiNoteMapping(61, { mappingMode: 'lyre-21' }), null);
  assert.equal(resolveMidiNoteMapping(36, { mappingMode: 'lyre-21' }), null);
  const strictC4 = resolveMidiNoteMapping(60, { mappingMode: 'lyre-21' });
  assert.equal(strictC4.key, 'a');
  assert.equal(strictC4.midiNote, 60);
  assert.equal(strictC4.noteName, 'C4');

  // Chromatic mode keeps true pitch for black keys and extended octaves while mapping visual key
  const chromaticCs4 = resolveMidiNoteMapping(61, { mappingMode: 'chromatic' });
  assert.equal(chromaticCs4.key, 'a');
  assert.equal(chromaticCs4.isSharp, true);
  assert.equal(chromaticCs4.midiNote, 61);
  assert.equal(chromaticCs4.noteName, 'C#4');
  assert.equal(chromaticCs4.frequency, midiNoteToFrequency(61));

  const chromaticC2 = resolveMidiNoteMapping(36, { mappingMode: 'chromatic' });
  assert.equal(chromaticC2.key, 'z');
  assert.equal(chromaticC2.midiNote, 36);
  assert.equal(chromaticC2.frequency, midiNoteToFrequency(36));

  // lyre-snap mode folds C2 (36) into C3 (48)
  const snappedC2 = resolveMidiNoteMapping(36, { mappingMode: 'lyre-snap' });
  assert.equal(snappedC2.key, 'z');
  assert.equal(snappedC2.midiNote, 48);
  assert.equal(snappedC2.frequency, midiNoteToFrequency(48));

  // Octave shift (+1 octave turns C3=48 into C4=60 -> key 'a')
  const shifted = resolveMidiNoteMapping(48, { mappingMode: 'lyre-21', octaveShift: 1 });
  assert.equal(shifted.key, 'a');
  assert.equal(shifted.midiNote, 60);
});

test('parseMidiMessage decodes Note On, Note Off, velocity 0, Sustain CC 64, and All Notes Off CC 123', () => {
  const noteOn = parseMidiMessage([0x90, 60, 100]);
  assert.deepEqual(noteOn, { type: 'noteon', channel: 1, note: 60, rawVelocity: 100 });

  const noteOffZeroVel = parseMidiMessage([0x92, 64, 0]);
  assert.deepEqual(noteOffZeroVel, { type: 'noteoff', channel: 3, note: 64, rawVelocity: 0 });

  const explicitNoteOff = parseMidiMessage([0x80, 60, 64]);
  assert.deepEqual(explicitNoteOff, { type: 'noteoff', channel: 1, note: 60, rawVelocity: 64 });

  const sustainDown = parseMidiMessage([0xb0, 64, 127]);
  assert.equal(sustainDown.type, 'sustain');
  assert.equal(sustainDown.sustained, true);

  const allNotesOff = parseMidiMessage([0xb0, 123, 0]);
  assert.equal(allNotesOff.type, 'allnotesoff');
});

test('createMidiInputController handles polyphony, velocity curves, sustain pedal, and device disconnect', () => {
  const activated = [];
  const deactivated = [];

  const controller = createMidiInputController({
    onKeyActivate: (key, meta) => activated.push({ key, ...meta }),
    onKeyDeactivate: (key, meta) => deactivated.push({ key, ...meta }),
  });

  // 1. Trigger 5 simultaneous notes (polyphony >= 5 keys requirement)
  const chordNotes = [48, 52, 55, 60, 64]; // C3, E3, G3, C4, E4
  chordNotes.forEach((midi, idx) => {
    controller.handleMidiMessage([0x90, midi, 80 + idx * 10], { id: 'kb-1', name: 'Hina Lyre Controller' });
  });

  assert.equal(activated.length, 5);
  assert.equal(controller.getActiveNotes().length, 5);
  assert.deepEqual(
    activated.map((entry) => entry.key),
    ['z', 'c', 'b', 'a', 'd'],
  );

  // 2. Duplicate Note On while held is ignored (debounce guard)
  controller.handleMidiMessage([0x90, 60, 110], { id: 'kb-1', name: 'Hina Lyre Controller' });
  assert.equal(activated.length, 5);

  // 3. Release one note via Note On with velocity 0
  controller.handleMidiMessage([0x90, 48, 0], { id: 'kb-1', name: 'Hina Lyre Controller' });
  assert.equal(deactivated.length, 1);
  assert.equal(deactivated[0].key, 'z');
  assert.equal(controller.getActiveNotes().length, 4);

  // 4. Engage sustain pedal (CC 64 = 127) and release two keys physically
  controller.handleMidiMessage([0xb0, 64, 127], { id: 'kb-1', name: 'Hina Lyre Controller' });
  assert.equal(controller.isSustainActive('kb-1'), true);

  controller.handleMidiMessage([0x80, 52, 0], { id: 'kb-1', name: 'Hina Lyre Controller' });
  controller.handleMidiMessage([0x80, 55, 0], { id: 'kb-1', name: 'Hina Lyre Controller' });
  // Still sustained, so not deactivated yet
  assert.equal(deactivated.length, 1);
  assert.equal(controller.getActiveNotes().length, 4);

  // Lift sustain pedal (CC 64 = 0) -> releases the two sustained notes while keeping held notes (60, 64)
  controller.handleMidiMessage([0xb0, 64, 0], { id: 'kb-1', name: 'Hina Lyre Controller' });
  assert.equal(deactivated.length, 3);
  assert.equal(controller.getActiveNotes().length, 2);

  // 5. Connect second device ('kb-2') and play a note, then disconnect 'kb-1'
  controller.handleMidiMessage([0x90, 72, 100], { id: 'kb-2', name: 'Second MIDI Keyboard' });
  assert.equal(controller.getActiveNotes().length, 3);

  const releasedFromKb1 = controller.releaseDeviceNotes('kb-1');
  assert.equal(releasedFromKb1, 2);
  assert.equal(controller.getActiveNotes().length, 1);
  assert.equal(controller.getActiveNotes()[0].deviceId, 'kb-2');

  // 6. Panic / All Notes Off
  controller.releaseAllNotes();
  assert.equal(controller.getActiveNotes().length, 0);
});

test('applyVelocityCurve scales velocities accurately', () => {
  assert.equal(applyVelocityCurve(0, 'linear'), 0);
  assert.equal(applyVelocityCurve(127, 'linear'), 1);
  const midLinear = applyVelocityCurve(64, 'linear');
  const midSoft = applyVelocityCurve(64, 'soft');
  const midHard = applyVelocityCurve(64, 'hard');
  assert.ok(midSoft > midLinear);
  assert.ok(midHard < midLinear);
  assert.equal(applyVelocityCurve(40, 'fixed'), 0.88);
  assert.equal(midiNoteToName(60), 'C4');
  assert.equal(midiNoteToName(61), 'C#4');
});
