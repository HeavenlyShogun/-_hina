/**
 * 檔名: MAX98357A.ino
 * 用途: 單獨測試 MAX98357A (I2S) 音質、底噪，並可直接試播 SD 卡 .txt 譜面
 * 序列埠鮑率: 115200 (建議選 No line ending，程式亦已自動忽略換行符)
 *
 * 接線對照 (與 OLED / MicroSD 腳位完全錯開，嚴禁與 PAM8403 同時並接):
 *   - MAX98357A VIN  -> ESP32 5V (VIN)
 *   - MAX98357A GND  -> ESP32 GND
 *   - MAX98357A BCLK -> ESP32 GPIO 27
 *   - MAX98357A LRC  -> ESP32 GPIO 14
 *   - MAX98357A DIN  -> ESP32 GPIO 22
 *   - GAIN / SD      -> 懸空不接
 *   - 喇叭輸出       -> 接單顆 4Ω 3W 喇叭 (+ / - 獨立，嚴禁接 GND)
 */

#include <Arduino.h>
#include <WiFi.h>
#include <SD.h>
#include <SPI.h>
#include <vector>
#include <math.h>
#include "driver/i2s.h"

// ==================== 1. 腳位與 I2S 設定 ====================
#define SD_CS_PIN     5
#define SPI_SCK_PIN   18
#define SPI_MISO_PIN  19
#define SPI_MOSI_PIN  23

#define I2S_BCLK_PIN  27
#define I2S_LRC_PIN   14
#define I2S_DIN_PIN   22
#define I2S_PORT      I2S_NUM_0
#define SAMPLE_RATE   16000

// ==================== 2. 狀態與調音參數 ====================
bool sdOK = false;
bool isPlayingTxt = false;
bool musicBoxTimbre = true;
int  volumeLevel = 3500;     // 安全音量 (範圍 800 ~ 9000，預設 3500 約為滿刻度 10%)
float speedScale = 1.00f;

std::vector<String> txtList;
int trackIdx = 0;
File songFile;

// 檢查序列埠是否有真正指令（自動吃掉 \r 與 \n，避免換行符誤中斷）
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

void setupI2S() {
  i2s_config_t cfg = {
    .mode = (i2s_mode_t)(I2S_MODE_MASTER | I2S_MODE_TX),
    .sample_rate = SAMPLE_RATE,
    .bits_per_sample = I2S_BITS_PER_SAMPLE_16BIT,
    .channel_format = I2S_CHANNEL_FMT_RIGHT_LEFT,
    .communication_format = I2S_COMM_FORMAT_STAND_I2S,
    .intr_alloc_flags = ESP_INTR_FLAG_LEVEL1,
    .dma_buf_count = 8,
    .dma_buf_len = 256,
    .use_apll = false,
    .tx_desc_auto_clear = true,
    .fixed_mclk = 0
  };
  i2s_pin_config_t pins = {
    .bck_io_num = I2S_BCLK_PIN,
    .ws_io_num = I2S_LRC_PIN,
    .data_out_num = I2S_DIN_PIN,
    .data_in_num = I2S_PIN_NO_CHANGE
  };
  i2s_driver_install(I2S_PORT, &cfg, 0, NULL);
  i2s_set_pin(I2S_PORT, &pins);
  i2s_zero_dma_buffer(I2S_PORT);
}

void writeSilenceMs(uint32_t ms, bool allowInterrupt) {
  int16_t zeros[128] = {0};
  size_t bytesWritten = 0;
  uint32_t totalSamples = (SAMPLE_RATE * ms) / 1000;
  uint32_t sent = 0;
  while (sent < totalSamples) {
    if (allowInterrupt && hasRealSerialCmd()) break;
    uint32_t chunk = min((uint32_t)64, totalSamples - sent);
    i2s_write(I2S_PORT, zeros, chunk * 2 * sizeof(int16_t), &bytesWritten, portMAX_DELAY);
    sent += chunk;
  }
}

bool playToneI2S(float freqHz, uint32_t durationMs, bool allowInterrupt) {
  if (durationMs == 0 || freqHz < 40.0f) {
    writeSilenceMs(durationMs, allowInterrupt);
    return !hasRealSerialCmd();
  }

  uint32_t totalSamples   = (SAMPLE_RATE * durationMs) / 1000;
  uint32_t attackSamples  = (uint32_t)(0.012f * SAMPLE_RATE);
  uint32_t releaseSamples = (uint32_t)(0.018f * SAMPLE_RATE);
  if (attackSamples + releaseSamples > totalSamples) {
    attackSamples  = totalSamples / 3;
    releaseSamples = totalSamples / 3;
  }

  float phase1 = 0.0f, phase2 = 0.0f;
  const float step1 = (2.0f * M_PI * freqHz) / SAMPLE_RATE;
  const float step2 = step1 * 2.0f;
  float decayEnv = 1.0f;
  const float decayFactor = musicBoxTimbre ? 0.99988f : 1.0f;

  int16_t buf[128]; // 立體聲交錯緩衝區 (64 frames * 2 channels)
  size_t bytesWritten = 0;
  uint32_t i = 0;
  bool interrupted = false;

  while (i < totalSamples) {
    if (allowInterrupt && hasRealSerialCmd()) {
      interrupted = true;
      break;
    }
    uint32_t frames = min((uint32_t)64, totalSamples - i);
    for (uint32_t f = 0; f < frames; f++, i++) {
      float env = decayEnv;
      if (i < attackSamples && attackSamples > 0) env *= (float)i / attackSamples;
      else if (i >= totalSamples - releaseSamples && releaseSamples > 0) env *= (float)(totalSamples - i) / releaseSamples;
      decayEnv *= decayFactor;

      float wave = musicBoxTimbre
                   ? (sinf(phase1) + 0.22f * sinf(phase2)) * 0.81f
                   : sinf(phase1);

      int16_t sample = (int16_t)constrain((int)(wave * env * volumeLevel), -16000, 16000);
      buf[f * 2]     = sample; // Left
      buf[f * 2 + 1] = sample; // Right (MAX98357A 預設混合 L/R 平均值)

      phase1 += step1;
      if (phase1 >= 2.0f * M_PI) phase1 -= 2.0f * M_PI;
      phase2 += step2;
      if (phase2 >= 2.0f * M_PI) phase2 -= 2.0f * M_PI;
    }
    i2s_write(I2S_PORT, buf, frames * 2 * sizeof(int16_t), &bytesWritten, portMAX_DELAY);
  }

  i2s_zero_dma_buffer(I2S_PORT);
  return !interrupted;
}

float midiToFreq(int note) {
  while (note > 0 && note < 48) note += 12;
  while (note > 96) note -= 12;
  return 440.0f * powf(2.0f, (note - 69) / 12.0f);
}

void scanSdTxt() {
  txtList.clear();
  if (!sdOK) return;
  File root = SD.open("/");
  if (!root) return;
  File f = root.openNextFile();
  while (f) {
    if (!f.isDirectory()) {
      String name = String(f.name());
      if (!name.startsWith("/")) name = "/" + name;
      String lower = name;
      lower.toLowerCase();
      if (lower.endsWith(".txt") && !name.startsWith("/.")) {
        txtList.push_back(name);
      }
    }
    f.close();
    f = root.openNextFile();
  }
  root.close();
  Serial.printf("[SD] 找到 %d 首 .txt 譜面：\n", (int)txtList.size());
  for (size_t i = 0; i < txtList.size(); i++) {
    Serial.printf("  [%d] %s\n", (int)i + 1, txtList[i].c_str());
  }
}

bool openTrack(int idx) {
  if (songFile) songFile.close();
  if (txtList.empty()) {
    Serial.println("[錯誤] 找不到任何 .txt 譜面");
    return false;
  }
  trackIdx = (idx + (int)txtList.size()) % (int)txtList.size();
  songFile = SD.open(txtList[trackIdx].c_str());
  if (!songFile) return false;
  Serial.printf("[MAX98357A 播放] [%d/%d] %s (Vol=%d, Speed=%.2fx)\n",
                trackIdx + 1, (int)txtList.size(), txtList[trackIdx].c_str(), volumeLevel, speedScale);
  return true;
}

void stepTxt() {
  if (!songFile && !openTrack(trackIdx)) {
    isPlayingTxt = false;
    return;
  }
  if (!songFile.available()) {
    songFile.close();
    writeSilenceMs(500, true);
    openTrack(trackIdx + 1);
    return;
  }
  String line = songFile.readStringUntil('\n');
  line.trim();
  if (line.length() == 0 || !isDigit(line[0])) return;

  int c1 = line.indexOf(',');
  if (c1 < 0) return;
  int c2 = line.indexOf(',', c1 + 1);
  int note = line.substring(0, c1).toInt();
  uint32_t dur = (c2 < 0) ? line.substring(c1 + 1).toInt() : line.substring(c1 + 1, c2).toInt();
  uint32_t gap = (c2 < 0) ? 20 : line.substring(c2 + 1).toInt();

  uint32_t sDur = (uint32_t)max(20.0f, dur / speedScale);
  uint32_t sGap = (uint32_t)(gap / speedScale);

  if (note <= 0) {
    writeSilenceMs(sDur + sGap, true);
  } else {
    if (!playToneI2S(midiToFreq(note), sDur, true)) return;
    if (sGap > 0) writeSilenceMs(sGap, true);
  }
}

void runI2sQualityTest() {
  isPlayingTxt = false;
  if (songFile) songFile.close();
  Serial.println("\n[I2S 音質測試] 播放 C4-E4-G4-C5 琶音與長音...");
  const float notes[] = {261.63f, 329.63f, 392.00f, 523.25f, 659.25f};
  for (int i = 0; i < 5; i++) {
    if (!playToneI2S(notes[i], (i == 4) ? 900 : 350, true)) return;
    writeSilenceMs(60, true);
  }
  Serial.println("[I2S 音質測試完成] 靜音狀態下可貼近喇叭聽底噪。\n");
}

void printMenu() {
  Serial.println("\n=========== MAX98357A (I2S) 獨立音質測試選單 ===========");
  Serial.println("  't' : 播放 I2S 音質測試琶音 (C4-E4-G4-C5-E5)");
  Serial.println("  '2' : 開始 / 暫停播放 MicroSD .txt 譜面");
  Serial.println("  'n' / 'b' : 下一首 / 上一首 .txt 譜面");
  Serial.println("  '+' / '-' : 調大 / 調小數位音量 (安全上限 9000)");
  Serial.println("  'w' : 切換音色 (音樂盒柔音 / 純淨正弦波)");
  Serial.println("  '0' : 停止發聲並清空 I2S 緩衝區 (測靜音底噪)");
  Serial.println("========================================================\n");
}

void setup() {
  WiFi.disconnect(true);
  WiFi.mode(WIFI_OFF);
  btStop();

  Serial.begin(115200);
  delay(400);
  setupI2S();

  SPI.begin(SPI_SCK_PIN, SPI_MISO_PIN, SPI_MOSI_PIN, SD_CS_PIN);
  if (SD.begin(SD_CS_PIN, SPI, 4000000)) {
    sdOK = true;
    scanSdTxt();
  }
  printMenu();
}

void loop() {
  if (hasRealSerialCmd()) {
    char c = Serial.read();
    switch (c) {
      case '0':
        isPlayingTxt = false;
        if (songFile) songFile.close();
        i2s_zero_dma_buffer(I2S_PORT);
        Serial.println("[靜音] I2S 已歸零，可貼近喇叭比較底噪。");
        break;
      case 't':
      case 'T':
        runI2sQualityTest();
        break;
      case '2':
        if (isPlayingTxt) {
          isPlayingTxt = false;
          if (songFile) songFile.close();
          i2s_zero_dma_buffer(I2S_PORT);
          Serial.println("[暫停]");
        } else {
          if (txtList.empty()) scanSdTxt();
          isPlayingTxt = true;
          openTrack(trackIdx);
        }
        break;
      case 'n':
      case 'N':
        if (!txtList.empty()) { isPlayingTxt = true; openTrack(trackIdx + 1); }
        break;
      case 'b':
      case 'B':
        if (!txtList.empty()) { isPlayingTxt = true; openTrack(trackIdx - 1); }
        break;
      case '+':
      case '=':
        volumeLevel = constrain(volumeLevel + 700, 800, 9000);
        Serial.printf("[音量] volumeLevel = %d / 9000\n", volumeLevel);
        break;
      case '-':
      case '_':
        volumeLevel = constrain(volumeLevel - 700, 800, 9000);
        Serial.printf("[音量] volumeLevel = %d / 9000\n", volumeLevel);
        break;
      case 'w':
      case 'W':
        musicBoxTimbre = !musicBoxTimbre;
        Serial.printf("[音色] %s\n", musicBoxTimbre ? "音樂盒柔音" : "純淨正弦波");
        break;
    }
  }

  if (isPlayingTxt) {
    stepTxt();
  } else {
    delay(15);
  }
}