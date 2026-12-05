import { useCallback, useEffect, useRef, useState } from 'react';
import { getFirebaseConfigError } from '../config/appConfig';
import {
  connectFirebaseAuth,
  copyPublicScoreToUser,
  deleteScore,
  deleteScoresInBatches,
  deleteUserAccountAndData,
  linkOrSignInWithGoogle,
  loadScore,
  loadPublicScore,
  logFirebasePermissionDebugHint,
  publishScore,
  saveScore,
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

function reportCloudError(error) {
  logFirebasePermissionDebugHint(error);
  console.warn('Cloud library notice:', error?.message || error);
}

export function useCloudScores() {
  const [savedScores, setSavedScores] = useState([]);
  const [publicScores, setPublicScores] = useState([]);
  const [user, setUser] = useState(null);
  const [firebaseCtx, setFirebaseCtx] = useState(null);
  const [cloudStatus, setCloudStatus] = useState('idle');
  const [cloudError, setCloudError] = useState('');
  const [isSaving, setIsSaving] = useState(false);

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
    connectPromiseRef.current = connectFirebaseAuth(setUser)
      .then((result) => {
        if (!result?.ctx) {
          setCloudStatus('unavailable');
          setCloudError(getFirebaseConfigError() || 'Firebase 尚未連線，請確認環境設定。');
          return null;
        }

        authUnsubscribeRef.current?.();
        authUnsubscribeRef.current = result.unsubscribe;
        userRef.current = result.user ?? userRef.current;
        firebaseCtxRef.current = result.ctx;
        setUser(result.user ?? userRef.current);
        setFirebaseCtx(result.ctx);
        setCloudStatus('ready');
        return result.ctx;
      })
      .catch((error) => {
        reportCloudError(error);
        const code = String(error?.code ?? '');
        if (code.includes('api-key-not-valid') || code.includes('invalid-api-key')) {
          setCloudStatus('unavailable');
          setCloudError('Firebase API Key 無效或尚未設定，雲端曲庫已切換為離線模式。');
          return null;
        }
        setCloudStatus('error');
        setCloudError(error?.message || 'Firebase 連線失敗。');
        return null;
      })
      .finally(() => {
        connectPromiseRef.current = null;
      });

    return connectPromiseRef.current;
  }, []);

  useEffect(() => {
    if (!firebaseCtx || !user) {
      scoresUnsubscribeRef.current?.();
      if (!user) {
        setSavedScores([]);
        scoreCacheRef.current.clear();
      }
      return undefined;
    }

    scoresUnsubscribeRef.current?.();
    publicScoresUnsubscribeRef.current?.();
    const unsubscribe = subscribeToScores(
      firebaseCtx,
      user.uid,
      (scores) => {
        setSavedScores(scores);
      },
      (error) => {
        reportCloudError(error);
        setCloudStatus('error');
        setCloudError(error?.message || 'Firestore 訂閱失敗。');
      },
    );
    scoresUnsubscribeRef.current = unsubscribe;
    const unsubscribePublic = subscribeToPublicScores(
      firebaseCtx,
      (scores) => {
        setPublicScores(scores);
      },
      (error) => {
        reportCloudError(error);
        setCloudStatus('error');
        setCloudError(error?.message || 'Firestore 公開譜庫讀取失敗');
      },
    );
    publicScoresUnsubscribeRef.current = unsubscribePublic;
    return () => {
      unsubscribe();
      unsubscribePublic();
    };
  }, [firebaseCtx, user]);

  useEffect(() => () => {
    authUnsubscribeRef.current?.();
    scoresUnsubscribeRef.current?.();
    publicScoresUnsubscribeRef.current?.();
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
      reportCloudError(error);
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
      reportCloudError(error);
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
      reportCloudError(error);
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
      reportCloudError(error);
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
      reportCloudError(error);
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
      reportCloudError(error);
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
      reportCloudError(error);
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
      reportCloudError(error);
      setCloudError(error?.message || 'Firestore 清空曲庫失敗。');
      return false;
    }
  }, [getConnectedUser, savedScores]);

  const uploadCloudScores = useCallback(async (files) => {
    const connection = await getConnectedUser();
    if (!connection) return false;
    try {
      await uploadScores(connection.ctx, connection.uid, files);
      files.forEach((file) => {
        scoreCacheRef.current.delete(resolvePayloadStorageId(file.title, file.payload));
      });
      setCloudError('');
      return true;
    } catch (error) {
      reportCloudError(error);
      setCloudError(error?.message || 'Firestore 批次上傳失敗。');
      return false;
    }
  }, [getConnectedUser]);

  const linkGoogleAccount = useCallback(async () => {
    const ctx = await ensureCloudConnection();
    if (!ctx) return null;
    try {
      const nextUser = await linkOrSignInWithGoogle(ctx);
      if (nextUser) {
        userRef.current = nextUser;
        setUser(nextUser);
      }
      setCloudError('');
      return nextUser;
    } catch (error) {
      reportCloudError(error);
      setCloudError(error?.message || 'Google 帳號綁定失敗。');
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
      setCloudError('');
      return true;
    } catch (error) {
      reportCloudError(error);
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
    ensureCloudConnection,
    saveCloudScore,
    deleteCloudScore,
    clearAllCloudScores,
    uploadCloudScores,
    loadCloudScore,
    loadSharedScore,
    shareCloudScore,
    unpublishCloudScore,
    copyPublicScore,
    linkGoogleAccount,
    deleteCloudAccount,
  };
}
