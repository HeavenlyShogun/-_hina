# 《Universe rhythm recorder》風物之詩琴演奏與譜面架構系統 (`_hina`)

線上正式端：https://guilty-corn.web.app
鏡像預覽端：https://heavenlyshogun.github.io/-_hina/

《Universe rhythm recorder》是一套結合 **Web Universe Music Studio × Cosmic Vinyl Observatory 全息三大工作區音樂工作台（v1.3.0）** 與 **ESP32 + PAM8403 完整音域和弦無螢幕實體四鍵音樂盒（v4.3.1）** 的軟硬體雙向互通專案。系統以星際深藍 × 電光青 × 靛紫為核心視覺，開啟即直接進入工作區（免阻擋式歡迎頁、本機離線優先、內建頂部可展開／收合之全站操作說明書與 `prefers-reduced-motion` 無障礙支援），預設採**全音域原音高演奏**（畫面 21 鍵透明玻璃全息琴鍵負責零延遲視覺亮燈導引，原 21 鍵折疊保留為可選開關），並搭載**四階段星河五線譜收合唱片動態粒子**、**透明樂曲 ID 卡抽出／歸位演出**、**僅留頂部導覽列沉浸模式與高透明度玻璃琴鍵**、**12 種三大樂器家族穩定音源**（常駐核心鋼琴＋完整爵士鼓 5 槽位樂團）、**演奏台即時錄製與 MIDI／ESP32 TXT／JSON 多格式匯出**、**`.txt` 雙格式與 MIDI／MusicXML／MXL／JSON 容錯批量轉檔**，以及一鍵 Google 登入同步雲端曲庫、前端 200 筆即時標題搜尋、公開分享連結與批次上傳全部 47 首內建及本機譜面。

---

## 一、系統核心架構（軟硬體雙軌整合）

### 1. 網頁端工作台（React 19 + Vite 7 + Tone.js + Firebase）
- **統一事件模型（Canonical Event Schema）與全音域原音高預設**：以不可變 Canonical Runtime Events 為播放核心，支援 Slim V3.2（`3.2-ultra-slim`）、低階 `midi-file` MIDI 往返轉檔、`.txt` 雙格式解析（ESP32 `NOTE1+NOTE2,DUR,GAP` 與純文字簡譜）、MusicXML / MXL 匯入（含 Zip Bomb 與 CRC32 防護）與 `scoreValidator.js` 自動健康檢查，預設完整保留 MIDI `0–127` 原音域、所有八度、升降記號與多聲部和弦。
- **星河五線譜收合唱片視覺與透明樂曲 ID 卡**：
  - 輕量 GPU 友善 2D Canvas（`GalaxyBackground.jsx` + `cosmicGeometry.js`）與背景底圖精準對齊：每次觸鍵或播放時，星光音符先於鍵位綻放星芒並垂直上升，再以平滑弧線切入背景發光五線譜滑行，最終螺旋收合進左上角星河唱片核心並激起光環波紋。
  - 待機時「透明樂曲 ID 卡」（`CosmicDiscCard.jsx`）停泊於背景星河唱片旁；點擊卡片或鍵盤「開始播放」即平滑飛入鍵盤區啟動演奏，按下「暫停播放」即暫停並飛回唱片歸位。
- **頂部星際導覽列 ＋ 全站操作說明書 ＋ 三大工作區**（切換工作區不中斷播放）：
  - 頂部導覽列（`AppHeader.jsx`）右側整合沉浸模式「展開／收合透明琴鍵」、介面顯隱眼睛鈕、**「操作說明」側邊抽屜（`UserManualDrawer.jsx`，六章節可展開／收合／關閉並跳轉工作區）**與「Google 登入」。
  1. **演奏台 — Cosmic Performance Stage（`PianoRoom.jsx`）**：
     - 常駐曲目選單、47 首內建曲庫與播放快捷鍵列（`ActiveScoreBar.jsx`）；主播放列（`DynamicTransport.jsx`）置於琴鍵正上方。
     - **21 鍵透明玻璃全息琴鍵（`PianoKeys.jsx`）**：零延遲同步 DOM 亮燈與霓虹光暈回饋、44×44 CSS px 單鍵 `#` 升半音命中區；工具列內建**即時彈奏錄製**（同步捕捉滑鼠／觸控／電腦鍵盤／外接 MIDI，停止後可一鍵「載入播放」並匯出 `.mid`、ESP32 `.txt`、`.json`）、「開始播放／暫停播放」錨點鈕與「收合琴鍵」（直接進入僅留頂部導覽列之數位星象儀沉浸模式，並可展開**高透明度玻璃琴鍵**邊彈奏邊無阻礙觀賞星河粒子）。
     - **12 種精選穩定音源與 5 槽位樂團（`InstrumentSelector.jsx`）**：按三大樂器家族分類為「核心與樂團」（常駐 88 鍵核心鋼琴、木吉他、電吉他、電貝斯、全套爵士鼓）、「管弦與豎琴」（小提琴、大提琴、豎琴、長笛）、「空靈與電子」（鋼片琴、空靈鼓、電子音）；提供獨奏「音高映射」切換（全音域原音高／21 鍵自然音折疊／21 鍵半音吸附）、疊音混音與 5 槽位樂團三組一鍵編制。
     - BPM／拍號／全域移調／主音量收納於「進階演奏設定」（`ControlPanel.jsx`），並保留符合 Blur Budget 單層模糊之 Web MIDI 外接鍵盤（`MidiInputPanel.jsx`）與 44×44px 觸控友善排程歌單（`PlaylistManager.jsx`）。
  2. **匯入匯出 — Galactic Data Hub（`ImportExportHub.jsx`，軟硬介接與批量轉換樞紐）**：左欄為**譜面批量轉換工作台**，支援一次拖放或選取多份 `.mid / .midi`、`.txt`（ESP32 曲譜與純文字簡譜雙格式）、`.musicxml / .xml / .mxl` 與 `.json`，具備自動健康檢查、單檔失敗容錯、即時進度條、多份 MusicXML／MXL 獨立轉換或自然排序合併切換、量化網格選擇、全選／勾選、**每首曲目獨立修改匯出檔名與即時預覽**，以及一鍵**批量匯出 MIDI（`.mid`）、ESP32（`.txt`）及 Slim JSON（`.json`）**；右欄為 **MIDI & ESP32 匯出中心**，提供**獨立自訂匯出檔名欄位（不更動演奏台原曲名、可一鍵重設為原曲名）與 `.mid`／`.txt`／`.json` 三格式即時檔名預覽**，支援目前譜面標準 `.mid`、ESP32 SD 卡完整原曲音域（A0–C8）最多 6 聲部延音和弦／單音相容 `.txt`（附**一鍵「設為開機音效 `boot.txt`」快捷切換**與可選鼓組打擊脈衝 `D:` 指令）與 `.json` 備份匯出。
  3. **雲端曲庫 — Universe Archive（`ScoreLibrary.jsx`）**：全寬雙欄介面，左欄提供一鍵 Google 登入、目前譜面儲存與公開分享連結（`?scoreId=` 複製與取消公開）及**一鍵上傳全部本機譜面**（自動合併 47 首內建曲庫與本機暫存檔，附即時進度條、穩定 ID 去重與 200 筆曲庫上限）；右欄提供我的樂譜、玩家共享分頁、44×44px 觸控操作鈕與**純前端即時標題搜尋**（涵蓋已載入之最多 200 筆曲目）。
- **本機離線優先與資安防護**：
  - 未登入或離線時完全不阻擋演奏、錄製、MIDI／TXT／MusicXML／JSON 批量轉換與 MIDI／ESP32 `.txt`／JSON 匯出，且無紅色報錯遮罩。
  - 雲端寫入前自動執行 `firestore.rules` 欄位邊界清洗與壓縮 JSON 序列化；參考連結強制 `http:` / `https:` 白名單防 XSS；超過 500 KB 之公開大譜面隔離存放於獨立公開 Storage 路徑。
- **三工作區視覺識別與跨裝置響應式規格**：演奏台採電光青藍／靛藍、匯入匯出採青藍／翠綠、雲端曲庫採靛紫／青藍。匯入匯出工作區在寬度大於 1120px 時採雙欄、1120px 以下堆疊；雲端曲庫在大於 960px 時採雙欄、960px 以下堆疊；頂部導覽列在 701–840px 時將工作區分頁移至第二排。手機版收緊卡片內距但保留觸控目標至少 44×44 CSS px，並遵循 `prefers-reduced-motion`。

### 2. 硬體端播放器（ESP32 DevKit + PAM8403 雙喇叭 + 無螢幕實體四鍵洞洞板脫機版）
- **主力方案（v4.3.1 無螢幕實體四鍵 6 聲部高音清澈強化版）**：`外接硬體資訊/06_universe_rhythm_pam8403_all_in_one/06_universe_rhythm_pam8403_all_in_one.ino`
  - **v4.3.1 定案重點**：完全移除 OLED 螢幕與外掛函式庫相依（零外掛庫編譯）；採用 22.05 kHz **16-bit 精度線性內插正弦查找表（`sineLUT[257]`）**＋**軟限幅高有效解析度（`dacAmplitude` 預設 `42`、範圍 `8~95`）**＋**1800–4000 Hz 高音柔化曲線與 C6+ 起音柔化**之**最多 6 聲部延音和弦＋選配打擊脈衝（`D:36`/`D:38`/`D:42`）**即時 DAC 混音引擎，完整相容網頁端 v1.3.0 匯出 `.txt` 與舊版單音 `.txt`；預設完整原 MIDI 音域發聲（`protectBass = false`，支援 MIDI 12–123 / 16 Hz–10.2 kHz）；支援 `/boot.txt` 開機音效、盲按提示音回饋、DAC 軟啟動斜坡、中斷 10ms 淡出防爆音、`t` 自檢（含 `C6 → C7 → C8` 高音掃頻）與 21 鍵即時彈奏八度移調（`<`/`>`/`=`）。
  - **PAM8403 功放模組**：`power+` ➔ `5V (VIN)`、`power-` ➔ `GND`、`in L` ➔ `D25 (GPIO 25)`、`in G` ➔ `GND`、`in R` ➔ `D26 (GPIO 26)`（`lout+/-` 與 `rout+/-` 各自獨立接雙喇叭，**喇叭負極嚴禁接 GND 以免短路**）。
  - **MicroSD 讀卡模組（VSPI）**：`VCC` ➔ `5V (VIN)`、`GND` ➔ `GND`、`CS` ➔ `D5 (GPIO 5)`、`SCK` ➔ `D18 (GPIO 18)`、`MISO` ➔ `D19 (GPIO 19)`、`MOSI` ➔ `D23 (GPIO 23)`。
  - **實體四鍵控制（`INPUT_PULLUP`，另一腳皆接 `GND`）**：按鈕 1 上一首 `D27 (GPIO 27)`、按鈕 2 播放／暫停 `D33 (GPIO 33)`、按鈕 3 下一首 `TX2 (GPIO 17)`、按鈕 4 多功能鍵 `RX2 (GPIO 16)`（短按 `<1s` 切循環並播 1/2 聲 880Hz 提示音；長按 `>=1s` 切音色並播 1 低音 440Hz／2 高音 1046.5Hz 提示音，放開不誤觸短按且播歌平順續播）。

---

## 二、本機開發、測試與部署

### 1. 環境變數設定
複製 `.env.example` 為 `.env.local`，並填入你的 Firebase 專案組態（嚴禁將 `.env` 或 `.env.local` 提交至 Git；所有金鑰與 Token 請替換為「這裡貼你的金鑰」）：

```env
VITE_FIREBASE_CONFIG={"apiKey":"這裡貼你的金鑰","authDomain":"guilty-corn.firebaseapp.com","projectId":"guilty-corn","storageBucket":"guilty-corn.firebasestorage.app","messagingSenderId":"這裡貼你的金鑰","appId":"這裡貼你的金鑰"}
VITE_APP_ID=universe-rhythm-recorder
VITE_FIREBASE_APPCHECK_SITE_KEY=這裡貼你的金鑰
```

> 亦可改用拆開欄位（`VITE_FIREBASE_API_KEY`、`VITE_FIREBASE_AUTH_DOMAIN`、`VITE_FIREBASE_PROJECT_ID`、`VITE_FIREBASE_STORAGE_BUCKET`、`VITE_FIREBASE_MESSAGING_SENDER_ID`、`VITE_FIREBASE_APP_ID`）或 `firebase-applet-config.json`（公開 Repo 請一律維持「這裡貼你的金鑰」）；未填寫時自動進入本機離線模式。

### 2. 常用指令（Windows PowerShell 建議使用 `npm.cmd`）

```powershell
# 安裝依賴
npm.cmd ci

# 啟動本機開發伺服器（預設埠號 3000）
npm.cmd run dev

# 執行靜態檢查（ESLint）與全部 12 支單元測試（107 項）
npm.cmd run lint

# 驗證全部 47 首內建譜面健康度
npm.cmd run verify:scores

# 執行 Playwright E2E 瀏覽器回歸測試
npm.cmd run test:e2e

# 建置 Firebase Hosting (dist-fb) 與 GitHub Pages (dist-gh)
npm.cmd run build:firebase
npm.cmd run build:pages

# 部署至 Firebase 正式端
npx firebase deploy --only firestore:rules,firestore:indexes,hosting --project guilty-corn
```

### 3. 目錄與文件索引
- **工作交接與檔案對照表**：`交接.md`（與 `專案記憶/工作接續記憶.md` 同步）
- **專案記憶總索引（新人與 AI 必讀軟體全大綱）**：`專案記憶/00_專案記憶索引.md`
- **外接硬體與 ESP32 v4.3.1 韌體索引**：`外接硬體資訊/00_外接硬體資訊索引.md`
- **洞洞板接線與四鍵操作指南**：`外接硬體資訊/v4.3_無螢幕四鍵接線與操作指南.md`
- **Universe UI 相容性審核報告**：`docs/reviews/UNIVERSE_UI_AUDIT_2026-12-07.md`
- **正式資料規格與遷移手冊**：`docs/score-schema-and-migration.md`
- **公開發布治理檢查清單**：`docs/RELEASE_POLICY_CHECKLIST.md`
