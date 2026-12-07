/**
 * ============================================================================
 * 檔案名稱: 06_universe_rhythm_max98357_all_in_one.ino (v5.1 MAX98357A I2S 備案全整合版 — 已修復 ESP8266Audio 2.4.3 與腳位)
 * 專案名稱: 《Universe rhythm recorder》風物之詩琴 / 星空音樂盒硬體端
 * 適用硬體: ESP32 DevKit + MAX98357A (I2S 數位功放) + 4Ω 3W 喇叭 + SSD1306 OLED + MicroSD
 * 相容環境: ESP32 Core 3.3.12 + ESP8266Audio 2.4.3
 *
 * 【三大整合模式（全數位 16-bit I2S 輸出，零 8-bit DAC 底噪）】：
 *   模式 1 (輸入 '1')：MicroSD MP3 記憶卡自動連播（16-bit I2S + 8KB RAM 緩衝）
 *   模式 2 (輸入 '2')：MicroSD 譜面檔 (*.txt / song.txt) 多曲目切換演奏
 *                      完全相容網站匯出之 CSV 契約 `MIDI_NOTE,DURATION_MS,GAP_MS`
 *   模式 3 (輸入 '3')：21 鍵風物之詩琴即時彈奏模式
 *                      完全對齊網站 21 鍵自然音階 (z-m / a-j / q-u => MIDI 48~83)
 *
 * 【硬體腳位對照】：
 *   - MAX98357A : VIN -> 5V(VIN), GND -> GND, BCLK -> GPIO 26, LRC -> GPIO 25, DIN -> GPIO 22
 *                 (GAIN 與 SD 懸空即可；喇叭接綠色端子 +/-，嚴禁接 GND)
 *   - OLED      : VCC -> 3V3, GND -> GND, SDA -> GPIO 21, SCL -> GPIO 32 (I2C 0x3C, 100kHz)
 *   - MicroSD   : VCC -> 5V,  GND -> GND, CS -> 5, SCK -> 18, MISO -> 19, MOSI -> 23 (VSPI)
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
#include "AudioFileSourceSD.h"
#include "AudioFileSourceBuffer.h"
#include "AudioGeneratorMP3.h"
#include "AudioOutputI2S.h"

// ==================== 1. 硬體腳位定義 ====================
#define SD_CS_PIN       5
#define SPI_MOSI_PIN    23
#define SPI_MISO_PIN    19
#define SPI_SCK_PIN     18

#define OLED_SDA_PIN    21
#define OLED_SCL_PIN    32
#define SCREEN_WIDTH    128
#define SCREEN_HEIGHT   64
#define OLED_I2C_ADDR   0x3C

// MAX98357A I2S 數位音訊腳位
#define I2S_DOUT_PIN    22  // 接 MAX98357A DIN (依接線圖)
#define I2S_LRC_PIN     25  // 接 MAX98357A LRC (依接線圖)
#define I2S_BCLK_PIN    26  // 接 MAX98357A BCLK (依接線圖)

// ==================== 2. 系統運作模式與資料結構 ====================
enum SystemMode {
  MODE_MP3_PLAYER  = 1, // 模式 1: MicroSD MP3 I2S 連播
  MODE_TXT_SCORE   = 2, // 模式 2: MicroSD .txt (song.txt) 譜面多曲演奏
  MODE_LIVE_21KEY  = 3, // 模式 3: 21 鍵即時彈奏
  MODE_MUTED_IDLE  = 0  // 模式 0: 數位靜音待機
};

struct ScoreEvent {
  uint8_t  midiNote;   // 0 = 休止符, 21~108 = MIDI 音高
  uint16_t durationMs; // 發聲長度 (ms)
  uint16_t gapMs;      // 音符後間隔 (ms)
};

struct KeyMapping {
  char keyChar;
  uint8_t midiNote;
  const char* noteName;
};

// 與網站 src/constants/music.js 完全一致之 21 鍵自然音階契約 (MIDI 48~83)
static const KeyMapping LYRE_21_KEYS[21] = {
  // 低音區 (C3 - B3)
  {'z', 48, "C3"}, {'x', 50, "D3"}, {'c', 52, "E3"}, {'v', 53, "F3"},
  {'b', 55, "G3"}, {'n', 57, "A3"}, {'m', 59, "B3"},
  // 中音區 (C4 - B4)
  {'a', 60, "C4"}, {'s', 62, "D4"}, {'d', 64, "E4"}, {'f', 65, "F4"},
  {'g', 67, "G4"}, {'h', 69, "A4"}, {'j', 71, "B4"},
  // 高音區 (C5 - B5)
  {'q', 72, "C5"}, {'w', 74, "D5"}, {'e', 76, "E5"}, {'r', 77, "F5"},
  {'t', 79, "G5"}, {'y', 81, "A5"}, {'u', 83, "B5"}
};

// ==================== 3. 全域狀態變數 ====================
SystemMode currentMode = MODE_MP3_PLAYER;
float i2sGain = 0.35f;      // MAX98357A 5V 供電推力強，預設 0.35 清晰不破音 (可 +/- 調整至 1.00)
float scoreTempo = 1.0f;    // 模式 2 譜面速度倍率 (0.5x ~ 2.0x)
bool isPaused = false;
bool oledAvailable = false;
bool sdAvailable = false;

Adafruit_SSD1306 display(SCREEN_WIDTH, SCREEN_HEIGHT, &Wire, -1);

// 共用 I2S 輸出與 MP3 引擎
AudioOutputI2S        *out  = NULL;
AudioGeneratorMP3     *mp3  = NULL;
AudioFileSourceSD     *file = NULL;
AudioFileSourceBuffer *buff = NULL;

std::vector<String> mp3Playlist;
int currentMp3Index = 0;

// 模式 2 (SD 卡 .txt 譜面) 狀態
std::vector<String> scorePlaylist;
int currentScoreIndex = 0;
std::vector<ScoreEvent> activeScoreEvents;
size_t activeScorePos = 0;

// 模式 3 (21 鍵即時彈奏) 顯示紀錄
String lastPlayedNoteStr = "Keys: z-m / a-j / q-u";

// ==================== 4. 函式宣告 ====================
void disableRFNoise();
float midiToFreq(uint8_t midiNote);
const KeyMapping* findKeyMapping(char c);
void scanAllSDMedia();
void ensureI2SCreated();
void flushAndStopI2S();
void stopMP3Engine();
bool startMp3Track(int index);
bool loadScoreFile(int index);
void playLyrePluckI2S(float freqHz, uint16_t durationMs);
void playPureI2STestTone();
void switchMode(SystemMode newMode);
void updateOLED();
void printHelpMenu();
void handleSerialCommands();
void stepScorePlayer();

// ==================== 5. 初始化 Setup ====================
void setup() {
  disableRFNoise();

  Serial.begin(115200);
  delay(600);
  Serial.println("\n=============================================================");
  Serial.println("  《Universe rhythm recorder》ESP32 + MAX98357A All-in-One v5.0");
  Serial.println("  I2S 腳位: BCLK=26 | LRC=25 | DIN=22 (全數位零底噪輸出)");
  Serial.println("  [1] MP3 連播 | [2] SD 譜面演奏 | [3] 21 鍵即時彈奏");
  Serial.println("=============================================================");

  // OLED (100kHz，僅在狀態切換或換歌時更新)
  Wire.begin(OLED_SDA_PIN, OLED_SCL_PIN, 100000);
  if (display.begin(SSD1306_SWITCHCAPVCC, OLED_I2C_ADDR)) {
    oledAvailable = true;
    display.clearDisplay();
    display.setTextSize(1);
    display.setTextColor(SSD1306_WHITE);
    display.setCursor(0, 8);
    display.println("Universe Rhythm v5.0");
    display.setCursor(0, 26);
    display.println("MAX98357A I2S Ready");
    display.setCursor(0, 44);
    display.println("BCLK:26 LRC:25 DIN:22");
    display.display();
  } else {
    Serial.println("[警告] OLED 初始化失敗 (請檢查 GPIO 21/32)");
  }

  // MicroSD (VSPI 8MHz)
  SPI.begin(SPI_SCK_PIN, SPI_MISO_PIN, SPI_MOSI_PIN, SD_CS_PIN);
  if (SD.begin(SD_CS_PIN, SPI, 8000000)) {
    sdAvailable = true;
    Serial.println("[成功] MicroSD 卡掛載成功！");
    scanAllSDMedia();
  } else {
    sdAvailable = false;
    Serial.println("[警告] 未偵測到 MicroSD 卡，自動進入 [模式 3：21 鍵即時彈奏]！");
  }

  ensureI2SCreated();
  printHelpMenu();

  // 依據記憶卡內容自動選擇開機模式
  if (sdAvailable && !mp3Playlist.empty()) {
    switchMode(MODE_MP3_PLAYER);
  } else if (sdAvailable && !scorePlaylist.empty()) {
    switchMode(MODE_TXT_SCORE);
  } else {
    switchMode(MODE_LIVE_21KEY);
  }
}

// ==================== 6. 主迴圈 Loop ====================
void loop() {
  handleSerialCommands();

  if (currentMode == MODE_MP3_PLAYER) {
    if (mp3 != NULL && mp3->isRunning() && !isPaused) {
      if (!mp3->loop()) {
        stopMP3Engine();
        Serial.println("[MP3] 曲目播畢，自動切換下一首...");
        if (!mp3Playlist.empty()) {
          currentMp3Index = (currentMp3Index + 1) % mp3Playlist.size();
          startMp3Track(currentMp3Index);
        }
      }
    } else {
      vTaskDelay(10 / portTICK_PERIOD_MS);
    }
  } else if (currentMode == MODE_TXT_SCORE) {
    if (!isPaused && !activeScoreEvents.empty()) {
      stepScorePlayer();
    } else {
      vTaskDelay(15 / portTICK_PERIOD_MS);
    }
  } else {
    vTaskDelay(10 / portTICK_PERIOD_MS);
  }
}

// ==================== 7. 共用音訊與 I2S 工具 ====================
void disableRFNoise() {
  WiFi.disconnect(true);
  WiFi.mode(WIFI_OFF);
  btStop();
}

float midiToFreq(uint8_t midiNote) {
  return 440.0f * powf(2.0f, ((float)midiNote - 69.0f) / 12.0f);
}

const KeyMapping* findKeyMapping(char c) {
  for (int i = 0; i < 21; i++) {
    if (LYRE_21_KEYS[i].keyChar == c) return &LYRE_21_KEYS[i];
  }
  return NULL;
}

void ensureI2SCreated() {
  if (out == NULL) {
    out = new AudioOutputI2S(0, AudioOutputI2S::EXTERNAL_I2S);
    out->SetPinout(I2S_BCLK_PIN, I2S_LRC_PIN, I2S_DOUT_PIN);
    out->SetOutputModeMono(true); // MAX98357A 單聲道自動混音左右聲道
    out->SetGain(i2sGain);
  }
}

void flushAndStopI2S() {
  if (out != NULL) {
    int16_t zero[2] = {0, 0};
    for (int i = 0; i < 256; i++) {
      if (!out->ConsumeSample(zero)) break;
    }
    out->stop();
  }
}

// 16-bit 數位 I2S 撥弦音樂盒 / 風物之詩琴合成器（清脆溫暖、無底噪、零爆音）
void playLyrePluckI2S(float freqHz, uint16_t durationMs) {
  if (durationMs < 25) durationMs = 25;
  ensureI2SCreated();

  const int sampleRate = 16000;
  const int totalSamples = (sampleRate * (int)durationMs) / 1000;
  const float phaseStep1 = (2.0f * M_PI * freqHz) / (float)sampleRate;
  const float phaseStep2 = phaseStep1 * 2.0f;
  const float phaseStep3 = phaseStep1 * 3.0f;

  out->SetRate(sampleRate);
  // ESP8266Audio 2.4.3 預設 16-bit，無需呼叫已移除之 SetBitsPerSample
  out->SetChannels(2);
  out->SetGain(i2sGain);
  out->begin();

  float p1 = 0.0f, p2 = 0.0f, p3 = 0.0f;
  const int attackSamples = 80;   // 5ms 起音
  const int releaseSamples = 160; // 10ms 淡出防爆音

  for (int i = 0; i < totalSamples; i++) {
    if ((i & 0xFF) == 0 && Serial.available()) {
      char peekChar = (char)Serial.peek();
      if (peekChar == '0' || peekChar == '1' || peekChar == '2' || peekChar == '3' ||
          peekChar == 'p' || peekChar == 'P' || peekChar == 'n' || peekChar == 'N' ||
          peekChar == 'b' || peekChar == 'B') {
        break;
      }
    }

    float progress = (float)i / (float)totalSamples;
    float env = expf(-2.6f * progress);
    if (i < attackSamples) env *= ((float)i / (float)attackSamples);
    if (totalSamples > releaseSamples && i > (totalSamples - releaseSamples)) {
      env *= ((float)(totalSamples - i) / (float)releaseSamples);
    }

    // 基頻 + 2 倍泛音 + 微量 3 倍泛音，呈現清澈撥弦音樂盒質感
    float wave = 0.76f * sinf(p1) + 0.18f * sinf(p2) + 0.06f * sinf(p3);
    int16_t sampleVal = (int16_t)(24000.0f * env * wave);
    int16_t frame[2] = {sampleVal, sampleVal};

    while (!out->ConsumeSample(frame)) {
      delay(1);
    }

    p1 += phaseStep1; if (p1 >= 2.0f * M_PI) p1 -= 2.0f * M_PI;
    p2 += phaseStep2; if (p2 >= 2.0f * M_PI) p2 -= 2.0f * M_PI;
    p3 += phaseStep3; if (p3 >= 2.0f * M_PI) p3 -= 2.0f * M_PI;
  }

  flushAndStopI2S();
}

void playPureI2STestTone() {
  Serial.println("[測試音] 輸出 2 秒 440Hz 純淨 16-bit I2S 正弦波...");
  stopMP3Engine();
  ensureI2SCreated();

  const int sampleRate = 16000;
  const int totalSamples = sampleRate * 2;
  const float phaseStep = (2.0f * M_PI * 440.0f) / (float)sampleRate;

  out->SetRate(sampleRate);
  // ESP8266Audio 2.4.3 預設 16-bit，無需呼叫已移除之 SetBitsPerSample
  out->SetChannels(2);
  out->SetGain(i2sGain);
  out->begin();

  float phase = 0.0f;
  for (int i = 0; i < totalSamples; i++) {
    float env = 1.0f;
    if (i < 160) env = (float)i / 160.0f;
    else if (i > totalSamples - 160) env = (float)(totalSamples - i) / 160.0f;
    int16_t val = (int16_t)(18000.0f * env * sinf(phase));
    int16_t frame[2] = {val, val};
    while (!out->ConsumeSample(frame)) delay(1);
    phase += phaseStep;
    if (phase >= 2.0f * M_PI) phase -= 2.0f * M_PI;
  }

  flushAndStopI2S();
  Serial.println("[測試音] 結束。");
}

// ==================== 8. MicroSD 掃描 (.mp3 與 .txt 雙歌單) ====================
void scanAllSDMedia() {
  mp3Playlist.clear();
  scorePlaylist.clear();

  int preferredMp3 = 0;
  int preferredTxt = 0;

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

      if (!fname.startsWith("/.")) {
        if (lower.endsWith(".mp3")) {
          if (fname.equalsIgnoreCase("/Only My Railgun.mp3")) preferredMp3 = mp3Playlist.size();
          mp3Playlist.push_back(fname);
        } else if (lower.endsWith(".txt")) {
          if (fname.equalsIgnoreCase("/song.txt")) preferredTxt = scorePlaylist.size();
          scorePlaylist.push_back(fname);
        }
      }
    }
    f.close();
    f = root.openNextFile();
    vTaskDelay(1);
  }
  root.close();

  currentMp3Index = preferredMp3;
  currentScoreIndex = preferredTxt;
  Serial.printf("[掃描完成] 找到 %d 首 MP3 音樂、%d 份 .txt 譜面檔。\n",
                (int)mp3Playlist.size(), (int)scorePlaylist.size());
}

// ==================== 9. 模式 1：MP3 I2S 數位播放引擎 ====================
void stopMP3Engine() {
  if (out != NULL) {
    out->SetGain(0.0f);
    delay(10);
  }
  if (mp3 != NULL) {
    if (mp3->isRunning()) mp3->stop();
    delete mp3;
    mp3 = NULL;
  }
  if (buff != NULL) {
    buff->close();
    delete buff;
    buff = NULL;
  }
  if (file != NULL) {
    file->close();
    delete file;
    file = NULL;
  }
  flushAndStopI2S();
}

bool startMp3Track(int index) {
  if (mp3Playlist.empty() || index < 0 || index >= (int)mp3Playlist.size()) {
    Serial.println("[MP3] 記憶卡根目錄沒有 .mp3 檔案。");
    return false;
  }
  stopMP3Engine();
  ensureI2SCreated();

  String fileName = mp3Playlist[index];
  Serial.printf("[MP3 播放] [%d/%d] %s\n", index + 1, (int)mp3Playlist.size(), fileName.c_str());

  file = new AudioFileSourceSD(fileName.c_str());
  if (!file->isOpen()) {
    Serial.println("[錯誤] 無法開啟 MP3 檔案！");
    return false;
  }
  buff = new AudioFileSourceBuffer(file, 8192);
  isPaused = false;
  updateOLED();

  mp3 = new AudioGeneratorMP3();
  out->SetGain(i2sGain);
  mp3->begin(buff, out);
  return true;
}

// ==================== 10. 模式 2：SD 卡 .txt 譜面解析與多曲演奏 ====================
bool loadScoreFile(int index) {
  activeScoreEvents.clear();
  activeScorePos = 0;

  if (scorePlaylist.empty() || index < 0 || index >= (int)scorePlaylist.size()) {
    Serial.println("[譜面] 記憶卡根目錄沒有 .txt 譜面檔。");
    return false;
  }

  String fileName = scorePlaylist[index];
  File sf = SD.open(fileName.c_str(), FILE_READ);
  if (!sf) {
    Serial.printf("[錯誤] 無法開啟譜面檔：%s\n", fileName.c_str());
    return false;
  }

  while (sf.available()) {
    String line = sf.readStringUntil('\n');
    line.trim();
    if (line.length() == 0 || line.startsWith("#") || line.startsWith("//")) continue;

    int c1 = line.indexOf(',');
    if (c1 < 0) continue;
    int c2 = line.indexOf(',', c1 + 1);

    String sNote = line.substring(0, c1);
    String sDur  = (c2 >= 0) ? line.substring(c1 + 1, c2) : line.substring(c1 + 1);
    String sGap  = (c2 >= 0) ? line.substring(c2 + 1) : "40";
    sNote.trim(); sDur.trim(); sGap.trim();

    if (sNote.length() == 0 || !isDigit(sNote[0])) continue;

    int noteVal = sNote.toInt();
    int durVal  = sDur.toInt();
    int gapVal  = sGap.toInt();
    if (durVal <= 0) durVal = 250;
    if (gapVal < 0)  gapVal = 0;

    ScoreEvent ev;
    ev.midiNote   = (uint8_t)constrain(noteVal, 0, 127);
    ev.durationMs = (uint16_t)constrain(durVal, 25, 6000);
    ev.gapMs      = (uint16_t)constrain(gapVal, 0, 4000);
    activeScoreEvents.push_back(ev);
  }
  sf.close();

  isPaused = false;
  Serial.printf("[譜面演奏] [%d/%d] %s（共 %u 筆音符事件，速度 %.2fx）\n",
                index + 1, (int)scorePlaylist.size(), fileName.c_str(),
                (unsigned int)activeScoreEvents.size(), scoreTempo);
  updateOLED();
  return !activeScoreEvents.empty();
}

void stepScorePlayer() {
  if (activeScorePos >= activeScoreEvents.size()) {
    Serial.println("[譜面] 本曲演奏完畢，自動切換下一份譜面...");
    delay(500);
    if (!scorePlaylist.empty()) {
      currentScoreIndex = (currentScoreIndex + 1) % scorePlaylist.size();
      loadScoreFile(currentScoreIndex);
    }
    return;
  }

  ScoreEvent ev = activeScoreEvents[activeScorePos++];
  uint16_t scaledDur = (uint16_t)constrain((int)(ev.durationMs / scoreTempo), 25, 6000);
  uint16_t scaledGap = (uint16_t)constrain((int)(ev.gapMs / scoreTempo), 0, 4000);

  if (ev.midiNote >= 21 && ev.midiNote <= 108) {
    playLyrePluckI2S(midiToFreq(ev.midiNote), scaledDur);
  } else {
    delay(scaledDur);
  }

  if (scaledGap > 0) {
    unsigned long gapStart = millis();
    while (millis() - gapStart < scaledGap) {
      if (Serial.available()) break;
      delay(5);
    }
  }
}

// ==================== 11. 模式切換與 OLED 顯示 ====================
void switchMode(SystemMode newMode) {
  stopMP3Engine();
  currentMode = newMode;
  isPaused = false;

  if (newMode == MODE_MP3_PLAYER) {
    Serial.println("\n>>> 切換至【模式 1：MP3 記憶卡 I2S 數位連播】");
    if (!mp3Playlist.empty()) startMp3Track(currentMp3Index);
    else {
      Serial.println("[提示] 記憶卡無 .mp3 檔，可輸入 '2' 測譜面或 '3' 即時彈奏。");
      updateOLED();
    }
  } else if (newMode == MODE_TXT_SCORE) {
    Serial.println("\n>>> 切換至【模式 2：MicroSD .txt 譜面多曲演奏】");
    if (!scorePlaylist.empty()) loadScoreFile(currentScoreIndex);
    else {
      Serial.println("[提示] 記憶卡無 .txt 譜面檔，請複製範例 song.txt 至 SD 根目錄。");
      updateOLED();
    }
  } else if (newMode == MODE_LIVE_21KEY) {
    Serial.println("\n>>> 切換至【模式 3：21 鍵風物之詩琴即時彈奏】");
    Serial.println("    低音: z x c v b n m | 中音: a s d f g h j | 高音: q w e r t y u");
    Serial.println("    範例：直接輸入 a a g g h h g 按 Enter 即可彈出小星星！");
    lastPlayedNoteStr = "Keys: z-m / a-j / q-u";
    updateOLED();
  } else {
    isPaused = true;
    Serial.println("\n>>> 切換至【模式 0：I2S 數位靜音待機】");
    updateOLED();
  }
}

void updateOLED() {
  if (!oledAvailable) return;
  display.clearDisplay();
  display.setTextSize(1);
  display.setTextColor(SSD1306_WHITE);

  if (currentMode == MODE_MP3_PLAYER) {
    display.setCursor(0, 0);
    display.printf("M1:MP3 [%d/%d] %s",
                   mp3Playlist.empty() ? 0 : currentMp3Index + 1,
                   (int)mp3Playlist.size(),
                   isPaused ? "PAU" : "I2S");
    display.setCursor(0, 16);
    display.println(mp3Playlist.empty() ? "(No .mp3 on SD)" : mp3Playlist[currentMp3Index].substring(1));
  } else if (currentMode == MODE_TXT_SCORE) {
    display.setCursor(0, 0);
    display.printf("M2:TXT [%d/%d] %.1fx",
                   scorePlaylist.empty() ? 0 : currentScoreIndex + 1,
                   (int)scorePlaylist.size(),
                   scoreTempo);
    display.setCursor(0, 16);
    display.println(scorePlaylist.empty() ? "(No .txt on SD)" : scorePlaylist[currentScoreIndex].substring(1));
  } else if (currentMode == MODE_LIVE_21KEY) {
    display.setCursor(0, 0);
    display.println("M3: 21-KEY LIVE PLAY");
    display.setCursor(0, 16);
    display.println(lastPlayedNoteStr);
  } else {
    display.setCursor(0, 0);
    display.println("M0: DIGITAL MUTE");
    display.setCursor(0, 16);
    display.println("MAX98357A Stopped");
  }

  display.drawLine(0, 42, 128, 42, SSD1306_WHITE);
  display.setCursor(0, 50);
  display.printf("I2S Gain:%.2f", i2sGain);
  display.display();
}

void printHelpMenu() {
  Serial.println("-------------------------------------------------------------");
  Serial.println("[全域指令] 1:MP3連播 | 2:SD譜面演奏 | 3:21鍵彈奏 | 0:靜音 | +/-:音量 | ?:說明");
  Serial.println("[模式1/2]  n:下首 | b:上首 | p:暫停 | l:歌單 | r:重掃SD | t:440Hz測試 | [/]:速度(M2)");
  Serial.println("[模式 3]   小寫 z-m / a-j / q-u 即時彈奏 (空白鍵=休止符)");
  Serial.println("-------------------------------------------------------------");
}

// ==================== 12. Serial 指令處理 ====================
void handleSerialCommands() {
  if (!Serial.available()) return;
  char cmd = Serial.read();
  if (cmd == '\r' || cmd == '\n') return;

  if (cmd == '1') { switchMode(MODE_MP3_PLAYER); return; }
  if (cmd == '2') { switchMode(MODE_TXT_SCORE);  return; }
  if (cmd == '3') { switchMode(MODE_LIVE_21KEY); return; }
  if (cmd == '0') { switchMode(MODE_MUTED_IDLE); return; }
  if (cmd == '?') { printHelpMenu(); return; }

  if (cmd == '+' || cmd == '=') {
    i2sGain = constrain(i2sGain + 0.05f, 0.05f, 1.00f);
    if (out != NULL && !isPaused) out->SetGain(i2sGain);
    Serial.printf("[數位音量] i2sGain = %.2f\n", i2sGain);
    updateOLED();
    return;
  }
  if (cmd == '-' || cmd == '_') {
    i2sGain = constrain(i2sGain - 0.05f, 0.05f, 1.00f);
    if (out != NULL && !isPaused) out->SetGain(i2sGain);
    Serial.printf("[數位音量] i2sGain = %.2f\n", i2sGain);
    updateOLED();
    return;
  }

  // 模式 3：21 鍵即時彈奏
  if (currentMode == MODE_LIVE_21KEY) {
    if (cmd == ' ') {
      delay(200);
      return;
    }
    char lowerCmd = (cmd >= 'A' && cmd <= 'Z') ? (char)(cmd + 32) : cmd;
    const KeyMapping* km = findKeyMapping(lowerCmd);
    if (km != NULL) {
      float freq = midiToFreq(km->midiNote);
      Serial.printf("[彈奏] 鍵 '%c' -> %s (MIDI %d, %.1f Hz)\n", km->keyChar, km->noteName, km->midiNote, freq);
      lastPlayedNoteStr = String("Key '") + km->keyChar + "' -> " + km->noteName;
      playLyrePluckI2S(freq, 320);
      updateOLED();
    }
    return;
  }

  // 模式 1 / 模式 2 播放控制
  if (cmd == 'n' || cmd == 'N') {
    if (currentMode == MODE_MP3_PLAYER && !mp3Playlist.empty()) {
      currentMp3Index = (currentMp3Index + 1) % mp3Playlist.size();
      startMp3Track(currentMp3Index);
    } else if (currentMode == MODE_TXT_SCORE && !scorePlaylist.empty()) {
      currentScoreIndex = (currentScoreIndex + 1) % scorePlaylist.size();
      loadScoreFile(currentScoreIndex);
    }
  } else if (cmd == 'b' || cmd == 'B') {
    if (currentMode == MODE_MP3_PLAYER && !mp3Playlist.empty()) {
      currentMp3Index = (currentMp3Index - 1 + mp3Playlist.size()) % mp3Playlist.size();
      startMp3Track(currentMp3Index);
    } else if (currentMode == MODE_TXT_SCORE && !scorePlaylist.empty()) {
      currentScoreIndex = (currentScoreIndex - 1 + scorePlaylist.size()) % scorePlaylist.size();
      loadScoreFile(currentScoreIndex);
    }
  } else if (cmd == 'p' || cmd == 'P') {
    isPaused = !isPaused;
    if (currentMode == MODE_MP3_PLAYER && out != NULL) {
      out->SetGain(isPaused ? 0.0f : i2sGain);
    }
    Serial.println(isPaused ? "[狀態] 已暫停" : "[狀態] 繼續播放");
    updateOLED();
  } else if (cmd == 'l' || cmd == 'L') {
    Serial.println("\n=== MicroSD MP3 歌單 ===");
    for (size_t i = 0; i < mp3Playlist.size(); i++) {
      Serial.printf(" %s [%d] %s\n", (i == (size_t)currentMp3Index) ? "->" : "  ", (int)i + 1, mp3Playlist[i].c_str());
    }
    Serial.println("=== MicroSD .txt 譜面清單 ===");
    for (size_t i = 0; i < scorePlaylist.size(); i++) {
      Serial.printf(" %s [%d] %s\n", (i == (size_t)currentScoreIndex) ? "->" : "  ", (int)i + 1, scorePlaylist[i].c_str());
    }
  } else if (cmd == 'r' || cmd == 'R') {
    if (sdAvailable) {
      scanAllSDMedia();
      switchMode(currentMode);
    }
  } else if (cmd == 't' || cmd == 'T') {
    playPureI2STestTone();
    if (currentMode == MODE_MP3_PLAYER && !mp3Playlist.empty()) startMp3Track(currentMp3Index);
  } else if (cmd == '[') {
    scoreTempo = constrain(scoreTempo - 0.1f, 0.5f, 2.0f);
    Serial.printf("[速度] 譜面演奏速度 = %.2fx\n", scoreTempo);
    updateOLED();
  } else if (cmd == ']') {
    scoreTempo = constrain(scoreTempo + 0.1f, 0.5f, 2.0f);
    Serial.printf("[速度] 譜面演奏速度 = %.2fx\n", scoreTempo);
    updateOLED();
  }
}
