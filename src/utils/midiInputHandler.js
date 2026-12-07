import { ALL_KEYS_FLAT } from '../constants/music.js';

/**
 * Hardware contract 21-key natural MIDI note map (C3–B5, MIDI 48–83).
 * Matches `外接硬體資訊/硬體計畫資訊.md` and `src/constants/music.js`.
 */
export const LYRE_21_MIDI_ENTRIES = Object.freeze(
  ALL_KEYS_FLAT.map((keyInfo) => {
    const midi = Math.round(69 + 12 * Math.log2(keyInfo.f / 440));
    return [midi, keyInfo.k];
  }),
);

export const LYRE_21_MIDI_NOTE_MAP = new Map(LYRE_21_MIDI_ENTRIES);

export const KEY_TO_MIDI_NOTE_MAP = new Map(
  LYRE_21_MIDI_ENTRIES.map(([midi, key]) => [key, midi]),
);

const PITCH_CLASS_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/**
 * Maps each chromatic pitch class (0=C .. 11=B) to its base natural pitch class
 * and whether it is a sharp (black key).
 */
const CHROMATIC_TO_DIATONIC_OFFSET = Object.freeze([
  { naturalSemitone: 0, isSharp: false },  // 0: C
  { naturalSemitone: 0, isSharp: true },   // 1: C#
  { naturalSemitone: 2, isSharp: false },  // 2: D
  { naturalSemitone: 2, isSharp: true },   // 3: D#
  { naturalSemitone: 4, isSharp: false },  // 4: E
  { naturalSemitone: 5, isSharp: false },  // 5: F
  { naturalSemitone: 5, isSharp: true },   // 6: F#
  { naturalSemitone: 7, isSharp: false },  // 7: G
  { naturalSemitone: 7, isSharp: true },   // 8: G#
  { naturalSemitone: 9, isSharp: false },  // 9: A
  { naturalSemitone: 9, isSharp: true },   // 10: A#
  { naturalSemitone: 11, isSharp: false }, // 11: B
]);

export const MIDI_MAPPING_MODES = Object.freeze([
  {
    id: 'chromatic',
    label: '全音域半音階 (88鍵)',
    shortLabel: '全音域 88鍵',
    description: '完整支援外接鍵盤所有八度與黑鍵半音，並同步點亮對應琴鍵。',
  },
  {
    id: 'lyre-snap',
    label: '21鍵音域折返 (含黑鍵)',
    shortLabel: '21鍵折返',
    description: '將超出 C3–B5 的音高自動八度折返至 21 鍵音域，保留升降半音。',
  },
  {
    id: 'lyre-21',
    label: '21鍵自然音 (硬體契約)',
    shortLabel: '21鍵自然音',
    description: '僅接收 C3–B5 的 21 個自然音白鍵（MIDI 48–83），忽略黑鍵與範圍外音符。',
  },
]);

export const MIDI_VELOCITY_CURVES = Object.freeze([
  { id: 'linear', label: '標準線性 (Linear)' },
  { id: 'soft', label: '輕觸增幅 (Soft)' },
  { id: 'hard', label: '重觸壓縮 (Hard)' },
  { id: 'fixed', label: '固定力度 (Fixed 88%)' },
]);

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function midiNoteToName(midiNote) {
  const safeMidi = clamp(Math.round(Number(midiNote) || 0), 0, 127);
  const pitchClass = ((safeMidi % 12) + 12) % 12;
  const octave = Math.floor(safeMidi / 12) - 1;
  return `${PITCH_CLASS_NAMES[pitchClass]}${octave}`;
}

export function midiNoteToFrequency(midiNote, semitoneOffset = 0) {
  const numericNote = Number(midiNote);
  if (!Number.isFinite(numericNote)) {
    return null;
  }
  const effectiveMidi = numericNote + (Number(semitoneOffset) || 0);
  return Number((440 * 2 ** ((effectiveMidi - 69) / 12)).toFixed(4));
}

export function applyVelocityCurve(rawVelocity, curve = 'linear', fixedVelocity = 0.88) {
  const clampedRaw = clamp(Number(rawVelocity) || 0, 0, 127);
  if (clampedRaw <= 0) {
    return 0;
  }
  if (curve === 'fixed') {
    return clamp(Number(fixedVelocity) || 0.88, 0.05, 1);
  }

  const normalized = clampedRaw / 127;
  if (curve === 'soft') {
    return Number(clamp(normalized ** 0.62, 0.08, 1).toFixed(4));
  }
  if (curve === 'hard') {
    return Number(clamp(normalized ** 1.45, 0.05, 1).toFixed(4));
  }

  return Number(clamp(normalized, 0.05, 1).toFixed(4));
}

export function foldMidiNoteToLyreRange(midiNote) {
  let folded = Math.round(Number(midiNote) || 60);
  while (folded < 48) {
    folded += 12;
  }
  while (folded > 83) {
    folded -= 12;
  }
  return folded;
}

/**
 * Resolves a raw MIDI note number into the application's key and sound parameters.
 */
export function resolveMidiNoteMapping(
  rawMidiNote,
  {
    mappingMode = 'chromatic',
    octaveShift = 0,
    transposeSemitones = 0,
  } = {},
) {
  const numericNote = Math.round(Number(rawMidiNote));
  if (!Number.isFinite(numericNote) || numericNote < 0 || numericNote > 127) {
    return null;
  }

  const shiftSemitones = (Math.round(Number(octaveShift) || 0) * 12) + Math.round(Number(transposeSemitones) || 0);
  const shiftedNote = clamp(numericNote + shiftSemitones, 0, 127);

  if (mappingMode === 'lyre-21') {
    const key = LYRE_21_MIDI_NOTE_MAP.get(shiftedNote);
    if (!key) {
      return null;
    }
    return {
      key,
      rawNote: numericNote,
      midiNote: shiftedNote,
      noteName: midiNoteToName(shiftedNote),
      frequency: midiNoteToFrequency(shiftedNote),
      isSharp: false,
      semitoneOffset: 0,
    };
  }

  const foldedMidi = foldMidiNoteToLyreRange(shiftedNote);
  const pitchClass = ((foldedMidi % 12) + 12) % 12;
  const octaveBaseMidi = foldedMidi - pitchClass;
  const diatonicInfo = CHROMATIC_TO_DIATONIC_OFFSET[pitchClass] ?? { naturalSemitone: 0, isSharp: false };
  const naturalMidi = clamp(octaveBaseMidi + diatonicInfo.naturalSemitone, 48, 83);
  const visualKey = LYRE_21_MIDI_NOTE_MAP.get(naturalMidi) ?? 'a';
  const playbackMidi = mappingMode === 'lyre-snap' ? foldedMidi : shiftedNote;

  return {
    key: visualKey,
    rawNote: numericNote,
    midiNote: playbackMidi,
    noteName: midiNoteToName(playbackMidi),
    frequency: midiNoteToFrequency(playbackMidi),
    isSharp: diatonicInfo.isSharp,
    semitoneOffset: diatonicInfo.isSharp ? 1 : 0,
  };
}

/**
 * Parses a raw MIDI message byte array into a structured event.
 */
export function parseMidiMessage(data) {
  if (!data || typeof data.length !== 'number' || data.length < 1) {
    return null;
  }

  const statusByte = Number(data[0]);
  if (!Number.isFinite(statusByte)) {
    return null;
  }

  // System Real-Time / System Common messages
  if (statusByte >= 0xf0) {
    if (statusByte === 0xfa) return { type: 'transport-start', statusByte };
    if (statusByte === 0xfb) return { type: 'transport-continue', statusByte };
    if (statusByte === 0xfc) return { type: 'transport-stop', statusByte };
    if (statusByte === 0xff) return { type: 'system-reset', statusByte };
    return { type: 'system', statusByte };
  }

  const command = statusByte & 0xf0;
  const channel = (statusByte & 0x0f) + 1;
  const data1 = data.length > 1 ? Number(data[1]) || 0 : 0;
  const data2 = data.length > 2 ? Number(data[2]) || 0 : 0;

  if (command === 0x90) {
    if (data2 > 0) {
      return {
        type: 'noteon',
        channel,
        note: data1,
        rawVelocity: data2,
      };
    }
    return {
      type: 'noteoff',
      channel,
      note: data1,
      rawVelocity: 0,
    };
  }

  if (command === 0x80) {
    return {
      type: 'noteoff',
      channel,
      note: data1,
      rawVelocity: data2,
    };
  }

  if (command === 0xb0) {
    if (data1 === 64) {
      return {
        type: 'sustain',
        channel,
        controller: 64,
        value: data2,
        sustained: data2 >= 64,
      };
    }

    if (data1 === 120 || data1 === 123) {
      return {
        type: 'allnotesoff',
        channel,
        controller: data1,
        value: data2,
      };
    }

    if (data1 === 7) {
      return {
        type: 'volume',
        channel,
        controller: 7,
        value: data2,
        normalizedValue: Number((clamp(data2, 0, 127) / 127).toFixed(4)),
      };
    }

    return {
      type: 'cc',
      channel,
      controller: data1,
      value: data2,
    };
  }

  if (command === 0xe0) {
    const bendValue = ((data2 << 7) | data1) - 8192;
    return {
      type: 'pitchbend',
      channel,
      value: bendValue,
      normalizedValue: Number(clamp(bendValue / 8192, -1, 1).toFixed(4)),
    };
  }

  return {
    type: 'other',
    command,
    channel,
    data1,
    data2,
  };
}

/**
 * Stateful MIDI input router that handles polyphony, sustain pedal (CC 64),
 * device filtering, channel filtering, and safe disconnect / panic release.
 */
export function createMidiInputController({
  onKeyActivate,
  onKeyDeactivate,
  onTransportToggle,
  onVolumeChange,
  onMidiActivity,
  initialSettings = {},
} = {}) {
  let callbacks = {
    onKeyActivate,
    onKeyDeactivate,
    onTransportToggle,
    onVolumeChange,
    onMidiActivity,
  };

  let settings = {
    enabled: true,
    deviceId: 'all',
    channel: 'all', // 'all' or 1..16
    mappingMode: 'chromatic', // 'chromatic' | 'lyre-snap' | 'lyre-21'
    octaveShift: 0,
    transposeSemitones: 0,
    velocityCurve: 'linear',
    sustainEnabled: true,
    transportCc: 115,
    ...initialSettings,
  };

  // Keyed by `${deviceId}:${rawNote}`
  const activeNotes = new Map();
  // Sustain pedal state per deviceId
  const sustainByDevice = new Map();

  function setCallbacks(nextCallbacks = {}) {
    callbacks = {
      ...callbacks,
      ...nextCallbacks,
    };
  }

  function updateSettings(patch = {}) {
    const prevMappingMode = settings.mappingMode;
    const prevOctaveShift = settings.octaveShift;
    const prevDeviceId = settings.deviceId;
    const prevChannel = settings.channel;
    const prevEnabled = settings.enabled;

    settings = {
      ...settings,
      ...patch,
    };

    if (
      (prevEnabled && !settings.enabled)
      || prevMappingMode !== settings.mappingMode
      || prevOctaveShift !== settings.octaveShift
      || prevDeviceId !== settings.deviceId
      || prevChannel !== settings.channel
    ) {
      releaseAllNotes();
    }

    return { ...settings };
  }

  function getSettings() {
    return { ...settings };
  }

  function isDeviceAllowed(deviceId) {
    if (!settings.deviceId || settings.deviceId === 'all') {
      return true;
    }
    return String(deviceId) === String(settings.deviceId);
  }

  function isChannelAllowed(channel) {
    if (!settings.channel || settings.channel === 'all') {
      return true;
    }
    return Number(channel) === Number(settings.channel);
  }

  function emitDeactivate(entry) {
    callbacks.onKeyDeactivate?.(entry.key, {
      source: 'midi',
      voiceId: entry.voiceId,
      key: entry.key,
      note: entry.midiNote,
      rawNote: entry.rawNote,
      noteName: entry.noteName,
      frequency: entry.frequency,
      velocity: 0,
      channel: entry.channel,
      deviceId: entry.deviceId,
      deviceName: entry.deviceName,
    });
  }

  function releaseNoteEntry(entryKey) {
    const entry = activeNotes.get(entryKey);
    if (!entry) {
      return false;
    }
    activeNotes.delete(entryKey);
    emitDeactivate(entry);
    return true;
  }

  function releaseDeviceNotes(deviceId = 'default') {
    const prefix = `${deviceId}:`;
    sustainByDevice.delete(deviceId);
    const released = [];
    Array.from(activeNotes.keys()).forEach((entryKey) => {
      if (entryKey.startsWith(prefix)) {
        const entry = activeNotes.get(entryKey);
        if (entry) {
          released.push(entry);
        }
        activeNotes.delete(entryKey);
      }
    });
    released.forEach((entry) => emitDeactivate(entry));
    return released.length;
  }

  function releaseAllNotes() {
    sustainByDevice.clear();
    const entries = Array.from(activeNotes.values());
    activeNotes.clear();
    entries.forEach((entry) => emitDeactivate(entry));
    return entries.length;
  }

  function handleSustainChange(deviceId, sustained, channel, deviceName) {
    if (!settings.sustainEnabled) {
      return;
    }
    sustainByDevice.set(deviceId, Boolean(sustained));
    callbacks.onMidiActivity?.({
      type: 'sustain',
      sustained: Boolean(sustained),
      channel,
      deviceId,
      deviceName,
      timestamp: Date.now(),
    });

    if (!sustained) {
      const prefix = `${deviceId}:`;
      Array.from(activeNotes.entries()).forEach(([entryKey, entry]) => {
        if (entryKey.startsWith(prefix) && entry.sustained && !entry.held) {
          releaseNoteEntry(entryKey);
        }
      });
    }
  }

  function handleMidiMessage(rawEventOrData, deviceMeta = {}) {
    if (!settings.enabled) {
      return null;
    }

    const data = Array.isArray(rawEventOrData) || ArrayBuffer.isView(rawEventOrData)
      ? rawEventOrData
      : rawEventOrData?.data;
    const deviceId = String(deviceMeta.id ?? rawEventOrData?.target?.id ?? 'default');
    const deviceName = String(deviceMeta.name ?? rawEventOrData?.target?.name ?? deviceId);

    if (!isDeviceAllowed(deviceId)) {
      return null;
    }

    const parsed = parseMidiMessage(data);
    if (!parsed) {
      return null;
    }

    if (parsed.type === 'transport-stop' || parsed.type === 'system-reset') {
      releaseDeviceNotes(deviceId);
      return parsed;
    }

    if (parsed.type === 'transport-start' || parsed.type === 'transport-continue') {
      callbacks.onTransportToggle?.({ source: 'midi', type: parsed.type, deviceId, deviceName });
      return parsed;
    }

    if (parsed.channel && !isChannelAllowed(parsed.channel)) {
      return null;
    }

    if (parsed.type === 'allnotesoff') {
      releaseDeviceNotes(deviceId);
      callbacks.onMidiActivity?.({
        type: 'allnotesoff',
        channel: parsed.channel,
        deviceId,
        deviceName,
        timestamp: Date.now(),
      });
      return parsed;
    }

    if (parsed.type === 'sustain') {
      handleSustainChange(deviceId, parsed.sustained, parsed.channel, deviceName);
      return parsed;
    }

    if (parsed.type === 'volume') {
      callbacks.onVolumeChange?.(parsed.normalizedValue, {
        source: 'midi',
        channel: parsed.channel,
        deviceId,
        deviceName,
      });
      callbacks.onMidiActivity?.({
        type: 'volume',
        value: parsed.value,
        normalizedValue: parsed.normalizedValue,
        channel: parsed.channel,
        deviceId,
        deviceName,
        timestamp: Date.now(),
      });
      return parsed;
    }

    if (parsed.type === 'cc') {
      if (Number(settings.transportCc) > 0 && parsed.controller === Number(settings.transportCc) && parsed.value >= 64) {
        callbacks.onTransportToggle?.({
          source: 'midi-cc',
          controller: parsed.controller,
          channel: parsed.channel,
          deviceId,
          deviceName,
        });
      }
      return parsed;
    }

    if (parsed.type === 'noteon') {
      const mapped = resolveMidiNoteMapping(parsed.note, {
        mappingMode: settings.mappingMode,
        octaveShift: settings.octaveShift,
        transposeSemitones: settings.transposeSemitones,
      });
      if (!mapped) {
        return null;
      }

      const entryKey = `${deviceId}:${parsed.note}`;
      const existing = activeNotes.get(entryKey);

      // Hardware debounce guard: if the note is already physically held down, ignore duplicate Note On.
      if (existing && existing.held) {
        return null;
      }

      // If it was only held by sustain pedal, release the previous sustained voice before retriggering.
      if (existing && existing.sustained) {
        releaseNoteEntry(entryKey);
      }

      const velocity = applyVelocityCurve(parsed.rawVelocity, settings.velocityCurve);
      const voiceId = `midi:${deviceId}:${parsed.note}`;
      const entry = {
        voiceId,
        deviceId,
        deviceName,
        channel: parsed.channel,
        rawNote: parsed.note,
        midiNote: mapped.midiNote,
        noteName: mapped.noteName,
        frequency: mapped.frequency,
        key: mapped.key,
        isSharp: mapped.isSharp,
        velocity,
        rawVelocity: parsed.rawVelocity,
        held: true,
        sustained: false,
      };

      activeNotes.set(entryKey, entry);

      const activationMeta = {
        source: 'midi',
        voiceId,
        key: mapped.key,
        note: mapped.midiNote,
        rawNote: parsed.note,
        noteName: mapped.noteName,
        frequency: mapped.frequency,
        isSharp: mapped.isSharp,
        velocity,
        rawVelocity: parsed.rawVelocity,
        channel: parsed.channel,
        deviceId,
        deviceName,
      };

      callbacks.onKeyActivate?.(mapped.key, activationMeta);
      callbacks.onMidiActivity?.({
        type: 'noteon',
        ...activationMeta,
        timestamp: Date.now(),
      });
      return activationMeta;
    }

    if (parsed.type === 'noteoff') {
      const entryKey = `${deviceId}:${parsed.note}`;
      const existing = activeNotes.get(entryKey);
      if (!existing) {
        return null;
      }

      existing.held = false;
      const isSustained = settings.sustainEnabled && Boolean(sustainByDevice.get(deviceId));
      if (isSustained) {
        existing.sustained = true;
        return {
          type: 'noteoff-sustained',
          key: existing.key,
          note: existing.midiNote,
          rawNote: existing.rawNote,
          deviceId,
        };
      }

      releaseNoteEntry(entryKey);
      callbacks.onMidiActivity?.({
        type: 'noteoff',
        key: existing.key,
        note: existing.midiNote,
        rawNote: existing.rawNote,
        noteName: existing.noteName,
        velocity: existing.velocity,
        rawVelocity: existing.rawVelocity,
        channel: parsed.channel,
        deviceId,
        deviceName,
        timestamp: Date.now(),
      });
      return {
        type: 'noteoff',
        key: existing.key,
        note: existing.midiNote,
        rawNote: existing.rawNote,
        deviceId,
      };
    }

    return parsed;
  }

  function getActiveNotes() {
    return Array.from(activeNotes.values());
  }

  function isSustainActive(deviceId) {
    if (deviceId) {
      return Boolean(sustainByDevice.get(deviceId));
    }
    return Array.from(sustainByDevice.values()).some(Boolean);
  }

  return {
    handleMidiMessage,
    releaseDeviceNotes,
    releaseAllNotes,
    updateSettings,
    getSettings,
    setCallbacks,
    getActiveNotes,
    isSustainActive,
  };
}
