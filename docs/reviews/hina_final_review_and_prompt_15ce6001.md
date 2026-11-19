# Hina (`universe-rhythm-recorder` v1.1.0) 最新完整版程式碼審查與最終發布修訂 Prompt

> **審查基準版本**：`最新版.zip`（含 P0～P2 修訂後之完整程式碼庫）  
> **審查目標**：對照「四階段收斂路線（資料正確性 → 播放體驗 → 雲端資料可靠性 → 產品發布）」，全面盤點已落地成果與僅存的 5 個深層邊界缺陷，並提供可直接餵給 AI Coding Agent（Cursor / Copilot / Codex / AI Studio）執行的單次收斂修訂 Prompt。

---

## 一、 最新版 (`最新版.zip`) 各項運作全面審查總表

### 1. 已驗證通過且實作精良的項目（可直接保留）

| 模組領域 | 檔案位置 | 實作現況與審查結論 | 狀態 |
| :--- | :--- | :--- | :--- |
| **套件鎖定與 CI 閘門** | `package-lock.json` / `.gitignore` | 已移除 0-byte `bun.lock` 並將 `bun.lock` 加入 `.gitignore`，補齊完整 `package-lock.json`（580 KB），GitHub Actions `npm ci` 可穩定運行。 | 通過 |
| **MXL 解壓縮安全防護** | `src/utils/musicXmlArchive.js` | `inflateRaw()` 改為僅在 `new DecompressionStream('deflate-raw')` 建構失敗時才回退至 `'deflate'`，不再將壓縮炸彈（Zip Bomb）或 CRC32 損毀錯誤遮蔽為 `incorrect header check`。 | 通過 |
| **空白軌道保留（Stage 1）** | `src/utils/midiToSlim.js` | 新增 `!completed.length && !changes.length && !isConductorOnlyTrack` 分支，保留無音符且無 Program Change 的空白軌道（同時排除 Format 1 Track 0 純速度導引軌）。 | 通過 |
| **Firestore Rules 與首次公開** | `firestore.rules` / `src/services/firebase.js` | `validScore()` 與 `validSummary()` 已補齊 `sharedAt`、`sourceFormat`、`storageFormat`、`version`、`playbackMode`、`instrumentConfig` 等白名單且允許 `null`；`publishScore()` 在首次公開舊譜面時正確寫入 `serverTimestamp()`。 | 通過 |
| **Storage 不可變版本化與回滾** | `src/services/firebase.js` / `storage.rules` | `scoreStoragePath()` 改用 `score-${versionToken}.json`，Firestore `writeBatch` 失敗時只回滾本次新上傳的 `uploadedStoragePath`，成功後才透過 `cleanupObsoleteStorageIfNeeded()` 刪除舊版，消除誤刪正在使用中檔案的風險。 | 通過 |
| **帳號刪除前重驗證與匿名遷移** | `src/services/firebase.js` | `deleteUserAccountAndData()` 先呼叫 `ensureCanDeleteUserAccount()` 驗證身分與 `reauthenticateWithPopup`，並強制完整枚舉後才批次刪除；`collectAnonymousScoresForMigration()` 讀取失敗時會拋錯中止切換，不再靜默回傳空陣列。 | 通過 |
| **靜態曲庫雙重保底** | `vite.config.js` / `scoreLibraryService.js` | 預設保留 `dist-fb/score-library/slim-json` 靜態檔，且 `fetchScoreBySlug()` 在雲端路徑失敗時自動 fallback 至靜態 `localPath`。 | 通過 |
| **音色常數共源與離線 WAV** | `src/constants/tonePresets.js` / `audioOfflineRenderer.js` | 抽離 415 行共用 `TONE_PRESETS`，離線 `TRACK01.WAV` 支援泛音疊加、ADSR、低通濾波掃頻與演算法殘響，且 `audioEngine.js` 已移除 `json5` import。 | 通過 |
| **ESP32 `song.txt` 匯出與練習 HUD** | `esp32SongExporter.js` / `PracticeHud.jsx` | 已完整串接至 `App.jsx` 與 `PianoRoom.jsx`；`song.txt` 產出格式（`#` 註解頭、休止符 `0,duration,gap`、單音化 `MIDI,DUR,GAP`）與 `hina_lyre_main.ino` 韌體解析器 100% 相容。 | 通過 |
| **SEO 解封與 PWA 支援** | `index.html` / `public/sw.js` / `manifest.json` | 已移除 `noindex`，補齊 OpenGraph、JSON-LD、Service Worker 與導覽列安裝按鈕。 | 通過 |

---

### 2. 審查發現的最後 5 個深層邏輯與設定缺陷（需執行最後修訂）

在交叉比對 `midi-file` 底層規格、Cloud Run / AI Studio 執行日誌與多軌模式行為後，發現以下 **5 個隱藏問題**：

#### 缺陷 1：`midi-file` 時間簽名（Time Signature）在 `midiToSlim.js` 與 `scoreToMidi.js` 的雙向理解誤區
* **真相釐清**：上一輪審查提到標準 SMF 二進位規格將分母存為 2 的次方，但專案實際使用的套件 **`midi-file`（v1.2.4）在內部 `parseMidi()` 時已經執行了 `Math.pow(2, data.readUInt8())`，並在 `writeMidi()` 時自動執行 `Math.log2(event.denominator)`**！
* **目前程式碼的真實風險**：
  * 目前 `midiToSlim.js` 第 39 行寫 `Number(event.denominator) || 4`，在配合 `midi-file` 時其實**已經拿到真實分母（如 4 或 8）**（這也是為什麼你的 `tempo-map.mid` 含 `7/8` 拍能通過測試！如果貿然改成 `2 ** event.denominator`，`4/4` 拍反而會變成 `4/16` 拍、`7/8` 拍會變成 `7/256` 拍！）。
  * **真正漏掉的地方在於**：`midiToSlim.js` 第 31 行把 Track 0 的 `'timeSignature'` 也放進了 `globalEvents`（`source.midi[5]`），同時又放進 `timeSignatures`（`source.midi[4]`）。結果在 `scoreToMidi.js` 的 `exportRoundTripBytes()`（第 386–387 行）匯出時，`source[4]` 塞了一次 `timeSignature`，接著 `source[5]`（`globalEvents`）又塞了一次一模一樣的 `timeSignature`，導致**每次 MIDI 往返匯出都會在 Track 0 產生重複兩份的 `timeSignature` 事件**！
  * 此外，應該加入防護輔助函式 `normalizeTimeSignatureDenominator(rawDen, isExponent)` 與單元的明確註解，防止未來任何人在 `midi-file` 已經解碼的值上面誤套用 `2 ** denominator`。

#### 缺陷 2：AI Studio / 雲端容器環境下 `vite.config.js` 的 HMR WebSocket 斷線錯誤
* **問題位置**：`vite.config.js` 第 153–163 行。
* **問題原因**：`server.hmr.clientPort` 被固定寫死為 `port`（預設 `5173`），且 `strictPort: true`。當專案在 Google AI Studio 或反向代理容器（外部為 HTTPS 443、內部為 3000）啟動時，瀏覽器端 `@vite/client` 會強制連往 `:5173` 導致 `Error: WebSocket closed without opened.` Unhandled Rejection。
* **修訂方式**：僅在環境變數明確提供 `VITE_HMR_CLIENT_PORT` 時才設定 `clientPort`，否則使用預設值；並允許透過環境變數控制 `strictPort`。

#### 缺陷 3：ESP32 `song.txt` 與離線 `TRACK01.WAV` 匯出未套用目前的演奏模式（Solo / Band / Orchestra）與聲部過濾
* **問題位置**：`src/App.jsx` 的 `handleDownloadTrack01`（第 647 行）與 `handleDownloadEsp32SongTxt`（第 672 行）、`src/utils/esp32SongExporter.js`。
* **問題原因**：目前這兩個匯出函式直接傳入原始 `playbackScore` 並呼叫 `normalizeScoreSource()`，**沒有經過 `applyPlaybackMode(normalized, performanceMode, instrumentConfig)`**。這會導致：
  1. 當樂譜含有 Channel 10 爵士鼓（Percussion）時，`exportScoreToEsp32SongTxt` 沒有過濾掉 `event.isPercussion`，鼓點（例如 MIDI 36 大鼓、38 小鼓）會被 `snapToNearestLyreMidi` 強制吸附成 `C3 (48)` 低音並搶走主旋律（因為同時間若只有鼓點，或鼓點編號在 `chordStrategy: 'lowest'` 時會被選中），讓 ESP32 播出一堆錯誤的 `C3` 單音！
  2. 使用者在 `InstrumentSelector` 中靜音（Mute）的軌道或 Solo 篩選，在匯出 WAV 與 `song.txt` 時不會生效。

#### 缺陷 4：`PracticeHud.jsx` 的 A-B 段落循環在切換曲目時未自動重置，且高頻 Seek 可能重入
* **問題位置**：`src/components/PracticeHud.jsx`（第 26–47 行）。
* **問題原因**：
  1. 當使用者在 A 曲設定了 `loopA = 30s, loopB = 45s` 並啟用循環，接著切換到只有 25 秒的 B 曲（或另一首新曲目）時，`loopA` / `loopB` 沒有隨曲目切換重置。
  2. 在 `useEffect` 中當 `currentTime >= loopB` 時直接呼叫 `void onSeekToTime?.(loopA)`，由於 `onSeekToTime` 是非同步（會等待 AudioContext 與 Playback Request Sequence），在下一個 animation frame 到達前若 `currentTime` 尚未更新回 `loopA`，可能會連續觸發多次 `seekToTime`。應加入 `seekingRef` 冷卻鎖與曲目切換自動清除機制。

#### 缺陷 5：`package.json` 殘留未使用的生產依賴與工作區隱私檔案
* **問題位置**：`package.json`（第 32, 37, 39 行）與根目錄隱藏資料夾。
* **問題原因**：
  1. 雖然 `audioEngine.js` 已經移除了 `import JSON5 from 'json5'`，但 `package.json` 的 `dependencies` 裡仍然留著 `"json5"`、`"react-router-dom"` 與 `"zustand"`，且 `vite.config.js` 的 `manualChunks` 仍對它們做分包。
  2. 壓縮包內仍包含 `.aistudio/`、`.firebase/firebase計畫.md` 與 `風物之琴譜/工具與參考/Genlyre.lnk`。

---

## 二、 最終修訂步驟 Prompt（可直接複製交給 AI Agent 執行）

你可以將下方完整區塊直接貼給你的開發環境 AI 助手（AI Studio / Cursor / Claude Code / Codex），一次性完成最後 5 項收斂與發版驗證：

```markdown
請針對目前 Universe Rhythm Recorder (`_hina` v1.1.0) 執行正式發布前的「最終收斂修訂（Final Release Polish）」。
請嚴格遵守「最小必要變更、不破壞既有 63 項單元測試與雙環境建置」的原則，依序完成以下 5 個步驟並執行驗證：

### Step 1：修正 MIDI Time Signature 重複寫入與強化說明（`src/utils/midiToSlim.js` & `src/utils/scoreToMidi.js`）
1. 在 `src/utils/midiToSlim.js` 中：
   - 注意：`midi-file` 套件在 `parseMidi()` 時已將分母由 `2^n` 轉為實際分母（如 4、8），請在 `event.type === 'timeSignature'` 旁加上明確註解，說明 `midi-file` 已完成 `2^exponent` 轉換，切勿二次指數運算。
   - 在收集 `globalEvents` 時（原本為 `['setTempo', 'timeSignature', 'keySignature', 'text', 'marker', 'cuePoint']`），請將 `'setTempo'` 與 `'timeSignature'` 從 `globalEvents` 的收集中移除（因為它們已經分別由 `tempos` 與 `timeSignatures` 結構化保存與匯出），僅保留 `['keySignature', 'text', 'marker', 'cuePoint']`，避免 `scoreToMidi.js` 在 `exportRoundTripBytes()` 中將 `source[4]` 與 `source[5]` 的 `timeSignature` / `setTempo` 重複寫入 Track 0。
2. 在 `tests/midi-slim-roundtrip.test.js` 中：
   - 新增或擴充斷言：驗證經過 `midiBytesToSlim` -> `scoreJsonToMidiBytes` 往返後，Track 0 內的 `timeSignature` 事件數量與原始 MIDI 完全一致（不會翻倍重複）。

### Step 2：修復雲端/代理環境下的 Vite HMR WebSocket 連線設定（`vite.config.js` & `package.json`）
1. 在 `vite.config.js` 中：
   - 新增 `resolveOptionalPort(value)`：僅在環境變數有明確設定正整數時回傳數值，否則回傳 `undefined`。
   - 將 `server.hmr` 從固定 `{ clientPort: port }` 改為：
     ```js
     const hmrClientPort = resolveOptionalPort(env.VITE_HMR_CLIENT_PORT);
     ```
     並在 `server` 設定中使用 `hmr: hmrClientPort ? { clientPort: hmrClientPort } : true`，以及 `strictPort: env.VITE_STRICT_PORT === 'true'`，解決在 Google AI Studio / Cloud Run HTTPS 反向代理環境下出現 `WebSocket closed without opened` 的問題。
2. 在 `package.json` 與 `vite.config.js` 中：
   - 從 `package.json` 的 `dependencies` 移除完全未使用的 `"json5"`、`"react-router-dom"`、`"zustand"`（並同步更新 `package-lock.json`）。
   - 在 `vite.config.js` 的 `manualChunks` 中移除對應的冗餘判斷。

### Step 3：讓 ESP32 `song.txt` 與 `TRACK01.WAV` 匯出排除打擊樂並對齊演奏模式（`src/utils/esp32SongExporter.js` & `src/services/audioOfflineRenderer.js` & `src/App.jsx`）
1. 在 `src/utils/esp32SongExporter.js` 中：
   - 在篩選 `rawNotes` 時，預設排除打擊樂事件（`!event?.isRest && (options.includePercussion === true || (!event?.isPercussion && Number(event?.channel) !== 9 && Number(event?.channel) !== 10))`），避免 MIDI Channel 10 的鼓組音符被強制吸附成 `C3 (48)` 並干擾 ESP32 VS1053B 的單音主旋律。
   - 若輸入的 `score` 與 `options.playbackMode` 有指定模式（如 `'solo'` / `'band'` / `'orchestra'`），可透過 `applyPlaybackMode(normalized, options.playbackMode, options.instrumentConfig)` 先過濾出有效發聲事件。
2. 在 `src/services/audioOfflineRenderer.js` 中：
   - 在 `renderScoreToWav()` 內取得 `normalized` 後，若 `options.playbackMode` 存在，先呼叫 `applyPlaybackMode(normalized, options.playbackMode, options.instrumentConfig)`，再過濾掉打擊樂或依設定渲染，確保使用者在界面上 Mute 的軌道不會出現在匯出的 WAV 檔中。
3. 在 `src/App.jsx` 中：
   - 將 `performanceMode` 與 `instrumentConfig` 一併傳入 `downloadTrack01Wav()` 與 `downloadEsp32SongTxt()` 的 `options` 中。

### Step 4：強化 `PracticeHud.jsx` 的 A-B 段落循環邊界保護
1. 在 `src/components/PracticeHud.jsx` 中：
   - 接收 `scoreTitle`（或監聽 `playbackState?.maxTime` 變化），當曲目切換時自動清除舊曲目的 `loopA`、`loopB` 與 `isLoopEnabled` 狀態。
   - 加入 `lastLoopSeekAtRef` 防抖鎖（例如 250ms 內不重複觸發 `onSeekToTime(loopA)`），避免非同步 Seek 尚未完成前被連續動畫幀重複呼叫。

### Step 5：工作區清理與最終發版驗收指令
1. 清除工作區內的臨時檔案（若存在）：`.aistudio/`、`風物之琴譜/工具與參考/Genlyre.lnk`，並確認 `.gitignore` 已忽略 `.aistudio/`、`.idx/`、`bun.lock`。
2. 依序執行以下驗收指令，確保 100% 通過：
   - `npm run test:unit`
   - `npm run build`（確認 `dist-fb/score-library/slim-json` 與 `dist-fb/sw.js`、`dist-fb/manifest.json` 存在）
   - `npm run build:pages`（確認 `dist-gh/404.html` 與靜態資源完整）
```

---

## 三、 正式上線前最後人工確認清單（Release Sign-off）

當上述 Prompt 執行完畢且測試全數綠燈後，你只需要做最後 3 件環境確認即可正式發布：

1. **GitHub Actions Secrets & Variables 檢查**：
   * 確認 GitHub Repository Settings 已設定 `VITE_FIREBASE_CONFIG`（Secret）與 `VITE_FIREBASE_APPCHECK_SITE_KEY`、`VITE_APP_ID`（Variables）。
2. **Firebase Console 安全設定檢查**：
   * 確認 Firebase Authentication 已啟用 **Anonymous（匿名登入）** 與 **Google 登入提供者**，並將正式網域（含 GitHub Pages 網域與 `guilty-corn.web.app`）加入 **Authorized domains（授權網域）**。
   * 部署最新規則：`npx firebase deploy --only firestore:rules,firestore:indexes,storage`。
3. **ESP32 實機 MicroSD 卡抽樣測試**：
   * 在網站點擊 `Download song.txt (ESP32)` 下載一首內建曲目（如《春日影》或《Surges》），放進 MicroSD 卡根目錄 `/song.txt`，插上 ESP32 + VS1053B 按下 Play 鍵確認單音旋律與休止符節奏正常。
