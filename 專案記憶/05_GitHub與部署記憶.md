# 05｜建置流程、雙軌部署與測試驗證矩陣

最後更新：2026-12-07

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

### 1. 單元測試（`npm run test:unit`，Node 內建 `node --test`）
包含 11 支測試檔，涵蓋：
- `tests/ab-loop-controller.test.js`（A-B 循環重入鎖與切歌失效）
- `tests/esp32-song-exporter.test.js`（ESP32 0–127 完整音域、4 聲部和弦、檔名清理、5 槽位樂團）
- `tests/firebase-reliability.test.js`（帳號刪除／遷移 ledger、大譜面隔離、回滾）
- `tests/firebase-rules.test.js`（Firestore／Storage 規則與欄位驗證）
- `tests/midi-input-handler.test.js`（21 鍵映射、力度曲線、延音踏板、拔線釋放）
- `tests/sw-cache-policy.test.js`（Service Worker 雙域快取與安全白名單）
- `tests/midi-channel-percussion.test.js`、`tests/midi-slim-roundtrip.test.js`、`tests/playback-stability.test.js`、`tests/release-readiness.test.js`（需 `node_modules` 之 `midi-file`、`@tonejs/midi`、`tone`）
- `tests/mxl-archive-safety.test.js`（ZIP 安全與串流 Zip Bomb 防護；註：Node 20+ 與瀏覽器行為一致，Node 18.20 內建 `DecompressionStream('deflate-raw')` 有差異）

### 2. 靜態檢查與 E2E
- `npm run lint`：執行 `eslint src && npm run test:unit`。
- `npm run test:e2e`：Playwright 瀏覽器測試（位於 `tests/e2e/`；目前部分舊腳本仍含 2026-12-06 精簡前之舊選擇器，執行前需同步更新）。
