import React, { memo, useCallback, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckSquare,
  ChevronRight,
  Cpu,
  Download,
  FileJson,
  FileUp,
  Layers,
  Music2,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Trash2,
  UploadCloud,
  Wand2,
} from 'lucide-react';
import { KEY_OPTIONS } from '../constants/music';
import { usePlayback } from '../contexts/PlaybackContext';
import { buildEsp32SongFilename, downloadEsp32SongTxt } from '../utils/esp32SongExporter';
import { parseMidiToSlim } from '../utils/midiToSlim';
import { convertMusicXmlToSlim, mergeSlimScores } from '../utils/musicXmlToSlim';
import { naturalCompareByName, readMusicXmlFile } from '../utils/musicXmlArchive';
import { convertTxtScoreToSlim } from '../utils/score';
import { scoreJsonToMidiBytes } from '../utils/scoreToMidi';
import { validateScoreInput } from '../utils/scoreValidator';

const LARGE_FILE_WARNING_BYTES = 5 * 1024 * 1024;
const SUPPORTED_ACCEPT = [
  '.mid',
  '.midi',
  '.json',
  '.txt',
  '.musicxml',
  '.xml',
  '.mxl',
  'audio/midi',
  'application/json',
  'text/plain',
  'application/vnd.recordare.musicxml',
  'application/vnd.recordare.musicxml+xml',
].join(',');

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.ceil(bytes / 1024)} KB`;
}

function getFileExtension(file) {
  const name = String(file?.name || '').toLowerCase();
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot) : '';
}

function isMidiFile(file) {
  const ext = getFileExtension(file);
  return ext === '.mid' || ext === '.midi';
}

function isJsonFile(file) {
  return getFileExtension(file) === '.json';
}

function isMusicXmlFile(file) {
  const ext = getFileExtension(file);
  return ext === '.musicxml' || ext === '.xml' || ext === '.mxl';
}

function isTxtFile(file) {
  return getFileExtension(file) === '.txt';
}

function getFileTitle(filename) {
  return String(filename || 'Imported Score').replace(/\.[^/.]+$/, '');
}

function sanitizeExportStem(title, fallback = 'score') {
  const withoutControls = Array.from(String(title || '').trim())
    .filter((ch) => ch.charCodeAt(0) >= 32)
    .join('');
  const cleaned = withoutControls
    .replace(/\.(mid|midi|json|txt)$/iu, '')
    .replace(/[<>:"/\\|?*]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || fallback;
}

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function countScoreNotes(payload) {
  if (!payload || typeof payload !== 'object') return 0;
  if (payload.version === '3.2-ultra-slim' && Array.isArray(payload.notes)) {
    return payload.notes.length;
  }
  if (Array.isArray(payload.tracks)) {
    return payload.tracks.reduce(
      (sum, track) => sum + (Array.isArray(track?.events) ? track.events.length : 0),
      0,
    );
  }
  if (Array.isArray(payload.notes)) return payload.notes.length;
  return 0;
}

function countScoreTracks(payload) {
  if (!payload || typeof payload !== 'object') return 0;
  if (Array.isArray(payload.tracks)) return payload.tracks.length;
  if (Array.isArray(payload.events)) {
    return new Set(payload.events.map((event) => String(event?.trackId ?? '0'))).size;
  }
  return 0;
}

function formatKeySummary(offset) {
  const matched = KEY_OPTIONS.find((option) => option.offset === Number(offset));
  return matched?.displayName ?? matched?.name ?? 'C';
}

function createBatchItemId(name) {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${String(name || 'score')}`;
}

const ImportExportHub = memo(({
  score,
  scoreTitle,
  bpm,
  timeSigNum,
  timeSigDen,
  audioConfig,
  accidentals,
  performanceMode = 'solo',
  user = null,
  cloudStatus = 'signed-out',
  showToast,
  onLoadLocalScore,
  onBatchUpload,
  localScoreCount = 0,
  uploadProgress = null,
  onUploadAllLocalScores,
  convertedResults = [],
  onConvertedResultsChange,
  onExport,
  onDownloadEsp32SongTxt,
  onGoToStage,
  onPanelPointerDown,
}) => {
  const fileInputRef = useRef(null);
  const { isPlaying, onTogglePlay } = usePlayback();
  const [isImporting, setIsImporting] = useState(false);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [isBatchUploading, setIsBatchUploading] = useState(false);
  const [isBatchExporting, setIsBatchExporting] = useState(false);
  const [esp32Polyphonic, setEsp32Polyphonic] = useState(true);
  const [esp32IncludePercussion, setEsp32IncludePercussion] = useState(false);
  const [mergeMusicXmlBatch, setMergeMusicXmlBatch] = useState(false);
  const [gridSize, setGridSize] = useState(null);
  const [batchProgress, setBatchProgress] = useState(null);
  const [batchErrors, setBatchErrors] = useState([]);
  const [selectedIds, setSelectedIds] = useState([]);
  const [batchCustomNames, setBatchCustomNames] = useState({});
  const [customExportDraft, setCustomExportDraft] = useState(null);
  const [esp32BootOverride, setEsp32BootOverride] = useState(null);
  const [pendingLargeFilePrompt, setPendingLargeFilePrompt] = useState(null);
  const [lastImportedSummary, setLastImportedSummary] = useState(null);

  const isSignedIn = Boolean(user && !user.isAnonymous && cloudStatus === 'ready');

  const currentStats = useMemo(() => ({
    tracks: countScoreTracks(score),
    notes: countScoreNotes(score),
    keyLabel: formatKeySummary(audioConfig?.globalKeyOffset),
  }), [audioConfig?.globalKeyOffset, score]);

  const defaultExportBaseName = useMemo(
    () => String(scoreTitle || score?.meta?.displayTitle || score?.meta?.title || '').trim(),
    [score?.meta?.displayTitle, score?.meta?.title, scoreTitle],
  );

  const isCustomExportName = customExportDraft !== null
    && customExportDraft.baseTitle === defaultExportBaseName;
  const exportFilenameInput = isCustomExportName
    ? customExportDraft.value
    : defaultExportBaseName;
  const esp32AsBoot = esp32BootOverride !== null
    && esp32BootOverride.baseTitle === defaultExportBaseName
    ? esp32BootOverride.enabled
    : false;

  const effectiveExportStem = useMemo(
    () => sanitizeExportStem(exportFilenameInput || defaultExportBaseName, 'score'),
    [defaultExportBaseName, exportFilenameInput],
  );

  const midiFilenamePreview = `${effectiveExportStem}.mid`;
  const jsonFilenamePreview = `${effectiveExportStem}.json`;
  const esp32FilenamePreview = useMemo(
    () => (
      esp32AsBoot
        ? 'boot.txt'
        : buildEsp32SongFilename(exportFilenameInput || defaultExportBaseName, 'song')
    ),
    [defaultExportBaseName, esp32AsBoot, exportFilenameInput],
  );

  const normalizedResults = useMemo(() => (
    convertedResults.map((item, index) => ({
      ...item,
      _batchKey: item.id ?? `${item.file?.name ?? 'score'}-${index}`,
    }))
  ), [convertedResults]);

  const effectiveSelectedSet = useMemo(() => {
    const validKeys = new Set(normalizedResults.map((item) => item._batchKey));
    return new Set(selectedIds.filter((id) => validKeys.has(id)));
  }, [normalizedResults, selectedIds]);

  const selectedItems = useMemo(() => {
    if (effectiveSelectedSet.size === 0) return normalizedResults;
    return normalizedResults.filter((item) => effectiveSelectedSet.has(item._batchKey));
  }, [effectiveSelectedSet, normalizedResults]);

  const allSelected = normalizedResults.length > 0 && effectiveSelectedSet.size === normalizedResults.length;

  const confirmLargeFile = useCallback((file) => {
    if (!file || file.size <= LARGE_FILE_WARNING_BYTES) {
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      setPendingLargeFilePrompt({
        fileName: file.name,
        sizeLabel: formatBytes(file.size),
        resolve,
      });
    });
  }, []);

  const resolveLargeFilePrompt = useCallback((accepted) => {
    setPendingLargeFilePrompt((current) => {
      current?.resolve?.(Boolean(accepted));
      return null;
    });
  }, []);

  const processSingleMidi = useCallback(async (file, shouldLoadNow) => {
    if (!(await confirmLargeFile(file))) return null;
    const payload = await parseMidiToSlim(file, {
      bpm,
      timeSigNum,
      timeSigDen,
      tone: audioConfig?.tone,
      globalKeyOffset: audioConfig?.globalKeyOffset,
      reverb: audioConfig?.reverb,
      scaleMode: audioConfig?.scaleMode,
      accidentals,
    });
    if (shouldLoadNow) {
      onLoadLocalScore?.(payload, gridSize ? { gridSize } : undefined);
    }
    const title = payload?.meta?.displayTitle || payload?.meta?.title || getFileTitle(file.name);
    return {
      id: createBatchItemId(file.name),
      file,
      payload,
      sourceType: 'MIDI',
      title,
      notes: countScoreNotes(payload),
      tracks: countScoreTracks(payload),
      bpm: payload?.transport?.bpm ?? bpm,
    };
  }, [
    accidentals,
    audioConfig?.globalKeyOffset,
    audioConfig?.reverb,
    audioConfig?.scaleMode,
    audioConfig?.tone,
    bpm,
    confirmLargeFile,
    gridSize,
    onLoadLocalScore,
    timeSigDen,
    timeSigNum,
  ]);

  const processSingleJson = useCallback(async (file, shouldLoadNow) => {
    if (!(await confirmLargeFile(file))) return null;
    const raw = await file.text();
    if (!raw.trim()) {
      throw new Error(`${file.name} 是空的 JSON 檔案。`);
    }
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch {
      throw new Error(`${file.name} 的 JSON 格式無法解析。`);
    }
    if (!payload || typeof payload !== 'object') {
      throw new Error(`${file.name} 不是有效的譜面物件。`);
    }
    const title = payload?.meta?.displayTitle || payload?.meta?.title || getFileTitle(file.name);
    const enrichedPayload = {
      ...payload,
      meta: {
        ...(payload.meta ?? {}),
        title: payload?.meta?.title || title,
        displayTitle: payload?.meta?.displayTitle || title,
      },
    };
    const validation = validateScoreInput(enrichedPayload, { sourceName: file.name });
    if (!validation.valid) {
      throw new Error(`${file.name} 譜面驗證未通過：${validation.errors[0]?.message || '格式異常'}`);
    }
    if (shouldLoadNow) {
      onLoadLocalScore?.(enrichedPayload, gridSize ? { gridSize } : undefined);
    }
    return {
      id: createBatchItemId(file.name),
      file,
      payload: enrichedPayload,
      sourceType: 'JSON',
      title,
      notes: countScoreNotes(enrichedPayload),
      tracks: countScoreTracks(enrichedPayload),
      bpm: enrichedPayload?.transport?.bpm ?? bpm,
      warnings: validation.warnings,
    };
  }, [bpm, confirmLargeFile, gridSize, onLoadLocalScore]);

  const processSingleTxt = useCallback(async (file, shouldLoadNow) => {
    if (!(await confirmLargeFile(file))) return null;
    const raw = await file.text();
    if (!raw.trim()) {
      throw new Error(`${file.name} 是空的文字譜檔案。`);
    }
    const validation = validateScoreInput(raw, { sourceName: file.name, bpm });
    if (!validation.valid) {
      throw new Error(`${file.name} 無法解析：${validation.errors[0]?.message || '未找到可播放音符'}`);
    }
    const payload = convertTxtScoreToSlim(raw, {
      title: getFileTitle(file.name),
      fileName: file.name,
      bpm,
      timeSigNum,
      timeSigDen,
      tone: audioConfig?.tone,
      globalKeyOffset: audioConfig?.globalKeyOffset,
      reverb: audioConfig?.reverb,
      scaleMode: audioConfig?.scaleMode,
      accidentals,
    });
    if (shouldLoadNow) {
      onLoadLocalScore?.(payload, gridSize ? { gridSize } : undefined);
    }
    const title = payload?.meta?.displayTitle || payload?.meta?.title || getFileTitle(file.name);
    const detectedFormat = payload?.meta?.originalFormat === 'esp32-txt' ? 'ESP32 TXT' : 'TXT 簡譜';
    return {
      id: createBatchItemId(file.name),
      file,
      payload,
      sourceType: detectedFormat,
      title,
      notes: countScoreNotes(payload),
      tracks: countScoreTracks(payload),
      bpm: payload?.transport?.bpm ?? bpm,
      warnings: validation.warnings,
    };
  }, [
    accidentals,
    audioConfig?.globalKeyOffset,
    audioConfig?.reverb,
    audioConfig?.scaleMode,
    audioConfig?.tone,
    bpm,
    confirmLargeFile,
    gridSize,
    onLoadLocalScore,
    timeSigDen,
    timeSigNum,
  ]);

  const processSingleMusicXml = useCallback(async (file, shouldLoadNow) => {
    if (!(await confirmLargeFile(file))) return null;
    const { xmlText, extractedFileName, sourceType } = await readMusicXmlFile(file);
    const payload = convertMusicXmlToSlim(xmlText, {
      fileName: extractedFileName || file.name,
      originalFormat: sourceType,
      bpm,
      timeSigNum,
      timeSigDen,
      tone: audioConfig?.tone,
      globalKeyOffset: audioConfig?.globalKeyOffset,
      reverb: audioConfig?.reverb,
      scaleMode: audioConfig?.scaleMode,
      accidentals,
      articulationRatio: 0.9,
    });
    if (shouldLoadNow) {
      onLoadLocalScore?.(payload, gridSize ? { gridSize } : undefined);
    }
    const title = payload?.meta?.displayTitle || payload?.meta?.title || getFileTitle(file.name);
    return {
      id: createBatchItemId(file.name),
      file,
      payload,
      sourceType,
      title,
      notes: countScoreNotes(payload),
      tracks: countScoreTracks(payload),
      bpm: payload?.transport?.bpm ?? bpm,
    };
  }, [
    accidentals,
    audioConfig?.globalKeyOffset,
    audioConfig?.reverb,
    audioConfig?.scaleMode,
    audioConfig?.tone,
    bpm,
    confirmLargeFile,
    gridSize,
    onLoadLocalScore,
    timeSigDen,
    timeSigNum,
  ]);

  const processMergedMusicXml = useCallback(async (files, shouldLoadNow) => {
    const orderedFiles = [...files].sort(naturalCompareByName);
    for (const file of orderedFiles) {
      if (!(await confirmLargeFile(file))) return null;
    }
    const convertedScores = [];
    for (const file of orderedFiles) {
      const { xmlText, extractedFileName, sourceType } = await readMusicXmlFile(file);
      convertedScores.push(convertMusicXmlToSlim(xmlText, {
        fileName: extractedFileName || file.name,
        originalFormat: sourceType,
        bpm,
        timeSigNum,
        timeSigDen,
        tone: audioConfig?.tone,
        globalKeyOffset: audioConfig?.globalKeyOffset,
        reverb: audioConfig?.reverb,
        scaleMode: audioConfig?.scaleMode,
        accidentals,
        articulationRatio: 0.9,
      }));
    }
    const title = String(scoreTitle || '').trim() || `combined_${orderedFiles.length}_musicxml`;
    const payload = mergeSlimScores(convertedScores, {
      title,
      fileName: `${title.replace(/[^\w-]+/g, '-').toLowerCase() || 'combined'}-slim.json`,
      bpm,
      timeSigNum,
      timeSigDen,
    });
    if (shouldLoadNow) {
      onLoadLocalScore?.(payload, gridSize ? { gridSize } : undefined);
    }
    return {
      id: createBatchItemId(title),
      file: {
        name: `${orderedFiles[0].name} ~ ${orderedFiles[orderedFiles.length - 1].name}`,
        size: orderedFiles.reduce((total, file) => total + (file.size || 0), 0),
      },
      payload,
      sourceType: 'MusicXML 合併',
      title,
      notes: countScoreNotes(payload),
      tracks: countScoreTracks(payload),
      bpm: payload?.transport?.bpm ?? bpm,
    };
  }, [
    accidentals,
    audioConfig?.globalKeyOffset,
    audioConfig?.reverb,
    audioConfig?.scaleMode,
    audioConfig?.tone,
    bpm,
    confirmLargeFile,
    gridSize,
    onLoadLocalScore,
    scoreTitle,
    timeSigDen,
    timeSigNum,
  ]);

  const importFiles = useCallback(async (rawFiles) => {
    const files = Array.from(rawFiles || []);
    if (!files.length) return;

    const midiFiles = files.filter(isMidiFile);
    const jsonFiles = files.filter(isJsonFile);
    const txtFiles = files.filter(isTxtFile);
    const musicXmlFiles = files.filter(isMusicXmlFile);
    const supportedCount = midiFiles.length + jsonFiles.length + txtFiles.length + musicXmlFiles.length;
    const unsupportedFiles = files.filter(
      (file) => !isMidiFile(file) && !isJsonFile(file) && !isTxtFile(file) && !isMusicXmlFile(file),
    );

    if (unsupportedFiles.length > 0) {
      showToast?.(`已略過 ${unsupportedFiles.length} 個不支援的檔案（支援 .mid、.midi、.txt、.json、.musicxml、.mxl）`, 'error');
    }
    if (supportedCount === 0) return;

    setIsImporting(true);
    setBatchErrors([]);
    const results = [];
    const failed = [];
    const shouldMergeMusicXml = mergeMusicXmlBatch && musicXmlFiles.length > 1;
    const totalJobs = midiFiles.length + jsonFiles.length + txtFiles.length + (shouldMergeMusicXml ? 1 : musicXmlFiles.length);
    const loadImmediately = totalJobs === 1;
    let completed = 0;

    const advanceProgress = (label) => {
      setBatchProgress({
        completed,
        total: totalJobs,
        currentName: label,
      });
    };

    try {
      for (const file of midiFiles) {
        advanceProgress(file.name);
        try {
          const res = await processSingleMidi(file, loadImmediately);
          if (res) results.push(res);
        } catch (error) {
          console.error('MIDI import failed:', file.name, error);
          failed.push({ name: file.name, reason: error?.message || 'MIDI 解析失敗' });
        }
        completed += 1;
        advanceProgress(file.name);
      }

      for (const file of jsonFiles) {
        advanceProgress(file.name);
        try {
          const res = await processSingleJson(file, loadImmediately);
          if (res) results.push(res);
        } catch (error) {
          console.error('JSON import failed:', file.name, error);
          failed.push({ name: file.name, reason: error?.message || 'JSON 解析失敗' });
        }
        completed += 1;
        advanceProgress(file.name);
      }

      for (const file of txtFiles) {
        advanceProgress(file.name);
        try {
          const res = await processSingleTxt(file, loadImmediately);
          if (res) results.push(res);
        } catch (error) {
          console.error('TXT import failed:', file.name, error);
          failed.push({ name: file.name, reason: error?.message || 'TXT 譜面解析失敗' });
        }
        completed += 1;
        advanceProgress(file.name);
      }

      if (shouldMergeMusicXml) {
        advanceProgress(`合併 ${musicXmlFiles.length} 份 MusicXML/MXL`);
        try {
          const res = await processMergedMusicXml(musicXmlFiles, loadImmediately);
          if (res) results.push(res);
        } catch (error) {
          console.error('Merged MusicXML import failed:', error);
          failed.push({ name: `${musicXmlFiles.length} 份 MusicXML 合併`, reason: error?.message || 'MusicXML 合併失敗' });
        }
        completed += 1;
        advanceProgress('合併完成');
      } else {
        for (const file of musicXmlFiles) {
          advanceProgress(file.name);
          try {
            const res = await processSingleMusicXml(file, loadImmediately);
            if (res) results.push(res);
          } catch (error) {
            console.error('MusicXML import failed:', file.name, error);
            failed.push({ name: file.name, reason: error?.message || 'MusicXML 解析失敗' });
          }
          completed += 1;
          advanceProgress(file.name);
        }
      }

      if (failed.length > 0) {
        setBatchErrors(failed);
      }

      if (results.length > 0) {
        onConvertedResultsChange?.((prev) => [...prev, ...results]);
        setSelectedIds((prev) => [...new Set([...prev, ...results.map((item) => item.id)])]);
        if (loadImmediately && results[0]) {
          setLastImportedSummary(results[0]);
          showToast?.(`已轉換並載入：${results[0].title}`, 'success');
        } else if (failed.length > 0) {
          showToast?.(`批量轉換完成：成功 ${results.length} 份、失敗 ${failed.length} 份`, 'error');
        } else {
          showToast?.(`批量轉換完成：已轉換 ${results.length} 份譜面`, 'success');
        }
      } else if (failed.length > 0) {
        showToast?.(`轉換失敗（${failed.length} 份檔案無法解析）`, 'error');
      }
    } finally {
      setIsImporting(false);
      setBatchProgress(null);
    }
  }, [
    mergeMusicXmlBatch,
    onConvertedResultsChange,
    processMergedMusicXml,
    processSingleJson,
    processSingleMidi,
    processSingleMusicXml,
    processSingleTxt,
    showToast,
  ]);

  const handleFileChange = useCallback(async (event) => {
    await importFiles(event.target.files);
    event.target.value = '';
  }, [importFiles]);

  const handleDrop = useCallback(async (event) => {
    event.preventDefault();
    setIsDraggingOver(false);
    await importFiles(event.dataTransfer?.files);
  }, [importFiles]);

  const handleApplyResult = useCallback((result) => {
    if (!result?.payload) return;
    onLoadLocalScore?.(result.payload, gridSize ? { gridSize } : undefined);
    setLastImportedSummary(result);
    showToast?.(`已載入至目前工作區：${result.title || result.file?.name}`, 'success');
  }, [gridSize, onLoadLocalScore, showToast]);

  const handleToggleSelectItem = useCallback((batchKey) => {
    setSelectedIds((prev) => (
      prev.includes(batchKey)
        ? prev.filter((id) => id !== batchKey)
        : [...prev, batchKey]
    ));
  }, []);

  const handleToggleSelectAll = useCallback(() => {
    if (allSelected) {
      setSelectedIds([]);
      return;
    }
    setSelectedIds(normalizedResults.map((item) => item._batchKey));
  }, [allSelected, normalizedResults]);

  const handleRenameBatchItem = useCallback((batchKey, value) => {
    setBatchCustomNames((prev) => ({
      ...prev,
      [batchKey]: value,
    }));
  }, []);

  const resolveBatchItemExportName = useCallback((result) => {
    const customName = batchCustomNames[result?._batchKey];
    if (typeof customName === 'string' && customName.trim()) {
      return customName.trim();
    }
    return result?.title
      || result?.payload?.meta?.displayTitle
      || result?.payload?.meta?.title
      || result?.file?.name
      || 'score';
  }, [batchCustomNames]);

  const handleExportSingleConverted = useCallback((result, format) => {
    if (!result?.payload) return null;
    const exportName = resolveBatchItemExportName(result);
    const title = result.title || result.payload?.meta?.displayTitle || result.payload?.meta?.title || result.file?.name || 'score';
    const stem = sanitizeExportStem(exportName, 'score');
    const itemBpm = Number(result.bpm ?? result.payload?.transport?.bpm ?? bpm) || 90;
    const itemNum = Number(result.payload?.transport?.timeSigNum ?? timeSigNum) || 4;
    const itemDen = Number(result.payload?.transport?.timeSigDen ?? timeSigDen) || 4;

    if (format === 'json') {
      const filename = `${stem}.json`;
      const jsonBlob = new Blob([JSON.stringify(result.payload, null, 2)], { type: 'application/json;charset=utf-8' });
      triggerBlobDownload(jsonBlob, filename);
      return filename;
    }

    if (format === 'midi') {
      const filename = `${stem}.mid`;
      const bytes = scoreJsonToMidiBytes(result.payload, {
        title,
        bpm: itemBpm,
        timeSigNum: itemNum,
        timeSigDen: itemDen,
      });
      const midiBlob = new Blob([bytes], { type: 'audio/midi' });
      triggerBlobDownload(midiBlob, filename);
      return filename;
    }

    if (format === 'esp32') {
      const filename = buildEsp32SongFilename(exportName, stem);
      downloadEsp32SongTxt(result.payload, {
        title,
        bpm: itemBpm,
        timeSigNum: itemNum,
        timeSigDen: itemDen,
        globalKeyOffset: audioConfig?.globalKeyOffset ?? 0,
        accidentals,
        polyphonic: esp32Polyphonic,
        includePercussion: esp32IncludePercussion,
        snapToLyre21: false,
        filename,
      });
      return filename;
    }

    return null;
  }, [accidentals, audioConfig?.globalKeyOffset, bpm, esp32IncludePercussion, esp32Polyphonic, resolveBatchItemExportName, timeSigDen, timeSigNum]);

  const handleBatchExport = useCallback(async (format) => {
    if (!selectedItems.length || isBatchExporting) return;
    setIsBatchExporting(true);
    let exportedCount = 0;
    const formatLabels = { midi: 'MIDI (.mid)', esp32: 'ESP32 (.txt)', json: 'Slim JSON (.json)' };

    try {
      for (const item of selectedItems) {
        try {
          if (handleExportSingleConverted(item, format)) {
            exportedCount += 1;
          }
          // Brief pause avoids browser throttling multiple simultaneous downloads
          if (selectedItems.length > 1) {
            await new Promise((resolve) => window.setTimeout(resolve, 140));
          }
        } catch (error) {
          console.error(`Batch ${format} export failed for ${item.title}:`, error);
        }
      }
      if (exportedCount > 0) {
        showToast?.(`已批量匯出 ${exportedCount} 份 ${formatLabels[format] || format}`, 'success');
      } else {
        showToast?.(`批量匯出 ${formatLabels[format] || format} 失敗`, 'error');
      }
    } finally {
      setIsBatchExporting(false);
    }
  }, [handleExportSingleConverted, isBatchExporting, selectedItems, showToast]);

  const handleRemoveResult = useCallback((index, batchKey) => {
    onConvertedResultsChange?.((prev) => prev.filter((_, idx) => idx !== index));
    setSelectedIds((prev) => prev.filter((id) => id !== batchKey));
    setBatchCustomNames((prev) => {
      if (!(batchKey in prev)) return prev;
      const next = { ...prev };
      delete next[batchKey];
      return next;
    });
  }, [onConvertedResultsChange]);

  const handleClearBatch = useCallback(() => {
    onConvertedResultsChange?.([]);
    setSelectedIds([]);
    setBatchCustomNames({});
    setBatchErrors([]);
    showToast?.('已清空批量轉換清單', 'success');
  }, [onConvertedResultsChange, showToast]);

  const handleBatchUpload = useCallback(async () => {
    if (!selectedItems.length || !onBatchUpload) return;
    setIsBatchUploading(true);
    try {
      const payloads = selectedItems.map((res) => ({
        title: res.payload?.meta?.title || res.title || res.file?.name || 'Untitled',
        payload: res.payload,
      }));
      const success = await onBatchUpload(payloads);
      if (success) {
        const uploadedKeys = new Set(selectedItems.map((item) => item._batchKey));
        onConvertedResultsChange?.((prev) => prev.filter((item, idx) => !uploadedKeys.has(item.id ?? `${item.file?.name ?? 'score'}-${idx}`)));
        setSelectedIds([]);
        showToast?.(`已上傳 ${payloads.length} 份譜面至我的雲端譜庫`, 'success');
      } else {
        showToast?.('上傳雲端前請先登入 Google 帳號', 'error');
      }
    } catch (error) {
      console.error(error);
      showToast?.('批次上傳雲端失敗', 'error');
    } finally {
      setIsBatchUploading(false);
    }
  }, [onBatchUpload, onConvertedResultsChange, selectedItems, showToast]);

  return (
    <section
      id="workspace-panel-io"
      role="tabpanel"
      aria-labelledby="workspace-tab-io"
      data-ui-panel="true"
      onPointerDown={onPanelPointerDown}
      className="universe-workspace universe-data-hub z-20 mt-4 w-full max-w-[96rem] px-3 font-sans sm:px-4"
    >
      <div className="workspace-identity">
        <span className="workspace-kicker">GALACTIC DATA HUB</span>
        <h2>譜面資料交換站</h2>
        <p>支援單檔即播與多檔批量轉換，一次將 MIDI、MusicXML、MXL 與 Slim JSON 轉出至演奏台或 ESP32</p>
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.12fr)_minmax(0,0.88fr)] lg:items-start">
        <div
          id="converter"
          className="universe-hub-card universe-hub-card-import flex flex-col gap-5 rounded-2xl border border-slate-700/60 bg-[#0F172A]/72 p-5 backdrop-blur-md sm:p-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="text-[10px] font-black uppercase tracking-[0.22em] text-cyan-300/80">
                01 · BATCH CONVERTER
              </div>
              <h2 className="mt-1 text-lg font-bold tracking-tight text-slate-50">
                譜面批量匯入與轉換區
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-400">
                一次拖放或選取多份 <span className="font-semibold text-slate-200">.mid / .midi</span>、<span className="font-semibold text-slate-200">.txt</span>（支援 ESP32 曲譜與純文字簡譜）、<span className="font-semibold text-slate-200">.musicxml / .mxl</span> 或 <span className="font-semibold text-slate-200">.json</span>；單檔立即原音高載入播放。
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-300/30 bg-cyan-400/10 px-3 py-1 text-[11px] font-bold text-cyan-100">
              <Layers size={13} />
              支援多檔批量轉換
            </span>
          </div>

          <div
            onDragOver={(event) => {
              event.preventDefault();
              setIsDraggingOver(true);
            }}
            onDragLeave={(event) => {
              event.preventDefault();
              setIsDraggingOver(false);
            }}
            onDrop={handleDrop}
            className={`flex flex-col items-center justify-center gap-3.5 rounded-2xl border-2 border-dashed px-5 py-8 text-center transition-colors ${
              isDraggingOver
                ? 'border-cyan-300 bg-cyan-500/12 text-cyan-50'
                : 'border-slate-700 bg-slate-950/60 text-slate-200 hover:border-cyan-400/50'
            }`}
          >
            <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-cyan-400/35 bg-cyan-500/12 text-cyan-200">
              <FileUp size={22} />
            </div>
            <div>
              <div className="text-sm font-bold text-slate-100">
                {isImporting ? '正在批量解析與轉換譜面...' : '拖放單份或多份 MIDI、TXT、MusicXML / MXL、JSON 到這裡'}
              </div>
              <div className="mt-1 text-xs text-slate-400">
                支援全音域原音高解析與自動健康檢查；單檔自動載入演奏台，多檔進入下方批量佇列
              </div>
            </div>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isImporting}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-cyan-400 px-5 text-xs font-bold tracking-wide text-slate-950 transition-colors hover:bg-cyan-300 disabled:cursor-wait disabled:opacity-60"
            >
              <FileUp size={15} />
              <span>選擇單檔或多檔批量轉換</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              aria-label="選擇譜面檔案進行轉換"
              multiple
              accept={SUPPORTED_ACCEPT}
              className="hidden"
              onChange={handleFileChange}
            />
          </div>

          {/* 批量轉換設定列 */}
          <div className="rounded-xl border border-sky-300/15 bg-[#040d21]/55 p-3.5">
            <div className="mb-2.5 flex items-center gap-1.5 text-[11px] font-bold tracking-wide text-cyan-200/85">
              <SlidersHorizontal size={13} />
              <span>批量轉換選項</span>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-300">
                <span>多份 MusicXML / MXL 處理方式</span>
                <div className="grid grid-cols-2 gap-1 rounded-xl border border-sky-300/15 bg-slate-950/80 p-1" role="group" aria-label="多檔 MusicXML 處理方式">
                  <button
                    type="button"
                    aria-pressed={!mergeMusicXmlBatch}
                    onClick={() => setMergeMusicXmlBatch(false)}
                    className={`min-h-9 rounded-lg px-2 text-[11px] font-bold transition ${
                      !mergeMusicXmlBatch
                        ? 'bg-cyan-400/20 text-cyan-100 ring-1 ring-inset ring-cyan-300/35'
                        : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    逐檔獨立轉換
                  </button>
                  <button
                    type="button"
                    aria-pressed={mergeMusicXmlBatch}
                    onClick={() => setMergeMusicXmlBatch(true)}
                    className={`min-h-9 rounded-lg px-2 text-[11px] font-bold transition ${
                      mergeMusicXmlBatch
                        ? 'bg-cyan-400/20 text-cyan-100 ring-1 ring-inset ring-cyan-300/35'
                        : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    自然排序合併
                  </button>
                </div>
              </label>

              <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-300">
                <span>載入量化網格</span>
                <select
                  aria-label="載入量化網格"
                  value={gridSize ?? ''}
                  onChange={(event) => setGridSize(event.target.value === '' ? null : Number(event.target.value))}
                  className="h-[46px] rounded-xl border border-sky-300/20 bg-slate-950/85 px-3 text-xs font-semibold text-slate-100 outline-none focus:border-cyan-300"
                >
                  <option value="">原始時間（不量化）</option>
                  <option value="8">對齊八分音符（1/8）</option>
                  <option value="16">對齊十六分音符（1/16）</option>
                  <option value="32">對齊三十二分音符（1/32）</option>
                </select>
              </label>
            </div>
          </div>

          {batchProgress ? (
            <div className="rounded-xl border border-cyan-400/35 bg-cyan-500/10 px-4 py-3" aria-live="polite">
              <div className="flex items-center justify-between gap-2 text-xs font-semibold text-cyan-100 tabular-nums">
                <span className="truncate">正在轉換：{batchProgress.currentName}</span>
                <span className="shrink-0">{batchProgress.completed} / {batchProgress.total}</span>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-950">
                <div
                  className="h-full rounded-full bg-cyan-300 transition-[width] duration-200"
                  style={{
                    width: `${Math.min(100, Math.round((batchProgress.completed / Math.max(batchProgress.total, 1)) * 100))}%`,
                  }}
                />
              </div>
            </div>
          ) : null}

          {batchErrors.length > 0 ? (
            <div role="status" className="rounded-xl border border-rose-400/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-100">
              <div className="flex items-center justify-between gap-2 font-bold">
                <span className="inline-flex items-center gap-1.5">
                  <AlertTriangle size={14} className="text-rose-300" />
                  有 {batchErrors.length} 個檔案轉換失敗（其餘檔案已正常保留）
                </span>
                <button
                  type="button"
                  onClick={() => setBatchErrors([])}
                  className="rounded-lg px-2 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/20"
                >
                  關閉
                </button>
              </div>
              <ul className="mt-2 space-y-1 text-[11px] text-rose-200/85">
                {batchErrors.map((err, idx) => (
                  <li key={`${err.name}-${idx}`} className="truncate">
                    • {err.name}：{err.reason}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {pendingLargeFilePrompt ? (
            <div
              role="alertdialog"
              aria-label="大檔案轉換確認"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-100"
            >
              <span>
                「{pendingLargeFilePrompt.fileName}」大小為 {pendingLargeFilePrompt.sizeLabel}，解析可能較慢，是否繼續？
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => resolveLargeFilePrompt(false)}
                  className="min-h-10 rounded-xl border border-slate-700 bg-slate-900 px-3.5 text-xs font-semibold text-slate-200 hover:bg-slate-800"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => resolveLargeFilePrompt(true)}
                  className="min-h-10 rounded-xl bg-amber-400 px-3.5 text-xs font-bold text-slate-950 hover:bg-amber-300"
                >
                  繼續匯入
                </button>
              </div>
            </div>
          ) : null}

          {lastImportedSummary ? (
            <div className="flex flex-col gap-3 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="truncate text-sm font-bold text-emerald-100">
                  已載入：{lastImportedSummary.title}
                </div>
                <div className="mt-0.5 text-xs text-emerald-200/80 tabular-nums">
                  {lastImportedSummary.sourceType} · {lastImportedSummary.bpm} BPM · {lastImportedSummary.tracks} 軌 · {lastImportedSummary.notes} 音符
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={onTogglePlay}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-emerald-400 px-3.5 text-xs font-bold text-slate-950 transition-colors hover:bg-emerald-300"
                >
                  {isPlaying ? <Square size={12} fill="currentColor" /> : <Play size={12} fill="currentColor" />}
                  <span>{isPlaying ? '停止' : '立即試聽'}</span>
                </button>
                <button
                  type="button"
                  onClick={onGoToStage}
                  className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-emerald-300/40 bg-slate-950/60 px-3.5 text-xs font-semibold text-emerald-100 transition-colors hover:bg-slate-900"
                >
                  <span>前往演奏台</span>
                  <ChevronRight size={14} />
                </button>
              </div>
            </div>
          ) : null}

          {/* 批量轉換佇列與批次操作 */}
          <div className="border-t border-sky-300/15 pt-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="text-xs font-bold text-slate-100 tabular-nums">
                  批量轉換佇列（{normalizedResults.length}）
                </div>
                {normalizedResults.length > 0 ? (
                  <button
                    type="button"
                    onClick={handleToggleSelectAll}
                    className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-sky-300/20 bg-slate-950/70 px-2.5 text-[11px] font-semibold text-cyan-100 hover:border-cyan-300/45"
                  >
                    <CheckSquare size={13} />
                    <span>{allSelected ? '取消全選' : `全選 (${normalizedResults.length})`}</span>
                  </button>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {onUploadAllLocalScores ? (
                  <button
                    type="button"
                    onClick={onUploadAllLocalScores}
                    disabled={Boolean(uploadProgress) || localScoreCount === 0}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-sky-400/35 bg-sky-500/15 px-3 text-xs font-semibold text-sky-100 transition-colors hover:bg-sky-500/25 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <UploadCloud size={13} />
                    <span className="tabular-nums">
                      {uploadProgress
                        ? `同步中 ${uploadProgress.completed}/${uploadProgress.total}`
                        : `上傳全部本機譜面（${localScoreCount} 首）`}
                    </span>
                  </button>
                ) : null}
                {isSignedIn && normalizedResults.length > 0 ? (
                  <button
                    type="button"
                    onClick={handleBatchUpload}
                    disabled={!selectedItems.length || isBatchUploading || Boolean(uploadProgress)}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-3 text-xs font-semibold text-emerald-100 transition-colors hover:bg-emerald-500/25 disabled:opacity-40"
                  >
                    <UploadCloud size={13} />
                    <span>{isBatchUploading ? '上傳中...' : `上傳已選 (${selectedItems.length})`}</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={handleClearBatch}
                  disabled={!normalizedResults.length}
                  className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-slate-700 bg-slate-900 px-3 text-xs font-semibold text-slate-300 transition-colors hover:border-rose-400/50 hover:text-rose-200 disabled:opacity-40"
                >
                  <Trash2 size={13} />
                  <span>清空</span>
                </button>
              </div>
            </div>

            {normalizedResults.length > 0 ? (
              <div
                aria-label="批量匯出操作列"
                className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-300/20 bg-cyan-500/[0.07] px-3.5 py-2.5"
              >
                <span className="text-[11px] font-semibold text-cyan-100/90 tabular-nums">
                  {effectiveSelectedSet.size > 0
                    ? `已勾選 ${effectiveSelectedSet.size} / ${normalizedResults.length} 首，可一次批量轉出：`
                    : `全部 ${normalizedResults.length} 首已就緒，可一次批量轉出：`}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={isBatchExporting}
                    onClick={() => handleBatchExport('midi')}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-sky-400/40 bg-sky-500/18 px-3 text-xs font-bold text-sky-100 transition hover:bg-sky-500/28 disabled:opacity-45"
                  >
                    <Download size={13} />
                    <span>批量匯出 MIDI</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBatchExporting}
                    onClick={() => handleBatchExport('esp32')}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-emerald-400/40 bg-emerald-500/18 px-3 text-xs font-bold text-emerald-100 transition hover:bg-emerald-500/28 disabled:opacity-45"
                  >
                    <Cpu size={13} />
                    <span>批量匯出 ESP32</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBatchExporting}
                    onClick={() => handleBatchExport('json')}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-indigo-400/35 bg-indigo-500/15 px-3 text-xs font-bold text-indigo-100 transition hover:bg-indigo-500/25 disabled:opacity-45"
                  >
                    <FileJson size={13} />
                    <span>批量匯出 JSON</span>
                  </button>
                </div>
              </div>
            ) : null}

            {uploadProgress ? (
              <div className="mb-3 rounded-xl border border-sky-400/30 bg-sky-500/10 px-3.5 py-2.5" aria-live="polite">
                <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-sky-100 tabular-nums">
                  <span className="truncate">正在同步：{uploadProgress.currentTitle}</span>
                  <span className="shrink-0">
                    {uploadProgress.completed} / {uploadProgress.total}
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-900">
                  <div
                    className="h-full rounded-full bg-sky-400 transition-[width] duration-200"
                    style={{
                      width: `${Math.min(100, Math.round((uploadProgress.completed / Math.max(uploadProgress.total, 1)) * 100))}%`,
                    }}
                  />
                </div>
              </div>
            ) : null}

            {normalizedResults.length === 0 ? (
              <div className="rounded-xl border border-dashed border-sky-300/15 px-4 py-6 text-center text-xs text-slate-400">
                匯入的檔案會集中列在此批量佇列中，可勾選多首一鍵批量匯出 MIDI／ESP32／JSON，或切換載入至演奏台。
              </div>
            ) : (
              <div className="custom-scrollbar max-h-[300px] divide-y divide-slate-800/80 overflow-y-auto rounded-xl border border-sky-300/15 bg-[#040d21]/60">
                {normalizedResults.map((result, index) => {
                  const title = result.title || result.payload?.meta?.title || result.file?.name;
                  const checked = effectiveSelectedSet.has(result._batchKey);
                  const currentItemExportName = batchCustomNames[result._batchKey] ?? title;
                  const itemStem = sanitizeExportStem(currentItemExportName || title, 'score');
                  const itemEsp32Filename = buildEsp32SongFilename(currentItemExportName || title, itemStem);
                  return (
                    <div
                      key={result._batchKey}
                      className={`flex flex-col gap-2 px-3.5 py-2.5 transition-colors ${
                        checked ? 'bg-cyan-400/[0.06]' : 'hover:bg-white/[0.03]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2.5">
                        <label className="flex min-h-[44px] min-w-0 flex-1 cursor-pointer items-center gap-3">
                          <input
                            type="checkbox"
                            aria-label={`勾選 ${title}`}
                            checked={checked}
                            onChange={() => handleToggleSelectItem(result._batchKey)}
                            className="h-4 w-4 shrink-0 rounded border-sky-300/40 bg-slate-950 accent-cyan-400"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="truncate text-xs font-semibold text-slate-100">{title}</span>
                              <span className="shrink-0 rounded-full border border-cyan-300/25 bg-cyan-400/10 px-2 py-0.5 text-[10px] font-bold text-cyan-200">
                                {result.sourceType || 'MIDI'}
                              </span>
                            </div>
                            <div className="mt-0.5 truncate text-[11px] text-slate-400 tabular-nums">
                              {formatBytes(result.file?.size)} · {result.bpm ?? bpm} BPM · {countScoreTracks(result.payload)} 軌 · {countScoreNotes(result.payload)} 音符
                            </div>
                          </div>
                        </label>
                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleApplyResult(result)}
                            className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-cyan-400/35 bg-cyan-500/15 px-3 text-xs font-semibold text-cyan-100 hover:bg-cyan-500/25"
                            title="載入並取代目前譜面"
                          >
                            <Wand2 size={13} />
                            <span>載入</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const exported = handleExportSingleConverted(result, 'midi');
                              showToast?.(`已下載 ${exported || `${itemStem}.mid`}`, 'success');
                            }}
                            aria-label={`下載 MIDI ${title}`}
                            className="inline-flex min-h-10 items-center rounded-xl border border-sky-400/25 bg-sky-500/10 px-2.5 text-[11px] font-bold text-sky-200 hover:bg-sky-500/20"
                            title={`匯出此曲為 ${itemStem}.mid`}
                          >
                            MID
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const exported = handleExportSingleConverted(result, 'esp32');
                              showToast?.(`已下載 ${exported || itemEsp32Filename}`, 'success');
                            }}
                            aria-label={`下載 ESP32 ${title}`}
                            className="inline-flex min-h-10 items-center rounded-xl border border-emerald-400/25 bg-emerald-500/10 px-2.5 text-[11px] font-bold text-emerald-200 hover:bg-emerald-500/20"
                            title={`匯出此曲為 ${itemEsp32Filename}`}
                          >
                            ESP32
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveResult(index, result._batchKey)}
                            aria-label={`移除 ${title}`}
                            className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 hover:bg-rose-500/15 hover:text-rose-200"
                            title="移除"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 pl-7">
                        <span className="shrink-0 text-[10px] font-semibold text-slate-400">
                          匯出檔名
                        </span>
                        <input
                          type="text"
                          aria-label={`匯出檔名 ${title}`}
                          value={currentItemExportName}
                          onChange={(event) => handleRenameBatchItem(result._batchKey, event.target.value)}
                          placeholder="輸入自訂匯出檔名..."
                          className="h-8 min-w-[140px] flex-1 rounded-lg border border-sky-300/20 bg-slate-950/80 px-2.5 font-mono text-[11px] text-cyan-100 outline-none transition-colors focus:border-cyan-300"
                        />
                        <span className="shrink-0 font-mono text-[10px] text-slate-400">
                          {itemStem}.mid · {itemEsp32Filename}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div
          id="export-hub"
          className="universe-hub-card universe-hub-card-export flex flex-col gap-5 rounded-2xl border border-slate-700/60 bg-[#0F172A]/72 p-5 backdrop-blur-md sm:p-6"
        >
          <div>
            <div className="text-[10px] font-black uppercase tracking-[0.22em] text-emerald-300/80">
              02 · ACTIVE SCORE EXPORT
            </div>
            <h2 className="mt-1 text-lg font-bold tracking-tight text-slate-50">
              MIDI &amp; ESP32 匯出中心
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-400">
              輸出目前演奏台譜面為標準 <span className="font-semibold text-slate-200">.mid</span>、完整保留原 MIDI 音域與和弦的 ESP32 <span className="font-semibold text-slate-200">.txt</span>，或 <span className="font-semibold text-slate-200">.json</span> 備份檔。
            </p>
          </div>

          <div className="space-y-3">
            <div className="block">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="export-custom-filename" className="text-xs font-semibold text-slate-300">
                  自訂匯出檔名（免填副檔名，不更動目前演奏台曲名）
                </label>
                {isCustomExportName ? (
                  <button
                    type="button"
                    onClick={() => setCustomExportDraft(null)}
                    className="inline-flex items-center gap-1 rounded-lg border border-sky-300/25 bg-slate-950/75 px-2 py-1 text-[11px] font-semibold text-cyan-200 transition-colors hover:border-cyan-300/50 hover:text-cyan-100"
                  >
                    <RotateCcw size={11} />
                    <span>重設為原曲名</span>
                  </button>
                ) : null}
              </div>
              <input
                id="export-custom-filename"
                type="text"
                aria-label="自訂匯出檔名"
                value={exportFilenameInput}
                onChange={(event) => setCustomExportDraft({
                  baseTitle: defaultExportBaseName,
                  value: event.target.value,
                })}
                placeholder="輸入自訂匯出檔名..."
                className="mt-1.5 h-11 w-full rounded-xl border border-sky-300/20 bg-[#040d21]/85 px-3.5 text-sm font-semibold text-slate-100 outline-none transition-colors focus:border-cyan-300"
              />
              <div
                aria-label="三格式匯出檔名預覽"
                className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-sky-300/12 bg-slate-950/60 px-3 py-2 font-mono text-[11px] text-slate-300"
              >
                <span className="truncate text-cyan-200">MIDI：{midiFilenamePreview}</span>
                <span className="truncate text-emerald-200">ESP32：{esp32FilenamePreview}</span>
                <span className="truncate text-indigo-200">JSON：{jsonFilenamePreview}</span>
              </div>
            </div>

            <dl className="grid grid-cols-2 divide-x divide-y divide-slate-800 overflow-hidden rounded-xl border border-sky-300/15 bg-[#040d21]/60 text-xs tabular-nums">
              <div className="px-3.5 py-2.5">
                <dt className="text-[11px] text-slate-400">速度</dt>
                <dd className="mt-0.5 font-semibold text-slate-100">{bpm} BPM</dd>
              </div>
              <div className="px-3.5 py-2.5">
                <dt className="text-[11px] text-slate-400">拍號</dt>
                <dd className="mt-0.5 font-semibold text-slate-100">{timeSigNum} / {timeSigDen}</dd>
              </div>
              <div className="px-3.5 py-2.5">
                <dt className="text-[11px] text-slate-400">音軌與音符</dt>
                <dd className="mt-0.5 font-semibold text-slate-100">{currentStats.tracks} 軌 · {currentStats.notes} 音符</dd>
              </div>
              <div className="px-3.5 py-2.5">
                <dt className="text-[11px] text-slate-400">移調與模式</dt>
                <dd className="mt-0.5 font-semibold text-slate-100">
                  {currentStats.keyLabel} · {performanceMode === 'band' ? 'BAND (5)' : 'SOLO'}
                </dd>
              </div>
            </dl>
          </div>

          <div className="grid gap-3">
            <button
              type="button"
              onClick={() => onExport?.('midi', { filename: midiFilenamePreview })}
              className="group flex min-h-[68px] w-full items-center justify-between gap-4 rounded-2xl border border-cyan-400/45 bg-cyan-500/12 px-5 py-4 text-left transition-colors hover:bg-cyan-500/22 active:scale-[0.99]"
            >
              <div className="flex min-w-0 items-center gap-3.5">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-cyan-500/20 text-cyan-200">
                  <Music2 size={20} />
                </div>
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold text-slate-50">匯出 MIDI（{midiFilenamePreview}）</div>
                  <div className="mt-0.5 text-xs text-slate-300">
                    標準多軌 MIDI 檔案，完整保留速度、音高與音軌資訊
                  </div>
                </div>
              </div>
              <Download size={18} className="shrink-0 text-cyan-300 transition-transform group-hover:translate-y-0.5" />
            </button>

            <div className="rounded-2xl border border-emerald-400/40 bg-emerald-500/[0.08] p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-emerald-100">
                  <Cpu size={15} className="text-emerald-300" />
                  <span>ESP32 SD 卡匯出格式</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    aria-pressed={esp32AsBoot}
                    onClick={() => setEsp32BootOverride({
                      baseTitle: defaultExportBaseName,
                      enabled: !esp32AsBoot,
                    })}
                    className={`inline-flex min-h-8 items-center rounded-lg border px-2.5 text-[11px] font-bold transition-colors ${
                      esp32AsBoot
                        ? 'border-amber-300/60 bg-amber-400/20 text-amber-100'
                        : 'border-emerald-400/35 bg-slate-950/70 text-emerald-200 hover:border-emerald-300/60'
                    }`}
                  >
                    {esp32AsBoot ? '開機音效：boot.txt（點此還原）' : '設為開機音效 boot.txt'}
                  </button>
                  <span className="font-mono text-[11px] text-emerald-200/85">
                    {esp32FilenamePreview}
                  </span>
                </div>
              </div>

              <div className="mb-3 grid grid-cols-2 gap-1.5 rounded-xl border border-slate-800 bg-slate-950/75 p-1" role="group" aria-label="ESP32 輸出模式">
                <button
                  type="button"
                  aria-pressed={esp32Polyphonic}
                  onClick={() => setEsp32Polyphonic(true)}
                  className={`min-h-10 rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                    esp32Polyphonic
                      ? 'bg-emerald-500/25 text-emerald-100 ring-1 ring-inset ring-emerald-400/40'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  完整原曲音域＋和弦
                </button>
                <button
                  type="button"
                  aria-pressed={!esp32Polyphonic}
                  onClick={() => setEsp32Polyphonic(false)}
                  className={`min-h-10 rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                    !esp32Polyphonic
                      ? 'bg-emerald-500/25 text-emerald-100 ring-1 ring-inset ring-emerald-400/40'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  單音相容模式
                </button>
              </div>

              <label className="mb-3 flex cursor-pointer items-center gap-2 rounded-xl border border-emerald-400/20 bg-slate-950/60 px-3 py-2 text-xs text-emerald-100/90">
                <input
                  type="checkbox"
                  checked={esp32IncludePercussion}
                  onChange={(event) => setEsp32IncludePercussion(event.target.checked)}
                  className="h-4 w-4 rounded accent-emerald-400"
                />
                <span>輸出鼓組打擊脈衝（D: 指令，預設關閉以保留清晰旋律）</span>
              </label>

              <button
                type="button"
                onClick={() => onDownloadEsp32SongTxt?.({
                  polyphonic: esp32Polyphonic,
                  includePercussion: esp32IncludePercussion,
                  snapToLyre21: false,
                  filename: esp32FilenamePreview,
                })}
                className="group flex min-h-[60px] w-full items-center justify-between gap-4 rounded-xl border border-emerald-400/50 bg-emerald-500/20 px-4 py-3 text-left transition-colors hover:bg-emerald-500/30 active:scale-[0.99]"
              >
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold text-slate-50">
                    匯出 ESP32 譜面（{esp32FilenamePreview}）
                  </div>
                  <div className="mt-0.5 text-xs text-emerald-100/80">
                    {esp32Polyphonic
                      ? '完整原曲音域 (A0–C8) 與最多 6 聲部延音和弦（NOTE1+NOTE2,DUR,GAP）'
                      : '完整原曲音域 (A0–C8) 之單音序列（MIDI_NOTE,DUR,GAP）'}
                  </div>
                </div>
                <Download size={18} className="shrink-0 text-emerald-200 transition-transform group-hover:translate-y-0.5" />
              </button>
            </div>
          </div>

          <div className="border-t border-sky-300/15 pt-4">
            <div className="mb-2.5 text-xs font-semibold text-slate-400">
              譜面備份
            </div>
            <button
              type="button"
              onClick={() => onExport?.('json', { filename: jsonFilenamePreview })}
              className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-xl border border-sky-300/20 bg-[#040d21]/80 px-4 text-xs font-semibold text-slate-200 transition-colors hover:border-cyan-300/45 hover:bg-slate-900"
            >
              <FileJson size={15} className="shrink-0 text-cyan-300" />
              <span className="truncate">下載 JSON 譜面備份（{jsonFilenamePreview}）</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
});

export default ImportExportHub;
