import { useCallback, useEffect, useRef, useState } from 'react';
import { getFirebaseConfigError } from '../config/appConfig';
import {
  connectFirebaseAuth,
  copyPublicScoreToUser,
  deleteScore,
  deleteScoresInBatches,
  deleteUserAccountAndData,
  handleFirestoreError,
  linkOrSignInWithGoogle,
  loadScore,
  loadPublicScore,
  logFirebasePermissionDebugHint,
  OperationType,
  publishScore,
  saveScore,
  signInWithGoogle,
  signOutFirebase,
  subscribeToPublicScores,
  subscribeToScores,
  unpublishScore,
  uploadScores,
} from '../services/firebase';

function resolvePayloadStorageId(title, payload) {
  return String(
    payload?.id
    ?? payload?.meta?.id
    ?? payload?.content?.meta?.id
    ?? title
    ?? '',
  ).trim();
}

function reportCloudError(error, operationType = null, path = null, auth = null) {
  logFirebasePermissionDebugHint(error);
  if (operationType) {
    try {
      handleFirestoreError(error, operationType, path, auth);
    } catch {
      // Structured diagnostics logged; keep offline-first UI resilient.
    }
  } else {
    console.warn('Cloud library notice:', error?.message || error);
  }
}

export function useCloudScores() {
  const [savedScores, setSavedScores] = useState([]);
  const [publicScores, setPublicScores] = useState([]);
  const [user, setUser] = useState(null);
  const [firebaseCtx, setFirebaseCtx] = useState(null);
  const [cloudStatus, setCloudStatus] = useState('idle');
  const [cloudError, setCloudError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isAuthenticating, setIsAuthenticating] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(null);

  const userRef = useRef(null);
  const firebaseCtxRef = useRef(null);
  const authUnsubscribeRef = useRef(null);
  const scoresUnsubscribeRef = useRef(null);
  const publicScoresUnsubscribeRef = useRef(null);
  const connectPromiseRef = useRef(null);
  const scoreCacheRef = useRef(new Map());

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    firebaseCtxRef.current = firebaseCtx;
  }, [firebaseCtx]);

  const handleAuthUserChange = useCallback((nextUser) => {
    userRef.current = nextUser ?? null;
    setUser(nextUser ?? null);
    if (firebaseCtxRef.current) {
      setCloudStatus(nextUser ? 'ready' : 'signed-out');
    }
  }, []);

  const ensureCloudConnection = useCallback(async () => {
    if (firebaseCtxRef.current) return firebaseCtxRef.current;
    if (connectPromiseRef.current) return connectPromiseRef.current;

    const configError = getFirebaseConfigError();
    if (configError) {
      setCloudStatus('unavailable');
      setCloudError(configError);
      return null;
    }

    setCloudStatus('loading');
    setCloudError('');
    connectPromiseRef.current = connectFirebaseAuth(handleAuthUserChange)
      .then((result) => {
        if (!result?.ctx) {
          setCloudStatus('unavailable');
          setCloudError(getFirebaseConfigError() || 'Firebase 尚未連線，本機演奏與匯入匯出不受影響。');
          return null;
        }

        authUnsubscribeRef.current?.();
        authUnsubscribeRef.current = result.unsubscribe;
        const resolvedUser = result.user ?? null;
        userRef.current = resolvedUser;
        firebaseCtxRef.current = result.ctx;
        setUser(resolvedUser);
        setFirebaseCtx(result.ctx);
        setCloudStatus(resolvedUser ? 'ready' : 'signed-out');
        return result.ctx;
      })
      .catch((error) => {
        reportCloudError(error);
        const code = String(error?.code ?? '');
        if (code.includes('api-key-not-valid') || code.includes('invalid-api-key')) {
          setCloudStatus('unavailable');
          setCloudError('Firebase API Key 無效或尚未設定，本機功能維持正常。');
          return null;
        }
        setCloudStatus('error');
        setCloudError(error?.message || 'Firebase 初始化未完成，本機功能維持正常。');
        return null;
      })
      .finally(() => {
        connectPromiseRef.current = null;
      });

    return connectPromiseRef.current;
  }, [handleAuthUserChange]);

  // Subscribe to private user scores ONLY when authenticated with Google
  useEffect(() => {
    scoresUnsubscribeRef.current?.();
    if (!firebaseCtx || !user?.uid) {
      setSavedScores([]);
      scoreCacheRef.current.clear();
      return undefined;
    }

    const unsubscribe = subscribeToScores(
      firebaseCtx,
      user.uid,
      (scores) => {
        setSavedScores(scores);
        setCloudError('');
      },
      (error) => {
        reportCloudError(error, OperationType.LIST, `artifacts/${firebaseCtx.appId}/users/${user.uid}/scoreSummaries`, firebaseCtx.auth);
        setCloudError(error?.message || '讀取我的雲端譜面時發生問題。');
      },
    );
    scoresUnsubscribeRef.current = unsubscribe;

    return () => {
      unsubscribe();
    };
  }, [firebaseCtx, user?.uid]);

  // Subscribe to public shared scores when Firebase context is ready
  useEffect(() => {
    publicScoresUnsubscribeRef.current?.();
    if (!firebaseCtx) {
      setPublicScores([]);
      return undefined;
    }

    const unsubscribePublic = subscribeToPublicScores(
      firebaseCtx,
      (scores) => {
        setPublicScores(scores);
      },
      (error) => {
        reportCloudError(error, OperationType.LIST, `artifacts/${firebaseCtx.appId}/publicScoreSummaries`, firebaseCtx.auth);
      },
    );
    publicScoresUnsubscribeRef.current = unsubscribePublic;

    return () => {
      unsubscribePublic();
    };
  }, [firebaseCtx]);

  useEffect(() => () => {
    authUnsubscribeRef.current?.();
    scoresUnsubscribeRef.current?.();
    publicScoresUnsubscribeRef.current?.();
  }, []);

  const signInGoogle = useCallback(async () => {
    setIsAuthenticating(true);
    setCloudError('');
    try {
      const ctx = await ensureCloudConnection();
      if (!ctx) {
        return null;
      }
      const nextUser = await signInWithGoogle(ctx);
      if (nextUser) {
        userRef.current = nextUser;
        setUser(nextUser);
        setCloudStatus('ready');
      }
      return nextUser;
    } catch (error) {
      reportCloudError(error);
      setCloudError(error?.message || 'Google 登入未完成。');
      return null;
    } finally {
      setIsAuthenticating(false);
    }
  }, [ensureCloudConnection]);

  const signOutCloud = useCallback(async () => {
    const ctx = firebaseCtxRef.current;
    if (!ctx) return true;
    try {
      await signOutFirebase(ctx);
      scoreCacheRef.current.clear();
      setSavedScores([]);
      userRef.current = null;
      setUser(null);
      setCloudStatus('signed-out');
      setCloudError('');
      return true;
    } catch (error) {
      reportCloudError(error);
      setCloudError(error?.message || '登出失敗。');
      return false;
    }
  }, []);

  const getConnectedUser = useCallback(async () => {
    const ctx = await ensureCloudConnection();
    const currentUser = userRef.current ?? ctx?.auth?.currentUser;
    if (!ctx || !currentUser) return null;
    if (!userRef.current) {
      userRef.current = currentUser;
      setUser(currentUser);
    }
    return { ctx, uid: currentUser.uid };
  }, [ensureCloudConnection]);

  const loadCloudScore = useCallback(async (id) => {
    const cached = scoreCacheRef.current.get(id);
    if (cached) {
      return cached;
    }

    const connection = await getConnectedUser();
    if (!connection) return null;

    try {
      const fullScore = await loadScore(connection.ctx, connection.uid, id);
      if (fullScore) {
        scoreCacheRef.current.set(id, fullScore);
      }
      setCloudError('');
      return fullScore;
    } catch (error) {
      reportCloudError(error, OperationType.GET, `artifacts/${connection.ctx.appId}/users/${connection.uid}/scores/${id}`, connection.ctx.auth);
      setCloudError(error?.message || 'Firestore 譜面讀取失敗。');
      return null;
    }
  }, [getConnectedUser]);

  const saveCloudScore = useCallback(async (title, payload) => {
    const connection = await getConnectedUser();
    if (!connection) return false;

    setIsSaving(true);
    try {
      await saveScore(connection.ctx, connection.uid, title, payload);
      scoreCacheRef.current.delete(resolvePayloadStorageId(title, payload));
      setCloudError('');
      return true;
    } catch (error) {
      reportCloudError(error, OperationType.WRITE, `artifacts/${connection.ctx.appId}/users/${connection.uid}/scores`, connection.ctx.auth);
      setCloudError(error?.message || 'Firestore 存檔失敗。');
      return false;
    } finally {
      setIsSaving(false);
    }
  }, [getConnectedUser]);

  const shareCloudScore = useCallback(async (title, payload) => {
    const connection = await getConnectedUser();
    if (!connection) return null;

    setIsSaving(true);
    try {
      const result = await publishScore(connection.ctx, connection.uid, title, payload);
      scoreCacheRef.current.delete(resolvePayloadStorageId(title, payload));
      setCloudError('');
      return result;
    } catch (error) {
      reportCloudError(error, OperationType.WRITE, `artifacts/${connection.ctx.appId}/publicScores`, connection.ctx.auth);
      setCloudError(error?.message || 'Firestore 分享連結生成失敗');
      return null;
    } finally {
      setIsSaving(false);
    }
  }, [getConnectedUser]);

  const unpublishCloudScore = useCallback(async (privateId) => {
    const connection = await getConnectedUser();
    if (!connection || !privateId) return false;

    setIsSaving(true);
    try {
      const removed = await unpublishScore(connection.ctx, connection.uid, privateId);
      scoreCacheRef.current.delete(privateId);
      setCloudError('');
      return removed;
    } catch (error) {
      reportCloudError(error, OperationType.DELETE, `artifacts/${connection.ctx.appId}/publicScores`, connection.ctx.auth);
      setCloudError(error?.message || '取消公開譜面失敗');
      return false;
    } finally {
      setIsSaving(false);
    }
  }, [getConnectedUser]);

  const loadSharedScore = useCallback(async (id) => {
    const ctx = await ensureCloudConnection();
    if (!ctx || !id) return null;

    try {
      const fullScore = await loadPublicScore(ctx, id);
      setCloudError('');
      return fullScore;
    } catch (error) {
      reportCloudError(error, OperationType.GET, `artifacts/${ctx.appId}/publicScores/${id}`, ctx.auth);
      setCloudError(error?.message || '公開譜面載入失敗');
      return null;
    }
  }, [ensureCloudConnection]);

  const copyPublicScore = useCallback(async (publicId) => {
    const connection = await getConnectedUser();
    if (!connection) return false;

    try {
      await copyPublicScoreToUser(connection.ctx, connection.uid, publicId);
      setCloudError('');
      return true;
    } catch (error) {
      reportCloudError(error, OperationType.WRITE, `artifacts/${connection.ctx.appId}/publicScoreSummaries/${publicId}/copies`, connection.ctx.auth);
      setCloudError(error?.message || '公開譜面複製失敗');
      return false;
    }
  }, [getConnectedUser]);

  const deleteCloudScore = useCallback(async (id) => {
    const connection = await getConnectedUser();
    if (!connection) return false;
    try {
      await deleteScore(connection.ctx, connection.uid, id);
      scoreCacheRef.current.delete(id);
      setCloudError('');
      return true;
    } catch (error) {
      reportCloudError(error, OperationType.DELETE, `artifacts/${connection.ctx.appId}/users/${connection.uid}/scores/${id}`, connection.ctx.auth);
      setCloudError(error?.message || 'Firestore 刪除失敗。');
      return false;
    }
  }, [getConnectedUser]);

  const clearAllCloudScores = useCallback(async () => {
    const connection = await getConnectedUser();
    if (!connection) return false;
    try {
      await deleteScoresInBatches(
        connection.ctx,
        connection.uid,
        savedScores.map((saved) => saved.id),
      );
      scoreCacheRef.current.clear();
      setCloudError('');
      return true;
    } catch (error) {
      reportCloudError(error, OperationType.DELETE, `artifacts/${connection.ctx.appId}/users/${connection.uid}/scores`, connection.ctx.auth);
      setCloudError(error?.message || 'Firestore 清空曲庫失敗。');
      return false;
    }
  }, [getConnectedUser, savedScores]);

  const uploadCloudScores = useCallback(async (files, options = {}) => {
    const connection = await getConnectedUser();
    if (!connection) return false;
    try {
      await uploadScores(connection.ctx, connection.uid, files, options);
      files.forEach((file) => {
        scoreCacheRef.current.delete(resolvePayloadStorageId(file.title, file.payload));
      });
      setCloudError('');
      return true;
    } catch (error) {
      reportCloudError(error, OperationType.WRITE, `artifacts/${connection.ctx.appId}/users/${connection.uid}/scores`, connection.ctx.auth);
      setCloudError(error?.message || 'Firestore 批次上傳失敗。');
      return false;
    }
  }, [getConnectedUser]);

  const uploadLocalScoreEntries = useCallback(async (entries = [], { skipExisting = true } = {}) => {
    if (!Array.isArray(entries) || entries.length === 0) {
      return { total: 0, uploaded: 0, skipped: 0, failed: 0, canceled: false, errors: [] };
    }

    let connection = await getConnectedUser();
    if (!connection) {
      const signedInUser = await signInGoogle();
      if (!signedInUser) {
        return { total: entries.length, uploaded: 0, skipped: 0, failed: 0, canceled: true, errors: [] };
      }
      connection = await getConnectedUser();
      if (!connection) {
        return { total: entries.length, uploaded: 0, skipped: 0, failed: 0, canceled: true, errors: [] };
      }
    }

    const existingIds = new Set(savedScores.map((item) => String(item.id || '')));
    const total = entries.length;
    let uploaded = 0;
    let skipped = 0;
    let failed = 0;
    const errors = [];

    setIsSaving(true);
    setCloudError('');
    setUploadProgress({
      completed: 0,
      total,
      uploaded: 0,
      skipped: 0,
      failed: 0,
      currentTitle: '準備上傳本機譜面...',
    });

    try {
      const concurrency = 3;
      let completed = 0;

      for (let offset = 0; offset < entries.length; offset += concurrency) {
        const chunk = entries.slice(offset, offset + concurrency);
        await Promise.all(
          chunk.map(async (entry) => {
            const stableId = String(entry.id || entry.slug || entry.title || 'score')
              .replace(/[\\/]+/g, '-')
              .slice(0, 120);
            const title = String(entry.displayTitle || entry.title || stableId).trim().slice(0, 120);

            if (skipExisting && existingIds.has(stableId)) {
              skipped += 1;
              completed += 1;
              setUploadProgress({
                completed,
                total,
                uploaded,
                skipped,
                failed,
                currentTitle: `${title}（已存在，略過）`,
              });
              return;
            }

            try {
              const loaded = typeof entry.load === 'function' ? await entry.load() : entry;
              const payload = {
                ...loaded,
                id: stableId,
                title,
                content: loaded?.content ?? loaded?.payload ?? loaded,
                sourceType: loaded?.sourceType ?? 'json',
              };
              await saveScore(connection.ctx, connection.uid, title, payload);
              scoreCacheRef.current.delete(stableId);
              existingIds.add(stableId);
              uploaded += 1;
            } catch (error) {
              failed += 1;
              errors.push({ title, message: error?.message || String(error) });
              reportCloudError(error, OperationType.WRITE, `artifacts/${connection.ctx.appId}/users/${connection.uid}/scores/${stableId}`, connection.ctx.auth);
            } finally {
              completed += 1;
              setUploadProgress({
                completed,
                total,
                uploaded,
                skipped,
                failed,
                currentTitle: title,
              });
            }
          }),
        );
      }

      if (failed > 0 && uploaded === 0 && skipped === 0) {
        setCloudError(errors[0]?.message || '本機譜面批次上傳失敗。');
      }

      return { total, uploaded, skipped, failed, canceled: false, errors };
    } finally {
      setIsSaving(false);
      setUploadProgress(null);
    }
  }, [getConnectedUser, savedScores, signInGoogle]);

  const linkGoogleAccount = useCallback(async () => {
    const ctx = await ensureCloudConnection();
    if (!ctx) return null;
    try {
      const nextUser = await linkOrSignInWithGoogle(ctx);
      if (nextUser) {
        userRef.current = nextUser;
        setUser(nextUser);
        setCloudStatus('ready');
      }
      setCloudError('');
      return nextUser;
    } catch (error) {
      reportCloudError(error);
      setCloudError(error?.message || 'Google 帳號登入失敗。');
      return null;
    }
  }, [ensureCloudConnection]);

  const deleteCloudAccount = useCallback(async () => {
    const connection = await getConnectedUser();
    if (!connection) return false;
    try {
      await deleteUserAccountAndData(
        connection.ctx,
        connection.uid,
        savedScores.map((item) => item.id),
      );
      scoreCacheRef.current.clear();
      setSavedScores([]);
      userRef.current = null;
      setUser(null);
      setCloudStatus('signed-out');
      setCloudError('');
      return true;
    } catch (error) {
      reportCloudError(error, OperationType.DELETE, `artifacts/${connection.ctx.appId}/users/${connection.uid}`, connection.ctx.auth);
      setCloudError(error?.message || '刪除雲端帳號與資料失敗。');
      return false;
    }
  }, [getConnectedUser, savedScores]);

  return {
    savedScores,
    publicScores,
    user,
    cloudStatus,
    cloudError,
    isSaving,
    isAuthenticating,
    uploadProgress,
    ensureCloudConnection,
    signInGoogle,
    signOutCloud,
    saveCloudScore,
    deleteCloudScore,
    clearAllCloudScores,
    uploadCloudScores,
    uploadLocalScoreEntries,
    loadCloudScore,
    loadSharedScore,
    shareCloudScore,
    unpublishCloudScore,
    copyPublicScore,
    linkGoogleAccount,
    deleteCloudAccount,
  };
}
