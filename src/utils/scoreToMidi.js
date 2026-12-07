import * as toneMidiModule from '@tonejs/midi';
import * as midiFileModule from 'midi-file';
import { ALL_KEYS_FLAT, DEFAULT_SCORE_PARAMS, mapKey } from '../constants/music.js';
import { PPQ } from './score.js';

const DEFAULT_EXPORT_PPQ = 480;
const Midi = toneMidiModule.Midi ?? toneMidiModule.default?.Midi;
const midiFile = {
  parseMidi: midiFileModule.parseMidi ?? midiFileModule.default?.parseMidi,
  writeMidi: midiFileModule.writeMidi ?? midiFileModule.default?.writeMidi,
};
const DEFAULT_CHANNELS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15];
const KEY_TO_MIDI = Object.fromEntries(
  ALL_KEYS_FLAT.map((entry) => {
    const match = /^([A-G])([#b]?)(-?\d+)$/u.exec(entry.n);
    if (!match) return [entry.k, null];

    const pitchClass = {
      C: 0,
      'C#': 1,
      Db: 1,
      D: 2,
      'D#': 3,
      Eb: 3,
      E: 4,
      F: 5,
      'F#': 6,
      Gb: 6,
      G: 7,
      'G#': 8,
      Ab: 8,
      A: 9,
      'A#': 10,
      Bb: 10,
      B: 11,
    }[`${match[1]}${match[2]}`];

    return [entry.k, ((Number(match[3]) + 1) * 12) + pitchClass];
  }).filter(([, midi]) => Number.isFinite(midi)),
);

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function normalizePpq(value, fallback = PPQ) {
  const numeric = Math.round(Number(value) || fallback);
  return Math.max(1, numeric);
}

function scaleTick(value, sourcePpq, targetPpq) {
  return Math.max(0, Math.round((Number(value) || 0) * (targetPpq / sourcePpq)));
}

function resolveMidiNote(event) {
  const directMidi = Number(event?.midi);
  if (Number.isFinite(directMidi)) {
    return clamp(Math.round(directMidi), 0, 127);
  }

  const mappedKey = mapKey(event?.key ?? event?.k);
  if (mappedKey && Number.isFinite(KEY_TO_MIDI[mappedKey])) {
    return KEY_TO_MIDI[mappedKey];
  }

  return null;
}

function resolveVelocity(event) {
  const rawVelocity = Number(event?.velocity ?? event?.v ?? 0.85);
  if (!Number.isFinite(rawVelocity)) {
    return 0.85;
  }

  const normalized = clamp(rawVelocity > 1 ? rawVelocity / 127 : rawVelocity, 0, 1);
  return clamp((Math.round(normalized * 127) + 1e-6) / 127, 0, 1);
}

function normalizeTrackEvents(track, sourcePpq, targetPpq) {
  const rawEvents = Array.isArray(track?.events) ? track.events : [];
  const notes = [];
  let endOfTrackTicks = 0;

  rawEvents.forEach((event) => {
    const tick = scaleTick(event?.tick ?? event?.startTick, sourcePpq, targetPpq);
    const durationTicks = Math.max(
      1,
      scaleTick(event?.durationTicks ?? event?.durationTick ?? event?.duration, sourcePpq, targetPpq),
    );
    endOfTrackTicks = Math.max(endOfTrackTicks, tick + durationTicks);

    if (event?.type === 'rest' || event?.isRest) {
      return;
    }

    if (event?.type === 'chord' && Array.isArray(event.keys)) {
      event.keys.forEach((key) => {
        const midi = resolveMidiNote({ ...event, key });
        if (midi === null) return;
        notes.push({
          ticks: tick,
          durationTicks,
          midi,
          velocity: resolveVelocity(event),
        });
      });
      return;
    }

    const midi = resolveMidiNote(event);
    if (midi === null) {
      return;
    }

    notes.push({
      ticks: tick,
      durationTicks,
      midi,
      velocity: resolveVelocity(event),
    });
  });

  return {
    notes: notes.sort((left, right) => left.ticks - right.ticks || left.midi - right.midi),
    endOfTrackTicks,
  };
}

function normalizeScoreTracks(scoreJson) {
  if (scoreJson.version !== '3.2-ultra-slim' || !Array.isArray(scoreJson.notes)) {
    return Array.isArray(scoreJson.tracks) ? scoreJson.tracks.filter((track) => !track?.mute) : [];
  }

  const trackMetadata = Array.isArray(scoreJson.tracks) ? scoreJson.tracks : [];
  const grouped = new Map();
  trackMetadata.forEach((_, index) => {
    grouped.set(String(index), []);
  });
  scoreJson.notes.forEach((entry) => {
    if (!Array.isArray(entry) || entry.length < 3) return;
    const trackId = String(entry[4] ?? 0);
    if (!grouped.has(trackId)) grouped.set(trackId, []);
    grouped.get(trackId).push({
      tick: entry[0],
      durationTicks: entry[1],
      midi: entry[2],
      velocity: entry[3],
    });
  });

  return [...grouped.entries()].map(([trackId, events], index) => {
    const meta = trackMetadata[Number(trackId)];
    const isTuple = Array.isArray(meta);
    return {
      ...(isTuple ? {} : (meta ?? {})),
      id: (!isTuple && meta?.id) ? meta.id : `track-${trackId}`,
      name: (isTuple ? meta[0] : meta?.name) ?? `Track ${index + 1}`,
      channel: isTuple ? meta[1] : meta?.channel,
      programNumber: isTuple ? meta[3] : meta?.programNumber,
      sourceTrackIndex: isTuple ? meta[5] : meta?.sourceTrackIndex,
      programChanges: isTuple ? meta[6] : meta?.programChanges,
      events,
    };
  });
}

function resolveTempoEntries(scoreJson, sourcePpq, fallbackBpm) {
  const tempoMap = scoreJson.playback?.tempoMap;
  if (!Array.isArray(tempoMap) || !tempoMap.length) {
    return [{ ticks: 0, bpm: fallbackBpm }];
  }

  return tempoMap.map((entry) => ({
    ticks: Number(entry.startTick) || 0,
    bpm: Number(entry.bpm) > 0
      ? Number(entry.bpm)
      : 60 / (Math.max(Number(entry.secondsPerTick) || 0, Number.EPSILON) * sourcePpq),
  }));
}

function toTightUint8Array(bytes) {
  if (
    bytes instanceof Uint8Array
    && bytes.byteOffset === 0
    && bytes.byteLength === bytes.buffer.byteLength
  ) {
    return bytes;
  }
  return Uint8Array.from(bytes || []);
}

export function scoreJsonToMidi(scoreJson, options = {}) {
  if (!scoreJson || typeof scoreJson !== 'object') {
    throw new Error('Score JSON is required before exporting MIDI.');
  }
  if (hasSourceMetadata(scoreJson) && hasNoteOrderMetadata(scoreJson)) {
    return { toArray: () => toTightUint8Array(exportRoundTripBytes(scoreJson, options)) };
  }

  const transport = scoreJson.transport ?? {};
  const sourcePpq = normalizePpq(transport.resolution, PPQ);
  const targetPpq = normalizePpq(options.ppq, sourcePpq || DEFAULT_EXPORT_PPQ);
  const bpm = Number(transport.bpm) || DEFAULT_SCORE_PARAMS.bpm;
  const timeSigNum = Number(transport.timeSigNum) || DEFAULT_SCORE_PARAMS.timeSigNum;
  const timeSigDen = Number(transport.timeSigDen) || DEFAULT_SCORE_PARAMS.timeSigDen;
  const rawSignatures = Array.isArray(scoreJson.source?.midi?.[4]) && scoreJson.source.midi[4].length
    ? scoreJson.source.midi[4].map((sig) => ({
      ticks: scaleTick(sig[0], sourcePpq, targetPpq),
      timeSignature: [Number(sig[1]) || timeSigNum, Number(sig[2]) || timeSigDen],
    }))
    : [{ ticks: 0, timeSignature: [timeSigNum, timeSigDen] }];
  const tracks = normalizeScoreTracks(scoreJson);
  const hasExplicitTrackMetadata = tracks.length > 0 && tracks.some((track) => (
    (Number.isInteger(Number(track?.sourceTrackIndex)) && Array.isArray(track?.programChanges))
    || track?.programNumber !== undefined
    || track?.channel !== undefined
  ));
  const midi = new Midi();

  midi.fromJSON({
    header: {
      name: scoreJson.meta?.title || options.title || 'universe rhythm recorder export',
      ppq: targetPpq,
      meta: [],
      tempos: resolveTempoEntries(scoreJson, sourcePpq, bpm).map((entry) => ({
        ticks: scaleTick(entry.ticks, sourcePpq, targetPpq),
        bpm: entry.bpm,
      })),
      timeSignatures: rawSignatures,
      keySignatures: [],
    },
    tracks: tracks.map((track, index) => {
      const normalized = normalizeTrackEvents(track, sourcePpq, targetPpq);
      const channel = Number.isInteger(Number(track?.channel))
        ? clamp(Number(track.channel), 0, 15)
        : DEFAULT_CHANNELS[index % DEFAULT_CHANNELS.length];
      const hasNumericProgram = track?.programNumber !== null
        && track?.programNumber !== undefined
        && Number.isInteger(Number(track.programNumber));

      return {
        name: track?.name || track?.id || `Track ${index + 1}`,
        channel,
        instrument: {
          family: 'piano',
          number: hasNumericProgram ? clamp(Number(track.programNumber), 0, 127) : 0,
          name: 'acoustic grand piano',
        },
        notes: normalized.notes,
        controlChanges: {},
        pitchBends: [],
        endOfTrackTicks: normalized.endOfTrackTicks,
      };
    }),
  });

  if (hasExplicitTrackMetadata) {
    const raw = midiFile.parseMidi(midi.toArray());
    const trackOffset = raw.tracks.length === tracks.length + 1 ? 1 : 0;
    const matchedIndices = new Set(trackOffset === 1 ? [0] : []);

    tracks.forEach((track, index) => {
      const channel = Number.isInteger(Number(track?.channel))
        ? clamp(Number(track.channel), 0, 15)
        : DEFAULT_CHANNELS[index % DEFAULT_CHANNELS.length];
      const isTrulyEmptyTrack = track?.programNumber === null
        && Array.isArray(track?.programChanges)
        && track.programChanges.length === 0
        && (!Array.isArray(track?.events) || track.events.length === 0);
      const hasNumericProgram = track?.programNumber !== null
        && track?.programNumber !== undefined
        && Number.isInteger(Number(track.programNumber));
      const programNumber = hasNumericProgram ? clamp(Number(track.programNumber), 0, 127) : 0;

      let targetIndex = index + trackOffset;
      if (!raw.tracks[targetIndex] || matchedIndices.has(targetIndex)) {
        const expectedName = track.name || track.id;
        targetIndex = raw.tracks.findIndex((events, candidateIdx) => (
          !matchedIndices.has(candidateIdx)
          && events.some((event) => event.type === 'trackName' && event.text === expectedName)
        ));
      }
      if (targetIndex < 0 || !raw.tracks[targetIndex]) return;
      matchedIndices.add(targetIndex);
      const target = raw.tracks[targetIndex];

      if (isTrulyEmptyTrack) {
        for (let i = target.length - 1; i >= 0; i -= 1) {
          if (target[i].type === 'programChange') {
            target.splice(i, 1);
          }
        }
        return;
      }

      const hasProgram = target.some((event) => event.type === 'programChange');
      if (hasProgram) {
        target.forEach((event) => {
          if (event.type === 'programChange') {
            event.channel = channel;
            event.programNumber = programNumber;
          }
        });
      } else if (hasNumericProgram || (Array.isArray(track?.programChanges) && track.programChanges.length > 0)) {
        const endIndex = target.findIndex((event) => event.type === 'endOfTrack');
        const insertAt = endIndex >= 0 ? endIndex : target.length;
        target.splice(insertAt, 0, {
          deltaTime: 0,
          type: 'programChange',
          channel,
          programNumber,
        });
      }
    });
    midi.toArray = () => toTightUint8Array(midiFile.writeMidi(raw));
  } else {
    const originalToArray = midi.toArray.bind(midi);
    midi.toArray = () => toTightUint8Array(originalToArray());
  }

  return midi;
}

function hasSourceMetadata(score) {
  return Array.isArray(score?.tracks) && score.tracks.some((track) => Array.isArray(track) ? track[5] != null : track?.sourceTrackIndex != null);
}

function hasNoteOrderMetadata(score) {
  return Array.isArray(score?.notes) && score.notes.length > 0 && score.notes.some((note) => Array.isArray(note) && note.length > 5 && note[5] != null);
}

function exportRoundTripBytes(score, options = {}) {
  const source = score.source?.midi;
  const sourcePpq = normalizePpq(score.transport?.resolution, PPQ);
  const ppq = normalizePpq(options.ppq, sourcePpq);
  const metadata = score.tracks || [];
  const trackInfo = metadata.map((track) => Array.isArray(track)
    ? {
      name: track[0] ?? '',
      channel: Number(track[1]) || 0,
      programNumber: track[3] === null || track[3] === undefined ? null : (Number(track[3]) || 0),
      sourceTrackIndex: Number(track[5]),
      programChanges: track[6] || [],
    }
    : {
      name: track.name ?? '',
      channel: Number(track.channel) || 0,
      programNumber: track.programNumber === null || track.programNumber === undefined ? null : (Number(track.programNumber) || 0),
      sourceTrackIndex: Number(track.sourceTrackIndex),
      programChanges: track.programChanges || [],
    });
  const count = Math.max(Number(source?.[3]) || 0, ...trackInfo.map((track) => track.sourceTrackIndex + 1), 1);
  const tracks = Array.from({ length: count }, () => []);
  const add = (index, event) => tracks[index].push(event);
  const seenChanges = new Set();
  trackInfo.forEach((info) => info.programChanges.forEach((change) => {
    const channel = clamp(Number(change.channel ?? info.channel), 0, 15);
    const tick = scaleTick(change.tick, sourcePpq, ppq);
    const programNumber = clamp(Number(change.programNumber) || 0, 0, 127);
    const key = `${info.sourceTrackIndex}/${tick}/${change.order}/${channel}/${programNumber}`;
    if (seenChanges.has(key)) return;
    seenChanges.add(key);
    add(info.sourceTrackIndex, { type: 'programChange', channel, programNumber, tick, order: Number(change.order) || 0 });
  }));

  (score.notes || []).forEach((note) => {
    const info = trackInfo[Number(note?.[4])];
    if (!info) return;
    const start = scaleTick(note[0], sourcePpq, ppq);
    const end = start + Math.max(1, scaleTick(note[1], sourcePpq, ppq));
    const channel = clamp(info.channel, 0, 15);
    const pitch = clamp(Math.round(Number(note[2]) || 0), 0, 127);
    const velocity = clamp(Math.round((Number(note[3]) || 0.85) * 127), 1, 127);
    let onOrder = Number.isFinite(Number(note[5])) ? Number(note[5]) : null;
    let offOrder = Number.isFinite(Number(note[6])) ? Number(note[6]) : null;
    if (onOrder === null) {
      const sameTick = info.programChanges.filter((pc) => Number(pc.tick) === Number(note[0]) && Number(pc.channel) === channel).sort((a, b) => a.order - b.order);
      const matching = sameTick.filter((pc) => Number(pc.programNumber) === (info.programNumber ?? 0));
      onOrder = matching.length ? Number(matching[matching.length - 1].order) + 0.5 : -0.5;
    }
    add(info.sourceTrackIndex, { type: 'noteOn', channel, noteNumber: pitch, velocity, tick: start, order: onOrder });
    add(info.sourceTrackIndex, { type: 'noteOff', channel, noteNumber: pitch, velocity: 0, tick: end, order: offOrder ?? Number.MAX_SAFE_INTEGER });
  });

  const tempos = Array.isArray(score.playback?.tempoMap) ? score.playback.tempoMap : [];
  tempos.forEach((entry, i) => {
    if (entry?.order === undefined) return;
    const bpmVal = Number(entry?.bpm);
    const microsecondsPerBeat = Number(entry?.microsecondsPerBeat) > 0
      ? Math.round(Number(entry.microsecondsPerBeat))
      : (Number.isFinite(bpmVal) && bpmVal > 0 ? Math.max(1, Math.round(60000000 / bpmVal)) : 500000);
    add(0, {
      type: 'setTempo',
      microsecondsPerBeat,
      tick: scaleTick(entry.startTick ?? entry.ticks ?? 0, sourcePpq, ppq),
      order: Number.isFinite(Number(entry.order)) ? Number(entry.order) : -100000 + i,
    });
  });
  const signatures = Array.isArray(source?.[4]) ? source[4] : [];
  signatures.forEach((sig, i) => add(0, {
    type: 'timeSignature',
    numerator: Number(sig[1]) || 4,
    denominator: Number(sig[2]) || 4,
    metronome: 24,
    thirtyseconds: 8,
    tick: scaleTick(sig[0], sourcePpq, ppq),
    order: Number.isFinite(Number(sig[3])) ? Number(sig[3]) : -90000 + i,
  }));
  (Array.isArray(source?.[5]) ? source[5] : [])
    .filter((event) => event && event.type !== 'timeSignature' && event.type !== 'setTempo')
    .forEach(({ tick, order, ...event }) => add(0, { ...event, tick: scaleTick(tick, sourcePpq, ppq), order: order ?? 0 }));

  const rawTracks = tracks.map((events, index) => {
    const trackNames = Array.isArray(source?.[6]) ? source[6] : [];
    if (!events.some((event) => event.type === 'trackName')) {
      const stored = trackNames[index];
      const fallbackInfo = trackInfo.find((info) => info.sourceTrackIndex === index);
      const fallbackText = stored !== undefined
        ? (typeof stored === 'object' ? stored.text : stored)
        : (fallbackInfo?.name || (index === 0 ? score.meta?.title || 'MIDI export' : ''));
      if (stored !== undefined || fallbackText) {
        events.push({
          type: 'trackName',
          text: fallbackText,
          tick: 0,
          order: typeof stored === 'object' ? stored.order : -200000,
        });
      }
    }
    events.sort((a, b) => a.tick - b.tick || a.order - b.order);
    let previous = 0;
    const encoded = events.map(({ tick, order, ...event }) => { event.deltaTime = tick - previous; previous = tick; return event; });
    encoded.push({ type: 'endOfTrack', deltaTime: 0 });
    return encoded;
  });
  return toTightUint8Array(
    midiFile.writeMidi({ header: { format: Number(source?.[2]) === 0 ? 0 : 1, numTracks: count, ticksPerBeat: ppq }, tracks: rawTracks }),
  );
}

export function scoreJsonToMidiBytes(scoreJson, options = {}) {
  return toTightUint8Array(scoreJsonToMidi(scoreJson, options).toArray());
}
