import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [firestore, storage, service, pkg] = await Promise.all([
  readFile(new URL('../firestore.rules', import.meta.url), 'utf8'),
  readFile(new URL('../storage.rules', import.meta.url), 'utf8'),
  readFile(new URL('../src/services/firebase.js', import.meta.url), 'utf8'),
  readFile(new URL('../package.json', import.meta.url), 'utf8').then(JSON.parse),
]);

test('Firestore rules use the application owner/public fields and require authentication', () => {
  assert.match(firestore, /function signedIn\(\)\s*\{\s*return request\.auth != null;/);
  assert.match(firestore, /ownerUid/);
  assert.match(firestore, /resource\.data\.isPublic == true/);
  assert.match(firestore, /match \/artifacts\/\{appId\}\/users\/\{uid\}\/scores/);
  assert.match(service, /ownerUid: uid/);
  assert.match(service, /isPublic: true/);
});

test('creates bind ownership, timestamp, payload shape, and initial public copy count', () => {
  assert.match(firestore, /request\.resource\.data\.ownerUid == uid/);
  assert.match(firestore, /request\.resource\.data\.createdAt == request\.time/);
  assert.match(firestore, /request\.resource\.data\.get\('copiedCount', 0\) == 0/);
  assert.match(firestore, /function validScore\(\)/);
  assert.match(firestore, /function validSummary\(\)/);
});

test('owner updates preserve ownerUid and createdAt, and deletes are owner-only', () => {
  assert.match(firestore, /function immutableOwnerFields\(\)/);
  assert.match(firestore, /request\.resource\.data\.ownerUid == resource\.data\.ownerUid/);
  assert.match(firestore, /request\.resource\.data\.get\('createdAt', null\) == resource\.data\.get\('createdAt', null\)/);
  assert.match(firestore, /allow read, delete: if allowedAppId\(appId\) && owner\(uid\)/);
  assert.match(firestore, /allow delete: if allowedAppId\(appId\) && signedIn\(\) && resource\.data\.ownerUid == request\.auth\.uid/);
});

test('public copy counter accepts exactly one increment with a unique per-user ledger', () => {
  assert.match(firestore, /affectedKeys\(\)\.hasOnly\(\['copiedCount', 'updatedAt'\]\)/);
  assert.match(firestore, /request\.resource\.data\.copiedCount == resource\.data\.get\('copiedCount', 0\) \+ 1/);
  assert.match(firestore, /request\.resource\.data\.updatedAt == request\.time/);
  assert.match(firestore, /!exists\(copyLedgerPath\(appId, scoreId, request\.auth\.uid\)\)/);
  assert.match(firestore, /existsAfter\(copyLedgerPath\(appId, scoreId, request\.auth\.uid\)\)/);
  assert.match(firestore, /match \/copies\/\{uid\}/);
  assert.match(firestore, /allow update, delete: if false/);
  assert.match(service, /batch\.set\(copyRecordRef/);
  assert.match(service, /batch\.update\(publicScoreSummaryDoc/);
  assert.match(service, /copiedAt: ctx\.serverTimestamp\(\)/);
});

test('Storage writes are owner-scoped, support immutable versioned score JSON files, and enforce size limits', () => {
  assert.match(storage, /allow read: if allowedAppId\(appId\) && isOwner\(userId\)/);
  assert.match(storage, /allow create, update: if allowedAppId\(appId\)\s+&& isOwner\(userId\)/);
  assert.match(storage, /fileName == 'score\.json' \|\| fileName\.matches\('\^score-\[A-Za-z0-9\._-\]\+\\\\\.json\$'\)/);
  assert.match(storage, /request\.resource\.contentType\.matches\('application\/json\(; charset=utf-8\)\?'\)/);
  assert.match(storage, /request\.resource\.size <= 20 \* 1024 \* 1024/);
  assert.match(firestore, /match \/artifacts\/\{appId\}\/users\/\{uid\}\/migrations\/\{migrationId\}/);
  assert.match(firestore, /match \/artifacts\/\{appId\}\/users\/\{uid\}\/accountDeletions\/\{deletionId\}/);
  assert.match(firestore, /storage_cleanup_pending/);
  // Public score JSON is consumed through the validated download URL persisted in its public summary.
  assert.match(service, /downloadUrl: await ctx\.getDownloadURL\(ref\)/);
  assert.match(service, /record\?\.contentStorage\?\.downloadUrl/);
  assert.match(service, /isAllowedStorageDownloadUrl\(downloadUrl\)/);
});

test('midi-file is declared as a production dependency', () => {
  assert.equal(typeof pkg.dependencies['midi-file'], 'string');
});

test('validScore and validSummary validate all frontend score fields and allow nullable optional fields', () => {
  assert.match(firestore, /function optionalTimestamp\(field\)/);
  assert.match(firestore, /optionalTimestamp\('sharedAt'\)/);
  assert.match(firestore, /optionalString\('sourceFormat',\s*64\)/);
  assert.match(firestore, /optionalString\('storageFormat',\s*64\)/);
  assert.match(firestore, /optionalString\('version',\s*32\)/);
  assert.match(firestore, /optionalString\('playbackMode',\s*32\)/);
  assert.match(firestore, /optionalMap\('instrumentConfig'\)/);
  assert.match(firestore, /optionalString\('privateScoreId',\s*300\)/);
  assert.match(firestore, /optionalString\('migratedFromUid',\s*160\)/);
  assert.match(firestore, /optionalString\('originalScoreId',\s*300\)/);
  assert.match(firestore, /request\.resource\.data\[field\] == null/);
});

test('index.html, robots.txt, and firebase.json allow search indexing and provide OpenGraph + PWA manifest', async () => {
  const [indexHtml, robotsTxt, firebaseJson, manifestJson] = await Promise.all([
    readFile(new URL('../index.html', import.meta.url), 'utf8'),
    readFile(new URL('../public/robots.txt', import.meta.url), 'utf8'),
    readFile(new URL('../firebase.json', import.meta.url), 'utf8'),
    readFile(new URL('../public/manifest.json', import.meta.url), 'utf8').then(JSON.parse),
  ]);

  assert.doesNotMatch(indexHtml, /noindex/iu);
  assert.match(indexHtml, /property="og:title"/u);
  assert.match(indexHtml, /application\/ld\+json/u);
  assert.match(indexHtml, /rel="manifest"/u);
  assert.doesNotMatch(robotsTxt, /Disallow:\s*\//iu);
  assert.match(robotsTxt, /Allow:\s*\//u);
  assert.doesNotMatch(firebaseJson, /noindex/iu);
  assert.equal(manifestJson.display, 'standalone');
  assert.ok(manifestJson.short_name.length <= 12);
});

test('Firestore & Storage rules lock appId, validate reference URLs, and isolate public Storage objects', () => {
  assert.match(firestore, /function allowedAppId\(appId\)/);
  assert.match(firestore, /'universe-rhythm-recorder'/);
  assert.match(firestore, /function validReferenceItem\(item\)/);
  assert.match(firestore, /function validReferences\(\)/);
  assert.match(firestore, /\^https\?:\/\/\.\*/);
  assert.match(firestore, /optionalString\('publicStoragePath',\s*600\)/);

  assert.match(storage, /function allowedAppId\(appId\)/);
  assert.match(storage, /match \/artifacts\/\{appId\}\/publicScores\/\{publicScoreId\}\/\{fileName\}/);
  assert.match(storage, /allow read: if allowedAppId\(appId\)/);
  assert.match(storage, /publicScoreId\.matches\('\^' \+ request\.auth\.uid \+ '_\.\*'\)/);
});

test('firebase.json sets CSP, frame protection, COOP, Permissions-Policy, and split Cache-Control headers', async () => {
  const firebaseJson = JSON.parse(await readFile(new URL('../firebase.json', import.meta.url), 'utf8'));
  const headers = firebaseJson?.hosting?.headers ?? [];
  const globalHeaders = Object.fromEntries(
    (headers.find((entry) => entry.source === '**')?.headers ?? []).map((h) => [h.key, h.value]),
  );

  assert.equal(globalHeaders['X-Frame-Options'], 'DENY');
  assert.equal(globalHeaders['X-Content-Type-Options'], 'nosniff');
  assert.equal(globalHeaders['Cross-Origin-Opener-Policy'], 'same-origin-allow-popups');
  assert.match(globalHeaders['Permissions-Policy'] || '', /midi=\(self\)/);
  assert.match(globalHeaders['Content-Security-Policy'] || '', /default-src 'self'/);
  assert.match(globalHeaders['Content-Security-Policy'] || '', /img-src [^;]*https:\/\/www\.gstatic\.com/);
  assert.match(globalHeaders['Content-Security-Policy'] || '', /object-src 'none'/);
  assert.match(globalHeaders['Content-Security-Policy'] || '', /frame-ancestors 'none'/);

  const swHeaders = Object.fromEntries(
    (headers.find((entry) => entry.source === '/sw.js')?.headers ?? []).map((h) => [h.key, h.value]),
  );
  assert.match(swHeaders['Cache-Control'] || '', /no-store|no-cache/);

  const assetHeaders = Object.fromEntries(
    (headers.find((entry) => entry.source === '/assets/**')?.headers ?? []).map((h) => [h.key, h.value]),
  );
  assert.match(assetHeaders['Cache-Control'] || '', /immutable/);
});


