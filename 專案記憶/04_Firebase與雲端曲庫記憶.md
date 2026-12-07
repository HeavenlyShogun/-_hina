# Firebase 與雲端曲庫記憶

最後更新：2026-12-05

本檔記錄 Firebase 專案設定、純 Google 登入、本機離線優先策略、Firestore 規則與批次上傳全部本機譜面之設計。所有範例金鑰與 Token 統一以「這裡貼你的金鑰」標示。

---

## Firebase 專案與部署環境

- **正式 Hosting 專案（原有正式端）**：`guilty-corn`（Production：`https://guilty-corn.web.app`，公開建置目錄 `dist-fb`）。
- **AI Studio 預覽環境佈建後端（2026-12-05 新增）**：由 AI Studio 官方流程自動佈建 Firestore 與 Auth，設定檔寫入 `firebase-applet-config.json`（含 `firestoreDatabaseId` 命名資料庫設定），`firestore.rules` 已完成同步部署。
- **組態讀取優先序（`src/config/appConfig.js`）**：
  1. 環境變數 `VITE_FIREBASE_CONFIG` / `VITE_PUBLIC_FIREBASE_CONFIG`（單行 JSON）
  2. 拆開環境變數（`VITE_FIREBASE_API_KEY`、`VITE_FIREBASE_AUTH_DOMAIN`、`VITE_FIREBASE_PROJECT_ID`、`VITE_FIREBASE_STORAGE_BUCKET`、`VITE_FIREBASE_MESSAGING_SENDER_ID`、`VITE_FIREBASE_APP_ID`）
  3. 專案根目錄 `firebase-applet-config.json`（AI Studio 佈建產出）
  - 內建中英文佔位符偵測（含 `YOUR_API_KEY`、「這裡貼你的金鑰」等）；偵測到無效設定時自動安全降級至本機離線模式。

---

## 作業位置

- Firebase 設定解析：`src/config/appConfig.js`
- Auth / Firestore / Storage 服務：`src/services/firebase.js`
- 雲端曲庫 Hook（含批次上傳與進度）：`src/hooks/useCloudScores.js`
- 雲端曲庫 UI（分頁三）：`src/components/ScoreLibrary.jsx`
- 匯入匯出同步入口（分頁二）：`src/components/ImportExportHub.jsx`
- 頂部一鍵登入按鈕：`src/components/AppHeader.jsx`
- 編輯器雲端存檔與分享：`src/components/SheetDisplay.jsx`、`src/components/ScoreEditor.jsx`
- 安全規則與索引：`firestore.rules`、`storage.rules`、`firestore.indexes.json`、`firebase.json`
- 規則與可靠性測試：`tests/firebase-rules.test.js`、`tests/firebase-rules.emulator.test.js`、`tests/mxl-archive-safety.test.js`、`tests/release-readiness.test.js`

---

## 本機離線優先 ＋ 純 Google 登入流程

1. **零阻礙本機優先**：開啟網頁直接進入工作區；未登入、離線或尚未設定有效 Firebase 時，絕不顯示紅色警告條或半透明遮罩，所有 21 鍵演奏、MIDI 匯入、標準 MIDI 匯出與 ESP32 `song.txt` 匯出皆可正常執行。
2. **一鍵 Google 登入**：取消原本容易在全新專案失敗的自動匿名登入流程，改由頂部列或「雲端與編輯」面板點擊「Google 登入」透過 `signInWithPopup(auth, googleProvider)` 完成驗證。
3. **持久化離線快取**：Firestore 支援命名資料庫並以 `initializeFirestore(app, { localCache: persistentLocalCache() }, firestoreDatabaseId)` 啟用 IndexedDB 快取，瀏覽器不支援時自動回退 `getFirestore`。
4. **自動同步**：登入後 `App.jsx` 維持 3 秒 debounce 監聽目前譜面與節奏／調性設定變更，自動呼叫 `saveCloudScore()` 同步至個人曲庫。

---

## Firestore 資料路徑與儲存上限

- 個人完整譜面：`artifacts/{appId}/users/{uid}/scores/{scoreId}`
- 個人譜面摘要：`artifacts/{appId}/users/{uid}/scoreSummaries/{scoreId}`
- 公開分享譜面：`artifacts/{appId}/publicScores/{publicId}`
- 公開分享摘要：`artifacts/{appId}/publicScoreSummaries/{publicId}`
- 預設 `appId`：`universe-rhythm-recorder`（白名單僅放行 `universe-rhythm-recorder` 與 `hina-test`）。
- **列表讀取上限 (`SCORE_LIST_LIMIT`)**：已由 `40` 調高至 **`200`**，確保 47 首內建曲目與使用者自訂譜面全部完整顯示於「我的樂譜」。

---

## 一鍵上傳全部本機譜面設計（2026-12-05 新增）

- **涵蓋範圍**：自動彙整 47 首內建 Slim JSON（`useScoreLibraryList`）＋ 使用者於「匯入匯出」分頁暫存的本機轉檔譜面（`pendingConvertedScores`）。
- **觸發入口**：
  - 「雲端與編輯」分頁（`ScoreLibrary.jsx`）頂部「上傳全部本機譜面（N 首）」按鈕與進度條。
  - 「匯入匯出」分頁（`ImportExportHub.jsx`）本機暫存清單列之「上傳全部本機譜面（N 首）」按鈕與進度條。
- **核心防呆與穩定機制**：
  1. **自動登入接續**：若點擊時尚未登入，會自動呼叫 `signInGoogle()`，完成 Google 登入後無縫開始上傳。
  2. **規則欄位邊界清洗 (`createScoreDocumentData`)**：寫入前自動將所有數值欄位安全 clamp 至 `firestore.rules` 允許區間（包含將 `charResolution` clamp 至 `1..64`，解決 Manifest 帶入 `480` PPQ 導致 `permission-denied` 的問題），並清除 `undefined` 欄位。
  3. **壓縮 JSON 序列化 (`compactJsonRawText`)**：JSON 譜面改以無縮排 `JSON.stringify()` 寫入，避免 2 空格縮排將 212 KB 的 `yoru-ni-kakeru-slim.json` 膨脹至超過 1 MB 上限；全部 47 首皆壓低於 500 KB Storage 門檻內，直接寫入 Firestore。
  4. **穩定 ID 去重與併發控流**：依 `entry.id || entry.slug || entry.title` 產生穩定文件 ID，預設略過雲端已存在曲目避免重複寫入，以併發數 `3` 按需載入並即時更新 `uploadProgress`（已完成數、總數、目前曲名、成功／略過／失敗統計）。

---

## 安全規則與資料隔離

- **App ID 鎖定與 XSS 防護**：`firestore.rules` 與 `storage.rules` 鎖定 `allowedAppId(appId)`，並強制 `references[].url` 僅允許 `http:` / `https:` 協定（≤ 2048 字元）。
- **大型公開譜面 Storage 隔離**：超過 500 KB 之譜面公開時寫入獨立路徑 `artifacts/{appId}/publicScores/{publicScoreId}/{fileName}`，不外洩私人下載 Token，取消公開（`unpublishScore`）時同步移除公開複本。
- **安全帳號刪除**：`deleteUserAccountAndData()` 先確認近期驗證並完整列舉曲庫後，才分批刪除個人譜面、`migrations/*`、Storage 物件與 Auth 帳號。

---

## 環境變數範本

```env
VITE_FIREBASE_CONFIG={"apiKey":"這裡貼你的金鑰","authDomain":"guilty-corn.firebaseapp.com","projectId":"guilty-corn","storageBucket":"guilty-corn.firebasestorage.app","messagingSenderId":"這裡貼你的金鑰","appId":"這裡貼你的金鑰"}
VITE_APP_ID=universe-rhythm-recorder
VITE_FIREBASE_APPCHECK_SITE_KEY=這裡貼你的金鑰
```

---

## 除錯入口

- Google 登入視窗被攔截或網域未授權：檢查 Firebase Console → Authentication → Authorized domains。
- 寫入回報 `permission-denied`：檢查 `createScoreDocumentData()` 欄位範圍與 `firestore.rules`（特別是 `charResolution`、`bpm`、`references`）。
- 列表未顯示全部上傳譜面：確認 `SCORE_LIST_LIMIT` 為 `200` 且已登入對應 Google 帳號。
- 離線模式下出現錯誤提示：確認 `useCloudScores.js` 與 `ScoreLibrary.jsx` 維持靜默離線降級策略。
