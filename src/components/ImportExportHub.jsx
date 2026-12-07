import React, { memo, useCallback, useMemo, useRef, useState } from 'react';
import {
  ChevronRight,
  Cpu,
  Download,
  FileJson,
  FileUp,
  Music2,
  Play,
  Square,
  Trash2,
  UploadCloud,
  Wand2,
} from 'lucide-react';
import { KEY_OPTIONS } from '../constants/music';
import { usePlayback } from '../contexts/PlaybackContext';
import { buildEsp32SongFilename } from '../utils/esp32SongExporter';
import { parseMidiToSlim } from '../utils/midiToSlim';
import { convertMusicXmlToSlim, mergeSlimScores } from '../utils/musicXmlToSlim';
import { naturalCompareByName, readMusicXmlFile } from '../utils/musicXmlArchive';

const LARGE_FILE_WARNING_BYTES = 5 * 1024 * 1024;
const SUPPORTED_ACCEPT = [
  '.mid',
  '.midi',
  '.json',
  '.musicxml',
  '.xml',
  '.mxl',
  'audio/midi',
  'application/json',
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

function getFileTitle(filename) {
  return String(filename || 'Imported Score').replace(/\.[^/.]+$/, '');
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

const ImportExportHub = memo(({
  score,
  scoreTitle,
  setScoreTitle,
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
  const [esp32Polyphonic, setEsp32Polyphonic] = useState(true);
  const [pendingLargeFilePrompt, setPendingLargeFilePrompt] = useState(null);
  const [lastImportedSummary, setLastImportedSummary] = useState(null);

  const isSignedIn = Boolean(user && !user.isAnonymous && cloudStatus === 'ready');

  const currentStats = useMemo(() => ({
    tracks: countScoreTracks(score),
    notes: countScoreNotes(score),
    keyLabel: formatKeySummary(audioConfig?.globalKeyOffset),
  }), [audioConfig?.globalKeyOffset, score]);

  const esp32FilenamePreview = useMemo(
    () => buildEsp32SongFilename(scoreTitle || score?.meta?.displayTitle || score?.meta?.title, 'song'),
    [score?.meta?.displayTitle, score?.meta?.title, scoreTitle],
  );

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
      onLoadLocalScore?.(payload);
    }
    const title = payload?.meta?.displayTitle || payload?.meta?.title || getFileTitle(file.name);
    return {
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
    if (shouldLoadNow) {
      onLoadLocalScore?.(enrichedPayload);
    }
    return {
      file,
      payload: enrichedPayload,
      sourceType: 'JSON',
      title,
      notes: countScoreNotes(enrichedPayload),
      tracks: countScoreTracks(enrichedPayload),
      bpm: enrichedPayload?.transport?.bpm ?? bpm,
    };
  }, [bpm, confirmLargeFile, onLoadLocalScore]);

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
      onLoadLocalScore?.(payload);
    }
    const title = payload?.meta?.displayTitle || payload?.meta?.title || getFileTitle(file.name);
    return {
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
      onLoadLocalScore?.(payload);
    }
    return {
      file: {
        name: `${orderedFiles[0].name} ~ ${orderedFiles[orderedFiles.length - 1].name}`,
        size: orderedFiles.reduce((total, file) => total + (file.size || 0), 0),
      },
      payload,
      sourceType: 'MusicXML',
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
    const musicXmlFiles = files.filter(isMusicXmlFile);
    const supportedCount = midiFiles.length + jsonFiles.length + musicXmlFiles.length;
    const unsupportedCount = files.length - supportedCount;

    if (unsupportedCount > 0) {
      showToast?.(`已略過 ${unsupportedCount} 個不支援的檔案（支援 .mid、.midi、.json、.musicxml、.mxl）`, 'error');
    }
    if (supportedCount === 0) return;

    setIsImporting(true);
    const results = [];
    const shouldMergeMusicXml = musicXmlFiles.length > 1 && musicXmlFiles.length === supportedCount;
    const loadImmediately = supportedCount === 1 || shouldMergeMusicXml;

    try {
      for (const file of midiFiles) {
        const res = await processSingleMidi(file, loadImmediately);
        if (res) results.push(res);
      }

      for (const file of jsonFiles) {
        const res = await processSingleJson(file, loadImmediately);
        if (res) results.push(res);
      }

      if (shouldMergeMusicXml) {
        const res = await processMergedMusicXml(musicXmlFiles, loadImmediately);
        if (res) results.push(res);
      } else {
        for (const file of musicXmlFiles) {
          const res = await processSingleMusicXml(file, loadImmediately);
          if (res) results.push(res);
        }
      }

      if (results.length > 0) {
        onConvertedResultsChange?.((prev) => [...prev, ...results]);
        if (loadImmediately && results[0]) {
          setLastImportedSummary(results[0]);
          showToast?.(`已匯入並載入：${results[0].title}`, 'success');
        } else {
          showToast?.(`已匯入 ${results.length} 份譜面至待處理清單`, 'success');
        }
      }
    } catch (error) {
      console.error('Score import failed:', error);
      showToast?.(error?.message || '譜面匯入失敗', 'error');
    } finally {
      setIsImporting(false);
    }
  }, [
    onConvertedResultsChange,
    processMergedMusicXml,
    processSingleJson,
    processSingleMidi,
    processSingleMusicXml,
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
    onLoadLocalScore?.(result.payload);
    setLastImportedSummary(result);
    showToast?.(`已載入至目前工作區：${result.title || result.file?.name}`, 'success');
  }, [onLoadLocalScore, showToast]);

  const handleRemoveResult = useCallback((index) => {
    onConvertedResultsChange?.((prev) => prev.filter((_, idx) => idx !== index));
  }, [onConvertedResultsChange]);

  const handleClearBatch = useCallback(() => {
    onConvertedResultsChange?.([]);
    showToast?.('已清空暫存匯入清單', 'success');
  }, [onConvertedResultsChange, showToast]);

  const handleBatchUpload = useCallback(async () => {
    if (!convertedResults.length || !onBatchUpload) return;
    setIsBatchUploading(true);
    try {
      const payloads = convertedResults.map((res) => ({
        title: res.payload?.meta?.title || res.title || res.file?.name || 'Untitled',
        payload: res.payload,
      }));
      const success = await onBatchUpload(payloads);
      if (success) {
        onConvertedResultsChange?.([]);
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
  }, [convertedResults, onBatchUpload, onConvertedResultsChange, showToast]);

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
        <p>將不同格式的樂譜帶進你的音樂宇宙，或匯出至其他裝置</p>
      </div>
      <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
        <div
          id="converter"
          className="flex flex-col gap-5 rounded-2xl border border-slate-700/60 bg-[#0F172A]/72 p-5 backdrop-blur-md sm:p-6"
        >
          <div>
            <h2 className="text-lg font-bold tracking-tight text-slate-50">
              譜面匯入區
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-400">
              拖放或選取 <span className="font-semibold text-slate-200">.mid / .midi</span>、<span className="font-semibold text-slate-200">.musicxml / .mxl</span> 或 <span className="font-semibold text-slate-200">.json</span> 即可直接試聽與轉換。
            </p>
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
            className={`flex flex-col items-center justify-center gap-3.5 rounded-2xl border-2 border-dashed px-5 py-9 text-center transition-colors ${
              isDraggingOver
                ? 'border-sky-400 bg-sky-500/10 text-sky-100'
                : 'border-slate-700 bg-slate-950/60 text-slate-200 hover:border-slate-500'
            }`}
          >
            <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-sky-400/30 bg-sky-500/10 text-sky-300">
              <FileUp size={22} />
            </div>
            <div>
              <div className="text-sm font-bold text-slate-100">
                {isImporting ? '正在解析與轉換譜面...' : '拖放 MIDI、MusicXML 或 JSON 譜面到這裡'}
              </div>
              <div className="mt-1 text-xs text-slate-400">
                支援 .mid · .midi · .musicxml · .mxl · .json（單檔直接載入，多檔進入下方清單）
              </div>
            </div>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isImporting}
              className="inline-flex items-center gap-2 rounded-xl bg-sky-500 px-5 py-2.5 text-xs font-bold tracking-wide text-slate-950 transition-colors hover:bg-sky-400 disabled:cursor-wait disabled:opacity-60"
            >
              <FileUp size={15} />
              <span>選擇 MIDI / 譜面檔案</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={SUPPORTED_ACCEPT}
              className="hidden"
              onChange={handleFileChange}
            />
          </div>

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
                  className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => resolveLargeFilePrompt(true)}
                  className="rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-300"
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
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-400 px-3 py-1.5 text-xs font-bold text-slate-950 transition-colors hover:bg-emerald-300"
                >
                  {isPlaying ? <Square size={12} fill="currentColor" /> : <Play size={12} fill="currentColor" />}
                  <span>{isPlaying ? '停止' : '立即試聽'}</span>
                </button>
                <button
                  type="button"
                  onClick={onGoToStage}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-300/40 bg-slate-950/60 px-3 py-1.5 text-xs font-semibold text-emerald-100 transition-colors hover:bg-slate-900"
                >
                  <span>前往演奏台</span>
                  <ChevronRight size={13} />
                </button>
              </div>
            </div>
          ) : null}

          <div className="border-t border-slate-800 pt-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-200 tabular-nums">
                本機暫存清單（{convertedResults.length}）
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {onUploadAllLocalScores ? (
                  <button
                    type="button"
                    onClick={onUploadAllLocalScores}
                    disabled={Boolean(uploadProgress) || localScoreCount === 0}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-sky-400/40 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-100 transition-colors hover:bg-sky-500/25 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <UploadCloud size={13} />
                    <span className="tabular-nums">
                      {uploadProgress
                        ? `同步中 ${uploadProgress.completed}/${uploadProgress.total}`
                        : `上傳全部本機譜面（${localScoreCount} 首）`}
                    </span>
                  </button>
                ) : null}
                {isSignedIn && convertedResults.length > 0 ? (
                  <button
                    type="button"
                    onClick={handleBatchUpload}
                    disabled={!convertedResults.length || isBatchUploading || Boolean(uploadProgress)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-100 transition-colors hover:bg-emerald-500/25 disabled:opacity-40"
                  >
                    <UploadCloud size={13} />
                    <span>{isBatchUploading ? '上傳中...' : '僅上傳暫存'}</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={handleClearBatch}
                  disabled={!convertedResults.length}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-slate-300 transition-colors hover:border-rose-400/50 hover:text-rose-200 disabled:opacity-40"
                >
                  <Trash2 size={13} />
                  <span>清空</span>
                </button>
              </div>
            </div>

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

            {convertedResults.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-800 px-4 py-6 text-center text-xs text-slate-500">
                匯入的檔案會暫存於此，也會同步出現在上方曲目選單，隨時可切換載入。
              </div>
            ) : (
              <div className="custom-scrollbar max-h-[260px] divide-y divide-slate-800/80 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/50">
                {convertedResults.map((result, index) => {
                  const title = result.title || result.payload?.meta?.title || result.file?.name;
                  return (
                    <div
                      key={`${result.file?.name ?? 'score'}-${index}`}
                      className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-semibold text-slate-100">{title}</div>
                        <div className="mt-0.5 truncate text-[11px] text-slate-400 tabular-nums">
                          {result.sourceType || 'MIDI'} · {formatBytes(result.file?.size)} · {countScoreNotes(result.payload)} 音符
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleApplyResult(result)}
                          className="inline-flex items-center gap-1 rounded-lg border border-sky-400/35 bg-sky-500/15 px-2.5 py-1 text-[11px] font-semibold text-sky-100 hover:bg-sky-500/25"
                          title="載入並取代目前譜面"
                        >
                          <Wand2 size={12} />
                          <span>載入</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveResult(index)}
                          aria-label={`移除 ${title}`}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-200"
                          title="移除"
                        >
                          <Trash2 size={13} />
                        </button>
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
          className="flex flex-col gap-5 rounded-2xl border border-slate-700/60 bg-[#0F172A]/72 p-5 backdrop-blur-md sm:p-6"
        >
          <div>
            <h2 className="text-lg font-bold tracking-tight text-slate-50">
              MIDI &amp; ESP32 匯出中心
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-400">
              輸出標準 <span className="font-semibold text-slate-200">.mid</span>、完整保留原 MIDI 音域與和弦的 ESP32 <span className="font-semibold text-slate-200">.txt</span>，或 <span className="font-semibold text-slate-200">.json</span> 備份檔。
            </p>
          </div>

          <div className="space-y-3">
            <label className="block">
              <span className="text-xs font-semibold text-slate-300">匯出曲目名稱</span>
              <input
                type="text"
                value={scoreTitle}
                onChange={(event) => setScoreTitle?.(event.target.value)}
                placeholder="輸入譜面名稱..."
                className="mt-1.5 h-10 w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 text-sm font-semibold text-slate-100 outline-none transition-colors focus:border-sky-400"
              />
            </label>

            <dl className="grid grid-cols-2 divide-x divide-y divide-slate-800 overflow-hidden rounded-xl border border-slate-800 bg-slate-950/60 text-xs tabular-nums">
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
              onClick={() => onExport?.('midi')}
              className="group flex w-full items-center justify-between gap-4 rounded-2xl border border-sky-400/50 bg-sky-500/15 px-5 py-4 text-left transition-colors hover:bg-sky-500/25 active:scale-[0.99]"
            >
              <div className="flex items-center gap-3.5">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/20 text-sky-200">
                  <Music2 size={20} />
                </div>
                <div>
                  <div className="text-sm font-bold text-slate-50">匯出 MIDI（.mid）</div>
                  <div className="mt-0.5 text-xs text-slate-300">
                    標準多軌 MIDI 檔案，完整保留速度、音高與音軌資訊
                  </div>
                </div>
              </div>
              <Download size={18} className="shrink-0 text-sky-300 transition-transform group-hover:translate-y-0.5" />
            </button>

            <div className="rounded-2xl border border-emerald-400/45 bg-emerald-500/10 p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-emerald-100">
                  <Cpu size={15} className="text-emerald-300" />
                  <span>ESP32 SD 卡匯出格式</span>
                </div>
                <span className="font-mono text-[11px] text-emerald-200/80">
                  {esp32FilenamePreview}
                </span>
              </div>

              <div className="mb-3 grid grid-cols-2 gap-1.5 rounded-xl border border-slate-800 bg-slate-950/75 p-1" role="group" aria-label="ESP32 輸出模式">
                <button
                  type="button"
                  aria-pressed={esp32Polyphonic}
                  onClick={() => setEsp32Polyphonic(true)}
                  className={`rounded-lg px-2.5 py-2 text-xs font-semibold transition-colors ${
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
                  className={`rounded-lg px-2.5 py-2 text-xs font-semibold transition-colors ${
                    !esp32Polyphonic
                      ? 'bg-emerald-500/25 text-emerald-100 ring-1 ring-inset ring-emerald-400/40'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  單音相容模式
                </button>
              </div>

              <button
                type="button"
                onClick={() => onDownloadEsp32SongTxt?.({
                  polyphonic: esp32Polyphonic,
                  snapToLyre21: false,
                  filename: esp32FilenamePreview,
                })}
                className="group flex w-full items-center justify-between gap-4 rounded-xl border border-emerald-400/50 bg-emerald-500/20 px-4 py-3 text-left transition-colors hover:bg-emerald-500/30 active:scale-[0.99]"
              >
                <div>
                  <div className="text-sm font-bold text-slate-50">
                    匯出 ESP32 譜面（{esp32FilenamePreview}）
                  </div>
                  <div className="mt-0.5 text-xs text-emerald-100/80">
                    {esp32Polyphonic
                      ? '保留完整原 MIDI 音域 (0–127) 與最多 4 聲部和弦（NOTE1+NOTE2,DUR,GAP）'
                      : '保留完整原 MIDI 音域 (0–127) 之單音序列（MIDI_NOTE,DUR,GAP）'}
                  </div>
                </div>
                <Download size={18} className="shrink-0 text-emerald-200 transition-transform group-hover:translate-y-0.5" />
              </button>
            </div>
          </div>

          <div className="border-t border-slate-800 pt-4">
            <div className="mb-2.5 text-xs font-semibold text-slate-400">
              譜面備份
            </div>
            <button
              type="button"
              onClick={() => onExport?.('json')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-200 transition-colors hover:border-slate-500 hover:bg-slate-800"
            >
              <FileJson size={14} className="text-slate-400" />
              <span>下載 JSON 譜面備份</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
});

export default ImportExportHub;
