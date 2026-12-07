# Hina 樂譜資料規格契約與雲端遷移手冊

本文件定義 Universe Rhythm Recorder (`_hina`) 的正式樂譜資料結構（Slim V3.2、Editor V2.0、Canonical Runtime Events）、版本升級規則，以及 Firebase 雲端儲存與帳號遷移的一致性協定。對應實作位於 `src/utils/scoreSchema.js` 與 `src/services/firebase.js`。

---

## 1. Slim Score V3.2 (`version: "3.2-ultra-slim"`)

Slim V3.2 為高密度樂譜交換與 MIDI 往返（Round-Trip）保存格式。

### 頂層欄位契約

| 欄位 | 型別 | 必填 | 預設值 / 約束 | 說明 |
| --- | --- | --- | --- | --- |
| `version` | `string` | 是 | `"3.2-ultra-slim"` | 固定版本識別字串 |
| `columns` | `string[]` | 否 | `["startTick", "durationTicks", "note", "velocity", "trackId"]` | `notes` Tuple 前五欄的語義宣告 |
| `meta` | `object` | 否 | `{ title, sourceType, storageFormat }` | 標題、來源格式與附加參考資訊 |
| `transport` | `object` | 是 | `{ bpm: 120, timeSigNum: 4, timeSigDen: 4, resolution: 480 }` | `bpm` (1..1000)、`resolution` (正整數 PPQ) |
| `playback` | `object` | 否 | `{ tone, globalKeyOffset, scaleMode, reverb, tempoMap }` | 音色與變速 Tempo Map |
| `source` | `object` | 否 | `{ midi: [fileName, ppq, format, numTracks, signatures, globalEvents, trackNames] }` | 供無損 MIDI 往返匯出使用的原始標頭與全域事件 |
| `tracks` | `Array<Tuple>` | 是 | 最少 1 軌 | 軌道資訊與 Program Change 清單 |
| `notes` | `Array<Tuple>` | 是 | 可為空陣列（若含空白軌道） | 音符事件 Tuple 陣列 |

### Track Tuple 契約 (`tracks[i]`)

```ts
type SlimTrackTuple = [
  name: string,                  // [0] 軌道名稱
  channel: number,               // [1] MIDI Channel (0..15，Channel 9 為鼓組)
  instrumentName: string | null, // [2] 樂器識別字串 (如 "program-40")
  programNumber: number | null,  // [3] GM Program Number (0..127)；真正空白軌道為 null
  instrumentFamily: string | null, // [4] 樂器分類 (melody / harmony / bass / rhythm / null)
  sourceTrackIndex?: number,     // [5] 原始 MIDI 軌道索引 (>= 0)
  programChanges?: Array<{       // [6] 該軌道與通道上的 Program Change 事件序列
    tick: number,
    order: number,
    channel: number,
    programNumber: number,
  }>
];
```

### Note Tuple 契約 (`notes[i]`)

```ts
type SlimNoteTuple = [
  startTick: number,      // [0] 起始 Tick (>= 0)
  durationTicks: number,  // [1] 持續 Tick (> 0)
  pitch: number,          // [2] MIDI Note Number (0..127)
  velocity: number,       // [3] 正規化力度 (0..1)
  trackId: number,        // [4] 對應 tracks 陣列之索引 (0..tracks.length-1)
  noteOnOrder?: number,   // [5] 原始 MIDI 事件流中的 Note-On 順序
  noteOffOrder?: number   // [6] 原始 MIDI 事件流中的 Note-Off 順序
];
```

---

## 2. Editor Score V2.0 (`version: "2.0"`)

編輯器內部與結構化 JSON 譜面使用 `version: "2.0"`，由 `upgradeLegacyScoreToV20()` 統一升級舊版格式或 Slim 3.2。

* `tracks[]`：每個元素為物件 `{ id, name, channel, programNumber, sourceTrackIndex?, programChanges?, events: [] }`。
* `events[]`：每個元素至少具備 `startTick >= 0`、`durationTicks > 0`、`midi`（或按鍵 `k`）與 `velocity` (`0..1`)。

---

## 3. Canonical Runtime Events (`1.0-canonical-events`)

所有匯入來源經 `normalizeScoreSource()` 正規化後，送入 `PlaybackController` 的事件皆保證符合以下欄位：

* `tick` (`number >= 0`)、`durationTicks` (`number > 0`)
* `time` (`number >= 0`，依 Tempo Map 積分計算之秒數)、`durationSec` (`number > 0`)
* `v` (`number` in `0..1`，正規化力度)
* `trackId` (`string | number`)、`channel` (`number | null`)、`isPercussion` (`boolean`)
* `midi` (`number | null`)、`frequency` (`number | null`)、`midiProgramNumber` (`number | null`)

---

## 4. Firebase 雲端儲存與帳號生命週期協定

### 4.1 大型譜面版本化 Storage 路徑與回滾保護
* 當序列化後的譜面文件超過 `500 KB` 時，系統會將原始內容上傳至不可變的版本化路徑：
  `artifacts/{appId}/users/{uid}/scores/{scoreId}/score-{versionToken}.json`
* **失敗回滾不破壞舊檔**：若後續 Firestore `writeBatch.commit()` 失敗，系統僅刪除本次新建的 `score-{versionToken}.json`，原本已存在於線上的舊版本檔案保持完整，避免資料庫紀錄指向遺失的 Storage 物件。
* **提交成功後清理**：唯有在 Firestore `writeBatch.commit()` 成功後，系統才會背景清理上一版的舊 Storage 物件。
* **安全下載防護**：`fetchStoredScoreRawText()` 強制檢查下載網址的白名單網域、20 MB 大小上限與 15 秒逾時中止 (`AbortController`)。

### 4.2 私人譜面首次公開與更新規則
* 私人譜面首次透過 `publishScore()` 轉為公開時：
  * 私人譜面 (`users/{uid}/scores/{id}`) 保留其最初建立時的 `createdAt`。
  * 新建的公開譜面 (`publicScores/{publicId}`) 與公開摘要 (`publicScoreSummaries/{publicId}`) 使用當下 `serverTimestamp()` 作為 `createdAt`，符合 `firestore.rules` 對新建公開文件的 `createdAt == request.time` 要求。

### 4.3 匿名轉 Google 帳號遷移帳本 (`migrations/{migrationId}`)
* 當匿名使用者透過 `linkOrSignInWithGoogle()` 綁定已存在的 Google 帳號（觸發 `auth/credential-already-in-use`）時：
  1. 先完整讀取並載入匿名帳號下的所有譜面；若讀取失敗則立即中止切換，保留原匿名登入狀態。
  2. 在仍具備匿名 UID 權限時先行撤銷舊匿名公開副本，隨後切換至 Google 帳號並建立 `migrations/anon_{anonUid}_to_{googleUid}` 帳本。
  3. 逐筆追蹤遷移狀態（`pending` -> `in_progress` -> `completed` | `failed`），原先公開的譜面會以新 Google UID 重新發布公開。

### 4.4 安全帳號刪除順序 (`deleteUserAccountAndData`)
1. **確認身分與近期登入**：非匿名帳號若距離上次登入超過 5 分鐘，先在刪除任何資料前觸發 `reauthenticateWithPopup` 重新驗證；若驗證取消或失敗，雲端譜面 100% 保留。
2. **強制完整枚舉**：必須成功從 Firestore 取得完整待刪譜面集合（`requireCompleteEnumeration: true`）；若查詢失敗則立即中止，絕不只刪除畫面上已載入的部分列表。
3. **分批清理與刪除帳號**：以每批最多 400 筆操作清除私人譜面、摘要、公開副本與 Storage 物件，最後呼叫 `deleteUser()`。
