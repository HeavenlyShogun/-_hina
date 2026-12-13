import { midiBytesToSlim } from './midiToSlim.js';
import { normalizeScoreSource } from './score.js';
import { validateSlimScoreV32 } from './scoreSchema.js';
import { isEsp32SongTxt, parseEsp32SongTxtToSlim } from './txtScoreParser.js';

function pushIssue(target, path, message) {
  target.push({ path, message });
}

function detectFormat(input, options = {}) {
  const fileName = String(options.fileName || '').toLowerCase();
  if (input instanceof Uint8Array || input instanceof ArrayBuffer || ArrayBuffer.isView(input)) {
    return 'midi';
  }
  if (typeof input === 'string') {
    const trimmed = input.replace(/^\uFEFF/u, '').trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      return 'json-text';
    }
    if (isEsp32SongTxt(trimmed)) {
      return 'esp32-txt';
    }
    if (fileName.endsWith('.musicxml') || fileName.endsWith('.xml') || trimmed.startsWith('<?xml') || trimmed.includes('<score-partwise')) {
      return 'musicxml';
    }
    return 'text-score';
  }
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    if (input.version === '3.2-ultra-slim') return 'slim-3.2';
    if (input.version === '3.0') return 'score-v3';
    if (Array.isArray(input.tracks)) return 'score-v2';
    return 'unknown-object';
  }
  return 'unknown';
}

function validateTempoMap(tempoMap, errors, warnings) {
  if (!Array.isArray(tempoMap) || tempoMap.length === 0) {
    return 0;
  }

  let prevTick = -Infinity;
  let validCount = 0;
  tempoMap.forEach((entry, index) => {
    const startTick = Array.isArray(entry) ? Number(entry[0]) : Number(entry?.startTick ?? entry?.ticks ?? 0);
    const bpm = Array.isArray(entry) ? Number(entry[1]) : Number(entry?.bpm);

    if (!Number.isFinite(startTick) || startTick < 0) {
      pushIssue(errors, `playback.tempoMap[${index}].startTick`, `無效的 tempoMap tick 值：${startTick}`);
      return;
    }
    if (!Number.isFinite(bpm) || bpm <= 0) {
      pushIssue(errors, `playback.tempoMap[${index}].bpm`, `無效的 BPM 值：${bpm}`);
      return;
    }
    if (bpm < 20 || bpm > 360) {
      pushIssue(warnings, `playback.tempoMap[${index}].bpm`, `BPM ${bpm} 超出常見演奏範圍 (20–360)`);
    }
    if (startTick < prevTick) {
      pushIssue(warnings, `playback.tempoMap[${index}].startTick`, `tempoMap 未依時間遞增排序 (${startTick} < ${prevTick})`);
    }
    prevTick = startTick;
    validCount += 1;
  });

  return validCount;
}

/**
 * Validates any supported score input (Slim 3.2, JSON V2/V3, MIDI bytes, ESP32 .txt, plain text score)
 * and verifies that it normalizes into a clean, playable timeline without NaN or broken metadata.
 *
 * Can be called during file import, editor edits, or CI/CLI batch verification.
 *
 * @param {object|string|Uint8Array|ArrayBuffer} input
 * @param {object} [options]
 * @returns {{
 *   valid: boolean,
 *   format: string,
 *   errors: Array<{ path: string, message: string }>,
 *   warnings: Array<{ path: string, message: string }>,
 *   summary: object,
 *   parsedScore: object|null,
 *   normalized: object|null
 * }}
 */
export function validateScoreInput(input, options = {}) {
  const errors = [];
  const warnings = [];
  const detectedFormat = detectFormat(input, options);
  let parsedScore = null;
  let normalized = null;

  try {
    if (detectedFormat === 'midi') {
      parsedScore = midiBytesToSlim(input, { fileName: options.fileName || 'input.mid' });
    } else if (detectedFormat === 'json-text') {
      parsedScore = JSON.parse(String(input).replace(/^\uFEFF/u, ''));
    } else if (detectedFormat === 'esp32-txt') {
      parsedScore = parseEsp32SongTxtToSlim(input, { fileName: options.fileName || 'song.txt' });
    } else if (detectedFormat === 'slim-3.2' || detectedFormat === 'score-v2' || detectedFormat === 'score-v3') {
      parsedScore = input;
    } else if (detectedFormat === 'text-score') {
      parsedScore = input;
    } else {
      pushIssue(errors, 'root', `不支援的譜面格式：${detectedFormat}`);
    }
  } catch (error) {
    pushIssue(errors, 'parse', error?.message || String(error));
  }

  const resolvedFormat = parsedScore && typeof parsedScore === 'object'
    ? detectFormat(parsedScore, options)
    : detectedFormat;

  if (parsedScore && typeof parsedScore === 'object') {
    if (resolvedFormat === 'slim-3.2') {
      const schemaResult = validateSlimScoreV32(parsedScore);
      if (!schemaResult.valid) {
        schemaResult.errors.forEach((err) => {
          const message = typeof err === 'string' ? err : (err?.message || 'Slim 3.2 schema 錯誤');
          const path = typeof err === 'object' && err?.path ? err.path : 'schema';
          pushIssue(errors, path, message);
        });
      }
      const trackCount = Array.isArray(parsedScore.tracks) ? parsedScore.tracks.length : 0;
      if (trackCount > 0 && Array.isArray(parsedScore.notes)) {
        const outOfRangeTracks = new Set();
        for (const note of parsedScore.notes) {
          const trackId = Number(note?.[4] ?? 0);
          if (!Number.isInteger(trackId) || trackId < 0 || trackId >= trackCount) {
            outOfRangeTracks.add(trackId);
          }
        }
        if (outOfRangeTracks.size > 0) {
          pushIssue(warnings, 'notes', `音符參照了不存在的軌道索引：${[...outOfRangeTracks].join(', ')}`);
        }
      }
    } else if (resolvedFormat === 'score-v2') {
      if (!Array.isArray(parsedScore.tracks)) {
        pushIssue(errors, 'tracks', 'JSON V2 譜面缺少 tracks 陣列');
      }
      const bpm = Number(parsedScore.transport?.bpm);
      if (parsedScore.transport?.bpm !== undefined && (!Number.isFinite(bpm) || bpm <= 0)) {
        pushIssue(errors, 'transport.bpm', `無效的 BPM：${parsedScore.transport?.bpm}`);
      }
    }

    validateTempoMap(parsedScore.playback?.tempoMap, errors, warnings);
  }

  if (errors.length === 0 && parsedScore !== null) {
    try {
      normalized = normalizeScoreSource(parsedScore, options.playbackConfig || {});
    } catch (error) {
      pushIssue(errors, 'normalize', error?.message || String(error));
    }
  }

  let noteCount = 0;
  let restCount = 0;
  let minMidi = Infinity;
  let maxMidi = -Infinity;
  let hasPercussion = false;
  let outOf21KeyCount = 0;
  const trackIds = new Set();

  if (normalized) {
    const events = Array.isArray(normalized.events) ? normalized.events : [];
    let prevTick = -Infinity;
    let nonMonotonicCount = 0;

    events.forEach((event, index) => {
      if (event?.isRest) {
        restCount += 1;
        return;
      }
      noteCount += 1;
      trackIds.add(String(event?.trackId ?? 'main'));
      if (event?.isPercussion) {
        hasPercussion = true;
      }

      const tick = Number(event?.tick ?? event?.startTick);
      const durationTicks = Number(event?.durationTicks ?? event?.durationTick);
      const time = Number(event?.time);

      if (!Number.isFinite(tick) || tick < 0) {
        pushIssue(errors, `events[${index}].tick`, `音符起始 tick 無效：${tick}`);
      } else if (tick < prevTick) {
        nonMonotonicCount += 1;
      } else {
        prevTick = tick;
      }

      if (!Number.isFinite(durationTicks) || durationTicks <= 0) {
        pushIssue(errors, `events[${index}].durationTicks`, `音符時長無效：${durationTicks}`);
      }
      if (!Number.isFinite(time) || time < 0) {
        pushIssue(errors, `events[${index}].time`, `音符時間（秒）無效：${time}`);
      }

      const midi = Number(event?.midi);
      if (Number.isFinite(midi)) {
        if (midi < 0 || midi > 127) {
          pushIssue(errors, `events[${index}].midi`, `MIDI 音高超出 0–127：${midi}`);
        } else {
          if (midi < minMidi) minMidi = midi;
          if (midi > maxMidi) maxMidi = midi;
          if (!event?.isPercussion && (midi < 48 || midi > 83)) {
            outOf21KeyCount += 1;
          }
        }
      } else if (!event?.k && !Number.isFinite(Number(event?.frequency))) {
        pushIssue(errors, `events[${index}]`, '音符同時缺少 midi、frequency 與 key 欄位');
      }

      const freq = event?.frequency;
      if (freq !== null && freq !== undefined && (!Number.isFinite(Number(freq)) || Number(freq) <= 0)) {
        pushIssue(errors, `events[${index}].frequency`, `音符頻率無效：${freq}`);
      }
    });

    if (nonMonotonicCount > 0) {
      pushIssue(warnings, 'events', `發現 ${nonMonotonicCount} 個事件 tick 未嚴格遞增（播放時將自動排序）`);
    }

    if (noteCount === 0) {
      pushIssue(errors, 'events', '解析後沒有任何可播放的音符事件');
    }

    if (!Number.isFinite(Number(normalized.maxTime)) || Number(normalized.maxTime) <= 0) {
      pushIssue(errors, 'maxTime', `曲目總時長無效：${normalized.maxTime}`);
    }
  }

  const title = (typeof parsedScore === 'object' && parsedScore?.meta?.title)
    || options.title
    || options.fileName
    || 'Untitled Score';

  return {
    valid: errors.length === 0,
    format: detectedFormat === 'midi' || detectedFormat === 'esp32-txt' ? detectedFormat : resolvedFormat,
    errors,
    warnings,
    summary: {
      title,
      noteCount,
      restCount,
      trackCount: trackIds.size,
      durationSec: Number.isFinite(Number(normalized?.maxTime))
        ? Number(Number(normalized.maxTime).toFixed(3))
        : 0,
      bpm: normalized?.playback?.bpm ?? null,
      resolution: normalized?.playback?.resolution ?? null,
      minMidi: Number.isFinite(minMidi) ? minMidi : null,
      maxMidi: Number.isFinite(maxMidi) ? maxMidi : null,
      outOf21KeyCount,
      hasPercussion,
      tempoChanges: Array.isArray(normalized?.playback?.tempoMap)
        ? normalized.playback.tempoMap.length
        : 0,
    },
    parsedScore: errors.length === 0 ? parsedScore : null,
    normalized: errors.length === 0 ? normalized : null,
  };
}
