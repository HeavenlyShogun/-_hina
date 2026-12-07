/**
 * Canonical MIDI channel & percussion semantics for Universe Rhythm Recorder.
 *
 * Internal channel convention:
 * - All normalized score schemas (Slim V3.2, JSON V2, Canonical Events) store MIDI channels
 *   as 0-based integers `0..15` (matching SMF / `midi-file` / `@tonejs/midi`).
 * - General MIDI standard percussion channel is 1-based Channel 10, which is 0-based `9`.
 * - 0-based channel `10` is 1-based Channel 11 (a normal melodic channel), NOT percussion.
 * - For UI display only, add `+ 1` (`CH 10` for channel `9`, `CH 11` for channel `10`).
 */

export const STANDARD_MIDI_PERCUSSION_CHANNEL = 9;

const PERCUSSION_TONES = new Set(['drums', 'acoustic-drums']);
const PERCUSSION_SAMPLE_SETS = new Set(['pearl-acoustic-drums']);
const PERCUSSION_FAMILIES = new Set(['drums', 'percussion']);
const PERCUSSION_INSTRUMENT_PATTERN = /drum|percussion|standard kit/iu;

/**
 * Normalizes a MIDI channel value into a 0-based integer `0..15`, or `null` if invalid/missing.
 *
 * @param {unknown} channel - Raw channel value.
 * @param {{ oneBased?: boolean }} [options] - Set `oneBased: true` only when converting 1..16 UI/external input.
 * @returns {number|null}
 */
export function normalizeMidiChannel(channel, { oneBased = false } = {}) {
  if (channel === null || channel === undefined || channel === '' || typeof channel === 'boolean') {
    return null;
  }

  const numeric = Number(channel);
  if (!Number.isInteger(numeric)) {
    return null;
  }

  const zeroBased = oneBased ? numeric - 1 : numeric;
  if (zeroBased < 0 || zeroBased > 15) {
    return null;
  }

  return zeroBased;
}

/**
 * Returns true if and only if the channel represents GM Standard Percussion (0-based 9 / 1-based 10).
 *
 * @param {unknown} channel
 * @param {{ oneBased?: boolean }} [options]
 * @returns {boolean}
 */
export function isStandardMidiPercussionChannel(channel, options = {}) {
  return normalizeMidiChannel(channel, options) === STANDARD_MIDI_PERCUSSION_CHANNEL;
}

export function isPercussionTone(tone) {
  return PERCUSSION_TONES.has(String(tone || '').trim().toLowerCase());
}

export function isPercussionSampleSet(sampleSet) {
  return PERCUSSION_SAMPLE_SETS.has(String(sampleSet || '').trim().toLowerCase());
}

export function isPercussionFamily(instrumentFamily) {
  return PERCUSSION_FAMILIES.has(String(instrumentFamily || '').trim().toLowerCase());
}

export function isPercussionInstrumentName(instrument) {
  return PERCUSSION_INSTRUMENT_PATTERN.test(String(instrument || ''));
}

/**
 * Unified percussion predicate used across import, normalization, mode filtering,
 * live playback, offline WAV rendering, ESP32 export, and UI track inspection.
 *
 * Priority:
 * 1. Explicit runtime drum tone/sampleSet override (`tone: 'drums' | 'acoustic-drums'`, `midiSampleSet: 'pearl-acoustic-drums'`)
 * 2. Explicit boolean `isPercussion` flag
 * 3. Explicit instrument family (`'drums'` / `'percussion'`)
 * 4. Explicit drum/percussion instrument name
 * 5. Standard GM percussion MIDI channel fallback (0-based channel === 9 only)
 *
 * @param {object} [meta]
 * @returns {boolean}
 */
export function isPercussionMetadata(meta = {}) {
  if (!meta || typeof meta !== 'object') {
    return false;
  }

  if (isPercussionTone(meta.tone) || isPercussionSampleSet(meta.midiSampleSet)) {
    return true;
  }

  if (typeof meta.isPercussion === 'boolean') {
    return meta.isPercussion;
  }

  if (isPercussionFamily(meta.instrumentFamily)) {
    return true;
  }

  if (isPercussionInstrumentName(meta.instrument ?? meta.midiInstrument)) {
    return true;
  }

  return isStandardMidiPercussionChannel(meta.channel);
}

/**
 * Determines whether a score track (Slim tuple, V2 track object, or loose channel+instrument args)
 * represents a percussion track.
 *
 * @param {unknown} trackOrChannel
 * @param {string|null} [instrument]
 * @param {string|null} [instrumentFamily]
 * @returns {boolean}
 */
export function isPercussionTrack(trackOrChannel, instrument = null, instrumentFamily = null) {
  if (Array.isArray(trackOrChannel)) {
    const [, channel, tupleInstrument, , tupleFamily] = trackOrChannel;
    return isPercussionMetadata({
      channel,
      instrument: tupleInstrument,
      instrumentFamily: tupleFamily,
    });
  }

  if (trackOrChannel && typeof trackOrChannel === 'object') {
    return isPercussionMetadata({
      isPercussion: trackOrChannel.isPercussion,
      channel: trackOrChannel.channel,
      instrument: trackOrChannel.instrument ?? trackOrChannel.midiInstrument,
      instrumentFamily: trackOrChannel.instrumentFamily,
      midiSampleSet: trackOrChannel.midiSampleSet,
      tone: trackOrChannel.tone,
    });
  }

  return isPercussionMetadata({
    channel: trackOrChannel,
    instrument,
    instrumentFamily,
  });
}

/**
 * Determines whether a normalized or raw score event represents percussion.
 *
 * @param {object|null|undefined} event
 * @param {{ resolvedTone?: string|null }} [options]
 * @returns {boolean}
 */
export function isPercussionEvent(event, { resolvedTone = null } = {}) {
  if (!event || typeof event !== 'object') {
    return false;
  }

  return isPercussionMetadata({
    isPercussion: event.isPercussion,
    channel: event.channel,
    instrument: event.instrument,
    midiInstrument: event.midiInstrument,
    instrumentFamily: event.instrumentFamily,
    midiSampleSet: event.midiSampleSet,
    tone: resolvedTone ?? event.tone,
  });
}

/**
 * Removes percussion tracks and percussion events from a V2 or Slim V3.2 score payload,
 * remapping Slim note track indices cleanly while preserving non-percussion channels (including 0-based channel 10).
 *
 * @param {object} payload
 * @returns {object}
 */
export function filterPercussionTracks(payload) {
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.tracks)) {
    return payload;
  }

  const retainedIndexes = payload.tracks
    .map((track, index) => ({ track, index }))
    .filter(({ track }) => !isPercussionTrack(track));

  const next = typeof structuredClone === 'function'
    ? structuredClone(payload)
    : JSON.parse(JSON.stringify(payload));
  const remap = new Map(retainedIndexes.map(({ index }, nextIndex) => [index, nextIndex]));

  next.tracks = retainedIndexes.map(({ track }) => (
    typeof structuredClone === 'function' ? structuredClone(track) : JSON.parse(JSON.stringify(track))
  ));

  if (Array.isArray(next.notes)) {
    next.notes = next.notes.flatMap((entry) => {
      if (!Array.isArray(entry) || entry.length < 5) {
        return [entry];
      }
      const nextTrackIndex = remap.get(Number(entry[4]));
      return nextTrackIndex === undefined
        ? []
        : [[...entry.slice(0, 4), nextTrackIndex, ...entry.slice(5)]];
    });
  }

  next.tracks = next.tracks.map((track) => {
    if (!Array.isArray(track) && Array.isArray(track?.events)) {
      return {
        ...track,
        events: track.events.filter((event) => !isPercussionEvent(event)),
      };
    }
    return track;
  });

  return next;
}
