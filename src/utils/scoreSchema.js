import { DEFAULT_SCORE_PARAMS } from '../constants/music.js';
import { DEFAULT_SCORE_NAME } from '../config/branding.js';

export const SCORE_SCHEMA_VERSIONS = {
  SLIM_V32: '3.2-ultra-slim',
  EDITOR_V20: '2.0',
  CANONICAL_RUNTIME_V1: '1.0-canonical-events',
};

export const SLIM_V32_COLUMNS = Object.freeze([
  'startTick',
  'durationTicks',
  'note',
  'velocity',
  'trackId',
]);

export const SLIM_SCORE_V32_JSON_SCHEMA = Object.freeze({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://hina.music/schemas/slim-score-v3.2.json',
  title: 'Hina Slim Score V3.2',
  type: 'object',
  required: ['version', 'transport', 'tracks', 'notes'],
  properties: {
    version: { const: SCORE_SCHEMA_VERSIONS.SLIM_V32 },
    columns: {
      type: 'array',
      minItems: 5,
      items: { type: 'string' },
      default: SLIM_V32_COLUMNS,
    },
    meta: {
      type: 'object',
      properties: {
        title: { type: 'string', minLength: 1, maxLength: 120, default: DEFAULT_SCORE_NAME },
        displayTitle: { type: 'string', maxLength: 120 },
        sourceType: { type: 'string', enum: ['midi', 'musicxml', 'mxl', 'json', 'text'] },
        originalFormat: { type: 'string' },
        storageFormat: { type: 'string', default: 'hina-slim-score@3.2' },
      },
    },
    transport: {
      type: 'object',
      required: ['bpm', 'resolution'],
      properties: {
        bpm: { type: 'number', minimum: 20, maximum: 300, default: DEFAULT_SCORE_PARAMS.bpm },
        timeSigNum: { type: 'integer', minimum: 1, maximum: 16, default: DEFAULT_SCORE_PARAMS.timeSigNum },
        timeSigDen: { type: 'integer', minimum: 1, maximum: 32, default: DEFAULT_SCORE_PARAMS.timeSigDen },
        resolution: { type: 'integer', minimum: 1, maximum: 9600, default: 480 },
      },
    },
    playback: {
      type: 'object',
      properties: {
        tone: { type: 'string', default: DEFAULT_SCORE_PARAMS.tone },
        globalKeyOffset: { type: 'number', minimum: -24, maximum: 24, default: 0 },
        scaleMode: { type: 'string', default: DEFAULT_SCORE_PARAMS.scaleMode },
        reverb: { type: 'boolean', default: true },
        fixedPitch: { type: 'boolean', default: true },
        tempoMap: {
          type: 'array',
          minItems: 1,
        },
      },
    },
    tracks: {
      type: 'array',
      minItems: 1,
    },
    notes: {
      type: 'array',
    },
  },
});

export const EDITOR_SCORE_V20_JSON_SCHEMA = Object.freeze({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://hina.music/schemas/editor-score-v2.0.json',
  title: 'Hina Editor Score V2.0',
  type: 'object',
  required: ['version', 'tracks'],
  properties: {
    version: { const: SCORE_SCHEMA_VERSIONS.EDITOR_V20 },
    meta: { type: 'object' },
    transport: { type: 'object' },
    playback: { type: 'object' },
    tracks: { type: 'array', minItems: 1 },
  },
});

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function validateTempoMapEntry(entry, index = 0) {
  const errors = [];
  if (Array.isArray(entry)) {
    const [startTick, bpm] = entry;
    if (!isFiniteNumber(startTick) || startTick < 0) {
      errors.push(`playback.tempoMap[${index}][0] (startTick) must be a non-negative number.`);
    }
    if (!isFiniteNumber(bpm) || bpm <= 0 || bpm > 1000) {
      errors.push(`playback.tempoMap[${index}][1] (bpm) must be a positive number <= 1000.`);
    }
    return errors;
  }

  if (!isPlainObject(entry)) {
    errors.push(`playback.tempoMap[${index}] must be an object or [startTick, bpm] tuple.`);
    return errors;
  }

  const startTick = entry.startTick ?? entry.ticks ?? entry.tick;
  if (!isFiniteNumber(startTick) || startTick < 0) {
    errors.push(`playback.tempoMap[${index}].startTick must be a non-negative number.`);
  }

  const hasValidBpm = isFiniteNumber(entry.bpm) && entry.bpm > 0 && entry.bpm <= 1000;
  const hasValidSecondsPerTick = isFiniteNumber(entry.secondsPerTick) && entry.secondsPerTick > 0;
  if (!hasValidBpm && !hasValidSecondsPerTick) {
    errors.push(`playback.tempoMap[${index}] must provide a positive bpm or secondsPerTick.`);
  }

  return errors;
}

export function validateProgramChangeEntry(change, trackIndex = 0, changeIndex = 0) {
  const errors = [];
  if (!isPlainObject(change)) {
    errors.push(`tracks[${trackIndex}].programChanges[${changeIndex}] must be an object.`);
    return errors;
  }
  if (!isFiniteNumber(change.tick) || change.tick < 0) {
    errors.push(`tracks[${trackIndex}].programChanges[${changeIndex}].tick must be >= 0.`);
  }
  if (!Number.isInteger(change.channel) || change.channel < 0 || change.channel > 15) {
    errors.push(`tracks[${trackIndex}].programChanges[${changeIndex}].channel must be an integer in 0..15.`);
  }
  if (!Number.isInteger(change.programNumber) || change.programNumber < 0 || change.programNumber > 127) {
    errors.push(`tracks[${trackIndex}].programChanges[${changeIndex}].programNumber must be an integer in 0..127.`);
  }
  return errors;
}

export function validateSlimTrackTuple(track, index = 0) {
  const errors = [];
  if (!Array.isArray(track)) {
    if (!isPlainObject(track)) {
      errors.push(`tracks[${index}] must be a Slim tuple array or track object.`);
      return errors;
    }
    if (typeof track.name !== 'string' && typeof track.id !== 'string') {
      errors.push(`tracks[${index}] object must have a string name or id.`);
    }
    return errors;
  }

  if (track.length < 3) {
    errors.push(`tracks[${index}] tuple must have at least 3 elements [name, channel, instrumentName, programNumber?].`);
    return errors;
  }

  const [name, channel, instrumentName, programNumber, , sourceTrackIndex, programChanges] = track;
  if (typeof name !== 'string') {
    errors.push(`tracks[${index}][0] (name) must be a string.`);
  }
  if (!Number.isInteger(channel) || channel < 0 || channel > 15) {
    errors.push(`tracks[${index}][1] (channel) must be an integer in 0..15.`);
  }
  if (instrumentName !== null && instrumentName !== undefined && typeof instrumentName !== 'string') {
    errors.push(`tracks[${index}][2] (instrumentName) must be a string or null.`);
  }
  if (
    programNumber !== null
    && programNumber !== undefined
    && (!Number.isInteger(programNumber) || programNumber < 0 || programNumber > 127)
  ) {
    errors.push(`tracks[${index}][3] (programNumber) must be null or an integer in 0..127.`);
  }
  if (
    sourceTrackIndex !== undefined
    && sourceTrackIndex !== null
    && (!Number.isInteger(sourceTrackIndex) || sourceTrackIndex < 0)
  ) {
    errors.push(`tracks[${index}][5] (sourceTrackIndex) must be a non-negative integer when provided.`);
  }
  if (programChanges !== undefined && programChanges !== null) {
    if (!Array.isArray(programChanges)) {
      errors.push(`tracks[${index}][6] (programChanges) must be an array when provided.`);
    } else {
      programChanges.forEach((change, changeIndex) => {
        errors.push(...validateProgramChangeEntry(change, index, changeIndex));
      });
    }
  }

  return errors;
}

export function validateSlimNoteTuple(note, index = 0, trackCount = Infinity) {
  const errors = [];
  if (!Array.isArray(note) || note.length < 5) {
    errors.push(`notes[${index}] must be a tuple of at least 5 elements [startTick, durationTicks, pitch, velocity, trackId].`);
    return errors;
  }

  const [startTick, durationTicks, pitch, velocity, trackId] = note;
  if (!isFiniteNumber(startTick) || startTick < 0) {
    errors.push(`notes[${index}][0] (startTick) must be a non-negative number.`);
  }
  if (!isFiniteNumber(durationTicks) || durationTicks <= 0) {
    errors.push(`notes[${index}][1] (durationTicks) must be a positive number.`);
  }
  if (!Number.isInteger(pitch) || pitch < 0 || pitch > 127) {
    errors.push(`notes[${index}][2] (pitch) must be an integer MIDI note in 0..127.`);
  }
  if (!isFiniteNumber(velocity) || velocity < 0 || velocity > 1) {
    errors.push(`notes[${index}][3] (velocity) must be a normalized number in 0..1.`);
  }
  if (!Number.isInteger(trackId) || trackId < 0 || trackId >= trackCount) {
    errors.push(`notes[${index}][4] (trackId=${trackId}) must reference a valid track index in 0..${Math.max(0, trackCount - 1)}.`);
  }

  return errors;
}

export function validateSlimScoreV32(score) {
  const errors = [];
  if (!isPlainObject(score)) {
    return { valid: false, errors: ['Score root must be a plain object.'] };
  }

  if (score.version !== SCORE_SCHEMA_VERSIONS.SLIM_V32) {
    errors.push(`version must be "${SCORE_SCHEMA_VERSIONS.SLIM_V32}".`);
  }

  if (!isPlainObject(score.transport)) {
    errors.push('transport must be an object.');
  } else {
    const { bpm, resolution, timeSigNum, timeSigDen } = score.transport;
    if (!isFiniteNumber(bpm) || bpm <= 0 || bpm > 1000) {
      errors.push('transport.bpm must be a positive number <= 1000.');
    }
    if (!Number.isInteger(resolution) || resolution < 1) {
      errors.push('transport.resolution must be a positive integer PPQ.');
    }
    if (timeSigNum !== undefined && (!Number.isInteger(timeSigNum) || timeSigNum < 1 || timeSigNum > 32)) {
      errors.push('transport.timeSigNum must be an integer in 1..32.');
    }
    if (timeSigDen !== undefined && (!Number.isInteger(timeSigDen) || timeSigDen < 1 || timeSigDen > 64)) {
      errors.push('transport.timeSigDen must be an integer in 1..64.');
    }
  }

  if (score.playback !== undefined) {
    if (!isPlainObject(score.playback)) {
      errors.push('playback must be an object when provided.');
    } else if (score.playback.tempoMap !== undefined) {
      if (!Array.isArray(score.playback.tempoMap) || score.playback.tempoMap.length === 0) {
        errors.push('playback.tempoMap must be a non-empty array when provided.');
      } else {
        score.playback.tempoMap.forEach((entry, index) => {
          errors.push(...validateTempoMapEntry(entry, index));
        });
      }
    }
  }

  if (!Array.isArray(score.tracks) || score.tracks.length === 0) {
    errors.push('tracks must be a non-empty array.');
  } else {
    score.tracks.forEach((track, index) => {
      errors.push(...validateSlimTrackTuple(track, index));
    });
  }

  const trackCount = Array.isArray(score.tracks) ? score.tracks.length : 0;
  if (!Array.isArray(score.notes)) {
    errors.push('notes must be an array.');
  } else {
    score.notes.forEach((note, index) => {
      errors.push(...validateSlimNoteTuple(note, index, trackCount));
    });
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

export function validateEditorScoreV20(score) {
  const errors = [];
  if (!isPlainObject(score)) {
    return { valid: false, errors: ['Editor score root must be a plain object.'] };
  }
  if (score.version !== SCORE_SCHEMA_VERSIONS.EDITOR_V20) {
    errors.push(`version must be "${SCORE_SCHEMA_VERSIONS.EDITOR_V20}".`);
  }
  if (!Array.isArray(score.tracks) || score.tracks.length === 0) {
    errors.push('tracks must be a non-empty array.');
  } else {
    score.tracks.forEach((track, tIdx) => {
      if (!isPlainObject(track)) {
        errors.push(`tracks[${tIdx}] must be an object.`);
        return;
      }
      if (!Array.isArray(track.events)) {
        errors.push(`tracks[${tIdx}].events must be an array.`);
        return;
      }
      track.events.forEach((event, eIdx) => {
        if (!isPlainObject(event)) {
          errors.push(`tracks[${tIdx}].events[${eIdx}] must be an object.`);
          return;
        }
        const tick = event.tick ?? event.startTick;
        const duration = event.durationTicks ?? event.durationTick ?? event.duration;
        if (!isFiniteNumber(tick) || tick < 0) {
          errors.push(`tracks[${tIdx}].events[${eIdx}].startTick must be >= 0.`);
        }
        if (!isFiniteNumber(duration) || duration <= 0) {
          errors.push(`tracks[${tIdx}].events[${eIdx}].durationTicks must be > 0.`);
        }
      });
    });
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

export function validateCanonicalRuntimeEvents(events) {
  const errors = [];
  if (!Array.isArray(events)) {
    return { valid: false, errors: ['Canonical runtime events must be an array.'] };
  }
  events.forEach((event, index) => {
    if (!isPlainObject(event)) {
      errors.push(`events[${index}] must be an object.`);
      return;
    }
    if (!isFiniteNumber(event.tick) || event.tick < 0) {
      errors.push(`events[${index}].tick must be a non-negative number.`);
    }
    if (!isFiniteNumber(event.durationTicks) || event.durationTicks <= 0) {
      errors.push(`events[${index}].durationTicks must be a positive number.`);
    }
    if (!isFiniteNumber(event.time) || event.time < 0) {
      errors.push(`events[${index}].time must be a non-negative number.`);
    }
    if (!isFiniteNumber(event.durationSec) || event.durationSec <= 0) {
      errors.push(`events[${index}].durationSec must be a positive number.`);
    }
    if (!isFiniteNumber(event.v) || event.v < 0 || event.v > 1) {
      errors.push(`events[${index}].v must be a normalized velocity in 0..1.`);
    }
  });
  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Upgrade legacy V1/V2/Slim V3.2 score objects into a canonical Editor V2.0 structure
 * while preserving transport, playback, and track/note fidelity.
 */
export function upgradeLegacyScoreToV20(input, options = {}) {
  if (!isPlainObject(input)) {
    throw new Error('Cannot upgrade non-object score payload.');
  }

  const title = String(
    input.meta?.title
    ?? input.title
    ?? options.title
    ?? DEFAULT_SCORE_NAME,
  ).trim() || DEFAULT_SCORE_NAME;

  const transport = {
    bpm: Number(input.transport?.bpm ?? input.bpm) || DEFAULT_SCORE_PARAMS.bpm,
    timeSigNum: Number(input.transport?.timeSigNum ?? input.timeSigNum) || DEFAULT_SCORE_PARAMS.timeSigNum,
    timeSigDen: Number(input.transport?.timeSigDen ?? input.timeSigDen) || DEFAULT_SCORE_PARAMS.timeSigDen,
    resolution: Math.max(1, Math.round(Number(input.transport?.resolution ?? input.resolution) || 480)),
  };

  const playback = {
    tone: input.playback?.tone ?? input.tone ?? DEFAULT_SCORE_PARAMS.tone,
    globalKeyOffset: Number(input.playback?.globalKeyOffset ?? input.globalKeyOffset) || 0,
    scaleMode: input.playback?.scaleMode ?? input.scaleMode ?? DEFAULT_SCORE_PARAMS.scaleMode,
    reverb: input.playback?.reverb ?? input.reverb ?? DEFAULT_SCORE_PARAMS.reverb,
    accidentals: isPlainObject(input.playback?.accidentals ?? input.accidentals)
      ? { ...(input.playback?.accidentals ?? input.accidentals) }
      : {},
    ...(Array.isArray(input.playback?.tempoMap) ? { tempoMap: input.playback.tempoMap } : {}),
  };

  if (input.version === SCORE_SCHEMA_VERSIONS.SLIM_V32 && Array.isArray(input.notes)) {
    const rawTracks = Array.isArray(input.tracks) && input.tracks.length > 0
      ? input.tracks
      : [['Track 1', 0, 'program-0', 0, null, 0, []]];
    const eventsByTrack = new Map(rawTracks.map((_, idx) => [idx, []]));

    input.notes.forEach((tuple) => {
      if (!Array.isArray(tuple) || tuple.length < 3) return;
      const trackIdx = Number.isInteger(Number(tuple[4])) && eventsByTrack.has(Number(tuple[4]))
        ? Number(tuple[4])
        : 0;
      eventsByTrack.get(trackIdx).push({
        startTick: Math.max(0, Number(tuple[0]) || 0),
        durationTicks: Math.max(1, Number(tuple[1]) || 1),
        midi: Math.min(127, Math.max(0, Math.round(Number(tuple[2]) || 60))),
        velocity: Number.isFinite(Number(tuple[3])) ? Math.min(1, Math.max(0, Number(tuple[3]))) : 0.85,
      });
    });

    return {
      version: SCORE_SCHEMA_VERSIONS.EDITOR_V20,
      meta: {
        ...(isPlainObject(input.meta) ? input.meta : {}),
        title,
        upgradedFrom: SCORE_SCHEMA_VERSIONS.SLIM_V32,
      },
      transport,
      playback,
      tracks: rawTracks.map((trackMeta, idx) => {
        const isTuple = Array.isArray(trackMeta);
        return {
          id: (!isTuple && trackMeta?.id) ? trackMeta.id : `track-${idx}`,
          name: (isTuple ? trackMeta[0] : trackMeta?.name) || `Track ${idx + 1}`,
          channel: isTuple ? (Number(trackMeta[1]) || 0) : (Number(trackMeta?.channel) || 0),
          programNumber: isTuple ? trackMeta[3] : (trackMeta?.programNumber ?? 0),
          sourceTrackIndex: isTuple ? trackMeta[5] : trackMeta?.sourceTrackIndex,
          programChanges: isTuple ? (trackMeta[6] ?? []) : (trackMeta?.programChanges ?? []),
          events: eventsByTrack.get(idx) || [],
        };
      }),
    };
  }

  const tracks = Array.isArray(input.tracks) && input.tracks.length > 0
    ? input.tracks.map((track, idx) => ({
      id: track?.id || `track-${idx}`,
      name: track?.name || `Track ${idx + 1}`,
      channel: Number(track?.channel) || 0,
      programNumber: track?.programNumber ?? 0,
      events: Array.isArray(track?.events)
        ? track.events.map((event) => ({
          ...event,
          startTick: Math.max(0, Number(event?.startTick ?? event?.tick) || 0),
          durationTicks: Math.max(1, Number(event?.durationTicks ?? event?.durationTick ?? event?.duration) || 120),
          velocity: Number.isFinite(Number(event?.velocity ?? event?.v))
            ? Math.min(1, Math.max(0, Number(event?.velocity ?? event?.v)))
            : 0.85,
        }))
        : [],
    }))
    : [
      {
        id: 'track-0',
        name: 'Main',
        channel: 0,
        programNumber: 0,
        events: Array.isArray(input.events)
          ? input.events.map((event) => ({
            ...event,
            startTick: Math.max(0, Number(event?.startTick ?? event?.tick) || 0),
            durationTicks: Math.max(1, Number(event?.durationTicks ?? event?.durationTick ?? event?.duration) || 120),
            velocity: Number.isFinite(Number(event?.velocity ?? event?.v))
              ? Math.min(1, Math.max(0, Number(event?.velocity ?? event?.v)))
              : 0.85,
          }))
          : [],
      },
    ];

  return {
    version: SCORE_SCHEMA_VERSIONS.EDITOR_V20,
    meta: {
      ...(isPlainObject(input.meta) ? input.meta : {}),
      title,
      upgradedFrom: input.version || 'legacy',
    },
    transport,
    playback,
    tracks,
  };
}
