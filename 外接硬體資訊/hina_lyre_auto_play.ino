#include <SPI.h>
#include <Adafruit_VS1053.h>

// ==========================================
// 1. 腳位定義 (對應 ESP32 Dev Module)
// ==========================================
#define VS1053_CS     22 
#define VS1053_DCS    21 
#define VS1053_DREQ   4 
#define VS1053_RESET  15 // 若腳位不夠，RESET 亦可直接接在 ESP32 EN 或 3.3V

Adafruit_VS1053 musicPlayer = 
  Adafruit_VS1053(VS1053_RESET, VS1053_CS, VS1053_DCS, VS1053_DREQ);

// ==========================================
// 2. 三排琴鍵對照表 (21 個自然音，C3 ~ B5)
// ==========================================
// 快速索引表 (0~6: 低音, 7~13: 中音, 14~20: 高音)
const uint8_t LYRE_MAP[21] = {
  48, 50, 52, 53, 55, 57, 59, // 0~6:   z ~ m (低音排)
  60, 62, 64, 65, 67, 69, 71, // 7~13:  a ~ j (中音排)
  72, 74, 76, 77, 79, 81, 83  // 14~20: q ~ u (高音排)
};

// ==========================================
// 3. 小量曲目資料結構 (微型樂譜寫死在 Flash 中)
// ==========================================
struct NoteEvent {
  int8_t  keyIndex;  // 0~20 對應 LYRE_MAP 的鍵位；若為 -1 代表休止符
  uint16_t duration; // 該音發聲長度 (毫秒)
  uint16_t rest;     // 發聲完畢後到下一個音的間隔 (毫秒)
};

// 範例歌曲：《小星星》前奏（使用中音排 7~13 彈奏）
const NoteEvent song_twinkle[] = {
  { 7,  350, 100 }, // Do
  { 7,  350, 100 }, // Do
  { 11, 350, 100 }, // Sol
  { 11, 350, 100 }, // Sol
  { 12, 350, 100 }, // La
  { 12, 350, 100 }, // La
  { 11, 700, 200 }, // Sol (長音)
  
  { 10, 350, 100 }, // Fa
  { 10, 350, 100 }, // Fa
  { 9,  350, 100 }, // Mi
  { 9,  350, 100 }, // Mi
  { 8,  350, 100 }, // Re
  { 8,  350, 100 }, // Re
  { 7,  700, 500 }  // Do (結尾)
};

const size_t SONG_LENGTH = sizeof(song_twinkle) / sizeof(NoteEvent);

// 播放狀態控制旗標
bool hasPlayed = false;

// ==========================================
// 4. 即時 MIDI 發聲函式 (支援指定 Channel)
// ==========================================
// 透過 SPI 發送 MIDI 指令至 VS1053 (預設 channel = 0 代表 MIDI 的 CH 1)
void sendMidiMessage(uint8_t cmd, uint8_t data1, uint8_t data2, uint8_t channel = 0) {
  while (!digitalRead(VS1053_DREQ)) {
    delayMicroseconds(10);
  }
  
  SPI.beginTransaction(SPISettings(2000000, MSBFIRST, SPI_MODE0));
  digitalWrite(VS1053_DCS, LOW);
  
  SPI.transfer(0x00); 
  SPI.transfer(cmd | channel); // 將指令與頻道合併 (例如 0x90 | 0x00 = 0x90)
  SPI.transfer(0x00);
  SPI.transfer(data1);
  if ((cmd & 0xF0) != 0xC0) {  // Program Change 只有一個參數
    SPI.transfer(0x00);
    SPI.transfer(data2);
  }
  
  digitalWrite(VS1053_DCS, HIGH);
  SPI.endTransaction();
}

void noteOn(uint8_t note, uint8_t velocity = 100, uint8_t channel = 0) {
  sendMidiMessage(0x90, note, velocity, channel);
}

void noteOff(uint8_t note, uint8_t channel = 0) {
  sendMidiMessage(0x80, note, 0, channel);
}

void setInstrument(uint8_t instrumentId, uint8_t channel = 0) {
  sendMidiMessage(0xC0, instrumentId, 0, channel);
}

void enableRealTimeMIDI() {
  musicPlayer.sciWrite(VS1053_REG_WRAMADDR, 0xC017);
  musicPlayer.sciWrite(VS1053_REG_WRAM, 0x0003);
  delay(10);
  musicPlayer.sciWrite(VS1053_REG_WRAMADDR, 0xC019);
  musicPlayer.sciWrite(VS1053_REG_WRAM, 0x0001);
  delay(10);
}

// ==========================================
// 5. 初始化與主循環
// ==========================================
void setup() {
  Serial.begin(115200);
  delay(1000);
  Serial.println("\n[系統啟動] Hina 21 鍵微型硬體播放器");

  // 初始化 VS1053
  if (!musicPlayer.begin()) {
    Serial.println(F("找不到 VS1053 模組，請檢查線路！"));
    while (1) delay(10);
  }
  Serial.println(F("VS1053 模組連線正常！"));

  enableRealTimeMIDI();
  
  // 設定音量 (左右聲道，數值越小聲音越大)
  musicPlayer.setVolume(20, 20);

  // 【音色設定範例】
  // 你可以讓三排共用一種音色，或者指派到不同的 MIDI Channel (0, 1, 2)
  setInstrument(0, 0);  // 頻道 0 (低音排預定) : 0 = 平台鋼琴
  setInstrument(24, 1); // 頻道 1 (中音排預定) : 24 = 尼龍吉他
  setInstrument(46, 2); // 頻道 2 (高音排預定) : 46 = 豎琴
  
  Serial.println(F("即時 MIDI 音色載入完畢，準備播放！"));
}

void loop() {
  // 只在開機時播放一次
  if (!hasPlayed) {
    Serial.println("開始自動彈奏歌曲...");

    for (size_t i = 0; i < SONG_LENGTH; i++) {
      int8_t key = song_twinkle[i].keyIndex;
      uint16_t duration = song_twinkle[i].duration;
      uint16_t rest = song_twinkle[i].rest;

      if (key >= 0 && key < 21) {
        uint8_t midiPitch = LYRE_MAP[key];
        
        // 判斷按鍵屬於哪一排，決定使用哪個 MIDI Channel
        uint8_t channel = 0; 
        if (key >= 7 && key <= 13) channel = 1; // 中音排用 Channel 1 (吉他)
        if (key >= 14) channel = 2;             // 高音排用 Channel 2 (豎琴)

        // 發聲與延遲
        noteOn(midiPitch, 100, channel);
        delay(duration);
        noteOff(midiPitch, channel);
      } else {
        // 休止符
        delay(duration);
      }

      delay(rest);
    }

    Serial.println("曲目彈奏完畢，進入待機模式。");
    hasPlayed = true; // 標記為已播放，停止迴圈
  }
}