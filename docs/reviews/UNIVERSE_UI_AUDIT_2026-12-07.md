# Hina Universe UI 改版相容性與規格審核報告（2026-12-07）

- **審核基準**：`中間.zip`（`- _hina-main` 基線）vs `Hina-Universe-UI-Redesign.zip`（第一輪改版）vs `HINA_UNIVERSE_UI_UX_SPEC.md`
- **輸出分支**：`feat/universe-ui-redesign`

---

## 1. 核心保護邊界相容性確認（零更動）

對照 `中間.zip` 基線，以下高風險核心模組在本次 UI 重構與審核修正後 **100% 維持原樣（0 行異動）**：

- 音訊引擎與播放排程：`src/services/audioEngine.js`、`src/services/playbackController.js`、`src/contexts/PlaybackContext.jsx`、`src/contexts/AudioConfigContext.jsx`
- MIDI 與曲譜轉換核心：`src/hooks/useMidiInput.js`、`src/utils/midiInputHandler.js`、`src/utils/esp32SongExporter.js`、`src/utils/scoreModeFilter.js`、`src/utils/musicXmlArchive.js`
- Firebase 服務、規則與索引：`src/services/firebase.js`、`src/hooks/useCloudScores.js`、`firestore.rules`、`storage.rules`、`firestore.indexes.json`
- Service Worker／PWA：`public/sw.js`、`public/manifest.json`
- 品牌設定與音樂常數：`src/config/branding.js`（完整保留 `universe rhythm recorder`）、`src/constants/music.js`
- ESP32 硬體韌體：`外接硬體資訊/` 全部檔案

---

## 2. 本次審核發現並完成的修正項目

| 項目 | 發現問題 | 規格依據 | 修正檔案與做法 |
|---|---|---|---|
| **MIDI 裝置數顯示錯誤** | `PianoRoom.jsx` 讀取 `midiInput?.inputs`，但 `useMidiInput.js` 實際回傳 `devices`，導致連線裝置數永遠顯示 0（未連線） | SPEC §5.6、§10.1 | 修正 `src/pages/PianoRoom.jsx` 改讀 `midiInput?.devices` |
| **`#` 升半音觸控命中區不足** | 手機端 `#` 按鈕僅 `20×20px`（桌面 `28×28px`），遠低於 44×44 CSS px 最低標準 | SPEC §0.1、§8.2 | `src/components/PianoKeys.jsx` 與 `src/index.css` 將按鈕有效命中區擴充為 `44×44 CSS px`（`h-11 w-11 min-h-[44px] min-w-[44px]`），向上延伸至鍵列上方間距，視覺膠囊維持精巧且不遮擋主鍵按壓區 |
| **歌單排序按鈕僅支援 Hover** | `PlaylistManager.jsx` 上移／下移按鈕使用 `opacity-0 group-hover:opacity-100`，觸控裝置難以發現與點擊 | SPEC §5.4、§8.2 | `src/components/PlaylistManager.jsx` 與 `src/index.css` 改為小螢幕與 `@media (hover: none)` 預設可見 |
| **雲端曲庫缺少即時標題搜尋** | 第一輪尚未實作已核准的前端即時標題搜尋 | SPEC §7.3、§10.1 | `src/components/ScoreLibrary.jsx` 新增純前端標題即時搜尋欄、清除鈕與「已載入上限 200 筆」範圍提示，零增加 Firebase 查詢 |
| **巢狀卡片與過度模糊（Blur Budget）** | 21 顆琴鍵在已模糊外框內重複套用 `backdrop-filter: blur(12px)`；外接 MIDI／歌單抽屜內外雙層卡片＋雙層模糊 | SPEC §3.3、§5.4、§9.2 | `src/index.css` 移除 `.lyre-key-button` 內層重複 blur（以透明漸層與邊緣高光維持全息玻璃質感），並壓平抽屜內層 `#midi-input-panel` 與 `#playlist-manager` 的雙層外框與 blur |
| **字體衝突、頁尾重複品牌字與背景遮罩** | `#main-screen` 殘留 `font-serif`；頁尾重複印出兩次 `universe rhythm recorder`；背景中央遮罩僅 `0.08` 偏亮 | SPEC §3.2、§3.4、§4.2 | `src/App.jsx` 改為 `font-sans`、移除未使用的 `APP_TAGLINE` 並保留單一 `{APP_NAME}`、加深背景漸層遮罩至 `0.42/0.28/0.50` |
| **橫向手機琴鍵頂部留白與 `.sr-only` 覆寫** | 橫向手機 CSS 殘留 `padding-top: 5.6rem`（舊版頂部播放列遺留）；`#active-score-bar label` 誤套到 `.sr-only` | SPEC §8.1、§9.3 | `src/index.css` 將橫向手機 `.mobile-keyboard-grid` 改為 `padding-top: 0.35rem`，並將標籤樣式限定為 `label:not(.sr-only)` |
| **進階設定收合狀態提示與 Clear Mode** | 收合後的進階演奏設定未顯示即時 BPM；舞台標題未參與 `uiMode="clear"` 淡化；3px 進度條於 `overflow: visible` 外框需獨立裁切圓角 | SPEC §4.3、§5.5 | `src/pages/PianoRoom.jsx` 顯示即時 `{bpm} BPM` 並補上 `data-ui-panel="true"`；`src/components/PianoKeys.jsx` 為進度條加上 `overflow-hidden rounded-t-[inherit]` |

---

## 3. 驗證結果（實測紀錄）

| 驗證項目 | 狀態 | 說明 |
|---|---|---|
| 核心保護邊界 `diff` 檢查 | **Pass** | `src/services/`、`src/hooks/`、`src/utils/`、`src/config/`、`firestore.rules`、`public/sw.js`、`外接硬體資訊/` 均為 0 異動 |
| `git diff --check` 與 UTF-8 無 BOM 檢查 | **Pass** | 無空白衝突標記、全數異動檔皆為 UTF-8 無 BOM |
| CSS 括號與結構靜態檢查 | **Pass** | `src/index.css` 大括號配對完整、無語法缺口 |
| 無外部套件依賴之 Node 單元測試（`ab-loop-controller`、`esp32-song-exporter`、`firebase-reliability`、`firebase-rules`、`midi-input-handler`、`sw-cache-policy`） | **Pass（38/38）** | 離線 Node 18 環境全數通過 |
| 需 `node_modules` 之單元測試（`midi-channel-percussion`、`midi-slim-roundtrip`、`playback-stability`、`release-readiness`） | **Not Run** | 沙盒無對外網路，未安裝 `node_modules`（缺少 `midi-file`、`@tonejs/midi`、`tone`） |
| `mxl-archive-safety.test.js`（Node 18 `DecompressionStream` 差異） | **部分環境差異（5/8 Pass）** | 本檔未異動；Node 18.20 內建 `DecompressionStream('deflate-raw')` 與 Node 20+/瀏覽器行為差異導致 3 項報 `incorrect header check` |
| ESLint / `npm run build` / `build:pages` / Playwright E2E / 實機觸控截圖 | **Not Run** | 需於本機有 `node_modules` 與瀏覽器環境執行 |

---

## 4. 本機收尾建議指令

解壓縮後於專案根目錄執行：

```bash
npm ci
npm run lint
npm run build:firebase
npm run build:pages
```

> **E2E 注意事項**：既有 `tests/e2e/rhythm-controls.spec.js` 與 `tests/e2e/audio-playback.spec.js` 仍包含 2026-12-06 精簡前的舊選擇器（如 `Beat Grid`、`雲端與編輯`、`管弦樂團 Orchestra`、`#lyre-keyboard` 內播放鈕），執行 `npm run test:e2e` 前需依最新三大分頁與收合式進階演奏設定同步更新 E2E 腳本。
