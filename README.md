# 《Universe rhythm recorder》風物之詩琴演奏與譜面架構系統 (`_hina`)

線上正式端：https://guilty-corn.web.app  
鏡像預覽端：https://heavenlyshogun.github.io/-_hina/  

《Universe rhythm recorder》是一套結合 **Web 三大分頁音樂工作台** 與 **ESP32 + PAM8403 實體音樂盒** 的軟硬體整合專案。系統以深空星象為視覺主題，開啟即直接進入工作區（免阻擋式歡迎頁、本機離線優先），提供 21 鍵自然音階即時演奏、A-B 循環練習、MIDI 主匯入與標準 `.mid` / ESP32 `song.txt` 匯出，並支援一鍵 Google 登入同步雲端曲庫與批次上傳全部 47 首內建及本機譜面。

---

## 一、系統核心架構（軟硬體雙軌整合）

### 1. 網頁端工作台（React 19 + Vite 7 + Tone.js + Firebase）
- **統一事件模型（Canonical Event Schema）**：以不可變 Canonical Runtime Events 為播放核心，支援 Slim V3.2（`3.2-ultra-slim`）、低階 `midi-file` MIDI 往返轉檔與 MusicXML / MXL 匯入（含 Zip Bomb 與 CRC32 防護），並支援完整音域高音播放。
- **頂部單列導覽 ＋ 三大分頁工作區**（切換分頁不中斷播放）：
  1. **演奏台（`PianoRoom.jsx`）**：常駐目前曲目選單與播放列、21 鍵自然音階互動琴鍵（MIDI 48–83：`z–m` / `a–j` / `q–u`）、即時 BPM／拍號／移調與 Solo / Band / Orchestra 合奏模式；練習判定 HUD（A-B 循環）、Web MIDI 外接鍵盤與我的歌單採可展開面板。
  2. **匯入匯出（`ImportExportHub.jsx`，軟硬介接樞紐）**：左欄單一拖放框主打 `.mid / .midi` 匯入（自動相容 `.json / .musicxml / .mxl`，單檔即載即聽，多檔進入本機暫存清單並可串接）；右欄直達 **匯出標準 MIDI（`.mid`）** 與專供 ESP32 SD 卡讀取的 **匯出 `song.txt`（`MIDI_NOTE,DURATION_MS,GAP_MS`）**，次要列提供 JSON 譜面與離線渲染 `TRACK01.WAV`。
  3. **雲端與編輯（`ScoreLibrary.jsx` + `ScoreEditor.jsx`）**：一鍵 Google 登入、**一鍵上傳全部本機譜面**（自動合併 47 首內建曲庫與本機暫存檔，附即時進度條、穩定 ID 去重與 200 筆曲庫上限）、個人雲端曲庫、玩家共享曲庫（`?scoreId=` 分享與取消公開）與譜面細部編輯器（3 秒 debounce 自動同步）。
- **本機離線優先與資安防護**：
  - 未登入或離線時完全不阻擋演奏、編輯、MIDI 匯入與 MIDI／ESP32 `song.txt` 匯出，且無紅色報錯遮罩。
  - 雲端寫入前自動執行 `firestore.rules` 欄位邊界清洗與壓縮 JSON 序列化；參考連結強制 `http:` / `https:` 白名單防 XSS；超過 500 KB 之公開大譜面隔離存放於獨立公開 Storage 路徑。

### 2. 硬體端播放器（ESP32 DevKit + PAM8403 雙喇叭 + 實體三鍵）
- **主力方案（v4.1 PAM8403 實體三鍵脫機版）**：`外接硬體資訊/06_universe_rhythm_pam8403_all_in_one/06_universe_rhythm_pam8403_all_in_one.ino`
  - **實測進度（2026-12-05）**：PAM8403 雙喇叭已成功發聲且雜音輕微，實機驗證 MicroSD `.txt` 播歌流程；v4.1 修復序列埠換行符 `\r`/`\n` 誤中斷 Bug，中間「播放／暫停鍵（`GPIO 33`）」已運作，左右兩顆切歌鍵待改接 `GPIO 13` / `GPIO 4` 完善；極高音段受限於 8-bit DAC 與小喇叭硬體音域（同曲於網頁端可完整輸出）。
  - **PAM8403 功放模組**：`power+` ➔ `5V (VIN)`、`power-` ➔ `GND`、`in L` ➔ `GPIO 25`、`in G` ➔ `GND`、`in R` ➔ `GPIO 26`（`lout-` 與 `rout-` 各自獨立接 4Ω 3W 雙喇叭，嚴禁接地）。
  - **SSD1306 OLED（0.96 吋 I2C）**：`VCC` ➔ `3V3`、`GND` ➔ `GND`、`SDA` ➔ `GPIO 21`、`SCL` ➔ `GPIO 32`。
  - **MicroSD 讀卡模組（VSPI）**：`VCC` ➔ `5V`、`GND` ➔ `GND`、`CS` ➔ `GPIO 5`、`SCK` ➔ `GPIO 18`、`MISO` ➔ `GPIO 19`、`MOSI` ➔ `GPIO 23`。
  - **實體三鍵控制（`INPUT_PULLUP`，另一腳皆接 `GND`）**：播放／暫停 `GPIO 33`（已運作）、上一首 `GPIO 16`（可改 `13`）、下一首 `GPIO 17`（可改 `4`）。
- **對照實驗（MAX98357A I2S）**：`外接硬體資訊/放大器/max98/MAX98357A.ino`（實測無聲，留存作為實驗對照紀錄，主力定案採用 PAM8403）。

---

## 二、本機開發、測試與部署

### 1. 環境變數設定
複製 `.env.example` 為 `.env.local`，並填入你的 Firebase 專案組態（嚴禁將 `.env` 或 `.env.local` 提交至 Git；所有金鑰與 Token 請替換「這裡貼你的金鑰」）：

```env
VITE_FIREBASE_CONFIG={"apiKey":"這裡貼你的金鑰","authDomain":"guilty-corn.firebaseapp.com","projectId":"guilty-corn","storageBucket":"guilty-corn.firebasestorage.app","messagingSenderId":"這裡貼你的金鑰","appId":"這裡貼你的金鑰"}
VITE_APP_ID=universe-rhythm-recorder
VITE_FIREBASE_APPCHECK_SITE_KEY=這裡貼你的金鑰
```

> 亦可改用拆開欄位（`VITE_FIREBASE_API_KEY`、`VITE_FIREBASE_AUTH_DOMAIN`、`VITE_FIREBASE_PROJECT_ID`、`VITE_FIREBASE_STORAGE_BUCKET`、`VITE_FIREBASE_MESSAGING_SENDER_ID`、`VITE_FIREBASE_APP_ID`）或由 AI Studio 自動佈建之 `firebase-applet-config.json`；未填寫時自動進入本機離線模式。

### 2. 常用指令（Windows PowerShell 建議使用 `npm.cmd`）

```powershell
# 安裝依賴
npm.cmd ci

# 啟動本機開發伺服器（預設埠號 3000）
npm.cmd run dev

# 執行靜態檢查（ESLint）與全部 97 項單元測試
npm.cmd run lint

# 建置 Firebase Hosting (dist-fb) 與 GitHub Pages (dist-gh)
npm.cmd run build:firebase
npm.cmd run build:pages

# 部署至 Firebase 正式端
npx firebase deploy --only firestore:rules,firestore:indexes,hosting --project guilty-corn
```

### 3. 目錄與文件索引
- **工作交接與檔案對照表**：`專案記憶/工作接續記憶.md`（即 `交接.md`）
- **專案記憶總索引（10 份主題記憶）**：`專案記憶/00_專案記憶索引.md`
- **外接硬體與 ESP32 韌體索引**：`外接硬體資訊/00_外接硬體資訊索引.md`
- **正式資料規格與遷移手冊**：`docs/score-schema-and-migration.md`
- **公開發布治理檢查清單**：`docs/RELEASE_POLICY_CHECKLIST.md`
