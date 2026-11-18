/**
 * ============================================================================
 * 檔案名稱: 05_pam8403_hardware_quick_test.ino
 * 用途: 【1分鐘極速編譯】ESP32 + PAM8403 雙喇叭獨立聲道、OLED 與 SD 卡硬體自檢程式
 * 特點: 不載入龐大的 ESP8266Audio 庫，編譯與燒錄速度極快（約 5~10 秒），
 *       專用來驗證《ESP32 + PAM8403 立體聲 MP3 播放器接線圖.pdf》每一條線是否接對！
 *
 * 硬體腳位完全對應接線圖:
 *   - PAM8403 power+ -> ESP32 5V (VIN)
 *   - PAM8403 power- -> ESP32 GND (必接！電源地)
 *   - PAM8403 in L   -> ESP32 GPIO 25 (內建 DAC1 左聲道)
 *   - PAM8403 in G   -> ESP32 GND (必接！音訊參考共地，未接會只有電流雜音)
 *   - PAM8403 in R   -> ESP32 GPIO 26 (內建 DAC2 右聲道)
 *   - 左喇叭 (4Ω 3W) -> PAM8403 lout+ / lout- (嚴禁接 GND)
 *   - 右喇叭 (4Ω 3W) -> PAM8403 rout+ / rout- (嚴禁接 GND)
 *   - SSD1306 OLED   -> VCC: 3V3, GND: GND, SDA: GPIO 21, SCL: GPIO 32
 *   - MicroSD (VSPI) -> VCC: 5V,  GND: GND, CS: 5, SCK: 18, MISO: 19, MOSI: 23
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

#define SD_CS_PIN     5
#define SPI_SCK_PIN   18
#define SPI_MISO_PIN  19
#define SPI_MOSI_PIN  23
#define OLED_SDA_PIN  21
#define OLED_SCL_PIN  32
#define LED_PIN       2
#define DAC_LEFT_PIN  25
#define DAC_RIGHT_PIN 26

Adafruit_SSD1306 display(128, 64, &Wire, -1);
bool oledOK = false;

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

// 使用 ESP32 內建硬體 DAC 輸出純淨正弦波 (amplitude 建議 35~50，避免 PAM8403 破音)
void playToneDAC(bool leftOn, bool rightOn, float freqHz, int durationMs, uint8_t amplitude = 42) {
  unsigned long startMs = millis();
  float phase = 0.0f;
  const float sampleRate = 16000.0f;
  const float phaseStep = (2.0f * M_PI * freqHz) / sampleRate;

  while (millis() - startMs < (unsigned long)durationMs) {
    uint8_t sample = (uint8_t)(128.0f + amplitude * sinf(phase));
    dacWrite(DAC_LEFT_PIN,  leftOn  ? sample : 128);
    dacWrite(DAC_RIGHT_PIN, rightOn ? sample : 128);
    phase += phaseStep;
    if (phase >= 2.0f * M_PI) phase -= 2.0f * M_PI;
    delayMicroseconds(62); // ~16kHz
  }
  // 回到中點直流電位 128，消除啵啵聲
  dacWrite(DAC_LEFT_PIN, 128);
  dacWrite(DAC_RIGHT_PIN, 128);
}

void runFullDiagnostics() {
  Serial.println("\n================ 開始執行硬體接線診斷 ================");

  // Step 1: 測試左聲道 (GPIO 25 -> in L -> lout+/lout-)
  showStatus("STEP 1: LEFT CH", "GPIO 25 -> in L", "Playing 440Hz (A4)");
  playToneDAC(true, false, 440.0f, 1200);
  delay(300);

  // Step 2: 測試右聲道 (GPIO 26 -> in R -> rout+/rout-)
  showStatus("STEP 2: RIGHT CH", "GPIO 26 -> in R", "Playing 523Hz (C5)");
  playToneDAC(false, true, 523.25f, 1200);
  delay(300);

  // Step 3: 測試雙聲道立體聲和弦 (C4 -> E4 -> G4 -> C5)
  showStatus("STEP 3: STEREO", "Both Speakers ON", "Playing Arpeggio");
  float notes[] = {261.63f, 329.63f, 392.00f, 523.25f};
  for (int i = 0; i < 4; i++) {
    playToneDAC(true, true, notes[i], 350);
    delay(60);
  }

  // Step 4: 測試靜音底噪 (鎖定中點電位 128)
  showStatus("STEP 4: NOISE CHK", "DAC Muted (3 sec)", "Listen for hum/buzz");
  dacWrite(DAC_LEFT_PIN, 128);
  dacWrite(DAC_RIGHT_PIN, 128);
  delay(3000);

  showStatus("DIAGNOSTIC DONE", "Send '1'~'5' in", "Serial Monitor");
  Serial.println("================ 診斷完成！請輸入 1~5 單獨測試 ================\n");
}

void setup() {
  // 第一時間關閉 Wi-Fi 與藍牙射頻，徹底消除 300mA 突波造成的「滋滋滋」背景電流聲
  WiFi.disconnect(true);
  WiFi.mode(WIFI_OFF);
  btStop();

  pinMode(LED_PIN, OUTPUT);
  digitalWrite(LED_PIN, HIGH);
  dacWrite(DAC_LEFT_PIN, 128);
  dacWrite(DAC_RIGHT_PIN, 128);

  Serial.begin(115200);
  delay(600);
  Serial.println("\n=======================================================");
  Serial.println("  ESP32 + PAM8403 1分鐘硬體接線診斷程式 (極速編譯版)");
  Serial.println("=======================================================");

  // 1. 檢查 OLED (SDA=21, SCL=32, 降速 100kHz 抗干擾)
  Wire.begin(OLED_SDA_PIN, OLED_SCL_PIN, 100000);
  if (display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
    oledOK = true;
    Serial.println("[OK] SSD1306 OLED (GPIO 21/32) 初始化成功！");
  } else {
    Serial.println("[ERROR] SSD1306 OLED 找不到！請檢查 VCC(3V3)/GND/SDA(21)/SCL(32)");
  }

  // 2. 檢查 MicroSD 卡 (VSPI: CS=5, SCK=18, MISO=19, MOSI=23, 4MHz 抗干擾)
  SPI.begin(SPI_SCK_PIN, SPI_MISO_PIN, SPI_MOSI_PIN, SD_CS_PIN);
  if (SD.begin(SD_CS_PIN, SPI, 4000000)) {
    Serial.println("[OK] MicroSD 卡掛載成功！根目錄 MP3 檔案清單：");
    File root = SD.open("/");
    File f = root.openNextFile();
    int mp3Count = 0;
    while (f) {
      if (!f.isDirectory()) {
        Serial.printf("  -> %s (%u bytes)\n", f.name(), (unsigned int)f.size());
        String n = String(f.name());
        n.toLowerCase();
        if (n.endsWith(".mp3")) mp3Count++;
      }
      f.close();
      f = root.openNextFile();
    }
    root.close();
    Serial.printf("[OK] 共找到 %d 首 MP3 檔案。\n", mp3Count);
  } else {
    Serial.println("[ERROR] MicroSD 卡掛載失敗！請檢查 CS=5, SCK=18, MISO=19, MOSI=23 與 FAT32 格式。");
  }

  runFullDiagnostics();
  digitalWrite(LED_PIN, LOW);

  Serial.println("可用 Serial 指令：");
  Serial.println("  '1' : 單獨測試【左喇叭】 (GPIO 25 -> in L)");
  Serial.println("  '2' : 單獨測試【右喇叭】 (GPIO 26 -> in R)");
  Serial.println("  '3' : 測試【雙喇叭立體聲琶音】");
  Serial.println("  '4' : 鎖定靜音（檢查 PAM8403 雙重共地 power- 與 in G 是否有底噪）");
  Serial.println("  '5' : 重新執行完整四階段自動測試");
}

void loop() {
  if (Serial.available()) {
    char c = Serial.read();
    if (c == '1') {
      showStatus("TEST LEFT", "GPIO 25 -> in L", "440Hz 2 sec");
      playToneDAC(true, false, 440.0f, 2000);
    } else if (c == '2') {
      showStatus("TEST RIGHT", "GPIO 26 -> in R", "523Hz 2 sec");
      playToneDAC(false, true, 523.25f, 2000);
    } else if (c == '3') {
      showStatus("TEST STEREO", "GPIO 25 & 26", "Arpeggio");
      float notes[] = {261.63f, 329.63f, 392.00f, 523.25f};
      for (int i = 0; i < 4; i++) {
        playToneDAC(true, true, notes[i], 400);
        delay(60);
      }
    } else if (c == '4') {
      dacWrite(DAC_LEFT_PIN, 128);
      dacWrite(DAC_RIGHT_PIN, 128);
      showStatus("MUTED", "DAC locked at 128", "Check Ground Noise");
    } else if (c == '5') {
      runFullDiagnostics();
    }
  }
  delay(20);
}
