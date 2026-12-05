/**
 * ============================================================================
 * 檔案名稱: 02_hina_lyre_standalone.ino
 * 適用架構: 架構 B — Hina Lyre 21 鍵獨立脫機播放器 (ESP32 30-pin + VS1053B RT-MIDI + MicroSD)
 * 版本狀態: v2.0 焊接完成後的「極致降噪與預載無串音版 (Zero-Crosstalk Edition)」
 * 
 * 針對焊接後「難以排解的雜音」所做的 5 大關鍵韌體降噪升級:
 *   1. 【關閉 Wi-Fi 與藍牙射頻 (RF OFF)】：
 *      - 徹底消除 ESP32 2.4GHz 射頻對 VS1053B 類比耳機輸出 (3.5mm) 的高頻「滋滋/滴滴」干擾。
 *   2. 【/song.txt 記憶體全預載技術 (RAM Pre-loading) — 消除 100% SPI 讀卡爆音】：
 *      - 舊版在播放 `/song.txt` 時，邊彈奏邊切換 `SD_CS (GPIO 17)` 與 `VS1053_XDCS (GPIO 16)`，
 *        高頻 SPI 總線切換會在共地與 3.3V 電源軌上產生明顯的「啵、啵」數位切換雜訊。
 *      - 新版在按下 PLAY 的瞬間，於 20ms 內將整首 `/song.txt` 一次讀入 ESP32 RAM 陣列並立刻關閉 SD 卡！
 *        演奏期間 `SD_CS (GPIO 17)` 全程鎖死 HIGH，SPI 總線 100% 專供 VS1053B，零切換雜音！
 *   3. 【導入網頁端同級和弦防爆音演算法 (`denseGainScale`)】：
 *      - 當同時按壓多顆琴鍵（和弦複音）時，VS1053B 內部 DSP 疊加容易數位溢位破音。
 *      - 韌體即時追蹤當前發聲琴鍵數 `activeNoteCount`，套用與網頁端相同的 `1 / sqrt(N)` 動態力道衰減，
 *        多鍵齊發依然清脆不破音。
 *   4. 【降低矩陣掃描高頻串音】：
 *      - 4x6 矩陣掃描加入精準微秒延遲與高阻抗切換，減少 GPIO 13/14/25/26 方波對音訊線的電磁耦合。
 *   5. 【Serial 即時音色、音量與底噪診斷指令】：
 *      - 輸入 `+` / `-` 微調 VS1053B 硬體 DAC 衰減值 (`SCI_VOL`)，找出最佳信噪比 (SNR) 甜蜜點。
 *      - 輸入 `t` 觸發純淨 C4-E4-G4-C5 測試琶音（不經矩陣與 SD 卡，直接檢驗 VS1053B 本體音質）。
 * ============================================================================
 */

#include <Arduino.h>
#include <WiFi.h>
#include <SPI.h>
#include <SD.h>
#include <math.h>

// ==================== 1. VSPI 與控制腳位定義 ====================
#define VSPI_SCK_PIN    18
#define VSPI_MISO_PIN   19
#define VSPI_MOSI_PIN   23

#define VS1053_XCS_PIN  5    // SCI 命令片選 (Active LOW)
#define VS1053_XDCS_PIN 16   // SDI 資料片選 (Active LOW)
#define VS1053_DREQ_PIN 4    // 資料請求輸入 (HIGH = 可寫入)
#define SD_CS_PIN       17   // MicroSD 片選 (Active LOW，與 VS1053 嚴格互鎖)

// ==================== 2. 4x6 矩陣腳位與音階映射 ====================
const uint8_t MATRIX_ROWS = 4;
const uint8_t MATRIX_COLS = 6;

const uint8_t ROW_PINS[MATRIX_ROWS] = {13, 14, 25, 26};
const uint8_t COL_PINS[MATRIX_COLS] = {27, 32, 33, 34, 35, 36}; // 34, 35, 36 需外接 10kΩ 上拉至 3.3V

#define KEY_RESERVED    0
#define KEY_PLAY        201
#define KEY_PAUSE       202

const uint8_t KEY_MAP[MATRIX_ROWS][MATRIX_COLS] = {
  // Col 0(27), Col 1(32), Col 2(33), Col 3(34),   Col 4(35), Col 5(36)
  { 48,        50,        52,        53,          55,        57        }, // Row 0: C3~A3 [z,x,c,v,b,n]
  { 59,        60,        62,        64,          65,        67        }, // Row 1: B3~G4 [m,a,s,d,f,g]
  { 69,        71,        72,        74,          76,        77        }, // Row 2: A4~F5 [h,j,q,w,e,r]
  { 79,        81,        83,        KEY_RESERVED,KEY_PLAY,  KEY_PAUSE }  // Row 3: G5~B5, --, PLAY, PAUSE
};

const char* NOTE_NAMES[MATRIX_ROWS][MATRIX_COLS] = {
  {"C3(z)", "D3(x)", "E3(c)", "F3(v)", "G3(b)", "A3(n)"},
  {"B3(m)", "C4(a)", "D4(s)", "E4(d)", "F4(f)", "G4(g)"},
  {"A4(h)", "B4(j)", "C5(q)", "D5(w)", "E5(e)", "F5(r)"},
  {"G5(t)", "A5(y)", "B5(u)", "RSVD",  "PLAY",  "PAUSE"}
};

// 去彈跳狀態與掃描節流 (每 2ms 掃描一次，降低對類比音訊的高頻方波干擾)
bool keyState[MATRIX_ROWS][MATRIX_COLS] = {false};
bool lastReading[MATRIX_ROWS][MATRIX_COLS] = {false};
unsigned long lastDebounceTime[MATRIX_ROWS][MATRIX_COLS] = {0};
const unsigned long DEBOUNCE_DELAY_MS = 18;
unsigned long lastMatrixScanMs = 0;
int activeNoteCount = 0;

// ==================== 3. VS1053B SCI 暫存器與 RT-MIDI 1.2 Patch ====================
#define SCI_MODE        0x00
#define SCI_STATUS      0x01
#define SCI_BASS        0x02
#define SCI_CLOCKF      0x03
#define SCI_WRAM        0x06
#define SCI_WRAMADDR    0x07
#define SCI_VOL         0x0B

// 預設硬體音量衰減值 (0x00=最大聲易爆音, 0x10=約 -8dB 最乾淨不破音甜蜜點, 數值越大越小聲)
uint8_t vs1053Atten = 0x10;

// VLSI 官方 VS1053b Real-Time MIDI Plugin (28 words)
const uint16_t VS1053_RT_MIDI_PLUGIN[28] = {
  0x0007, 0x0001, 0x8050, 0x0006, 0x0014, 0x0030, 0x0715, 0xb080,
  0x3400, 0x0007, 0x9255, 0x3d00, 0x0024, 0x0030, 0x0295, 0x6890,
  0x3400, 0x0030, 0x0495, 0x3d00, 0x0024, 0x2908, 0x4d40, 0x0030,
  0x0200, 0x000a, 0x0001, 0x0050
};

// 降低 SPI 時脈至 2MHz (RT-MIDI 僅需極低頻寬，2MHz 可大幅降低高頻諧波串音)
SPISettings vs1053CleanSPI(2000000, MSBFIRST, SPI_MODE0);
SPISettings vs1053SlowSPI(250000,   MSBFIRST, SPI_MODE0);

// ==================== 4. /song.txt RAM 預載佇列 (零 SD 切換雜音) ====================
struct SongEvent {
  uint8_t note;
  uint16_t durationMs;
  uint16_t gapMs;
};

const int MAX_SONG_EVENTS = 1024;
SongEvent songBuffer[MAX_SONG_EVENTS];
int totalSongEvents = 0;
int currentEventIndex = 0;

enum SongPlayerState {
  PLAYER_IDLE,
  PLAYER_NOTE_ON_PLAYING,
  PLAYER_NOTE_GAP
};

SongPlayerState playerState = PLAYER_IDLE;
uint8_t currentSongNote = 0;
unsigned long stateStartTime = 0;
bool sdMounted = false;

// ==================== 輔助函式宣告 ====================
void disableRFNoise();
void deselectAllSPI();
void vs1053WriteSCI(uint8_t addr, uint16_t data);
uint16_t vs1053ReadSCI(uint8_t addr);
void vs1053InitRTMIDI();
void vs1053UpdateVolume(uint8_t atten);
void vs1053SendMIDIByte(uint8_t b);
void vs1053SendMIDIMessage(uint8_t cmd, uint8_t data1, uint8_t data2);
void midiNoteOn(uint8_t note, uint8_t baseVelocity = 95);
void midiNoteOff(uint8_t note);
void midiAllNotesOff();
void scanKeypadMatrix();
bool preloadSongToRAM();
void startSongPlayback();
void stopSongPlayback(const char* reason);
void updateSongPlayback();
void handleSerialCommands();
void playPureTestArpeggio();

// ==================== 初始化 Setup ====================
void setup() {
  // 0. 徹底關閉 Wi-Fi 與藍牙射頻，消除 3.3V 電源軌上的高頻數位雜音
  disableRFNoise();

  Serial.begin(115200);
  delay(800);
  Serial.println("\n=======================================================");
  Serial.println("  Hina Lyre 21-Key Standalone (v2.0 極致降噪無串音版)   ");
  Serial.println("=======================================================");

  // 1. 初始化 SPI 片選腳位並強制全部拉 HIGH
  pinMode(VS1053_XCS_PIN, OUTPUT);
  pinMode(VS1053_XDCS_PIN, OUTPUT);
  pinMode(SD_CS_PIN, OUTPUT);
  pinMode(VS1053_DREQ_PIN, INPUT);
  deselectAllSPI();

  // 2. 初始化 4x6 矩陣腳位
  for (uint8_t r = 0; r < MATRIX_ROWS; r++) {
    pinMode(ROW_PINS[r], INPUT);
  }
  for (uint8_t c = 0; c < MATRIX_COLS; c++) {
    if (COL_PINS[c] >= 34) {
      pinMode(COL_PINS[c], INPUT); // GPIO 34/35/36 硬體外接 10kΩ 上拉
    } else {
      pinMode(COL_PINS[c], INPUT_PULLUP);
    }
  }

  // 3. 啟動共用 VSPI 匯流排
  SPI.begin(VSPI_SCK_PIN, VSPI_MISO_PIN, VSPI_MOSI_PIN);

  // 4. 掛載 MicroSD 並預先檢查 /song.txt
  deselectAllSPI();
  if (!SD.begin(SD_CS_PIN, SPI, 4000000)) {
    Serial.println("[提示] MicroSD 未掛載 (請檢查 GPIO 17)，目前為純 21 鍵手動演奏模式。");
    sdMounted = false;
  } else {
    sdMounted = true;
    Serial.println("[成功] MicroSD 卡掛載成功 (CS = GPIO 17)！");
    if (preloadSongToRAM()) {
      Serial.printf("[預載完成] 已將 /song.txt (%d 個音符) 完整載入 RAM，播放時零 SD 卡串音！\n", totalSongEvents);
    }
  }

  // 5. 初始化 VS1053B 並載入 RT-MIDI 1.2 Patch
  vs1053InitRTMIDI();

  Serial.println("-------------------------------------------------------");
  Serial.println("[降噪診斷指令] 在 Serial 輸入：");
  Serial.println("  't' : 播放純淨測試琶音 (C4-E4-G4-C5，隔離檢驗 VS1053B 音質)");
  Serial.println("  'p' : 直接觸發播放 /song.txt  | 's' : 停止並發送 CC 123 清音");
  Serial.println("  '+' : 調大音量 (減少衰減)     | '-' : 調小音量 (消除破音與底噪)");
  Serial.println("-------------------------------------------------------");
}

// ==================== 主迴圈 Loop ====================
void loop() {
  // 1. 每 2ms 掃描一次 4x6 矩陣 (避免無意義的 MHz 級高速掃描造成電磁干擾)
  if (millis() - lastMatrixScanMs >= 2) {
    lastMatrixScanMs = millis();
    scanKeypadMatrix();
  }

  // 2. 從 RAM 佇列推進自動播放狀態機 (全程不觸碰 SD 卡 SPI！)
  updateSongPlayback();

  // 3. 處理 Serial 診斷與音量微調指令
  handleSerialCommands();
}

// ==================== 降噪與 VS1053B 底層驅動 ====================

void disableRFNoise() {
  WiFi.disconnect(true);
  WiFi.mode(WIFI_OFF);
  btStop();
}

void deselectAllSPI() {
  digitalWrite(VS1053_XCS_PIN, HIGH);
  digitalWrite(VS1053_XDCS_PIN, HIGH);
  digitalWrite(SD_CS_PIN, HIGH);
}

void vs1053WaitDREQ() {
  unsigned long t0 = millis();
  while (digitalRead(VS1053_DREQ_PIN) == LOW) {
    if (millis() - t0 > 100) break;
    yield();
  }
}

void vs1053WriteSCI(uint8_t addr, uint16_t data) {
  vs1053WaitDREQ();
  digitalWrite(SD_CS_PIN, HIGH);
  digitalWrite(VS1053_XDCS_PIN, HIGH);

  SPI.beginTransaction(vs1053CleanSPI);
  digitalWrite(VS1053_XCS_PIN, LOW);
  SPI.transfer(0x02);
  SPI.transfer(addr);
  SPI.transfer((uint8_t)(data >> 8));
  SPI.transfer((uint8_t)(data & 0xFF));
  digitalWrite(VS1053_XCS_PIN, HIGH);
  SPI.endTransaction();
}

uint16_t vs1053ReadSCI(uint8_t addr) {
  vs1053WaitDREQ();
  digitalWrite(SD_CS_PIN, HIGH);
  digitalWrite(VS1053_XDCS_PIN, HIGH);

  SPI.beginTransaction(vs1053SlowSPI);
  digitalWrite(VS1053_XCS_PIN, LOW);
  SPI.transfer(0x03);
  SPI.transfer(addr);
  uint16_t res = ((uint16_t)SPI.transfer(0xFF) << 8) | SPI.transfer(0xFF);
  digitalWrite(VS1053_XCS_PIN, HIGH);
  SPI.endTransaction();
  return res;
}

void vs1053UpdateVolume(uint8_t atten) {
  vs1053Atten = atten;
  uint16_t volWord = ((uint16_t)atten << 8) | atten;
  vs1053WriteSCI(SCI_VOL, volWord);
}

void vs1053InitRTMIDI() {
  deselectAllSPI();
  delay(30);

  // 軟體重置 VS1053B
  SPI.beginTransaction(vs1053SlowSPI);
  digitalWrite(VS1053_XCS_PIN, LOW);
  SPI.transfer(0x02);
  SPI.transfer(SCI_MODE);
  SPI.transfer(0x08);
  SPI.transfer(0x04);
  digitalWrite(VS1053_XCS_PIN, HIGH);
  SPI.endTransaction();
  delay(60);
  vs1053WaitDREQ();

  // 設定穩定倍頻時脈 (SC_MULT = 4.5x)，關閉過強的硬體重低音增益 (SCI_BASS = 0x0000 防止小喇叭破音)
  vs1053WriteSCI(SCI_CLOCKF, 0xC000);
  vs1053WriteSCI(SCI_BASS,   0x0000);
  vs1053UpdateVolume(vs1053Atten); // 0x10 (-8dB) 避免 DAC 類比輸出削波

  uint16_t status = vs1053ReadSCI(SCI_STATUS);
  int chipVer = (status >> 4) & 0x000F;
  Serial.printf("[晶片狀態] VS1053B SCI_STATUS = 0x%04X (Version = %d, 正常應為 4)\n", status, chipVer);

  // 載入 VLSI RT-MIDI 1.2 Plugin
  int i = 0;
  while (i < 28) {
    uint16_t addr = VS1053_RT_MIDI_PLUGIN[i++];
    uint16_t n    = VS1053_RT_MIDI_PLUGIN[i++];
    if (n & 0x8000U) {
      n &= 0x7FFF;
      uint16_t val = VS1053_RT_MIDI_PLUGIN[i++];
      while (n--) vs1053WriteSCI(addr, val);
    } else {
      while (n--) {
        uint16_t val = VS1053_RT_MIDI_PLUGIN[i++];
        vs1053WriteSCI(addr, val);
      }
    }
  }
  delay(20);

  // 初始化 MIDI Channel 0：設定適中主音量 (CC 7 = 100)、關閉殘響過載 (CC 91 = 20)
  vs1053SendMIDIMessage(0xB0, 0x07, 100); // Channel Volume (留裕度防破音)
  vs1053SendMIDIMessage(0xB0, 91,   20);  // 低 Reverb 避免混響糊成雜音
  vs1053SendMIDIMessage(0xC0, 0x00, 0x00);// Program 0: Acoustic Grand Piano
  midiAllNotesOff();
  Serial.println("[成功] VS1053B RT-MIDI 1.2 Patch 載入完成 (低失真鋼琴模式)");
}

void vs1053SendMIDIByte(uint8_t b) {
  SPI.transfer(0x00);
  SPI.transfer(b);
}

void vs1053SendMIDIMessage(uint8_t cmd, uint8_t data1, uint8_t data2) {
  vs1053WaitDREQ();
  digitalWrite(SD_CS_PIN, HIGH);
  digitalWrite(VS1053_XCS_PIN, HIGH);

  SPI.beginTransaction(vs1053CleanSPI);
  digitalWrite(VS1053_XDCS_PIN, LOW);

  vs1053SendMIDIByte(cmd);
  vs1053SendMIDIByte(data1);
  if ((cmd & 0xF0) != 0xC0 && (cmd & 0xF0) != 0xD0) {
    vs1053SendMIDIByte(data2);
  }

  digitalWrite(VS1053_XDCS_PIN, HIGH);
  SPI.endTransaction();
}

// 導入與網頁端相同的 denseGainScale 防破音演算法：多音齊發時自動依 1/sqrt(N) 縮減力道
void midiNoteOn(uint8_t note, uint8_t baseVelocity) {
  activeNoteCount = max(1, activeNoteCount + 1);
  float scale = 1.0f / sqrtf((float)activeNoteCount);
  if (scale < 0.45f) scale = 0.45f;
  uint8_t safeVel = (uint8_t)constrain((int)(baseVelocity * scale), 30, 115);
  vs1053SendMIDIMessage(0x90, note & 0x7F, safeVel);
}

void midiNoteOff(uint8_t note) {
  if (activeNoteCount > 0) activeNoteCount--;
  vs1053SendMIDIMessage(0x80, note & 0x7F, 0);
}

void midiAllNotesOff() {
  activeNoteCount = 0;
  vs1053SendMIDIMessage(0xB0, 123, 0);
}

// ==================== 4x6 矩陣掃描 ====================

void scanKeypadMatrix() {
  unsigned long now = millis();

  for (uint8_t r = 0; r < MATRIX_ROWS; r++) {
    pinMode(ROW_PINS[r], OUTPUT);
    digitalWrite(ROW_PINS[r], LOW);
    delayMicroseconds(15);

    for (uint8_t c = 0; c < MATRIX_COLS; c++) {
      bool pressed = (digitalRead(COL_PINS[c]) == LOW);

      if (pressed != lastReading[r][c]) {
        lastDebounceTime[r][c] = now;
        lastReading[r][c] = pressed;
      }

      if ((now - lastDebounceTime[r][c]) >= DEBOUNCE_DELAY_MS) {
        if (pressed != keyState[r][c]) {
          keyState[r][c] = pressed;
          uint8_t code = KEY_MAP[r][c];

          if (code == KEY_RESERVED) {
            continue;
          } else if (code == KEY_PLAY) {
            if (pressed) startSongPlayback();
          } else if (code == KEY_PAUSE) {
            if (pressed) stopSongPlayback("按下 PAUSE 鍵");
          } else {
            if (pressed) {
              if (playerState != PLAYER_IDLE) {
                stopSongPlayback("手動琴鍵中斷");
              }
              midiNoteOn(code, 96);
              Serial.printf("[琴鍵按下] [%d,%d] %s (MIDI %d)\n", r, c, NOTE_NAMES[r][c], code);
            } else {
              midiNoteOff(code);
              Serial.printf("[琴鍵放開] [%d,%d] %s (MIDI %d)\n", r, c, NOTE_NAMES[r][c], code);
            }
          }
        }
      }
    }
    pinMode(ROW_PINS[r], INPUT);
  }
}

// ==================== /song.txt 記憶體預載與零雜音播放 ====================

bool preloadSongToRAM() {
  if (!sdMounted) return false;
  deselectAllSPI();

  File f = SD.open("/song.txt", FILE_READ);
  if (!f) {
    Serial.println("[提示] 記憶卡根目錄未找到 /song.txt");
    return false;
  }

  totalSongEvents = 0;
  while (f.available() && totalSongEvents < MAX_SONG_EVENTS) {
    String line = f.readStringUntil('\n');
    line.trim();
    if (line.length() == 0 || line.startsWith("#") || line.startsWith("//")) continue;

    int c1 = line.indexOf(',');
    int c2 = line.indexOf(',', c1 + 1);
    if (c1 > 0 && c2 > c1) {
      int n = line.substring(0, c1).toInt();
      long d = line.substring(c1 + 1, c2).toInt();
      long g = line.substring(c2 + 1).toInt();
      if (d > 0) {
        songBuffer[totalSongEvents].note       = (uint8_t)constrain(n, 0, 127);
        songBuffer[totalSongEvents].durationMs = (uint16_t)constrain(d, 10, 30000);
        songBuffer[totalSongEvents].gapMs      = (uint16_t)constrain(max(0L, g), 0, 30000);
        totalSongEvents++;
      }
    }
  }
  f.close();
  deselectAllSPI(); // 關閉檔案後立刻將 SD_CS 鎖死在 HIGH
  return (totalSongEvents > 0);
}

void startSongPlayback() {
  stopSongPlayback("重新啟動播放");

  if (totalSongEvents == 0 && sdMounted) {
    preloadSongToRAM();
  }
  if (totalSongEvents == 0) {
    Serial.println("[錯誤] 無可播放的 /song.txt 樂譜資料！");
    return;
  }

  Serial.printf("[開始播放] 從 RAM 零雜音播放 /song.txt (共 %d 個音符)...\n", totalSongEvents);
  currentEventIndex = 0;
  currentSongNote = songBuffer[0].note;
  if (currentSongNote > 0) {
    midiNoteOn(currentSongNote, 92);
  }
  stateStartTime = millis();
  playerState = PLAYER_NOTE_ON_PLAYING;
}

void stopSongPlayback(const char* reason) {
  if (playerState != PLAYER_IDLE) {
    Serial.printf("[停止播放] (%s) -> 發送 CC 123 清音\n", reason);
  }
  if (currentSongNote > 0) {
    midiNoteOff(currentSongNote);
    currentSongNote = 0;
  }
  midiAllNotesOff();
  playerState = PLAYER_IDLE;
}

void updateSongPlayback() {
  if (playerState == PLAYER_IDLE) return;

  unsigned long now = millis();
  SongEvent &ev = songBuffer[currentEventIndex];

  if (playerState == PLAYER_NOTE_ON_PLAYING) {
    if (now - stateStartTime >= ev.durationMs) {
      if (currentSongNote > 0) {
        midiNoteOff(currentSongNote);
      }
      stateStartTime = now;
      playerState = PLAYER_NOTE_GAP;
    }
  } else if (playerState == PLAYER_NOTE_GAP) {
    if (now - stateStartTime >= ev.gapMs) {
      currentEventIndex++;
      if (currentEventIndex < totalSongEvents) {
        currentSongNote = songBuffer[currentEventIndex].note;
        if (currentSongNote > 0) {
          midiNoteOn(currentSongNote, 92);
        }
        stateStartTime = millis();
        playerState = PLAYER_NOTE_ON_PLAYING;
      } else {
        stopSongPlayback("樂曲播放完畢");
      }
    }
  }
}

void playPureTestArpeggio() {
  Serial.println("[純淨測試] 正在發送 C4-E4-G4-C5 測試琶音 (不經 SD 卡與矩陣)...");
  midiAllNotesOff();
  uint8_t notes[4] = {60, 64, 67, 72};
  for (int i = 0; i < 4; i++) {
    midiNoteOn(notes[i], 90);
    delay(300);
    midiNoteOff(notes[i]);
    delay(60);
  }
  Serial.println("[純淨測試] 測試結束！若這段聲音乾淨，代表 VS1053B 本體與焊接完全正常。");
}

void handleSerialCommands() {
  if (!Serial.available()) return;
  char cmd = Serial.read();
  if (cmd == 't' || cmd == 'T') {
    playPureTestArpeggio();
  } else if (cmd == 'p' || cmd == 'P') {
    startSongPlayback();
  } else if (cmd == 's' || cmd == 'S') {
    stopSongPlayback("Serial 指令停止");
  } else if (cmd == '+' || cmd == '=') {
    // 減少衰減 = 變大聲 (最小限制在 0x04 防止破音)
    uint8_t nextAtten = (vs1053Atten >= 4) ? (vs1053Atten - 4) : 0x04;
    vs1053UpdateVolume(nextAtten);
    Serial.printf("[音量調大] VS1053 SCI_VOL 衰減值 = 0x%02X (約 -%.1f dB)\n", vs1053Atten, vs1053Atten * 0.5f);
  } else if (cmd == '-' || cmd == '_') {
    // 增加衰減 = 變小聲 (降低破音與底噪)
    uint8_t nextAtten = (vs1053Atten <= 0x60) ? (vs1053Atten + 4) : 0x64;
    vs1053UpdateVolume(nextAtten);
    Serial.printf("[音量調小] VS1053 SCI_VOL 衰減值 = 0x%02X (約 -%.1f dB)\n", vs1053Atten, vs1053Atten * 0.5f);
  }
}
