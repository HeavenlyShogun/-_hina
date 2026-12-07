import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ACCOUNT_DELETION_STATES,
  deleteScoresInBatches,
  deleteUserAccountAndData,
  executeAnonymousScoreMigration,
  isAllowedStorageDownloadUrl,
  linkOrSignInWithGoogle,
  persistMigrationRecord,
  publishScore,
  unpublishScore,
} from '../src/services/firebase.js';

function createStatefulMockFirebaseCtx(options = {}) {
  const docs = new Map();
  const storageObjects = new Set(options.storageObjects ?? []);
  const operations = [];
  const setDocCalls = [];
  const deleteDocCalls = [];
  const deleteStorageAttempts = new Map();
  let batchCommitCount = 0;
  let deleteUserCalls = 0;
  let reauthCalls = 0;
  let saveAttempts = 0;
  let getDocCalls = 0;
  const uploadedStoragePaths = [];

  const appId = options.appId || 'test-app';
  const uid = options.currentUser?.uid || 'user-1';

  for (const [id, data] of Object.entries(options.existingDocsById ?? {})) {
    docs.set(`artifacts/${appId}/users/${uid}/scores/${id}`, { id, ownerUid: uid, ...data });
    docs.set(`artifacts/${appId}/users/${uid}/scoreSummaries/${id}`, { id, ownerUid: uid, title: data.title || id, isPublic: Boolean(data.isPublic) });
    if (data.isPublic) {
      const pubId = data.publicId || `${uid}_${id}`;
      docs.set(`artifacts/${appId}/publicScores/${pubId}`, { id: pubId, ownerUid: uid, isPublic: true, ...data });
      docs.set(`artifacts/${appId}/publicScoreSummaries/${pubId}`, { id: pubId, ownerUid: uid, isPublic: true, title: data.title || id });
    }
    if (data.contentStorage?.path) {
      storageObjects.add(data.contentStorage.path);
    }
  }

  for (const [path, data] of Object.entries(options.initialDocsByPath ?? {})) {
    docs.set(path, structuredClone(data));
  }

  class MockGoogleAuthProvider {}

  const ctx = {
    appId,
    db: { kind: 'mock-db' },
    storage: { kind: 'mock-storage' },
    auth: {
      currentUser: options.currentUser ?? {
        uid,
        isAnonymous: false,
        metadata: { lastSignInTime: new Date().toISOString() },
      },
    },
    GoogleAuthProvider: MockGoogleAuthProvider,
    serverTimestamp: () => 'SERVER_TIMESTAMP',
    doc: (_db, ...segments) => ({ path: segments.join('/'), id: segments[segments.length - 1] }),
    collection: (_db, ...segments) => ({ path: segments.join('/') }),
    storageRef: (_storage, path) => ({ path }),
    getDoc: async (ref) => {
      getDocCalls += 1;
      if (options.failGetDocPaths?.has?.(ref.path)) {
        const err = new Error(`Mock getDoc failure at ${ref.path}`);
        err.code = 'unavailable';
        throw err;
      }
      const value = docs.get(ref.path);
      return {
        id: ref.id,
        exists: () => value !== undefined,
        data: () => (value !== undefined ? structuredClone(value) : undefined),
      };
    },
    getDocs: async (colRef) => {
      if (options.failGetDocs) {
        const err = new Error('Simulated getDocs failure');
        err.code = 'permission-denied';
        throw err;
      }
      const prefix = `${colRef.path}/`;
      const matched = [];
      for (const [path, value] of docs.entries()) {
        if (path.startsWith(prefix) && !path.slice(prefix.length).includes('/')) {
          const id = path.slice(prefix.length);
          matched.push({ id, data: () => structuredClone(value) });
        }
      }
      return { docs: matched };
    },
    setDoc: async (ref, data) => {
      if (typeof options.onSetDoc === 'function') {
        await options.onSetDoc(ref, data);
      }
      setDocCalls.push({ path: ref.path, data: structuredClone(data) });
      docs.set(ref.path, structuredClone(data));
    },
    deleteDoc: async (ref) => {
      deleteDocCalls.push(ref.path);
      docs.delete(ref.path);
    },
    writeBatch: () => {
      const staged = [];
      return {
        set: (ref, data) => staged.push({ type: 'set', path: ref.path, data: structuredClone(data) }),
        update: (ref, data) => staged.push({ type: 'update', path: ref.path, data: structuredClone(data) }),
        delete: (ref) => staged.push({ type: 'delete', path: ref.path }),
        commit: async () => {
          batchCommitCount += 1;
          if (typeof options.onBatchCommit === 'function') {
            await options.onBatchCommit(batchCommitCount, staged);
          }
          if (options.failOnBatchCommitNumber === batchCommitCount) {
            const err = new Error(`Simulated batch #${batchCommitCount} commit failure`);
            err.code = 'aborted';
            throw err;
          }
          if (staged.some((op) => op.type === 'set' && op.path.includes('/scores/'))) {
            saveAttempts += 1;
            if (typeof options.failSaveAttempt === 'function' && options.failSaveAttempt(saveAttempts, staged)) {
              const err = new Error(`Simulated score save failure on attempt ${saveAttempts}`);
              err.code = 'unavailable';
              throw err;
            }
          }
          for (const op of staged) {
            operations.push(op);
            if (op.type === 'set') {
              docs.set(op.path, structuredClone(op.data));
            } else if (op.type === 'update') {
              docs.set(op.path, { ...(docs.get(op.path) ?? {}), ...structuredClone(op.data) });
            } else if (op.type === 'delete') {
              docs.delete(op.path);
            }
          }
        },
      };
    },
    uploadString: async (ref) => {
      uploadedStoragePaths.push(ref.path);
      storageObjects.add(ref.path);
    },
    getDownloadURL: async (ref) => `https://firebasestorage.googleapis.com/v0/b/demo-hina.appspot.com/o/${encodeURIComponent(ref.path)}?alt=media`,
    deleteObject: async (ref) => {
      const nextCount = (deleteStorageAttempts.get(ref.path) ?? 0) + 1;
      deleteStorageAttempts.set(ref.path, nextCount);
      if (typeof options.onDeleteObject === 'function') {
        await options.onDeleteObject(ref.path, nextCount);
      }
      if (options.notFoundStoragePaths?.has?.(ref.path)) {
        const err = new Error('Object not found');
        err.code = 'storage/object-not-found';
        throw err;
      }
      if (options.failStoragePaths?.has?.(ref.path)) {
        const err = new Error(`Simulated Storage delete failure for ${ref.path}`);
        err.code = 'storage/retry-limit-exceeded';
        throw err;
      }
      storageObjects.delete(ref.path);
    },
    reauthenticateWithPopup: async () => {
      reauthCalls += 1;
      if (options.reauthError) {
        throw options.reauthError;
      }
      if (options.reauthSwitchesUid) {
        ctx.auth.currentUser = { uid: options.reauthSwitchesUid, isAnonymous: false };
      }
      return { user: ctx.auth.currentUser };
    },
    deleteUser: async () => {
      deleteUserCalls += 1;
      if (typeof options.onDeleteUser === 'function') {
        await options.onDeleteUser(deleteUserCalls);
      }
      if (options.deleteUserError) {
        throw options.deleteUserError;
      }
    },
    linkWithPopup: async () => {
      if (options.linkError) {
        throw options.linkError;
      }
      ctx.auth.currentUser = { ...ctx.auth.currentUser, isAnonymous: false };
      return { user: ctx.auth.currentUser };
    },
    signInWithPopup: async () => {
      if (options.signInError) {
        throw options.signInError;
      }
      ctx.auth.currentUser = options.signInUser;
      return { user: options.signInUser };
    },
  };

  return {
    ctx,
    docs,
    storageObjects,
    operations,
    setDocCalls,
    deleteDocCalls,
    deleteStorageAttempts,
    uploadedStoragePaths,
    getDocCalls: () => getDocCalls,
    getDeleteUserCalls: () => deleteUserCalls,
    getReauthCalls: () => reauthCalls,
  };
}

test('Account deletion: UID mismatch and reauth failure abort in preflight with zero destructive writes', async () => {
  const mismatch = createStatefulMockFirebaseCtx({
    currentUser: { uid: 'actual-uid', isAnonymous: false },
    existingDocsById: { s1: { title: 'Keep Me' } },
  });
  await assert.rejects(
    () => deleteUserAccountAndData(mismatch.ctx, 'other-uid', ['s1']),
    (err) => err.code === 'auth/user-mismatch' && err.dataPreserved === true,
  );
  assert.equal(mismatch.operations.length, 0);
  assert.equal(mismatch.getDeleteUserCalls(), 0);

  // Reauth popup succeeds but switches to different UID -> must abort before deleting anything!
  const switched = createStatefulMockFirebaseCtx({
    currentUser: {
      uid: 'target-uid',
      isAnonymous: false,
      metadata: { lastSignInTime: new Date(Date.now() - 30 * 60 * 1000).toISOString() },
    },
    existingDocsById: { s1: { title: 'Keep Me' } },
    reauthSwitchesUid: 'different-google-uid',
  });
  await assert.rejects(
    () => deleteUserAccountAndData(switched.ctx, 'target-uid', ['s1']),
    (err) => err.code === 'auth/user-mismatch' && err.dataPreserved === true,
  );
  assert.equal(switched.operations.length, 0);
  assert.equal(switched.getDeleteUserCalls(), 0);
});

test('Account deletion: Firestore partial batch failure records ledger, reports partialFailure, and preserves Auth', async () => {
  const existingDocsById = {};
  for (let i = 0; i < 6; i += 1) {
    existingDocsById[`s-${i}`] = {
      title: `Song ${i}`,
      contentStorage: { path: `artifacts/test-app/users/u-batch/scores/s-${i}/score-v1.json` },
    };
  }
  const harness = createStatefulMockFirebaseCtx({
    currentUser: { uid: 'u-batch', isAnonymous: false, metadata: { lastSignInTime: new Date().toISOString() } },
    existingDocsById,
    failOnBatchCommitNumber: 2,
  });

  await assert.rejects(
    () => deleteUserAccountAndData(harness.ctx, 'u-batch', [], { maxBatchOperations: 6 }),
    (err) => {
      assert.equal(err.partialFailure, true);
      assert.equal(err.committedBatches, 1);
      assert.equal(err.authDeleted, false);
      assert.equal(err.deletionState, ACCOUNT_DELETION_STATES.FAILED);
      return true;
    },
  );
  assert.equal(harness.getDeleteUserCalls(), 0);
  const ledger = harness.docs.get('artifacts/test-app/users/u-batch/accountDeletions/current');
  assert.equal(ledger?.state, ACCOUNT_DELETION_STATES.FAILED);
  assert.equal(ledger?.committedBatches, 1);
});

test('Account deletion: Storage partial failure enters storage_cleanup_pending, preserves Auth, and succeeds cleanly on retry', async () => {
  const failStoragePaths = new Set([
    'artifacts/test-app/users/u-stor/scores/s2/score-v1.json',
  ]);
  const harness = createStatefulMockFirebaseCtx({
    currentUser: { uid: 'u-stor', isAnonymous: false, metadata: { lastSignInTime: new Date().toISOString() } },
    existingDocsById: {
      s1: { title: 'S1', contentStorage: { path: 'artifacts/test-app/users/u-stor/scores/s1/score-v1.json' } },
      s2: { title: 'S2', contentStorage: { path: 'artifacts/test-app/users/u-stor/scores/s2/score-v1.json' } },
    },
    failStoragePaths,
  });

  // Attempt 1: Firestore deleted, s1 Storage deleted, s2 Storage fails -> storage_cleanup_pending, Auth NOT deleted!
  await assert.rejects(
    () => deleteUserAccountAndData(harness.ctx, 'u-stor', []),
    (err) => {
      assert.equal(err.code, 'storage-cleanup-pending');
      assert.equal(err.deletionState, ACCOUNT_DELETION_STATES.STORAGE_CLEANUP_PENDING);
      assert.equal(err.firestoreDeleted, true);
      assert.equal(err.storageDeleted, false);
      assert.equal(err.authDeleted, false);
      assert.deepEqual(err.failedStoragePaths, ['artifacts/test-app/users/u-stor/scores/s2/score-v1.json']);
      assert.equal(err.ledgerPersisted, true);
      return true;
    },
  );
  assert.equal(harness.getDeleteUserCalls(), 0, 'Auth user must NOT be deleted while Storage cleanup is pending');
  assert.equal(harness.deleteStorageAttempts.get('artifacts/test-app/users/u-stor/scores/s2/score-v1.json'), 2, 'Should retry failed Storage object once before marking pending');

  const pendingLedger = harness.docs.get('artifacts/test-app/users/u-stor/accountDeletions/current');
  assert.equal(pendingLedger?.state, ACCOUNT_DELETION_STATES.STORAGE_CLEANUP_PENDING);
  assert.deepEqual(pendingLedger?.pendingStoragePaths, ['artifacts/test-app/users/u-stor/scores/s2/score-v1.json']);

  // Attempt 2 (Retry after transient Storage outage clears): recovers pendingStoragePaths, cleans up s2, deletes ledger, deletes Auth!
  failStoragePaths.clear();
  const retryResult = await deleteUserAccountAndData(harness.ctx, 'u-stor', []);
  assert.equal(retryResult.deletionState, ACCOUNT_DELETION_STATES.COMPLETED);
  assert.equal(retryResult.authDeleted, true);
  assert.equal(retryResult.storageDeleted, true);
  assert.deepEqual(retryResult.deletedStoragePaths, ['artifacts/test-app/users/u-stor/scores/s2/score-v1.json']);
  assert.equal(harness.storageObjects.size, 0);
  assert.equal(harness.getDeleteUserCalls(), 1);
  assert.equal(harness.docs.get('artifacts/test-app/users/u-stor/accountDeletions/current'), undefined);
});

test('Account deletion: transient Storage error recovered on retry and storage/object-not-found treated as clean', async () => {
  const harness = createStatefulMockFirebaseCtx({
    currentUser: { uid: 'u-transient', isAnonymous: false, metadata: { lastSignInTime: new Date().toISOString() } },
    existingDocsById: {
      s1: { title: 'Flaky', contentStorage: { path: 'artifacts/test-app/users/u-transient/scores/s1/score-v1.json' } },
      s2: { title: 'AlreadyGone', contentStorage: { path: 'artifacts/test-app/users/u-transient/scores/s2/score-v1.json' } },
    },
    notFoundStoragePaths: new Set(['artifacts/test-app/users/u-transient/scores/s2/score-v1.json']),
    onDeleteObject: (path, attempt) => {
      if (path.endsWith('/s1/score-v1.json') && attempt === 1) {
        const err = new Error('Transient network blip');
        err.code = 'storage/retry-limit-exceeded';
        throw err;
      }
    },
  });

  const result = await deleteUserAccountAndData(harness.ctx, 'u-transient', []);
  assert.equal(result.deletionState, ACCOUNT_DELETION_STATES.COMPLETED);
  assert.equal(result.authDeleted, true);
  assert.equal(result.failedStoragePaths.length, 0);
  assert.equal(harness.getDeleteUserCalls(), 1);
});

test('Account deletion: Auth delete failure reports exact state and safe retry completes without error', async () => {
  let failAuthOnce = true;
  const harness = createStatefulMockFirebaseCtx({
    currentUser: { uid: 'u-auth-fail', isAnonymous: false, metadata: { lastSignInTime: new Date().toISOString() } },
    existingDocsById: { s1: { title: 'S1' } },
    onDeleteUser: () => {
      if (failAuthOnce) {
        failAuthOnce = false;
        const err = new Error('Internal Auth error');
        err.code = 'auth/internal-error';
        throw err;
      }
    },
  });

  await assert.rejects(
    () => deleteUserAccountAndData(harness.ctx, 'u-auth-fail', []),
    (err) => {
      assert.equal(err.deletionState, ACCOUNT_DELETION_STATES.FAILED);
      assert.equal(err.firestoreDeleted, true);
      assert.equal(err.storageDeleted, true);
      assert.equal(err.authDeleted, false);
      return true;
    },
  );

  // Retry succeeds cleanly with 0 remaining scores
  const retry = await deleteUserAccountAndData(harness.ctx, 'u-auth-fail', []);
  assert.equal(retry.deletionState, ACCOUNT_DELETION_STATES.COMPLETED);
  assert.equal(retry.authDeleted, true);
  assert.equal(harness.getDeleteUserCalls(), 2);
});

test('Account deletion: duplicate concurrent trigger for the same UID is blocked immediately', async () => {
  let releaseFirst;
  const gate = new Promise((resolve) => { releaseFirst = resolve; });
  const harness = createStatefulMockFirebaseCtx({
    currentUser: { uid: 'u-concurrent', isAnonymous: false, metadata: { lastSignInTime: new Date().toISOString() } },
    existingDocsById: { s1: { title: 'S1' } },
    onBatchCommit: async () => {
      await gate;
    },
  });

  const firstRun = deleteUserAccountAndData(harness.ctx, 'u-concurrent', []);
  await new Promise((resolve) => setTimeout(resolve, 10));

  await assert.rejects(
    () => deleteUserAccountAndData(harness.ctx, 'u-concurrent', []),
    (err) => err.code === 'account-deletion-in-progress' && err.dataPreserved === true,
  );

  releaseFirst();
  const res = await firstRun;
  assert.equal(res.deletionState, ACCOUNT_DELETION_STATES.COMPLETED);
  assert.equal(harness.getDeleteUserCalls(), 1);
});

test('Migration ledger: persistMigrationRecord throws on write failure and aborts migration before touching target scores', async () => {
  const harness = createStatefulMockFirebaseCtx({
    currentUser: { uid: 'google-target', isAnonymous: false },
    onSetDoc: () => {
      const err = new Error('Ledger permission denied');
      err.code = 'permission-denied';
      throw err;
    },
  });

  await assert.rejects(
    () => persistMigrationRecord(harness.ctx, 'google-target', { migrationId: 'm-1', status: 'in_progress' }),
    (err) => err.code === 'permission-denied',
  );

  await assert.rejects(
    () => executeAnonymousScoreMigration(harness.ctx, 'anon-111111', 'google-target', [
      { id: 'song-1', title: 'Song 1', rawText: '{}', sourceType: 'json', isPublic: false },
    ]),
    (err) => err.code === 'permission-denied',
  );
  assert.equal(harness.operations.length, 0, 'Zero target scores may be written if initial ledger write fails');
});

test('Migration ledger: partial failure records per-item status and idempotent retry skips already-completed scores without duplicates', async () => {
  let shouldFailSecondSave = true;
  const harness = createStatefulMockFirebaseCtx({
    currentUser: { uid: 'google-resume', isAnonymous: false },
    failSaveAttempt: (attempt) => shouldFailSecondSave && attempt === 2,
  });

  const anonymousScores = [
    { id: 'priv-1', title: 'Private 1', rawText: '{"version":"2.0"}', sourceType: 'json', isPublic: false },
    { id: 'pub-2', title: 'Public 2', rawText: '{"version":"2.0"}', sourceType: 'json', isPublic: true, publicId: 'anon-abc_pub-2' },
    { id: 'priv-3', title: 'Private 3', rawText: '{"version":"2.0"}', sourceType: 'json', isPublic: false },
  ];

  // Run 1: item 1 succeeds, item 2 fails, item 3 succeeds
  await assert.rejects(
    () => executeAnonymousScoreMigration(harness.ctx, 'anon-abcdef', 'google-resume', anonymousScores),
    (err) => {
      assert.equal(err.code, 'migration-partial-failure');
      assert.equal(err.migrationReport.completedCount, 2);
      assert.equal(err.migrationReport.failedCount, 1);
      assert.equal(err.migrationReport.items[0].status, 'completed');
      assert.ok(err.migrationReport.items[0].completedAt);
      assert.equal(err.migrationReport.items[1].status, 'failed');
      assert.ok(err.migrationReport.items[1].error);
      assert.equal(err.migrationReport.items[2].status, 'completed');
      return true;
    },
  );

  const opsCountAfterFirstRun = harness.operations.length;

  // Run 2 (Retry / Resume after tab reload): skips priv-1 & priv-3, ONLY migrates pub-2!
  shouldFailSecondSave = false;
  const resumed = await executeAnonymousScoreMigration(harness.ctx, 'anon-abcdef', 'google-resume', anonymousScores);
  assert.equal(resumed.status, 'completed');
  assert.equal(resumed.completedCount, 3);
  assert.equal(resumed.failedCount, 0);
  assert.ok(resumed.completedAt);
  assert.equal(resumed.items[1].targetPublicId, 'google-resume_pub-2-migrated-anon-a');

  const retryOps = harness.operations.slice(opsCountAfterFirstRun);
  const writtenScorePaths = retryOps.filter((op) => op.type === 'set' && op.path.includes('/scores/')).map((op) => op.path);
  assert.deepEqual(
    writtenScorePaths,
    ['artifacts/test-app/users/google-resume/scores/pub-2-migrated-anon-a'],
    'Idempotent retry must NOT re-write already completed priv-1 or priv-3 scores',
  );

  // Verify public score ownership transferred cleanly to targetUid
  const migratedPublic = harness.docs.get('artifacts/test-app/publicScores/google-resume_pub-2-migrated-anon-a');
  assert.equal(migratedPublic?.ownerUid, 'google-resume');
  assert.equal(migratedPublic?.isPublic, true);

  // Run 3 (Full duplicate retry after completion): performs 0 additional score writes!
  const opsCountBeforeThird = harness.operations.length;
  const duplicateRun = await executeAnonymousScoreMigration(harness.ctx, 'anon-abcdef', 'google-resume', anonymousScores);
  assert.equal(duplicateRun.status, 'completed');
  assert.equal(harness.operations.length, opsCountBeforeThird);
});

test('linkOrSignInWithGoogle restores unpublished anonymous public scores if Google sign-in popup is cancelled', async () => {
  const conflictErr = new Error('Already in use');
  conflictErr.code = 'auth/credential-already-in-use';
  const popupClosedErr = new Error('Closed');
  popupClosedErr.code = 'auth/popup-closed-by-user';

  const harness = createStatefulMockFirebaseCtx({
    currentUser: { uid: 'anon-restore', isAnonymous: true },
    existingDocsById: {
      pub1: {
        title: 'Shared Anon Song',
        rawText: '{"version":"2.0"}',
        sourceType: 'json',
        isPublic: true,
        publicId: 'anon-restore_pub1',
      },
    },
    linkError: conflictErr,
    signInError: popupClosedErr,
  });

  await assert.rejects(
    () => linkOrSignInWithGoogle(harness.ctx),
    (err) => err.code === 'auth/popup-closed-by-user',
  );

  // Public score should be restored since user cancelled and remains signed in as anon-restore
  const restoredPublic = harness.docs.get('artifacts/test-app/publicScores/anon-restore_pub1');
  assert.equal(restoredPublic?.isPublic, true);
  assert.equal(restoredPublic?.ownerUid, 'anon-restore');
});

test('Large publishScore isolates public Storage copy from private token and unpublishScore revokes only public Storage object', async () => {
  const largeRawText = '1 2 3 4 5 6 7 8\n'.repeat(36000);
  const harness = createStatefulMockFirebaseCtx({
    currentUser: { uid: 'user-pub', isAnonymous: false },
  });

  const published = await publishScore(harness.ctx, 'user-pub', 'Large Public Symphony', {
    id: 'symphony-1',
    rawText: largeRawText,
    sourceType: 'text',
  });

  assert.equal(published.privateId, 'symphony-1');
  assert.equal(published.publicId, 'user-pub_symphony-1');
  assert.equal(harness.uploadedStoragePaths.length, 2);

  const privateDoc = harness.docs.get('artifacts/test-app/users/user-pub/scores/symphony-1');
  const publicDoc = harness.docs.get('artifacts/test-app/publicScores/user-pub_symphony-1');
  const privatePath = privateDoc?.contentStorage?.path;
  const publicPath = publicDoc?.contentStorage?.path;

  assert.match(privatePath || '', /^artifacts\/test-app\/users\/user-pub\/scores\/symphony-1\/score-/);
  assert.match(publicPath || '', /^artifacts\/test-app\/publicScores\/user-pub_symphony-1\/score-/);
  assert.notEqual(privatePath, publicPath);
  assert.notEqual(privateDoc?.contentStorage?.downloadUrl, publicDoc?.contentStorage?.downloadUrl);
  assert.equal(privateDoc?.publicStoragePath, publicPath);
  assert.equal(harness.storageObjects.has(privatePath), true);
  assert.equal(harness.storageObjects.has(publicPath), true);

  // Unpublishing removes public Firestore docs AND revokes the public Storage copy, while preserving private Storage object!
  await unpublishScore(harness.ctx, 'user-pub', 'symphony-1');
  assert.equal(harness.docs.get('artifacts/test-app/publicScores/user-pub_symphony-1'), undefined);
  assert.equal(harness.docs.get('artifacts/test-app/publicScoreSummaries/user-pub_symphony-1'), undefined);
  assert.equal(harness.docs.get('artifacts/test-app/users/user-pub/scores/symphony-1')?.isPublic, false);
  assert.equal(harness.docs.get('artifacts/test-app/users/user-pub/scores/symphony-1')?.publicStoragePath, null);
  assert.equal(harness.storageObjects.has(publicPath), false, 'Public Storage copy must be deleted on unpublish');
  assert.equal(harness.storageObjects.has(privatePath), true, 'Private Storage copy must remain intact after unpublish');
});

test('deleteScoresInBatches avoids N+1 getDoc reads and cleans up migration ledgers during account deletion', async () => {
  const existingDocsById = {};
  for (let i = 0; i < 5; i += 1) {
    existingDocsById[`s-${i}`] = {
      title: `Song ${i}`,
      isPublic: i % 2 === 0,
      publicId: i % 2 === 0 ? `u-clean_s-${i}` : null,
      contentStorage: { path: `artifacts/test-app/users/u-clean/scores/s-${i}/score-v1.json` },
      publicStoragePath: i % 2 === 0 ? `artifacts/test-app/publicScores/u-clean_s-${i}/score-v1.json` : null,
    };
  }

  const harness = createStatefulMockFirebaseCtx({
    currentUser: { uid: 'u-clean', isAnonymous: false, metadata: { lastSignInTime: new Date().toISOString() } },
    existingDocsById,
    storageObjects: [
      'artifacts/test-app/publicScores/u-clean_s-0/score-v1.json',
      'artifacts/test-app/publicScores/u-clean_s-2/score-v1.json',
      'artifacts/test-app/publicScores/u-clean_s-4/score-v1.json',
    ],
    initialDocsByPath: {
      'artifacts/test-app/users/u-clean/migrations/m-1': { targetUid: 'u-clean', status: 'completed' },
      'artifacts/test-app/users/u-clean/migrations/m-2': { targetUid: 'u-clean', status: 'completed' },
    },
  });

  const cleanup = await deleteScoresInBatches(harness.ctx, 'u-clean', [], { includeMigrations: true });
  assert.equal(cleanup.deletedCount, 5);
  assert.equal(harness.getDocCalls(), 0, 'deleteScoresInBatches must reuse prefetched getDocs data without N+1 getDoc calls');
  assert.equal(harness.docs.get('artifacts/test-app/users/u-clean/migrations/m-1'), undefined);
  assert.equal(harness.docs.get('artifacts/test-app/users/u-clean/migrations/m-2'), undefined);
  assert.equal(harness.storageObjects.size, 0, 'All private and public Storage objects must be removed');
  assert.equal(isAllowedStorageDownloadUrl('https://storage.example/foo.json'), false);
});

