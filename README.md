# Universe Rhythm Recorder (`_hina`)

這是一個使用 React + Vite 打造的音樂與節奏樂譜播放系統。專案核心著重於將 MIDI、MusicXML 等樂譜轉換為統一的事件資料（Slim JSON），並交由播放控制器處理。系統同時支援 Firebase 雲端曲庫同步、GitHub Pages 自動部署，以及實體硬體控制器的介接規劃。

## 核心架構與資料流

專案自 v1.1 起進行了核心資料模型的收斂與重構：

* **統一事件模型 (Canonical Event Schema)**：樂譜資料全面統一為 `tick`, `durationTicks`, `k`, `v`, `noteName`, `frequency`, `trackId`。
* **播放器重構**：`playbackController` 僅讀取正規化後的 canonical events，不再依賴 `startTick`, `pitch`, `velocity`, `key` 等舊版備用欄位。
* **新 MIDI 匯入**：`midiToSlim.js` 以 `midi-file` 解析原始軌道與事件順序，輸出 Slim V3.2；MusicXML / MXL 也轉成 Slim payload。
* **舊資料相容**：既有 V2/V3 曲譜仍可讀取，並經 `score.js` 正規化為 canonical runtime events。
* **Slim 往返**：`scoreToMidi.js` 以原始 `sourceTrackIndex` 合併軌道，保留同 tick 的 program change / note 順序；不含新 metadata 的舊 Slim 繼續走 legacy 匯出路徑。
* **Slim 軌道契約**：前五欄維持 `[name, channel, instrumentName, programNumber, instrumentFamily]`，後續欄位為 `sourceTrackIndex`、`programChanges`；音符資料保留原始 note-on/off order；真正空白軌道（無音符且無 Program Change）保留 `programNumber = null` 與 `programChanges = []`，不注入偽造的 Program Change。
* **正式資料契約 (`src/utils/scoreSchema.js`)**：定義 Slim V3.2 (`3.2-ultra-slim`)、編輯器格式 (`2.0`) 與執行期事件 (`1.0-canonical-events`) 的欄位規格、驗證器與舊版升級轉換規則（詳見 `docs/score-schema-and-migration.md`）。
* **播放生命週期與排程配置**：播放控制器採用預設低延遲排程 Profile（`lookaheadIntervalMs: 40ms`、`scheduleAheadSec: 0.18s`、`playStartDelaySec: 0.06s`），並提供 `conservative` Profile（`25ms / 0.12s / 0.30s`）供 A/B 比較測試。
* **Firebase 交易與資料安全**：
  * **版本化不可變 Storage 路徑與公開複本隔離**：超過 500 KB 的大型曲譜私人檔保存於 `artifacts/{appId}/users/{uid}/scores/{scoreId}/score-{versionToken}.json`；公開發布時另行寫入獨立公開路徑 `artifacts/{appId}/publicScores/{publicScoreId}/score-{versionToken}.json`，不外洩私人下載 Token，取消公開或刪除時同步撤銷公開檔並保留私人檔；寫入失敗僅回滾新檔。
  * **參考連結 XSS 防護與全域容錯**：前後端與 `firestore.rules` 均強制 `reference.url` 僅允許 `http:` / `https:` 協定（≤ 2048 字元），外部連結補齊 `rel="noopener noreferrer"`；應用程式外層由 `ErrorBoundary` 保護，避免單一元件例外造成白畫面。
  * **首次公開與更新時間戳**：私人譜面首次發布為公開譜面時，私人紀錄保留原始 `createdAt`，新建公開文件則寫入當下 `serverTimestamp()` 以符合 `firestore.rules` 驗證。
  * **帳號綁定與遷移紀錄 (`migrations/{migrationId}`)**：支援匿名帳號無縫綁定 Google 帳號（保留原 UID）；若 Google 帳號已存在則建立包含 `pending / in_progress / completed / failed` 狀態的遷移帳本，並同步轉移公開譜面所有權。若讀取匿名曲庫失敗則立即中止切換以防止資料遺失。
  * **安全帳號刪除順序**：先驗證近期登入狀態（必要時透過 `reauthenticateWithPopup` 重新驗證）並確認完整取得待刪曲庫清單後，才執行分批雲端清除（含 `migrations/*` 與公開／私人 Storage 物件）與刪除 Auth 帳號。

## 目錄與文件索引

* **開發者與系統架構**：本文件 (`README.md`)、`專案記憶/01_目前系統總覽.md`
* **正式資料規格與遷移手冊**：`docs/score-schema-and-migration.md`
* **雲端儲存正式環境設定**：`docs/firebase-storage-production.md`
* **公開發布法務與治理檢查清單**：`docs/RELEASE_POLICY_CHECKLIST.md`
* **樂譜素材工作區 (`風物之琴譜/`)**：
  * `縮小版可匯入譜面/slim-json/`：網站可直接讀取的高效壓縮 Slim JSON。
  * `縮小版可匯入譜面/midi/`：轉檔來源 MIDI。
* **外接硬體工作區 (`外接硬體資訊/`)**：支援 Web MIDI API 外接鍵盤即時輸入 (`src/utils/midiInputHandler.js`)；Hina Lyre 實體硬體規劃見 `外接硬體資訊/硬體計畫資訊.md`。

---

## 本機開發指南

**安裝與啟動開發伺服器**

```bash
# 使用 package-lock.json 進行可重現安裝
npm ci

# 啟動開發伺服器（預設埠號 3000）
npm run dev

# 允許區網內其他裝置連線同步檢視
npm run dev:host
```

### 環境變數 (`.env`)

請複製 `.env.example` 建立 `.env` 檔案並填入對應數值（切勿將 `.env` 或 `.env.local` 納入 Git 版本控制）：

| 變數名稱 | 說明 |
| --- | --- |
| `VITE_APP_ID` | 應用程式 ID，預設為 `universe-rhythm-recorder` |
| `VITE_FIREBASE_CONFIG` | Firebase 專案設定（單行 JSON 字串，須包含 `apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId`, `appId` 全部六個有效欄位；範例請填「這裡貼你的金鑰」，亦可改用下方獨立欄位） |
| `VITE_FIREBASE_API_KEY` | Firebase Web API Key（當未設定 `VITE_FIREBASE_CONFIG` 時使用，值為「這裡貼你的金鑰」） |
| `VITE_FIREBASE_AUTH_DOMAIN` | Firebase Auth 網域 |
| `VITE_FIREBASE_PROJECT_ID` | Firebase Project ID |
| `VITE_FIREBASE_STORAGE_BUCKET` | Firebase Storage Bucket |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Firebase Messaging Sender ID |
| `VITE_FIREBASE_APP_ID` | Firebase Web App ID |
| `VITE_FIREBASE_APPCHECK_SITE_KEY` | 選填，Firebase App Check reCAPTCHA v3 Site Key（值為「這裡貼你的金鑰」） |
| `VITE_CUSTOM_DOMAIN` | 選填，自訂網域（設定後部署 GitHub Pages 時會自動產生 CNAME 並改用 `/` base path） |
| `VITE_SITE_ORIGIN` | 選填，正式站點絕對來源網址（用於壓印 OpenGraph / Twitter 預覽圖網址） |
| `VITE_PUBLIC_BASE` | 選填，覆寫建置的 public base path |
| `VITE_GITHUB_PAGES_REPO` | 選填，GitHub Pages repo 名稱，預設 `-_hina` |
| `VITE_USE_STORAGE_SCORE_LIBRARY` | 選填，設為 `true` 時 Firebase build 會將曲庫外部化至 Firebase Storage |
| `VITE_SOUNDFONT_BASE_URL` | 選填，自訂 SoundFont 音源鏡像來源（若非預設來源需同步放行於 `firebase.json` CSP `connect-src` / `media-src`） |
| `VITE_TONE_SAMPLES_BASE_URL` | 選填，自訂 Tone 取樣鏡像來源（若非預設來源需同步放行於 `firebase.json` CSP `connect-src` / `media-src`） |
| `VITE_DEV_HOST` | 開發環境 Host，預設為 `0.0.0.0` |
| `VITE_DEV_PORT` | 開發環境 Port，預設為 `3000` |
| `VITE_STRICT_PORT` | 設為 `true` 時埠號被佔用直接中止而非遞增（預設 `false`） |
| `VITE_HMR_CLIENT_PORT` | 選填，熱更新 Client Port 指定 |
| `VITE_USE_POLLING` | 設為 `true` 開啟輪詢偵測檔案變更（預設 `false`） |

**本機離線模式 vs 雲端功能說明：**
- **無需 Firebase 即可完整使用**：內建 47 首曲庫載入與播放、21 鍵風物之詩琴即時彈奏、A-B 段落循環與跟彈計分、MIDI / MusicXML / MXL 匯入與匯出、WAV 離線算圖、ESP32 `song.txt` 匯出、Web MIDI 外接鍵盤。
- **需完整有效 Firebase 設定方可使用**：匿名 / Google 帳號登入、個人雲端曲庫儲存與同步、公開譜面分享與複製、雲端帳號資料刪除。若 Firebase 欄位留空或為範例預設值，系統會自動降級至本機離線模式且不阻擋上述本機功能。

*註：舊版 `VITE_INITIAL_AUTH_TOKEN` 已停用並自前端設定移除，避免將固定長期憑證打包進公開前端資源。*

---

## 測試與 CI 發布閘門

CI (`ci.yml`) 與部署工作流程 (`deploy.yml`) 均將測試設為強制發布閘門 (Release Gate)：

```bash
# 1. 執行靜態檢查（ESLint）與 97 項單元測試（MIDI/Slim 往返、Schema 契約、MXL 防護、XSS 過濾、Firebase 公開隔離與遷移、SW 策略、播放引擎穩定性）
npm run lint

# 2. 執行 Firebase Firestore & Storage Emulator 安全規則驗證（需安裝 Java 21）
npx firebase emulators:exec --only firestore,storage --project demo-hina-ci "npm run test:rules:emulator"

# 3. 驗證雙平台正式建置（自動壓印 SW 版本雜湊與 PNG 資產）
npm run build
npm run build:pages

# 4. 執行 Playwright E2E Smoke Tests（7 項）
npx playwright install chromium
npm run test:e2e
```

---

## 部署與網域設定

本專案支援 GitHub Pages 與 Firebase Hosting 雙平台部署。

### 部署指令

```bash
npm run build:pages    # 建置 GitHub Pages 版本 (base path: /-_hina/)
npm run build:firebase # 建置 Firebase Hosting 版本 (base path: /)
npm run preview:pages  # 本機預覽 GitHub Pages 建置結果
```

### GitHub Actions 設定

1. **Repository Variables**：
   * `VITE_APP_ID`（預設 `universe-rhythm-recorder`）
   * `VITE_FIREBASE_APPCHECK_SITE_KEY`（選填，啟用 reCAPTCHA v3 App Check，值填「這裡貼你的金鑰」）
   * `VITE_CUSTOM_DOMAIN`（選填，設定自訂網域）
2. **Repository Secrets**：
   * `VITE_FIREBASE_CONFIG`（Firebase Web 設定 JSON，值填「這裡貼你的金鑰」）

