import { appCheckSiteKey, appId, getFirebaseConfig, getFirebaseConfigError, initialAuthToken } from '../config/appConfig.js';
import { DEFAULT_SCORE_NAME } from '../config/branding.js';
import { createScoreDocument, SCORE_SOURCE_TYPES, serializeScoreContent } from '../utils/scoreDocument.js';

let firebaseContextPromise;
export const SCORE_COMPILER_VERSION = 'wind-poetry-score-compiler@2';
const SCORE_LIST_LIMIT = 40;
const FIRESTORE_SCORE_SAFE_BYTES = 850 * 1024;
const FIRESTORE_SCORE_STORAGE_THRESHOLD_BYTES = 500 * 1024;
export const MAX_STORAGE_DOWNLOAD_BYTES = 20 * 1024 * 1024;
const DEFAULT_STORAGE_FETCH_TIMEOUT_MS = 15000;
const RECENT_LOGIN_MAX_AGE_MS = 5 * 60 * 1000;
const SCORE_STORAGE_CONTENT_TYPE = 'application/json; charset=utf-8';
const FIREBASE_PERMISSION_DEBUG_HINT = '請確認 Firebase Console 中的 Authentication 已啟用「匿名登入 (Anonymous)」，且 firestore.rules 已正確部署。';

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
    console.warn(FIREBASE_PERMISSION_DEBUG_HINT);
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
    || host === 'storage.example'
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
      signInAnonymously,
      onAuthStateChanged,
      signInWithCustomToken,
      GoogleAuthProvider,
      linkWithPopup,
      signInWithPopup,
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
  let db;
  try {
    db = initializeFirestore(app, {
      localCache: persistentLocalCache(),
    });
  } catch (error) {
    db = getFirestore(app);
    console.warn('Firestore persistent cache fallback to default memory cache.', error);
  }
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
    getDocs,
    setDoc,
    writeBatch,
    serverTimestamp,
    onAuthStateChanged,
    signInAnonymously,
    signInWithCustomToken,
    GoogleAuthProvider,
    linkWithPopup,
    signInWithPopup,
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
      resolvedUser = nextUser;
      onUserChange?.(nextUser);
      if (isInitialState) {
        isInitialState = false;
        resolve(nextUser);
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

    if (initialAuthToken) {
      const credential = await ctx.signInWithCustomToken(ctx.auth, initialAuthToken);
      resolvedUser = credential.user ?? resolvedUser;
    } else if (!existingUser) {
      const credential = await ctx.signInAnonymously(ctx.auth);
      resolvedUser = credential.user ?? resolvedUser;
    }

    const user = resolvedUser ?? ctx.auth.currentUser;
    if (!user?.uid) {
      throw new Error('Firebase Auth 已連線，但未取得有效的使用者 UID。');
    }
    onUserChange?.(user);
    resolvedUser = user;
  } catch (error) {
    logFirebasePermissionDebugHint(error);
    console.warn('Firebase Auth Error', error);
    authUnsubscribe?.();
    throw error;
  }

  return { ctx, user: resolvedUser ?? ctx.auth.currentUser, unsubscribe: authUnsubscribe };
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

function migrationDoc(ctx, uid, migrationId) {
  return ctx.doc(ctx.db, 'artifacts', ctx.appId, 'users', uid, 'migrations', migrationId);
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
        url: reference?.url ?? '',
        type: reference?.type ?? 'link',
      }))
      : [],
    referenceNotes: documentData.referenceNotes ?? '',
    contentLength: String(documentData.rawText ?? '').length,
    contentStorage: documentData.contentStorage ?? null,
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

function createUploadPayload(file, index) {
  const payload = file?.payload ?? {};
  const uploadId = buildUniqueUploadId(resolvePayloadStorageId(payload, file?.title), index);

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
  const resolvedId = resolvePayloadStorageId(payload, title);
  const normalized = createScoreDocument({
    ...payload,
    id: resolvedId,
    title,
  });
  const storedRawText = normalized.rawText || (
    normalized.sourceType === SCORE_SOURCE_TYPES.JSON
      ? serializeScoreContent(normalized.content, normalized.sourceType)
      : normalized.rawText
  );

  const ref = scoreDoc(ctx, uid, normalized.id || title);
  const existingSnapshot = await ctx.getDoc(ref);
  const existingData = existingSnapshot.exists() ? existingSnapshot.data() : null;
  const existingCreatedAt = existingData?.createdAt ?? null;
  const previousStoragePath = existingData?.contentStorage?.path ?? null;

  return {
    documentData: {
      ...normalized,
      ownerUid: uid,
      rawText: storedRawText,
      content: storedRawText,
      compilerVersion: SCORE_COMPILER_VERSION,
      createdAt: existingCreatedAt ?? ctx.serverTimestamp(),
      updatedAt: ctx.serverTimestamp(),
    },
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

async function prepareStoredScoreDocument(ctx, uid, title, data) {
  const { documentData, previousStoragePath } = await createScoreDocumentData(ctx, uid, title, data);
  const fullDocumentBytes = estimateJsonBytes(documentData);
  const storedDocumentData = { ...documentData };
  let uploadedStoragePath = null;

  if (fullDocumentBytes > FIRESTORE_SCORE_STORAGE_THRESHOLD_BYTES) {
    const storageInfo = await uploadScoreRawTextToStorage(ctx, uid, documentData);
    uploadedStoragePath = storageInfo.path;
    const storedContent = createStoredContentStub(documentData, storageInfo);
    storedDocumentData.rawText = storedContent;
    storedDocumentData.content = storedContent;
    storedDocumentData.contentStorage = storageInfo;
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
    references: Array.isArray(record.references) ? record.references : [],
    referenceNotes: record.referenceNotes ?? '',
    contentLength: Number(record.contentLength) || 0,
    copiedCount: Number(record.copiedCount) || 0,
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
  const preservedCopiedCount = existingPublicSummary.exists()
    ? Number(existingPublicSummary.data()?.copiedCount) || 0
    : 0;
  const publicScoreCreatedAt = existingPublicScore.exists()
    ? (existingPublicScore.data()?.createdAt ?? ctx.serverTimestamp())
    : ctx.serverTimestamp();
  const publicSummaryCreatedAt = existingPublicSummary.exists()
    ? (existingPublicSummary.data()?.createdAt ?? ctx.serverTimestamp())
    : ctx.serverTimestamp();
  const sharedAt = ctx.serverTimestamp();
  const publicDocumentData = {
    ...storedDocumentData,
    id: publicId,
    publicId,
    privateScoreId: privateId,
    ownerUid: uid,
    isPublic: true,
    createdAt: publicScoreCreatedAt,
    sharedAt,
    updatedAt: ctx.serverTimestamp(),
  };
  const publicSummaryData = createScoreSummary({
    ...summaryData,
    ...publicDocumentData,
    createdAt: publicSummaryCreatedAt,
    rawText: documentData.rawText,
    contentLength: String(documentData.rawText ?? '').length,
    copiedCount: preservedCopiedCount,
  });
  const privatePublicFields = {
    isPublic: true,
    publicId,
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
    throw error;
  }

  await cleanupObsoleteStorageIfNeeded(ctx, previousStoragePath, uploadedStoragePath);

  return {
    publicId,
    privateId,
  };
}

export async function unpublishScore(ctx, uid, privateId) {
  const snapshot = await ctx.getDoc(scoreDoc(ctx, uid, privateId));
  if (!snapshot.exists()) {
    return false;
  }
  const data = snapshot.data() || {};
  const publicId = data.publicId ?? createPublicScoreId(uid, privateId);
  const batch = ctx.writeBatch(ctx.db);
  batch.update(scoreDoc(ctx, uid, privateId), {
    isPublic: false,
    updatedAt: ctx.serverTimestamp(),
  });
  batch.update(scoreSummaryDoc(ctx, uid, privateId), {
    isPublic: false,
    updatedAt: ctx.serverTimestamp(),
  });
  batch.delete(publicScoreDoc(ctx, publicId));
  batch.delete(publicScoreSummaryDoc(ctx, publicId));
  await batch.commit();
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

export async function commitChunkedOperations(ctx, operations = [], chunkSize = MAX_FIRESTORE_BATCH_OPERATIONS) {
  const safeChunkSize = Math.max(1, Math.min(500, Number(chunkSize) || MAX_FIRESTORE_BATCH_OPERATIONS));
  let committedBatches = 0;

  for (let offset = 0; offset < operations.length; offset += safeChunkSize) {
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
    await batch.commit();
    committedBatches += 1;
  }

  return committedBatches;
}

export async function deleteScore(ctx, uid, id) {
  const snapshot = await ctx.getDoc(scoreDoc(ctx, uid, id));
  const data = snapshot.exists() ? snapshot.data() : null;
  const storagePath = data?.contentStorage?.path ?? null;
  const publicId = data?.publicId ?? (data?.isPublic ? createPublicScoreId(uid, id) : null);

  const batch = ctx.writeBatch(ctx.db);
  batch.delete(scoreDoc(ctx, uid, id));
  batch.delete(scoreSummaryDoc(ctx, uid, id));
  if (publicId) {
    batch.delete(publicScoreDoc(ctx, publicId));
    batch.delete(publicScoreSummaryDoc(ctx, publicId));
  }
  await batch.commit();

  if (storagePath) {
    await ctx.deleteObject(ctx.storageRef(ctx.storage, storagePath)).catch((error) => {
      console.warn(`Firebase Storage score cleanup failed for "${storagePath}".`, error);
    });
  }
}

export async function deleteScoresInBatches(ctx, uid, scoreIds = [], options = {}) {
  const requireCompleteEnumeration = Boolean(options.requireCompleteEnumeration);
  const discoveredIds = new Set(requireCompleteEnumeration ? [] : (scoreIds || []).filter(Boolean));

  if (typeof ctx.getDocs === 'function' && typeof ctx.collection === 'function') {
    try {
      const [scoreSnap, summarySnap] = await Promise.all([
        ctx.getDocs(scoreCollection(ctx, uid)),
        ctx.getDocs(scoreSummaryCollection(ctx, uid)),
      ]);
      scoreSnap?.docs?.forEach((docSnap) => {
        if (docSnap?.id) discoveredIds.add(docSnap.id);
      });
      summarySnap?.docs?.forEach((docSnap) => {
        if (docSnap?.id) discoveredIds.add(docSnap.id);
      });
      if (requireCompleteEnumeration) {
        (scoreIds || []).filter(Boolean).forEach((id) => discoveredIds.add(id));
      }
    } catch (error) {
      if (requireCompleteEnumeration) {
        const abortError = new Error('無法取得完整的雲端待刪資料清單，為避免殘留未清理的雲端譜面，已中止刪除流程。');
        abortError.code = error?.code || 'enumeration-failed';
        abortError.cause = error;
        throw abortError;
      }
      console.warn('Could not enumerate full score collection before batch delete.', error);
    }
  } else if (requireCompleteEnumeration) {
    const abortError = new Error('目前連線環境不支援完整枚舉雲端曲庫，已中止帳號刪除流程。');
    abortError.code = 'enumeration-unavailable';
    throw abortError;
  }

  const uniqueIds = Array.from(discoveredIds);
  if (!uniqueIds.length) {
    return {
      status: 'completed',
      deletedCount: 0,
      deletedScoreIds: [],
      pendingScoreIds: [],
      committedBatches: 0,
      failedStoragePaths: [],
    };
  }

  const operations = [];
  const storagePaths = [];

  for (const id of uniqueIds) {
    const snapshot = await ctx.getDoc(scoreDoc(ctx, uid, id));
    const data = snapshot.exists() ? snapshot.data() : null;
    const storagePath = data?.contentStorage?.path ?? null;
    const publicId = data?.publicId ?? (data?.isPublic ? createPublicScoreId(uid, id) : null);

    if (storagePath) {
      storagePaths.push(storagePath);
    }

    operations.push({ type: 'delete', ref: scoreDoc(ctx, uid, id) });
    operations.push({ type: 'delete', ref: scoreSummaryDoc(ctx, uid, id) });
    if (publicId) {
      operations.push({ type: 'delete', ref: publicScoreDoc(ctx, publicId) });
      operations.push({ type: 'delete', ref: publicScoreSummaryDoc(ctx, publicId) });
    }
  }

  const committedBatches = await commitChunkedOperations(
    ctx,
    operations,
    options.maxBatchOperations ?? MAX_FIRESTORE_BATCH_OPERATIONS,
  );

  const failedStoragePaths = [];
  for (const storagePath of storagePaths) {
    if (typeof ctx.deleteObject === 'function' && typeof ctx.storageRef === 'function') {
      try {
        await ctx.deleteObject(ctx.storageRef(ctx.storage, storagePath));
      } catch (error) {
        console.warn(`Firebase Storage score cleanup failed for "${storagePath}".`, error);
        failedStoragePaths.push(storagePath);
      }
    }
  }

  return {
    status: failedStoragePaths.length > 0 ? 'completed_with_storage_warnings' : 'completed',
    deletedCount: uniqueIds.length,
    deletedScoreIds: uniqueIds,
    pendingScoreIds: [],
    committedBatches,
    failedStoragePaths,
  };
}

export function uploadScores(ctx, uid, files) {
  return Promise.all(
    files
      .map((file, index) => createUploadPayload(file, index))
      .map((file) => saveScore(ctx, uid, file.title, file.payload)),
  );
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

async function persistMigrationRecord(ctx, targetUid, migrationReport) {
  if (!ctx?.setDoc || !ctx?.doc || !targetUid || !migrationReport?.migrationId) {
    return;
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
    console.warn('Could not persist migration ledger document.', error);
  }
}

export async function executeAnonymousScoreMigration(ctx, sourceAnonymousUid, targetUid, anonymousScores = []) {
  const migrationId = `anon_${sourceAnonymousUid}_to_${targetUid}`;
  const items = anonymousScores.map((score) => ({
    sourceScoreId: score.id || 'score',
    targetScoreId: `${score.id || 'score'}-migrated-${sourceAnonymousUid.slice(0, 6)}`,
    title: score.title || DEFAULT_SCORE_NAME,
    wasPublic: Boolean(score.isPublic),
    sourcePublicId: score.publicId || null,
    status: 'pending',
    error: null,
  }));

  const migrationReport = {
    migrationId,
    sourceAnonymousUid,
    targetUid,
    status: items.length > 0 ? 'pending' : 'completed',
    totalCount: items.length,
    completedCount: 0,
    failedCount: 0,
    items,
  };

  if (items.length === 0) {
    await persistMigrationRecord(ctx, targetUid, migrationReport);
    return migrationReport;
  }

  migrationReport.status = 'in_progress';
  await persistMigrationRecord(ctx, targetUid, migrationReport);

  for (let index = 0; index < anonymousScores.length; index += 1) {
    const score = anonymousScores[index];
    const item = migrationReport.items[index];
    item.status = 'in_progress';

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
      migrationReport.completedCount += 1;
    } catch (error) {
      item.status = 'failed';
      item.error = String(error?.message || error || 'Migration failed');
      migrationReport.failedCount += 1;
    }
  }

  migrationReport.status = migrationReport.failedCount > 0 ? 'failed' : 'completed';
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
    const wrapped = new Error('已取消 Google 登入視窗，原本的匿名雲端曲庫仍完整保留。');
    wrapped.code = code;
    return wrapped;
  }
  if (code === 'auth/popup-blocked') {
    const wrapped = new Error('瀏覽器阻擋了 Google 登入彈跳視窗，請允許彈跳視窗後再試一次。');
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
        // Unpublish old anonymous public copies while still authenticated as anonymousUid
        for (const score of anonymousScores) {
          if (score.isPublic && score.id) {
            try {
              await unpublishScore(ctx, anonymousUid, score.id);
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

export async function ensureCanDeleteUserAccount(ctx, uid, options = {}) {
  const currentUser = ctx.auth?.currentUser;
  if (!currentUser || currentUser.uid !== uid) {
    const mismatchError = new Error('目前登入的使用者身分與待刪除帳號不一致，已中止刪除流程。');
    mismatchError.code = 'auth/user-mismatch';
    throw mismatchError;
  }

  const needsReauth = Boolean(options.requireReauth)
    || !isSessionFreshForAccountDeletion(currentUser, options.maxAuthAgeMs ?? RECENT_LOGIN_MAX_AGE_MS);

  if (needsReauth && !currentUser.isAnonymous) {
    if (typeof ctx.reauthenticateWithPopup === 'function' && ctx.GoogleAuthProvider) {
      try {
        await ctx.reauthenticateWithPopup(currentUser, new ctx.GoogleAuthProvider());
      } catch (error) {
        const wrapped = new Error('刪除帳號前需要重新驗證 Google 身分；驗證未完成，雲端譜面資料仍完整保留。');
        wrapped.code = error?.code || 'auth/requires-recent-login';
        wrapped.dataPreserved = true;
        throw wrapped;
      }
    } else {
      const staleError = new Error('刪除帳號需要近期登入驗證；為保護您的資料，在完成重新登入驗證前不會清除任何雲端譜面。');
      staleError.code = 'auth/requires-recent-login';
      staleError.dataPreserved = true;
      throw staleError;
    }
  }

  return currentUser;
}

export async function deleteUserAccountAndData(ctx, uid, scoreIds = [], options = {}) {
  // Step 1 & 2: Verify user identity and recent login readiness BEFORE touching any cloud data
  const currentUser = await ensureCanDeleteUserAccount(ctx, uid, options);

  // Step 3: Enumerate complete cloud score list and clean up in batches (aborts if enumeration fails)
  const cleanupResult = await deleteScoresInBatches(ctx, uid, scoreIds, {
    ...options,
    requireCompleteEnumeration: options.requireCompleteEnumeration ?? true,
  });

  // Step 4: Delete Firebase Auth user account (with reauth retry if available)
  if (typeof ctx.deleteUser === 'function') {
    try {
      await ctx.deleteUser(currentUser);
    } catch (error) {
      const code = String(error?.code ?? '');
      if (code === 'auth/requires-recent-login') {
        if (typeof ctx.reauthenticateWithPopup === 'function' && ctx.GoogleAuthProvider) {
          await ctx.reauthenticateWithPopup(currentUser, new ctx.GoogleAuthProvider());
          await ctx.deleteUser(currentUser);
          return cleanupResult;
        }
        const wrapped = new Error('雲端譜面資料已清除；但刪除帳號需要近期登入驗證，請重新登入 Google 帳號後再按一次刪除帳號。');
        wrapped.code = code;
        wrapped.cleanupResult = cleanupResult;
        throw wrapped;
      }
      throw error;
    }
  }

  return cleanupResult;
}


