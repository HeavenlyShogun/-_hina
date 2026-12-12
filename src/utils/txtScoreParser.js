import { DEFAULT_SCORE_PARAMS } from '../constants/music.js';

const DEFAULT_TXT_PPQ = 480;
const DEFAULT_TXT_BPM = 120;
const DEFAULT_TXT_VELOCITY = 0.85;

// Matches ESP32 SD card lines like:
//   60,350,60
//   60+64+67,480,20
//   0,250,0
//   D:36+42,120,30
//   36+67+D:38,495,5
const ESP32_DATA_LINE_PATTERN = /^\s*(?<spec>(?:D:)?\d+(?:\+(?:D:)?\d+)*)\s*,\s*(?<dur>\d+(?:\.\d+)?)\s*,\s*(?<gap>\d+(?:\.\d+)?)\s*(?:#.*)?$/iu;
const ESP32_HEADER_TITLE_PATTERN = /^\s*#\s*(?:title|song|曲名|範例曲譜\s*\d*)\s*[:：]\s*(.+)$/iu;
const ESP32_HEADER_BPM_PATTERN = /^\s*#\s*(?:bpm|tempo)\s*[:=：]\s*(\d+(?:\.\d+)?)/iu;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function stripExtension(fileName) {
  return String(fileName || 'TXT Score').replace(/\.[^.]+$/u, '') || 'TXT Score';
}

function msToTicks(ms, bpm, ppq) {
  const safeMs = Math.max(0, Number(ms) || 0);
  const safeBpm = Math.max(1, Number(bpm) || DEFAULT_TXT_BPM);
  const safePpq = Math.max(1, Number(ppq) || DEFAULT_TXT_PPQ);
  return Math.round((safeMs / 1000) * (safeBpm / 60) * safePpq);
}

/**
 * Checks whether a text payload follows the ESP32 `NOTE[+NOTE...],DUR_MS,GAP_MS` format.
 *
 * @param {string} text
 * @returns {boolean}
 */
export function isEsp32SongTxt(text) {
  if (typeof text !== 'string') return false;
  const lines = text.replace(/^\uFEFF/u, '').split(/\r?\n/u);
  let dataCount = 0;
  let nonEmptyNonCommentCount = 0;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) {
      continue;
    }
    nonEmptyNonCommentCount += 1;
    if (ESP32_DATA_LINE_PATTERN.test(trimmed)) {
      dataCount += 1;
    }
  }

  return dataCount > 0 && dataCount >= Math.ceil(nonEmptyNonCommentCount * 0.7);
}

/**
 * Parses an ESP32 SD-card `.txt` song file (`NOTE1+NOTE2,DUR_MS,GAP_MS`) into a
 * full-range Slim 3.2 score JSON preserving all octaves, accidentals, chords, and timing.
 *
 * @param {string} text
 * @param {object} [options]
 * @returns {object}
 */
export function parseEsp32SongTxtToSlim(text, options = {}) {
  const cleanText = String(text ?? '').replace(/^\uFEFF/u, '');
  const lines = cleanText.split(/\r?\n/u);
  const ppq = Math.max(1, Math.round(Number(options.resolution) || DEFAULT_TXT_PPQ));

  let headerTitle = '';
  let headerBpm = null;
  const parsedSteps = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    if (trimmed.startsWith('#')) {
      const titleMatch = ESP32_HEADER_TITLE_PATTERN.exec(trimmed);
      if (titleMatch && !headerTitle) {
        headerTitle = titleMatch[1].trim();
      }
      const bpmMatch = ESP32_HEADER_BPM_PATTERN.exec(trimmed);
      if (bpmMatch && !headerBpm) {
        const parsedBpm = Number(bpmMatch[1]);
        if (Number.isFinite(parsedBpm) && parsedBpm >= 20 && parsedBpm <= 360) {
          headerBpm = parsedBpm;
        }
      }
      continue;
    }

    if (trimmed.startsWith('//')) continue;

    const match = ESP32_DATA_LINE_PATTERN.exec(trimmed);
    if (!match) continue;

    const rawTokens = match.groups.spec.split('+').map((item) => item.trim()).filter(Boolean);
    const lineStartsWithDrum = /^D:/iu.test(rawTokens[0] || '');
    const melodyMidis = [];
    const drumMidis = [];

    for (const token of rawTokens) {
      const hasDrumPrefix = /^D:/iu.test(token);
      const midi = Math.round(Number(hasDrumPrefix ? token.slice(2) : token));
      if (!Number.isFinite(midi) || midi < 0 || midi > 127) continue;
      if (midi === 0) continue;
      if (hasDrumPrefix || lineStartsWithDrum) {
        drumMidis.push(midi);
      } else {
        melodyMidis.push(midi);
      }
    }

    const durMs = Math.max(0, Number(match.groups.dur) || 0);
    const gapMs = Math.max(0, Number(match.groups.gap) || 0);

    parsedSteps.push({
      melodyMidis,
      drumMidis,
      durMs,
      gapMs,
    });
  }

  const bpm = Number(options.bpm) > 0
    ? Number(options.bpm)
    : (headerBpm || DEFAULT_TXT_BPM);

  const melodyNotes = [];
  const drumNotes = [];
  let cursorMs = 0;

  for (const step of parsedSteps) {
    const startTick = msToTicks(cursorMs, bpm, ppq);
    const durationTicks = Math.max(1, msToTicks(Math.max(step.durMs, 20), bpm, ppq));

    if (step.durMs > 0) {
      for (const midi of step.melodyMidis) {
        melodyNotes.push([startTick, durationTicks, clamp(midi, 0, 127), DEFAULT_TXT_VELOCITY, 0]);
      }
      for (const midi of step.drumMidis) {
        drumNotes.push([startTick, durationTicks, clamp(midi, 0, 127), DEFAULT_TXT_VELOCITY, 1]);
      }
    }

    cursorMs += step.durMs + step.gapMs;
  }

  if (melodyNotes.length === 0 && drumNotes.length === 0) {
    throw new Error('ESP32 .txt 檔案中沒有可播放的音符資料（格式應為 MIDI,持續ms,間隔ms）。');
  }

  const tracks = [['ESP32 Melody', 0, 'Acoustic Grand Piano', 0, 'melody', 0]];
  let allNotes = melodyNotes;

  if (drumNotes.length > 0) {
    if (melodyNotes.length === 0) {
      tracks.length = 0;
      tracks.push(['ESP32 Drums', 9, 'Standard Drum Kit', 0, 'drums', 0]);
      allNotes = drumNotes.map((entry) => [entry[0], entry[1], entry[2], entry[3], 0]);
    } else {
      tracks.push(['ESP32 Drums', 9, 'Standard Drum Kit', 0, 'drums', 1]);
      allNotes = [...melodyNotes, ...drumNotes];
    }
  }

  allNotes.sort((a, b) => a[0] - b[0] || a[4] - b[4] || a[2] - b[2]);

  const title = options.title || headerTitle || stripExtension(options.fileName || 'ESP32 Song');

  return {
    version: '3.2-ultra-slim',
    columns: ['startTick', 'durationTicks', 'note', 'velocity', 'trackId'],
    meta: {
      title,
      displayTitle: title,
      sourceType: 'txt',
      originalFormat: 'esp32-txt',
      storageFormat: 'hina-slim-score@3.2',
      fileName: options.fileName || `${title}.txt`,
    },
    transport: {
      bpm,
      timeSigNum: Number(options.timeSigNum) || DEFAULT_SCORE_PARAMS.timeSigNum,
      timeSigDen: Number(options.timeSigDen) || DEFAULT_SCORE_PARAMS.timeSigDen,
      resolution: ppq,
    },
    playback: {
      tone: options.tone ?? DEFAULT_SCORE_PARAMS.tone,
      globalKeyOffset: Number(options.globalKeyOffset) || 0,
      scaleMode: options.scaleMode ?? DEFAULT_SCORE_PARAMS.scaleMode,
      reverb: options.reverb ?? DEFAULT_SCORE_PARAMS.reverb,
      accidentals: options.accidentals ?? {},
      fixedPitch: true,
      tempoMap: [{ startTick: 0, bpm }],
    },
    tracks,
    notes: allNotes,
  };
}
