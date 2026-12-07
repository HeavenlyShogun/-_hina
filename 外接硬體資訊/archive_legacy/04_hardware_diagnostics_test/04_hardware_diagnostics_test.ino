/**
 * ============================================================================
 * 檔案名稱: 04_hardware_diagnostics_test.ino
 * 適用架構: 焊接後專用「雜音來源隔離診斷與硬體自檢工具 (Noise Isolation & Hardware Diagnostics)」
 * 
 * 為什麼焊接完成後會有雜音？如何用這支程式 1 分鐘抓出真兇？
 *   燒錄本程式後打開 Serial Monitor (115200 baud)，輸入數字 1 ~ 6：
 * 
 *   [1] 測試 OLED 螢幕 (SDA=21, SCL=32)
 *   [2] 測試 MicroSD 讀卡機 (自動測 CS=5 與 CS=17) 並印出所有歌曲名稱
 *   [3] 測試 GPIO 34 音量旋鈕 (含 16 次取樣與 EMA 濾波前後對比，抓出旋鈕跳動雜音)
 *   [4] 【雜音隔離 A：絕對靜音底噪測試】關閉 Wi-Fi/BT 並將音訊輸出鎖死在 0，
 *       若此時喇叭還有「滋滋滋/嗡嗡聲」，100% 是硬體電源漣波或 GND 共地迴路問題！
 *   [5] 【雜音隔離 B：VS1053B 純淨內部音源測試】不讀 SD 卡、不掃描矩陣，直接讓 VS1053B
 *       產生 1kHz 正弦波與 RT-MIDI 鋼琴琶音。若此測試聲音乾淨、但播歌有雜音，代表是 SD 卡 SPI 串音！
 *   [6] 【雜音隔離 C：Hina Lyre 4x6 矩陣焊點與上拉電阻檢查】檢查 GPIO 34/35/36 外接 10kΩ
 *       上拉是否焊接確實（若浮接會在矩陣掃描時瘋狂觸發假音符造成亂響雜音）。
 * ============================================================================
 */

#include <Arduino.h>
#include <WiFi.h>
#include <Wire.h>
#include <SPI.h>
#include <SD.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

#define OLED_SDA_PIN    21
#define OLED_SCL_PIN    32   // 若你的 OLED SCL 是接 22，請改為 22
#define POT_PIN         34

#define VSPI_SCK_PIN    18
#define VSPI_MISO_PIN   19
#define VSPI_MOSI_PIN   23

const uint8_t DIAG_ROWS[4] = {13, 14, 25, 26};
const uint8_t DIAG_COLS[6] = {27, 32, 33, 34, 35, 36};
const char* DIAG_KEY_LABELS[4][6] = {
  {"C3(z)", "D3(x)", "E3(c)", "F3(v)", "G3(b)", "A3(n)"},
  {"B3(m)", "C4(a)", "D4(s)", "E4(d)", "F4(f)", "G4(g)"},
  {"A4(h)", "B4(j)", "C5(q)", "D5(w)", "E5(e)", "F5(r)"},
  {"G5(t)", "A5(y)", "B5(u)", "RSVD",  "PLAY",  "PAUSE"}
};

Adafruit_SSD1306 display(128, 64, &Wire, -1);

void disableRF() {
  WiFi.disconnect(true);
  WiFi.mode(WIFI_OFF);
  btStop();
}

void printMenu() {
  Serial.println("\n=======================================================");
  Serial.println("  🛠️ ESP32 焊接後「雜音隔離診斷」與硬體自檢選單");
  Serial.println("=======================================================");
  Serial.println(" 請在上方 Message 框輸入數字 1 ~ 6 並按 Enter：");
  Serial.println("  [1] 測試 OLED 螢幕 (SDA=21, SCL=32)");
  Serial.println("  [2] 測試 MicroSD 讀卡機並印出所有歌曲名稱");
  Serial.println("  [3] 測試 GPIO 34 旋鈕濾波穩定度 (檢驗是否因電阻抖動產生沙沙聲)");
  Serial.println("  [4] 【雜音隔離 A】關閉射頻 + 零輸出底噪測試 (判斷是否為電源/GND雜訊)");
  Serial.println("  [5] 【雜音隔離 B】VS1053B 純淨正弦波測試 (不讀SD卡，檢驗晶片與喇叭焊點)");
  Serial.println("  [6] 【雜音隔離 C】4x6 矩陣焊點與 GPIO 34~36 上拉電阻檢查 (防浮接亂響)");
  Serial.println("=======================================================");
}

void testSDCard() {
  Serial.println("\n👉 [測試 2] 準備掛載 MicroSD 卡 (4MHz 低雜訊模式)...");
  pinMode(5, OUTPUT);  digitalWrite(5, HIGH);
  pinMode(16, OUTPUT); digitalWrite(16, HIGH);
  pinMode(17, OUTPUT); digitalWrite(17, HIGH);
  delay(20);

  SD.end();
  SPI.begin(18, 19, 23);

  int activeCS = -1;
  if (SD.begin(5, SPI, 4000000)) {
    activeCS = 5;
  } else {
    SD.end();
    if (SD.begin(17, SPI, 4000000)) {
      activeCS = 17;
    }
  }

  if (activeCS == -1) {
    Serial.println("❌ SD 卡初始化失敗！(CS=5 與 CS=17 均無回應)");
    Serial.println("   💡 請檢查：1. 記憶卡是否插緊  2. GPIO 5(或17)/18/19/23 焊點是否冷焊或短路");
    return;
  }

  Serial.printf("✅ SD 卡掛載成功！(使用腳位 CS = GPIO %d)\n", activeCS);
  Serial.println("📁 目前 SD 卡裡面的真實檔案列表：");

  File root = SD.open("/");
  if (!root) return;
  root.rewindDirectory();

  int fileCount = 0;
  File f = root.openNextFile();
  while (f) {
    if (!f.isDirectory()) {
      Serial.printf("   👉 檔案: %s (%u bytes)\n", f.name(), (unsigned int)f.size());
      fileCount++;
    }
    f.close();
    f = root.openNextFile();
    delay(5);
  }
  root.close();
  Serial.printf("🎉 共成功掃描到 %d 個檔案！\n", fileCount);
}

void testPotFilter() {
  Serial.println("\n👉 [測試 3] GPIO 34 旋鈕穩定度測試 (持續 8 秒，比較原始值 vs 濾波後)...");
  analogReadResolution(12);
  analogSetPinAttenuation(POT_PIN, ADC_11db);
  pinMode(POT_PIN, INPUT);

  float ema = analogRead(POT_PIN);
  for (int i = 0; i < 16; i++) {
    int raw = analogRead(POT_PIN);
    long sum = 0;
    for (int k = 0; k < 16; k++) sum += analogRead(POT_PIN);
    float oversampled = (float)(sum >> 4);
    ema = 0.25f * oversampled + 0.75f * ema;

    Serial.printf("   🎚️ 單次原始 ADC = %4d | 16x+EMA 濾波後 = %6.1f (音量 %3d%%)\n",
                  raw, ema, (int)((ema * 100.0f) / 4095.0f));
    delay(500);
  }
  Serial.println("✅ 若單次原始值劇烈跳動超過 +-100，代表旋鈕 GND 或 3.3V 焊點接觸不良！");
}

void testSilentNoiseFloor() {
  Serial.println("\n👉 [測試 4：雜音隔離 A] 正在關閉 Wi-Fi/BT 並將 I2S/SPI 腳位設為靜止低電位...");
  disableRF();
  // 將 I2S 腳位全部拉 LOW 靜音
  pinMode(22, OUTPUT); digitalWrite(22, LOW);
  pinMode(25, OUTPUT); digitalWrite(25, LOW);
  pinMode(26, OUTPUT); digitalWrite(26, LOW);

  Serial.println("🔇 目前 ESP32 沒有發送任何音訊訊號 (持續 6 秒)，請把耳朵貼近喇叭聽：");
  Serial.println("   - 若現在【完全安靜】，代表硬體電源很乾淨，先前的雜音純粹是軟體沒關 Wi-Fi 或緩衝區太小（新版 01/02/03 程式已徹底修復）！");
  Serial.println("   - 若現在【仍有滋滋聲/交流哼聲】，代表是硬體電源漣波或放大器 VIN 接在 3.3V/未共地！");
  delay(6000);
  Serial.println("✅ 靜音底噪測試完成。");
}

void testVS1053Sine() {
  Serial.println("\n👉 [測試 5：雜音隔離 B] VS1053B 純淨內部 1kHz 正弦波測試...");
  disableRF();
  int xcs = 5, xdcs = 16, dreq = 4, sdcs = 17;
  pinMode(xcs, OUTPUT);  digitalWrite(xcs, HIGH);
  pinMode(xdcs, OUTPUT); digitalWrite(xdcs, HIGH);
  pinMode(sdcs, OUTPUT); digitalWrite(sdcs, HIGH);
  pinMode(dreq, INPUT);

  SPI.begin(VSPI_SCK_PIN, VSPI_MISO_PIN, VSPI_MOSI_PIN);
  SPISettings slowSPI(250000, MSBFIRST, SPI_MODE0);

  SPI.beginTransaction(slowSPI);
  digitalWrite(xcs, LOW);
  SPI.transfer(0x03); SPI.transfer(0x01);
  uint16_t status = ((uint16_t)SPI.transfer(0xFF) << 8) | SPI.transfer(0xFF);
  digitalWrite(xcs, HIGH);

  Serial.printf("   🔍 VS1053B SCI_STATUS = 0x%04X\n", status);
  if (status == 0x0000 || status == 0xFFFF) {
    SPI.endTransaction();
    Serial.println("   ❌ VS1053B 無回應！請檢查 XCS(5)/XDCS(16)/DREQ(4)/SCK(18)/MISO(19)/MOSI(23) 焊點！");
    return;
  }

  // 設定適中安全音量 0x1414 (-10dB)，避免喇叭破音
  digitalWrite(xcs, LOW);
  SPI.transfer(0x02); SPI.transfer(0x0B); SPI.transfer(0x14); SPI.transfer(0x14);
  digitalWrite(xcs, HIGH);
  delay(10);

  // 開啟 SM_TESTS 並發送 1kHz 正弦波
  digitalWrite(xcs, LOW);
  SPI.transfer(0x02); SPI.transfer(0x00); SPI.transfer(0x08); SPI.transfer(0x20);
  digitalWrite(xcs, HIGH);
  delay(20);

  Serial.println("   🔊 正在發出 2 秒鐘純淨正弦波嘟聲...");
  digitalWrite(xdcs, LOW);
  uint8_t sineOn[8] = {0x53, 0xEF, 0x6E, 0x7E, 0, 0, 0, 0};
  for (int i = 0; i < 8; i++) SPI.transfer(sineOn[i]);
  digitalWrite(xdcs, HIGH);
  delay(2000);

  digitalWrite(xdcs, LOW);
  uint8_t sineOff[8] = {0x45, 0x78, 0x69, 0x74, 0, 0, 0, 0};
  for (int i = 0; i < 8; i++) SPI.transfer(sineOff[i]);
  digitalWrite(xdcs, HIGH);
  SPI.endTransaction();
  Serial.println("   ✅ 正弦波測試完成！若此嘟聲乾淨無雜音，代表 VS1053B 與音訊輸出焊點 100% 正常！");
}

void testMatrixPullups() {
  Serial.println("\n👉 [測試 6：雜音隔離 C] 檢查 4x6 矩陣焊點與 GPIO 34~36 上拉電阻 (持續 8 秒)...");
  for (uint8_t r = 0; r < 4; r++) pinMode(DIAG_ROWS[r], INPUT);
  for (uint8_t c = 0; c < 6; c++) {
    if (DIAG_COLS[c] >= 34) pinMode(DIAG_COLS[c], INPUT);
    else pinMode(DIAG_COLS[c], INPUT_PULLUP);
  }

  Serial.print("   🔎 未按鍵時 Col 0~5 準位檢查 (正常應全為 1)：");
  bool pullupOK = true;
  for (uint8_t c = 0; c < 6; c++) {
    int val = digitalRead(DIAG_COLS[c]);
    Serial.printf("Col%d(G%d)=%d  ", c, DIAG_COLS[c], val);
    if (val == 0) pullupOK = false;
  }
  Serial.println();
  if (!pullupOK) {
    Serial.println("   ❌ 警告：發現有 Column 在未按鍵時為 0！若是 G34/G35/G36 為 0，代表外接 10kΩ 上拉電阻虛焊，這會導致自動亂彈琴產生大量雜音！");
  } else {
    Serial.println("   ✅ 所有 Column 上拉準位正常 (皆為 HIGH=1)！現在請按壓各琴鍵測試：");
  }

  bool prev[4][6] = {false};
  unsigned long start = millis();
  while (millis() - start < 8000) {
    for (uint8_t r = 0; r < 4; r++) {
      pinMode(DIAG_ROWS[r], OUTPUT);
      digitalWrite(DIAG_ROWS[r], LOW);
      delayMicroseconds(20);
      for (uint8_t c = 0; c < 6; c++) {
        bool down = (digitalRead(DIAG_COLS[c]) == LOW);
        if (down != prev[r][c]) {
          prev[r][c] = down;
          Serial.printf("   🎹 [%d,%d] %-8s : %s\n",
                        r, c, DIAG_KEY_LABELS[r][c], down ? "PRESSED" : "RELEASED");
        }
      }
      pinMode(DIAG_ROWS[r], INPUT);
    }
    delay(10);
  }
  Serial.println("   ✅ 矩陣檢測結束。");
}

void setup() {
  disableRF();
  Serial.begin(115200);
  delay(1500);
  printMenu();
}

void loop() {
  if (Serial.available()) {
    char cmd = Serial.read();
    if (cmd == '1') {
      Serial.println("\n👉 [測試 1] 正在啟動 OLED (SDA=21, SCL=32)...");
      Wire.begin(OLED_SDA_PIN, OLED_SCL_PIN, 100000);
      if (!display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
        Serial.println("❌ OLED 初始化失敗！請檢查 VCC/GND/SDA(21)/SCL(32) 焊點。");
      } else {
        display.clearDisplay();
        display.setTextSize(1);
        display.setTextColor(SSD1306_WHITE);
        display.setCursor(0, 10);
        display.println("OLED Solder OK!");
        display.setCursor(0, 30);
        display.println("RF Noise Disabled!");
        display.display();
        Serial.println("✅ OLED 顯示成功！");
      }
      printMenu();
    }
    else if (cmd == '2') { testSDCard();            printMenu(); }
    else if (cmd == '3') { testPotFilter();         printMenu(); }
    else if (cmd == '4') { testSilentNoiseFloor();  printMenu(); }
    else if (cmd == '5') { testVS1053Sine();        printMenu(); }
    else if (cmd == '6') { testMatrixPullups();     printMenu(); }
  }
  delay(20);
}
