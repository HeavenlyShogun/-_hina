import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  deleteDoc,
  doc,
  getDoc,
  increment,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { getBytes, ref, uploadString } from 'firebase/storage';

const projectId = process.env.GCLOUD_PROJECT || 'demo-hina-ci';
const [firestoreRules, storageRules] = await Promise.all([
  readFile(new URL('../firestore.rules', import.meta.url), 'utf8'),
  readFile(new URL('../storage.rules', import.meta.url), 'utf8'),
]);

let env;
const scorePath = (uid, id) => `artifacts/hina-test/users/${uid}/scores/${id}`;
const publicSummaryPath = (id) => `artifacts/hina-test/publicScoreSummaries/${id}`;
const copyPath = (id, uid) => `${publicSummaryPath(id)}/copies/${uid}`;

before(async () => {
  env = await initializeTestEnvironment({
    projectId,
    firestore: { rules: firestoreRules },
    storage: { rules: storageRules },
  });
});

after(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
  await env.clearStorage();
});

test('owner can create, read, update, and delete a score but cannot transfer ownership', async () => {
  const db = env.authenticatedContext('owner').firestore();
  const scoreRef = doc(db, scorePath('owner', 'owner-score'));
  await assertSucceeds(setDoc(scoreRef, {
    title: 'Owner score',
    content: '{}',
    ownerUid: 'owner',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    isPublic: false,
  }));
  await assertSucceeds(getDoc(scoreRef));
  await assertFails(updateDoc(scoreRef, { ownerUid: 'attacker', updatedAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(scoreRef, { title: 'Updated', updatedAt: serverTimestamp() }));
  await assertSucceeds(deleteDoc(scoreRef));
});

test('unauthenticated users cannot read private scores; public summaries remain readable', async () => {
  const ownerDb = env.authenticatedContext('owner').firestore();
  await assertSucceeds(setDoc(doc(ownerDb, scorePath('owner', 'private-score')), {
    title: 'Private',
    content: '{}',
    ownerUid: 'owner',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    isPublic: false,
  }));
  await assertSucceeds(setDoc(doc(ownerDb, publicSummaryPath('public-score')), {
    title: 'Public',
    contentLength: 2,
    ownerUid: 'owner',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    copiedCount: 0,
    isPublic: true,
  }));

  const visitor = env.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(visitor, scorePath('owner', 'private-score'))));
  await assertSucceeds(getDoc(doc(visitor, publicSummaryPath('public-score'))));
  await assertFails(setDoc(doc(visitor, scorePath('visitor', 'new-score')), {
    title: 'Nope', content: '{}', ownerUid: 'visitor',
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  }));
  const nonOwner = env.authenticatedContext('visitor').firestore();
  await assertFails(getDoc(doc(nonOwner, scorePath('owner', 'private-score'))));
  await assertSucceeds(getDoc(doc(nonOwner, publicSummaryPath('public-score'))));
});

test('public copiedCount increments once per user and duplicate ledger writes are denied', async () => {
  const ownerDb = env.authenticatedContext('owner').firestore();
  await assertSucceeds(setDoc(doc(ownerDb, publicSummaryPath('popular-score')), {
    title: 'Popular',
    contentLength: 2,
    ownerUid: 'owner',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    copiedCount: 0,
    isPublic: true,
  }));

  const visitorDb = env.authenticatedContext('visitor').firestore();
  const summaryRef = doc(visitorDb, publicSummaryPath('popular-score'));
  const ledgerRef = doc(visitorDb, copyPath('popular-score', 'visitor'));
  const firstCopy = writeBatch(visitorDb);
  firstCopy.update(summaryRef, { copiedCount: increment(1), updatedAt: serverTimestamp() });
  firstCopy.set(ledgerRef, { copiedAt: serverTimestamp() });
  await assertSucceeds(firstCopy.commit());

  const duplicateCopy = writeBatch(visitorDb);
  duplicateCopy.update(summaryRef, { copiedCount: increment(1), updatedAt: serverTimestamp() });
  duplicateCopy.set(ledgerRef, { copiedAt: serverTimestamp() });
  await assertFails(duplicateCopy.commit());

  const attackerUpdate = writeBatch(visitorDb);
  attackerUpdate.update(summaryRef, { copiedCount: increment(10), title: 'Tampered', updatedAt: serverTimestamp() });
  await assertFails(attackerUpdate.commit());
});

test('Storage score.json and versioned score-<version>.json are readable by owner only', async () => {
  const legacyPath = 'artifacts/hina-test/users/owner/scores/private-score/score.json';
  const versionedPath = 'artifacts/hina-test/users/owner/scores/private-score/score-1763120000-a1b2c3d4.json';
  const bucketUrl = `gs://${projectId}.appspot.com`;
  const ownerStorage = env.authenticatedContext('owner').storage(bucketUrl);
  await assertSucceeds(uploadString(ref(ownerStorage, legacyPath), '{}', 'raw', { contentType: 'application/json' }));
  await assertSucceeds(uploadString(ref(ownerStorage, versionedPath), '{}', 'raw', { contentType: 'application/json; charset=utf-8' }));
  await assertSucceeds(getBytes(ref(ownerStorage, legacyPath)));
  await assertSucceeds(getBytes(ref(ownerStorage, versionedPath)));

  const anotherUserStorage = env.authenticatedContext('visitor').storage(bucketUrl);
  const visitorStorage = env.unauthenticatedContext().storage(bucketUrl);
  await assertFails(getBytes(ref(anotherUserStorage, legacyPath)));
  await assertFails(getBytes(ref(anotherUserStorage, versionedPath)));
  await assertFails(getBytes(ref(visitorStorage, versionedPath)));
});

test('first-time publish of an earlier private score succeeds when public docs use serverTimestamp() for createdAt', async () => {
  const ownerDb = env.authenticatedContext('owner').firestore();
  const privateRef = doc(ownerDb, scorePath('owner', 'saved-earlier'));
  const privateSummaryRef = doc(ownerDb, 'artifacts/hina-test/users/owner/scoreSummaries/saved-earlier');
  const publicRef = doc(ownerDb, 'artifacts/hina-test/publicScores/owner_saved-earlier');
  const publicSummaryRef = doc(ownerDb, publicSummaryPath('owner_saved-earlier'));

  // 1. Save private score first at T1
  const saveBatch = writeBatch(ownerDb);
  saveBatch.set(privateRef, {
    title: 'Saved Earlier',
    content: '{}',
    ownerUid: 'owner',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    isPublic: false,
  });
  saveBatch.set(privateSummaryRef, {
    title: 'Saved Earlier',
    contentLength: 2,
    ownerUid: 'owner',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    isPublic: false,
  });
  await assertSucceeds(saveBatch.commit());

  const savedPrivateSnap = await getDoc(privateRef);
  const originalPrivateCreatedAt = savedPrivateSnap.data().createdAt;

  // Wait briefly so request.time advances past originalPrivateCreatedAt
  await new Promise((resolve) => setTimeout(resolve, 25));

  // 2. First-time publish at T2: private score keeps originalPrivateCreatedAt, public score gets serverTimestamp()
  const publishBatch = writeBatch(ownerDb);
  publishBatch.set(privateRef, {
    title: 'Saved Earlier',
    content: '{}',
    ownerUid: 'owner',
    createdAt: originalPrivateCreatedAt,
    updatedAt: serverTimestamp(),
    sharedAt: serverTimestamp(),
    publicId: 'owner_saved-earlier',
    isPublic: true,
  });
  publishBatch.set(privateSummaryRef, {
    title: 'Saved Earlier',
    contentLength: 2,
    ownerUid: 'owner',
    createdAt: originalPrivateCreatedAt,
    updatedAt: serverTimestamp(),
    sharedAt: serverTimestamp(),
    publicId: 'owner_saved-earlier',
    isPublic: true,
  });
  publishBatch.set(publicRef, {
    title: 'Saved Earlier',
    content: '{}',
    ownerUid: 'owner',
    privateScoreId: 'saved-earlier',
    publicId: 'owner_saved-earlier',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    sharedAt: serverTimestamp(),
    isPublic: true,
  });
  publishBatch.set(publicSummaryRef, {
    title: 'Saved Earlier',
    contentLength: 2,
    ownerUid: 'owner',
    publicId: 'owner_saved-earlier',
    copiedCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    sharedAt: serverTimestamp(),
    isPublic: true,
  });
  await assertSucceeds(publishBatch.commit());
});

test('accountDeletions and migrations ledgers are owner-scoped and reject invalid states or cross-user access', async () => {
  const ownerDb = env.authenticatedContext('owner').firestore();
  const attackerDb = env.authenticatedContext('attacker').firestore();

  const deletionRef = doc(ownerDb, 'artifacts/hina-test/users/owner/accountDeletions/current');
  await assertSucceeds(setDoc(deletionRef, {
    uid: 'owner',
    state: 'storage_cleanup_pending',
    pendingStoragePaths: ['artifacts/hina-test/users/owner/scores/s1/score-v1.json'],
    updatedAt: serverTimestamp(),
  }));
  await assertFails(setDoc(deletionRef, {
    uid: 'owner',
    state: 'arbitrary_invalid_state',
    updatedAt: serverTimestamp(),
  }));
  await assertFails(getDoc(doc(attackerDb, 'artifacts/hina-test/users/owner/accountDeletions/current')));
  await assertSucceeds(deleteDoc(deletionRef));

  const migrationRef = doc(ownerDb, 'artifacts/hina-test/users/owner/migrations/anon_a_to_owner');
  await assertSucceeds(setDoc(migrationRef, {
    targetUid: 'owner',
    status: 'in_progress',
    updatedAt: serverTimestamp(),
  }));
  await assertFails(getDoc(doc(attackerDb, 'artifacts/hina-test/users/owner/migrations/anon_a_to_owner')));
});

test('Firestore rules reject disallowed appIds and non-http(s) reference URLs', async () => {
  const ownerDb = env.authenticatedContext('owner').firestore();

  await assertFails(setDoc(doc(ownerDb, 'artifacts/untrusted-app/users/owner/scores/s1'), {
    title: 'Bad AppId',
    content: '{}',
    ownerUid: 'owner',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    isPublic: false,
  }));

  await assertFails(setDoc(doc(ownerDb, scorePath('owner', 'xss-ref')), {
    title: 'XSS Ref',
    content: '{}',
    ownerUid: 'owner',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    isPublic: false,
    references: [{ label: 'Bad', url: 'javascript:alert(1)' }],
  }));

  await assertSucceeds(setDoc(doc(ownerDb, scorePath('owner', 'safe-ref')), {
    title: 'Safe Ref',
    content: '{}',
    ownerUid: 'owner',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    isPublic: false,
    references: [{ label: 'YouTube', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }],
  }));
});

test('publicScores Storage path allows public read and owner-prefixed writes only', async () => {
  const publicPath = 'artifacts/hina-test/publicScores/owner_pub-1/score-1763120000-a1b2c3d4.json';
  const bucketUrl = `gs://${projectId}.appspot.com`;
  const ownerStorage = env.authenticatedContext('owner').storage(bucketUrl);
  const visitorStorage = env.authenticatedContext('visitor').storage(bucketUrl);
  const anonStorage = env.unauthenticatedContext().storage(bucketUrl);

  await assertSucceeds(uploadString(ref(ownerStorage, publicPath), '{"version":"2.0"}', 'raw', {
    contentType: 'application/json; charset=utf-8',
  }));
  await assertSucceeds(getBytes(ref(visitorStorage, publicPath)));
  await assertSucceeds(getBytes(ref(anonStorage, publicPath)));
  await assertFails(uploadString(ref(visitorStorage, publicPath), '{"tampered":true}', 'raw', {
    contentType: 'application/json; charset=utf-8',
  }));
});



