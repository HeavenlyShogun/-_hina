/**
 * ============================================================================
 * 檔案名稱: 05_pam8403_dac_mp3_player_low_noise.ino
 * 適用硬體: ESP32 DevKit + PAM8403 (B50K旋鈕) + 4Ω 3W 雙喇叭 + SSD1306 OLED + MicroSD
 * 
 * 硬體腳位完全對應:
 *   1. PAM8403 功放模組:
 *      - power + : ESP32 5V (VIN)
 *      - power - : ESP32 GND
 *      - input L : ESP32 GPIO 25 (內建 DAC1 左聲道類比輸出)
 *      - input G : ESP32 GND (音訊參考共地)
 *      - input R : ESP32 GPIO 26 (內建 DAC2 右聲道類比輸出)
 *   2. SSD1306 OLED (0.96 吋 I2C):
 *      - VCC / GND : 3V3 / GND
 *      - SDA / SCL : GPIO 21 / GPIO 32
 *   3. MicroSD 卡模組 (VSPI):
 *      - VCC / GND : 5V / GND
 *      - CS / SCK / MISO / MOSI : GPIO 5 / 18 / 19 / 23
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

// 註: ESP32 內建 DAC 固定綁定 GPIO 25 與 GPIO 26

// ==================== 2. 系統與音質參數 ====================
// 內建 DAC 搭配 PAM8403 的最佳不破音軟體增益 (0.05 ~ 0.90)，可用 Serial '+' / '-' 即時微調
float dacGain = 0.35f;

Adafruit_SSD1306 display(SCREEN_WIDTH, SCREEN_HEIGHT, &Wire, -1);
AudioGeneratorMP3     *mp3  = NULL;
AudioFileSourceSD     *file = NULL;
AudioFileSourceBuffer *buff = NULL;
AudioOutputI2S        *out  = NULL;

std::vector<String> playlist;
int currentTrackIndex = 0;
bool isPaused = false;
bool oledAvailable = false;

// ==================== 輔助函式宣告 ====================
void disableRFNoise();
void scanSDPlaylist();
bool startTrack(int index);
void stopCurrentTrack();
void updateOLEDNowPlaying();
void handleSerialCommands();
void playPureDACTestTone();

// ==================== 初始化 Setup ====================
void setup() {
  // 1. 第一時間關閉 Wi-Fi 與藍牙射頻，消除 PAM8403 最怕的 5V 電源高頻雜音
  disableRFNoise();

  Serial.begin(115200);
  delay(800);
  Serial.println("\n=======================================================");
  Serial.println("  ESP32 + PAM8403 內建 DAC 立體聲播放器 (極致降噪版)");
  Serial.println("=======================================================");

  // 2. 初始化 OLED (降速至 100kHz 減少對音訊共地的干擾)
  Wire.begin(OLED_SDA_PIN, OLED_SCL_PIN, 100000);
  if (!display.begin(SSD1306_SWITCHCAPVCC, OLED_I2C_ADDR)) {
    Serial.println("[警告] OLED 初始化失敗 (請檢查 GPIO 21/32 焊點)");
    oledAvailable = false;
  } else {
    oledAvailable = true;
    display.clearDisplay();
    display.setTextSize(1);
    display.setTextColor(SSD1306_WHITE);
    display.setCursor(0, 14);
    display.println("PAM8403 DAC Player");
    display.setCursor(0, 32);
    display.println("RF OFF & Buffered");
    display.display();
  }

  // 3. 初始化 MicroSD 卡 (4MHz 低雜訊速率)
  SPI.begin(SPI_SCK_PIN, SPI_MISO_PIN, SPI_MOSI_PIN, SD_CS_PIN);
  if (!SD.begin(SD_CS_PIN, SPI, 4000000)) {
    Serial.println("[錯誤] SD 卡掛載失敗！請檢查 CS=5 / 18 / 19 / 23 與 5V 供電。");
    if (oledAvailable) {
      display.clearDisplay();
      display.setCursor(0, 20);
      display.println("SD Card Error!");
      display.display();
    }
    return;
  }
  Serial.println("[成功] SD 卡掛載成功！");

  // 4. 掃描 SD 卡根目錄的所有 MP3
  scanSDPlaylist();
  if (playlist.empty()) {
    Serial.println("[錯誤] SD 卡根目錄找不到任何 .mp3 檔案！");
    return;
  }

  // 5. 初始化為 ESP32 內建雙聲道類比 DAC 模式 (GPIO 25 & GPIO 26)
  out = new AudioOutputI2S(0, AudioOutputI2S::INTERNAL_DAC);
  out->SetOutputModeMono(false); // 立體聲雙聲道輸出到 GPIO 25(L) 與 GPIO 26(R)
  out->SetGain(dacGain);

  // 6. 啟動第一首曲目
  startTrack(currentTrackIndex);

  Serial.println("-------------------------------------------------------");
  Serial.println("[Serial 控制與除錯指令] 請在上方輸入框輸入以下單一字元：");
  Serial.println("  'n' : 下一首          | 'b' : 上一首");
  Serial.println("  'p' : 暫停 / 繼續     | 'l' : 印出歌單");
  Serial.println("  '+' : 調高 DAC 輸出   | '-' : 調低 DAC 輸出 (防破音)");
  Serial.println("  't' : 440Hz 純淨測試音 (不讀 SD 卡直接測試 PAM8403 喇叭)");
  Serial.println("  '0' : 軟體靜音測試 (檢查硬體 5V/GND 是否還有底噪)");
  Serial.println("-------------------------------------------------------");
}

// ==================== 主迴圈 Loop ====================
void loop() {
  if (mp3 != NULL && mp3->isRunning() && !isPaused) {
    if (!mp3->loop()) {
      out->SetGain(0.0f);
      delay(30);
      mp3->stop();
      Serial.println("[完成] 曲目播放完畢，自動切換下一首...");
      if (!playlist.empty()) {
        currentTrackIndex = (currentTrackIndex + 1) % playlist.size();
        startTrack(currentTrackIndex);
      }
    }
  } else {
    vTaskDelay(10 / portTICK_PERIOD_MS);
  }

  handleSerialCommands();
}

// ==================== 功能實作區 ====================

void disableRFNoise() {
  WiFi.disconnect(true);
  WiFi.mode(WIFI_OFF);
  btStop();
}

void scanSDPlaylist() {
  playlist.clear();
  String defaultTarget = "/Only My Railgun.mp3";
  int preferredIndex = 0;

  Serial.println("\n[清單] SD 卡根目錄檔案列表：");
  File root = SD.open("/");
  root.rewindDirectory();
  File f = root.openNextFile();
  while (f) {
    if (!f.isDirectory()) {
      String fname = String(f.name());
      if (!fname.startsWith("/")) fname = "/" + fname;
      Serial.print("  -> ");
      Serial.println(fname);

      String lowerName = fname;
      lowerName.toLowerCase();
      if (lowerName.endsWith(".mp3") && !fname.startsWith("/.")) {
        if (fname.equalsIgnoreCase(defaultTarget)) {
          preferredIndex = playlist.size();
        }
        playlist.push_back(fname);
      }
    }
    f.close();
    f = root.openNextFile();
    vTaskDelay(1);
  }
  root.close();
  currentTrackIndex = preferredIndex;
  Serial.printf("[成功] 共載入 %d 首 MP3 音檔。\n\n", (int)playlist.size());
}

void stopCurrentTrack() {
  if (out != NULL) {
    out->SetGain(0.0f);
    delay(20);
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
}

bool startTrack(int index) {
  if (playlist.empty() || index < 0 || index >= (int)playlist.size()) return false;

  stopCurrentTrack();
  String fileName = playlist[index];
  Serial.printf("[播放] 開始播放 [%d/%d]: %s\n", index + 1, (int)playlist.size(), fileName.c_str());

  file = new AudioFileSourceSD(fileName.c_str());
  if (!file->isOpen()) {
    Serial.println("[錯誤] 無法開啟指定音檔！");
    return false;
  }

  buff = new AudioFileSourceBuffer(file, 4096);
  isPaused = false;
  updateOLEDNowPlaying();

  mp3 = new AudioGeneratorMP3();
  mp3->begin(buff, out);
  out->SetGain(dacGain);
  return true;
}

void updateOLEDNowPlaying() {
  if (!oledAvailable || playlist.empty()) return;

  String fileName = playlist[currentTrackIndex];
  display.clearDisplay();
  display.setTextSize(1);
  display.setCursor(0, 0);
  display.printf("DAC Play [%d/%d] %s",
                 currentTrackIndex + 1,
                 (int)playlist.size(),
                 isPaused ? "[||]" : "[>]");

  display.setCursor(0, 18);
  display.println(fileName.substring(1));

  display.drawLine(0, 42, 128, 42, SSD1306_WHITE);
  display.setCursor(0, 50);
  display.printf("Gain: %.2f (B50K Vol)", dacGain);
  display.display();
}

void playPureDACTestTone() {
  Serial.println("[純淨測試] 暫停 MP3，透過 GPIO 25/26 輸出 2 秒 440Hz 純淨正弦波...");
  bool wasPlaying = !isPaused;
  isPaused = true;
  if (out != NULL) out->SetGain(0.0f);

  // 直接用 ESP32 內建 dacWrite 產生純淨 440Hz 測試音 (完全不經 I2S 與 SD 卡)
  unsigned long start = millis();
  float phase = 0.0f;
  while (millis() - start < 2000) {
    uint8_t val = (uint8_t)(128.0f + 50.0f * sinf(phase));
    dacWrite(25, val);
    dacWrite(26, val);
    phase += 2.0f * M_PI * 440.0f / 8000.0f;
    if (phase >= 2.0f * M_PI) phase -= 2.0f * M_PI;
    delayMicroseconds(125);
  }
  dacWrite(25, 128);
  dacWrite(26, 128);
  Serial.println("[純淨測試] 結束！若這 2 秒聲音乾淨，代表 PAM8403 與雙喇叭焊接完全正常。");
  if (wasPlaying) {
    isPaused = false;
    if (out != NULL) out->SetGain(dacGain);
  }
}

void handleSerialCommands() {
  if (!Serial.available()) return;
  char cmd = Serial.read();
  if (cmd == 'n' || cmd == 'N') {
    if (!playlist.empty()) {
      currentTrackIndex = (currentTrackIndex + 1) % playlist.size();
      startTrack(currentTrackIndex);
    }
  } else if (cmd == 'b' || cmd == 'B') {
    if (!playlist.empty()) {
      currentTrackIndex = (currentTrackIndex - 1 + playlist.size()) % playlist.size();
      startTrack(currentTrackIndex);
    }
  } else if (cmd == 'p' || cmd == 'P') {
    isPaused = !isPaused;
    if (isPaused && out != NULL) out->SetGain(0.0f);
    else if (out != NULL) out->SetGain(dacGain);
    Serial.println(isPaused ? "[暫停] 已暫停播放" : "[繼續] 恢復播放");
    updateOLEDNowPlaying();
  } else if (cmd == '+' || cmd == '=') {
    dacGain = constrain(dacGain + 0.05f, 0.05f, 0.90f);
    if (!isPaused && out != NULL) out->SetGain(dacGain);
    Serial.printf("[增益調整] dacGain = %.2f\n", dacGain);
    updateOLEDNowPlaying();
  } else if (cmd == '-' || cmd == '_') {
    dacGain = constrain(dacGain - 0.05f, 0.05f, 0.90f);
    if (!isPaused && out != NULL) out->SetGain(dacGain);
    Serial.printf("[增益調整] dacGain = %.2f (降低可減少破音)\n", dacGain);
    updateOLEDNowPlaying();
  } else if (cmd == 't' || cmd == 'T') {
    playPureDACTestTone();
  } else if (cmd == '0') {
    isPaused = true;
    if (out != NULL) out->SetGain(0.0f);
    Serial.println("[靜音測試] 已將軟體增益歸零！若此時喇叭仍有滋滋聲，請檢查 PAM8403 電源與雙重接地 (power- 與 input G)。");
    updateOLEDNowPlaying();
  } else if (cmd == 'l' || cmd == 'L') {
    Serial.println("\n=== 播放清單 ===");
    for (size_t i = 0; i < playlist.size(); i++) {
      Serial.printf(" %s [%d] %s\n", (i == currentTrackIndex) ? "->" : "  ", (int)i + 1, playlist[i].c_str());
    }
  }
}