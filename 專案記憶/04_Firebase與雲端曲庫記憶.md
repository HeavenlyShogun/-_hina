# Firebase 與雲端曲庫記憶

最後更新：2026-12-05

本檔記錄 Firebase 設定、Auth、Firestore 曲庫、分享連結、離線快取、自動同步與上傳限制。

## Firebase 專案資訊

- Firebase project：`guilty-corn`
- Firebase Hosting public dir：`dist-fb`
- Firebase Console：`https://console.firebase.google.com/project/guilty-corn/overview`
- Staging URL：`https://guilty-corn--staging-7f63ubtj.web.app`
- Production URL：`https://guilty-corn.web.app`

## 作業位置

- Firebase config 讀取：`src/config/appConfig.js`
- Firebase context/Auth/Firestore：`src/services/firebase.js`
- 雲端曲庫 hook：`src/hooks/useCloudScores.js`
- 雲端曲庫 UI：`src/components/ScoreLibrary.jsx`
- 編輯器雲端操作 UI：`src/components/SheetDisplay.jsx`
- 轉檔後待上傳 UI：`src/components/ScoreConverter.jsx`
- Firebase rules：`firestore.rules`
- Storage rules：`storage.rules`
- Hosting 設定：`firebase.json`
- Emulator 測試：`tests/firebase-rules.emulator.test.js`
- 靜態規則回歸：`tests/firebase-rules.test.js`
- 本機環境範例：`.env.example`

## 環境變數

可使用單一 JSON：

- `VITE_FIREBASE_CONFIG`
- `VITE_PUBLIC_FIREBASE_CONFIG`

或使用拆開欄位：

- `VITE_FIREBASE_API_KEY`
- `VITE_FIREBASE_AUTH_DOMAIN`
- `VITE_FIREBASE_PROJECT_ID`
- `VITE_FIREBASE_STORAGE_BUCKET`
- `VITE_FIREBASE_MESSAGING_SENDER_ID`
- `VITE_FIREBASE_APP_ID`

## Firestore 資料路徑

- 完整譜面：`artifacts/{appId}/users/{uid}/scores/{scoreId}`
- 摘要列表：`artifacts/{appId}/users/{uid}/scoreSummaries/{scoreId}`
- 公開分享譜面：`artifacts/{appId}/publicScores/{publicId}`
- 公開分享摘要：`artifacts/{appId}/publicScoreSummaries/{publicId}`
- 預設 `appId`：`universe-rhythm-recorder`，可由 `VITE_APP_ID` 覆寫。

## 前端連線流程

1. `appConfig.js` 從 Vite env 解析 Firebase config。
2. `firebase.js` 建立 Firebase app、Auth、Firestore context。
3. Firestore 以 `initializeFirestore(app, { localCache: persistentLocalCache() })` 啟用 IndexedDB 持久化快取；若瀏覽器不支援或已有 instance，fallback 到 `getFirestore(app)`。
4. 匿名登入或初始 token 成功後，`useCloudScores.js` 才提供儲存、載入、刪除、分享、公開載入、複製公開譜面與批次上傳。
5. UI 透過 `cloudStatus`、`cloudError`、`autoSyncStatus` 顯示目前可用狀態。
6. 上傳前由 `createScoreDocumentData()` 建立完整文件，再由 `assertCloudScoreSize()` 擋下過大內容。

## 儲存策略

- `scores` 保存完整文件與可重新載入的內容。
- `scoreSummaries` 保存列表需要的 metadata，避免列表載入大型內容。
- Firestore 單筆文件需保守控制大小；目前程式以約 `850 KB` 作為安全上限。
- 大型譜面優先使用 Slim JSON；若仍過大，改以 Firebase Storage 或 Hosting 存檔，再於 Firestore 保存 URL 與 metadata。
- 內建 slim 譜面 metadata 可包含 `libraryPath` 與 `defaultMidiPath`；雲端保存時不要假設所有使用者譜面都有本機預設曲庫路徑。

## 內建曲庫 Storage

- 47 首內建 Slim JSON 來源為 `風物之琴譜/風物之譜面/slim-json/`，上傳至 `score-library/slim-json/{filename}`。
- `scripts/upload-scores-to-storage.mjs` 使用 Firebase Admin SDK 與 Application Default Credentials；先以 `npm run scores:upload:storage -- --dry-run` 驗證，再設定 `FIREBASE_STORAGE_BUCKET`、`GOOGLE_APPLICATION_CREDENTIALS` 正式上傳。
- `storage.rules` 僅允許 `score-library/slim-json/` 公開讀取，拒絕用戶端寫入。
- 2026-09-30 dry-run 驗證 47 份 Slim JSON（3,193,132 bytes）。正式上傳以 Admin SDK 驗證服務帳戶後，回報 bucket 不存在；`guilty-corn.firebasestorage.app` 與 `guilty-corn.appspot.com` 均不存在。使用者規劃稍後綁定信用卡以啟用 Cloud Storage。啟用後需確認 Console 顯示的實際 bucket 名稱，再設定 `FIREBASE_STORAGE_BUCKET` 執行 `npm run scores:upload:storage`。
- 上傳尚未成功前，不能視為 Firebase Storage 曲庫讀取已驗證；上傳後需再確認 Storage rules 與前端下載流程。
- Firebase Hosting build 於 `vite.config.js` 產出 `localPath: null` 的 manifest 並移除 `dist-fb/score-library/slim-json/`；Pages/local build 保留本機路徑。
- `scoreLibraryService.js` 先讀 CacheStorage，再以 Storage SDK `getDownloadURL()` 取得曲譜；manifest 的 `localPath` 或 `downloadUrl` 仍可供其他部署模式使用。
- 這個搬移可排除 Hosting 的 47 份曲譜靜態檔。JavaScript vendor chunks 已在 `vite.config.js` 分割；Firebase vendor 為 548.65 kB。`build.chunkSizeWarningLimit: 600` 令 build 不再顯示 chunk size 警告，但只提高警告門檻，不代表 bundle 已縮小。

## 分享與社群譜庫

- 一鍵分享由 `shareCloudScore()` 呼叫 `publishScore()`。
- 分享時會先保存私有譜面，再同步寫入 `publicScores/{publicId}` 與 `publicScoreSummaries/{publicId}`。
- 分享 URL 格式為 `https://guilty-corn.web.app/?scoreId={publicId}`；GitHub Pages preview 也會保留目前 pathname 生成對應 URL。
- App 初始化時若 URL 帶有 `scoreId`，會呼叫 `loadSharedScore()` 從公開譜庫載入該譜面。
- `ScoreLibrary.jsx` 有「我的樂譜」與「玩家共享」分頁；公開譜面可直接載入，也可用 `copyPublicScore()` 複製到自己的私有曲庫。
- 公開譜面讀取對所有人開放；建立、更新、刪除必須由 `ownerUid` 對應的登入使用者執行。

## Security Rules 與 Emulator 驗證

- 權限欄位契約為 `ownerUid`、`isPublic`、`copiedCount`、`createdAt`、`updatedAt`；Firestore Rules 的欄位驗證需跟 `firebase.js` payload 同步。
- 使用者完整譜面與摘要只有路徑擁有者可讀寫；公開文件與公開摘要允許讀取，只有擁有者可更新／刪除。
- 非擁有者只可將公開摘要 `copiedCount` 加 1 並更新 `updatedAt`，且 Batch 必須首次建立 `/copies/{uid}` ledger。Rules 檢查 `!exists(...) && existsAfter(...)`，ledger 禁止 update/delete。
- Storage 使用者譜面的 `score.json` 路徑限擁有者讀取；上傳限擁有者、JSON MIME type、非空且不超過 20 MiB。公開大譜面透過公開摘要內的 download URL 讀取。
- `npm run test:rules:emulator` 以 `@firebase/rules-unit-testing` 執行 Firestore 與 Storage 實際 Allow/Deny 測試；使用 `firebase emulators:exec --only firestore,storage --project demo-hina-ci "npm run test:rules:emulator"` 啟動。CI 以 Temurin Java 21 執行；無 Java 的本機只能跑 `npm run test:unit` 靜態測試。

## 自動同步

- `App.jsx` 使用 3 秒 debounce 監聽目前譜面 snapshot、BPM、拍號、音色、調性、固定音高與參考資料。
- 停止操作後自動呼叫 `saveCloudScore()` 寫入 Firestore。
- UI 顯示「雲端同步排程中 / 雲端同步中 / 雲端已同步 / 雲端同步失敗」。
- 載入雲端或分享譜面後會重設 autosave signature，避免剛載入就立刻重寫同一份內容。

## 與 GitHub / Hosting 的分工

- Firebase Hosting 是正式 web app 發佈目標之一，輸出目錄為 `dist-fb`，base path 是 `/`。
- GitHub Pages 只負責 Pages 發佈，輸出目錄為 `dist-gh`，base path 是 `/-_hina/`。
- Firestore 資料路徑不應依部署平台改變；若平台差異造成讀寫錯誤，先檢查 env 與 appId，而不是改資料 schema。

## 除錯入口

- 無法初始化：檢查 `getFirebaseConfigError()` 與 `.env` 欄位。
- Auth 失敗：檢查 anonymous auth 是否啟用，或 `VITE_INITIAL_AUTH_TOKEN` 是否有效。
- 曲庫列表空白：檢查 `useCloudScores.js` 的 `cloudStatus`、`cloudError` 與 Firestore rules。
- 分享連結失敗：檢查 `publicScores` / `publicScoreSummaries` rules、`ownerUid`、`isPublic` 與 `publicId`。
- 離線同步異常：檢查 Firestore persistent local cache 是否 fallback、瀏覽器 IndexedDB 是否可用。
- 公共譜庫空白：檢查 `subscribeToPublicScores()`、`sharedAt` orderBy 與 rules 的公開讀取條件。
- 上傳失敗：檢查文件大小、`createScoreDocumentData()`、`assertCloudScoreSize()`。
- 部署後 Firebase 初始化失敗：檢查建置目標是否混用 Pages/Firebase base path，以及環境變數是否進入該 build。
## 2026-11-19 ～ 2026-12-05 後端資料庫進度與調整紀錄

### 1. 安全規則與 Storage 隔離（已實作並通過靜態與可靠性測試）
- **App ID 鎖定**：`firestore.rules` 與 `storage.rules` 皆新增 `allowedAppId(appId)`，僅放行 `['universe-rhythm-recorder', 'hina-test']`。
- **儲存型 XSS 防護**：`firestore.rules` 新增 `validReferenceItem()` 與 `validReferences()`（0～7 索引展開，符合 CEL 規範），於資料庫寫入層攔截 `javascript:`、`data:`、`vbscript:` 等不安全連結協定；前端 `src/utils/scoreDocument.js` 同步以 `sanitizeReferenceUrl()` 強制白名單 `http:`/`https:`。
- **大型公開譜面 Storage 隔離**：`storage.rules` 與 `src/services/firebase.js` 新增獨立公開路徑 `artifacts/{appId}/publicScores/{publicScoreId}/{fileName}`（公開唯讀、僅擁有者 UID 前綴可寫入／刪除），超過 500 KB 之譜面公開時另存獨立公開複本，杜絕私人 Storage Token 外洩。
- **取消公開與批次刪除優化**：補齊 `unpublishScore()`（前端 UI 見 `ScoreLibrary.jsx`）、消除 `deleteScoresInBatches()` N+1 查詢、帳號刪除時同步清理 `users/{uid}/migrations/*`，並移除舊測試白名單 `storage.example`。

### 2. 索引、Hosting 與 Spark 免費方案策略
- **Firestore 複合索引**（`firestore.indexes.json`）：已定義 `publicScoreSummaries`（`isPublic ASC` + `sharedAt DESC`）。
- **Windows Node 22 部署修復**（`firebase.json`）：2026-12-05 已將 `hosting.predeploy` 由 `"npm run build:firebase"` 改為 `"node scripts/build-firebase-hosting.mjs"`，同時完整保留 P1 安全標頭（含 `gstatic.com` 的 CSP、COOP、Permissions-Policy 與分層 `Cache-Control`）。
- **47 首內建曲庫保底**：Spark 免費方案下無須開啟付費 Storage 即可運作，`dist-fb` 預設保留 47 首 Slim JSON 靜態檔，雲端讀取失敗時由 `scoreLibraryService.js` 自動回退至 `localPath`。

### 3. 待本機／控制台完成之最後上線動作
1. 執行 `npx firebase deploy --only firestore:rules,firestore:indexes,storage,hosting --project guilty-corn` 同步最新版規則、索引與 Hosting（若 Spark 方案未開通 Storage，可改跑 `--only firestore:rules,firestore:indexes,hosting`）。
2. 於 Google Cloud Console 為 Web API Key 設定 HTTP 參照網址白名單（`https://guilty-corn.web.app/*`、`https://heavenlyshogun.github.io/*`）。
3. 於 Firebase Console 確認 Authentication 授權網域與 App Check（reCAPTCHA v3）狀態。
