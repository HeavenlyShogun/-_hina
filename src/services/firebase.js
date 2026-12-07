import { appCheckSiteKey, appId, getFirebaseConfig, getFirebaseConfigError, initialAuthToken } from '../config/appConfig.js';
import { DEFAULT_SCORE_NAME } from '../config/branding.js';
import {
  createScoreDocument,
  sanitizeReferenceUrl,
  SCORE_SOURCE_TYPES,
  serializeScoreContent,
} from '../utils/scoreDocument.js';

let firebaseContextPromise;
export const SCORE_COMPILER_VERSION = 'wind-poetry-score-compiler@2';
const SCORE_LIST_LIMIT = 200;
const FIRESTORE_SCORE_SAFE_BYTES = 850 * 1024;
const FIRESTORE_SCORE_STORAGE_THRESHOLD_BYTES = 500 * 1024;
export const MAX_STORAGE_DOWNLOAD_BYTES = 20 * 1024 * 1024;
const DEFAULT_STORAGE_FETCH_TIMEOUT_MS = 15000;
const RECENT_LOGIN_MAX_AGE_MS = 5 * 60 * 1000;
const SCORE_STORAGE_CONTENT_TYPE = 'application/json; charset=utf-8';
export const OperationType = Object.freeze({
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
});

export function handleFirestoreError(error, operationType, path, authInstance = null) {
  const currentUser = authInstance?.currentUser ?? null;
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: currentUser?.uid ?? null,
      email: currentUser?.email ?? null,
      emailVerified: currentUser?.emailVerified ?? null,
      isAnonymous: currentUser?.isAnonymous ?? null,
      tenantId: currentUser?.tenantId ?? null,
      providerInfo: currentUser?.providerData?.map((provider) => ({
        providerId: provider.providerId,
        email: provider.email,
      })) ?? [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  return errInfo;
}

export function isFirebasePermissionError(error = {}) {
  const code = String(error?.code ?? '');
  const message = String(error?.message ?? error ?? '');

  return code === 'permission-denied'
    || code.endsWith('/permission-denied')
    || message.includes('permission-denied')
    || message.includes('Missing or insufficient permissions');
}

export function logFirebasePermissionDebugHint(error) {
  if (isFirebasePermissionError(error)) {
    console.warn('Firestore 權限提示：請確認已使用 Google 帳號登入且 firestore.rules 已正確部署。');
  }
}

function createPublicScoreId(uid, id) {
  const safeUid = encodeURIComponent(String(uid || 'anonymous'));
  const safeId = encodeURIComponent(String(id || 'score'));
  return `${safeUid}_${safeId}`;
}

function createStorageVersionToken() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function isAllowedStorageDownloadUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return false;
  }
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol === 'http:') {
    return host === 'localhost' || host === '127.0.0.1';
  }
  if (parsed.protocol !== 'https:') {
    return false;
  }

  return host === 'firebasestorage.googleapis.com'
    || host === 'storage.googleapis.com'
    || host.endsWith('.firebasestorage.app')
    || host.endsWith('.appspot.com');
}

async function createFirebaseContext() {
  const configError = getFirebaseConfigError();
  if (configError) {
    return null;
  }

  const firebaseConfig = getFirebaseConfig();
  if (!firebaseConfig) {
    return null;
  }

  const [
    { initializeApp, getApps, getApp },
    {
      getAuth,
      onAuthStateChanged,
      signInWithCustomToken,
      GoogleAuthProvider,
      linkWithPopup,
      signInWithPopup,
      signOut,
      reauthenticateWithPopup,
      deleteUser,
    },
    {
      getFirestore,
      initializeFirestore,
      persistentLocalCache,
      collection,
      onSnapshot,
      deleteDoc,
      doc,
      getDoc,
      getDocFromServer,
      getDocs,
      setDoc,
      writeBatch,
      serverTimestamp,
      query,
      orderBy,
      where,
      limit,
      increment,
    },
    {
      getStorage,
      ref: storageRef,
      uploadString,
      getDownloadURL,
      deleteObject,
    },
  ] = await Promise.all([
    import('firebase/app'),
    import('firebase/auth'),
    import('firebase/firestore'),
    import('firebase/storage'),
  ]);

  const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();
  if (appCheckSiteKey && typeof window !== 'undefined') {
    try {
      const { initializeAppCheck, ReCaptchaV3Provider } = await import('firebase/app-check');
      initializeAppCheck(app, {
        provider: new ReCaptchaV3Provider(appCheckSiteKey),
        isTokenAutoRefreshEnabled: true,
      });
    } catch (error) {
      console.warn('Firebase App Check initialization skipped or failed.', error);
    }
  }

  const auth = getAuth(app);
  const databaseId = firebaseConfig.firestoreDatabaseId || undefined;
  let db;
  try {
    db = databaseId
      ? initializeFirestore(app, { localCache: persistentLocalCache() }, databaseId)
      : initializeFirestore(app, { localCache: persistentLocalCache() });
  } catch {
    db = databaseId ? getFirestore(app, databaseId) : getFirestore(app);
  }

  // Non-blocking connection validation to surface offline/misconfigured Firestore early
  void getDocFromServer(doc(db, 'test', 'connection')).catch((error) => {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.', error.message);
    }
  });

  const storage = getStorage(app);

  return {
    appId,
    auth,
    db,
    storage,
    collection,
    onSnapshot,
    deleteDoc,
    doc,
    getDoc,
    getDocFromServer,
    getDocs,
    setDoc,
    writeBatch,
    serverTimestamp,
    onAuthStateChanged,
    signInWithCustomToken,
    GoogleAuthProvider,
    linkWithPopup,
    signInWithPopup,
    signOut,
    reauthenticateWithPopup,
    deleteUser,
    query,
    orderBy,
    where,
    limit,
    increment,
    storageRef,
    uploadString,
    getDownloadURL,
    deleteObject,
  };
}

export async function getFirebaseContext() {
  if (!firebaseContextPromise) {
    firebaseContextPromise = createFirebaseContext();
  }
  return firebaseContextPromise;
}

export async function connectFirebaseAuth(onUserChange) {
  const ctx = await getFirebaseContext();
  if (!ctx) return null;

  let resolvedUser = null;
  let authUnsubscribe = null;
  const waitForInitialAuthState = new Promise((resolve, reject) => {
    let isInitialState = true;
    authUnsubscribe = ctx.onAuthStateChanged(ctx.auth, (nextUser) => {
      resolvedUser = nextUser ?? null;
      onUserChange?.(resolvedUser);
      if (isInitialState) {
        isInitialState = false;
        resolve(resolvedUser);
      }
    }, (error) => {
      if (isInitialState) {
        isInitialState = false;
        reject(error);
      }
    });
  });

  try {
    const existingUser = await waitForInitialAuthState;

    if (initialAuthToken && !existingUser) {
      const credential = await ctx.signInWithCustomToken(ctx.auth, initialAuthToken);
      resolvedUser = credential.user ?? resolvedUser;
    }

    const user = resolvedUser ?? ctx.auth.currentUser ?? null;
    onUserChange?.(user);
    resolvedUser = user;
  } catch (error) {
    logFirebasePermissionDebugHint(error);
    console.warn('Firebase Auth Error', error);
    authUnsubscribe?.();
    throw error;
  }

  return { ctx, user: resolvedUser ?? ctx.auth.currentUser ?? null, unsubscribe: authUnsubscribe };
}

export async function signInWithGoogle(ctx) {
  if (!ctx?.GoogleAuthProvider || typeof ctx?.signInWithPopup !== 'function') {
    throw new Error('Google 登入模組尚未初始化。');
  }
  const provider = new ctx.GoogleAuthProvider();
  provider.setCustomParameters?.({ prompt: 'select_account' });
  try {
    const credential = await ctx.signInWithPopup(ctx.auth, provider);
    return credential.user ?? ctx.auth?.currentUser ?? null;
  } catch (error) {
    throw normalizeGoogleAuthError(error);
  }
}

export async function signOutFirebase(ctx) {
  if (!ctx?.auth || typeof ctx?.signOut !== 'function') {
    return;
  }
  await ctx.signOut(ctx.auth);
}

function scoreCollection(ctx, uid) {
  return ctx.collection(ctx.db, 'artifacts', ctx.appId, 'users', uid, 'scores');
}

function scoreDoc(ctx, uid, id) {
  return ctx.doc(ctx.db, 'artifacts', ctx.appId, 'users', uid, 'scores', id);
}

function scoreSummaryCollection(ctx, uid) {
  return ctx.collection(ctx.db, 'artifacts', ctx.appId, 'users', uid, 'scoreSummaries');
}

function scoreSummaryDoc(ctx, uid, id) {
  return ctx.doc(ctx.db, 'artifacts', ctx.appId, 'users', uid, 'scoreSummaries', id);
}

function migrationsCollection(ctx, uid) {
  return ctx.collection(ctx.db, 'artifacts', ctx.appId, 'users', uid, 'migrations');
}

function migrationDoc(ctx, uid, migrationId) {
  return ctx.doc(ctx.db, 'artifacts', ctx.appId, 'users', uid, 'migrations', migrationId);
}

function accountDeletionDoc(ctx, uid, deletionId = 'current') {
  return ctx.doc(ctx.db, 'artifacts', ctx.appId, 'users', uid, 'accountDeletions', deletionId);
}

function publicScoreDoc(ctx, id) {
  return ctx.doc(ctx.db, 'artifacts', ctx.appId, 'publicScores', id);
}

function publicScoreSummaryCollection(ctx) {
  return ctx.collection(ctx.db, 'artifacts', ctx.appId, 'publicScoreSummaries');
}

function publicScoreSummaryDoc(ctx, id) {
  return ctx.doc(ctx.db, 'artifacts', ctx.appId, 'publicScoreSummaries', id);
}

function publicScoreCopyDoc(ctx, scoreId, uid) {
  return ctx.doc(ctx.db, 'artifacts', ctx.appId, 'publicScoreSummaries', scoreId, 'copies', uid);
}

export function scoreStoragePath(ctx, uid, id, versionToken = createStorageVersionToken()) {
  const cleanVersion = String(versionToken || '')
    .replace(/[^A-Za-z0-9._-]/g, '')
    .slice(0, 64);
  const fileName = cleanVersion ? `score-${cleanVersion}.json` : 'score.json';
  return `artifacts/${ctx.appId}/users/${uid}/scores/${encodeURIComponent(id)}/${fileName}`;
}

export function publicScoreStoragePath(ctx, publicId, versionToken = createStorageVersionToken()) {
  const cleanVersion = String(versionToken || '')
    .replace(/[^A-Za-z0-9._-]/g, '')
    .slice(0, 64);
  const fileName = cleanVersion ? `score-${cleanVersion}.json` : 'score.json';
  return `artifacts/${ctx.appId}/publicScores/${encodeURIComponent(publicId)}/${fileName}`;
}

function normalizeLegacyRecord(record = {}) {
  const hasStructuredDocument = typeof record.rawText === 'string';
  const sourceType =
    record.sourceType
    ?? SCORE_SOURCE_TYPES.JSON;

  if (hasStructuredDocument) {
    return createScoreDocument({
      ...record,
      sourceType,
    });
  }

  return createScoreDocument({
    ...record,
    rawText:
      typeof record.content === 'string'
        ? record.content
        : JSON.stringify(record.content ?? {}, null, 2),
    sourceType: SCORE_SOURCE_TYPES.JSON,
  });
}

function createScoreSummary(documentData = {}) {
  return {
    id: documentData.id,
    title: documentData.title,
    ownerUid: documentData.ownerUid,
    publicId: documentData.publicId,
    isPublic: documentData.isPublic,
    sourceType: documentData.sourceType,
    sourceFormat: documentData.sourceFormat,
    storageFormat: documentData.storageFormat,
    version: documentData.version,
    bpm: documentData.bpm,
    timeSigNum: documentData.timeSigNum,
    timeSigDen: documentData.timeSigDen,
    charResolution: documentData.charResolution,
    globalKeyOffset: documentData.globalKeyOffset,
    accidentals: documentData.accidentals ?? {},
    scaleMode: documentData.scaleMode,
    tone: documentData.tone,
    reverb: documentData.reverb,
    references: Array.isArray(documentData.references)
      ? documentData.references.slice(0, 8).map((reference) => ({
        id: reference?.id,
        label: reference?.label ?? '',
        url: sanitizeReferenceUrl(reference?.url ?? ''),
        type: reference?.type ?? 'link',
      }))
      : [],
    referenceNotes: documentData.referenceNotes ?? '',
    contentLength: String(documentData.rawText ?? '').length,
    contentStorage: documentData.contentStorage ?? null,
    publicStoragePath: documentData.publicStoragePath ?? null,
    compilerVersion: documentData.compilerVersion ?? SCORE_COMPILER_VERSION,
    copiedCount: Number(documentData.copiedCount) || 0,
    createdAt: documentData.createdAt,
    updatedAt: documentData.updatedAt,
    sharedAt: documentData.sharedAt,
  };
}

function resolvePayloadStorageId(payload, fallbackTitle) {
  return String(
    payload?.id
    ?? payload?.meta?.id
    ?? payload?.content?.meta?.id
    ?? fallbackTitle
    ?? '',
  ).trim();
}

function buildUniqueUploadId(baseId, index = 0) {
  const safeBase = String(baseId || 'score').trim() || 'score';
  const suffix = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${index}-${Math.random().toString(36).slice(2, 8)}`;
  return `${safeBase}-${suffix}`;
}

function clampOptionalNumber(value, min, max, fallback = null) {
  if (value === undefined || value === null || value === '') return fallback;
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function clampOptionalString(value, maxLen, fallback = null) {
  if (value === undefined || value === null) return fallback;
  const str = Array.isArray(value)
    ? value.map((item) => String(item ?? '').trim()).filter(Boolean).join('+')
    : String(value).trim();
  if (!str) return fallback;
  return str.slice(0, maxLen);
}

function stripUndefinedFields(record) {
  const cleaned = {};
  for (const [key, value] of Object.entries(record)) {
    if (value !== undefined) {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

function compactJsonRawText(rawText, content, sourceType) {
  if (sourceType !== SCORE_SOURCE_TYPES.JSON) {
    return rawText ?? '';
  }

  if (content && typeof content === 'object') {
    try {
      return JSON.stringify(content);
    } catch {
      // Fall through to rawText compaction
    }
  }

  if (typeof rawText === 'string' && rawText.trim()) {
    try {
      return JSON.stringify(JSON.parse(rawText));
    } catch {
      return rawText;
    }
  }

  return serializeScoreContent(content, sourceType);
}

function createUploadPayload(file, index, { preserveId = false } = {}) {
  const payload = file?.payload ?? {};
  const baseId = resolvePayloadStorageId(payload, file?.title);
  const uploadId = preserveId && baseId
    ? baseId.replace(/[\\/]+/g, '-').slice(0, 120)
    : buildUniqueUploadId(baseId, index);

  return {
    ...file,
    payload: {
      ...payload,
      id: uploadId,
      meta: payload?.meta && typeof payload.meta === 'object'
        ? {
          ...payload.meta,
          id: uploadId,
        }
        : payload?.meta,
      content: payload?.content && typeof payload.content === 'object' && !Array.isArray(payload.content)
        ? {
          ...payload.content,
          meta: payload.content.meta && typeof payload.content.meta === 'object'
            ? {
              ...payload.content.meta,
              id: uploadId,
            }
            : payload.content.meta,
        }
        : payload?.content,
    },
  };
}

async function createScoreDocumentData(ctx, uid, title, payload) {
  const safeTitle = clampOptionalString(title, 120, DEFAULT_SCORE_NAME);
  const resolvedId = resolvePayloadStorageId(payload, safeTitle).replace(/[\\/]+/g, '-').slice(0, 120);
  const normalized = createScoreDocument({
    ...payload,
    id: resolvedId,
    title: safeTitle,
  });
  const storedRawText = compactJsonRawText(normalized.rawText, normalized.content, normalized.sourceType);

  const ref = scoreDoc(ctx, uid, normalized.id || safeTitle);
  const existingSnapshot = await ctx.getDoc(ref);
  const existingData = existingSnapshot.exists() ? existingSnapshot.data() : null;
  const existingCreatedAt = existingData?.createdAt ?? null;
  const previousStoragePath = existingData?.contentStorage?.path ?? null;

  const sanitizedDocumentData = stripUndefinedFields({
    ...normalized,
    id: normalized.id || safeTitle,
    title: safeTitle,
    ownerUid: uid,
    bpm: clampOptionalNumber(normalized.bpm, 20, 300, 90),
    timeSigNum: clampOptionalNumber(normalized.timeSigNum, 1, 16, 4),
    timeSigDen: clampOptionalNumber(normalized.timeSigDen, 1, 32, 4),
    charResolution: clampOptionalNumber(normalized.charResolution, 1, 64, 4),
    globalKeyOffset: clampOptionalNumber(normalized.globalKeyOffset, -24, 24, 0),
    vol: clampOptionalNumber(normalized.vol, 0, 2, undefined),
    resolution: clampOptionalNumber(normalized.resolution, 1, 9600, undefined),
    articulationRatio: clampOptionalNumber(normalized.articulationRatio, 0, 4, undefined),
    tone: clampOptionalString(normalized.tone, 64, 'piano'),
    scaleMode: clampOptionalString(normalized.scaleMode, 32, 'major'),
    sourceType: clampOptionalString(normalized.sourceType, 32, SCORE_SOURCE_TYPES.JSON),
    sourceFormat: clampOptionalString(normalized.sourceFormat, 64, null),
    storageFormat: clampOptionalString(normalized.storageFormat, 64, null),
    version: clampOptionalString(normalized.version, 32, null),
    playbackMode: clampOptionalString(normalized.playbackMode, 32, null),
    referenceNotes: clampOptionalString(normalized.referenceNotes, 4000, ''),
    reverb: Boolean(normalized.reverb),
    accidentals: normalized.accidentals && typeof normalized.accidentals === 'object' && !Array.isArray(normalized.accidentals)
      ? normalized.accidentals
      : {},
    instrumentConfig: normalized.instrumentConfig && typeof normalized.instrumentConfig === 'object' && !Array.isArray(normalized.instrumentConfig)
      ? normalized.instrumentConfig
      : undefined,
    rawText: storedRawText,
    content: storedRawText,
    compilerVersion: SCORE_COMPILER_VERSION,
    createdAt: existingCreatedAt ?? ctx.serverTimestamp(),
    updatedAt: ctx.serverTimestamp(),
  });

  return {
    documentData: sanitizedDocumentData,
    previousStoragePath,
  };
}

function estimateJsonBytes(value) {
  const text = JSON.stringify(value);
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }

  return text.length;
}

function assertCloudScoreSize(documentData) {
  const estimatedBytes = estimateJsonBytes(documentData);
  if (estimatedBytes <= FIRESTORE_SCORE_SAFE_BYTES) {
    return;
  }

  throw new Error(
    `譜面資料約 ${Math.round(estimatedBytes / 1024)} KB，已接近 Firestore 單文件上限。請先轉成 Slim JSON，或改用 Storage/Hosting 保存檔案。`,
  );
}

function createStoredContentStub(documentData, storageInfo) {
  return JSON.stringify({
    storageFormat: 'hina-cloud-score-pointer@1',
    id: documentData.id,
    title: documentData.title,
    sourceType: documentData.sourceType,
    contentStorage: storageInfo,
  });
}

async function uploadScoreRawTextToStorage(ctx, uid, documentData) {
  const versionToken = createStorageVersionToken();
  const path = scoreStoragePath(ctx, uid, documentData.id || documentData.title, versionToken);
  const ref = ctx.storageRef(ctx.storage, path);
  await ctx.uploadString(ref, documentData.rawText ?? '', 'raw', {
    contentType: SCORE_STORAGE_CONTENT_TYPE,
    customMetadata: {
      appId: ctx.appId,
      scoreId: String(documentData.id || documentData.title),
      versionToken,
    },
  });

  return {
    provider: 'firebase-storage',
    path,
    versionToken,
    downloadUrl: await ctx.getDownloadURL(ref),
    contentType: SCORE_STORAGE_CONTENT_TYPE,
    byteLength: estimateJsonBytes(documentData.rawText ?? ''),
    storedAt: Date.now(),
  };
}

async function uploadPublicScoreRawTextToStorage(ctx, publicId, documentData) {
  const versionToken = createStorageVersionToken();
  const path = publicScoreStoragePath(ctx, publicId, versionToken);
  const ref = ctx.storageRef(ctx.storage, path);
  await ctx.uploadString(ref, documentData.rawText ?? '', 'raw', {
    contentType: SCORE_STORAGE_CONTENT_TYPE,
    customMetadata: {
      appId: ctx.appId,
      publicId: String(publicId),
      versionToken,
      visibility: 'public',
    },
  });

  return {
    provider: 'firebase-storage',
    path,
    versionToken,
    downloadUrl: await ctx.getDownloadURL(ref),
    contentType: SCORE_STORAGE_CONTENT_TYPE,
    byteLength: estimateJsonBytes(documentData.rawText ?? ''),
    storedAt: Date.now(),
  };
}

async function prepareStoredScoreDocument(ctx, uid, title, data) {
  const { documentData, previousStoragePath } = await createScoreDocumentData(ctx, uid, title, data);
  const fullDocumentBytes = estimateJsonBytes(documentData);
  const storedDocumentData = { ...documentData };
  let uploadedStoragePath = null;

  if (fullDocumentBytes > FIRESTORE_SCORE_STORAGE_THRESHOLD_BYTES) {
    try {
      const storageInfo = await uploadScoreRawTextToStorage(ctx, uid, documentData);
      uploadedStoragePath = storageInfo.path;
      const storedContent = createStoredContentStub(documentData, storageInfo);
      storedDocumentData.rawText = storedContent;
      storedDocumentData.content = storedContent;
      storedDocumentData.contentStorage = storageInfo;
    } catch (storageError) {
      if (fullDocumentBytes <= FIRESTORE_SCORE_SAFE_BYTES) {
        console.warn('Firebase Storage unavailable; saving directly in Firestore within safe size limit.', storageError);
      } else {
        throw new Error(
          `譜面資料約 ${Math.round(fullDocumentBytes / 1024)} KB，超過 Firestore 單文件上限；建議直接使用本機匯出 MIDI 或 ESP32 song.txt。`,
          { cause: storageError },
        );
      }
    }
  }

  assertCloudScoreSize(storedDocumentData);

  return {
    documentData,
    storedDocumentData,
    previousStoragePath,
    uploadedStoragePath,
    summaryData: createScoreSummary({
      ...storedDocumentData,
      rawText: documentData.rawText,
    }),
  };
}

export async function fetchStoredScoreRawText(record, options = {}) {
  const downloadUrl = record?.contentStorage?.downloadUrl;
  if (!downloadUrl) {
    return record;
  }

  if (!isAllowedStorageDownloadUrl(downloadUrl)) {
    throw new Error('不允許的雲端譜面下載來源 (Untrusted Storage download URL)。');
  }

  const maxBytes = Number(options.maxBytes) > 0 ? Number(options.maxBytes) : MAX_STORAGE_DOWNLOAD_BYTES;
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : DEFAULT_STORAGE_FETCH_TIMEOUT_MS;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller
    ? setTimeout(() => controller.abort(new Error('Storage download timed out')), timeoutMs)
    : null;

  try {
    const response = await fetch(downloadUrl, controller ? { signal: controller.signal } : undefined);
    if (!response.ok) {
      throw new Error(`Failed to load score payload from Firebase Storage: ${response.status}`);
    }

    const contentLengthHeader = Number(response.headers?.get?.('content-length'));
    if (Number.isFinite(contentLengthHeader) && contentLengthHeader > maxBytes) {
      controller?.abort();
      throw new Error(`雲端譜面檔案大小 (${Math.round(contentLengthHeader / 1024)} KB) 超過安全下載上限。`);
    }

    const rawText = await response.text();
    const actualBytes = estimateJsonBytes(rawText);
    if (actualBytes > maxBytes) {
      throw new Error(`雲端譜面內容大小 (${Math.round(actualBytes / 1024)} KB) 超過安全下載上限。`);
    }

    return {
      ...record,
      rawText,
      content: rawText,
    };
  } finally {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
    }
  }
}

export function normalizeLoadedScore(record) {
  const normalized = normalizeLegacyRecord(record);

  return {
    ...normalized,
    compilerVersion: SCORE_COMPILER_VERSION,
    ownerUid: record.ownerUid,
    publicId: record.publicId,
    isPublic: Boolean(record.isPublic),
    sharedAt: record.sharedAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

export function normalizeLoadedScoreSummary(record) {
  return {
    id: record.id,
    title: record.title ?? DEFAULT_SCORE_NAME,
    ownerUid: record.ownerUid,
    publicId: record.publicId,
    isPublic: Boolean(record.isPublic),
    sourceType: record.sourceType ?? SCORE_SOURCE_TYPES.JSON,
    sourceFormat: record.sourceFormat ?? null,
    storageFormat: record.storageFormat ?? null,
    version: record.version ?? null,
    bpm: record.bpm,
    timeSigNum: record.timeSigNum,
    timeSigDen: record.timeSigDen,
    charResolution: record.charResolution,
    globalKeyOffset: record.globalKeyOffset,
    accidentals: record.accidentals ?? {},
    scaleMode: record.scaleMode,
    tone: record.tone,
    reverb: record.reverb,
    references: Array.isArray(record.references)
      ? record.references.map((reference) => ({
        ...reference,
        url: sanitizeReferenceUrl(reference?.url ?? ''),
      }))
      : [],
    referenceNotes: record.referenceNotes ?? '',
    contentLength: Number(record.contentLength) || 0,
    copiedCount: Number(record.copiedCount) || 0,
    publicStoragePath: record.publicStoragePath ?? null,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    sharedAt: record.sharedAt,
  };
}

export function subscribeToScores(ctx, uid, onData, onError) {
  const scoreListQuery = ctx.query(
    scoreSummaryCollection(ctx, uid),
    ctx.orderBy('updatedAt', 'desc'),
    ctx.limit(SCORE_LIST_LIMIT),
  );

  return ctx.onSnapshot(scoreListQuery, (snapshot) => {
    const scores = snapshot.docs
      .map((snap) => normalizeLoadedScoreSummary({ id: snap.id, ...snap.data() }))
      .sort((left, right) => (right.updatedAt?.seconds || 0) - (left.updatedAt?.seconds || 0));
    onData(scores);
  }, onError);
}

export async function loadScore(ctx, uid, id) {
  const snapshot = await ctx.getDoc(scoreDoc(ctx, uid, id));
  if (!snapshot.exists()) {
    return null;
  }

  const record = await fetchStoredScoreRawText({ id: snapshot.id, ...snapshot.data() });
  return normalizeLoadedScore(record);
}

async function cleanupUploadedStorageIfNeeded(ctx, uploadedStoragePath, previousStoragePath = null) {
  if (
    !uploadedStoragePath
    || uploadedStoragePath === previousStoragePath
    || typeof ctx.deleteObject !== 'function'
    || typeof ctx.storageRef !== 'function'
  ) {
    return;
  }
  try {
    await ctx.deleteObject(ctx.storageRef(ctx.storage, uploadedStoragePath));
  } catch (cleanupError) {
    console.warn(`Failed to roll back uploaded Storage payload "${uploadedStoragePath}".`, cleanupError);
  }
}

async function cleanupObsoleteStorageIfNeeded(ctx, previousStoragePath, nextStoragePath = null) {
  if (
    !previousStoragePath
    || previousStoragePath === nextStoragePath
    || typeof ctx.deleteObject !== 'function'
    || typeof ctx.storageRef !== 'function'
  ) {
    return;
  }
  try {
    await ctx.deleteObject(ctx.storageRef(ctx.storage, previousStoragePath));
  } catch (cleanupError) {
    console.warn(`Failed to clean up obsolete Storage payload "${previousStoragePath}".`, cleanupError);
  }
}

export async function saveScore(ctx, uid, title, data) {
  const {
    storedDocumentData,
    summaryData,
    previousStoragePath,
    uploadedStoragePath,
  } = await prepareStoredScoreDocument(ctx, uid, title, data);
  const resolvedId = storedDocumentData.id || title;

  try {
    const batch = ctx.writeBatch(ctx.db);
    batch.set(scoreDoc(ctx, uid, resolvedId), storedDocumentData);
    batch.set(scoreSummaryDoc(ctx, uid, resolvedId), summaryData);
    await batch.commit();
  } catch (error) {
    await cleanupUploadedStorageIfNeeded(ctx, uploadedStoragePath, previousStoragePath);
    throw error;
  }

  await cleanupObsoleteStorageIfNeeded(ctx, previousStoragePath, uploadedStoragePath);
  return resolvedId;
}

export function subscribeToPublicScores(ctx, onData, onError) {
  const scoreListQuery = ctx.query(
    publicScoreSummaryCollection(ctx),
    ctx.where('isPublic', '==', true),
    ctx.orderBy('sharedAt', 'desc'),
    ctx.limit(SCORE_LIST_LIMIT),
  );

  return ctx.onSnapshot(scoreListQuery, (snapshot) => {
    const scores = snapshot.docs
      .map((snap) => normalizeLoadedScoreSummary({ id: snap.id, ...snap.data() }))
      .filter((score) => score.isPublic)
      .sort((left, right) => (right.sharedAt?.seconds || 0) - (left.sharedAt?.seconds || 0));
    onData(scores);
  }, onError);
}

export async function loadPublicScore(ctx, id) {
  const snapshot = await ctx.getDoc(publicScoreDoc(ctx, id));
  if (!snapshot.exists()) {
    return null;
  }

  const data = { id: snapshot.id, ...snapshot.data() };
  if (!data.isPublic) {
    return null;
  }

  const record = await fetchStoredScoreRawText(data);
  return normalizeLoadedScore(record);
}

export async function publishScore(ctx, uid, title, data) {
  const {
    documentData,
    storedDocumentData,
    summaryData,
    previousStoragePath,
    uploadedStoragePath,
  } = await prepareStoredScoreDocument(ctx, uid, title, data);
  const privateId = storedDocumentData.id || title;
  const publicId = createPublicScoreId(uid, privateId);
  const [existingPublicScore, existingPublicSummary] = await Promise.all([
    ctx.getDoc(publicScoreDoc(ctx, publicId)),
    ctx.getDoc(publicScoreSummaryDoc(ctx, publicId)),
  ]);
  const existingPublicData = existingPublicScore.exists() ? existingPublicScore.data() : null;
  const previousPublicStoragePath = existingPublicData?.contentStorage?.path ?? null;
  const preservedCopiedCount = existingPublicSummary.exists()
    ? Number(existingPublicSummary.data()?.copiedCount) || 0
    : 0;
  const publicScoreCreatedAt = existingPublicScore.exists()
    ? (existingPublicData?.createdAt ?? ctx.serverTimestamp())
    : ctx.serverTimestamp();
  const publicSummaryCreatedAt = existingPublicSummary.exists()
    ? (existingPublicSummary.data()?.createdAt ?? ctx.serverTimestamp())
    : ctx.serverTimestamp();
  const sharedAt = ctx.serverTimestamp();

  // Never copy private Storage URL/token into publicScores; upload a dedicated public copy instead.
  let publicStorageInfo = null;
  let uploadedPublicStoragePath = null;
  let publicRawText = storedDocumentData.rawText;
  let publicContent = storedDocumentData.content;
  if (storedDocumentData.contentStorage) {
    try {
      publicStorageInfo = await uploadPublicScoreRawTextToStorage(ctx, publicId, documentData);
      uploadedPublicStoragePath = publicStorageInfo.path;
      const publicStub = createStoredContentStub({ ...documentData, id: publicId }, publicStorageInfo);
      publicRawText = publicStub;
      publicContent = publicStub;
    } catch (error) {
      await cleanupUploadedStorageIfNeeded(ctx, uploadedStoragePath, previousStoragePath);
      throw error;
    }
  }

  const publicDocumentData = {
    ...storedDocumentData,
    id: publicId,
    publicId,
    privateScoreId: privateId,
    ownerUid: uid,
    isPublic: true,
    rawText: publicRawText,
    content: publicContent,
    contentStorage: publicStorageInfo,
    publicStoragePath: uploadedPublicStoragePath,
    createdAt: publicScoreCreatedAt,
    sharedAt,
    updatedAt: ctx.serverTimestamp(),
  };
  const publicSummaryData = createScoreSummary({
    ...summaryData,
    ...publicDocumentData,
    contentStorage: publicStorageInfo,
    publicStoragePath: uploadedPublicStoragePath,
    createdAt: publicSummaryCreatedAt,
    rawText: documentData.rawText,
    contentLength: String(documentData.rawText ?? '').length,
    copiedCount: preservedCopiedCount,
  });
  const privatePublicFields = {
    isPublic: true,
    publicId,
    publicStoragePath: uploadedPublicStoragePath,
    sharedAt,
    updatedAt: ctx.serverTimestamp(),
  };

  try {
    const batch = ctx.writeBatch(ctx.db);
    batch.set(scoreDoc(ctx, uid, privateId), {
      ...storedDocumentData,
      ...privatePublicFields,
    });
    batch.set(scoreSummaryDoc(ctx, uid, privateId), {
      ...summaryData,
      ...privatePublicFields,
    });
    batch.set(publicScoreDoc(ctx, publicId), publicDocumentData);
    batch.set(publicScoreSummaryDoc(ctx, publicId), publicSummaryData);
    await batch.commit();
  } catch (error) {
    await cleanupUploadedStorageIfNeeded(ctx, uploadedStoragePath, previousStoragePath);
    await cleanupUploadedStorageIfNeeded(ctx, uploadedPublicStoragePath, previousPublicStoragePath);
    throw error;
  }

  await cleanupObsoleteStorageIfNeeded(ctx, previousStoragePath, uploadedStoragePath);
  if (previousPublicStoragePath && previousPublicStoragePath !== previousStoragePath) {
    await cleanupObsoleteStorageIfNeeded(ctx, previousPublicStoragePath, uploadedPublicStoragePath);
  }

  return {
    publicId,
    privateId,
    publicStoragePath: uploadedPublicStoragePath,
  };
}

export async function unpublishScore(ctx, uid, privateId) {
  const snapshot = await ctx.getDoc(scoreDoc(ctx, uid, privateId));
  if (!snapshot.exists()) {
    return false;
  }
  const data = snapshot.data() || {};
  const publicId = data.publicId ?? createPublicScoreId(uid, privateId);
  const privateStoragePath = data?.contentStorage?.path ?? null;
  let publicStoragePathToDelete = data.publicStoragePath ?? null;

  if (!publicStoragePathToDelete && publicId) {
    try {
      const publicSnap = await ctx.getDoc(publicScoreDoc(ctx, publicId));
      const candidatePath = publicSnap.exists() ? publicSnap.data()?.contentStorage?.path ?? null : null;
      if (candidatePath && candidatePath !== privateStoragePath) {
        publicStoragePathToDelete = candidatePath;
      }
    } catch (error) {
      console.warn(`Could not inspect public score storage path for "${publicId}".`, error);
    }
  }

  const batch = ctx.writeBatch(ctx.db);
  batch.update(scoreDoc(ctx, uid, privateId), {
    isPublic: false,
    publicStoragePath: null,
    updatedAt: ctx.serverTimestamp(),
  });
  batch.update(scoreSummaryDoc(ctx, uid, privateId), {
    isPublic: false,
    publicStoragePath: null,
    updatedAt: ctx.serverTimestamp(),
  });
  batch.delete(publicScoreDoc(ctx, publicId));
  batch.delete(publicScoreSummaryDoc(ctx, publicId));
  await batch.commit();

  if (publicStoragePathToDelete && publicStoragePathToDelete !== privateStoragePath) {
    await deleteStoragePathsWithRetry(ctx, [publicStoragePathToDelete], 1);
  }

  return true;
}

export async function copyPublicScoreToUser(ctx, uid, publicId) {
  const publicScore = await loadPublicScore(ctx, publicId);
  if (!publicScore) {
    return null;
  }

  const copyTitle = `${publicScore.title ?? DEFAULT_SCORE_NAME} (copy)`;
  const copyRecordRef = publicScoreCopyDoc(ctx, publicId, uid);
  const alreadyCounted = (await ctx.getDoc(copyRecordRef)).exists();
  const {
    ownerUid: _ownerUid,
    publicId: _publicId,
    privateScoreId: _privateScoreId,
    sharedAt: _sharedAt,
    isPublic: _isPublic,
    ...copySource
  } = publicScore;
  const copiedId = await saveScore(ctx, uid, copyTitle, {
    ...copySource,
    id: `${publicId}-copy-${Date.now()}`,
    title: copyTitle,
    isPublic: false,
  });

  if (!alreadyCounted) {
    const batch = ctx.writeBatch(ctx.db);
    batch.set(copyRecordRef, { copiedAt: ctx.serverTimestamp() });
    batch.update(publicScoreSummaryDoc(ctx, publicId), {
      copiedCount: ctx.increment(1),
      updatedAt: ctx.serverTimestamp(),
    });
    try {
      await batch.commit();
    } catch (error) {
      // Concurrent copies can race. If the unique ledger now exists, another request
      // already performed the one permitted counter increment for this UID.
      if (!(await ctx.getDoc(copyRecordRef)).exists()) throw error;
    }
  }

  return copiedId;
}

export const MAX_FIRESTORE_BATCH_OPERATIONS = 400;

export const ACCOUNT_DELETION_STATES = Object.freeze({
  PREFLIGHT: 'preflight',
  REAUTH_REQUIRED: 'reauth_required',
  PENDING: 'pending',
  DELETING_FIRESTORE: 'deleting_firestore',
  DELETING_STORAGE: 'deleting_storage',
  STORAGE_CLEANUP_PENDING: 'storage_cleanup_pending',
  DELETING_AUTH: 'deleting_auth',
  COMPLETED: 'completed',
  FAILED: 'failed',
});

const inFlightAccountDeletions = new Set();

export async function commitChunkedOperations(ctx, operations = [], chunkSize = MAX_FIRESTORE_BATCH_OPERATIONS) {
  const safeChunkSize = Math.max(1, Math.min(500, Number(chunkSize) || MAX_FIRESTORE_BATCH_OPERATIONS));
  const totalBatches = Math.ceil(operations.length / safeChunkSize);
  let committedBatches = 0;

  for (let offset = 0; offset < operations.length; offset += safeChunkSize) {
    const batchIndex = Math.floor(offset / safeChunkSize);
    const slice = operations.slice(offset, offset + safeChunkSize);
    const batch = ctx.writeBatch(ctx.db);
    for (const op of slice) {
      if (op.type === 'set') {
        batch.set(op.ref, op.data);
      } else if (op.type === 'update') {
        batch.update(op.ref, op.data);
      } else if (op.type === 'delete') {
        batch.delete(op.ref);
      }
    }
    try {
      await batch.commit();
      committedBatches += 1;
    } catch (error) {
      const wrapped = error instanceof Error ? error : new Error(String(error || 'Firestore batch commit failed'));
      wrapped.committedBatches = committedBatches;
      wrapped.failedBatchIndex = batchIndex;
      wrapped.totalBatches = totalBatches;
      wrapped.partialFailure = committedBatches > 0;
      throw wrapped;
    }
  }

  return committedBatches;
}

export async function deleteScore(ctx, uid, id) {
  const snapshot = await ctx.getDoc(scoreDoc(ctx, uid, id));
  const data = snapshot.exists() ? snapshot.data() : null;
  const storagePath = data?.contentStorage?.path ?? null;
  const publicId = data?.publicId ?? (data?.isPublic ? createPublicScoreId(uid, id) : null);
  let publicStoragePathToDelete = data?.publicStoragePath ?? null;

  if (!publicStoragePathToDelete && publicId) {
    try {
      const publicSnap = await ctx.getDoc(publicScoreDoc(ctx, publicId));
      publicStoragePathToDelete = publicSnap.exists() ? publicSnap.data()?.contentStorage?.path ?? null : null;
    } catch {
      publicStoragePathToDelete = null;
    }
  }

  const batch = ctx.writeBatch(ctx.db);
  batch.delete(scoreDoc(ctx, uid, id));
  batch.delete(scoreSummaryDoc(ctx, uid, id));
  if (publicId) {
    batch.delete(publicScoreDoc(ctx, publicId));
    batch.delete(publicScoreSummaryDoc(ctx, publicId));
  }
  await batch.commit();

  const pathsToDelete = [storagePath, publicStoragePathToDelete].filter(Boolean);
  if (pathsToDelete.length > 0) {
    await deleteStoragePathsWithRetry(ctx, pathsToDelete, 1);
  }
}

async function deleteStoragePathsWithRetry(ctx, storagePaths = [], retryCount = 1) {
  const uniquePaths = Array.from(new Set((storagePaths || []).filter(Boolean)));
  if (!uniquePaths.length) {
    return {
      deletedStoragePaths: [],
      failedStoragePaths: [],
      storageErrors: [],
    };
  }

  if (typeof ctx.deleteObject !== 'function' || typeof ctx.storageRef !== 'function') {
    return {
      deletedStoragePaths: [],
      failedStoragePaths: uniquePaths,
      storageErrors: uniquePaths.map((path) => ({
        path,
        code: 'storage-client-unavailable',
        message: 'Firebase Storage deleteObject is unavailable.',
      })),
    };
  }

  const maxAttempts = Math.max(1, Number(retryCount) + 1);
  const deletedStoragePaths = [];
  const failedStoragePaths = [];
  const storageErrors = [];

  for (const storagePath of uniquePaths) {
    let lastError = null;
    let deleted = false;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        await ctx.deleteObject(ctx.storageRef(ctx.storage, storagePath));
        deleted = true;
        break;
      } catch (error) {
        const code = String(error?.code ?? '');
        if (code === 'storage/object-not-found') {
          deleted = true;
          break;
        }
        lastError = error;
      }
    }

    if (deleted) {
      deletedStoragePaths.push(storagePath);
    } else {
      console.warn(`Firebase Storage score cleanup failed for "${storagePath}".`, lastError);
      failedStoragePaths.push(storagePath);
      storageErrors.push({
        path: storagePath,
        code: String(lastError?.code ?? 'storage-delete-failed'),
        message: String(lastError?.message || lastError || 'Storage delete failed'),
      });
    }
  }

  return {
    deletedStoragePaths,
    failedStoragePaths,
    storageErrors,
  };
}

export async function deleteScoresInBatches(ctx, uid, scoreIds = [], options = {}) {
  const requireCompleteEnumeration = Boolean(options.requireCompleteEnumeration);
  const includeMigrations = Boolean(options.includeMigrations);
  const extraStoragePaths = Array.isArray(options.extraStoragePaths)
    ? options.extraStoragePaths.filter(Boolean)
    : [];
  const discoveredIds = new Set(requireCompleteEnumeration ? [] : (scoreIds || []).filter(Boolean));
  const prefetchedScoreData = new Map();
  const discoveredMigrationIds = new Set();

  options.onStageChange?.('enumerating');

  if (typeof ctx.getDocs === 'function' && typeof ctx.collection === 'function') {
    try {
      const queries = [
        ctx.getDocs(scoreCollection(ctx, uid)),
        ctx.getDocs(scoreSummaryCollection(ctx, uid)),
      ];
      if (includeMigrations) {
        queries.push(
          Promise.resolve(ctx.getDocs(migrationsCollection(ctx, uid))).catch(() => ({ docs: [] })),
        );
      }
      const [scoreSnap, summarySnap, migrationSnap] = await Promise.all(queries);
      scoreSnap?.docs?.forEach((docSnap) => {
        if (docSnap?.id) {
          discoveredIds.add(docSnap.id);
          if (typeof docSnap.data === 'function') {
            prefetchedScoreData.set(docSnap.id, docSnap.data() || null);
          }
        }
      });
      summarySnap?.docs?.forEach((docSnap) => {
        if (docSnap?.id) {
          discoveredIds.add(docSnap.id);
          if (!prefetchedScoreData.has(docSnap.id) && typeof docSnap.data === 'function') {
            prefetchedScoreData.set(docSnap.id, docSnap.data() || null);
          }
        }
      });
      migrationSnap?.docs?.forEach((docSnap) => {
        if (docSnap?.id) {
          discoveredMigrationIds.add(docSnap.id);
        }
      });
      if (requireCompleteEnumeration) {
        (scoreIds || []).filter(Boolean).forEach((id) => discoveredIds.add(id));
      }
    } catch (error) {
      if (requireCompleteEnumeration) {
        const abortError = new Error('無法取得完整的雲端待刪資料清單，為避免殘留未清理的雲端譜面，已中止刪除流程。');
        abortError.code = error?.code || 'enumeration-failed';
        abortError.dataPreserved = true;
        abortError.cause = error;
        throw abortError;
      }
      console.warn('Could not enumerate full score collection before batch delete.', error);
    }
  } else if (requireCompleteEnumeration) {
    const abortError = new Error('目前連線環境不支援完整枚舉雲端曲庫，已中止帳號刪除流程。');
    abortError.code = 'enumeration-unavailable';
    abortError.dataPreserved = true;
    throw abortError;
  }

  const uniqueIds = Array.from(discoveredIds);
  const operations = [];
  const storagePaths = [...extraStoragePaths];

  for (const id of uniqueIds) {
    let data;
    if (prefetchedScoreData.has(id)) {
      data = prefetchedScoreData.get(id);
    } else {
      const snapshot = await ctx.getDoc(scoreDoc(ctx, uid, id));
      data = snapshot.exists() ? snapshot.data() : null;
    }
    const storagePath = data?.contentStorage?.path ?? null;
    const publicStoragePath = data?.publicStoragePath ?? null;
    const publicId = data?.publicId ?? (data?.isPublic ? createPublicScoreId(uid, id) : null);

    if (storagePath) {
      storagePaths.push(storagePath);
    }
    if (publicStoragePath) {
      storagePaths.push(publicStoragePath);
    }

    operations.push({ type: 'delete', ref: scoreDoc(ctx, uid, id) });
    operations.push({ type: 'delete', ref: scoreSummaryDoc(ctx, uid, id) });
    if (publicId) {
      operations.push({ type: 'delete', ref: publicScoreDoc(ctx, publicId) });
      operations.push({ type: 'delete', ref: publicScoreSummaryDoc(ctx, publicId) });
    }
  }

  for (const migrationId of discoveredMigrationIds) {
    operations.push({ type: 'delete', ref: migrationDoc(ctx, uid, migrationId) });
  }

  const uniqueStoragePaths = Array.from(new Set(storagePaths));
  options.onStoragePathsDiscovered?.(uniqueStoragePaths);

  if (!uniqueIds.length && !uniqueStoragePaths.length && !discoveredMigrationIds.size) {
    return {
      status: 'completed',
      deletedCount: 0,
      deletedScoreIds: [],
      pendingScoreIds: [],
      committedBatches: 0,
      deletedStoragePaths: [],
      failedStoragePaths: [],
      storageErrors: [],
    };
  }

  let committedBatches = 0;
  if (operations.length > 0) {
    options.onStageChange?.(ACCOUNT_DELETION_STATES.DELETING_FIRESTORE);
    committedBatches = await commitChunkedOperations(
      ctx,
      operations,
      options.maxBatchOperations ?? MAX_FIRESTORE_BATCH_OPERATIONS,
    );
  }

  options.onStageChange?.(ACCOUNT_DELETION_STATES.DELETING_STORAGE);
  const storageCleanup = await deleteStoragePathsWithRetry(
    ctx,
    uniqueStoragePaths,
    options.storageRetryCount ?? 1,
  );

  return {
    status: storageCleanup.failedStoragePaths.length > 0
      ? ACCOUNT_DELETION_STATES.STORAGE_CLEANUP_PENDING
      : 'completed',
    deletedCount: uniqueIds.length,
    deletedScoreIds: uniqueIds,
    pendingScoreIds: [],
    committedBatches,
    deletedStoragePaths: storageCleanup.deletedStoragePaths,
    failedStoragePaths: storageCleanup.failedStoragePaths,
    storageErrors: storageCleanup.storageErrors,
  };
}

export async function uploadScores(ctx, uid, files, options = {}) {
  const {
    preserveId = false,
    concurrency = 3,
    onProgress = null,
    continueOnError = false,
  } = options;

  const prepared = files.map((file, index) => createUploadPayload(file, index, { preserveId }));

  if (!onProgress && !continueOnError && prepared.length <= 5) {
    return Promise.all(
      prepared.map((file) => saveScore(ctx, uid, file.title, file.payload)),
    );
  }

  const safeConcurrency = Math.max(1, Math.min(5, Number(concurrency) || 3));
  const results = [];
  const errors = [];
  let completed = 0;

  for (let offset = 0; offset < prepared.length; offset += safeConcurrency) {
    const slice = prepared.slice(offset, offset + safeConcurrency);
    await Promise.all(
      slice.map(async (file) => {
        try {
          const savedId = await saveScore(ctx, uid, file.title, file.payload);
          results.push(savedId);
        } catch (error) {
          if (!continueOnError) {
            throw error;
          }
          errors.push({ title: file.title, error });
        } finally {
          completed += 1;
          onProgress?.({
            completed,
            total: prepared.length,
            succeeded: results.length,
            failed: errors.length,
            currentTitle: file.title,
          });
        }
      }),
    );
  }

  return {
    total: prepared.length,
    succeeded: results.length,
    failed: errors.length,
    ids: results,
    errors,
  };
}

async function collectAnonymousScoresForMigration(ctx, uid) {
  if (!uid) {
    return [];
  }
  if (typeof ctx.getDocs !== 'function' || typeof ctx.collection !== 'function') {
    const err = new Error('無法讀取匿名帳號的雲端曲庫，已中止帳號切換以保護原有譜面。');
    err.code = 'migration-read-unavailable';
    throw err;
  }

  let snapshot;
  try {
    snapshot = await ctx.getDocs(scoreCollection(ctx, uid));
  } catch (error) {
    const wrapped = new Error('無法完整讀取目前匿名帳號的雲端譜面，為避免資料遺失已中止帳號切換，請確認網路連線後重試。');
    wrapped.code = error?.code || 'migration-snapshot-failed';
    wrapped.cause = error;
    throw wrapped;
  }

  const docs = snapshot?.docs ?? [];
  const loaded = [];
  for (const docSnap of docs) {
    try {
      const data = { id: docSnap.id, ...docSnap.data() };
      const hydrated = await fetchStoredScoreRawText(data);
      loaded.push(normalizeLoadedScore(hydrated));
    } catch (error) {
      const wrapped = new Error(`讀取匿名譜面「${docSnap.id}」內容失敗，為避免遷移遺漏已中止帳號切換。`);
      wrapped.code = error?.code || 'migration-score-hydration-failed';
      wrapped.cause = error;
      throw wrapped;
    }
  }
  return loaded;
}

export async function persistMigrationRecord(ctx, targetUid, migrationReport) {
  if (!targetUid || !migrationReport?.migrationId) {
    const invalidError = new Error('遷移紀錄缺少必要識別資訊，已中止遷移寫入。');
    invalidError.code = 'migration-ledger-invalid';
    throw invalidError;
  }
  if (typeof ctx?.setDoc !== 'function' || typeof ctx?.doc !== 'function') {
    const unavailableError = new Error('無法寫入雲端遷移狀態紀錄，為避免資料遺漏已中止遷移。');
    unavailableError.code = 'migration-ledger-unavailable';
    throw unavailableError;
  }

  try {
    await ctx.setDoc(
      migrationDoc(ctx, targetUid, migrationReport.migrationId),
      {
        ...migrationReport,
        targetUid,
        updatedAt: ctx.serverTimestamp ? ctx.serverTimestamp() : Date.now(),
      },
    );
  } catch (error) {
    const wrapped = new Error('無法寫入帳號遷移紀錄，為避免遷移狀態遺失已中止流程，請稍後重試。');
    wrapped.code = error?.code || 'migration-ledger-write-failed';
    wrapped.migrationReport = migrationReport;
    wrapped.cause = error;
    throw wrapped;
  }
}

async function readExistingMigrationRecord(ctx, targetUid, migrationId) {
  if (typeof ctx?.getDoc !== 'function' || typeof ctx?.doc !== 'function') {
    return null;
  }
  try {
    const snap = await ctx.getDoc(migrationDoc(ctx, targetUid, migrationId));
    return snap?.exists?.() ? snap.data() : null;
  } catch (error) {
    const wrapped = new Error('無法讀取既有遷移紀錄，為避免重複建立譜面已中止遷移重試。');
    wrapped.code = error?.code || 'migration-ledger-read-failed';
    wrapped.cause = error;
    throw wrapped;
  }
}

export async function executeAnonymousScoreMigration(ctx, sourceAnonymousUid, targetUid, anonymousScores = [], options = {}) {
  const migrationId = options.migrationId || `anon_${sourceAnonymousUid}_to_${targetUid}`;
  const existingLedger = await readExistingMigrationRecord(ctx, targetUid, migrationId);
  const existingItemsBySourceId = new Map(
    (Array.isArray(existingLedger?.items) ? existingLedger.items : [])
      .filter((entry) => entry?.sourceScoreId)
      .map((entry) => [entry.sourceScoreId, entry]),
  );

  const items = anonymousScores.map((score) => {
    const sourceScoreId = score.id || 'score';
    const previous = existingItemsBySourceId.get(sourceScoreId);
    const alreadyCompleted = previous?.status === 'completed';

    return {
      sourceScoreId,
      targetScoreId: previous?.targetScoreId || `${sourceScoreId}-migrated-${sourceAnonymousUid.slice(0, 6)}`,
      title: score.title || previous?.title || DEFAULT_SCORE_NAME,
      wasPublic: Boolean(score.isPublic ?? previous?.wasPublic),
      sourcePublicId: score.publicId || previous?.sourcePublicId || null,
      targetPublicId: previous?.targetPublicId || null,
      status: alreadyCompleted ? 'completed' : 'pending',
      error: alreadyCompleted ? null : null,
      completedAt: alreadyCompleted ? (previous.completedAt ?? new Date().toISOString()) : null,
    };
  });

  const recomputeCounts = (report) => {
    report.completedCount = report.items.filter((entry) => entry.status === 'completed').length;
    report.failedCount = report.items.filter((entry) => entry.status === 'failed').length;
  };

  const migrationReport = {
    migrationId,
    sourceAnonymousUid,
    targetUid,
    status: items.length > 0 ? 'pending' : 'completed',
    totalCount: items.length,
    completedCount: 0,
    failedCount: 0,
    completedAt: null,
    items,
  };
  recomputeCounts(migrationReport);

  if (items.length === 0) {
    migrationReport.completedAt = new Date().toISOString();
    await persistMigrationRecord(ctx, targetUid, migrationReport);
    return migrationReport;
  }

  if (migrationReport.completedCount === items.length) {
    migrationReport.status = 'completed';
    migrationReport.completedAt = existingLedger?.completedAt ?? new Date().toISOString();
    await persistMigrationRecord(ctx, targetUid, migrationReport);
    return migrationReport;
  }

  migrationReport.status = 'in_progress';
  await persistMigrationRecord(ctx, targetUid, migrationReport);

  for (let index = 0; index < anonymousScores.length; index += 1) {
    const score = anonymousScores[index];
    const item = migrationReport.items[index];

    // Idempotent retry: skip items already marked completed in the persisted migration ledger
    if (item.status === 'completed') {
      continue;
    }

    item.status = 'in_progress';
    item.error = null;

    try {
      const payload = {
        ...score,
        id: item.targetScoreId,
        migratedFromUid: sourceAnonymousUid,
        originalScoreId: score.id || null,
      };

      if (item.wasPublic) {
        const published = await publishScore(ctx, targetUid, item.title, {
          ...payload,
          isPublic: true,
        });
        item.targetPublicId = published.publicId;
      } else {
        await saveScore(ctx, targetUid, item.title, {
          ...payload,
          isPublic: false,
        });
      }

      item.status = 'completed';
      item.error = null;
      item.completedAt = new Date().toISOString();
    } catch (error) {
      item.status = 'failed';
      item.error = String(error?.message || error || 'Migration failed');
      item.completedAt = null;
    }

    recomputeCounts(migrationReport);
    await persistMigrationRecord(ctx, targetUid, migrationReport);
  }

  recomputeCounts(migrationReport);
  migrationReport.status = migrationReport.failedCount > 0 ? 'failed' : 'completed';
  migrationReport.completedAt = migrationReport.status === 'completed'
    ? new Date().toISOString()
    : null;
  await persistMigrationRecord(ctx, targetUid, migrationReport);

  if (migrationReport.failedCount > 0) {
    const migrationError = new Error(
      `Google 帳號已登入，但有 ${migrationReport.failedCount} 首匿名譜面遷移未完成（已完成 ${migrationReport.completedCount}/${migrationReport.totalCount}），請重試遷移。`,
    );
    migrationError.code = 'migration-partial-failure';
    migrationError.migrationReport = migrationReport;
    throw migrationError;
  }

  return migrationReport;
}

function normalizeGoogleAuthError(error) {
  const code = String(error?.code ?? '');
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    const wrapped = new Error('已取消 Google 登入視窗，本機譜面與演奏狀態不受影響。');
    wrapped.code = code;
    return wrapped;
  }
  if (code === 'auth/popup-blocked') {
    const wrapped = new Error('瀏覽器阻擋了 Google 登入彈跳視窗，請允許彈跳視窗後再試一次。');
    wrapped.code = code;
    return wrapped;
  }
  if (code === 'auth/unauthorized-domain') {
    const wrapped = new Error('目前網域尚未加入 Firebase Auth 授權網域清單，本機匯入與匯出仍可正常使用。');
    wrapped.code = code;
    return wrapped;
  }
  return error;
}

export async function linkOrSignInWithGoogle(ctx) {
  if (!ctx?.GoogleAuthProvider) {
    throw new Error('Google 帳號綁定模組尚未載入。');
  }
  const provider = new ctx.GoogleAuthProvider();
  const currentUser = ctx.auth?.currentUser;

  if (currentUser?.isAnonymous && typeof ctx.linkWithPopup === 'function') {
    const anonymousUid = currentUser.uid;
    try {
      const credential = await ctx.linkWithPopup(currentUser, provider);
      return credential.user;
    } catch (error) {
      const code = String(error?.code ?? '');
      if (code === 'auth/credential-already-in-use' || code === 'auth/email-already-in-use') {
        const anonymousScores = await collectAnonymousScoresForMigration(ctx, anonymousUid);
        const unpublishedPublicScores = [];
        // Unpublish old anonymous public copies while still authenticated as anonymousUid
        for (const score of anonymousScores) {
          if (score.isPublic && score.id) {
            try {
              const removed = await unpublishScore(ctx, anonymousUid, score.id);
              if (removed) {
                unpublishedPublicScores.push(score);
              }
            } catch (unpubError) {
              console.warn(`Could not unpublish old anonymous score "${score.id}" before switch.`, unpubError);
            }
          }
        }
        try {
          const signInCredential = await ctx.signInWithPopup(ctx.auth, provider);
          const nextUser = signInCredential.user;
          if (nextUser?.uid && nextUser.uid !== anonymousUid && anonymousScores.length > 0) {
            const migrationReport = await executeAnonymousScoreMigration(
              ctx,
              anonymousUid,
              nextUser.uid,
              anonymousScores,
            );
            nextUser.migrationReport = migrationReport;
          }
          return nextUser;
        } catch (signInError) {
          // If signInWithPopup itself failed while still authenticated as anonymousUid, restore unpublished copies
          if (ctx.auth?.currentUser?.uid === anonymousUid && unpublishedPublicScores.length > 0) {
            for (const score of unpublishedPublicScores) {
              try {
                await publishScore(ctx, anonymousUid, score.title || DEFAULT_SCORE_NAME, {
                  ...score,
                  isPublic: true,
                });
              } catch (restoreError) {
                console.warn(`Could not restore anonymous public score "${score.id}" after cancelled sign-in.`, restoreError);
              }
            }
          }
          throw normalizeGoogleAuthError(signInError);
        }
      }
      throw normalizeGoogleAuthError(error);
    }
  }

  try {
    const credential = await ctx.signInWithPopup(ctx.auth, provider);
    return credential.user;
  } catch (error) {
    throw normalizeGoogleAuthError(error);
  }
}

function isSessionFreshForAccountDeletion(currentUser, maxAgeMs = RECENT_LOGIN_MAX_AGE_MS) {
  if (!currentUser || currentUser.isAnonymous) {
    return true;
  }
  const lastSignInTime = currentUser.metadata?.lastSignInTime;
  if (!lastSignInTime) {
    return true;
  }
  const parsedTime = typeof lastSignInTime === 'number' ? lastSignInTime : Date.parse(lastSignInTime);
  if (!Number.isFinite(parsedTime)) {
    return true;
  }
  return (Date.now() - parsedTime) <= maxAgeMs;
}

async function readPendingAccountDeletionLedger(ctx, uid, deletionId) {
  if (typeof ctx?.getDoc !== 'function' || typeof ctx?.doc !== 'function') {
    return null;
  }
  try {
    const snap = await ctx.getDoc(accountDeletionDoc(ctx, uid, deletionId));
    return snap?.exists?.() ? snap.data() : null;
  } catch {
    return null;
  }
}

async function persistAccountDeletionLedger(ctx, uid, deletionJob) {
  if (typeof ctx?.setDoc !== 'function' || typeof ctx?.doc !== 'function') {
    return false;
  }
  try {
    await ctx.setDoc(accountDeletionDoc(ctx, uid, deletionJob.deletionId), {
      ...deletionJob,
      uid,
      updatedAt: ctx.serverTimestamp ? ctx.serverTimestamp() : Date.now(),
    });
    return true;
  } catch (error) {
    console.warn('Could not persist account deletion cleanup ledger.', error);
    return false;
  }
}

async function removeAccountDeletionLedger(ctx, uid, deletionId) {
  if (typeof ctx?.deleteDoc !== 'function' || typeof ctx?.doc !== 'function') {
    return;
  }
  try {
    await ctx.deleteDoc(accountDeletionDoc(ctx, uid, deletionId));
  } catch {
    // Ignore if ledger doc does not exist or cannot be removed
  }
}

export async function ensureCanDeleteUserAccount(ctx, uid, options = {}) {
  const currentUser = ctx.auth?.currentUser;
  if (!currentUser || currentUser.uid !== uid) {
    const mismatchError = new Error('目前登入的使用者身分與待刪除帳號不一致，已中止刪除流程。');
    mismatchError.code = 'auth/user-mismatch';
    mismatchError.dataPreserved = true;
    mismatchError.deletionState = ACCOUNT_DELETION_STATES.FAILED;
    throw mismatchError;
  }

  const needsReauth = Boolean(options.requireReauth)
    || !isSessionFreshForAccountDeletion(currentUser, options.maxAuthAgeMs ?? RECENT_LOGIN_MAX_AGE_MS);

  if (needsReauth && !currentUser.isAnonymous) {
    options.onStateChange?.(ACCOUNT_DELETION_STATES.REAUTH_REQUIRED);
    if (typeof ctx.reauthenticateWithPopup === 'function' && ctx.GoogleAuthProvider) {
      try {
        await ctx.reauthenticateWithPopup(currentUser, new ctx.GoogleAuthProvider());
      } catch (error) {
        const wrapped = new Error('刪除帳號前需要重新驗證 Google 身分；驗證未完成，雲端譜面資料仍完整保留。');
        wrapped.code = error?.code || 'auth/requires-recent-login';
        wrapped.dataPreserved = true;
        wrapped.deletionState = ACCOUNT_DELETION_STATES.FAILED;
        wrapped.cause = error;
        throw wrapped;
      }

      const verifiedUser = ctx.auth?.currentUser ?? currentUser;
      if (!verifiedUser || verifiedUser.uid !== uid) {
        const mismatchAfterReauth = new Error('重新驗證後的帳號身分與待刪除帳號不一致，已中止刪除流程。');
        mismatchAfterReauth.code = 'auth/user-mismatch';
        mismatchAfterReauth.dataPreserved = true;
        mismatchAfterReauth.deletionState = ACCOUNT_DELETION_STATES.FAILED;
        throw mismatchAfterReauth;
      }
      return verifiedUser;
    }

    const staleError = new Error('刪除帳號需要近期登入驗證；為保護您的資料，在完成重新登入驗證前不會清除任何雲端譜面。');
    staleError.code = 'auth/requires-recent-login';
    staleError.dataPreserved = true;
    staleError.deletionState = ACCOUNT_DELETION_STATES.FAILED;
    throw staleError;
  }

  return currentUser;
}

export async function deleteUserAccountAndData(ctx, uid, scoreIds = [], options = {}) {
  const lockKey = `${ctx?.appId || 'default'}:${uid || ''}`;
  if (inFlightAccountDeletions.has(lockKey)) {
    const dupError = new Error('帳號刪除流程正在進行中，請勿重複觸發。');
    dupError.code = 'account-deletion-in-progress';
    dupError.dataPreserved = true;
    dupError.deletionState = ACCOUNT_DELETION_STATES.PENDING;
    throw dupError;
  }

  inFlightAccountDeletions.add(lockKey);
  const deletionId = options.deletionId || 'current';
  const deletionJob = {
    deletionId,
    uid,
    state: ACCOUNT_DELETION_STATES.PREFLIGHT,
    stateHistory: [ACCOUNT_DELETION_STATES.PREFLIGHT],
    firestoreDeleted: false,
    storageDeleted: false,
    authDeleted: false,
    deletedCount: 0,
    deletedScoreIds: [],
    committedBatches: 0,
    pendingStoragePaths: [],
    failedStoragePaths: [],
    lastError: null,
  };

  const transition = (nextState) => {
    if (deletionJob.state !== nextState) {
      deletionJob.state = nextState;
      deletionJob.stateHistory.push(nextState);
      options.onStateChange?.(nextState, { ...deletionJob });
    }
  };

  try {
    // Step 1: Preflight & reauthentication BEFORE touching any cloud data
    const currentUser = await ensureCanDeleteUserAccount(ctx, uid, {
      ...options,
      onStateChange: transition,
    });

    // Step 2: Recover any previously pending Storage cleanup paths from an earlier interrupted deletion
    transition(ACCOUNT_DELETION_STATES.PENDING);
    const existingLedger = await readPendingAccountDeletionLedger(ctx, uid, deletionId);
    const priorPendingStoragePaths = Array.isArray(existingLedger?.pendingStoragePaths)
      ? existingLedger.pendingStoragePaths.filter(Boolean)
      : [];

    // Step 3 & 4: Enumerate all cloud data, delete Firestore batches, then delete Storage objects
    let discoveredStoragePaths = [...priorPendingStoragePaths];
    let cleanupResult;
    try {
      cleanupResult = await deleteScoresInBatches(ctx, uid, scoreIds, {
        ...options,
        includeMigrations: true,
        extraStoragePaths: priorPendingStoragePaths,
        requireCompleteEnumeration: options.requireCompleteEnumeration ?? true,
        onStoragePathsDiscovered: (paths) => {
          discoveredStoragePaths = paths;
          deletionJob.pendingStoragePaths = [...paths];
        },
        onStageChange: (stage) => {
          if (stage === ACCOUNT_DELETION_STATES.DELETING_FIRESTORE) {
            transition(ACCOUNT_DELETION_STATES.DELETING_FIRESTORE);
          } else if (stage === ACCOUNT_DELETION_STATES.DELETING_STORAGE) {
            deletionJob.firestoreDeleted = true;
            transition(ACCOUNT_DELETION_STATES.DELETING_STORAGE);
          }
        },
      });
    } catch (batchError) {
      transition(ACCOUNT_DELETION_STATES.FAILED);
      deletionJob.committedBatches = Number(batchError?.committedBatches) || 0;
      deletionJob.lastError = String(batchError?.message || batchError || 'Firestore deletion failed');
      deletionJob.pendingStoragePaths = discoveredStoragePaths;
      if (batchError?.partialFailure) {
        await persistAccountDeletionLedger(ctx, uid, deletionJob);
      }
      batchError.deletionState = deletionJob.state;
      batchError.stateHistory = [...deletionJob.stateHistory];
      batchError.deletionJob = { ...deletionJob };
      batchError.authDeleted = false;
      throw batchError;
    }

    deletionJob.firestoreDeleted = true;
    deletionJob.deletedCount = cleanupResult.deletedCount;
    deletionJob.deletedScoreIds = [...cleanupResult.deletedScoreIds];
    deletionJob.committedBatches = cleanupResult.committedBatches;
    deletionJob.failedStoragePaths = [...cleanupResult.failedStoragePaths];
    deletionJob.pendingStoragePaths = [...cleanupResult.failedStoragePaths];

    // Step 4b: If ANY Storage objects failed to delete, persist pending cleanup ledger and DO NOT delete Auth!
    if (cleanupResult.failedStoragePaths.length > 0) {
      transition(ACCOUNT_DELETION_STATES.STORAGE_CLEANUP_PENDING);
      deletionJob.storageDeleted = false;
      deletionJob.authDeleted = false;
      deletionJob.lastError = `Failed to delete ${cleanupResult.failedStoragePaths.length} Storage object(s).`;
      const ledgerPersisted = await persistAccountDeletionLedger(ctx, uid, deletionJob);

      const storageError = new Error(
        `雲端資料庫譜面已刪除，但有 ${cleanupResult.failedStoragePaths.length} 個 Storage 檔案尚未清理完成；已記錄待清理清單並保留帳號登入狀態，請重試刪除以完成清理。`,
      );
      storageError.code = 'storage-cleanup-pending';
      storageError.deletionState = ACCOUNT_DELETION_STATES.STORAGE_CLEANUP_PENDING;
      storageError.stateHistory = [...deletionJob.stateHistory];
      storageError.recoverable = true;
      storageError.ledgerPersisted = ledgerPersisted;
      storageError.firestoreDeleted = true;
      storageError.storageDeleted = false;
      storageError.authDeleted = false;
      storageError.failedStoragePaths = [...cleanupResult.failedStoragePaths];
      storageError.cleanupResult = cleanupResult;
      storageError.deletionJob = { ...deletionJob };
      throw storageError;
    }

    deletionJob.storageDeleted = true;
    deletionJob.pendingStoragePaths = [];

    // Remove any previously persisted deletion ledger before removing the Auth account
    if (existingLedger) {
      await removeAccountDeletionLedger(ctx, uid, deletionId);
    }

    // Step 5: Delete Firebase Auth user account (with reauth retry if required)
    transition(ACCOUNT_DELETION_STATES.DELETING_AUTH);
    if (typeof ctx.deleteUser === 'function') {
      try {
        await ctx.deleteUser(currentUser);
      } catch (error) {
        let authDeleteError = error;
        const code = String(authDeleteError?.code ?? '');
        let deletedAfterReauth = false;
        if (code === 'auth/requires-recent-login' && typeof ctx.reauthenticateWithPopup === 'function' && ctx.GoogleAuthProvider) {
          transition(ACCOUNT_DELETION_STATES.REAUTH_REQUIRED);
          try {
            await ctx.reauthenticateWithPopup(currentUser, new ctx.GoogleAuthProvider());
            transition(ACCOUNT_DELETION_STATES.DELETING_AUTH);
            await ctx.deleteUser(currentUser);
            deletedAfterReauth = true;
          } catch (retryError) {
            authDeleteError = retryError;
          }
        }

        if (!deletedAfterReauth) {
          transition(ACCOUNT_DELETION_STATES.FAILED);
          deletionJob.authDeleted = false;
          deletionJob.lastError = String(authDeleteError?.message || authDeleteError || 'Firebase Auth deleteUser failed');
          await persistAccountDeletionLedger(ctx, uid, deletionJob);

          const finalCode = String(authDeleteError?.code ?? 'auth-delete-failed');
          const wrapped = new Error(
            finalCode === 'auth/requires-recent-login'
              ? '雲端譜面資料與檔案已清除；但刪除帳號需要近期登入驗證，請重新登入 Google 帳號後再按一次刪除帳號。'
              : '雲端譜面資料與檔案已清除，但刪除 Firebase 帳號失敗，請稍後重試刪除帳號。',
          );
          wrapped.code = finalCode;
          wrapped.deletionState = ACCOUNT_DELETION_STATES.FAILED;
          wrapped.stateHistory = [...deletionJob.stateHistory];
          wrapped.firestoreDeleted = true;
          wrapped.storageDeleted = true;
          wrapped.authDeleted = false;
          wrapped.cleanupResult = cleanupResult;
          wrapped.deletionJob = { ...deletionJob };
          wrapped.cause = authDeleteError;
          throw wrapped;
        }
      }
    }

    deletionJob.authDeleted = true;
    transition(ACCOUNT_DELETION_STATES.COMPLETED);

    return {
      ...cleanupResult,
      status: ACCOUNT_DELETION_STATES.COMPLETED,
      state: ACCOUNT_DELETION_STATES.COMPLETED,
      deletionState: ACCOUNT_DELETION_STATES.COMPLETED,
      stateHistory: [...deletionJob.stateHistory],
      firestoreDeleted: true,
      storageDeleted: true,
      authDeleted: true,
      deletionJob: { ...deletionJob },
    };
  } finally {
    inFlightAccountDeletions.delete(lockKey);
  }
}


