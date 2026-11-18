# 星空音樂盒記憶 —《Universe rhythm recorder》專案完整基準

最後整理：2026-11-18

核心版本：v1.1.0（由 `package.json` 管理，經 `vite.config.js` 注入 `__APP_VERSION__`）

線上正式端：https://guilty-corn.web.app （Firebase Hosting，專案 ID：`guilty-corn`）

鏡像預覽端：https://heavenlyshogun.github.io/-_hina/ （GitHub Pages，base path：`/-_hina/`）

## 一、專案定位與核心架構

《Universe rhythm recorder》（風物之詩琴演奏與譜面架構系統）是以深空星象為視覺主軸的單頁式音樂工作台，整合即時演奏、樂譜編輯、多格式轉檔、雲端協作與 ESP32 外接硬體擴充。

### 1. 技術棧

* **前端介面**：React 19、Vite 7、Tailwind CSS、Lucide React、`galaxy-background.jpg` 星空主題

* **音訊引擎**：Web Audio API、`tone@15.1.22`、`src/services/audioEngine.js`、`src/services/playbackController.js`、`src/services/audioOfflineRenderer.js`

* **譜面解析**：`midi-file@1.2.4`（低階事件流往返）、`@tonejs/midi`（相容用途）、MusicXML / MXL 解壓縮

* **雲端服務**：Firebase Auth（匿名／帳號登入）、Firestore（啟用 Persistent Local Cache 與 3 秒 Debounce 背景同步）、Firebase Storage、Firebase Hosting

### 2. Hub-and-Spoke 核心資料流

以 **Canonical Score Model** 作為唯一不可變的核心真相，禁止播放器與練習模式直接解析未正規化的外部格式：

```
[ MIDI Source ]   [ MusicXML / MXL ]   [ Legacy / Slim JSON ]
       └──────────────────┬──────────────────┘
                          ▼
             Ingestion / Import Layer
                          ▼
           ==============================
               Canonical Score Model
           ==============================
              │           │           │
              ▼           ▼           ▼
       Player Engine  Editor State  Practice Engine (PracticeHud)
                          │
                          ▼
               Egress / Export Layer
              │           │           │
              ▼           ▼           ▼
         Slim JSON   Standard MIDI   ESP32 song.txt / TRACK01.WAV

```

### 3. 模組邊界職責

* **Import Pipeline**：外部輸入轉為 Canonical Score，禁止觸發 Web Audio 或修改全域 UI 狀態。

* **Audio Engine**：掌管 `AudioContext`、Sample 快取與合成 fallback，僅接受單音指令。

* **Playback Controller**：基於 Lookahead 排程與 `requestAnimationFrame`（rAF），管理自身 timer 與 `playRequestId`，不呼叫全域 `Tone.Transport.cancel(0)`。

* **Cloud Service**：處理 Firestore / Storage CRUD、單筆 850 KB 安全上限檢查與不可變版本化檔案路徑。

## 二、2026-11-18 最新系統基準（P0～P2 發布修訂完成）

目前已完成 P0～P2 發布前修訂，**64 項單元測試全數通過**，`dist-fb` 與 `dist-gh` 雙平台建置驗證通過。

### 已落地項目

* **套件與 CI 閘門**：移除 0-byte `bun.lock` 並加入 `.gitignore`，補齊 `package-lock.json` 確保 GitHub Actions（Node 22 + Java 21）穩定執行 `npm ci`。

* **Firestore Rules 與版本化 Storage**：

  * `firestore.rules`（`validScore()` / `validSummary()`）完整放行 `sharedAt`、`sourceFormat`、`storageFormat`、`version`、`playbackMode`、`instrumentConfig`、`privateScoreId`、`migratedFromUid`、`originalScoreId` 及可為 `null` 的選填欄位。

  * `src/services/firebase.js` 實作不可變版本化 Storage 路徑（`score-{versionToken}.json`），寫入失敗時僅回滾新檔、成功後才清理舊檔；`publishScore()` 首次公開使用 `serverTimestamp()`。

* **47 首內建曲庫雙重保底**：

  * `public/score-library-manifest.json` 索引 **47 首** Slim JSON 曲目（顯示名稱對應 MIDI 檔名）。

  * `vite.config.js` 預設於 `dist-fb` 保留 47 首靜態曲庫（僅在 `VITE_USE_STORAGE_SCORE_LIBRARY=true` 時剔除），且 `scoreLibraryService.js` 在雲端讀取失敗時自動回退至 `localPath`。

* **MXL 解壓縮安全防護**：`src/utils/musicXmlArchive.js` 的 `inflateRaw()` 僅在瀏覽器不支援 `new DecompressionStream('deflate-raw')` 時回退至 `'deflate'`，確保 Zip Bomb 超限與 CRC32 損毀錯誤不被遮蔽。

* **P1～P2 新功能**：

  * `src/constants/tonePresets.js`：統一樂器預設。

  * `src/services/audioOfflineRenderer.js`：升級離線 `TRACK01.WAV` 渲染。

  * `src/utils/esp32SongExporter.js`：對齊 `applyPlaybackMode()`（過濾 Channel 9/10 鼓點與靜音軌），匯出 ESP32 專用 `song.txt`。

  * `src/components/PracticeHud.jsx`：新增練習模式與 A-B 循環功能。

  * SEO / OpenGraph / Schema.org 與 PWA 支援（`public/manifest.json`、`public/sw.js`、`src/hooks/usePWAInstall.js`）。

### 待辦項目（Release Sign-off）

1. **Git 同步與 CI 驗證**：於本機將最新檔案推送至 `HeavenlyShogun/-_hina` 的 `main` 分支，觸發 GitHub Actions 執行 Java 21 Firestore/Storage Emulator 規則測試與 Playwright E2E。

2. **環境變數與 Firebase 部署**：確認 GitHub Actions Secrets/Variables（`VITE_FIREBASE_CONFIG`、`VITE_APP_ID`、`VITE_FIREBASE_APPCHECK_SITE_KEY`、`VITE_CUSTOM_DOMAIN`），於 Firebase Console 加入正式網域白名單後執行 `npx firebase deploy --only firestore:rules,firestore:indexes,storage,hosting --project guilty-corn`。

3. **ESP32 實機驗證**：將網頁匯出的 `song.txt` 放入實體 ESP32 MicroSD 卡根目錄 `/song.txt` 進行試播測試。

## 三、專案記憶路由與作業位置速查

### 1. 記憶維護三大鐵律

1. **主題槽位固定（Hard Cap 10）**：`專案記憶/` 固定為 1 份索引（`00_專案記憶索引.md`）+ 10 份主題記憶（`01_`～`10_`）+ 1 份滾動交接檔（`工作接續記憶.md`），新功能採就地合流。

2. **正文即時更新**：規格變更直接覆寫對應主題正文，不堆疊「舊紀錄＋補丁」。

3. **軟硬邊界隔離**：軟體資料流與介面放 `專案記憶/`；實體線路、BOM、ESP32 韌體集中於 `外接硬體資訊/`。

### 2. 主題檔案與核心程式對照表

| 主題領域 | 記憶檔案 | 核心作業位置 | 
| ----- | ----- | ----- | 
| 系統架構與風險 | `01_目前系統總覽.md` | `src/App.jsx`、`src/main.jsx`、`src/pages/PianoRoom.jsx` | 
| 畫面欄位與狀態流 | `02_頁面欄位與記憶更新邏輯.md` | `ControlPanel.jsx`、`PianoKeys.jsx`、`SheetDisplay.jsx` | 
| 譜面系統與轉檔 | `03_譜面系統與轉換記憶.md` | `score.js`、`scoreDocument.js`、`midiToSlim.js`、`scoreToMidi.js`、`musicXmlToSlim.js` | 
| Firebase 與雲端曲庫 | `04_Firebase與雲端曲庫記憶.md` | `src/services/firebase.js`、`useCloudScores.js`、`ScoreLibrary.jsx` | 
| GitHub 與雙平台部署 | `05_GitHub與部署記憶.md` | `vite.config.js`、`scripts/build-firebase-hosting.mjs`、`build-github-pages.mjs` | 
| 樂器發聲與音訊引擎 | `06_樂器發聲與音訊引擎記憶.md` | `audioEngine.js`、`playbackController.js`、`tonePresets.js`、`instruments.js` | 
| 美術與介面設計 | `07_美術與介面設計記憶.md` | `src/index.css`、`tailwind.config.js`、`GalaxyBackground.jsx` | 
| 目錄結構與日常指令 | `08_基礎組成元素與作業位置.md` | `package.json`、`scripts/`、`tests/` | 
| 1.1 初步完結基準 | `09_1.1初步完結版記憶.md` | `src/constants/music.js`（歷史基準參考） | 
| 專案全貌與治理規範 | `10_整份專案介紹記憶.md` | 全系統架構與資安 SOP | 
| 滾動工作交接 | `工作接續記憶.md` | 每次作業前後必讀與更新 | 

### 3. 網頁端六大功能工作區

1. **主畫面（01）**：首頁曲庫入口，一鍵載入 47 首內建曲目或切換雲端我的曲譜／玩家共享曲譜（支援 `?scoreId=` 分享）。

2. **演奏鍵盤（02）**：21 鍵即時互動琴鍵與熱鍵對應，整合 `PracticeHud` 練習模式與 A-B 循環。

3. **節奏與調性（03）**：BPM 滑桿（rAF 節流）、大調（Ionian）／自然小調（Aeolian）移調、Solo / Band / Orchestra 三種演奏模式、獨立 Web Audio 節拍器。

4. **譜面編輯（04）**：檢視與微調 Slim JSON 譜面，支援 3 秒 Debounce 自動同步與高頻播放頭隔離渲染（`ActiveScoreMap`）。

5. **譜面轉換（05）**：支援 MIDI、MusicXML、MXL 轉檔為 Slim JSON，並支援匯出標準 MIDI、離線 `TRACK01.WAV` 與 ESP32 `song.txt`。

6. **背景欣賞（06）**：提供「淡化介紹 / 顯示介紹」與 Clear 模式，保留純淨星空背景。

## 四、譜面、音訊與雲端技術規格摘要

* **譜面格式規範**：

  * 推薦格式為 **Slim JSON（`version: 3.2-ultra-slim`、`storageFormat: hina-slim-score@3.2`）**；MIDI 為正式交換標準，MusicXML / MXL 僅作 Legacy Import。

  * 舊版文字鍵盤譜與數字譜不再作為正式讀取入口。

  * MIDI Round-Trip 保留 `sourceTrackIndex`、`programChanges`、同 tick 事件 `order` 與 FIFO 音符配對。

* **音訊保護機制**：

  * 密集和弦自動套用 `denseGainScale = 1 / sqrt(simultaneousNotes)`（下限 `DENSE_NOTE_GAIN_FLOOR = 0.16`），防止多音軌齊發爆音。

  * 播放期間**鎖定樂器切換與 Blend toggle**，避免排程狀態不一致。

  * SoundFont 載入逾時 6000 ms、Sampler 單音／整體逾時 8000 ms，逾時自動切換離線合成 fallback。

* **Firestore 資料路徑**（預設 `appId = universe-rhythm-recorder`）：

  * 私有：`artifacts/{appId}/users/{uid}/scores/{scoreId}` 與 `scoreSummaries/{scoreId}`

  * 公開：`artifacts/{appId}/publicScores/{publicId}` 與 `publicScoreSummaries/{publicId}`

  * 複製計數透過 Batch 寫入唯一 `/copies/{uid}` ledger 確保僅遞增一次。

## 五、外接硬體資訊與雙軌架構（v2.0 極致降噪版 & UPA-01）

硬體端與網頁端各自獨立維護，唯一共用介面為 **MIDI 鍵位契約**與 **MicroSD `/song.txt` 格式**。

### 1. 網站 21 鍵自然音與 MIDI 對照表（`src/constants/music.js`）

| 音域 | 網站鍵 ID | 音名 | MIDI Note | 
| ----- | ----- | ----- | ----- | 
| 低音 | `z / x / c / v / b / n / m` | C3 – B3 | 48, 50, 52, 53, 55, 57, 59 | 
| 中音 | `a / s / d / f / g / h / j` | C4 – B4 | 60, 62, 64, 65, 67, 69, 71 | 
| 高音 | `q / w / e / r / t / y / u` | C5 – B5 | 72, 74, 76, 77, 79, 81, 83 | 

### 2. 已整合之 `外接硬體資訊/` 韌體與手冊分支

* `hina_lyre_main.ino`：ESP32 30-pin + VS1053B RT-MIDI 1.2 + 共用 SPI MicroSD + 4x6 矩陣（1N4148 防鬼鍵二極體、GPIO 34–36 外部 10kΩ 上拉），讀取 `/song.txt`（`MIDI_NOTE,DURATION_MS,GAP_MS` CSV）單次自動播放，按鍵中斷送出 CC 123 清音。

* `01_esp32_i2s_mp3_player/`：架構 A — MAX98357A I2S MP3 播放器（v2.0 降噪版）。

* `02_hina_lyre_standalone/`：架構 B — 風物之詩琴獨立演奏與曲目播放器（v2.0 降噪版）。

* `03_upa01_accompaniment_box/`：架構 C — **UPA-01 星空隨行伴奏盒**控制韌體（ESP32 + VS1053B / OLED SSD1306 + EC11 旋轉編碼器 + 3 顆輕觸鍵 + TP4056 1000mAh 鋰電便攜設計，v2.0 降噪版）。

* `04_hardware_diagnostics_test/`：硬體腳位、I2C OLED、MicroSD 與音訊輸出 1 分鐘診斷測試套件。

* `05_pam8403_dac_mp3_player_low_noise/`：ESP32 內建 DAC（GPIO 25/26）+ PAM8403 雙喇叭低雜訊 MP3 播放器。

* **手冊與範例**：`02_專案硬體任務與規格總覽.md`、`02_專案硬體降噪與排錯完整手冊.md`（開機強制 `WiFi.mode(WIFI_OFF)` + `btStop()` 消除射頻電源突波）、`SD_Card_Root_Files/song.txt`。

## 六、資安與日常維護指令

* **資安防護**：嚴禁將 `.env` 推上 Git；至 Firebase Console 限制 API Key 的 HTTP Referrer 白名單（僅放行正式與鏡像網域）。

* **常用指令**（Windows PowerShell 建議使用 `npm.cmd run ...`）：

  * `npm run test:unit`：執行 64 項單元測試

  * `npm run build:firebase`：建置 Firebase Hosting（`dist-fb`，base `/`）

  * `npm run build:pages`：建置 GitHub Pages（`dist-gh`，base `/-_hina/`）

  * `npm run test:e2e`：執行 Playwright 端對端測試