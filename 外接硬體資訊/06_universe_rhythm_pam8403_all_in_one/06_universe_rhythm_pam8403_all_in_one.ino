/**
 * ============================================================================
 * 檔案名稱: 06_universe_rhythm_pam8403_all_in_one.ino (v4.1 PAM8403 實體三鍵脫機版)
 * 專案主軸: MIDI -> 網頁「05 譜面轉換」匯出 .txt -> MicroSD -> ESP32 DAC + PAM8403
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
 *   - 實體按鈕 (INPUT_PULLUP，另一腳全部接 GND):
 *       * 播放 / 暫停 -> GPIO 33
 *       * 上一首      -> GPIO 16
 *       * 下一首      -> GPIO 17
 *       * (預留第4鍵) -> GPIO 13 (未來可擴充切換模式 / 音色)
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
#define BTN_PREV_PIN    16
#define BTN_NEXT_PIN    17
// #define BTN_MODE_PIN 13   // 預留第 4 顆按鈕腳位（之後需要再啟用）
#define BTN_DEBOUNCE_MS 50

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

// 安全調音參數（振幅預設 18，搭配綠色旋鈕 1/4 圈）
int   dacAmplitude   = 18;     // 安全範圍 4 ~ 45
float speedScale     = 1.00f;  // 播放速度倍率 0.50x ~ 2.00x
bool  musicBoxTimbre = true;   // true: 柔美音樂盒衰減音色 / false: 純淨正弦波
bool  protectBass    = true;   // 低頻護盆：低於 MIDI 48 (C3) 自動升八度
bool  loopSingle     = false;  // false: 全部循環 / true: 單曲循環

// ==================== 3. 輸入偵測（抗換行符 Bug + 實體按鍵去抖動） ====================
// 自動丟棄殘留的 \r 與 \n，避免序列埠 Enter 換行符誤中斷播放或自檢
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

// 非阻塞式掃描 3 顆實體按鍵（50ms 去抖動，僅在按下瞬間觸發一次）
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

// 播音或靜音等待期間，檢查是否有任何實體按鈕或序列埠指令需要立刻中斷
bool shouldInterruptPlayback() {
  pollButtons();
  if (pendingBtnEvent != BTN_NONE) return true;
  if (hasRealSerialCmd()) return true;
  return false;
}

// ==================== 4. DAC 軟啟動與無爆音合成引擎 ====================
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
  if (protectBass && midiNote > 0) {
    while (midiNote < 48) midiNote += 12;
  }
  while (midiNote > 96) midiNote -= 12;
  return 440.0f * powf(2.0f, (midiNote - 69) / 12.0f);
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

bool playNoteSmooth(float freqHz, uint32_t durationMs, bool leftOn, bool rightOn, bool allowInterrupt) {
  if (durationMs == 0 || freqHz < 40.0f) {
    return waitSilence(durationMs, allowInterrupt);
  }

  const float sampleRate = 15625.0f;
  const uint32_t periodUs = 64;

  uint32_t totalSamples   = (uint32_t)((durationMs * sampleRate) / 1000.0f);
  uint32_t attackSamples  = (uint32_t)(0.012f * sampleRate);
  uint32_t releaseSamples = (uint32_t)(0.018f * sampleRate);
  if (attackSamples + releaseSamples > totalSamples) {
    attackSamples  = totalSamples / 3;
    releaseSamples = totalSamples / 3;
  }

  float phase1 = 0.0f;
  float phase2 = 0.0f;
  const float step1 = (2.0f * M_PI * freqHz) / sampleRate;
  const float step2 = step1 * 2.0f;

  float decayEnv = 1.0f;
  const float decayFactor = musicBoxTimbre ? 0.99988f : 1.0f;
  float lastEnv = 0.0f;

  uint32_t nextTick = micros();
  bool interrupted = false;

  for (uint32_t i = 0; i < totalSamples; i++) {
    // 每 ~4ms 檢查一次實體按鈕、Serial 與看門狗，確保按鍵即時反應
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

    float wave = musicBoxTimbre
                 ? (sinf(phase1) + 0.22f * sinf(phase2)) * 0.81f
                 : sinf(phase1);

    int offset = (int)(wave * env * (float)dacAmplitude);
    uint8_t val = (uint8_t)constrain(DAC_MID + offset, 128 - 50, 128 + 50);

    dacWrite(DAC_LEFT_PIN,  leftOn  ? val : DAC_MID);
    dacWrite(DAC_RIGHT_PIN, rightOn ? val : DAC_MID);

    phase1 += step1;
    if (phase1 >= 2.0f * M_PI) phase1 -= 2.0f * M_PI;
    phase2 += step2;
    if (phase2 >= 2.0f * M_PI) phase2 -= 2.0f * M_PI;

    nextTick += periodUs;
    while ((int32_t)(micros() - nextTick) < 0) {}
  }

  // 若中途被按鈕或指令中斷，執行 10ms 平滑收尾避免喇叭爆音
  if (interrupted && lastEnv > 0.01f) {
    const uint32_t fadeSamples = 156;
    for (uint32_t j = 0; j < fadeSamples; j++) {
      float env = lastEnv * (1.0f - (float)j / (float)fadeSamples);
      float wave = sinf(phase1);
      uint8_t val = (uint8_t)constrain(DAC_MID + (int)(wave * env * (float)dacAmplitude), 78, 178);
      dacWrite(DAC_LEFT_PIN,  leftOn  ? val : DAC_MID);
      dacWrite(DAC_RIGHT_PIN, rightOn ? val : DAC_MID);
      phase1 += step1;
      if (phase1 >= 2.0f * M_PI) phase1 -= 2.0f * M_PI;
      delayMicroseconds(periodUs);
    }
  }

  lockDACMid();
  return !interrupted;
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
  snprintf(statusBar, sizeof(statusBar), "Amp:%d x%.2f %s",
           dacAmplitude, speedScale, musicBoxTimbre ? "BOX" : "SIN");

  if (currentMode == MODE_MUTE) {
    if (txtPlaylist.empty()) {
      updateOLED("PAUSED / NO SD", "Check MicroSD .txt", statusBar);
    } else {
      String name = txtPlaylist[currentTrackIdx];
      if (name.startsWith("/")) name = name.substring(1);
      char header[32];
      snprintf(header, sizeof(header), "PAUSED [%d/%d]", currentTrackIdx + 1, (int)txtPlaylist.size());
      updateOLED(header, name.c_str(), "Press PLAY (G33)");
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
    updateOLED("MODE 3: 21-KEY", "Type z-m a-j q-u", "PLAY Btn / 0 Exit");
  }
}

// ==================== 6. MicroSD .txt 掃描與播放控制 ====================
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
  Serial.printf("[播放] [%d/%d] %s (Amp=%d, Speed=%.2fx)\n",
                currentTrackIdx + 1, (int)txtPlaylist.size(),
                path.c_str(), dacAmplitude, speedScale);
  refreshStatusOLED();
  return true;
}

// 統一封裝「播放/暫停」、「上一首」、「下一首」，供實體按鍵與序列埠共用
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

bool parseCsvNoteLine(String line, int &midiOut, uint32_t &durOut, uint32_t &gapOut) {
  line.trim();
  if (line.length() == 0) return false;
  if (line.startsWith("#") || line.startsWith("//")) return false;
  if (!isDigit(line[0])) return false;

  int c1 = line.indexOf(',');
  if (c1 < 0) return false;
  int c2 = line.indexOf(',', c1 + 1);

  midiOut = line.substring(0, c1).toInt();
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
  int midiNote = 0;
  uint32_t durMs = 0, gapMs = 0;
  if (!parseCsvNoteLine(line, midiNote, durMs, gapMs)) return;

  uint32_t scaledDur = (uint32_t)max(20.0f, (float)durMs / speedScale);
  uint32_t scaledGap = (uint32_t)((float)gapMs / speedScale);

  if (midiNote <= 0) {
    waitSilence(scaledDur + scaledGap, true);
  } else {
    float freq = midiToFreq(midiNote);
    if (!playNoteSmooth(freq, scaledDur, true, true, true)) return;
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
  hasRealSerialCmd(); // 清空殘留換行符，避免誤中斷
  Serial.printf("\n[自檢] 開始安全低振幅純音測試 (Amp=%d)...\n", dacAmplitude);

  updateOLED("TEST: LEFT CH", "GPIO 25 -> in L", "440Hz (A4)");
  Serial.println("  1/3 左喇叭 (GPIO 25 -> in L) 440Hz...");
  if (!playNoteSmooth(440.0f, 900, true, false, true)) { refreshStatusOLED(); return; }
  if (!waitSilence(250, true)) { refreshStatusOLED(); return; }

  updateOLED("TEST: RIGHT CH", "GPIO 26 -> in R", "523Hz (C5)");
  Serial.println("  2/3 右喇叭 (GPIO 26 -> in R) 523Hz...");
  if (!playNoteSmooth(523.25f, 900, false, true, true)) { refreshStatusOLED(); return; }
  if (!waitSilence(250, true)) { refreshStatusOLED(); return; }

  updateOLED("TEST: STEREO", "Both Speakers", "C4-E4-G4-C5");
  Serial.println("  3/3 雙聲道立體聲琶音...");
  const float arp[] = {261.63f, 329.63f, 392.00f, 523.25f};
  for (int i = 0; i < 4; i++) {
    if (!playNoteSmooth(arp[i], 320, true, true, true)) break;
    if (!waitSilence(60, true)) break;
  }

  lockDACMid();
  Serial.println("[自檢] 測試結束，已回到待機靜音。");
  refreshStatusOLED();
}

void printHelpMenu() {
  Serial.println("\n============== Serial & 實體三鍵操作速查 (v4.1 脫機版) ==============");
  Serial.println("  [實體鍵] GPIO 33 : 播放 / 暫停");
  Serial.println("  [實體鍵] GPIO 16 : 上一首");
  Serial.println("  [實體鍵] GPIO 17 : 下一首");
  Serial.println("  [序列埠] '0' : 靜音鎖定 | 't' : 左右聲道自檢 | '2' : 播放/暫停");
  Serial.println("  [序列埠] 'n'/'b' : 下一首/上一首 | 'l' : 列出 SD 檔 | 'w' : 切音色");
  Serial.println("  [序列埠] '['/']' : 調速度 | '-'/'+' : 調振幅 | 'r' : 單曲/全部循環");
  Serial.println("  [序列埠] '3' : 21 鍵即時彈奏 ('0' 退出) | 'h' : 顯示本說明");
  Serial.println("=====================================================================\n");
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
      Serial.println("[實體鍵] 按下「上一首」(GPIO 16)");
      actionPrevTrack();
      break;
    case BTN_NEXT:
      Serial.println("[實體鍵] 按下「下一首」(GPIO 17)");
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
      if (c == ' ') {
        waitSilence(180, false);
        continue;
      }
      int midi = keyCharToMidi(c);
      if (midi > 0) {
        Serial.printf("  彈奏 '%c' -> MIDI %d\n", c, midi);
        playNoteSmooth(midiToFreq(midi), 300, true, true, false);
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

  // 初始化三顆實體按鈕（內建上拉電阻）
  pinMode(BTN_PLAY_PIN, INPUT_PULLUP);
  pinMode(BTN_PREV_PIN, INPUT_PULLUP);
  pinMode(BTN_NEXT_PIN, INPUT_PULLUP);

  softRampDAC(0, DAC_MID);

  Serial.begin(115200);
  delay(400);
  Serial.println("\n=======================================================");
  Serial.println("  Universe Rhythm — ESP32 + PAM8403 (v4.1 三鍵脫機版)");
  Serial.println("=======================================================");

  Wire.begin(OLED_SDA_PIN, OLED_SCL_PIN, 100000);
  if (display.begin(SSD1306_SWITCHCAPVCC, OLED_I2C_ADDR)) {
    oledOK = true;
    Serial.println("[OK] SSD1306 OLED (GPIO 21/32) 初始化成功");
    updateOLED("Universe Rhythm", "v4.1 3-Btn Ready", "Init MicroSD...");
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