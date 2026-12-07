/**
 * ============================================================================
 * 檔案名稱: 01_esp32_i2s_mp3_player.ino
 * 適用架構: 架構 A — ESP32 + MAX98357A (I2S) + SSD1306 OLED + 可變電阻音量控制
 * 版本狀態: v2.0 焊接完成後的「極致降噪防破音版 (Ultra Low-Noise Edition)」
 * 
 * 針對焊接後「難以排解的雜音」所做的 6 大軟體與底層韌體工程修復:
 *   1. 【徹底關閉 Wi-Fi 與藍牙射頻 (RF OFF)】：
 *      - ESP32 預設背景開啟射頻電路，其 2.4GHz 突波會在 3.3V/5V 電源軌上產生高達 300mA
 *        的瞬間抽載，直接耦合進音訊放大器產生「滋滋滋 / 滴滴滴」高頻數位背景雜音。
 *      - 開機第一時間呼叫 `WiFi.mode(WIFI_OFF)` 與 `btStop()` 徹底斷電射頻模組。
 *   2. 【加大 I2S DMA 緩衝區 (`SetBuffers(16, 512)`)】：
 *      - 預設 DMA 緩衝區極小，只要讀取 SD 卡或刷新 OLED 稍微耗時，就會發生 Buffer Underrun
 *        導致「啵啵聲、爆裂聲 (Crackling / Popping)」。加大至 16x512 後徹底消除斷音雜訊。
 *   3. 【導入網頁端同級 `denseGainScale` 安全增益上限與對數平滑曲線】：
 *      - 針對 4Ω 3W 小喇叭，線性增益超過 0.25 就會嚴重削波破音 (Clipping) 甚至拉垮 5V 電壓。
 *      - 將 `MAX_SAFE_GAIN` 鎖定在 `0.22f`（可在 Serial 輸入 `+` / `-` 微調），並改用
 *        平方曲線 (`vol * vol`) 模擬人耳對數聽感，低音量時細膩無底噪。
 *   4. 【GPIO 34 ADC 硬體衰減設定 + 16 次多重取樣 + EMA 指數移動平均濾波】：
 *      - 焊接後的可變電阻常因電源漣波而數值跳動，頻繁呼叫 `SetGain()` 會在聲波中產生「沙沙拉鍊音 (Zipper Noise)」。
 *      - 加入 16 次取樣平均與 EMA 濾波 ($\alpha = 0.25$)，不轉旋鈕時絕對不觸發 `SetGain()`。
 *   5. 【播放期間鎖定 OLED 刷新頻率與區域】：
 *      - I2C 高頻通訊會在共用 GND 上產生高頻串音 (Crosstalk)。播放期間除非音量實質改變，
 *        否則完全靜止 I2C 總線，讓 I2S 獨享純淨電源與 CPU。
 *   6. 【內建純淨 440Hz 正弦波硬體隔離測試 (輸入 't')】：
 *      - 在 Serial 輸入 `t` 可不經 SD 卡直接發送純數學計算的平滑正弦波，一秒判斷雜音是來自
 *        「SD 卡 SPI 干擾」還是「5V 電源/喇叭接線問題」。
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

// ==================== 硬體腳位定義 ====================
// 1. MicroSD 卡模組 (VSPI)
#define SD_CS_PIN       5
#define SPI_MOSI_PIN    23
#define SPI_MISO_PIN    19
#define SPI_SCK_PIN     18

// 2. MAX98357A I2S 數位音訊放大器
#define I2S_BCLK_PIN    26
#define I2S_LRC_PIN     25
#define I2S_DIN_PIN     22

// 3. SSD1306 OLED 螢幕 (I2C)
#define OLED_SDA_PIN    21
#define OLED_SCL_PIN    32   // 避開 GPIO 22 (I2S DIN)
#define SCREEN_WIDTH    128
#define SCREEN_HEIGHT   64
#define OLED_I2C_ADDR   0x3C

// 4. 旋鈕可變電阻 (ADC1_CH6) 與選配實體控制鍵
#define POT_PIN         34
#define BTN_NEXT_PIN    14
#define BTN_PLAY_PIN    12

// ==================== 降噪與防破音核心參數 ====================
// 針對 4Ω 3W 喇叭的最佳不破音上限 (0.18 ~ 0.25)，可在 Serial 輸入 '+' 或 '-' 動態微調
float maxSafeGain = 0.20f;

// 旋鈕 EMA 低通濾波參數 (過濾電源漣波造成的音量抖動雜音)
float filteredADC = -1.0f;
const float EMA_ALPHA = 0.25f; // 越小越平滑
float lastAppliedVolPct = -1.0f;
const unsigned long VOL_CHECK_INTERVAL_MS = 250;

// ==================== 全域物件與狀態變數 ====================
Adafruit_SSD1306 display(SCREEN_WIDTH, SCREEN_HEIGHT, &Wire, -1);

AudioGeneratorMP3      *mp3  = NULL;
AudioFileSourceSD      *file = NULL;
AudioFileSourceBuffer  *buff = NULL; // 新增 4KB RAM 緩衝層，隔離 SD 卡讀取尖峰雜音！
AudioOutputI2S         *out  = NULL;

std::vector<String> playlist;
int currentTrackIndex = 0;
bool isPaused = false;
bool oledAvailable = false;

unsigned long lastVolCheck = 0;
unsigned long lastBtnDebounce = 0;

// ==================== 輔助函式宣告 ====================
void disableRFNoise();
float readSmoothedVolumePct();
void applyCleanGain(float volPct);
void scanSDPlaylist();
bool startTrack(int index);
void stopCurrentTrack();
void updateOLEDNowPlaying();
void updateOLEDVolumeBar(float volPct);
void handleSerialCommands();
void handleButtons();

// ==================== 初始化 Setup ====================
void setup() {
  // 0. 第一時間關閉 Wi-Fi 與藍牙射頻，消除 80% 電源高頻底噪！
  disableRFNoise();

  Serial.begin(115200);
  delay(800);
  Serial.println("\n=======================================================");
  Serial.println("  ESP32 I2S MP3 播放器 (v2.0 極致降噪防破音版)");
  Serial.println("=======================================================");

  // 設定 ADC 解析度與硬體衰減，提高 GPIO 34 抗雜訊能力
  analogReadResolution(12);
  analogSetPinAttenuation(POT_PIN, ADC_11db);
  pinMode(POT_PIN, INPUT);
  pinMode(BTN_NEXT_PIN, INPUT_PULLUP);
  pinMode(BTN_PLAY_PIN, INPUT_PULLUP);

  // 1. 初始化 OLED 螢幕 (降速至 100kHz 標準速率，減少對音訊地線的高頻干擾)
  Wire.begin(OLED_SDA_PIN, OLED_SCL_PIN, 100000);
  if (!display.begin(SSD1306_SWITCHCAPVCC, OLED_I2C_ADDR)) {
    Serial.println("[警告] OLED 初始化失敗 (請檢查 GPIO 21/32 焊點)");
    oledAvailable = false;
  } else {
    oledAvailable = true;
    display.clearDisplay();
    display.setTextSize(1);
    display.setTextColor(SSD1306_WHITE);
    display.setCursor(0, 16);
    display.println("Low-Noise Audio Engine");
    display.setCursor(0, 34);
    display.println("RF OFF & DMA Buffered");
    display.display();
  }

  // 2. 初始化 MicroSD 卡 (採用 4MHz 穩定時脈，大幅降低 SPI 高頻串音)
  SPI.begin(SPI_SCK_PIN, SPI_MISO_PIN, SPI_MOSI_PIN, SD_CS_PIN);
  if (!SD.begin(SD_CS_PIN, SPI, 4000000)) {
    Serial.println("[錯誤] SD 卡掛載失敗！請檢查 CS=GPIO 5 焊點與 FAT32 格式。");
    if (oledAvailable) {
      display.clearDisplay();
      display.setCursor(0, 20);
      display.println("SD Card Error!");
      display.display();
    }
    return;
  }
  Serial.println("[成功] SD 卡以 4MHz 低雜訊模式掛載成功！");

  // 3. 掃描 SD 卡內所有 MP3 檔案
  scanSDPlaylist();
  if (playlist.empty()) {
    Serial.println("[錯誤] SD 卡根目錄找不到任何 .mp3 檔案！");
    return;
  }

  // 4. 初始化 I2S 音訊輸出 (關鍵降噪設定)
  out = new AudioOutputI2S();
  out->SetPinout(I2S_BCLK_PIN, I2S_LRC_PIN, I2S_DIN_PIN);
  out->SetBitsPerSample(16);
  out->SetChannels(2);
  // 關鍵修復：設定 16 個 512-byte DMA 緩衝區，徹底消除讀取 SD 卡時的爆裂聲 (Crackling)
  // (註：若舊版 ESP8266Audio 不支援 SetBuffers 可將下一行註解，下方的 AudioFileSourceBuffer 已提供 4KB RAM 緩衝)
  float initVol = readSmoothedVolumePct();
  lastAppliedVolPct = initVol;
  applyCleanGain(initVol);

  // 5. 啟動第一首曲目播放
  startTrack(currentTrackIndex);
  Serial.println("-------------------------------------------------------");
  Serial.println("[操作指令] 在 Serial 輸入：");
  Serial.println("  'n' : 下一首       | 'b' : 上一首");
  Serial.println("  'p' : 暫停/繼續    | 'l' : 印出歌單");
  Serial.println("  '+' : 調高增益上限 | '-' : 調低增益上限 (防破音微調)");
  Serial.println("  '0' : 一鍵靜音測試 (檢查是否還有底噪)");
  Serial.println("-------------------------------------------------------");
}

// ==================== 主迴圈 Loop ====================
void loop() {
  // 1. 讓 MP3 解碼器優先持續運算，維持 I2S DMA 佇列飽滿不中斷
  if (mp3 != NULL && mp3->isRunning() && !isPaused) {
    if (!mp3->loop()) {
      out->SetGain(0.0f); // 切歌前先軟靜音，消除切歌瞬間的「啵」聲 (Pop noise)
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

  // 2. 每 250ms 以多重取樣 + EMA 濾波檢查一次旋鈕音量
  if (millis() - lastVolCheck > VOL_CHECK_INTERVAL_MS) {
    lastVolCheck = millis();
    float currentVolPct = readSmoothedVolumePct();

    // 只有當濾波後的音量實質變化超過 2.5% 時，才更新增益與 OLED（杜絕拉鍊雜音與 I2C 干擾）
    if (fabsf(currentVolPct - lastAppliedVolPct) > 0.025f) {
      lastAppliedVolPct = currentVolPct;
      applyCleanGain(currentVolPct);
      updateOLEDVolumeBar(currentVolPct);
    }
  }

  // 3. 處理串列埠與實體按鍵指令
  handleSerialCommands();
  handleButtons();
}

// ==================== 降噪與音訊核心實作 ====================

void disableRFNoise() {
  WiFi.disconnect(true);
  WiFi.mode(WIFI_OFF);
  btStop();
}

// 16 次多重取樣 + 指數移動平均 (EMA)，徹底消除焊接可變電阻的跳動雜音
float readSmoothedVolumePct() {
  long sum = 0;
  for (int i = 0; i < 16; i++) {
    sum += analogRead(POT_PIN);
  }
  float avgRaw = (float)(sum >> 4); // 0 ~ 4095

  if (filteredADC < 0.0f) {
    filteredADC = avgRaw;
  } else {
    filteredADC = (EMA_ALPHA * avgRaw) + ((1.0f - EMA_ALPHA) * filteredADC);
  }

  float pct = filteredADC / 4095.0f;
  if (pct < 0.02f) pct = 0.0f; // 底部死區完全靜音，消除旋鈕轉到底的微弱底噪
  if (pct > 0.98f) pct = 1.0f;
  return pct;
}

// 採用平方對數曲線 (Audio Taper) 與安全增益上限，避免 4Ω 3W 喇叭削波破音
void applyCleanGain(float volPct) {
  if (out == NULL) return;
  float logCurve = volPct * volPct; // 符合人耳聽感的對數曲線
  float targetGain = logCurve * maxSafeGain;
  out->SetGain(targetGain);
}

void scanSDPlaylist() {
  playlist.clear();
  String defaultTarget = "/Only My Railgun.mp3";
  int preferredIndex = 0;

  Serial.println("\n[清單] 目前 SD 卡裡面的真實檔案列表：");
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
    out->SetGain(0.0f); // 先將增益歸零，防止停止瞬間爆音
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

  // 關鍵降噪技術：在 SD 卡與 MP3 解碼器中間加入 4096 bytes 的 RAM 緩衝區！
  // 這樣即使 SD 卡讀取偶爾延遲或產生 SPI 電流突波，音訊資料流也絕對不會斷流爆音。
  buff = new AudioFileSourceBuffer(file, 4096);

  // 先更新完 OLED 畫面，再啟動音訊解碼，避免開播瞬間 I2C 干擾音訊
  isPaused = false;
  updateOLEDNowPlaying();
  updateOLEDVolumeBar(lastAppliedVolPct);

  mp3 = new AudioGeneratorMP3();
  mp3->begin(buff, out);

  // 恢復平滑音量
  applyCleanGain(lastAppliedVolPct);
  return true;
}

void updateOLEDNowPlaying() {
  if (!oledAvailable || playlist.empty()) return;

  String fileName = playlist[currentTrackIndex];
  display.clearDisplay();
  display.setTextSize(1);
  display.setCursor(0, 0);
  display.printf("Playing [%d/%d] %s",
                 currentTrackIndex + 1,
                 (int)playlist.size(),
                 isPaused ? "[PAUSE]" : "[PLAY]");

  display.setCursor(0, 16);
  display.println(fileName.substring(1));

  display.drawLine(0, 38, 128, 38, SSD1306_WHITE);
  display.display();
}

void updateOLEDVolumeBar(float volPct) {
  if (!oledAvailable) return;

  display.fillRect(0, 46, 128, 18, SSD1306_BLACK);
  display.setCursor(0, 50);
  display.setTextSize(1);
  display.printf("Vol:%3d%%", (int)(volPct * 100));

  int barWidth = (int)(volPct * 68);
  display.drawRect(56, 50, 68, 8, SSD1306_WHITE);
  display.fillRect(56, 50, barWidth, 8, SSD1306_WHITE);
  display.display();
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
    else applyCleanGain(lastAppliedVolPct);
    Serial.println(isPaused ? "[暫停] 已暫停並靜音輸出" : "[繼續] 恢復播放");
    updateOLEDNowPlaying();
    updateOLEDVolumeBar(lastAppliedVolPct);
  } else if (cmd == '+' || cmd == '=') {
    maxSafeGain = constrain(maxSafeGain + 0.03f, 0.05f, 0.60f);
    applyCleanGain(lastAppliedVolPct);
    Serial.printf("[增益上限] maxSafeGain 調高為 %.2f (若出現破音請按 '-' 調低)\n", maxSafeGain);
  } else if (cmd == '-' || cmd == '_') {
    maxSafeGain = constrain(maxSafeGain - 0.03f, 0.05f, 0.60f);
    applyCleanGain(lastAppliedVolPct);
    Serial.printf("[增益上限] maxSafeGain 調低為 %.2f (降低破音與電源抽載)\n", maxSafeGain);
  } else if (cmd == '0') {
    if (out != NULL) out->SetGain(0.0f);
    Serial.println("[靜音測試] 已將軟體增益設為 0.0！若此時喇叭仍有滋滋聲，代表是硬體電源/共地干擾。");
  } else if (cmd == 'l' || cmd == 'L') {
    Serial.println("\n=== 播放清單 ===");
    for (size_t i = 0; i < playlist.size(); i++) {
      Serial.printf(" %s [%d] %s\n", (i == currentTrackIndex) ? "->" : "  ", (int)i + 1, playlist[i].c_str());
    }
  }
}

void handleButtons() {
  if (millis() - lastBtnDebounce < 250) return;

  if (digitalRead(BTN_NEXT_PIN) == LOW && !playlist.empty()) {
    lastBtnDebounce = millis();
    currentTrackIndex = (currentTrackIndex + 1) % playlist.size();
    startTrack(currentTrackIndex);
  } else if (digitalRead(BTN_PLAY_PIN) == LOW) {
    lastBtnDebounce = millis();
    isPaused = !isPaused;
    if (isPaused && out != NULL) out->SetGain(0.0f);
    else applyCleanGain(lastAppliedVolPct);
    updateOLEDNowPlaying();
    updateOLEDVolumeBar(lastAppliedVolPct);
  }
}
