# 公開發布法務、隱私與治理檢查清單（Release Policy Checklist）

> **重要聲明**：本文件為公開發布前的治理與法務待辦清單，**不構成任何法律意見或正式法律文件**。所有標記為 `[待產品負責人確認]` 的項目，須於對外公開上線前由產品負責人與法務／合規人員審閱並完成正式文案與流程。

---

## 1. 隱私權政策（Privacy Policy）`[待產品負責人確認]`

- [ ] 明確揭露透過 Firebase Auth（匿名登入、Google 登入）蒐集之識別資訊（UID、Email、顯示名稱）。
- [ ] 明確揭露透過 Firestore 與 Firebase Storage 儲存的使用者譜面資料、公開分享紀錄、遷移帳本 (`migrations`) 與刪除帳本 (`accountDeletions`)。
- [ ] 若啟用 Firebase App Check（reCAPTCHA v3），須於隱私權政策與登入介面揭露 Google Privacy Policy 與 Terms of Service 連結。
- [ ] 揭露瀏覽器端快取（Cache Storage / PWA Service Worker / LocalStorage）的資料範圍與清除方式。
- [ ] 提供聯絡信箱與資料主體權利（查詢、匯出、更正、刪除）申請管道。

## 2. 服務條款（Terms of Service）`[待產品負責人確認]`

- [ ] 定義服務使用規範、禁止濫用行為（自動化大量寫入、惡意 MXL/MIDI 攻擊、冒用他人身分）。
- [ ] 明確說明免費服務之可用性免責聲明與雲端儲存空間限制。
- [ ] 明確說明帳號停權、公開內容下架與服務終止條件。

## 3. 資料保留與帳號刪除揭露（Data Retention & Account Deletion）`[待產品負責人確認]`

- [ ] 告知使用者執行「刪除雲端帳號與資料」時，會同步刪除 Firestore 私人譜面、公開譜面副本、Firebase Storage 譜面檔案與 Firebase Auth 帳號。
- [ ] 說明若因網路或 Storage 暫時異常進入 `storage_cleanup_pending` 狀態，系統會保留帳號與待清理紀錄供安全重試，直到所有雲端檔案清除完畢才移除 Auth 帳號。
- [ ] 訂定無人認領之匿名帳號與過期 `migrations` / `accountDeletions` 帳本的後台清理週期政策（例如 TTL 或定期維運腳本）。

## 4. 公開譜面分享規範（Public Score Sharing Rules）`[待產品負責人確認]`

- [ ] 明確告知使用者點選「公開分享」後，譜面標題、內容與下載連結將可供其他訪客讀取與複製。
- [ ] 提供公開譜面不當內容檢舉機制與管理員下架作業流程（SOP）。
- [ ] 確認公開譜面 `copiedCount` 與分享連結行為符合社群規範與防濫用門檻。

## 5. 內建與使用者上傳音樂版權與下架流程（Copyright & Takedown / DMCA）`[待產品負責人確認]`

- [ ] **內建 47 首曲庫 (`public/score-library/slim-json/`)**：上線公開商業或大型網站前，由產品負責人盤點每首編曲／MIDI 的授權來源與公開傳輸權利狀態。
- [ ] **使用者上傳內容**：於公開分享流程加入版權聲明確認（使用者保證擁有分享權利或符合合理使用／創用 CC 授權）。
- [ ] 建立版權申訴／通知與下架（Notice & Takedown / DMCA）聯絡窗口與處理時效（SLA）。

## 6. 開源授權與第三方素材歸屬（Open-Source & Asset Attribution）`[待產品負責人確認]`

- [ ] 確認專案自身授權條款（根目錄補齊 `LICENSE` 檔案，視開源或專有策略決定）。
- [ ] 彙整前端依賴套件（React、Vite、Tone.js、`@tonejs/midi`、`midi-file`、Firebase SDK、Lucide React、Tailwind CSS）之授權聲明（Notice）。
- [ ] 確認線上取樣音源（FluidR3 GM Soundfonts / tonejs-instruments samples）的授權條款與必要的歸屬標示（Attribution）。

## 7. 正式環境維運前外部確認（Production Readiness — 外部環境）`[待產品負責人確認]`

- [ ] 於 Firebase Console 部署最新的 `firestore.rules`（含 `accountDeletions` 規則）與 `storage.rules`。
- [ ] 在具備 Java 21 的 CI 或本機環境完整執行 `npx firebase emulators:exec --only firestore,storage --project demo-hina-ci "npm run test:rules:emulator"` 並確認全數通過。
- [ ] 於 Firebase Console 確認正式專案已開啟 App Check Enforcement、Auth Authorized Domains、Storage CORS 與預算告警。
- [ ] 使用實體 ESP32 + VS1053B 硬體實測新版匯出的 `/song.txt`（確認含 Channel 10 旋律且排除 Channel 9 打擊樂）。
