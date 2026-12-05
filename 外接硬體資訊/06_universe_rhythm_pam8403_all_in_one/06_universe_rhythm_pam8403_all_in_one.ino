/**
 * ============================================================================
 * 檔案名稱: 06_universe_rhythm_pam8403_all_in_one.ino (v4.0 純 .txt 抗震降噪穩健版)
 * 專案主軸: MIDI -> 網頁「05 譜面轉換」匯出 .txt -> MicroSD -> ESP32 DAC + PAM8403
 *
 * 硬體腳位 (完全對齊接線圖，免改線):
 *   - PAM8403 power+ -> ESP32 5V (VIN)
 *   - PAM8403 power- -> ESP32 GND (必接！電源地)
 *   - PAM8403 in L   -> ESP32 GPIO 25 (DAC1 左聲道)
 *   - PAM8403 in G   -> ESP32 GND (必接！音訊參考共地，未接會產生大雜音)
 *   - PAM8403 in R   -> ESP32 GPIO 26 (DAC2 右聲道)
 *   - 喇叭輸出        -> lout+/lout-、rout+/rout- 各自獨立，嚴禁接 GND
 *   - SSD1306 OLED   -> VCC: 3V3, GND: GND, SDA: GPIO 21, SCL: GPIO 32
 *   - MicroSD (VSPI) -> VCC: 5V,  GND: GND, CS: 5, SCK: 18, MISO: 19, MOSI: 23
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

// ==================== 2. 音訊抗震與系統狀態 ====================
enum RunMode {
  MODE_MUTE     = 0, // 模式 0：靜音鎖定 (檢驗硬體底噪與共地)
  MODE_TXT_PLAY = 2, // 模式 2：MicroSD .txt 譜面連播 / 換歌演奏
  MODE_LIVE_KEY = 3  // 模式 3：21 鍵即時序列埠彈奏
};

Adafruit_SSD1306 display(SCREEN_WIDTH, SCREEN_HEIGHT, &Wire, -1);
bool oledOK = false;
bool sdOK   = false;

RunMode currentMode = MODE_MUTE; // 開機預設靜音鎖定，防突發爆音
std::vector<String> txtPlaylist;
int currentTrackIdx = 0;
File currentSongFile;

// 安全調音參數（振幅壓低至 18，徹底消除 PAM8403 過載與喇叭狂震）
int   dacAmplitude   = 18;     // 安全範圍 4 ~ 45 (預設 18，搭配綠色旋鈕 1/4 圈)
float speedScale     = 1.00f;  // 播放速度倍率 0.50x ~ 2.00x
bool  musicBoxTimbre = true;   // true: 柔美音樂盒衰減音色 / false: 純淨正弦波
bool  protectBass    = true;   // 低頻護盆：低於 MIDI 48 (C3) 自動升八度
bool  loopSingle     = false;  // false: 全部循環 / true: 單曲循環

// ==================== 3. DAC 軟啟動與無爆音合成引擎 ====================
// 緩慢斜坡過渡，杜絕直流階躍造成喇叭劇烈跳動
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
    while (midiNote < 48) midiNote += 12; // 避免 4Ω 3W 喇叭超低頻過載狂震
  }
  while (midiNote > 96) midiNote -= 12;
  return 440.0f * powf(2.0f, (midiNote - 69) / 12.0f);
}

// 可中斷之靜音等待（休止符或音符間隔）
bool waitSilence(uint32_t ms, bool allowInterrupt) {
  lockDACMid();
  uint32_t start = millis();
  while (millis() - start < ms) {
    if (allowInterrupt && Serial.available()) return false;
    delay(5);
  }
  return true;
}

// 15.625 kHz 精準取樣＋平滑淡入淡出合成器（無爆音、無直流偏移）
bool playNoteSmooth(float freqHz, uint32_t durationMs, bool leftOn, bool rightOn, bool allowInterrupt) {
  if (durationMs == 0 || freqHz < 40.0f) {
    return waitSilence(durationMs, allowInterrupt);
  }

  const float sampleRate = 15625.0f;
  const uint32_t periodUs = 64; // 1,000,000 / 15625 = 64 us

  uint32_t totalSamples   = (uint32_t)((durationMs * sampleRate) / 1000.0f);
  uint32_t attackSamples  = (uint32_t)(0.012f * sampleRate); // 12ms 淡入
  uint32_t releaseSamples = (uint32_t)(0.018f * sampleRate); // 18ms 淡出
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
    // 每 ~4ms 檢查一次 Serial 與系統看門狗，確保指令即時響應
    if ((i & 0x3F) == 0) {
      yield();
      if (allowInterrupt && Serial.available()) {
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

    float wave;
    if (musicBoxTimbre) {
      // 柔和音樂盒音色（基頻 + 輕微二次泛音，歸一化防削波）
      wave = (sinf(phase1) + 0.22f * sinf(phase2)) * 0.81f;
    } else {
      wave = sinf(phase1);
    }

    int offset = (int)(wave * env * (float)dacAmplitude);
    uint8_t val = (uint8_t)constrain(DAC_MID + offset, 128 - 50, 128 + 50);

    dacWrite(DAC_LEFT_PIN,  leftOn  ? val : DAC_MID);
    dacWrite(DAC_RIGHT_PIN, rightOn ? val : DAC_MID);

    phase1 += step1;
    if (phase1 >= 2.0f * M_PI) phase1 -= 2.0f * M_PI;
    phase2 += step2;
    if (phase2 >= 2.0f * M_PI) phase2 -= 2.0f * M_PI;

    nextTick += periodUs;
    while ((int32_t)(micros() - nextTick) < 0) {
      // 精準等待下一個取樣點
    }
  }

  // 若中途被中斷，執行 10ms 平滑收尾避免爆音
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

// ==================== 4. OLED 顯示（僅狀態切換時更新，播音中零干擾） ====================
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
    updateOLED("MODE 0: MUTED", "DAC Locked at 128", statusBar);
  } else if (currentMode == MODE_TXT_PLAY) {
    if (txtPlaylist.empty()) {
      updateOLED("MODE 2: TXT PLAY", "No .txt on SD!", statusBar);
    } else {
      String name = txtPlaylist[currentTrackIdx];
      if (name.startsWith("/")) name = name.substring(1);
      char header[32];
      snprintf(header, sizeof(header), "TXT [%d/%d] %s",
               currentTrackIdx + 1, (int)txtPlaylist.size(), loopSingle ? "1" : "ALL");
      updateOLED(header, name.c_str(), statusBar);
    }
  } else if (currentMode == MODE_LIVE_KEY) {
    updateOLED("MODE 3: 21-KEY", "Type z-m a-j q-u", "Send '0' to Exit");
  }
}

// ==================== 5. MicroSD .txt 掃描與串流解析 ====================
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

  // 若有 /song.txt，排到第 1 首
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
    Serial.println("[錯誤] SD 卡根目錄找不到任何 .txt 譜面檔！");
    return false;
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

bool parseCsvNoteLine(String line, int &midiOut, uint32_t &durOut, uint32_t &gapOut) {
  line.trim();
  if (line.length() == 0) return false;
  if (line.startsWith("#") || line.startsWith("//")) return false;
  if (!isDigit(line[0])) return false; // 自動略過標題列 (如 MIDI_NOTE,DURATION_MS,GAP_MS)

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
    // 本曲播放完畢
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

// ==================== 6. 21 鍵自然音階對照（與網頁版完全一致） ====================
int keyCharToMidi(char c) {
  c = tolower(c);
  switch (c) {
    // 低音 C3 - B3
    case 'z': return 48; case 'x': return 50; case 'c': return 52;
    case 'v': return 53; case 'b': return 55; case 'n': return 57; case 'm': return 59;
    // 中音 C4 - B4
    case 'a': return 60; case 's': return 62; case 'd': return 64;
    case 'f': return 65; case 'g': return 67; case 'h': return 69; case 'j': return 71;
    // 高音 C5 - B5
    case 'q': return 72; case 'w': return 74; case 'e': return 76;
    case 'r': return 77; case 't': return 79; case 'y': return 81; case 'u': return 83;
    default:  return -1;
  }
}

// ==================== 7. 溫和左右聲道純音自檢 ====================
void runGentleSpeakerTest() {
  closeCurrentSong();
  currentMode = MODE_MUTE;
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
  Serial.println("[自檢] 測試結束，已回到模式 0 靜音鎖定。");
  refreshStatusOLED();
}

void printHelpMenu() {
  Serial.println("\n================ Serial 指令速查 (v4.0 純 .txt 穩健版) ================");
  Serial.println("  '0' : 靜音鎖定 (DAC=128，檢驗硬體底噪與共地)");
  Serial.println("  't' : 安全純音自檢 (左聲道 -> 右聲道 -> 雙聲道琶音)");
  Serial.println("  '2' : 開始 / 暫停播放 MicroSD .txt 譜面");
  Serial.println("  'n' / 'b' : 下一首 / 上一首 .txt 譜面");
  Serial.println("  'l' : 列出 SD 卡所有 .txt 檔案");
  Serial.println("  '[' / ']' : 調慢 / 調快播放速度 (0.50x ~ 2.00x)");
  Serial.println("  '-' / '+' : 調小 / 調大數位振幅 (安全上限 45，預設 18)");
  Serial.println("  'w' : 切換音色 (音樂盒柔音 / 純淨正弦波)");
  Serial.println("  'r' : 切換循環模式 (全部連播 / 單曲循環)");
  Serial.println("  '3' : 進入 21 鍵即時彈奏模式 (輸入 a a g g h h g 試彈小星星；輸入 0 退出)");
  Serial.println("  'h' : 顯示本指令清單");
  Serial.println("======================================================================\n");
}

void handleSerialCommands() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\r' || c == '\n') continue;

    // 模式 3：21 鍵即時彈奏模式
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

    // 一般指令模式（模式 0 / 模式 2）
    switch (c) {
      case '0':
        closeCurrentSong();
        currentMode = MODE_MUTE;
        lockDACMid();
        Serial.println("[模式 0] 靜音鎖定 (DAC=128)。若此刻仍有大雜音，請檢查 PAM8403 in_G 與 power- 共地！");
        refreshStatusOLED();
        break;

      case '2':
      case 'p':
      case 'P':
        if (currentMode == MODE_TXT_PLAY) {
          closeCurrentSong();
          currentMode = MODE_MUTE;
          lockDACMid();
          Serial.println("[暫停] 已停止播放並鎖定靜音。");
          refreshStatusOLED();
        } else {
          if (txtPlaylist.empty()) scanTxtPlaylist();
          currentMode = MODE_TXT_PLAY;
          if (!openTrack(currentTrackIdx)) {
            currentMode = MODE_MUTE;
            refreshStatusOLED();
          }
        }
        break;

      case 'n':
      case 'N':
        if (!txtPlaylist.empty()) {
          currentMode = MODE_TXT_PLAY;
          openTrack(currentTrackIdx + 1);
        }
        break;

      case 'b':
      case 'B':
        if (!txtPlaylist.empty()) {
          currentMode = MODE_TXT_PLAY;
          openTrack(currentTrackIdx - 1);
        }
        break;

      case 'l':
      case 'L':
        scanTxtPlaylist();
        break;

      case '+':
      case '=':
        dacAmplitude = constrain(dacAmplitude + 3, 4, 45);
        Serial.printf("[音量] 數位振幅 = %d / 45 (建議搭配綠色旋鈕 1/4 圈)\n", dacAmplitude);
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
        Serial.println("[模式 3] 進入 21 鍵即時彈奏！試輸入 a a g g h h g 按 Enter（輸入 0 返回）。");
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

// ==================== 8. 初始化與主迴圈 ====================
void setup() {
  // 1. 第一時間關閉 Wi-Fi / 藍牙射頻，消除 5V 電源電流突波
  WiFi.disconnect(true);
  WiFi.mode(WIFI_OFF);
  btStop();

  // 2. 平滑軟啟動 DAC 至中點 128，消除開機瞬間喇叭大跳動
  softRampDAC(0, DAC_MID);

  Serial.begin(115200);
  delay(400);
  Serial.println("\n=======================================================");
  Serial.println("  Universe Rhythm Recorder — ESP32 + PAM8403 (v4.0 穩健版)");
  Serial.println("  純 .txt 抗震降噪架構 | 開機預設靜音鎖定 (DAC=128)");
  Serial.println("=======================================================");

  // 3. 初始化 OLED (降速 100kHz 抗干擾，沒接也不會卡死)
  Wire.begin(OLED_SDA_PIN, OLED_SCL_PIN, 100000);
  if (display.begin(SSD1306_SWITCHCAPVCC, OLED_I2C_ADDR)) {
    oledOK = true;
    Serial.println("[OK] SSD1306 OLED (GPIO 21/32) 初始化成功");
    updateOLED("Universe Rhythm", "v4.0 Low-Noise", "Init MicroSD...");
  } else {
    oledOK = false;
    Serial.println("[提示] 未偵測到 OLED (GPIO 21/32)，自動略過顯示功能繼續執行");
  }

  // 4. 初始化 MicroSD (VSPI: 5/18/19/23，4MHz 抗干擾穩定讀取)
  SPI.begin(SPI_SCK_PIN, SPI_MISO_PIN, SPI_MOSI_PIN, SD_CS_PIN);
  if (SD.begin(SD_CS_PIN, SPI, 4000000)) {
    sdOK = true;
    Serial.println("[OK] MicroSD 掛載成功！");
    scanTxtPlaylist();
  } else {
    sdOK = false;
    Serial.println("[警告] MicroSD 掛載失敗！請檢查 CS=5/18/19/23、5V 供電與 FAT32 格式");
  }

  printHelpMenu();
  refreshStatusOLED();
}

void loop() {
  handleSerialCommands();

  if (currentMode == MODE_TXT_PLAY) {
    stepTxtPlayback();
  } else {
    delay(15);
  }
}
