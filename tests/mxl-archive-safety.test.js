import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {
  computeCrc32,
  inflateRaw,
  MAX_MXL_ENTRY_COUNT,
  MAX_MXL_UNCOMPRESSED_BYTES,
  readZipEntries,
  readZipEntry,
} from '../src/utils/musicXmlArchive.js';
import {
  deleteScore,
  deleteScoresInBatches,
  deleteUserAccountAndData,
  linkOrSignInWithGoogle,
  publishScore,
  saveScore,
} from '../src/services/firebase.js';

function createSyntheticZipBuffer({
  entryCount = 1,
  entryName = 'score.musicxml',
  compressedBytes = null,
  compressedSize = 16,
  uncompressedSize = 32,
  compressionMethod = 8,
  generalPurposeFlags = 0,
  localGeneralPurposeFlags = null,
  localCompressionMethod = null,
  localCompressedSize = null,
  localUncompressedSize = null,
  crc32 = 0,
  localCrc32 = null,
  eocdEntryCount = null,
  eocdDiskEntryCount = null,
} = {}) {
  const nameBytes = new TextEncoder().encode(entryName);
  const payload = compressedBytes instanceof Uint8Array
    ? compressedBytes
    : new Uint8Array(compressedSize);
  const actualCompressedSize = compressedBytes instanceof Uint8Array
    ? compressedBytes.byteLength
    : compressedSize;
  const centralDirEntrySize = 46 + nameBytes.byteLength;
  const totalCentralDirSize = centralDirEntrySize * entryCount;
  const eocdSize = 22;
  const localHeaderSize = 30 + nameBytes.byteLength + payload.byteLength;
  const buffer = new ArrayBuffer(localHeaderSize + totalCentralDirSize + eocdSize);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  // Local file header
  view.setUint32(0, 0x04034b50, true);
  view.setUint16(6, localGeneralPurposeFlags ?? generalPurposeFlags, true);
  view.setUint16(8, localCompressionMethod ?? compressionMethod, true);
  view.setUint32(14, localCrc32 ?? crc32, true);
  view.setUint32(18, localCompressedSize ?? actualCompressedSize, true);
  view.setUint32(22, localUncompressedSize ?? uncompressedSize, true);
  view.setUint16(26, nameBytes.byteLength, true);
  view.setUint16(28, 0, true);
  bytes.set(nameBytes, 30);
  bytes.set(payload, 30 + nameBytes.byteLength);

  // Central directory entries
  let offset = localHeaderSize;
  for (let index = 0; index < entryCount; index += 1) {
    const itemNameBytes = entryCount > 1 && entryName === 'unique'
      ? new TextEncoder().encode(`file-${index}.xml`)
      : nameBytes;
    view.setUint32(offset, 0x02014b50, true);
    view.setUint16(offset + 8, generalPurposeFlags, true);
    view.setUint16(offset + 10, compressionMethod, true);
    view.setUint32(offset + 16, crc32, true);
    view.setUint32(offset + 20, actualCompressedSize, true);
    view.setUint32(offset + 24, uncompressedSize, true);
    view.setUint16(offset + 28, itemNameBytes.byteLength, true);
    view.setUint16(offset + 30, 0, true);
    view.setUint16(offset + 32, 0, true);
    view.setUint32(offset + 42, 0, true);
    bytes.set(itemNameBytes, offset + 46);
    offset += 46 + itemNameBytes.byteLength;
  }

  // End of Central Directory (EOCD)
  view.setUint32(offset, 0x06054b50, true);
  view.setUint16(offset + 8, eocdDiskEntryCount ?? eocdEntryCount ?? entryCount, true);
  view.setUint16(offset + 10, eocdEntryCount ?? entryCount, true);
  view.setUint32(offset + 12, offset - localHeaderSize, true);
  view.setUint32(offset + 16, localHeaderSize, true);

  return buffer;
}

test('readZipEntries parses valid MXL central directory entries', () => {
  const buffer = createSyntheticZipBuffer({
    entryCount: 1,
    entryName: 'score.musicxml',
    compressedSize: 20,
    uncompressedSize: 60,
  });
  const entries = readZipEntries(buffer);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].name, 'score.musicxml');
  assert.equal(entries[0].uncompressedSize, 60);
});

test('readZipEntries rejects MXL archives with excessive entry count', () => {
  const buffer = createSyntheticZipBuffer({
    entryCount: MAX_MXL_ENTRY_COUNT + 5,
    entryName: 'a.xml',
  });
  assert.throws(
    () => readZipEntries(buffer),
    /過多項目/u,
  );
});

test('readZipEntries rejects MXL archives with path traversal entries', () => {
  const buffer = createSyntheticZipBuffer({
    entryCount: 1,
    entryName: '../../etc/passwd',
  });
  assert.throws(
    () => readZipEntries(buffer),
    /不安全的檔案路徑/u,
  );
});

test('readZipEntries rejects ZIP64 sentinel headers, encrypted entries, and duplicate entry names', () => {
  const zip64Buffer = createSyntheticZipBuffer({
    entryCount: 1,
    entryName: 'score.musicxml',
    eocdEntryCount: 0xffff,
    eocdDiskEntryCount: 0xffff,
  });
  assert.throws(
    () => readZipEntries(zip64Buffer),
    /不支援 ZIP64/u,
  );

  const encryptedBuffer = createSyntheticZipBuffer({
    entryCount: 1,
    entryName: 'secret.musicxml',
    generalPurposeFlags: 0x0001,
  });
  assert.throws(
    () => readZipEntries(encryptedBuffer),
    /已加密/u,
  );

  const duplicateBuffer = createSyntheticZipBuffer({
    entryCount: 2,
    entryName: 'duplicate.musicxml',
  });
  assert.throws(
    () => readZipEntries(duplicateBuffer),
    /重複的檔案項目/u,
  );
});

test('readZipEntries rejects MXL entries with suspicious compression ratio or oversized uncompressed bytes', () => {
  const ratioBombBuffer = createSyntheticZipBuffer({
    entryCount: 1,
    entryName: 'bomb.xml',
    compressedSize: 100,
    uncompressedSize: 50000,
  });
  assert.throws(
    () => readZipEntries(ratioBombBuffer),
    /壓縮比異常|壓縮炸彈/u,
  );

  const oversizedBuffer = createSyntheticZipBuffer({
    entryCount: 1,
    entryName: 'huge.xml',
    compressedSize: 4096,
    uncompressedSize: MAX_MXL_UNCOMPRESSED_BYTES + 1024,
  });
  assert.throws(
    () => readZipEntries(oversizedBuffer),
    /超過安全上限|超過上限/u,
  );
});

test('readZipEntry validates CRC32 integrity and local vs central header consistency', async () => {
  const xmlBytes = new TextEncoder().encode('<score-partwise version="3.1"/>');
  const deflated = new Uint8Array(zlib.deflateRawSync(xmlBytes));
  const validCrc = computeCrc32(xmlBytes);

  const validBuffer = createSyntheticZipBuffer({
    entryName: 'score.musicxml',
    compressedBytes: deflated,
    uncompressedSize: xmlBytes.byteLength,
    compressionMethod: 8,
    crc32: validCrc,
  });
  const [validEntry] = readZipEntries(validBuffer);
  const extracted = await readZipEntry(validBuffer, validEntry);
  assert.deepEqual(extracted, xmlBytes);

  // Corrupted CRC32 must be rejected
  const corruptCrcBuffer = createSyntheticZipBuffer({
    entryName: 'score.musicxml',
    compressedBytes: deflated,
    uncompressedSize: xmlBytes.byteLength,
    compressionMethod: 8,
    crc32: (validCrc ^ 0x12345678) >>> 0,
  });
  const [corruptEntry] = readZipEntries(corruptCrcBuffer);
  await assert.rejects(
    () => readZipEntry(corruptCrcBuffer, corruptEntry),
    /CRC32 校驗失敗/u,
  );

  // Mismatched local vs central header uncompressedSize must be rejected
  const mismatchedHeaderBuffer = createSyntheticZipBuffer({
    entryName: 'score.musicxml',
    compressedBytes: deflated,
    uncompressedSize: xmlBytes.byteLength,
    localUncompressedSize: xmlBytes.byteLength + 10,
    compressionMethod: 8,
    crc32: validCrc,
  });
  const [mismatchedEntry] = readZipEntries(mismatchedHeaderBuffer);
  await assert.rejects(
    () => readZipEntry(mismatchedHeaderBuffer, mismatchedEntry),
    /本地標頭與中央目錄大小不一致/u,
  );
});

test('inflateRaw aborts streaming decompression mid-stream and invokes onCancel when inflated stream exceeds maxBytes', async () => {
  const rawPayload = new Uint8Array(128 * 1024);
  const deflated = zlib.deflateRawSync(rawPayload);
  let cancelReason = null;

  await assert.rejects(
    () => inflateRaw(new Uint8Array(deflated), {
      maxBytes: 16 * 1024,
      maxRatio: 1000,
      onCancel: (reason) => {
        cancelReason = reason;
      },
    }),
    /超過安全上限|壓縮炸彈/u,
  );
  assert.equal(cancelReason, 'maxBytes');
});

function createMockFirebaseCtx({
  failCommit = false,
  failGetDocs = false,
  existingData = null,
  existingDocsById = null,
  currentUser = null,
  linkError = null,
  signInUser = null,
  deleteUserError = null,
  reauthError = null,
} = {}) {
  const operations = [];
  const committedBatchSizes = [];
  const uploadedStoragePaths = [];
  const deletedStoragePaths = [];
  const setDocCalls = [];
  let reauthCalls = 0;
  let deleteUserCalls = 0;

  return {
    appId: 'test-app',
    db: {},
    storage: {},
    auth: { currentUser },
    operations,
    committedBatchSizes,
    uploadedStoragePaths,
    deletedStoragePaths,
    setDocCalls,
    getReauthCalls: () => reauthCalls,
    getDeleteUserCalls: () => deleteUserCalls,
    GoogleAuthProvider: class MockGoogleAuthProvider {},
    collection: (_db, ...segments) => ({ path: segments.join('/') }),
    doc: (_db, ...segments) => ({ path: segments.join('/') }),
    setDoc: async (ref, data) => {
      setDocCalls.push({ path: ref.path, data: structuredClone(data) });
    },
    getDoc: async (ref) => {
      const id = ref.path.split('/').pop();
      const specific = existingDocsById?.[ref.path] ?? existingDocsById?.[id] ?? existingData;
      return {
        id,
        exists: () => Boolean(specific),
        data: () => specific || { path: ref.path },
      };
    },
    getDocs: async () => {
      if (failGetDocs) {
        throw new Error('Firestore getDocs failed');
      }
      return {
        docs: existingDocsById
          ? Object.entries(existingDocsById)
            .filter(([key]) => !key.includes('/'))
            .map(([id, data]) => ({
              id,
              data: () => data,
            }))
          : [],
      };
    },
    serverTimestamp: () => 'SERVER_TIMESTAMP',
    storageRef: (_storage, path) => ({ path }),
    uploadString: async (ref) => {
      uploadedStoragePaths.push(ref.path);
    },
    getDownloadURL: async (ref) => `https://firebasestorage.googleapis.com/v0/b/demo-hina.appspot.com/o/${encodeURIComponent(ref.path)}?alt=media`,
    deleteObject: async (ref) => {
      deletedStoragePaths.push(ref.path);
    },
    linkWithPopup: async () => {
      if (linkError) throw linkError;
      return { user: { ...currentUser, isAnonymous: false, email: 'linked@example.com' } };
    },
    signInWithPopup: async () => {
      if (linkError && !signInUser) throw linkError;
      return { user: signInUser || { uid: 'google-uid-999', isAnonymous: false, email: 'user@example.com' } };
    },
    reauthenticateWithPopup: async () => {
      reauthCalls += 1;
      if (reauthError) throw reauthError;
      if (currentUser?.metadata) {
        currentUser.metadata.lastSignInTime = new Date().toISOString();
      }
    },
    deleteUser: async () => {
      deleteUserCalls += 1;
      if (deleteUserError) throw deleteUserError;
    },
    writeBatch: () => {
      const staged = [];
      return {
        set: (ref, data) => {
          staged.push({ type: 'set', path: ref.path, data });
        },
        update: (ref, data) => {
          staged.push({ type: 'update', path: ref.path, data });
        },
        delete: (ref) => {
          staged.push({ type: 'delete', path: ref.path });
        },
        commit: async () => {
          if (failCommit) {
            throw new Error('Batch commit failed');
          }
          committedBatchSizes.push(staged.length);
          operations.push(...staged);
        },
      };
    },
  };
}

test('saveScore commits score and scoreSummary atomically via writeBatch', async () => {
  const ctx = createMockFirebaseCtx();
  const savedId = await saveScore(ctx, 'user-1', 'Test Song', {
    id: 'song-1',
    rawText: '1 2 3 4',
    sourceType: 'text',
  });

  assert.equal(savedId, 'song-1');
  assert.equal(ctx.operations.length, 2);
  assert.deepEqual(
    ctx.operations.map((op) => op.path),
    [
      'artifacts/test-app/users/user-1/scores/song-1',
      'artifacts/test-app/users/user-1/scoreSummaries/song-1',
    ],
  );
});

test('versioned Storage upload preserves previous Storage file on rollback and deletes previous file only after commit succeeds', async () => {
  const previousPath = 'artifacts/test-app/users/user-1/scores/large-song-1/score-old-v1.json';
  const largeRawText = '1 2 3 4 5 6 7 8\n'.repeat(36000); // > 500 KB threshold for Storage offload

  // 1. When Firestore commit fails, rollback deletes ONLY the new versioned object, leaving previousPath intact
  const failingCtx = createMockFirebaseCtx({
    failCommit: true,
    existingDocsById: {
      'large-song-1': {
        id: 'large-song-1',
        createdAt: 'OLD_TIMESTAMP',
        contentStorage: { path: previousPath },
      },
    },
  });

  await assert.rejects(
    () => saveScore(failingCtx, 'user-1', 'Large Song', {
      id: 'large-song-1',
      rawText: largeRawText,
      sourceType: 'text',
    }),
    /Batch commit failed/u,
  );

  assert.equal(failingCtx.uploadedStoragePaths.length, 1);
  const newUploadedPath = failingCtx.uploadedStoragePaths[0];
  assert.notEqual(newUploadedPath, previousPath);
  assert.match(newUploadedPath, /\/score-[A-Za-z0-9._-]+\.json$/u);
  assert.deepEqual(failingCtx.deletedStoragePaths, [newUploadedPath]);
  assert.equal(failingCtx.deletedStoragePaths.includes(previousPath), false);

  // 2. When Firestore commit succeeds, previousPath is cleaned up AFTER commit and the new versioned path is kept
  const succeedingCtx = createMockFirebaseCtx({
    failCommit: false,
    existingDocsById: {
      'large-song-1': {
        id: 'large-song-1',
        createdAt: 'OLD_TIMESTAMP',
        contentStorage: { path: previousPath },
      },
    },
  });

  await saveScore(succeedingCtx, 'user-1', 'Large Song', {
    id: 'large-song-1',
    rawText: largeRawText,
    sourceType: 'text',
  });

  assert.equal(succeedingCtx.uploadedStoragePaths.length, 1);
  assert.deepEqual(succeedingCtx.deletedStoragePaths, [previousPath]);
});

test('publishScore preserves existing private createdAt while assigning fresh serverTimestamp createdAt to newly published public docs', async () => {
  const ctx = createMockFirebaseCtx({
    existingDocsById: {
      'artifacts/test-app/users/user-1/scores/song-2': {
        id: 'song-2',
        title: 'Shared Song',
        createdAt: 'PRIVATE_CREATED_AT_T1',
      },
    },
  });
  const result = await publishScore(ctx, 'user-1', 'Shared Song', {
    id: 'song-2',
    rawText: '1 2 3 4 5',
    sourceType: 'text',
  });

  assert.equal(result.privateId, 'song-2');
  assert.equal(result.publicId, 'user-1_song-2');
  assert.equal(ctx.operations.length, 4);

  const privateScoreOp = ctx.operations.find((op) => op.path === 'artifacts/test-app/users/user-1/scores/song-2');
  const publicScoreOp = ctx.operations.find((op) => op.path === 'artifacts/test-app/publicScores/user-1_song-2');
  const publicSummaryOp = ctx.operations.find((op) => op.path === 'artifacts/test-app/publicScoreSummaries/user-1_song-2');

  assert.equal(privateScoreOp.data.createdAt, 'PRIVATE_CREATED_AT_T1');
  assert.equal(publicScoreOp.data.createdAt, 'SERVER_TIMESTAMP');
  assert.equal(publicSummaryOp.data.createdAt, 'SERVER_TIMESTAMP');
});

test('deleteScore deletes private and public documents atomically and cleans up Storage object', async () => {
  const ctx = createMockFirebaseCtx({
    existingData: {
      isPublic: true,
      publicId: 'user-1_song-3',
      contentStorage: {
        path: 'artifacts/test-app/users/user-1/scores/song-3/score-v1.json',
      },
    },
  });

  await deleteScore(ctx, 'user-1', 'song-3');

  assert.equal(ctx.operations.length, 4);
  assert.deepEqual(
    ctx.operations.map((op) => op.path),
    [
      'artifacts/test-app/users/user-1/scores/song-3',
      'artifacts/test-app/users/user-1/scoreSummaries/song-3',
      'artifacts/test-app/publicScores/user-1_song-3',
      'artifacts/test-app/publicScoreSummaries/user-1_song-3',
    ],
  );
  assert.deepEqual(ctx.deletedStoragePaths, [
    'artifacts/test-app/users/user-1/scores/song-3/score-v1.json',
  ]);
});

test('deleteScoresInBatches chunks large deletions below Firestore 500-operation limit', async () => {
  const existingDocsById = {};
  const scoreIds = [];
  for (let i = 0; i < 150; i += 1) {
    const id = `bulk-score-${i}`;
    scoreIds.push(id);
    existingDocsById[id] = {
      id,
      isPublic: true,
      publicId: `user-1_${id}`,
    };
  }
  const ctx = createMockFirebaseCtx({ existingDocsById });
  // 150 public scores * 4 docs each = 600 delete operations -> must split into 2 batches (400 + 200)
  const result = await deleteScoresInBatches(ctx, 'user-1', scoreIds);

  assert.equal(result.deletedCount, 150);
  assert.equal(result.committedBatches, 2);
  assert.deepEqual(ctx.committedBatchSizes, [400, 200]);
  assert.ok(ctx.committedBatchSizes.every((size) => size <= 500));
});

test('linkOrSignInWithGoogle records migration ledger, preserves public status, and aborts before account switch if anonymous read fails', async () => {
  // 1. Direct link preserves anonymous UID
  const directCtx = createMockFirebaseCtx({
    currentUser: { uid: 'anon-123456', isAnonymous: true },
  });
  const linkedUser = await linkOrSignInWithGoogle(directCtx);
  assert.equal(linkedUser.uid, 'anon-123456');
  assert.equal(linkedUser.isAnonymous, false);

  // 2. Credential conflict migrates both private and public anonymous scores and writes migration ledger
  const conflictError = new Error('Credential already in use');
  conflictError.code = 'auth/credential-already-in-use';
  const conflictCtx = createMockFirebaseCtx({
    currentUser: { uid: 'anon-654321', isAnonymous: true },
    existingDocsById: {
      'draft-1': {
        id: 'draft-1',
        title: 'Anonymous Draft',
        rawText: '1 2 3 5',
        sourceType: 'text',
        isPublic: false,
      },
      'pub-1': {
        id: 'pub-1',
        title: 'Anonymous Public Song',
        rawText: '5 6 7 1',
        sourceType: 'text',
        isPublic: true,
        publicId: 'anon-654321_pub-1',
      },
    },
    linkError: conflictError,
    signInUser: { uid: 'google-existing-uid', isAnonymous: false, email: 'existing@example.com' },
  });
  const signedInUser = await linkOrSignInWithGoogle(conflictCtx);
  assert.equal(signedInUser.uid, 'google-existing-uid');
  assert.equal(signedInUser.migrationReport?.status, 'completed');
  assert.equal(signedInUser.migrationReport?.completedCount, 2);
  assert.ok(
    conflictCtx.operations.some((op) => op.path === 'artifacts/test-app/users/google-existing-uid/scores/draft-1-migrated-anon-6'),
  );
  assert.ok(
    conflictCtx.operations.some((op) => op.path === 'artifacts/test-app/publicScores/google-existing-uid_pub-1-migrated-anon-6'),
  );
  assert.ok(
    conflictCtx.setDocCalls.some((call) => call.path === 'artifacts/test-app/users/google-existing-uid/migrations/anon_anon-654321_to_google-existing-uid' && call.data.status === 'completed'),
  );

  // 3. If reading anonymous scores fails, abort BEFORE calling signInWithPopup so anonymous data is not orphaned
  const readFailCtx = createMockFirebaseCtx({
    currentUser: { uid: 'anon-safe', isAnonymous: true },
    failGetDocs: true,
    linkError: conflictError,
  });
  await assert.rejects(
    () => linkOrSignInWithGoogle(readFailCtx),
    /無法完整讀取目前匿名帳號的雲端譜面/u,
  );
  assert.equal(readFailCtx.auth.currentUser.uid, 'anon-safe');
});

test('deleteUserAccountAndData verifies recent login and full enumeration BEFORE deleting any cloud scores', async () => {
  // 1. Stale login where reauthentication is rejected must NOT delete any cloud scores
  const staleUser = {
    uid: 'user-stale',
    isAnonymous: false,
    metadata: { lastSignInTime: new Date(Date.now() - 20 * 60 * 1000).toISOString() },
  };
  const reauthFailError = new Error('Popup closed during reauth');
  reauthFailError.code = 'auth/popup-closed-by-user';
  const staleCtx = createMockFirebaseCtx({
    currentUser: staleUser,
    existingDocsById: {
      'song-a': { id: 'song-a', isPublic: false },
    },
    reauthError: reauthFailError,
  });

  await assert.rejects(
    () => deleteUserAccountAndData(staleCtx, 'user-stale', ['song-a']),
    (error) => {
      assert.equal(error.dataPreserved, true);
      return true;
    },
  );
  assert.equal(staleCtx.operations.length, 0);
  assert.equal(staleCtx.getDeleteUserCalls(), 0);

  // 2. Enumeration failure must abort BEFORE deleting partial UI scoreIds
  const enumFailCtx = createMockFirebaseCtx({
    currentUser: {
      uid: 'user-enum-fail',
      isAnonymous: false,
      metadata: { lastSignInTime: new Date().toISOString() },
    },
    failGetDocs: true,
  });
  await assert.rejects(
    () => deleteUserAccountAndData(enumFailCtx, 'user-enum-fail', ['partial-ui-score']),
    /無法取得完整的雲端待刪資料清單/u,
  );
  assert.equal(enumFailCtx.operations.length, 0);
  assert.equal(enumFailCtx.getDeleteUserCalls(), 0);

  // 3. Stale login where reauthentication succeeds proceeds to clean up all enumerated scores and delete account
  const reauthSuccessCtx = createMockFirebaseCtx({
    currentUser: {
      uid: 'user-reauth-ok',
      isAnonymous: false,
      metadata: { lastSignInTime: new Date(Date.now() - 20 * 60 * 1000).toISOString() },
    },
    existingDocsById: {
      'song-a': { id: 'song-a', isPublic: false },
    },
  });
  const result = await deleteUserAccountAndData(reauthSuccessCtx, 'user-reauth-ok', ['song-a']);
  assert.equal(reauthSuccessCtx.getReauthCalls(), 1);
  assert.equal(result.deletedCount, 1);
  assert.equal(reauthSuccessCtx.getDeleteUserCalls(), 1);
});

test('fetchStoredScoreRawText and isAllowedStorageDownloadUrl block untrusted origins and oversized payloads', async () => {
  const { fetchStoredScoreRawText, isAllowedStorageDownloadUrl } = await import('../src/services/firebase.js');
  assert.equal(isAllowedStorageDownloadUrl('https://firebasestorage.googleapis.com/v0/b/proj/o/score.json'), true);
  assert.equal(isAllowedStorageDownloadUrl('http://localhost:9199/v0/b/proj/o/score.json'), true);
  assert.equal(isAllowedStorageDownloadUrl('https://evil.attacker.example/score.json'), false);
  assert.equal(isAllowedStorageDownloadUrl('https://storage.example/score.json'), false);
  assert.equal(isAllowedStorageDownloadUrl('javascript:alert(1)'), false);

  await assert.rejects(
    () => fetchStoredScoreRawText({
      contentStorage: { downloadUrl: 'https://evil.attacker.example/score.json' },
    }),
    /不允許的雲端譜面下載來源/u,
  );
});

test('Firebase config validation rejects placeholder YOUR_API_KEY values and returns valid provisioned config when available', async () => {
  const {
    getFirebaseConfig,
    isPlaceholderFirebaseValue,
    validateFirebaseConfig,
  } = await import('../src/config/appConfig.js');
  const placeholderResult = validateFirebaseConfig('', {
    VITE_FIREBASE_API_KEY: 'YOUR_API_KEY',
    VITE_FIREBASE_AUTH_DOMAIN: 'demo.firebaseapp.com',
    VITE_FIREBASE_PROJECT_ID: 'demo',
    VITE_FIREBASE_STORAGE_BUCKET: 'demo.appspot.com',
    VITE_FIREBASE_MESSAGING_SENDER_ID: '123456',
    VITE_FIREBASE_APP_ID: '1:123456:web:abcdef',
  });
  assert.equal(placeholderResult.config, null);
  assert.match(placeholderResult.error || '', /缺少 Firebase 設定|範例預設值/u);

  const activeConfig = getFirebaseConfig();
  if (activeConfig) {
    assert.equal(isPlaceholderFirebaseValue(activeConfig.apiKey), false);
    assert.ok(activeConfig.projectId);
  }
});

test('inflateRaw preserves deflate-raw stream errors without masking them behind deflate zlib header fallback', async () => {
  const corruptedDeflateRaw = new Uint8Array([0xff, 0xff, 0xff, 0xff, 0x00, 0x01, 0x02]);
  await assert.rejects(
    () => inflateRaw(corruptedDeflateRaw),
    (error) => {
      assert.match(error.message, /MXL 解壓縮失敗/u);
      // Must NOT fall through to 'deflate' and complain about zlib header check
      assert.doesNotMatch(error.message, /incorrect header check/iu);
      return true;
    },
  );
});

test('exportScoreToEsp32SongTxt generates valid monophonic MIDI_NOTE,DURATION_MS,GAP_MS lines for Hina Lyre ESP32 SD card', async () => {
  const { exportScoreToEsp32SongTxt } = await import('../src/utils/esp32SongExporter.js');
  const slimScore = {
    version: '3.2-ultra-slim',
    meta: {
      title: 'Lyre Hardware Test',
      displayTitle: 'Lyre Hardware Test',
    },
    transport: {
      bpm: 120,
      timeSigNum: 4,
      timeSigDen: 4,
      resolution: 480,
    },
    playback: {
      globalKeyOffset: 0,
      accidentals: {},
    },
    tracks: [['Melody', 0, 'acoustic_grand_piano']],
    notes: [
      // Start at tick 0: C4 (MIDI 60), quarter note (480 ticks = 500ms at 120 BPM)
      [0, 480, 60, 0.85, 0],
      // Chord at tick 480: E4 (64) + G4 (67) -> highest note (67) selected for monophonic VS1053B /song.txt
      [480, 480, 64, 0.85, 0],
      [480, 480, 67, 0.85, 0],
      // Note after a 240-tick (250ms) rest at tick 1200: C5 (72)
      [1200, 480, 72, 0.85, 0],
    ],
  };

  // Default v4.2 export preserves chords as NOTE1+NOTE2,DURATION_MS,GAP_MS
  const polyTxt = exportScoreToEsp32SongTxt(slimScore);
  const polyLines = polyTxt
    .trim()
    .split('\n')
    .filter((line) => !line.startsWith('#'));
  assert.equal(polyLines.length, 3);
  assert.equal(polyLines[1].split(',')[0], '64+67');

  // Monophonic compatibility mode collapses simultaneous chord notes to the highest pitch
  const songTxt = exportScoreToEsp32SongTxt(slimScore, { polyphonic: false });
  const lines = songTxt
    .trim()
    .split('\n')
    .filter((line) => !line.startsWith('#'));

  assert.equal(lines.length, 3);
  const parsed = lines.map((line) => line.split(',').map(Number));

  // Line 1: MIDI 60 (C4), ~495ms duration, ~5ms gap before tick 480 (500ms)
  assert.equal(parsed[0][0], 60);
  assert.ok(parsed[0][1] >= 450 && parsed[0][1] <= 500);
  assert.equal(parsed[0][1] + parsed[0][2], 500);

  // Line 2: Highest chord note MIDI 67 (G4), 500ms duration, 250ms gap before tick 1200 (1250ms)
  assert.equal(parsed[1][0], 67);
  assert.equal(parsed[1][1], 500);
  assert.equal(parsed[1][2], 250);

  // Line 3: MIDI 72 (C5), 500ms duration, 120ms tail gap
  assert.equal(parsed[2][0], 72);
  assert.equal(parsed[2][1], 500);
  assert.equal(parsed[2][2], 120);

  // Verify Channel 9/10 percussion and muted orchestra tracks are excluded from ESP32 monophonic export
  const multiTrackWithDrums = {
    version: '3.2-ultra-slim',
    meta: { title: 'Drums & Muted Track Test' },
    transport: { bpm: 120, timeSigNum: 4, timeSigDen: 4, resolution: 480 },
    tracks: [
      ['Lead Melody', 0, 'piano', 0],
      ['Muted Harmony', 1, 'strings', 40],
      ['Drum Kit', 9, 'drums', 0],
    ],
    notes: [
      [0, 480, 64, 0.9, 0],   // Lead E4 (64)
      [0, 480, 76, 0.9, 1],   // Muted E5 (76) -> should be excluded when track 1 is muted
      [0, 480, 36, 0.95, 2],  // Kick drum (36 on ch 9) -> must be excluded, never snapped to C3 (48)
      [480, 480, 38, 0.95, 2], // Snare drum alone at tick 480 -> must be excluded
    ],
  };

  const filteredTxt = exportScoreToEsp32SongTxt(multiTrackWithDrums, {
    playbackMode: 'orchestra',
    instrumentConfig: {
      orchestra: {
        0: { active: true, volume: 1 },
        1: { active: false, volume: 0 },
        2: { active: true, volume: 1 },
      },
    },
  });
  const filteredLines = filteredTxt
    .trim()
    .split('\n')
    .filter((line) => !line.startsWith('#'));

  assert.equal(filteredLines.length, 1);
  assert.equal(Number(filteredLines[0].split(',')[0]), 64);
});




