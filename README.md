# 《Universe rhythm recorder》風物之詩琴演奏與譜面架構系統 (`_hina`)

線上正式端：https://guilty-corn.web.app
鏡像預覽端：https://heavenlyshogun.github.io/-_hina/

《Universe rhythm recorder》是一套結合 **Web Universe Music Studio 全息三大工作區音樂工作台** 與 **ESP32 + PAM8403 無螢幕實體四鍵全音域和弦音樂盒** 的軟硬體整合專案。系統以星際深藍 × 電光青 × 靛紫為核心視覺，開啟即直接進入工作區（免阻擋式歡迎頁、本機離線優先、支援頂部一鍵淡化星空背景欣賞模式與 `prefers-reduced-motion`），提供 21 鍵透明玻璃全息琴鍵與 44×44 CSS px 單鍵 `#` 升半音即時演奏、預設全音域原音高獨奏（不折疊或截斷超過 21 鍵的音域）與固定 5 槽位樂團合奏、單檔即播與多檔批量譜面轉換工作台（MIDI／MusicXML／MXL／JSON 轉出標準 `.mid`、ESP32 完整音域四聲部和弦 `.txt` 與 JSON 備份），並支援一鍵 Google 登入同步雲端曲庫、前端即時標題搜尋、公開分享連結與批次上傳全部 47 首內建及本機譜面。

---

## 一、系統核心架構（軟硬體雙軌整合）

### 1. 網頁端工作台（React 19 + Vite 7 + Tone.js + Firebase）
- **統一事件模型（Canonical Event Schema）與全音域原音高播放**：以不可變 Canonical Runtime Events 為播放核心，支援 Slim V3.2（`3.2-ultra-slim`）、低階 `midi-file` MIDI 往返轉檔與 MusicXML / MXL 匯入（含 Zip Bomb 與 CRC32 防護）；獨奏模式預設採用 `chromatic`（全音域原音高），完整保留原始 MIDI 0–127 半音與八度音域不折疊，同時保留 21 鍵琴鍵亮燈視覺回饋與選用 21 鍵模擬模式。
- **頂部星際導覽列 ＋ Universe Music Studio 三大工作區**（切換工作區不中斷播放）：
  1. **演奏台 — Cosmic Performance Stage（`PianoRoom.jsx`）**：常駐目前曲目選單與自訂鍵盤播放快捷鍵（`ActiveScoreBar.jsx`）；主播放列（`DynamicTransport.jsx`）置於琴鍵正上方；21 鍵透明玻璃全息琴鍵（`PianoKeys.jsx`）為視覺主角，具即時按鍵能量脈衝與 44×44 CSS px 單鍵 `#` 升半音觸控區；常駐全息玻璃風格獨奏（預設全音域原音高）與固定 5 槽位樂團編制（`InstrumentSelector.jsx`）；BPM／拍號／全域移調／主音量收納於「進階演奏設定」（`ControlPanel.jsx`），並保留符合 Blur Budget 單層模糊之 Web MIDI 外接鍵盤（`MidiInputPanel.jsx`）與 44×44px 觸控友善播放排程歌單（`PlaylistManager.jsx`）。
  2. **匯入匯出 — Galactic Data Hub（`ImportExportHub.jsx`，軟硬介接與批量轉換樞紐）**：左欄為**譜面批量轉換工作台**，支援一次拖放或選取多份 `.mid / .midi`、`.musicxml / .xml / .mxl` 與 `.json`，具備單檔失敗容錯、即時進度條、多份 MusicXML／MXL 獨立轉換或自然排序合併切換、量化網格選擇、全選／勾選與一鍵**批量匯出 MIDI（`.mid`）、ESP32（`.txt`）及 Slim JSON（`.json`）**；右欄為 **MIDI & ESP32 匯出中心**，支援目前譜面標準 `.mid`、ESP32 SD 卡全音域四聲部和弦／單音 `.txt` 與 `.json` 備份匯出。
  3. **雲端曲庫 — Universe Archive（`ScoreLibrary.jsx`）**：全寬雙欄介面，左欄提供一鍵 Google 登入、目前譜面儲存與公開分享連結（`?scoreId=` 複製與取消公開）及**一鍵上傳全部本機譜面**（自動合併 47 首內建曲庫與本機暫存檔，附即時進度條、穩定 ID 去重與 200 筆曲庫上限）；右欄提供我的樂譜、玩家共享分頁、44×44px 觸控操作鈕與**純前端即時標題搜尋**（涵蓋已載入之最多 200 筆曲目）。
- **本機離線優先與資安防護**：
  - 未登入或離線時完全不阻擋演奏、MIDI／MusicXML／JSON 批量轉換與 MIDI／ESP32 `.txt`／JSON 匯出，且無紅色報錯遮罩。
  - 雲端寫入前自動執行 `firestore.rules` 欄位邊界清洗與壓縮 JSON 序列化；參考連結強制 `http:` / `https:` 白名單防 XSS；超過 500 KB 之公開大譜面隔離存放於獨立公開 Storage 路徑。
- **三工作區視覺識別與跨裝置響應式規格**：演奏台採電光青藍／靛藍、匯入匯出採青藍／翠綠、雲端曲庫採靛紫／青藍。匯入匯出工作區在寬度大於 1120px 時採雙欄、1120px 以下堆疊；雲端曲庫在大於 960px 時採雙欄、960px 以下堆疊；頂部導覽列在 701–840px 時將工作區分頁移至第二排。手機版收緊卡片內距但保留觸控目標至少 44×44 CSS px，並遵循 `prefers-reduced-motion`。

### 2. 硬體端播放器（ESP32 DevKit + PAM8403 雙喇叭 + 無螢幕實體四鍵洞洞板脫機版）
- **主力方案（v4.2 無螢幕實體四鍵全音域脫機版）**：`外接硬體資訊/06_universe_rhythm_pam8403_all_in_one/06_universe_rhythm_pam8403_all_in_one.ino`
  - **v4.2 定案重點**：完全移除 OLED 螢幕、MAX98357A 備案與外掛函式庫相依（零外掛庫編譯）；採用 22.05 kHz 256 點正弦查找表（`sineLUT`）4 聲部即時和弦 DAC 混音引擎（相容 `NOTE1+NOTE2+NOTE3+NOTE4,DUR,GAP` 與舊版單音 `.txt`）；**預設完整原 MIDI 音域發聲（`protectBass = false`，支援 MIDI 12–123 / 16 Hz–10.2 kHz，不折疊高低音，並於 `> 3500 Hz` 自動關閉二次泛音防混疊）**；支援 `/boot.txt` 開機音效、盲按提示音回饋、DAC 軟啟動斜坡與中斷 10ms 淡出防爆音。
  - **PAM8403 功放模組**：`power+` ➔ `5V (VIN)`、`power-` ➔ `GND`、`in L` ➔ `D25 (GPIO 25)`、`in G` ➔ `GND`、`in R` ➔ `D26 (GPIO 26)`（`lout+/-` 與 `rout+/-` 各自獨立接雙喇叭，**喇叭負極嚴禁接 GND 以免短路**）。
  - **MicroSD 讀卡模組（VSPI）**：`VCC` ➔ `5V (VIN)`、`GND` ➔ `GND`、`CS` ➔ `D5 (GPIO 5)`、`SCK` ➔ `D18 (GPIO 18)`、`MISO` ➔ `D19 (GPIO 19)`、`MOSI` ➔ `D23 (GPIO 23)`。
  - **實體四鍵控制（`INPUT_PULLUP`，另一腳皆接 `GND`）**：按鈕 1 上一首 `D27 (GPIO 27)`、按鈕 2 播放／暫停 `D33 (GPIO 33)`、按鈕 3 下一首 `TX2 (GPIO 17)`、按鈕 4 多功能鍵 `RX2 (GPIO 16)`（短按 `<1s` 切循環／長按 `>=1s` 切音色）。

---

## 二、本機開發、測試與部署

### 1. 環境變數設定
複製 `.env.example` 為 `.env.local`，並填入你的 Firebase 專案組態（嚴禁將 `.env` 或 `.env.local` 提交至 Git；所有金鑰與 Token 請替換「這裡貼你的金鑰」）：

```env
VITE_FIREBASE_CONFIG={"apiKey":"這裡貼你的金鑰","authDomain":"guilty-corn.firebaseapp.com","projectId":"guilty-corn","storageBucket":"guilty-corn.firebasestorage.app","messagingSenderId":"這裡貼你的金鑰","appId":"這裡貼你的金鑰"}
VITE_APP_ID=universe-rhythm-recorder
VITE_FIREBASE_APPCHECK_SITE_KEY=這裡貼你的金鑰
```

> 亦可改用拆開欄位（`VITE_FIREBASE_API_KEY`、`VITE_FIREBASE_AUTH_DOMAIN`、`VITE_FIREBASE_PROJECT_ID`、`VITE_FIREBASE_STORAGE_BUCKET`、`VITE_FIREBASE_MESSAGING_SENDER_ID`、`VITE_FIREBASE_APP_ID`）或本機 `firebase-applet-config.json`（公開 Repo 一律維持「這裡貼你的金鑰」）；未填寫時自動進入本機離線模式。

### 2. 常用指令（Windows PowerShell 建議使用 `npm.cmd`）

```powershell
# 安裝依賴
npm.cmd ci

# 啟動本機開發伺服器（預設埠號 3000）
npm.cmd run dev

# 執行靜態檢查（ESLint）與全部單元測試
npm.cmd run lint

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
- **專案記憶總索引（新人必讀軟體全大綱）**：`專案記憶/00_專案記憶索引.md`
- **Universe UI 相容性審核報告**：`docs/reviews/UNIVERSE_UI_AUDIT_2026-12-07.md`
- **外接硬體與 ESP32 韌體索引**：`外接硬體資訊/00_外接硬體資訊索引.md`
- **正式資料規格與遷移手冊**：`docs/score-schema-and-migration.md`
- **公開發布治理檢查清單**：`docs/RELEASE_POLICY_CHECKLIST.md`
