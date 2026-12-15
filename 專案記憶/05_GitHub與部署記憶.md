# 05｜建置流程、雙軌部署與測試驗證矩陣

最後更新：2026-12-14

本檔說明本機開發、Firebase Hosting 與 GitHub Pages 雙軌建置方式、環境變數、安全標頭以及自動化驗證腳本。

---

## 一、環境變數設定（公開倉庫嚴禁填入真實金鑰）

本機開發請複製 `.env.example` 為 `.env.local`（`.gitignore` 已排除），並依實際 Firebase 專案填入：

```env
VITE_FIREBASE_CONFIG={"apiKey":"這裡貼你的金鑰","authDomain":"guilty-corn.firebaseapp.com","projectId":"guilty-corn","storageBucket":"guilty-corn.firebasestorage.app","messagingSenderId":"這裡貼你的金鑰","appId":"這裡貼你的金鑰"}
VITE_APP_ID=universe-rhythm-recorder
VITE_FIREBASE_APPCHECK_SITE_KEY=這裡貼你的金鑰
```

> 亦可拆分為 `VITE_FIREBASE_API_KEY`、`VITE_FIREBASE_AUTH_DOMAIN`、`VITE_FIREBASE_PROJECT_ID`、`VITE_FIREBASE_STORAGE_BUCKET`、`VITE_FIREBASE_MESSAGING_SENDER_ID`、`VITE_FIREBASE_APP_ID`。未設定時系統自動以離線本機模式運行。

---

## 二、雙軌建置與部署原理

| 目標平台 | 建置指令 | 輸出目錄 | Base Path | 說明 |
| :--- | :--- | :--- | :--- | :--- |
| **Firebase Hosting（正式站）** | `npm run build:firebase`（等同 `npm run build`） | `dist-fb/` | `/` | 透過 `scripts/build-firebase-hosting.mjs` 建置並驗證資產與 MIME |
| **GitHub Pages（鏡像站）** | `npm run build:pages` | `dist-gh/` | `/-_hina/` | 透過 `scripts/build-github-pages.mjs` 注入子路徑並產出 `404.html` SPA 回退 |

- **Service Worker 雙域相容（`public/sw.js`）**：安裝時依自身 `scope` 自動快取 `/` 或 `/-_hina/` 外殼；頁面導覽採 **Network First**（確保不卡在舊版 `index.html`），僅對雜湊靜態資產啟用帶上限快取，嚴格禁止快取 API、Auth、Query String 與跨網域請求。
- **安全標頭（`firebase.json`）**：設定完整 CSP、防點擊劫持（`X-Frame-Options` / `frame-ancestors`）、COOP、`Permissions-Policy` 與靜態資源分層 `Cache-Control`。
- **部署指令**：
  ```bash
  npx firebase deploy --only firestore:rules,firestore:indexes,hosting --project guilty-corn
  ```

---

## 三、自動化測試與品質閘門

### 1. 單元測試（`npm run test:unit`，Node 內建 `node --test`，共 12 支測試檔、107 項測試）
- `tests/ab-loop-controller.test.js`（A-B 循環重入鎖與切歌失效）
- `tests/audio-txt-recorder-audit.test.js`（12 種精選音源與常駐鋼琴、`.txt` 雙格式解析、`scoreValidator.js` 健康檢查、即時彈奏錄製與 MIDI/TXT/JSON 轉檔）
- `tests/esp32-song-exporter.test.js`（ESP32 0–127 完整音域、6 聲部延音和弦、鼓組 `D:` 脈衝、檔名清理、5 槽位樂團）
- `tests/firebase-reliability.test.js`（帳號刪除／遷移 ledger、大譜面隔離、回滾）
- `tests/firebase-rules.test.js`（Firestore／Storage 規則與欄位驗證）
- `tests/midi-input-handler.test.js`（21 鍵映射、力度曲線、延音踏板、拔線釋放）
- `tests/sw-cache-policy.test.js`（Service Worker 雙域快取與安全白名單）
- `tests/midi-channel-percussion.test.js`（Ch10 打擊樂與 GM 鼓組辨識）
- `tests/midi-slim-roundtrip.test.js`（MIDI ↔ Slim V3.2 無損往返）
- `tests/playback-stability.test.js`（長時零漂移、Tempo Map、快速停播重播防殘留）
- `tests/release-readiness.test.js`（47 首曲庫 Manifest 稽核、XSS URL 過濾、採樣快取上限、PWA 資產檢查）
- `tests/mxl-archive-safety.test.js`（ZIP 安全與串流 Zip Bomb 防護；Node 20+ 與瀏覽器行為一致）

### 2. 靜態檢查、曲庫稽核與 E2E
- `npm run lint`：執行 `eslint src && npm run test:unit`（ESLint 0 錯誤 ＋ 107/107 單元測試通過）。
- `npm run verify:scores`：獨立驗證全部 55 份譜面（47 首內建曲庫＋5 份 MIDI 測試檔＋3 份 ESP32 `.txt`）的健康狀態與可播放性（0 失敗、0 警告）。
- `npm run test:e2e`：Playwright 瀏覽器測試（位於 `tests/e2e/`，共 12 項全數通過，涵蓋三大工作區、批次轉檔與逐首改檔名、獨立匯出檔名與 ESP32 `boot.txt` 快捷下載、音訊播放與節奏鎖定、無障礙動態偏好與 1440／1024／768／390px 響應式回歸）。
