const ZIP_LOCAL_FILE_HEADER = 0x04034b50;
const ZIP_CENTRAL_DIRECTORY_HEADER = 0x02014b50;
const ZIP_END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const ZIP64_END_OF_CENTRAL_DIRECTORY = 0x06064b50;
const ZIP64_END_OF_CENTRAL_DIRECTORY_LOCATOR = 0x07064b50;

export const MAX_MXL_ARCHIVE_BYTES = 10 * 1024 * 1024;
export const MAX_MXL_ENTRY_COUNT = 64;
export const MAX_MXL_UNCOMPRESSED_BYTES = 16 * 1024 * 1024;
export const MAX_MXL_COMPRESSION_RATIO = 100;

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(bytes) {
  let crc = 0xffffffff;
  for (let index = 0; index < bytes.byteLength; index += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function naturalSortKey(value) {
  return String(value || '')
    .toLowerCase()
    .split(/(\d+)/u)
    .map((part) => (/^\d+$/u.test(part) ? Number(part) : part));
}

export function naturalCompareByName(left, right) {
  const leftKey = naturalSortKey(left?.name ?? left);
  const rightKey = naturalSortKey(right?.name ?? right);
  const maxLength = Math.max(leftKey.length, rightKey.length);

  for (let index = 0; index < maxLength; index += 1) {
    const leftPart = leftKey[index];
    const rightPart = rightKey[index];
    if (leftPart === undefined) return -1;
    if (rightPart === undefined) return 1;
    if (leftPart === rightPart) continue;
    if (typeof leftPart === 'number' && typeof rightPart === 'number') {
      return leftPart - rightPart;
    }
    return String(leftPart).localeCompare(String(rightPart));
  }

  return 0;
}

function isUnsafeZipPath(entryName) {
  const normalized = String(entryName || '').replace(/\\/gu, '/');
  if (!normalized || normalized.startsWith('/') || normalized.includes('\0')) {
    return true;
  }
  const segments = normalized.split('/');
  return segments.some((segment) => segment === '..');
}

export function readZipEntries(arrayBuffer) {
  if (!arrayBuffer || typeof arrayBuffer.byteLength !== 'number') {
    throw new Error('無效的 MXL 檔案資料。');
  }
  if (arrayBuffer.byteLength > MAX_MXL_ARCHIVE_BYTES) {
    throw new Error(`MXL 壓縮檔大小超過上限 (${Math.round(MAX_MXL_ARCHIVE_BYTES / (1024 * 1024))} MB)。`);
  }
  if (arrayBuffer.byteLength < 22) {
    throw new Error('找不到 MXL 壓縮檔目錄，檔案可能不是有效的 .mxl。');
  }

  const view = new DataView(arrayBuffer);
  const decoder = new TextDecoder('utf-8');
  const minOffset = Math.max(0, view.byteLength - 0xffff - 22);
  let eocdOffset = -1;

  for (let offset = view.byteLength - 22; offset >= minOffset; offset -= 1) {
    const sig = view.getUint32(offset, true);
    if (sig === ZIP64_END_OF_CENTRAL_DIRECTORY || sig === ZIP64_END_OF_CENTRAL_DIRECTORY_LOCATOR) {
      throw new Error('不支援 ZIP64 格式的 MXL 壓縮檔。');
    }
    if (sig === ZIP_END_OF_CENTRAL_DIRECTORY) {
      eocdOffset = offset;
      break;
    }
  }

  if (eocdOffset < 0) {
    throw new Error('找不到 MXL 壓縮檔目錄，檔案可能不是有效的 .mxl。');
  }

  const diskEntryCount = view.getUint16(eocdOffset + 8, true);
  const entryCount = view.getUint16(eocdOffset + 10, true);
  const centralDirSize = view.getUint32(eocdOffset + 12, true);
  let directoryOffset = view.getUint32(eocdOffset + 16, true);

  if (
    entryCount === 0xffff
    || diskEntryCount === 0xffff
    || centralDirSize === 0xffffffff
    || directoryOffset === 0xffffffff
  ) {
    throw new Error('不支援 ZIP64 格式的 MXL 壓縮檔。');
  }

  if (diskEntryCount !== entryCount) {
    throw new Error('MXL 壓縮檔目錄項目數量不一致（不支援多磁碟分割壓縮檔）。');
  }

  if (entryCount > MAX_MXL_ENTRY_COUNT) {
    throw new Error(`MXL 壓縮檔內含過多項目 (${entryCount} > ${MAX_MXL_ENTRY_COUNT})，已拒絕解壓縮。`);
  }

  if (directoryOffset + centralDirSize > eocdOffset) {
    throw new Error('MXL 壓縮檔中央目錄範圍異常。');
  }

  const entries = [];
  const seenNames = new Set();
  let totalDeclaredUncompressed = 0;

  for (let index = 0; index < entryCount; index += 1) {
    if (directoryOffset < 0 || directoryOffset + 46 > view.byteLength) {
      throw new Error('MXL 壓縮檔目錄超出檔案範圍。');
    }
    if (view.getUint32(directoryOffset, true) !== ZIP_CENTRAL_DIRECTORY_HEADER) {
      throw new Error('MXL 壓縮檔目錄格式不正確。');
    }

    const generalPurposeFlags = view.getUint16(directoryOffset + 8, true);
    const compressionMethod = view.getUint16(directoryOffset + 10, true);
    const crc32 = view.getUint32(directoryOffset + 16, true);
    const compressedSize = view.getUint32(directoryOffset + 20, true);
    const uncompressedSize = view.getUint32(directoryOffset + 24, true);
    const fileNameLength = view.getUint16(directoryOffset + 28, true);
    const extraLength = view.getUint16(directoryOffset + 30, true);
    const commentLength = view.getUint16(directoryOffset + 32, true);
    const localHeaderOffset = view.getUint32(directoryOffset + 42, true);

    if ((generalPurposeFlags & 0x0001) !== 0) {
      throw new Error('MXL 壓縮檔已加密，不支援加密的壓縮檔。');
    }

    if (
      compressedSize === 0xffffffff
      || uncompressedSize === 0xffffffff
      || localHeaderOffset === 0xffffffff
    ) {
      throw new Error('不支援 ZIP64 格式的 MXL 壓縮檔。');
    }

    if (compressionMethod !== 0 && compressionMethod !== 8) {
      throw new Error(`不支援的 MXL 壓縮方式：${compressionMethod}`);
    }

    const headerEnd = directoryOffset + 46 + fileNameLength + extraLength + commentLength;
    if (headerEnd > view.byteLength) {
      throw new Error('MXL 壓縮檔目錄項目長度異常。');
    }

    const fileNameBytes = new Uint8Array(arrayBuffer, directoryOffset + 46, fileNameLength);
    const name = decoder.decode(fileNameBytes);

    if (isUnsafeZipPath(name)) {
      throw new Error(`MXL 壓縮檔包含不安全的檔案路徑：${name}`);
    }

    const normalizedNameKey = name.toLowerCase();
    if (seenNames.has(normalizedNameKey)) {
      throw new Error(`MXL 壓縮檔包含重複的檔案項目：${name}`);
    }
    seenNames.add(normalizedNameKey);

    if (uncompressedSize > MAX_MXL_UNCOMPRESSED_BYTES) {
      throw new Error(`MXL 內部檔案 ${name} 解壓後大小超過安全上限。`);
    }

    totalDeclaredUncompressed += uncompressedSize;
    if (totalDeclaredUncompressed > MAX_MXL_UNCOMPRESSED_BYTES) {
      throw new Error('MXL 壓縮檔宣告的總解壓縮大小超過安全上限。');
    }

    if (compressedSize > 0 && uncompressedSize / compressedSize > MAX_MXL_COMPRESSION_RATIO) {
      throw new Error(`MXL 內部檔案 ${name} 壓縮比異常，疑似壓縮炸彈。`);
    }

    entries.push({
      name,
      generalPurposeFlags,
      compressionMethod,
      crc32,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });

    directoryOffset = headerEnd;
  }

  return entries;
}

async function readStreamWithLimit(stream, maxBytes, maxRatio, compressedByteLength, onCancel) {
  const reader = stream.getReader();
  const chunks = [];
  let totalBytes = 0;
  const ratioCap = compressedByteLength > 0
    ? Math.min(maxBytes, Math.max(64 * 1024, compressedByteLength * maxRatio))
    : maxBytes;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
      totalBytes += chunk.byteLength;
      if (totalBytes > maxBytes) {
        onCancel?.('maxBytes');
        throw new Error('MXL 解壓縮資料超過安全上限，已中止解壓縮。');
      }
      if (totalBytes > ratioCap) {
        onCancel?.('maxRatio');
        throw new Error('MXL 解壓縮膨脹比例異常，疑似壓縮炸彈，已中止解壓縮。');
      }
      chunks.push(chunk);
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // Ignore cancel errors after completion.
    }
  }

  const output = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

export async function inflateRaw(bytes, options = {}) {
  if (typeof DecompressionStream !== 'function') {
    throw new Error('此瀏覽器不支援直接解壓縮 .mxl，請改匯入 .musicxml / .xml。');
  }

  const maxBytes = options.maxBytes ?? MAX_MXL_UNCOMPRESSED_BYTES;
  const maxRatio = options.maxRatio ?? MAX_MXL_COMPRESSION_RATIO;
  let decompressor;

  try {
    decompressor = new DecompressionStream('deflate-raw');
  } catch {
    try {
      decompressor = new DecompressionStream('deflate');
    } catch (fallbackError) {
      throw new Error(`MXL 解壓縮失敗：${fallbackError?.message || '此執行環境不支援 deflate-raw 解壓縮'}`, { cause: fallbackError });
    }
  }

  try {
    const stream = new Blob([bytes]).stream().pipeThrough(decompressor);
    return await readStreamWithLimit(stream, maxBytes, maxRatio, bytes.byteLength, options.onCancel);
  } catch (error) {
    if (String(error?.message || '').includes('安全上限') || String(error?.message || '').includes('壓縮炸彈')) {
      throw error;
    }
    throw new Error(`MXL 解壓縮失敗：${error?.message || '不支援此壓縮資料'}`, { cause: error });
  }
}

export async function readZipEntry(arrayBuffer, entry) {
  const view = new DataView(arrayBuffer);
  if (entry.localHeaderOffset < 0 || entry.localHeaderOffset + 30 > view.byteLength) {
    throw new Error(`MXL 內部檔案 ${entry.name} 的標頭偏移超出檔案範圍。`);
  }
  if (view.getUint32(entry.localHeaderOffset, true) !== ZIP_LOCAL_FILE_HEADER) {
    throw new Error(`MXL 內部檔案 ${entry.name} 的標頭格式不正確。`);
  }

  const localFlags = view.getUint16(entry.localHeaderOffset + 6, true);
  const localMethod = view.getUint16(entry.localHeaderOffset + 8, true);
  const localCrc32 = view.getUint32(entry.localHeaderOffset + 14, true);
  const localCompressedSize = view.getUint32(entry.localHeaderOffset + 18, true);
  const localUncompressedSize = view.getUint32(entry.localHeaderOffset + 22, true);
  const fileNameLength = view.getUint16(entry.localHeaderOffset + 26, true);
  const extraLength = view.getUint16(entry.localHeaderOffset + 28, true);

  if ((localFlags & 0x0001) !== 0) {
    throw new Error(`MXL 內部檔案 ${entry.name} 已加密，無法解壓縮。`);
  }

  if (localMethod !== entry.compressionMethod) {
    throw new Error(`MXL 內部檔案 ${entry.name} 的本地標頭與中央目錄壓縮方式不一致。`);
  }

  const hasDataDescriptor = (localFlags & 0x0008) !== 0;
  if (!hasDataDescriptor) {
    if (localCompressedSize !== entry.compressedSize || localUncompressedSize !== entry.uncompressedSize) {
      throw new Error(`MXL 內部檔案 ${entry.name} 的本地標頭與中央目錄大小不一致。`);
    }
    if (entry.crc32 !== undefined && localCrc32 !== entry.crc32) {
      throw new Error(`MXL 內部檔案 ${entry.name} 的本地標頭與中央目錄 CRC32 不一致。`);
    }
  }

  const dataOffset = entry.localHeaderOffset + 30 + fileNameLength + extraLength;
  if (dataOffset < 0 || dataOffset + entry.compressedSize > view.byteLength) {
    throw new Error(`MXL 內部檔案 ${entry.name} 的資料範圍超出壓縮檔長度。`);
  }

  const compressedBytes = new Uint8Array(arrayBuffer, dataOffset, entry.compressedSize);
  let extractedBytes;

  if (entry.compressionMethod === 0) {
    if (compressedBytes.byteLength > MAX_MXL_UNCOMPRESSED_BYTES) {
      throw new Error(`MXL 內部檔案 ${entry.name} 大小超過安全上限。`);
    }
    extractedBytes = compressedBytes;
  } else if (entry.compressionMethod === 8) {
    extractedBytes = await inflateRaw(compressedBytes);
  } else {
    throw new Error(`不支援的 MXL 壓縮方式：${entry.compressionMethod}`);
  }

  if (entry.uncompressedSize !== undefined && extractedBytes.byteLength !== entry.uncompressedSize) {
    throw new Error(`MXL 內部檔案 ${entry.name} 解壓後大小 (${extractedBytes.byteLength}) 與目錄宣告 (${entry.uncompressedSize}) 不符。`);
  }

  if (entry.crc32 !== undefined && entry.crc32 !== 0) {
    const actualCrc32 = computeCrc32(extractedBytes);
    if (actualCrc32 !== (entry.crc32 >>> 0)) {
      throw new Error(`MXL 內部檔案 ${entry.name} CRC32 校驗失敗，壓縮資料可能已損毀。`);
    }
  }

  return extractedBytes;
}

function readContainerRootPath(containerXml) {
  const document = new DOMParser().parseFromString(String(containerXml ?? '').replace(/^\uFEFF/u, ''), 'application/xml');
  const rootFile = Array.from(document.getElementsByTagName('*'))
    .find((element) => element.localName === 'rootfile' && element.hasAttribute('full-path'));
  return rootFile?.getAttribute('full-path') || '';
}

function decodeUtf8(bytes) {
  return new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/u, '');
}

export async function readMusicXmlFile(file) {
  const name = file?.name?.toLowerCase() || '';

  if (name.endsWith('.musicxml') || name.endsWith('.xml')) {
    if (typeof file?.size === 'number' && file.size > MAX_MXL_UNCOMPRESSED_BYTES) {
      throw new Error(`MusicXML 檔案大小超過安全上限 (${Math.round(MAX_MXL_UNCOMPRESSED_BYTES / (1024 * 1024))} MB)。`);
    }
    return {
      xmlText: String(await file.text()).replace(/^\uFEFF/u, ''),
      extractedFileName: file.name,
      sourceType: 'MusicXML',
    };
  }

  if (!name.endsWith('.mxl')) {
    throw new Error('只支援 .musicxml、.xml、.mxl 檔案。');
  }

  if (typeof file?.size === 'number' && file.size > MAX_MXL_ARCHIVE_BYTES) {
    throw new Error(`MXL 壓縮檔大小超過上限 (${Math.round(MAX_MXL_ARCHIVE_BYTES / (1024 * 1024))} MB)。`);
  }

  const arrayBuffer = await file.arrayBuffer();
  const entries = readZipEntries(arrayBuffer).filter((entry) => !entry.name.endsWith('/'));
  const containerEntry = entries.find((entry) => entry.name.toLowerCase() === 'meta-inf/container.xml');
  let musicXmlEntry = null;

  if (containerEntry) {
    const containerXml = decodeUtf8(await readZipEntry(arrayBuffer, containerEntry));
    const rootPath = readContainerRootPath(containerXml);
    musicXmlEntry = entries.find((entry) => entry.name === rootPath);
  }

  musicXmlEntry ||= entries.find((entry) => /\.(musicxml|xml)$/iu.test(entry.name) && !entry.name.toLowerCase().startsWith('meta-inf/'));

  if (!musicXmlEntry) {
    throw new Error('MXL 內找不到 MusicXML 主譜檔。');
  }

  return {
    xmlText: decodeUtf8(await readZipEntry(arrayBuffer, musicXmlEntry)),
    extractedFileName: musicXmlEntry.name.split('/').pop() || file.name.replace(/\.mxl$/iu, '.musicxml'),
    sourceType: 'MXL',
  };
}
