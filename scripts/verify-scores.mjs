#!/usr/bin/env node
/**
 * Reusable score verification CLI for existing and future/edited score files.
 *
 * Usage:
 *   npm run verify:scores                           # Audit all built-in library scores, MIDI fixtures, and ESP32 .txt files
 *   npm run verify:scores -- path/to/new-song.mid   # Verify specific added or edited score files
 */

import { readdir, readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateScoreInput } from '../src/utils/scoreValidator.js';

const ROOT_DIR = resolve(fileURLToPath(new URL('..', import.meta.url)));
const MANIFEST_PATH = resolve(ROOT_DIR, 'public', 'score-library-manifest.json');
const SLIM_DIR = resolve(ROOT_DIR, 'public', 'score-library', 'slim-json');
const MIDI_FIXTURES_DIR = resolve(ROOT_DIR, 'tests', 'fixtures', 'midi');
const ESP32_TXT_DIR = resolve(ROOT_DIR, '外接硬體資訊', 'SD_Card_Root_Files');

async function verifyFile(filePath) {
  const ext = extname(filePath).toLowerCase();
  const isBinaryMidi = ext === '.mid' || ext === '.midi';
  const raw = isBinaryMidi
    ? await readFile(filePath)
    : await readFile(filePath, 'utf8');

  const result = validateScoreInput(raw, { fileName: filePath.split(/[/\\]/u).pop() });
  return {
    filePath,
    ...result,
  };
}

async function listMatchingFiles(dir, extensions) {
  try {
    const entries = await readdir(dir);
    return entries
      .filter((name) => extensions.includes(extname(name).toLowerCase()))
      .sort()
      .map((name) => resolve(dir, name));
  } catch {
    return [];
  }
}

async function verifyManifest() {
  const errors = [];
  const manifest = JSON.parse(await readFile(MANIFEST_PATH, 'utf8'));
  const diskFiles = (await readdir(SLIM_DIR)).filter((name) => name.endsWith('.json')).sort();

  if (manifest.count !== manifest.scores.length) {
    errors.push(`manifest.count (${manifest.count}) !== manifest.scores.length (${manifest.scores.length})`);
  }

  const manifestFiles = manifest.scores.map((item) => item.filename).sort();
  const missingOnDisk = manifestFiles.filter((file) => !diskFiles.includes(file));
  const orphanOnDisk = diskFiles.filter((file) => !manifestFiles.includes(file));

  if (missingOnDisk.length) {
    errors.push(`Missing files referenced in manifest: ${missingOnDisk.join(', ')}`);
  }
  if (orphanOnDisk.length) {
    errors.push(`Orphan files in slim-json not listed in manifest: ${orphanOnDisk.join(', ')}`);
  }

  return { manifest, errors };
}

async function main() {
  const cliArgs = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
  let targetFiles = [];
  let manifestErrors = [];

  if (cliArgs.length > 0) {
    targetFiles = cliArgs.map((arg) => resolve(process.cwd(), arg));
  } else {
    const manifestAudit = await verifyManifest();
    manifestErrors = manifestAudit.errors;
    const slimFiles = await listMatchingFiles(SLIM_DIR, ['.json']);
    const midiFixtures = await listMatchingFiles(MIDI_FIXTURES_DIR, ['.mid', '.midi']);
    const esp32TxtFiles = await listMatchingFiles(ESP32_TXT_DIR, ['.txt']);
    targetFiles = [...slimFiles, ...midiFixtures, ...esp32TxtFiles];
  }

  let failedCount = manifestErrors.length;
  let warningCount = 0;

  for (const err of manifestErrors) {
    console.error(`[MANIFEST ERROR] ${err}`);
  }

  for (const filePath of targetFiles) {
    const res = await verifyFile(filePath);
    const relPath = filePath.startsWith(ROOT_DIR) ? filePath.slice(ROOT_DIR.length + 1) : filePath;

    if (!res.valid) {
      failedCount += 1;
      console.error(`[FAIL] ${relPath} (${res.format})`);
      res.errors.forEach((err) => console.error(`  - ${err.path}: ${err.message}`));
    } else {
      const rangeText = res.summary.minMidi !== null
        ? `MIDI ${res.summary.minMidi}–${res.summary.maxMidi}`
        : 'text';
      const drumFlag = res.summary.hasPercussion ? ' [Drums]' : '';
      const warnFlag = res.warnings.length ? ` (${res.warnings.length} warnings)` : '';
      warningCount += res.warnings.length;
      console.log(
        `[OK] ${relPath} | ${res.format} | ${res.summary.noteCount} notes | ${res.summary.trackCount} tracks | ${res.summary.durationSec}s | ${rangeText}${drumFlag}${warnFlag}`,
      );
      res.warnings.forEach((warn) => console.warn(`  ! ${warn.path}: ${warn.message}`));
    }
  }

  console.log(`\nScore Verification Complete: ${targetFiles.length} files checked, ${failedCount} failed, ${warningCount} warnings.`);
  if (failedCount > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error('[FATAL] Score verification crashed:', error);
  process.exitCode = 1;
});
