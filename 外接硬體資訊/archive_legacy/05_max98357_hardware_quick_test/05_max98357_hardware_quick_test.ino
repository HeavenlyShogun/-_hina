/**
 * ============================================================================
 * 檔案名稱: 05_max98357_hardware_quick_test.ino
 * 用途: ESP32 + MAX98357A (I2S 數位功放) + OLED + MicroSD 硬體自檢程式
 * 相容環境: ESP32 Core 3.3.12 + ESP8266Audio 2.4.3
 *
 * 接線對照:
 *   - MAX98357A : VIN -> 5V, GND -> GND, BCLK -> GPIO 26, LRC -> GPIO 25, DIN -> GPIO 22 (已依接線圖對齊)
 *   - OLED      : VCC -> 3V3, GND -> GND, SDA -> GPIO 21, SCL -> GPIO 32
 *   - MicroSD   : VCC -> 5V,  GND -> GND, CS -> 5, SCK -> 18, MISO -> 19, MOSI -> 23
 * ============================================================================
 */

#include <Arduino.h>
#include <WiFi.h>
#include <SD.h>
#include <SPI.h>
#include <Wire.h>
#include <math.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include "AudioOutputI2S.h"

#define SD_CS_PIN     5
#define SPI_SCK_PIN   18
#define SPI_MISO_PIN  19
#define SPI_MOSI_PIN  23

#define OLED_SDA_PIN  21
#define OLED_SCL_PIN  32

#define I2S_DOUT_PIN  22  // 接 MAX98357A DIN (依接線圖)
#define I2S_LRC_PIN   25  // 接 MAX98357A LRC (依接線圖)
#define I2S_BCLK_PIN  26  // 接 MAX98357A BCLK (依接線圖)

Adafruit_SSD1306 display(128, 64, &Wire, -1);
AudioOutputI2S *audioOut = NULL;
bool oledOK = false;
float testGain = 0.30f;

void showStatus(const char* title, const char* line2, const char* line3) {
  Serial.printf("[%s] %s | %s\n", title, line2, line3);
  if (!oledOK) return;
  display.clearDisplay();
  display.setTextSize(1);
  display.setTextColor(SSD1306_WHITE);
  display.setCursor(0, 0);
  display.println(title);
  display.drawLine(0, 12, 128, 12, SSD1306_WHITE);
  display.setCursor(0, 20);
  display.println(line2);
  display.drawLine(0, 46, 128, 46, SSD1306_WHITE);
  display.setCursor(0, 52);
  display.println(line3);
  display.display();
}

void initI2S() {
  if (audioOut == NULL) {
    audioOut = new AudioOutputI2S(0, AudioOutputI2S::EXTERNAL_I2S);
    audioOut->SetPinout(I2S_BCLK_PIN, I2S_LRC_PIN, I2S_DOUT_PIN);
    audioOut->SetOutputModeMono(true);
  }
}

void playToneI2S(float freqHz, int durationMs) {
  initI2S();
  const int sampleRate = 16000;
  const int totalSamples = (sampleRate * durationMs) / 1000;
  const float phaseStep = (2.0f * M_PI * freqHz) / (float)sampleRate;

  audioOut->SetRate(sampleRate);
  // ESP8266Audio 2.4.3 預設 16-bit，無需呼叫已移除之 SetBitsPerSample
  audioOut->SetChannels(2);
  audioOut->SetGain(testGain);
  audioOut->begin();

  float phase = 0.0f;
  const int fadeSamples = 160; // 10ms 淡入淡出防爆音
  for (int i = 0; i < totalSamples; i++) {
    float env = 1.0f;
    if (i < fadeSamples) env = (float)i / (float)fadeSamples;
    else if (i > totalSamples - fadeSamples) env = (float)(totalSamples - i) / (float)fadeSamples;

    int16_t val = (int16_t)(18000.0f * env * sinf(phase));
    int16_t frame[2] = {val, val};
    while (!audioOut->ConsumeSample(frame)) {
      delay(1);
    }
    phase += phaseStep;
    if (phase >= 2.0f * M_PI) phase -= 2.0f * M_PI;
  }

  // 送入一小段靜音清空 DMA，徹底防爆音
  int16_t zero[2] = {0, 0};
  for (int i = 0; i < 256; i++) {
    while (!audioOut->ConsumeSample(zero)) delay(1);
  }
  audioOut->stop();
}

void runFullDiagnostics() {
  Serial.println("\n================ MAX98357A I2S 硬體自檢開始 ================");
  showStatus("STEP 1: 440Hz", "MAX98357A I2S", "DIN=25 LRC=26 BCLK=27");
  playToneI2S(440.0f, 1000);
  delay(250);

  showStatus("STEP 2: 523Hz", "MAX98357A I2S", "Playing C5 Tone");
  playToneI2S(523.25f, 1000);
  delay(250);

  showStatus("STEP 3: ARPEGGIO", "C4->E4->G4->C5", "Checking Clarity");
  float notes[] = {261.63f, 329.63f, 392.00f, 523.25f};
  for (int i = 0; i < 4; i++) {
    playToneI2S(notes[i], 320);
    delay(60);
  }

  showStatus("STEP 4: SILENCE", "I2S Stopped (3s)", "Should be 100% Quiet");
  delay(3000);

  showStatus("TEST COMPLETE", "Send 1/2/3/4/5", "in Serial (115200)");
  Serial.println("================ 自檢完成！輸入 1=440Hz 2=523Hz 3=琶音 5=重跑 ================\n");
}

void setup() {
  WiFi.disconnect(true);
  WiFi.mode(WIFI_OFF);
  btStop();

  Serial.begin(115200);
  delay(600);
  Serial.println("\n=======================================================");
  Serial.println("  ESP32 + MAX98357A (I2S 數位功放) 硬體快速自檢程式");
  Serial.println("  腳位: DIN=GPIO25 | LRC=GPIO26 | BCLK=GPIO27");
  Serial.println("=======================================================");

  Wire.begin(OLED_SDA_PIN, OLED_SCL_PIN, 100000);
  if (display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
    oledOK = true;
    Serial.println("[OK] SSD1306 OLED (GPIO 21/32) 初始化成功！");
  } else {
    Serial.println("[ERROR] SSD1306 OLED 找不到！");
  }

  SPI.begin(SPI_SCK_PIN, SPI_MISO_PIN, SPI_MOSI_PIN, SD_CS_PIN);
  if (SD.begin(SD_CS_PIN, SPI, 8000000)) {
    Serial.println("[OK] MicroSD 卡掛載成功！根目錄檔案：");
    File root = SD.open("/");
    File f = root.openNextFile();
    int mp3Count = 0, txtCount = 0;
    while (f) {
      if (!f.isDirectory()) {
        String n = String(f.name());
        Serial.printf("  -> %s (%u bytes)\n", n.c_str(), (unsigned int)f.size());
        n.toLowerCase();
        if (n.endsWith(".mp3")) mp3Count++;
        if (n.endsWith(".txt")) txtCount++;
      }
      f.close();
      f = root.openNextFile();
    }
    root.close();
    Serial.printf("[OK] 共找到 %d 首 MP3、%d 份 .txt 譜面。\n", mp3Count, txtCount);
  } else {
    Serial.println("[ERROR] MicroSD 卡掛載失敗！");
  }

  runFullDiagnostics();
}

void loop() {
  if (Serial.available()) {
    char c = Serial.read();
    if (c == '1') {
      showStatus("TEST 440Hz", "A4 Pure Sine", "I2S Digital");
      playToneI2S(440.0f, 1500);
    } else if (c == '2') {
      showStatus("TEST 523Hz", "C5 Pure Sine", "I2S Digital");
      playToneI2S(523.25f, 1500);
    } else if (c == '3') {
      showStatus("TEST ARPEGGIO", "C4 E4 G4 C5", "I2S Digital");
      float notes[] = {261.63f, 329.63f, 392.00f, 523.25f};
      for (int i = 0; i < 4; i++) { playToneI2S(notes[i], 350); delay(60); }
    } else if (c == '5') {
      runFullDiagnostics();
    }
  }
  delay(20);
}
