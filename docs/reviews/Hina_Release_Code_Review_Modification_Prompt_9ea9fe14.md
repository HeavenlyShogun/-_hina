# Hina 正式發布前全面程式碼修訂 Prompt
## Release Readiness Remediation Prompt — Universe Rhythm Recorder v1.1.0

> **目標倉庫**：`HeavenlyShogun/-_hina`  
> **主要分支**：`main`  
> **本次審查基準 HEAD**：`aea21ff4078a5c1f2d03d783fc8bed1469db4e79`（2026-11-18）  
> **任務類型**：正式發布前的修訂、測試補強與發布閘門修復  
> **操作限制**：可修改程式碼與測試，但未經使用者明確授權，不得 commit、push、建立 Release、部署正式站或修改 Firebase Production 資料。

---

# 0. 任務總目標

請將 Hina 視為一個即將交付給真實使用者的產品，而不是只需要通過建置的展示型專案。請依據以下審查結果，直接檢查目前倉庫、修正仍存在的問題、補上測試並執行驗收。

本次核心目標：

1. 修復目前 GitHub Actions 中 E2E 測試失敗的問題，並讓 E2E 成為部署的必要閘門。
2. 修正 MIDI Channel 9／10 判斷混亂，避免錯誤刪除正常音符聲部。
3. 強化 Firebase 帳號刪除、Storage 清理與匿名帳號遷移的一致性，避免資料已刪除但帳號或雲端物件處於不完整狀態。
4. 修正 A-B 段落循環的非同步 Seek 重入風險。
5. 檢查 PWA 快取策略、Firebase 設定驗證、正式環境設定與公開資源。
6. 補齊必要測試、環境文件與發布檢查，使測試結果能代表實際產品行為。

Hina 的主要產品價值仍是：

`MIDI / MusicXML / MXL / Slim JSON` → `Canonical Score Model` → `播放、譜面顯示、練習、匯出與雲端曲庫`

**不要為了讓測試通過而刪除功能、繞過歡迎頁、降低驗收標準，或將失敗測試改成不具意義的斷言。** 本次不是全面重構，不要順手重寫 Audio Engine、整個 `App.jsx` 或曲庫架構。

# 1. 已知基準與 CI 狀態

以下資訊來自對 GitHub `main` 的實際檢查。開始修改前請重新確認目前 HEAD 與工作區；若已修復，請勿重複修改。

## 1.1 最新 GitHub Actions 結果

- 最新提交：`aea21ff4078a5c1f2d03d783fc8bed1469db4e79`（2026-11-18）
- CI Run `44224680309`：<https://github.com/HeavenlyShogun/-_hina/actions/runs/44224680309>，結果 **Failure**
- GitHub Pages 部署 Run `44224680400`：<https://github.com/HeavenlyShogun/-_hina/actions/runs/44224680400>，結果 **Success**

CI 各步驟結果：

| 階段 | 結果 |
|---|---|
| `npm ci` | 通過 |
| `npm run test:unit` | 通過 |
| Firebase Firestore／Storage Emulator Rules 測試 | 通過 |
| Firebase Hosting 建置 | 通過 |
| GitHub Pages 建置 | 通過 |
| Playwright Chromium E2E | 失敗 |

Playwright 共執行 7 項，**6 項失敗、1 項通過**。失敗訊息包含 `#lyre-keyboard`、`獨奏 Solo`、`Next`、`#playlist-manager` 找不到，以及工作區區塊順序取得空陣列。失敗集中在 `tests/e2e/audio-playback.spec.js` 與 `tests/e2e/rhythm-controls.spec.js`。

## 1.2 E2E 失敗的初步判讀

目前 `src/App.jsx` 已有 WelcomeGate：初始畫面是歡迎頁，使用者點擊「進入音樂宇宙」後才會 render `AppContent`、琴鍵、播放清單與工作台元件。

`tests/e2e/welcome-entry.spec.js` 是唯一成功的測試；它會先點擊「進入音樂宇宙」，再確認工作台出現。其他工作台測試卻直接 `page.goto('/')` 後尋找工作台元素。

因此，這批失敗很可能是 E2E 測試沒有跟上新版產品入口流程，**不能直接當成產品功能已損壞的證據**。

修訂要求：保留 WelcomeGate；建立共用 Playwright helper／fixture，讓需要操作工作台的測試先完成進入流程；`welcome-entry.spec.js` 繼續獨立測歡迎頁；等待穩定元素出現，不用固定 `waitForTimeout(3000)` 作為主要同步手段。若 selector 與目前 UI 不符，先確認是測試過時或產品缺陷，不可盲目改 UI 迎合舊 selector。

## 1.3 Deploy Release Gate 缺口

`.github/workflows/ci.yml` 有執行 Playwright E2E，但 `.github/workflows/deploy.yml` 的 build job 只執行 `npm ci`、unit tests、Firebase Emulator Rules tests 與 Pages build，**沒有執行 `npm run test:e2e`，也沒有依賴 CI workflow 的結果**。

這使得相同 commit 可以出現「CI 失敗，但 Pages 部署成功」。這是正式發布前的 **P0** 問題。

# 2. 執行前強制檢查

修改前先執行並記錄：

```bash
git status --short
git branch --show-current
git rev-parse HEAD
git log -5 --oneline
npm ci
```

並檢查 `package.json`／`package-lock.json` 是否一致，以及以下檔案目前內容：

- `.github/workflows/ci.yml`
- `.github/workflows/deploy.yml`
- `src/App.jsx`
- `src/utils/score.js`
- `src/utils/scoreModeFilter.js`
- `src/services/playbackController.js`
- `src/services/audioOfflineRenderer.js`
- `src/utils/esp32SongExporter.js`
- `src/services/firebase.js`
- `src/components/PracticeHud.jsx`
- `src/config/appConfig.js`
- `public/sw.js`
- `firestore.rules`
- `storage.rules`

若目前 HEAD 與基準 SHA 不同，以實際程式碼為準，先確認問題是否仍存在。不得覆蓋使用者未提交變更。不得執行 `git reset --hard`、`git clean -fd` 等可能清除使用者成果的命令。不得輸出 `.env.local`、Firebase Admin JSON、服務帳號金鑰或任何憑證內容。

# 3. P0：修復 E2E 測試並納入正式部署閘門

## 3.1 Playwright 工作台測試入口

檢查：

- `playwright.config.js`
- `tests/e2e/audio-playback.spec.js`
- `tests/e2e/rhythm-controls.spec.js`
- `tests/e2e/welcome-entry.spec.js`
- `src/components/WelcomeGate.jsx`
- `src/App.jsx`

實作要求：

1. 建立共用 helper，例如 `tests/e2e/helpers/enterWorkspace.js`，或使用 Playwright fixture 提供進入工作台的方法。
2. Helper 應進入 `/`、確認歡迎頁與「進入音樂宇宙」按鈕可見、點擊按鈕，並等待 `#lyre-keyboard` 等穩定元素出現。
3. `audio-playback.spec.js` 與 `rhythm-controls.spec.js` 中需要工作台的測試，統一使用 helper。
4. `welcome-entry.spec.js` 不得略過歡迎頁，必須保留對歡迎頁與入口行為的獨立驗收。
5. 移除不必要的固定等待，優先使用 locator assertion、`expect.poll()` 或明確狀態條件。
6. 檢查按鈕文字、`aria-label`、`aria-pressed`、section id、tab role 與 keyboard selector 是否符合目前 UI。
7. 音訊時間軸測試需驗證播放狀態真的成立；不得只檢查 AudioContext API 存在就宣稱已播放。

驗收：`npm run test:e2e` 全數通過，且保留歡迎頁、21 鍵琴鍵、琴鍵觸發、播放、Solo／Band／Orchestra 切換、播放清單下一首、Media Session、節奏控制、工作區導覽等行為測試。

## 3.2 Deploy workflow 必須有 E2E Release Gate

修改 `.github/workflows/deploy.yml`：

- `deploy` job 必須依賴完整驗證 job 成功。
- E2E 必須在 `deploy` 前完成。
- E2E 失敗時不得部署。
- 不得使用 `continue-on-error: true`、`if: always()` 或其他方式讓部署繞過失敗的測試。
- 不得只依賴 workflow 名稱或模糊狀態推測另一個 workflow 成功。
- `workflow_dispatch` 也必須受相同驗證限制。

可在 deploy build job 直接安裝 Playwright Chromium 並執行 `npm run test:e2e`；或使用可重用 workflow，但必須確保事件與 SHA 對應正確。選擇最直接、易維護且不會漏掉驗證的設計。

驗收：E2E 失敗時 deploy job 不執行；Unit、Firebase Emulator、E2E、Pages build 全通過才允許部署。CI 與 Deploy 的 Node、Java、npm、Playwright 版本與命令應一致。

# 4. P1：修正 MIDI Channel 9／10 打擊樂判斷

## 4.1 問題說明

`src/utils/scoreSchema.js` 將 MIDI channel 定義為 `0..15`。在標準 MIDI 0-based channel 表示法：

- `channel === 0` 是 MIDI Channel 1。
- `channel === 8` 是 MIDI Channel 9。
- `channel === 9` 是 MIDI Channel 10，標準鼓組通道。
- `channel === 10` 是 MIDI Channel 11，不應直接視為打擊樂。

目前多處程式將 `channel === 9 || channel === 10` 都判定成打擊樂，可能誤刪 Channel 11 的旋律／樂器聲部。

## 4.2 必須盤點的程式

至少檢查：

- `src/utils/score.js`
- `src/utils/scoreModeFilter.js`
- `src/services/playbackController.js`
- `src/services/audioOfflineRenderer.js`
- `src/utils/esp32SongExporter.js`
- `src/components/InstrumentSelector.jsx`
- `src/App.jsx`

並全專案搜尋 `channel === 9`、`channel === 10`、`channel !== 9`、`channel !== 10`、`isPercussionTrack`、`isPercussion`。

## 4.3 修正設計

1. 建立共用工具，例如 `isStandardMidiPercussionChannel(channel)`。
2. 以 schema 的 0-based channel 為準，Channel 10 對應索引 `9`。
3. 不得把 `channel 10` 一律判定為鼓組。
4. 若事件有明確 `isPercussion`、`instrumentFamily`、樂器名稱或 sample set metadata，優先使用明確音樂語意；channel 作補充判斷。
5. 若舊版資料或外部輸入使用 1-based channel，必須在 ingestion 邊界先正規化，不可讓各模組自行猜測。
6. 特殊輸入的相容策略必須有明確測試，不能混用兩種 channel 制度。

## 4.4 必須新增的測試

| 輸入 | 預期 |
|---|---|
| channel 8 | 非打擊樂 |
| channel 9 | 標準 MIDI 打擊樂 |
| channel 10 | 非打擊樂 |
| `isPercussion: true` | 打擊樂，即使 channel 不是 9 |
| drums instrument family | 打擊樂 |
| 未提供 channel | 不得因數值轉換而意外變成鼓組 |

測試範圍需涵蓋 Slim MIDI 匯入、Canonical events、`applyPlaybackMode()`、即時播放過濾、WAV 匯出、ESP32 `song.txt` 匯出及 InstrumentSelector。

**驗收重點：Channel 9 符合鼓組規則；Channel 10 的一般樂器／旋律事件必須保留。** 不得只修一個模組。

# 5. P1：Firebase 帳號刪除與 Storage 清理可恢復性

主要檔案：`src/services/firebase.js`。重點檢查：

- `ensureCanDeleteUserAccount()`
- `deleteUserAccountAndData()`
- `deleteScoresInBatches()`
- Storage cleanup
- `commitChunkedOperations()`

## 5.1 已發現風險

目前大致流程是先驗證使用者、刪除 Firestore 私人／公開譜面與摘要、清理 Storage，再刪除 Firebase Auth 帳號。但有兩個風險：

**缺陷 A：資料刪除後才補做重新驗證。** 若 `deleteUser()` 在資料清理後仍回報 `auth/requires-recent-login`，程式才嘗試 `reauthenticateWithPopup()`。若重新驗證失敗，可能留下帳號仍在、資料已消失的狀態。

**缺陷 B：Storage 清理失敗仍可能刪除 Auth。** `deleteScoresInBatches()` 會回傳 `completed_with_storage_warnings` 與 `failedStoragePaths`，但 `deleteUserAccountAndData()` 目前未依此判斷是否繼續刪除 Auth。這可能留下 Storage 物件孤兒，而使用者已無法自行修復。

## 5.2 修正原則

先設計清楚的刪除狀態機，再修改程式。狀態至少能表達：

- `preflight`
- `reauth_required`
- `pending`
- `deleting_firestore`
- `deleting_storage`
- `storage_cleanup_pending`
- `deleting_auth`
- `completed`
- `failed`

要求：

1. 在刪除任何資料前，完成 UID 身分比對與必要的近期登入重新驗證。
2. 若需重新驗證，先完成並確認登入身分仍有效，再開始破壞性刪除。
3. 不得在資料清理後才首次要求必要的重新驗證。
4. Storage 刪除失敗不得回報為完全成功。
5. Storage 尚有失敗物件時，應安全重試；若仍無法完成，必須保存可持續追蹤的 cleanup ledger／pending job，不可只 `console.warn()` 後遺忘。
6. Auth 刪除失敗時，需保存部分完成狀態與清理結果，讓使用者知道帳號是否仍存在、資料是否已刪除，以及能否安全重試。
7. 重試不能重複產生不必要副作用。
8. 大量譜面仍需分批刪除，每批成功／失敗均可追蹤。
9. Firestore、Storage、Auth 無法形成單一跨服務交易，必須以可恢復的 Saga／狀態機處理，不可假裝它們是原子交易。
10. 若 Rules 不支援可靠 ledger，先提出最小必要規則調整，再補 Emulator 測試。

## 5.3 必測失敗場景

- UID 不一致。
- 登入過期／重新驗證失敗。
- Firestore 完整枚舉失敗。
- 第 1 批成功、第 2 批失敗。
- Storage 全部失敗或部分失敗。
- Firebase Auth 刪除失敗。
- 使用者重試與同一請求重複觸發。

驗收：未完成必要重新驗證時不能刪除任何雲端資料；Storage 清理失敗不得被當成完整成功；部分完成狀態可追蹤且可安全重試；不得波及其他使用者資料。

# 6. P1：匿名帳號遷移紀錄不可靜默失敗

檢查 `src/services/firebase.js` 的：

- `collectAnonymousScoresForMigration()`
- `persistMigrationRecord()`
- `executeAnonymousScoreMigration()`
- 匿名登入綁定 Google 帳號與既有 Google 帳號遷移流程。

目前 `persistMigrationRecord()` 在 ledger 寫入失敗時可能只記錄 `console.warn()`，卻讓遷移繼續。這可能使譜面已搬移、遷移帳本卻未可靠保存，重試時無法辨識已完成項目。

修正要求：

1. 遷移開始前，必須能建立或讀取穩定 migration record。
2. Ledger 寫入失敗不得靜默假裝狀態已保存。
3. 每首譜面需追蹤 `sourceScoreId`、`targetScoreId`、`status`、`error`、`completedAt`。
4. 重試具備 idempotency，不能建立不必要的重複譜面。
5. 部分遷移成功時，只重試失敗項目。
6. 公開譜面遷移需同步處理 owner、publicId、公開摘要與相關引用。
7. 尚未確認資料安全保存前，不可刪除匿名來源帳號或讓來源資料不可恢復。

測試：初次 ledger 寫入失敗、中途第 N 首失敗、分頁中斷後重試、重複 migrationId、公開／私人混合遷移，以及已完成項目不重複複製。

# 7. P1：PracticeHud A-B Loop 非同步 Seek 重入

檔案：`src/components/PracticeHud.jsx`。

目前已有曲目切換重置、`maxTime` 超界清理，以及 `lastLoopSeekAtRef` 的 250ms 時間窗。但時間戳防抖不能確實鎖住尚未完成的非同步 seek：seek 若超過 250ms，effect 仍可能重複觸發。

修正要求：

1. 使用 `seekingRef` 或等效 in-flight lock。
2. seek 開始時立即鎖定，`await onSeekToTime(loopA)` 完成後才解除。
3. 使用 `try/finally`，錯誤時也能解除鎖定。
4. 處理 Promise reject，不得產生未處理 rejection。
5. 曲目切換時重置 loop，且舊曲目的非同步 seek 不得污染新曲目。
6. 優先使用穩定的 `scoreId`／score document identity／來源版本，不只依賴 `scoreTitle`。
7. 確保 `loopA >= 0`、`loopB > loopA`、`loopB <= maxTime`。
8. 明確定義手動 seek、暫停、停止、切歌時的 loop 行為。
9. 250ms 防抖若保留，只能作輔助，不能取代 in-flight lock。

測試：正常循環、短於 250ms 的循環、seek 延遲超過 250ms、seek reject、seek 中切歌、手動拖曳、暫停／繼續、loopB 超過曲目長度。

# 8. P2：PWA Service Worker 快取策略

檔案：`public/sw.js`。

目前可見行為：cache name 固定為 `hina-pwa-shell-v1`；導航失敗時回退 `./index.html`；其他同源 GET 先呼叫全域 `caches.match(request)`，網路成功後會把所有同源且狀態 200 的 basic response 放進同一 cache。

需驗證是否會快取不應持久保存的同源 GET 資料、回傳過期 `index.html`／舊 bundle、快取持續累積、跨 cache namespace 命中非 PWA shell 內容，以及 GitHub Pages `/-_hina/` 和 Firebase Hosting `/` 的路徑差異。

修正要求：

1. 只快取明確允許的靜態資源。
2. 不快取登入個人資料、私人雲端譜面或未經判斷的動態 API 回應。
3. 導航頁面採合理 Network First 或明確版本更新策略。
4. Hash 靜態資源可採 Cache First。
5. 不得讓 `index.html` 長期停留在舊版本。
6. 使用專屬 cache namespace，建立版本淘汰與必要的快取上限。
7. 清楚定義離線可用與必須連線的功能。

測試：首次線上載入、離線重載、新版本更新、舊 cache 清除、GitHub Pages base path、Firebase Hosting root path，以及私人使用者資料不進入 PWA shell cache。若沒有 Service Worker 自動化測試，新增最小必要測試或可重現的瀏覽器驗證文件。

# 9. P2：Firebase 設定範例與 Placeholder 驗證

檢查 `.env.example`、`src/config/appConfig.js`、`README.md`。

目前 `.env.example` 含「這裡貼你的金鑰」等中文提示，但 `appConfig.js` 的 `PLACEHOLDER_PATTERN` 主要檢查英文 placeholder，中文提示可能未被辨識。若使用者照抄範例而未填值，可能把提示文字當 Firebase 設定而進入初始化後才失敗。

修正要求：

1. `.env.example` 必要欄位留空，或讓 validator 明確辨識中英文 placeholder。
2. 驗證六個必要欄位：`apiKey`、`authDomain`、`projectId`、`storageBucket`、`messagingSenderId`、`appId`。
3. 不可只檢查 apiKey 與 projectId 就假設其餘欄位有效。
4. 設定缺少時，應降級為本機播放／編輯可用、雲端功能停用並告知原因。
5. 不得把 Firebase Web API Key 誤標成伺服器端秘密；但 Admin credentials、私鑰與服務帳號絕不可進入前端 bundle。
6. README 環境變數名稱需與 `vite.config.js`、`appConfig.js` 實際使用的名稱一致，尤其確認 HMR 相關變數。

測試：完整有效設定、JSON 不合法、欄位缺少、中英文 placeholder、只設定部分獨立欄位、完全沒有 Firebase 設定，以及無 Firebase 時本機核心播放仍能啟動。

# 10. P2：公開資源、文件與產品發布治理

## 10.1 public 目錄

GitHub tree 中存在：

`public/assets/aistudio/hina_final_review_and_prompt_15ce6001.md`

確認它是否刻意作為公開網站資源：

- 若是公開文件，可保留，但需確認無本機路徑、個資、token、測試秘密或內部工作備註。
- 若是內部開發 Prompt／代理備忘錄／審查文件，應移到 `docs/` 或其他不會被部署的目錄。
- 不得只因路徑含 `aistudio` 就直接刪除，先確認用途。

## 10.2 隱私、條款、授權與內容治理

目前 repo tree 未找到明確的 Privacy Policy、Terms of Service、License 或公開內容申訴／下架政策文件。請確認是否已有外部正式頁面。需確認：

- 隱私政策
- 服務條款
- 使用者資料刪除與保留政策
- 公開譜面分享規則
- 使用者上傳音樂內容的權利聲明與侵權申訴流程
- 開源授權與第三方套件／素材 attribution

若尚未建立，不得捏造法律合規結論。可新增 `docs/RELEASE_POLICY_CHECKLIST.md` 列出待產品負責人確認項目；法律文字只能建立標示需人工審核的草稿。不得宣稱使用者上傳 MIDI、MusicXML 或歌曲譜面就自動取得公開散布權利。

## 10.3 47 首曲庫驗證

目前 manifest 記錄 47 首曲目。請驗證：

- manifest `count` 與項目數一致。
- 每個 `filename`／`localPath` 對應檔案存在。
- 每首 Slim JSON 通過 Schema validation。
- noteCount、trackCount、durationTicks 與實際資料一致。
- 無重複 slug、id 或大小寫衝突。
- Firebase Storage fallback 與靜態 localPath 都能載入。
- GitHub Pages base path 不會造成曲目 404。
- `generatedAt` 與版本資訊由產生腳本更新，不要手動亂改。

不得在本次任務擅自刪除或重寫曲目內容。

# 11. 必須維持的既有核心行為

本次不能破壞：

**樂譜資料流**：MIDI、MusicXML／MXL、Slim JSON 3.2、Canonical Runtime Events、舊 V2／V3 相容、MIDI 往返匯出、PPQ、tempo map、time signature、track index、program changes、空白來源軌道與同 tick 事件順序。

**播放與練習**：21 鍵風物之詩琴、鍵盤輸入、Web MIDI、Solo／Band／Orchestra、Mute／Solo、播放／暫停／停止／Seek、播放清單與 Media Session、A-B 循環、音量、音色、殘響與節奏控制。

**匯出與硬體**：MIDI、TRACK01.WAV、ESP32 `song.txt`。打擊樂與 Mute 聲部依各自產品規則處理；不得因修正 channel 判斷而移除正常旋律。

**雲端與離線**：Firebase Anonymous Auth、Google 帳號綁定／遷移、Firestore 私人曲庫、公開譜面與複製計數、Firebase Storage 大型譜面分流、靜態曲庫 fallback、離線核心功能。

# 12. 執行順序

請分階段修改、每階段先測試再進下一階段，不要一次大改後才測。

## Phase A — P0
1. 修正 Playwright 工作台入口流程。
2. 保留 WelcomeGate 獨立測試。
3. 執行 E2E。
4. 將 E2E 加入 deploy workflow 必要閘門。
5. 驗證部署依賴關係。

先執行：

```bash
npm run test:e2e
```

## Phase B — MIDI Channel
1. 建立共用 channel 判斷工具。
2. 搜尋並修正所有不一致判斷。
3. 新增 channel 8／9／10 測試。
4. 驗證即時播放、WAV、ESP32 輸出。

## Phase C — Firebase 資料可靠性
1. 設計帳號刪除狀態機。
2. 修正重新驗證時機。
3. 修正 Storage cleanup failure。
4. 修正 migration ledger 與重試。
5. 新增錯誤注入測試。
6. 執行 Firebase Emulator Rules tests。

## Phase D — 播放與 PWA
1. 修正 A-B loop in-flight seek lock。
2. 加入非同步 seek 測試。
3. 修正 Service Worker cache strategy。
4. 驗證離線、更新、GitHub Pages 與 Firebase Hosting。

## Phase E — 設定、曲庫與發布文件
1. 修正 Firebase placeholder validation。
2. 同步 README 與環境變數。
3. 驗證 47 首曲庫 manifest。
4. 檢查公開 Prompt／內部文件位置。
5. 建立隱私、授權、內容治理待確認清單。

# 13. 完整驗收指令

依實際 scripts 執行，至少包含：

```bash
npm ci
npm run test:unit
npx firebase emulators:exec --only firestore,storage --project demo-hina-ci "npm run test:rules:emulator"
npm run test:e2e
npm run build
npm run build:pages
```

若修改 Service Worker、manifest、Firebase Rules 或 account deletion，另執行對應專項測試。

## 13.1 建置輸出檢查

Firebase Hosting build 至少檢查：

- `dist-fb/index.html`
- `dist-fb/sw.js`
- `dist-fb/manifest.json`
- `dist-fb/score-library-manifest.json`
- 依設定應保留的靜態曲庫檔案

GitHub Pages build 至少檢查：

- `dist-gh/index.html`
- `dist-gh/404.html`
- `dist-gh/sw.js`
- `dist-gh/manifest.json`
- `dist-gh/score-library-manifest.json`
- 所有靜態資源引用有正確 base path

不可只確認檔案存在，還要檢查引用路徑及實際載入。

## 13.2 Release Gate 預期

正式部署前必須同時滿足：

- Unit tests 通過。
- Firebase Emulator Rules tests 通過。
- Playwright E2E 通過。
- Firebase build 通過。
- Pages build 通過。
- 無未處理的重大資料正確性錯誤。
- Release workflow 明確依賴以上成功結果。

# 14. 不可擅自執行的事項

1. 不得 commit 或 push。
2. 不得建立 GitHub Release。
3. 不得執行 Firebase Production deploy。
4. 不得修改 Firebase Production 資料。
5. 不得修改或刪除使用者現有曲庫內容。
6. 不得為了 E2E 通過而取消 WelcomeGate。
7. 不得刪除測試、放寬斷言、跳過測試或使用 `continue-on-error`。
8. 不得將未測試的硬體功能描述為實機驗證成功。
9. 不得把 Emulator 測試結果說成 Production Firebase 已驗證。
10. 不得重構與本次缺陷無關的大型模組。
11. 不得輸出或提交憑證、私鑰、token、使用者個資。
12. 若修改可能造成既有使用者資料格式不相容，先提出向下相容與遷移策略，不可直接更改 schema。

# 15. 最終回報格式

完成後請提供具體證據，不可只回答「已完成」或「測試通過」。

## A. 修改摘要

| 項目 | 原本問題 | 修改檔案 | 修正方式 | 狀態 |
|---|---|---|---|---|
| E2E／WelcomeGate | | | | |
| Deploy Release Gate | | | | |
| MIDI Channel | | | | |
| Firebase 帳號刪除 | | | | |
| Storage cleanup | | | | |
| 匿名帳號遷移 | | | | |
| A-B Loop | | | | |
| PWA Cache | | | | |
| Firebase Config | | | | |
| 曲庫／發布文件 | | | | |

## B. 測試結果

| 測試 | 通過 | 失敗 | 是否實際執行 |
|---|---:|---:|---|
| Unit tests | | | |
| Firebase Emulator | | | |
| Playwright E2E | | | |
| Firebase build | | | |
| GitHub Pages build | | | |
| PWA offline／update | | | |
| 其他專項測試 | | | |

未執行的測試不得填成通過。

## C. 未完成與風險

列出尚未修復的 P0／P1／P2、環境限制、需要 Firebase Console 操作的項目、需要 ESP32 實機驗證的項目，以及需產品負責人確認的授權／隱私／內容治理事項。

## D. Git 狀態

回報 branch、HEAD SHA、`git status --short`、是否有未提交修改、新增或刪除檔案，並確認沒有 commit、push 或部署。

## E. 發布判定

只能選一項：

- **GO**：所有 P0／P1 完成，Release Gate 全數通過，無未解決的重大資料或安全風險。
- **CONDITIONAL GO**：程式面已完成，但尚有明確列出的外部環境／人工驗收。
- **NO-GO**：仍有 P0／P1 未完成、CI 失敗、資料正確性風險或無法可靠處理使用者資料。

請用證據解釋判定，不能因為 build 成功就宣稱 GO。

# 16. 最重要的工程判斷

Hina 現在不是缺少更多功能，而是要讓已經存在的功能在真實使用情境下可靠。

本次修改優先順序：

**資料不遺失 > 音符與聲部正確 > 播放不中斷 > 匯出正確 > 部署可靠 > 外觀與額外功能。**

對任何一項修改，先確認：

1. 是否改變既有資料語意？
2. 是否讓原本能播放的音符消失？
3. 是否讓使用者雲端資料變成不可恢復？
4. 是否有可重現的測試？
5. 若失敗，使用者能否理解狀態並安全重試？

**完成標準不是「程式可以 build」，而是核心使用流程有測試、資料操作有失敗保護、部署不能繞過驗收，且所有未完成風險都被清楚揭露。**
