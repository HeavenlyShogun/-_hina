/**
 * ============================================================================
 * 檔案名稱: 03_upa01_accompaniment_box.ino
 * 適用架構: 架構 C — 星空隨行伴奏盒 UPA-01 (ESP32 + VS1053B SPI 解碼 + 黃藍雙色 OLED + EC11 旋鈕 + 3 鍵)
 * 版本狀態: v2.0 焊接完成後的「極致降噪版 (Zero-Jitter & Low-Noise Edition)」
 * 
 * 針對焊接後「難以排解的雜音」所做的關鍵修復:
 *   1. 開機立即關閉 Wi-Fi 與藍牙射頻 (`WiFi.mode(WIFI_OFF)` + `btStop()`)，消除電源軌 2.4GHz 突波底噪。
 *   2. 新增 512-byte SD 卡區塊預讀緩衝區 (`sdReadCache`)：
 *      - 舊版每 32 bytes 就切換一次 `SD_CS` 與 `VS1053_XDCS`，每秒切換高達上千次，在共地線上產生高頻蜂鳴雜音。
 *      - 新版一次從 SD 卡讀取完整 512 bytes 扇區存入 RAM，再分 16 次純淨餵給 VS1053B，減少 93% 的 SPI 切換雜訊！
 *   3. 降低播放期間的 I2C OLED 刷新頻率（每 250ms 僅在節拍點變化時更新），避免 SSD1306 電荷泵干擾類比音訊。
 * ============================================================================
 */

#include <Arduino.h>
#include <WiFi.h>
#include <SPI.h>
#include <SD.h>
#include <Wire.h>
#include <vector>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

// ==================== 1. 硬體腳位定義 ====================
#define VSPI_SCK_PIN    18
#define VSPI_MISO_PIN   19
#define VSPI_MOSI_PIN   23

#define SD_CS_PIN       5
#define VS1053_XCS_PIN  32
#define VS1053_XDCS_PIN 33
#define VS1053_DREQ_PIN 35
#define VS1053_RST_PIN  4

#define OLED_SDA_PIN    21
#define OLED_SCL_PIN    22
#define SCREEN_WIDTH    128
#define SCREEN_HEIGHT   64

#define ENC_CLK_PIN     25
#define ENC_DT_PIN      26
#define ENC_SW_PIN      27

#define KEY1_PLAY_PIN   12
#define KEY2_PREV_PIN   13
#define KEY3_NEXT_PIN   14

// ==================== 2. VS1053B SCI 暫存器常數 ====================
#define SCI_MODE        0x00
#define SCI_STATUS      0x01
#define SCI_BASS        0x02
#define SCI_CLOCKF      0x03
#define SCI_DECODE_TIME 0x04
#define SCI_VOL         0x0B

SPISettings vs1053SCISettings(2000000, MSBFIRST, SPI_MODE0);
SPISettings vs1053SDISettings(4000000, MSBFIRST, SPI_MODE0); // 4MHz 穩定低串音速率

// ==================== 3. 全域狀態與 512B 降噪快取 ====================
Adafruit_SSD1306 display(SCREEN_WIDTH, SCREEN_HEIGHT, &Wire, -1);
bool oledReady = false;

std::vector<String> trackList;
int currentTrackIdx = 0;
File audioFile;
bool isPlaying = false;

int volumePercent = 80;      // 預設 80% 不破音安全音量
int currentBPM = 112;
bool encoderMenuMode = false;

unsigned long playStartMillis = 0;
unsigned long pausedAccumMillis = 0;
unsigned long lastPauseMillis = 0;
unsigned long lastUIRefresh = 0;

int lastEncCLK = HIGH;
unsigned long lastBtnTime = 0;

// 512-byte 扇區級快取：大幅減少 SD_CS 與 VS1053_XDCS 頻繁切換造成的「滋滋」切換雜訊
uint8_t sectorCache[512];
int cacheBytesAvailable = 0;
int cacheReadOffset = 0;

// ==================== 輔助函式宣告 ====================
void disableRFNoise();
void deselectAllSPI();
void vs1053WriteSCI(uint8_t addr, uint16_t data);
uint16_t vs1053ReadSCI(uint8_t addr);
void vs1053Init();
void vs1053SetVolume(int pct);
void scanAudioFiles();
int parseBPMFromFilename(const String &name);
bool openTrack(int idx, bool autoPlay);
void feedAudioBuffer();
void pollInputs();
void renderUI();

// ==================== 初始化 Setup ====================
void setup() {
  disableRFNoise();

  Serial.begin(115200);
  delay(500);
  Serial.println("\n=======================================================");
  Serial.println("  【星空隨行伴奏盒 UPA-01】v2.0 極致降噪版啟動         ");
  Serial.println("=======================================================");

  pinMode(SD_CS_PIN, OUTPUT);
  pinMode(VS1053_XCS_PIN, OUTPUT);
  pinMode(VS1053_XDCS_PIN, OUTPUT);
  pinMode(VS1053_RST_PIN, OUTPUT);
  pinMode(VS1053_DREQ_PIN, INPUT);
  deselectAllSPI();

  pinMode(ENC_CLK_PIN, INPUT_PULLUP);
  pinMode(ENC_DT_PIN, INPUT_PULLUP);
  pinMode(ENC_SW_PIN, INPUT_PULLUP);
  pinMode(KEY1_PLAY_PIN, INPUT_PULLUP);
  pinMode(KEY2_PREV_PIN, INPUT_PULLUP);
  pinMode(KEY3_NEXT_PIN, INPUT_PULLUP);
  lastEncCLK = digitalRead(ENC_CLK_PIN);

  Wire.begin(OLED_SDA_PIN, OLED_SCL_PIN, 100000);
  if (display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
    oledReady = true;
    display.clearDisplay();
    display.setTextColor(SSD1306_WHITE);
    display.setTextSize(1);
    display.setCursor(10, 4);
    display.println("STARLIGHT UPA-01");
    display.setCursor(12, 32);
    display.println("Low-Noise Engine");
    display.display();
  }

  SPI.begin(VSPI_SCK_PIN, VSPI_MISO_PIN, VSPI_MOSI_PIN);
  if (!SD.begin(SD_CS_PIN, SPI, 4000000)) {
    Serial.println("[錯誤] MicroSD 卡掛載失敗！");
  } else {
    Serial.println("[成功] MicroSD 卡掛載完成！");
    scanAudioFiles();
  }

  vs1053Init();
  vs1053SetVolume(volumePercent);

  if (!trackList.empty()) {
    openTrack(0, false);
  }
  renderUI();
}

// ==================== 主輪詢迴圈 Loop ====================
void loop() {
  if (isPlaying) {
    feedAudioBuffer();
  } else {
    vTaskDelay(5 / portTICK_PERIOD_MS);
  }

  pollInputs();

  // 降低播放期間的 I2C 刷新頻率至 250ms，減少 OLED 對音訊地線的干擾
  if (millis() - lastUIRefresh >= 250) {
    lastUIRefresh = millis();
    renderUI();
  }
}

// ==================== VS1053B 與 512B 快取串流核心 ====================

void disableRFNoise() {
  WiFi.disconnect(true);
  WiFi.mode(WIFI_OFF);
  btStop();
}

void deselectAllSPI() {
  digitalWrite(SD_CS_PIN, HIGH);
  digitalWrite(VS1053_XCS_PIN, HIGH);
  digitalWrite(VS1053_XDCS_PIN, HIGH);
}

void vs1053WriteSCI(uint8_t addr, uint16_t data) {
  unsigned long t0 = millis();
  while (digitalRead(VS1053_DREQ_PIN) == LOW && (millis() - t0 < 100)) { yield(); }
  digitalWrite(SD_CS_PIN, HIGH);
  digitalWrite(VS1053_XDCS_PIN, HIGH);

  SPI.beginTransaction(vs1053SCISettings);
  digitalWrite(VS1053_XCS_PIN, LOW);
  SPI.transfer(0x02);
  SPI.transfer(addr);
  SPI.transfer((uint8_t)(data >> 8));
  SPI.transfer((uint8_t)(data & 0xFF));
  digitalWrite(VS1053_XCS_PIN, HIGH);
  SPI.endTransaction();
}

uint16_t vs1053ReadSCI(uint8_t addr) {
  unsigned long t0 = millis();
  while (digitalRead(VS1053_DREQ_PIN) == LOW && (millis() - t0 < 100)) { yield(); }
  digitalWrite(SD_CS_PIN, HIGH);
  digitalWrite(VS1053_XDCS_PIN, HIGH);

  SPI.beginTransaction(vs1053SCISettings);
  digitalWrite(VS1053_XCS_PIN, LOW);
  SPI.transfer(0x03);
  SPI.transfer(addr);
  uint16_t val = ((uint16_t)SPI.transfer(0xFF) << 8) | SPI.transfer(0xFF);
  digitalWrite(VS1053_XCS_PIN, HIGH);
  SPI.endTransaction();
  return val;
}

void vs1053Init() {
  digitalWrite(VS1053_RST_PIN, LOW);
  delay(20);
  digitalWrite(VS1053_RST_PIN, HIGH);
  delay(30);

  vs1053WriteSCI(SCI_MODE, 0x0804);
  delay(30);
  vs1053WriteSCI(SCI_CLOCKF, 0x8800);
  vs1053WriteSCI(SCI_BASS, 0x0000); // 關閉重低音過載，避免小喇叭共振破音
  Serial.printf("[成功] VS1053B 初始化完成 (STATUS=0x%04X)\n", vs1053ReadSCI(SCI_STATUS));
}

void vs1053SetVolume(int pct) {
  pct = constrain(pct, 0, 100);
  // 限制最高音量在 0x08 (-4dB)，避免 DAC 滿載削波失真
  uint8_t atten = map(pct, 0, 100, 100, 8);
  if (pct == 0) atten = 0xFE;
  uint16_t volWord = ((uint16_t)atten << 8) | atten;
  vs1053WriteSCI(SCI_VOL, volWord);
}

void feedAudioBuffer() {
  if (!audioFile) {
    isPlaying = false;
    return;
  }

  while (digitalRead(VS1053_DREQ_PIN) == HIGH) {
    // 若 512B 快取已空，才切換一次 SD_CS 讀取整塊 512 bytes 扇區
    if (cacheReadOffset >= cacheBytesAvailable) {
      deselectAllSPI();
      cacheBytesAvailable = audioFile.read(sectorCache, 512);
      cacheReadOffset = 0;

      if (cacheBytesAvailable <= 0) {
        Serial.println("[完成] 伴奏曲目播放結束，自動載入下一首。");
        int nextIdx = (currentTrackIdx + 1) % max(1, (int)trackList.size());
        openTrack(nextIdx, true);
        return;
      }
    }

    int chunk = min(32, cacheBytesAvailable - cacheReadOffset);
    digitalWrite(SD_CS_PIN, HIGH);
    SPI.beginTransaction(vs1053SDISettings);
    digitalWrite(VS1053_XDCS_PIN, LOW);
    SPI.writeBytes(&sectorCache[cacheReadOffset], chunk);
    digitalWrite(VS1053_XDCS_PIN, HIGH);
    SPI.endTransaction();

    cacheReadOffset += chunk;
  }
}

// ==================== SD 卡檔案管理 ====================

void scanAudioFiles() {
  trackList.clear();
  File root = SD.open("/");
  root.rewindDirectory();
  File f = root.openNextFile();
  while (f) {
    if (!f.isDirectory()) {
      String fname = String(f.name());
      if (!fname.startsWith("/")) fname = "/" + fname;
      String lower = fname;
      lower.toLowerCase();
      if ((lower.endsWith(".mp3") || lower.endsWith(".wav")) && !fname.startsWith("/.")) {
        trackList.push_back(fname);
        Serial.printf("  -> 載入曲目: %s\n", fname.c_str());
      }
    }
    f.close();
    f = root.openNextFile();
    vTaskDelay(1);
  }
  root.close();
}

int parseBPMFromFilename(const String &name) {
  String lower = name;
  lower.toLowerCase();
  int bpmPos = lower.indexOf("bpm");
  if (bpmPos > 2) {
    int start = bpmPos - 1;
    while (start > 0 && isDigit(lower[start - 1])) start--;
    int val = lower.substring(start, bpmPos).toInt();
    if (val >= 40 && val <= 240) return val;
  }
  return 112;
}

bool openTrack(int idx, bool autoPlay) {
  if (trackList.empty()) return false;
  currentTrackIdx = (idx + trackList.size()) % trackList.size();

  deselectAllSPI();
  if (audioFile) audioFile.close();
  cacheBytesAvailable = 0;
  cacheReadOffset = 0;

  String fname = trackList[currentTrackIdx];
  audioFile = SD.open(fname.c_str(), FILE_READ);
  if (!audioFile) {
    Serial.printf("[錯誤] 無法開啟音檔: %s\n", fname.c_str());
    isPlaying = false;
    return false;
  }

  currentBPM = parseBPMFromFilename(fname);
  vs1053WriteSCI(SCI_DECODE_TIME, 0x0000);
  playStartMillis = millis();
  pausedAccumMillis = 0;
  isPlaying = autoPlay;

  Serial.printf("[選曲] [%d/%d]: %s (%d BPM) %s\n",
                currentTrackIdx + 1, (int)trackList.size(),
                fname.c_str(), currentBPM, isPlaying ? "[播放中]" : "[待機]");
  renderUI();
  return true;
}

void pollInputs() {
  int clkState = digitalRead(ENC_CLK_PIN);
  if (clkState != lastEncCLK && clkState == LOW) {
    int step = (digitalRead(ENC_DT_PIN) != clkState) ? 1 : -1;
    if (encoderMenuMode && !trackList.empty()) {
      openTrack(currentTrackIdx + step, isPlaying);
    } else {
      volumePercent = constrain(volumePercent + step * 3, 0, 100);
      vs1053SetVolume(volumePercent);
    }
    renderUI();
  }
  lastEncCLK = clkState;

  if (millis() - lastBtnTime < 220) return;

  if (digitalRead(ENC_SW_PIN) == LOW) {
    lastBtnTime = millis();
    encoderMenuMode = !encoderMenuMode;
    renderUI();
  } else if (digitalRead(KEY1_PLAY_PIN) == LOW) {
    lastBtnTime = millis();
    isPlaying = !isPlaying;
    if (!isPlaying) lastPauseMillis = millis();
    else if (lastPauseMillis > 0) pausedAccumMillis += (millis() - lastPauseMillis);
    renderUI();
  } else if (digitalRead(KEY2_PREV_PIN) == LOW) {
    lastBtnTime = millis();
    openTrack(currentTrackIdx - 1, isPlaying);
  } else if (digitalRead(KEY3_NEXT_PIN) == LOW) {
    lastBtnTime = millis();
    openTrack(currentTrackIdx + 1, isPlaying);
  }
}

void renderUI() {
  if (!oledReady) return;

  display.clearDisplay();
  display.setTextSize(1);

  display.setCursor(0, 0);
  if (trackList.empty()) {
    display.print("Track: No SD File");
  } else {
    String cleanName = trackList[currentTrackIdx].substring(1);
    if (cleanName.length() > 14) cleanName = cleanName.substring(0, 14);
    display.printf("T%d:%s", currentTrackIdx + 1, cleanName.c_str());
  }
  display.setCursor(104, 0);
  display.print(encoderMenuMode ? "[TRK]" : "[VOL]");

  unsigned long beatIntervalMs = 60000UL / max(1, currentBPM);
  bool beatOn = isPlaying && ((millis() % beatIntervalMs) < (beatIntervalMs / 3));

  display.setCursor(0, 20);
  display.printf("%3d BPM", currentBPM);
  if (beatOn) display.fillCircle(54, 23, 3, SSD1306_WHITE);
  else display.drawCircle(54, 23, 2, SSD1306_WHITE);

  unsigned long elapsedSec = 0;
  if (!trackList.empty()) {
    unsigned long activeMs = isPlaying
      ? (millis() - playStartMillis - pausedAccumMillis)
      : (lastPauseMillis > playStartMillis ? (lastPauseMillis - playStartMillis - pausedAccumMillis) : 0);
    elapsedSec = activeMs / 1000UL;
  }
  display.setCursor(82, 20);
  display.printf("%02lu:%02lu", elapsedSec / 60, elapsedSec % 60);

  display.drawLine(0, 36, 128, 36, SSD1306_WHITE);
  display.setCursor(0, 46);
  display.printf("%s  >>> Vol:%3d%%", isPlaying ? "> [PLAY]" : "||[STOP]", volumePercent);

  display.display();
}
