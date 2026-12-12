import { useCallback, useEffect, useRef, useState } from 'react';
import { buildEsp32SongFilename, downloadEsp32SongTxt } from '../utils/esp32SongExporter';
import { buildRecordedSlimScore, resolveRecordedMidi } from '../utils/performanceRecorder';
import { scoreJsonToMidiBytes } from '../utils/scoreToMidi';

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1200);
}

function sanitizeFilenameStem(title) {
  const cleaned = String(title || 'recording')
    .replace(/[\\/:*?"<>|\r\n]+/gu, '_')
    .replace(/\s+/gu, '_')
    .replace(/^_+|_+$/gu, '')
    .slice(0, 64);
  return cleaned || 'recording';
}

export function usePerformanceRecorder({
  bpm = 120,
  timeSigNum = 4,
  timeSigDen = 4,
  audioConfig = {},
  accidentals = {},
  onLoadRecordedScore,
  showToast,
} = {}) {
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [noteCount, setNoteCount] = useState(0);
  const [recordedScore, setRecordedScore] = useState(null);

  const isRecordingRef = useRef(false);
  const startTimeRef = useRef(0);
  const completedNotesRef = useRef([]);
  const activeNotesRef = useRef(new Map());
  const timerRef = useRef(null);
  const latestOptionsRef = useRef({ bpm, timeSigNum, timeSigDen, audioConfig, accidentals });

  useEffect(() => {
    latestOptionsRef.current = { bpm, timeSigNum, timeSigDen, audioConfig, accidentals };
  }, [accidentals, audioConfig, bpm, timeSigDen, timeSigNum]);

  useEffect(() => () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const startRecording = useCallback(() => {
    if (isRecordingRef.current) return;
    completedNotesRef.current = [];
    activeNotesRef.current.clear();
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    startTimeRef.current = now;
    isRecordingRef.current = true;
    setRecordedScore(null);
    setNoteCount(0);
    setElapsedMs(0);
    setIsRecording(true);

    if (timerRef.current) {
      window.clearInterval(timerRef.current);
    }
    timerRef.current = window.setInterval(() => {
      if (!isRecordingRef.current) return;
      const current = typeof performance !== 'undefined' ? performance.now() : Date.now();
      setElapsedMs(Math.max(0, current - startTimeRef.current));
    }, 100);
  }, []);

  const stopRecording = useCallback(() => {
    if (!isRecordingRef.current) return null;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const stopOffsetMs = Math.max(0, now - startTimeRef.current);
    isRecordingRef.current = false;
    setIsRecording(false);
    setElapsedMs(stopOffsetMs);

    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }

    // Close any still-held notes at stop timestamp
    activeNotesRef.current.forEach((pendingNote) => {
      completedNotesRef.current.push({
        ...pendingNote,
        endMs: Math.max(pendingNote.startMs + 60, stopOffsetMs),
      });
    });
    activeNotesRef.current.clear();

    if (completedNotesRef.current.length === 0) {
      showToast?.('尚未錄到音符，請在錄製期間彈奏琴鍵或外接 MIDI 鍵盤。', 'info');
      return null;
    }

    try {
      const currentOpts = latestOptionsRef.current;
      const slimScore = buildRecordedSlimScore(completedNotesRef.current, {
        bpm: currentOpts.bpm,
        timeSigNum: currentOpts.timeSigNum,
        timeSigDen: currentOpts.timeSigDen,
        tone: currentOpts.audioConfig?.tone,
        scaleMode: currentOpts.audioConfig?.scaleMode,
        reverb: currentOpts.audioConfig?.reverb,
      });
      setRecordedScore(slimScore);
      setNoteCount(slimScore.notes.length);
      showToast?.(`錄製完成：已捕捉 ${slimScore.notes.length} 個音符，可直接試聽或匯出 MIDI / TXT / JSON`, 'success');
      return slimScore;
    } catch (error) {
      showToast?.(error?.message || '錄製整理失敗', 'error');
      return null;
    }
  }, [showToast]);

  const clearRecording = useCallback(() => {
    if (isRecordingRef.current) {
      isRecordingRef.current = false;
      setIsRecording(false);
      if (timerRef.current) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
    }
    completedNotesRef.current = [];
    activeNotesRef.current.clear();
    setRecordedScore(null);
    setNoteCount(0);
    setElapsedMs(0);
  }, []);

  const captureNoteOn = useCallback((keyK, meta = {}) => {
    if (!isRecordingRef.current) return;
    const currentOpts = latestOptionsRef.current;
    const globalOffset = Number(currentOpts.audioConfig?.globalKeyOffset || 0);
    const resolvedMidi = Number.isFinite(Number(meta?.midi))
      ? Math.max(0, Math.min(127, Math.round(Number(meta.midi) + globalOffset)))
      : resolveRecordedMidi({
        midi: meta?.midi,
        frequency: meta?.frequency,
        key: keyK,
        globalKeyOffset: globalOffset,
        accidentals: currentOpts.accidentals,
      });

    if (resolvedMidi === null) return;

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const startMs = Math.max(0, now - startTimeRef.current);
    const voiceKey = String(meta?.voiceId || keyK || `midi-${resolvedMidi}`);

    // If same voice re-triggered before release, close previous cleanly
    const existing = activeNotesRef.current.get(voiceKey);
    if (existing) {
      completedNotesRef.current.push({
        ...existing,
        endMs: Math.max(existing.startMs + 45, startMs),
      });
    }

    const velocity = Number.isFinite(Number(meta?.velocity)) ? Number(meta.velocity) : 0.85;
    activeNotesRef.current.set(voiceKey, {
      midi: resolvedMidi,
      key: keyK ?? null,
      startMs,
      velocity,
    });
    setNoteCount(completedNotesRef.current.length + activeNotesRef.current.size);
  }, []);

  const captureNoteOff = useCallback((keyK, meta = {}) => {
    if (!isRecordingRef.current) return;
    const voiceKey = String(meta?.voiceId || keyK || '');
    const active = activeNotesRef.current.get(voiceKey);
    if (!active) return;

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const endMs = Math.max(active.startMs + 45, now - startTimeRef.current);
    activeNotesRef.current.delete(voiceKey);
    completedNotesRef.current.push({
      ...active,
      endMs,
    });
  }, []);

  const loadRecordedIntoPlayer = useCallback(() => {
    if (!recordedScore) return;
    onLoadRecordedScore?.(recordedScore);
  }, [onLoadRecordedScore, recordedScore]);

  const exportRecorded = useCallback((format) => {
    if (!recordedScore) return;
    const title = recordedScore.meta?.displayTitle || recordedScore.meta?.title || '即興錄製';
    const stem = sanitizeFilenameStem(title);

    try {
      if (format === 'midi') {
        const bytes = scoreJsonToMidiBytes(recordedScore, {
          title,
          bpm: recordedScore.transport?.bpm ?? bpm,
          timeSigNum: recordedScore.transport?.timeSigNum ?? timeSigNum,
          timeSigDen: recordedScore.transport?.timeSigDen ?? timeSigDen,
        });
        triggerDownload(new Blob([bytes], { type: 'audio/midi' }), `${stem}.mid`);
        showToast?.(`已匯出錄音 MIDI：${stem}.mid`, 'success');
        return;
      }

      if (format === 'txt') {
        const filename = buildEsp32SongFilename(title, stem);
        downloadEsp32SongTxt(recordedScore, {
          title,
          bpm: recordedScore.transport?.bpm ?? bpm,
          timeSigNum: recordedScore.transport?.timeSigNum ?? timeSigNum,
          timeSigDen: recordedScore.transport?.timeSigDen ?? timeSigDen,
          polyphonic: true,
          snapToLyre21: false,
          filename,
        });
        showToast?.(`已匯出錄音 ESP32 TXT：${filename}`, 'success');
        return;
      }

      if (format === 'json') {
        const json = JSON.stringify(recordedScore, null, 2);
        triggerDownload(new Blob([json], { type: 'application/json;charset=utf-8' }), `${stem}.json`);
        showToast?.(`已匯出錄音譜面 JSON：${stem}.json`, 'success');
      }
    } catch (error) {
      console.error('Export recorded score failed:', error);
      showToast?.(error?.message || '錄音匯出失敗', 'error');
    }
  }, [bpm, recordedScore, showToast, timeSigDen, timeSigNum]);

  return {
    isRecording,
    elapsedMs,
    noteCount,
    recordedScore,
    startRecording,
    stopRecording,
    clearRecording,
    captureNoteOn,
    captureNoteOff,
    loadRecordedIntoPlayer,
    exportRecorded,
  };
}
