# 04｜Firebase 雲端曲庫、離線優先與資安規則

最後更新：2026-12-12

本檔記錄雲端帳號驗證、Firestore／Storage 資料結構、大譜面隔離、離線同步與帳號刪除保護的內部實作。

---

## 一、設計原則：本機離線優先 ＋ 純 Google 登入

- **不強制登入**：未登入或無 Firebase 組態時自動進入本機模式，演奏、即時錄製、匯入（含 `.txt` 雙格式）與匯出全部正常運作，不彈出阻擋式錯誤遮罩。
- **移除匿名登入**：雲端寫入一律透過一鍵 Google 登入（`signInWithPopup`／帳號連結流程），避免匿名帳號資料孤兒。
- **組態驗證（`src/config/appConfig.js`）**：自動拒絕佔位符金鑰（如 `YOUR_API_KEY` 或「這裡貼你的金鑰」），確認有效組態才初始化 Firebase。

---

## 二、資料架構與 500 KB 大譜面隔離

### 1. Firestore 集合結構（`firestore.rules` 鎖定 `appId`）
- **個人曲庫**：`artifacts/{appId}/users/{uid}/scores/{scoreId}` 與摘要文件 `scoreSummaries/{scoreId}`，寫入時以 `writeBatch` 原子提交，避免列表摘要與主檔不同步。
- **公開分享曲庫**：`artifacts/{appId}/public/data/scores/{scoreId}`，支援 `?scoreId=` 直接讀取，並以每使用者唯一 ledger 文件防止公開複製計數被灌水。
- **列表載入上限**：個人與公開曲庫查詢上限固定為 `SCORE_LIST_LIMIT = 200`（`src/services/firebase.js`）。

### 2. Firebase Storage 大譜面與權限隔離（`storage.rules`）
- 超過 Firestore 單筆大小門檻（約 500 KB）的譜面會將壓縮 JSON 寫入版本化 Storage 路徑（`score-v{n}.json`），提交成功後才刪除舊版檔案，失敗時自動回滾保留舊檔。
- **公開／私密隔離**：公開分享大譜面時會建立獨立的公開 Storage 副本；取消公開（`unpublishScore`）時僅撤銷公開副本，不影響作者的私密存檔與權杖。
- **下載安全檢查**：`fetchStoredScoreRawText` 與 `isAllowedStorageDownloadUrl` 嚴格限制來源網域白名單與最大載入位元組，防範 SSRF／惡意超大載荷。

---

## 三、雲端曲庫前端操作機制

- **自動同步與快取**：啟用 Firestore Persistent Local Cache，曲目編輯透過 3 秒 Debounce 節流同步，降低寫入次數。
- **一鍵批次上傳全部本機譜面**：整合內建 47 首與本機匯入曲目，以穩定 ID 去重（已存在自動略過），寫入前清洗所有欄位邊界並回報即時進度（`completed / total / uploaded / skipped / failed`）。
- **前端即時標題搜尋（`ScoreLibrary.jsx`）**：於已載入的清單（上限 200 筆）執行即時純前端過濾，附清除鈕與符合數提示，**不增加任何 Firestore 查詢或索引需求**。

---

## 四、高風險操作保護（交易帳本與重試）

- **帳號遷移與刪除（`deleteUserAccountAndData`）**：
  1. Preflight 階段先驗證 UID 一致性、近期登入狀態與完整列舉清單，未通過前零破壞性寫入。
  2. Firestore 批次刪除自動分塊（低於單批 500 操作上限），避免 N+1 `getDoc` 讀取。
  3. 若 Storage 刪除部分失敗，會記錄至 ledger 並進入 `storage_cleanup_pending`，保留 Auth 讓使用者可安全重試至完全清空後才刪除 Auth 帳號。
  4. 同一 UID 併發觸發刪除會立即被鎖定阻擋。
