/**
 * ============================================================================
 * 檔案名稱: 06_universe_rhythm_pam8403_all_in_one.ino (v4.3 6聲部全音域和弦三鍵脫機版)
 * 專案主軸: MIDI -> 網頁「匯入匯出」分頁匯出 .txt -> MicroSD -> ESP32 DAC + PAM8403
 *           完整復刻原 MIDI 音域 (0~127 精準半音)、支援最多 6 聲部延音和弦、選配打擊脈衝 (D:) 與單音相容格式
 *           支援「三顆實體按鈕脫機操作」與「序列埠指令雙軌控制」
 *
 * 硬體腳位總表:
 *   - PAM8403 power+ -> ESP32 5V (VIN)
 *   - PAM8403 power- -> ESP32 GND (必接！電源地)
 *   - PAM8403 in L   -> ESP32 GPIO 25 (DAC1 左聲道)
 *   - PAM8403 in G   -> ESP32 GND (必接！音訊參考共地)
 *   - PAM8403 in R   -> ESP32 GPIO 26 (DAC2 右聲道)
 *   - 喇叭輸出        -> lout+/lout-、rout+/rout- 各自獨立，嚴禁接 GND
 *   - SSD1306 OLED   -> VCC: 3V3, GND: GND, SDA: GPIO 21, SCL: GPIO 32
 *   - MicroSD (VSPI) -> VCC: 5V,  GND: GND, CS: 5, SCK: 18, MISO: 19, MOSI: 23
 *   - 實體按鈕 (INPUT_PULLUP，四腳按鈕取對角線兩腳，另一腳全部接 GND):
 *       * 播放 / 暫停 -> GPIO 33 (已實機運作)
 *       * 上一首      -> GPIO 13 (v4.2 更新，取代原本找不到絲印的 GPIO 16)
 *       * 下一首      -> GPIO 4  (v4.2 更新，取代原本找不到絲印的 GPIO 17)
 * ============================================================================
 */

#include <Arduino.h>
#include <WiFi.h>
#include <SD.h>
#include <SPI.h>
#include <Wire.h>
#include <vector>
#include <math.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

// ==================== 1. 硬體腳位定義 ====================
#define SD_CS_PIN       5
#define SPI_SCK_PIN     18
#define SPI_MISO_PIN    19
#define SPI_MOSI_PIN    23

#define OLED_SDA_PIN    21
#define OLED_SCL_PIN    32
#define SCREEN_WIDTH    128
#define SCREEN_HEIGHT   64
#define OLED_I2C_ADDR   0x3C

#define DAC_LEFT_PIN    25
#define DAC_RIGHT_PIN   26
#define DAC_MID         128

// 三顆實體按鈕腳位（內建上拉電阻，按下時導通至 GND = LOW）
#define BTN_PLAY_PIN    33
#define BTN_PREV_PIN    13
#define BTN_NEXT_PIN    4
#define BTN_DEBOUNCE_MS 50

// 合成引擎參數（22.05 kHz 高速查表法，v4.3 支援最多 6 聲部延音和弦＋選配打擊脈衝混音）
#define MAX_CHORD_VOICES 6
#define SYNTH_SAMPLE_RATE 22050.0f
#define SYNTH_PERIOD_US   45

// ==================== 2. 系統狀態與按鍵去抖動結構 ====================
enum RunMode {
  MODE_MUTE     = 0, // 模式 0：靜音待機 (開機預設，防突發爆音)
  MODE_TXT_PLAY = 2, // 模式 2：MicroSD .txt 譜面連播 / 換歌演奏
  MODE_LIVE_KEY = 3  // 模式 3：21 鍵即時序列埠彈奏
};

enum BtnEvent {
  BTN_NONE = 0,
  BTN_PLAY = 1,
  BTN_PREV = 2,
  BTN_NEXT = 3
};

struct DebouncedBtn {
  uint8_t  pin;
  bool     lastReading;
  bool     stableState;
  uint32_t lastChangeMs;
};

DebouncedBtn hwButtons[3] = {
  { BTN_PLAY_PIN, HIGH, HIGH, 0 },
  { BTN_PREV_PIN, HIGH, HIGH, 0 },
  { BTN_NEXT_PIN, HIGH, HIGH, 0 }
};

BtnEvent pendingBtnEvent = BTN_NONE;

Adafruit_SSD1306 display(SCREEN_WIDTH, SCREEN_HEIGHT, &Wire, -1);
bool oledOK = false;
bool sdOK   = false;

RunMode currentMode = MODE_MUTE;
std::vector<String> txtPlaylist;
int currentTrackIdx = 0;
File currentSongFile;

// 256 點高速正弦波查表（範圍 -127 ~ +127）
int8_t sineLUT[256];

// 調音與音域參數（v4.3 預設完整直通原 MIDI 音域 A0~C8 / 21~108，不強制折音）
int   dacAmplitude    = 20;     // 安全範圍 4 ~ 45（搭配 PAM8403 旋鈕調整）
float speedScale      = 1.00f;  // 播放速度倍率 0.50x ~ 2.00x
bool  musicBoxTimbre  = true;   // true: 柔美音樂盒衰減音色 / false: 純淨正弦波
bool  speakerFoldMode = false;  // false: 完整復刻原 MIDI 音域 / true: 小喇叭保護折返 (48~96)
bool  loopSingle      = false;  // false: 全部循環 / true: 單曲循環
int   liveOctaveShift = 0;      // MODE_LIVE_KEY 八度移調 (-2 ~ +2)

void initSineLUT() {
  for (int i = 0; i < 256; i++) {
    float angle = (2.0f * M_PI * (float)i) / 256.0f;
    sineLUT[i] = (int8_t)lroundf(sinf(angle) * 127.0f);
  }
}

// ==================== 3. 輸入偵測（抗換行符 Bug + 實體按鍵去抖動） ====================
bool hasRealSerialCmd() {
  while (Serial.available()) {
    int c = Serial.peek();
    if (c == '\r' || c == '\n') {
      Serial.read();
    } else {
      return true;
    }
  }
  return false;
}

void pollButtons() {
  uint32_t now = millis();
  for (int i = 0; i < 3; i++) {
    bool reading = digitalRead(hwButtons[i].pin);
    if (reading != hwButtons[i].lastReading) {
      hwButtons[i].lastChangeMs = now;
      hwButtons[i].lastReading = reading;
    }
    if ((now - hwButtons[i].lastChangeMs) >= BTN_DEBOUNCE_MS) {
      if (reading != hwButtons[i].stableState) {
        hwButtons[i].stableState = reading;
        if (hwButtons[i].stableState == LOW && pendingBtnEvent == BTN_NONE) {
          pendingBtnEvent = (BtnEvent)(i + 1); // 1=PLAY, 2=PREV, 3=NEXT
        }
      }
    }
  }
}

bool shouldInterruptPlayback() {
  pollButtons();
  if (pendingBtnEvent != BTN_NONE) return true;
  if (hasRealSerialCmd()) return true;
  return false;
}

// ==================== 4. DAC 軟啟動與 22.05kHz 4 聲部和弦合成引擎 ====================
void softRampDAC(uint8_t fromVal, uint8_t toVal) {
  if (fromVal == toVal) {
    dacWrite(DAC_LEFT_PIN, toVal);
    dacWrite(DAC_RIGHT_PIN, toVal);
    return;
  }
  int step = (toVal > fromVal) ? 1 : -1;
  for (int v = fromVal; v != toVal; v += step) {
    dacWrite(DAC_LEFT_PIN, (uint8_t)v);
    dacWrite(DAC_RIGHT_PIN, (uint8_t)v);
    delay(2);
  }
  dacWrite(DAC_LEFT_PIN, toVal);
  dacWrite(DAC_RIGHT_PIN, toVal);
}

inline void lockDACMid() {
  dacWrite(DAC_LEFT_PIN, DAC_MID);
  dacWrite(DAC_RIGHT_PIN, DAC_MID);
}

float midiToFreq(int midiNote) {
  if (midiNote <= 0) return 0.0f;
  int note = constrain(midiNote, 12, 120);
  if (speakerFoldMode) {
    while (note < 48) note += 12;
    while (note > 96) note -= 12;
  }
  return 440.0f * powf(2.0f, (note - 69) / 12.0f);
}

bool waitSilence(uint32_t ms, bool allowInterrupt) {
  lockDACMid();
  uint32_t start = millis();
  while (millis() - start < ms) {
    if (allowInterrupt && shouldInterruptPlayback()) return false;
    delay(5);
  }
  return true;
}

bool playChordSmooth(
    const float* freqs,
    int voiceCount,
    uint32_t durationMs,
    bool leftOn,
    bool rightOn,
    bool allowInterrupt,
    int drumMidi = 0) {
  int validCount = 0;
  uint32_t phases[MAX_CHORD_VOICES] = {0};
  uint32_t steps[MAX_CHORD_VOICES]  = {0};
  bool useHarmonic[MAX_CHORD_VOICES] = {false};

  for (int v = 0; v < voiceCount && validCount < MAX_CHORD_VOICES; v++) {
    float f = freqs[v];
    if (f >= 24.0f && f <= 9500.0f) {
      // 32-bit 定點相位步進：(freq / sampleRate) * 2^32
      steps[validCount] = (uint32_t)((f * 4294967296.0f) / SYNTH_SAMPLE_RATE);
      // 超過 3500 Hz 自動關閉二次泛音，徹底避免高音區混疊破音
      useHarmonic[validCount] = musicBoxTimbre && (f <= 3500.0f);
      validCount++;
    }
  }

  bool hasDrum = (drumMidi > 0 && drumMidi <= 127);
  if (durationMs == 0 || (validCount == 0 && !hasDrum)) {
    return waitSilence(durationMs, allowInterrupt);
  }

  uint32_t totalSamples   = (uint32_t)((durationMs * SYNTH_SAMPLE_RATE) / 1000.0f);
  uint32_t attackSamples  = (uint32_t)(0.010f * SYNTH_SAMPLE_RATE);
  uint32_t releaseSamples = (uint32_t)(0.016f * SYNTH_SAMPLE_RATE);
  if (attackSamples + releaseSamples > totalSamples) {
    attackSamples  = totalSamples / 3;
    releaseSamples = totalSamples / 3;
  }

  // 6 聲部動態正規化，兼顧飽滿度與 8-bit DAC 防削波
  static const float voiceGainTable[MAX_CHORD_VOICES + 1] = {0.0f, 1.00f, 0.62f, 0.45f, 0.36f, 0.30f, 0.26f};
  const float perVoiceScale = (validCount > 0)
      ? ((voiceGainTable[validCount] * (float)dacAmplitude) / 127.0f)
      : 0.0f;

  // 選配打擊脈衝（D:36 大鼓快速降頻正弦 / D:38 小鼓與 D:42 鈸類短噪音脈衝）
  uint32_t drumSamples = 0;
  bool isKickDrum = (drumMidi == 35 || drumMidi == 36);
  bool isHatDrum  = (drumMidi == 42 || drumMidi == 44 || drumMidi == 46 || drumMidi >= 49);
  uint32_t kickPhase = 0;
  uint32_t lfsr = 0xACE1u ^ (uint32_t)(drumMidi * 131u);
  if (hasDrum) {
    float burstSec = isKickDrum ? 0.085f : (isHatDrum ? 0.040f : 0.070f);
    drumSamples = min(totalSamples, (uint32_t)(burstSec * SYNTH_SAMPLE_RATE));
  }

  float decayEnv = 1.0f;
  const float decayFactor = musicBoxTimbre ? 0.99991f : 1.0f;
  float lastEnv = 0.0f;

  uint32_t nextTick = micros();
  bool interrupted = false;

  for (uint32_t i = 0; i < totalSamples; i++) {
    // 每 ~2.9ms 檢查一次實體按鈕、Serial 與看門狗
    if ((i & 0x3F) == 0) {
      yield();
      if (allowInterrupt && shouldInterruptPlayback()) {
        interrupted = true;
        break;
      }
    }

    float env = decayEnv;
    if (i < attackSamples && attackSamples > 0) {
      env *= (float)i / (float)attackSamples;
    } else if (i >= totalSamples - releaseSamples && releaseSamples > 0) {
      env *= (float)(totalSamples - i) / (float)releaseSamples;
    }
    lastEnv = env;
    decayEnv *= decayFactor;

    int32_t mixed = 0;
    for (int v = 0; v < validCount; v++) {
      uint8_t idx1 = (uint8_t)(phases[v] >> 24);
      int32_t sample = sineLUT[idx1];
      if (useHarmonic[v]) {
        uint8_t idx2 = (uint8_t)((phases[v] >> 23) & 0xFF);
        sample = ((sample * 82) + (sineLUT[idx2] * 18)) / 100;
      }
      mixed += sample;
      phases[v] += steps[v];
    }

    int offset = (int)((float)mixed * perVoiceScale * env);

    if (hasDrum && i < drumSamples && drumSamples > 0) {
      float dEnv = 1.0f - ((float)i / (float)drumSamples);
      dEnv *= dEnv;
      int32_t dSample = 0;
      if (isKickDrum) {
        float kickHz = 48.0f + 92.0f * dEnv;
        kickPhase += (uint32_t)((kickHz * 4294967296.0f) / SYNTH_SAMPLE_RATE);
        dSample = sineLUT[(uint8_t)(kickPhase >> 24)];
      } else {
        uint32_t bit = ((lfsr >> 0) ^ (lfsr >> 2) ^ (lfsr >> 3) ^ (lfsr >> 5)) & 1u;
        lfsr = (lfsr >> 1) | (bit << 15);
        dSample = ((int32_t)(lfsr & 0xFF) - 128);
        if (isHatDrum) dSample = (dSample * 55) / 100;
      }
      offset += (int)((float)dSample * ((float)dacAmplitude * 0.45f / 127.0f) * dEnv);
    }

    uint8_t val = (uint8_t)constrain(DAC_MID + offset, 128 - 52, 128 + 52);

    dacWrite(DAC_LEFT_PIN,  leftOn  ? val : DAC_MID);
    dacWrite(DAC_RIGHT_PIN, rightOn ? val : DAC_MID);

    nextTick += SYNTH_PERIOD_US;
    while ((int32_t)(micros() - nextTick) < 0) {}
  }

  // 若中途被按鈕或指令中斷，執行 ~10ms 平滑淡出避免喇叭爆音
  if (interrupted && lastEnv > 0.01f && validCount > 0) {
    const uint32_t fadeSamples = 220;
    for (uint32_t j = 0; j < fadeSamples; j++) {
      float env = lastEnv * (1.0f - (float)j / (float)fadeSamples);
      int32_t mixed = 0;
      for (int v = 0; v < validCount; v++) {
        uint8_t idx1 = (uint8_t)(phases[v] >> 24);
        mixed += sineLUT[idx1];
        phases[v] += steps[v];
      }
      int offset = (int)((float)mixed * perVoiceScale * env);
      uint8_t val = (uint8_t)constrain(DAC_MID + offset, 76, 180);
      dacWrite(DAC_LEFT_PIN,  leftOn  ? val : DAC_MID);
      dacWrite(DAC_RIGHT_PIN, rightOn ? val : DAC_MID);
      delayMicroseconds(SYNTH_PERIOD_US);
    }
  }

  lockDACMid();
  return !interrupted;
}

bool playNoteSmooth(float freqHz, uint32_t durationMs, bool leftOn, bool rightOn, bool allowInterrupt) {
  float single[1] = { freqHz };
  return playChordSmooth(single, 1, durationMs, leftOn, rightOn, allowInterrupt, 0);
}

// ==================== 5. OLED 顯示 ====================
void updateOLED(const char* line1, const char* line2, const char* line3) {
  if (!oledOK) return;
  display.clearDisplay();
  display.setTextSize(1);
  display.setTextColor(SSD1306_WHITE);
  display.setCursor(0, 0);
  display.println(line1);
  display.drawLine(0, 12, 128, 12, SSD1306_WHITE);
  display.setCursor(0, 20);
  display.println(line2);
  display.drawLine(0, 44, 128, 44, SSD1306_WHITE);
  display.setCursor(0, 52);
  display.println(line3);
  display.display();
}

void refreshStatusOLED() {
  char statusBar[32];
  snprintf(statusBar, sizeof(statusBar), "A:%d %s %s",
           dacAmplitude, musicBoxTimbre ? "BOX" : "SIN", speakerFoldMode ? "FOLD" : "FULL");

  if (currentMode == MODE_MUTE) {
    if (txtPlaylist.empty()) {
      updateOLED("PAUSED / NO SD", "Check MicroSD .txt", statusBar);
    } else {
      String name = txtPlaylist[currentTrackIdx];
      if (name.startsWith("/")) name = name.substring(1);
      char header[32];
      snprintf(header, sizeof(header), "PAUSED [%d/%d]", currentTrackIdx + 1, (int)txtPlaylist.size());
      updateOLED(header, name.c_str(), "G33:Play G13/4:Track");
    }
  } else if (currentMode == MODE_TXT_PLAY) {
    if (txtPlaylist.empty()) {
      updateOLED("PLAY: NO .TXT", "No .txt on SD!", statusBar);
    } else {
      String name = txtPlaylist[currentTrackIdx];
      if (name.startsWith("/")) name = name.substring(1);
      char header[32];
      snprintf(header, sizeof(header), "PLAY [%d/%d] %s",
               currentTrackIdx + 1, (int)txtPlaylist.size(), loopSingle ? "1" : "ALL");
      updateOLED(header, name.c_str(), statusBar);
    }
  } else if (currentMode == MODE_LIVE_KEY) {
    char octBar[32];
    snprintf(octBar, sizeof(octBar), "OCT:%+d (< > =) 0:Exit", liveOctaveShift);
    updateOLED("MODE 3: 21-KEY", "Type z-m a-j q-u", octBar);
  }
}

// ==================== 6. MicroSD .txt 掃描與多音和弦播放控制 ====================
void closeCurrentSong() {
  if (currentSongFile) {
    currentSongFile.close();
  }
}

void scanTxtPlaylist() {
  txtPlaylist.clear();
  if (!sdOK) return;

  int preferredIdx = -1;
  File root = SD.open("/");
  if (!root) return;
  root.rewindDirectory();

  File f = root.openNextFile();
  while (f) {
    if (!f.isDirectory()) {
      String fname = String(f.name());
      if (!fname.startsWith("/")) fname = "/" + fname;
      String lower = fname;
      lower.toLowerCase();
      if (lower.endsWith(".txt") && !fname.startsWith("/.")) {
        if (fname.equalsIgnoreCase("/song.txt")) {
          preferredIdx = (int)txtPlaylist.size();
        }
        txtPlaylist.push_back(fname);
      }
    }
    f.close();
    f = root.openNextFile();
  }
  root.close();

  if (preferredIdx > 0) {
    String songPath = txtPlaylist[preferredIdx];
    txtPlaylist.erase(txtPlaylist.begin() + preferredIdx);
    txtPlaylist.insert(txtPlaylist.begin(), songPath);
  }

  Serial.printf("[SD] 掃描完成，共找到 %d 首 .txt 譜面：\n", (int)txtPlaylist.size());
  for (size_t i = 0; i < txtPlaylist.size(); i++) {
    Serial.printf("  [%d] %s\n", (int)i + 1, txtPlaylist[i].c_str());
  }
}

bool openTrack(int idx) {
  closeCurrentSong();
  if (txtPlaylist.empty()) {
    scanTxtPlaylist();
    if (txtPlaylist.empty()) {
      Serial.println("[錯誤] SD 卡根目錄找不到任何 .txt 譜面檔！");
      return false;
    }
  }
  currentTrackIdx = (idx + (int)txtPlaylist.size()) % (int)txtPlaylist.size();
  String path = txtPlaylist[currentTrackIdx];
  currentSongFile = SD.open(path.c_str());
  if (!currentSongFile) {
    Serial.printf("[錯誤] 無法開啟 %s\n", path.c_str());
    return false;
  }
  Serial.printf("[播放] [%d/%d] %s (Amp=%d, Speed=%.2fx, Range=%s)\n",
                currentTrackIdx + 1, (int)txtPlaylist.size(),
                path.c_str(), dacAmplitude, speedScale,
                speakerFoldMode ? "Folded" : "Full MIDI");
  refreshStatusOLED();
  return true;
}

void actionTogglePlayPause() {
  if (currentMode == MODE_TXT_PLAY) {
    closeCurrentSong();
    currentMode = MODE_MUTE;
    lockDACMid();
    Serial.println("[暫停] 已停止播放並鎖定靜音。");
    refreshStatusOLED();
  } else {
    currentMode = MODE_TXT_PLAY;
    if (!openTrack(currentTrackIdx)) {
      currentMode = MODE_MUTE;
      refreshStatusOLED();
    }
  }
}

void actionNextTrack() {
  if (txtPlaylist.empty()) scanTxtPlaylist();
  if (!txtPlaylist.empty()) {
    currentMode = MODE_TXT_PLAY;
    openTrack(currentTrackIdx + 1);
  } else {
    refreshStatusOLED();
  }
}

void actionPrevTrack() {
  if (txtPlaylist.empty()) scanTxtPlaylist();
  if (!txtPlaylist.empty()) {
    currentMode = MODE_TXT_PLAY;
    openTrack(currentTrackIdx - 1);
  } else {
    refreshStatusOLED();
  }
}

/**
 * 支援舊版單音格式 (60,240,10)、v4.3 6 聲部和弦 (48+60+64+67+72+76,240,10) 與選配打擊脈衝 (D:36)
 */
bool parseCsvChordLine(
    String line,
    int* midiNotesOut,
    int &noteCountOut,
    int &drumMidiOut,
    uint32_t &durOut,
    uint32_t &gapOut) {
  line.trim();
  if (line.length() == 0) return false;
  if (line.startsWith("#") || line.startsWith("//")) return false;
  if (!isDigit(line[0]) && line[0] != 'D' && line[0] != 'd') return false;

  int c1 = line.indexOf(',');
  if (c1 < 0) return false;
  int c2 = line.indexOf(',', c1 + 1);

  String noteSpec = line.substring(0, c1);
  noteSpec.trim();

  noteCountOut = 0;
  drumMidiOut = 0;
  int startPos = 0;
  while (startPos < (int)noteSpec.length()) {
    int plusPos = noteSpec.indexOf('+', startPos);
    String token = (plusPos < 0) ? noteSpec.substring(startPos) : noteSpec.substring(startPos, plusPos);
    token.trim();
    if (token.startsWith("D:") || token.startsWith("d:")) {
      int dVal = token.substring(2).toInt();
      if (dVal > 0 && dVal <= 127 && drumMidiOut == 0) {
        drumMidiOut = dVal;
      }
    } else if (noteCountOut < MAX_CHORD_VOICES) {
      int midiVal = token.toInt();
      if (midiVal > 0 && midiVal <= 127) {
        midiNotesOut[noteCountOut++] = midiVal;
      }
    }
    if (plusPos < 0) break;
    startPos = plusPos + 1;
  }

  if (c2 < 0) {
    durOut = (uint32_t)line.substring(c1 + 1).toInt();
    gapOut = 20;
  } else {
    durOut = (uint32_t)line.substring(c1 + 1, c2).toInt();
    gapOut = (uint32_t)line.substring(c2 + 1).toInt();
  }

  if (durOut == 0 && gapOut == 0) return false;
  if (durOut > 10000) durOut = 10000;
  if (gapOut > 5000)  gapOut = 5000;
  return true;
}

void stepTxtPlayback() {
  if (!currentSongFile) {
    if (!openTrack(currentTrackIdx)) {
      currentMode = MODE_MUTE;
      refreshStatusOLED();
      return;
    }
  }

  if (!currentSongFile.available()) {
    closeCurrentSong();
    Serial.println("[完成] 本曲播放結束，切換下一首...");
    if (!waitSilence(600, true)) return;
    if (!loopSingle) {
      currentTrackIdx = (currentTrackIdx + 1) % (int)txtPlaylist.size();
    }
    openTrack(currentTrackIdx);
    return;
  }

  String line = currentSongFile.readStringUntil('\n');
  int midiNotes[MAX_CHORD_VOICES] = {0};
  int noteCount = 0;
  int drumMidi = 0;
  uint32_t durMs = 0, gapMs = 0;
  if (!parseCsvChordLine(line, midiNotes, noteCount, drumMidi, durMs, gapMs)) return;

  uint32_t scaledDur = (uint32_t)max(20.0f, (float)durMs / speedScale);
  uint32_t scaledGap = (uint32_t)((float)gapMs / speedScale);

  if (noteCount <= 0 && drumMidi <= 0) {
    waitSilence(scaledDur + scaledGap, true);
  } else {
    float freqs[MAX_CHORD_VOICES] = {0};
    for (int i = 0; i < noteCount; i++) {
      freqs[i] = midiToFreq(midiNotes[i]);
    }
    if (!playChordSmooth(freqs, noteCount, scaledDur, true, true, true, drumMidi)) return;
    if (scaledGap > 0) {
      waitSilence(scaledGap, true);
    }
  }
}

// ==================== 7. 21 鍵對照與自檢 ====================
int keyCharToMidi(char c) {
  c = tolower(c);
  switch (c) {
    case 'z': return 48; case 'x': return 50; case 'c': return 52;
    case 'v': return 53; case 'b': return 55; case 'n': return 57; case 'm': return 59;
    case 'a': return 60; case 's': return 62; case 'd': return 64;
    case 'f': return 65; case 'g': return 67; case 'h': return 69; case 'j': return 71;
    case 'q': return 72; case 'w': return 74; case 'e': return 76;
    case 'r': return 77; case 't': return 79; case 'y': return 81; case 'u': return 83;
    default:  return -1;
  }
}

void runGentleSpeakerTest() {
  closeCurrentSong();
  currentMode = MODE_MUTE;
  hasRealSerialCmd();
  Serial.printf("\n[自檢] 開始安全低振幅立體聲＋和弦測試 (Amp=%d)...\n", dacAmplitude);

  updateOLED("TEST: LEFT CH", "GPIO 25 -> in L", "440Hz (A4)");
  Serial.println("  1/4 左喇叭 (GPIO 25 -> in L) 440Hz...");
  if (!playNoteSmooth(440.0f, 700, true, false, true)) { refreshStatusOLED(); return; }
  if (!waitSilence(200, true)) { refreshStatusOLED(); return; }

  updateOLED("TEST: RIGHT CH", "GPIO 26 -> in R", "523Hz (C5)");
  Serial.println("  2/4 右喇叭 (GPIO 26 -> in R) 523Hz...");
  if (!playNoteSmooth(523.25f, 700, false, true, true)) { refreshStatusOLED(); return; }
  if (!waitSilence(200, true)) { refreshStatusOLED(); return; }

  updateOLED("TEST: POLY CHORD", "C4 + E4 + G4 + C5", "4-Voice Mix");
  Serial.println("  3/4 雙聲道 4 聲部和弦 (C4+E4+G4+C5)...");
  const float chord[] = {261.63f, 329.63f, 392.00f, 523.25f};
  if (!playChordSmooth(chord, 4, 900, true, true, true)) { refreshStatusOLED(); return; }
  if (!waitSilence(200, true)) { refreshStatusOLED(); return; }

  updateOLED("TEST: HIGH NOTE", "C6 -> C7 Clean", "Anti-Aliased");
  Serial.println("  4/4 高音清澈度測試 (C6 -> C7)...");
  if (!playNoteSmooth(1046.50f, 400, true, true, true)) { refreshStatusOLED(); return; }
  if (!waitSilence(80, true)) { refreshStatusOLED(); return; }
  if (!playNoteSmooth(2093.00f, 450, true, true, true)) { refreshStatusOLED(); return; }

  lockDACMid();
  Serial.println("[自檢] 測試結束，已回到待機靜音。");
  refreshStatusOLED();
}

void printHelpMenu() {
  Serial.println("\n========= Serial & 實體三鍵操作速查 (v4.3 6聲部全音域和弦版) =========");
  Serial.println("  [實體鍵] GPIO 33 : 播放 / 暫停");
  Serial.println("  [實體鍵] GPIO 13 : 上一首 | GPIO 4 : 下一首");
  Serial.println("  [序列埠] '0' : 靜音鎖定 | 't' : 立體聲+和弦自檢 | '2' : 播放/暫停");
  Serial.println("  [序列埠] 'n'/'b' : 下一首/上一首 | 'l' : 列出 SD 檔 | 'w' : 切音色");
  Serial.println("  [序列埠] 'f' : 切換完整原曲音域 / 小喇叭折返模式");
  Serial.println("  [序列埠] '['/']' : 調速度 | '-'/'+' : 調振幅 | 'r' : 單曲/全部循環");
  Serial.println("  [序列埠] '3' : 21 鍵即時彈奏 ('<'/'>' 升降八度, '=' 歸零, '0' 退出)");
  Serial.println("======================================================================\n");
}

// ==================== 8. 處理實體按鈕與序列埠指令 ====================
void handleButtonEvents() {
  pollButtons();
  if (pendingBtnEvent == BTN_NONE) return;

  BtnEvent ev = pendingBtnEvent;
  pendingBtnEvent = BTN_NONE;

  switch (ev) {
    case BTN_PLAY:
      Serial.println("[實體鍵] 按下「播放 / 暫停」(GPIO 33)");
      actionTogglePlayPause();
      break;
    case BTN_PREV:
      Serial.println("[實體鍵] 按下「上一首」(GPIO 13)");
      actionPrevTrack();
      break;
    case BTN_NEXT:
      Serial.println("[實體鍵] 按下「下一首」(GPIO 4)");
      actionNextTrack();
      break;
    default:
      break;
  }
}

void handleSerialCommands() {
  while (hasRealSerialCmd()) {
    char c = Serial.read();

    if (currentMode == MODE_LIVE_KEY) {
      if (c == '0') {
        currentMode = MODE_MUTE;
        lockDACMid();
        Serial.println("[模式 0] 已退出 21 鍵彈奏並鎖定靜音。");
        refreshStatusOLED();
        return;
      }
      if (c == '<' || c == ',') {
        liveOctaveShift = constrain(liveOctaveShift - 1, -2, 2);
        Serial.printf("[模式 3] 八度移調：%d\n", liveOctaveShift);
        refreshStatusOLED();
        continue;
      }
      if (c == '>' || c == '.') {
        liveOctaveShift = constrain(liveOctaveShift + 1, -2, 2);
        Serial.printf("[模式 3] 八度移調：%+d\n", liveOctaveShift);
        refreshStatusOLED();
        continue;
      }
      if (c == '=') {
        liveOctaveShift = 0;
        Serial.println("[模式 3] 八度移調已歸零 (0)");
        refreshStatusOLED();
        continue;
      }
      if (c == ' ') {
        waitSilence(180, false);
        continue;
      }
      int midi = keyCharToMidi(c);
      if (midi > 0) {
        int shifted = constrain(midi + liveOctaveShift * 12, 21, 108);
        Serial.printf("  彈奏 '%c' -> MIDI %d (OCT %+d)\n", c, shifted, liveOctaveShift);
        playNoteSmooth(midiToFreq(shifted), 300, true, true, false);
        waitSilence(40, false);
      }
      continue;
    }

    switch (c) {
      case '0':
        closeCurrentSong();
        currentMode = MODE_MUTE;
        lockDACMid();
        Serial.println("[模式 0] 靜音鎖定 (DAC=128)。");
        refreshStatusOLED();
        break;
      case '2':
      case 'p':
      case 'P':
        actionTogglePlayPause();
        break;
      case 'n':
      case 'N':
        actionNextTrack();
        break;
      case 'b':
      case 'B':
        actionPrevTrack();
        break;
      case 'l':
      case 'L':
        scanTxtPlaylist();
        refreshStatusOLED();
        break;
      case '+':
      case '=':
        dacAmplitude = constrain(dacAmplitude + 3, 4, 45);
        Serial.printf("[音量] 數位振幅 = %d / 45\n", dacAmplitude);
        refreshStatusOLED();
        break;
      case '-':
      case '_':
        dacAmplitude = constrain(dacAmplitude - 3, 4, 45);
        Serial.printf("[音量] 數位振幅 = %d / 45\n", dacAmplitude);
        refreshStatusOLED();
        break;
      case ']':
        speedScale = constrain(speedScale + 0.10f, 0.50f, 2.00f);
        Serial.printf("[速度] 播放倍率 = %.2fx\n", speedScale);
        refreshStatusOLED();
        break;
      case '[':
        speedScale = constrain(speedScale - 0.10f, 0.50f, 2.00f);
        Serial.printf("[速度] 播放倍率 = %.2fx\n", speedScale);
        refreshStatusOLED();
        break;
      case 'w':
      case 'W':
        musicBoxTimbre = !musicBoxTimbre;
        Serial.printf("[音色] 切換為：%s\n", musicBoxTimbre ? "音樂盒柔音 (BOX)" : "純淨正弦波 (SIN)");
        refreshStatusOLED();
        break;
      case 'f':
      case 'F':
        speakerFoldMode = !speakerFoldMode;
        Serial.printf("[音域] 切換為：%s\n", speakerFoldMode ? "小喇叭保護折返 (48~96)" : "完整復刻原 MIDI 音域 (FULL)");
        refreshStatusOLED();
        break;
      case 'r':
      case 'R':
        loopSingle = !loopSingle;
        Serial.printf("[循環] 切換為：%s\n", loopSingle ? "單曲循環" : "全部連播");
        refreshStatusOLED();
        break;
      case 't':
      case 'T':
        runGentleSpeakerTest();
        break;
      case '3':
        closeCurrentSong();
        currentMode = MODE_LIVE_KEY;
        lockDACMid();
        Serial.println("[模式 3] 進入 21 鍵即時彈奏（輸入 0 或按實體播放鍵退出）。");
        refreshStatusOLED();
        break;
      case 'h':
      case 'H':
      case '?':
        printHelpMenu();
        break;
    }
  }
}

// ==================== 9. 初始化與主迴圈 ====================
void setup() {
  WiFi.disconnect(true);
  WiFi.mode(WIFI_OFF);
  btStop();

  initSineLUT();

  // 初始化三顆實體按鈕（內建上拉電阻）
  pinMode(BTN_PLAY_PIN, INPUT_PULLUP);
  pinMode(BTN_PREV_PIN, INPUT_PULLUP);
  pinMode(BTN_NEXT_PIN, INPUT_PULLUP);

  softRampDAC(0, DAC_MID);

  Serial.begin(115200);
  delay(400);
  Serial.println("\n=============================================================");
  Serial.println("  Universe Rhythm — ESP32 + PAM8403 (v4.3 6聲部全音域和弦三鍵版)");
  Serial.println("=============================================================");

  Wire.begin(OLED_SDA_PIN, OLED_SCL_PIN, 100000);
  if (display.begin(SSD1306_SWITCHCAPVCC, OLED_I2C_ADDR)) {
    oledOK = true;
    Serial.println("[OK] SSD1306 OLED (GPIO 21/32) 初始化成功");
    updateOLED("Universe Rhythm", "v4.3 6-Voice Full", "Init MicroSD...");
  } else {
    oledOK = false;
    Serial.println("[提示] 未偵測到 OLED，略過顯示繼續執行");
  }

  SPI.begin(SPI_SCK_PIN, SPI_MISO_PIN, SPI_MOSI_PIN, SD_CS_PIN);
  if (SD.begin(SD_CS_PIN, SPI, 4000000)) {
    sdOK = true;
    Serial.println("[OK] MicroSD 掛載成功！");
    scanTxtPlaylist();
  } else {
    sdOK = false;
    Serial.println("[警告] MicroSD 掛載失敗！請檢查 CS=5/18/19/23 與 5V 供電");
  }

  printHelpMenu();
  refreshStatusOLED();
}

void loop() {
  handleButtonEvents();
  handleSerialCommands();

  if (currentMode == MODE_TXT_PLAY) {
    stepTxtPlayback();
  } else {
    delay(10);
  }
}