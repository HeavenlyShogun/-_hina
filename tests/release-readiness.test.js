import test from 'node:test';
import assert from 'node:assert/strict';
import { access, readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  FIREBASE_REQUIRED_FIELDS,
  isPlaceholderFirebaseValue,
  validateFirebaseConfig,
} from '../src/config/appConfig.js';
import { validateSlimScoreV32 } from '../src/utils/scoreSchema.js';
import { normalizeScoreSource } from '../src/utils/score.js';
import { normalizeScoreReferences, sanitizeReferenceUrl } from '../src/utils/scoreDocument.js';
import {
  MAX_AUDIO_SAMPLE_CACHE_ENTRIES,
  resolveAudioSampleBaseUrls,
  trimAudioSampleCache,
} from '../src/services/audioEngine.js';

const ROOT_DIR = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PUBLIC_DIR = resolve(ROOT_DIR, 'public');
const MANIFEST_PATH = resolve(PUBLIC_DIR, 'score-library-manifest.json');
const SLIM_DIR = resolve(PUBLIC_DIR, 'score-library', 'slim-json');

test('Firebase config validation enforces all 6 fields and catches both English and Chinese placeholders', () => {
  assert.equal(FIREBASE_REQUIRED_FIELDS.length, 6);

  // Placeholders (English + Chinese)
  const placeholders = [
    '',
    '   ',
    'YOUR_API_KEY',
    'your-project.firebaseapp.com',
    '<your-app-id>',
    'placeholder-value',
    'demo-project',
    '這裡填你的 API Key',
    '請貼上你的 Firebase 設定',
    '填入範例專案ID',
    '測試用金鑰',
  ];
  for (const val of placeholders) {
    assert.equal(isPlaceholderFirebaseValue(val), true, `Expected "${val}" to be flagged as placeholder`);
  }

  // Real-looking values pass
  assert.equal(isPlaceholderFirebaseValue('AIzaSyD-RealLookingKey1234567890'), false);
  assert.equal(isPlaceholderFirebaseValue('hina-prod-1234.firebaseapp.com'), false);

  // Valid JSON config passes
  const validConfig = {
    apiKey: 'AIzaSyD-RealLookingKey1234567890',
    authDomain: 'hina-prod.firebaseapp.com',
    projectId: 'hina-prod',
    storageBucket: 'hina-prod.firebasestorage.app',
    messagingSenderId: '123456789012',
    appId: '1:123456789012:web:abcdef123456',
  };
  const validRes = validateFirebaseConfig(JSON.stringify(validConfig), {});
  assert.equal(validRes.error, null);
  assert.deepEqual(validRes.config, validConfig);

  // Malformed JSON -> graceful null config + clear error
  const malformedRes = validateFirebaseConfig('{bad-json', {});
  assert.equal(malformedRes.config, null);
  assert.match(malformedRes.error, /不是合法 JSON/u);

  // Chinese placeholder in one required field (appId) -> rejected!
  const chinesePlaceholderRes = validateFirebaseConfig(JSON.stringify({
    ...validConfig,
    appId: '請填入你的 App ID',
  }), {});
  assert.equal(chinesePlaceholderRes.config, null);
  assert.match(chinesePlaceholderRes.error, /範例預設值|appId/u);

  // Missing required field -> rejected!
  const missingFieldRes = validateFirebaseConfig(JSON.stringify({
    apiKey: validConfig.apiKey,
    projectId: validConfig.projectId,
  }), {});
  assert.equal(missingFieldRes.config, null);
  assert.match(missingFieldRes.error, /authDomain/);
  assert.match(missingFieldRes.error, /storageBucket/);

  // Partial split env fields -> rejected cleanly!
  const partialSplitRes = validateFirebaseConfig('', {
    VITE_FIREBASE_API_KEY: validConfig.apiKey,
    VITE_FIREBASE_PROJECT_ID: validConfig.projectId,
  });
  assert.equal(partialSplitRes.config, null);
  assert.match(partialSplitRes.error, /缺少有效欄位/u);

  // Full valid split env fields -> accepted!
  const fullSplitRes = validateFirebaseConfig('', {
    VITE_FIREBASE_API_KEY: validConfig.apiKey,
    VITE_FIREBASE_AUTH_DOMAIN: validConfig.authDomain,
    VITE_FIREBASE_PROJECT_ID: validConfig.projectId,
    VITE_FIREBASE_STORAGE_BUCKET: validConfig.storageBucket,
    VITE_FIREBASE_MESSAGING_SENDER_ID: validConfig.messagingSenderId,
    VITE_FIREBASE_APP_ID: validConfig.appId,
  });
  assert.equal(fullSplitRes.error, null);
  assert.equal(fullSplitRes.config?.projectId, 'hina-prod');

  // Empty config -> graceful local mode
  const emptyRes = validateFirebaseConfig('', {});
  assert.equal(emptyRes.config, null);
  assert.match(emptyRes.error, /缺少 Firebase 設定/u);
});

test('Score library manifest audits all 47 Slim JSON scores for existence, schema validity, counts, uniqueness, and paths', async () => {
  const manifest = JSON.parse(await readFile(MANIFEST_PATH, 'utf8'));
  assert.equal(manifest.count, 47);
  assert.equal(manifest.scores.length, 47);
  assert.equal(manifest.libraryRoot, 'score-library/slim-json');

  const diskFiles = (await readdir(SLIM_DIR)).filter((name) => name.endsWith('.json')).sort();
  assert.equal(diskFiles.length, 47, `Expected 47 JSON files on disk, found ${diskFiles.length}`);

  const seenIds = new Set();
  const seenSlugs = new Set();
  const seenLowerFilenames = new Set();

  for (const entry of manifest.scores) {
    assert.ok(entry.id && typeof entry.id === 'string');
    assert.ok(entry.slug && typeof entry.slug === 'string');
    assert.ok(entry.filename && entry.filename.endsWith('.json'));

    assert.equal(seenIds.has(entry.id), false, `Duplicate id: ${entry.id}`);
    assert.equal(seenSlugs.has(entry.slug), false, `Duplicate slug: ${entry.slug}`);
    assert.equal(seenLowerFilenames.has(entry.filename.toLowerCase()), false, `Filename collision: ${entry.filename}`);
    seenIds.add(entry.id);
    seenSlugs.add(entry.slug);
    seenLowerFilenames.add(entry.filename.toLowerCase());

    assert.equal(entry.storagePath, `score-library/slim-json/${entry.filename}`);
    assert.equal(entry.localPath, `/score-library/slim-json/${entry.filename}`);

    const filePath = resolve(SLIM_DIR, entry.filename);
    const raw = await readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw);

    const validation = validateSlimScoreV32(parsed);
    assert.equal(
      validation.valid,
      true,
      `Schema validation failed for ${entry.filename}: ${JSON.stringify(validation.errors)}`,
    );

    const actualNoteCount = Array.isArray(parsed.notes) ? parsed.notes.length : 0;
    const actualTrackCount = Array.isArray(parsed.tracks) ? parsed.tracks.length : 0;
    const actualDurationTicks = Array.isArray(parsed.notes)
      ? parsed.notes.reduce((max, note) => Math.max(max, (Number(note[0]) || 0) + (Number(note[1]) || 0)), 0)
      : 0;

    assert.equal(entry.noteCount, actualNoteCount, `noteCount mismatch in ${entry.filename}`);
    assert.equal(entry.trackCount, actualTrackCount, `trackCount mismatch in ${entry.filename}`);
    assert.equal(entry.durationTicks, actualDurationTicks, `durationTicks mismatch in ${entry.filename}`);

    const runtime = normalizeScoreSource(parsed);
    assert.equal(runtime.events.length, actualNoteCount, `runtime events count mismatch in ${entry.filename}`);
    assert.ok(runtime.maxTime > 0, `expected positive maxTime for ${entry.filename}`);
  }

  // Ensure every file on disk is indexed in the manifest (no orphan files)
  const manifestFilenames = manifest.scores.map((s) => s.filename).sort();
  assert.deepEqual(manifestFilenames, diskFiles);
});

test('public/ does not contain internal AI Studio review prompts and governance checklist exists in docs/', async () => {
  await assert.rejects(
    () => access(resolve(PUBLIC_DIR, 'assets', 'aistudio')),
    'public/assets/aistudio must not exist in deployable public assets',
  );

  const checklist = await readFile(resolve(ROOT_DIR, 'docs', 'RELEASE_POLICY_CHECKLIST.md'), 'utf8');
  assert.match(checklist, /隱私權政策|Privacy Policy/u);
  assert.match(checklist, /服務條款|Terms of Service/u);
  assert.match(checklist, /資料保留|帳號刪除/u);
  assert.match(checklist, /版權|DMCA|Takedown/u);
  assert.match(checklist, /開源授權|Open-Source/u);
});

test('sanitizeReferenceUrl and normalizeScoreReferences enforce strict http/https allowlist against XSS protocols', () => {
  assert.equal(sanitizeReferenceUrl('https://example.com/score?a=1#b'), 'https://example.com/score?a=1#b');
  assert.equal(sanitizeReferenceUrl('http://localhost:3000/demo'), 'http://localhost:3000/demo');
  assert.equal(sanitizeReferenceUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeReferenceUrl('  JaVaScRiPt:alert(document.cookie)  '), '');
  assert.equal(sanitizeReferenceUrl('data:text/html,<script>alert(1)</script>'), '');
  assert.equal(sanitizeReferenceUrl('vbscript:msgbox(1)'), '');
  assert.equal(sanitizeReferenceUrl('file:///etc/passwd'), '');
  assert.equal(sanitizeReferenceUrl('not a url'), '');
  assert.equal(sanitizeReferenceUrl(`https://example.com/${'a'.repeat(2100)}`), '');

  const normalized = normalizeScoreReferences([
    { label: 'Safe', url: 'https://music.example/sheet' },
    { label: 'Bad', url: 'javascript:alert(1)' },
    { label: 'NoUrl', url: 'data:text/plain,hi' },
  ]);
  assert.deepEqual(
    normalized.map((item) => ({ label: item.label, url: item.url })),
    [
      { label: 'Safe', url: 'https://music.example/sheet' },
      { label: 'Bad', url: '' },
      { label: 'NoUrl', url: '' },
    ],
  );
});

test('Audio sample cache enforces entry ceiling and supports configurable mirror base URLs', async () => {
  assert.ok(MAX_AUDIO_SAMPLE_CACHE_ENTRIES >= 64 && MAX_AUDIO_SAMPLE_CACHE_ENTRIES <= 300);

  const customUrls = resolveAudioSampleBaseUrls({
    VITE_SOUNDFONT_BASE_URL: 'https://cdn.example.org/soundfonts/',
    VITE_TONE_SAMPLES_BASE_URL: 'https://cdn.example.org/tone-samples/',
  });
  assert.equal(customUrls.soundfontBaseUrl, 'https://cdn.example.org/soundfonts');
  assert.equal(customUrls.toneSamplesBaseUrl, 'https://cdn.example.org/tone-samples');

  const defaultUrls = resolveAudioSampleBaseUrls({});
  assert.match(defaultUrls.soundfontBaseUrl, /^https:\/\//);
  assert.match(defaultUrls.toneSamplesBaseUrl, /^https:\/\//);

  const storedKeys = Array.from({ length: 12 }, (_, idx) => ({ url: `https://cdn.example.org/sample-${idx}.mp3` }));
  const deletedKeys = [];
  const fakeCache = {
    keys: async () => [...storedKeys],
    delete: async (req) => {
      deletedKeys.push(req.url);
      const pos = storedKeys.findIndex((item) => item.url === req.url);
      if (pos >= 0) storedKeys.splice(pos, 1);
      return true;
    },
  };

  const evicted = await trimAudioSampleCache(fakeCache, 8);
  assert.equal(evicted, 4);
  assert.equal(storedKeys.length, 8);
  assert.deepEqual(deletedKeys, [
    'https://cdn.example.org/sample-0.mp3',
    'https://cdn.example.org/sample-1.mp3',
    'https://cdn.example.org/sample-2.mp3',
    'https://cdn.example.org/sample-3.mp3',
  ]);
});

test('Release packaging includes package-lock.json and real PNG PWA/OpenGraph assets', async () => {
  await access(resolve(ROOT_DIR, 'package-lock.json'));

  const requiredPngs = [
    'apple-touch-icon.png',
    'pwa-192x192.png',
    'pwa-512x512.png',
    'pwa-maskable-512x512.png',
    'og-image.png',
  ];
  for (const filename of requiredPngs) {
    const buf = await readFile(resolve(PUBLIC_DIR, filename));
    // Verify valid PNG magic header
    assert.deepEqual(Array.from(buf.subarray(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10], `${filename} must be a valid PNG`);
  }

  const manifest = JSON.parse(await readFile(resolve(PUBLIC_DIR, 'manifest.json'), 'utf8'));
  const iconSizes = manifest.icons.map((i) => `${i.sizes}:${i.type}:${i.purpose}`);
  assert.ok(iconSizes.includes('192x192:image/png:any'));
  assert.ok(iconSizes.includes('512x512:image/png:any'));
  assert.ok(iconSizes.includes('512x512:image/png:maskable'));

  const indexHtml = await readFile(resolve(ROOT_DIR, 'index.html'), 'utf8');
  assert.match(indexHtml, /rel="apple-touch-icon"[^>]+href="\.\/apple-touch-icon\.png"/);
  assert.match(indexHtml, /property="og:image" content="https:\/\/[^"]+\/og-image\.png"/);
  assert.match(indexHtml, /name="twitter:image" content="https:\/\/[^"]+\/og-image\.png"/);
});

