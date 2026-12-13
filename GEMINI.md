# universe rhythm recorder - Instructions

## Core Architecture (v1.3.0 Web + ESP32 v4.3.1 Hardware)
- **Framework:** React 19 + Vite 7 (`package.json` version `1.3.0`).
- **State Management:** local hooks + context providers (`useScoreState`, `AudioConfigContext`, `PlaybackContext`).
- **Styling:** Tailwind CSS 3 + Lucide React icons (Universe Music Studio / Cosmic Vinyl Observatory).
- **Audio Engine:** custom playback logic using Tone.js (`tone@15.1.22`), `midi-file`, and `@tonejs/midi` (12 curated instruments across 3 families, pinned 88-key piano, full-range chromatic default, 5-slot band).
- **Data Model:**
  - **Primary exchange/storage format:** Slim Score `version: "3.2-ultra-slim"` (normalized into Canonical Runtime Events via `normalizeScoreSource()`).
  - **Supported source formats:** `.mid`/`.midi`, `.txt` (ESP32 `NOTE1+NOTE2,DUR,GAP` + `D:` drums & plain text), `.musicxml`/`.xml`/`.mxl`, `.json`.
- **Backend:** Firebase (Google Auth, Firestore, Storage, Hosting) — offline-first.
- **Hardware Ground Truth (DO NOT REGRESS):**
  - ESP32 DevKit (30-Pin) + PAM8403 stereo amp (`D25`/`D26`) + MicroSD VSPI (`D5/D18/D19/D23`) + **Screenless 4 physical buttons (`D27` Prev, `D33` Play/Pause, `TX2/GPIO 17` Next, `RX2/GPIO 16` Multi-function short=loop / long 1s=timbre with blind-press audio feedback)**.
  - **Zero OLED / zero external Arduino libraries** (`Wire.h`, `Adafruit_GFX`, `Adafruit_SSD1306` are permanently removed).
  - Active firmware: `外接硬體資訊/06_universe_rhythm_pam8403_all_in_one/06_universe_rhythm_pam8403_all_in_one.ino` (**v4.3.1**: 6-voice sustain chords, `D:` drums, `/boot.txt`, 16-bit linear interpolation LUT `sineLUT[257]`, soft-clip high effective resolution `dacAmplitude=42 (8~95)`, 1800–4000 Hz high-frequency softening curve).

## Key Workflows
### Development & Verification
- `npm run dev` — local server (port 3000)
- `npm run lint` — ESLint + 12 unit test suites (107 tests)
- `npm run verify:scores` — validate all 47 built-in scores (0 warnings)
- Always use UTF-8 without BOM (LF) and mask all API keys/tokens as `這裡貼你的金鑰`.

### Deployment
- **GitHub Pages:** `npm run build:pages` (base `/-_hina/`, auto-deployed via GitHub Actions on push to `main`).
- **Firebase Hosting:** `npm run build:firebase` (base `/`, deployed via `firebase deploy`).

## Reference Documentation
- Rolling handoff & file table: `交接.md` (synced with `專案記憶/工作接續記憶.md`)
- Memory index & hard boundaries: `專案記憶/00_專案記憶索引.md`
- Hardware index & pinout: `外接硬體資訊/00_外接硬體資訊索引.md`
- Hardware 4-button guide: `外接硬體資訊/v4.3_無螢幕四鍵接線與操作指南.md`
