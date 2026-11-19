import { isPercussionEvent, isPercussionTrack, normalizeMidiChannel } from './midiChannel.js';
import { soundfontNameFromMidiInstrument } from './score.js';

/**
 * Extracts normalized UI/mixer track descriptors from Slim V3.2, V2, or V3.0 score documents.
 * Uses 0-based MIDI channel semantics where only channel 9 (1-based CH 10) is GM standard percussion.
 *
 * @param {object|null|undefined} score
 * @returns {Array<object>}
 */
export function getScoreTracks(score) {
  const tracks = Array.isArray(score?.tracks) ? score.tracks : [];
  const isSlim = score?.version === '3.2-ultra-slim';
  const slimNoteCounts = new Map();
  if (isSlim && Array.isArray(score?.notes)) {
    score.notes.forEach((entry) => {
      const trackIdx = String(Array.isArray(entry) && entry.length >= 5 ? entry[4] ?? 0 : 0);
      slimNoteCounts.set(trackIdx, (slimNoteCounts.get(trackIdx) ?? 0) + 1);
    });
  }

  const entries = tracks.map((track, index) => {
    if (Array.isArray(track)) {
      const [name, rawChannel, instrument, programNumber, instrumentFamily] = track;
      const id = String(index);
      const channel = normalizeMidiChannel(rawChannel);
      const isPerc = isPercussionTrack(track);
      const soundfont = soundfontNameFromMidiInstrument(instrument, programNumber);
      return {
        id,
        name: name ?? `Track ${index + 1}`,
        channel,
        isPercussion: isPerc,
        instrument: instrument ?? (isPerc ? 'Standard Drum Kit' : null),
        programNumber,
        instrumentFamily: instrumentFamily ?? (isPerc ? 'drums' : null),
        midiSampleSet: isPerc ? 'pearl-acoustic-drums' : `gm:${soundfont}`,
        noteCount: slimNoteCounts.get(id) ?? 0,
      };
    }

    const id = String(isSlim ? index : (track?.id || `track-${index + 1}`));
    const channel = normalizeMidiChannel(track?.channel);
    const isPerc = isPercussionTrack(track);
    const soundfont = soundfontNameFromMidiInstrument(track?.instrument, track?.programNumber);
    const noteCount = Array.isArray(track?.events)
      ? track.events.filter((event) => event?.type !== 'rest' && !event?.isRest).length
      : (slimNoteCounts.get(id) ?? 0);

    return {
      id,
      name: track?.name ?? track?.id ?? `Track ${index + 1}`,
      channel,
      isPercussion: isPerc,
      instrument: track?.instrument ?? (isPerc ? 'Standard Drum Kit' : null),
      programNumber: track?.programNumber,
      instrumentFamily: track?.instrumentFamily ?? (isPerc ? 'drums' : null),
      midiSampleSet: isPerc ? 'pearl-acoustic-drums' : `gm:${soundfont}`,
      noteCount,
    };
  });

  if (score?.version === '3.0' && Array.isArray(score.events)) {
    score.events.forEach((event) => {
      const id = String(event?.trackId ?? '0');
      if (!entries.some((track) => track.id === id)) {
        const isPerc = isPercussionEvent(event);
        entries.push({
          id,
          name: `Track ${id}`,
          channel: normalizeMidiChannel(event?.channel),
          isPercussion: isPerc,
          instrument: event?.midiInstrument ?? (isPerc ? 'Standard Drum Kit' : null),
          instrumentFamily: event?.instrumentFamily ?? (isPerc ? 'drums' : null),
          midiSampleSet: event?.midiSampleSet ?? (isPerc ? 'pearl-acoustic-drums' : 'gm:acoustic_grand_piano'),
          noteCount: 1,
        });
      }
    });
  }

  return entries;
}
