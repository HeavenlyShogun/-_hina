/**
 * ============================================================================
 * 檔案名稱: 06_universe_rhythm_pam8403_all_in_one.ino (v4.3.1 無螢幕四鍵高音清澈強化版)
 * 專案主軸: MIDI -> 網頁「匯入匯出」分頁匯出 .txt -> MicroSD -> ESP32 DAC + PAM8403
 *           完整復刻原 MIDI 音域 (MIDI 12–123 / 16Hz–10.2kHz)、支援最多 6 聲部延音和弦、
 *           選配打擊脈衝 (D:36/38/42) 與舊版單音相容格式
 *           v4.3.1 高音強化：16-bit 精度線性內插正弦查表、軟限幅高有效解析度輸出、高音柔化曲線
 *           完全移除 OLED 螢幕與外掛函式庫相依，支援「實體四鍵盲按提示音脫機操作」、
 *           「/boot.txt 開機音效」與「序列埠 115200 雙軌除錯控制」
 *
 * 硬體腳位總表 (ESP32 DevKit 30-Pin 洞洞板定案):
 *   - PAM8403 power+ -> ESP32 VIN (5V)
 *   - PAM8403 power- -> ESP32 GND (必接！電源共地)
 *   - PAM8403 in L   -> ESP32 D25 (GPIO 25, DAC1 左聲道)
 *   - PAM8403 in G   -> ESP32 GND (必接！音訊參考共地)
 *   - PAM8403 in R   -> ESP32 D26 (GPIO 26, DAC2 右聲道)
 *   - 雙喇叭輸出      -> lout+/-、rout+/- 各自獨立，嚴禁接 GND
 *   - MicroSD (VSPI) -> VCC: VIN (5V), GND: GND, CS: D5, SCK: D18, MISO: D19, MOSI: D23
 *   - 4 顆實體按鈕 (INPUT_PULLUP，按下導通至 GND = LOW):
 *       * 按鈕 1：上一首      -> D27 (GPIO 27)
 *       * 按鈕 2：暫停 / 播放 -> D33 (GPIO 33，在 21 鍵模式中按下可退出)
 *       * 按鈕 3：下一首      -> TX2 (GPIO 17，未啟用 Serial2)
 *       * 按鈕 4：多功能鍵    -> RX2 (GPIO 16，短按 <1s 切循環 / 長按 >=1s 切音色)
 * ============================================================================
 */

#include <Arduino.h>
#include <WiFi.h>
#include <SD.h>
#include <SPI.h>
#include <vector>
#include <math.h>

#ifndef M_PI
#define M_PI 3.14159265358979323846
#endif

// ==================== 1. 硬體腳位與常數定義 ====================
#define SD_CS_PIN         5
#define SPI_SCK_PIN       18
#define SPI_MISO_PIN      19
#define SPI_MOSI_PIN      23

#define DAC_LEFT_PIN      25
#define DAC_RIGHT_PIN     26
#define DAC_MID           128

// 四顆實體按鈕腳位（內建上拉電阻，按下導通至 GND = LOW）
#define BTN_PREV_PIN      27   // 按鈕 1：上一首 (D27)
#define BTN_PLAY_PIN      33   // 按鈕 2：暫停 / 播放 (D33)
#define BTN_NEXT_PIN      17   // 按鈕 3：下一首 (TX2)
#define BTN_FUNC_PIN      16   // 按鈕 4：多功能鍵 (RX2)

#define BTN_DEBOUNCE_MS   50
#define BTN_LONG_PRESS_MS 1000

// 合成引擎參數（22.05 kHz 高速線性內插查表，支援最多 6 聲部延音和弦＋選配打擊脈衝混音）
#define MAX_CHORD_VOICES  6
#define SYNTH_SAMPLE_RATE 22050.0f
#define SYNTH_PERIOD_US   45

// ==================== 2. 系統狀態與按鍵去抖動結構 ====================
enum RunMode {
  MODE_MUTE     = 0, // 模式 0：靜音待機 (開機預設，鎖定 DAC=128 防爆音)
  MODE_TXT_PLAY = 2, // 模式 2：MicroSD .txt 譜面連播 / 換歌演奏
  MODE_LIVE_KEY = 3  // 模式 3：21 鍵即時序列埠彈奏
};

enum BtnEvent {
  BTN_NONE       = 0,
  BTN_PREV       = 1,
  BTN_PLAY       = 2,
  BTN_NEXT       = 3,
  BTN_FUNC_SHORT = 4,
  BTN_FUNC_LONG  = 5
};

struct DebouncedBtn {
  uint8_t  pin;
  bool     lastReading;
  bool     stableState;
  uint32_t lastChangeMs;
};

// 前三顆一般按鈕（按下即觸發）
DebouncedBtn simpleButtons[3] = {
  { BTN_PREV_PIN, HIGH, HIGH, 0 },
  { BTN_PLAY_PIN, HIGH, HIGH, 0 },
  { BTN_NEXT_PIN, HIGH, HIGH, 0 }
};

// 第四顆多功能按鈕（區分短按放開與長按 1000ms）
DebouncedBtn funcButton = { BTN_FUNC_PIN, HIGH, HIGH, 0 };
uint32_t funcPressStartMs  = 0;
bool     funcLongTriggered = false;

BtnEvent pendingBtnEvent = BTN_NONE;

bool sdOK       = false;
bool hasBootTxt = false;
String bootTxtPath = "";

RunMode currentMode = MODE_MUTE;
std::vector<String> txtPlaylist;
int  currentTrackIdx = 0;
File currentSongFile;

// 257 點 16-bit 精度正弦波查表（範圍 -16384 ~ +16384，尾端重複首點供線性內插免取模）
int16_t sineLUT[257];

// 調音與安全保護參數（預設完整原 MIDI 音域 MIDI 12–123，提高有效位元解析度，建議搭配調小 PAM8403 旋鈕）
int   dacAmplitude    = 42;     // 高解析度預設振幅 42（安全範圍 8 ~ 95，搭配軟限幅防削波）
float speedScale      = 1.00f;  // 播放速度倍率 0.50x ~ 2.00x
bool  musicBoxTimbre  = true;   // true: 音樂盒柔音 / false: 純淨正弦波
bool  protectBass     = false;  // false: 完整原 MIDI 音域 / true: 小喇叭低頻護盆 (<MIDI 48 升八度)
bool  loopSingle      = false;  // false: 全部列表循環 / true: 單曲循環
int   liveOctaveShift = 0;      // MODE_LIVE_KEY 八度移調 (-2 ~ +2)

void initSineLUT() {
  for (int i = 0; i < 256; i++) {
    double angle = (2.0 * M_PI * (double)i) / 256.0;
    sineLUT[i] = (int16_t)lround(sin(angle) * 16384.0);
  }
  sineLUT[256] = sineLUT[0];
}

// 定點線性內插正弦取樣（大幅降低高頻相位截斷雜訊，回傳範圍約 -16384 ~ +16384）
inline int32_t sampleSineInterp(uint32_t phase) {
  uint8_t idx  = (uint8_t)(phase >> 24);
  int32_t frac = (int32_t)((phase >> 16) & 0xFF);
  int32_t s0   = sineLUT[idx];
  int32_t s1   = sineLUT[idx + 1];
  return s0 + (((s1 - s0) * frac) >> 8);
}

// 平滑軟限幅：±72 以內完全線性無失真，超過後 C1 連續壓縮至 ±104 內，提高有效解析度並防硬削波破音
inline int softClipOffset(float x) {
  const float knee = 72.0f;
  const float ceiling = 104.0f;
  float ax = fabsf(x);
  if (ax <= knee) return (int)lroundf(x);
  float excess = ax - knee;
  float headroom = ceiling - knee;
  float compressed = knee + (headroom * excess) / (headroom + excess);
  return (x >= 0.0f) ? (int)lroundf(compressed) : -(int)lroundf(compressed);
}

// 高音柔化曲線：針對小口徑喇叭 1.8kHz–4kHz 易刺耳共振區平順微幅衰減，減少尖銳感
inline float calcHighNoteGain(float freqHz) {
  if (freqHz <= 1800.0f) return 1.00f;
  if (freqHz >= 4000.0f) return 0.78f;
  return 1.00f - 0.22f * ((freqHz - 1800.0f) / 2200.0f);
}

// ==================== 3. 輸入偵測（抗換行符 + 四鍵非阻塞去抖動） ====================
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

void pollButtons() {
  uint32_t now = millis();

  // 按鈕 1~3：50ms 去抖動，穩定轉為 LOW 即觸發
  for (int i = 0; i < 3; i++) {
    bool reading = digitalRead(simpleButtons[i].pin);
    if (reading != simpleButtons[i].lastReading) {
      simpleButtons[i].lastChangeMs = now;
      simpleButtons[i].lastReading = reading;
    }
    if ((now - simpleButtons[i].lastChangeMs) >= BTN_DEBOUNCE_MS) {
      if (reading != simpleButtons[i].stableState) {
        simpleButtons[i].stableState = reading;
        if (simpleButtons[i].stableState == LOW && pendingBtnEvent == BTN_NONE) {
          if (i == 0) pendingBtnEvent = BTN_PREV;
          else if (i == 1) pendingBtnEvent = BTN_PLAY;
          else if (i == 2) pendingBtnEvent = BTN_NEXT;
        }
      }
    }
  }

  // 按鈕 4（多功能鍵 GPIO 16）：50ms 去抖動，區分短按 (<1000ms 放開) 與長按 (>=1000ms)
  bool funcReading = digitalRead(funcButton.pin);
  if (funcReading != funcButton.lastReading) {
    funcButton.lastChangeMs = now;
    funcButton.lastReading = funcReading;
  }
  if ((now - funcButton.lastChangeMs) >= BTN_DEBOUNCE_MS) {
    if (funcReading != funcButton.stableState) {
      funcButton.stableState = funcReading;
      if (funcButton.stableState == LOW) {
        funcPressStartMs = now;
        funcLongTriggered = false;
      } else {
        if (!funcLongTriggered && pendingBtnEvent == BTN_NONE) {
          pendingBtnEvent = BTN_FUNC_SHORT;
        }
      }
    }
  }

  // 按住達 1000ms：立即觸發長按，避免放開時誤觸短按
  if (funcButton.stableState == LOW && !funcLongTriggered) {
    if ((now - funcPressStartMs) >= BTN_LONG_PRESS_MS) {
      funcLongTriggered = true;
      if (pendingBtnEvent == BTN_NONE) {
        pendingBtnEvent = BTN_FUNC_LONG;
      }
    }
  }
}

bool shouldInterruptPlayback() {
  pollButtons();
  if (pendingBtnEvent != BTN_NONE) return true;
  if (hasRealSerialCmd()) return true;
  return false;
}

// ==================== 4. DAC 軟啟動、提示音與 6 聲部和弦＋打擊混音引擎 ====================
void softRampDAC(uint8_t fromVal, uint8_t toVal) {
  if (fromVal == toVal) {
    dacWrite(DAC_LEFT_PIN, toVal);
    dacWrite(DAC_RIGHT_PIN, toVal);
    return;
  }
  int step = (toVal > fromVal) ? 1 : -1;
  for (int v = fromVal; v != toVal; v += step) {
    dacWrite(DAC_LEFT_PIN, (uint8_t)v);
    dacWrite(DAC_RIGHT_PIN, (uint8_t)v);
    delay(2);
  }
  dacWrite(DAC_LEFT_PIN, toVal);
  dacWrite(DAC_RIGHT_PIN, toVal);
}

inline void lockDACMid() {
  dacWrite(DAC_LEFT_PIN, DAC_MID);
  dacWrite(DAC_RIGHT_PIN, DAC_MID);
}

float midiToFreq(int midiNote) {
  if (midiNote <= 0) return 0.0f;
  int note = constrain(midiNote, 12, 123);
  if (protectBass) {
    while (note < 48) note += 12;
  }
  return (float)(440.0 * pow(2.0, ((double)(note - 69)) / 12.0));
}

bool waitSilence(uint32_t ms, bool allowInterrupt) {
  lockDACMid();
  uint32_t start = millis();
  while (millis() - start < ms) {
    if (allowInterrupt && shouldInterruptPlayback()) return false;
    delay(5);
  }
  return true;
}

/**
 * 盲按與開機專用的安全低振幅提示音（線性內插純淨正弦波 + 平滑淡入淡出，無爆音）
 */
void playBeepTone(float freqHz, uint32_t durationMs) {
  if (freqHz < 16.0f || durationMs == 0) {
    lockDACMid();
    return;
  }

  const int beepAmp = min(dacAmplitude, 28);
  const float scale = (float)beepAmp / 16384.0f;
  const uint32_t step = (uint32_t)(((double)freqHz * 4294967296.0) / (double)SYNTH_SAMPLE_RATE);
  uint32_t phase = 0;

  uint32_t totalSamples   = (uint32_t)((durationMs * SYNTH_SAMPLE_RATE) / 1000.0f);
  uint32_t attackSamples  = (uint32_t)(0.008f * SYNTH_SAMPLE_RATE);
  uint32_t releaseSamples = (uint32_t)(0.010f * SYNTH_SAMPLE_RATE);
  if (attackSamples + releaseSamples > totalSamples) {
    attackSamples  = totalSamples / 3;
    releaseSamples = totalSamples / 3;
  }

  uint32_t nextTick = micros();
  for (uint32_t i = 0; i < totalSamples; i++) {
    if ((i & 0x3F) == 0) {
      yield();
    }
    float env = 1.0f;
    if (i < attackSamples && attackSamples > 0) {
      env = (float)i / (float)attackSamples;
    } else if (i >= totalSamples - releaseSamples && releaseSamples > 0) {
      env = (float)(totalSamples - i) / (float)releaseSamples;
    }

    int32_t s = sampleSineInterp(phase);
    int offset = softClipOffset((float)s * scale * env);
    uint8_t val = (uint8_t)constrain(DAC_MID + offset, 24, 232);
    dacWrite(DAC_LEFT_PIN, val);
    dacWrite(DAC_RIGHT_PIN, val);
    phase += step;

    nextTick += SYNTH_PERIOD_US;
    while ((int32_t)(micros() - nextTick) < 0) {}
  }

  lockDACMid();
}

void playBeepPattern(float freqHz, uint32_t toneMs, int count, uint32_t gapMs) {
  for (int i = 0; i < count; i++) {
    playBeepTone(freqHz, toneMs);
    if (i + 1 < count && gapMs > 0) {
      waitSilence(gapMs, false);
    }
  }
  lockDACMid();
}

bool playChordSmooth(
    const float* freqs,
    int voiceCount,
    uint32_t durationMs,
    bool leftOn,
    bool rightOn,
    bool allowInterrupt,
    int drumMidi = 0) {
  int validCount = 0;
  uint32_t phases[MAX_CHORD_VOICES] = {0};
  uint32_t steps[MAX_CHORD_VOICES]  = {0};
  bool useHarmonic[MAX_CHORD_VOICES] = {false};
  int32_t voiceGainQ8[MAX_CHORD_VOICES] = {256};
  float maxFreq = 0.0f;

  for (int v = 0; v < voiceCount && validCount < MAX_CHORD_VOICES; v++) {
    float f = freqs[v];
    if (f >= 16.0f && f <= 10200.0f) {
      steps[validCount] = (uint32_t)(((double)f * 4294967296.0) / (double)SYNTH_SAMPLE_RATE);
      useHarmonic[validCount] = musicBoxTimbre && (f <= 3500.0f);
      // 以 Q8 定點保存每聲部高音柔化權重（256 = 1.00x），避免內圈浮點乘法
      voiceGainQ8[validCount] = (int32_t)lroundf(calcHighNoteGain(f) * 256.0f);
      if (f > maxFreq) maxFreq = f;
      validCount++;
    }
  }

  bool hasDrum = (drumMidi > 0 && drumMidi <= 127);
  if (durationMs == 0 || (validCount == 0 && !hasDrum)) {
    return waitSilence(durationMs, allowInterrupt);
  }

  uint32_t totalSamples   = (uint32_t)((durationMs * SYNTH_SAMPLE_RATE) / 1000.0f);
  // 高音 (>= C6) 略微延長淡入至 13ms，消除起音瞬態毛刺
  float attackSec         = (maxFreq >= 1046.0f) ? 0.013f : 0.010f;
  uint32_t attackSamples  = (uint32_t)(attackSec * SYNTH_SAMPLE_RATE);
  uint32_t releaseSamples = (uint32_t)(0.016f * SYNTH_SAMPLE_RATE);
  if (attackSamples + releaseSamples > totalSamples) {
    attackSamples  = totalSamples / 3;
    releaseSamples = totalSamples / 3;
  }

  // 6 聲部動態正規化，搭配軟限幅提高有效解析度
  static const float voiceGainTable[MAX_CHORD_VOICES + 1] = {0.0f, 1.00f, 0.68f, 0.52f, 0.42f, 0.36f, 0.31f};
  const float perVoiceScale = (validCount > 0)
      ? ((voiceGainTable[validCount] * (float)dacAmplitude) / 16384.0f)
      : 0.0f;

  // 選配打擊脈衝（D:36 大鼓快速降頻正弦 / D:38 小鼓與 D:42 鈸類短噪音脈衝）
  uint32_t drumSamples = 0;
  bool isKickDrum = (drumMidi == 35 || drumMidi == 36);
  bool isHatDrum  = (drumMidi == 42 || drumMidi == 44 || drumMidi == 46 || drumMidi >= 49);
  uint32_t kickPhase = 0;
  uint32_t lfsr = 0xACE1u ^ (uint32_t)(drumMidi * 131u);
  if (hasDrum) {
    float burstSec = isKickDrum ? 0.085f : (isHatDrum ? 0.040f : 0.070f);
    drumSamples = min(totalSamples, (uint32_t)(burstSec * SYNTH_SAMPLE_RATE));
  }

  float decayEnv = 1.0f;
  const float decayFactor = musicBoxTimbre ? 0.99991f : 1.0f;
  float lastEnv = 0.0f;

  uint32_t nextTick = micros();
  bool interrupted = false;

  for (uint32_t i = 0; i < totalSamples; i++) {
    // 每 ~2.9ms 檢查實體四鍵、Serial 與餵狗
    if ((i & 0x3F) == 0) {
      yield();
      if (allowInterrupt && shouldInterruptPlayback()) {
        interrupted = true;
        break;
      }
    }

    float env = decayEnv;
    if (i < attackSamples && attackSamples > 0) {
      env *= (float)i / (float)attackSamples;
    } else if (i >= totalSamples - releaseSamples && releaseSamples > 0) {
      env *= (float)(totalSamples - i) / (float)releaseSamples;
    }
    lastEnv = env;
    decayEnv *= decayFactor;

    int32_t mixed = 0;
    for (int v = 0; v < validCount; v++) {
      int32_t sample = sampleSineInterp(phases[v]);
      if (useHarmonic[v]) {
        int32_t harm2 = sampleSineInterp(phases[v] << 1);
        sample = ((sample * 82) + (harm2 * 18)) / 100;
      }
      mixed += (sample * voiceGainQ8[v]) >> 8;
      phases[v] += steps[v];
    }

    float offsetF = (float)mixed * perVoiceScale * env;

    if (hasDrum && i < drumSamples && drumSamples > 0) {
      float dEnv = 1.0f - ((float)i / (float)drumSamples);
      dEnv *= dEnv;
      float dNorm = 0.0f;
      if (isKickDrum) {
        float kickHz = 48.0f + 92.0f * dEnv;
        kickPhase += (uint32_t)(((double)kickHz * 4294967296.0) / (double)SYNTH_SAMPLE_RATE);
        dNorm = (float)sampleSineInterp(kickPhase) / 16384.0f;
      } else {
        uint32_t bit = ((lfsr >> 0) ^ (lfsr >> 2) ^ (lfsr >> 3) ^ (lfsr >> 5)) & 1u;
        lfsr = (lfsr >> 1) | (bit << 15);
        dNorm = ((float)((int32_t)(lfsr & 0xFF) - 128)) / 128.0f;
        if (isHatDrum) dNorm *= 0.55f;
      }
      offsetF += dNorm * ((float)dacAmplitude * 0.42f) * dEnv;
    }

    int offset = softClipOffset(offsetF);
    uint8_t val = (uint8_t)constrain(DAC_MID + offset, 24, 232);

    dacWrite(DAC_LEFT_PIN,  leftOn  ? val : DAC_MID);
    dacWrite(DAC_RIGHT_PIN, rightOn ? val : DAC_MID);

    nextTick += SYNTH_PERIOD_US;
    while ((int32_t)(micros() - nextTick) < 0) {}
  }

  // 若中途被按鈕或序列埠中斷，執行 10ms 平滑淡出防爆音
  if (interrupted && lastEnv > 0.01f && validCount > 0) {
    const uint32_t fadeSamples = 220;
    for (uint32_t j = 0; j < fadeSamples; j++) {
      float env = lastEnv * (1.0f - (float)j / (float)fadeSamples);
      int32_t mixed = 0;
      for (int v = 0; v < validCount; v++) {
        int32_t sample = sampleSineInterp(phases[v]);
        mixed += (sample * voiceGainQ8[v]) >> 8;
        phases[v] += steps[v];
      }
      int offset = softClipOffset((float)mixed * perVoiceScale * env);
      uint8_t val = (uint8_t)constrain(DAC_MID + offset, 24, 232);
      dacWrite(DAC_LEFT_PIN,  leftOn  ? val : DAC_MID);
      dacWrite(DAC_RIGHT_PIN, rightOn ? val : DAC_MID);
      delayMicroseconds(SYNTH_PERIOD_US);
    }
  }

  lockDACMid();
  return !interrupted;
}

bool playNoteSmooth(float freqHz, uint32_t durationMs, bool leftOn, bool rightOn, bool allowInterrupt) {
  float single[1] = { freqHz };
  return playChordSmooth(single, 1, durationMs, leftOn, rightOn, allowInterrupt, 0);
}

// ==================== 5. MicroSD .txt 掃描、/boot.txt 與譜面播放 ====================
void closeCurrentSong() {
  if (currentSongFile) {
    currentSongFile.close();
  }
}

/**
 * 支援舊版單音格式 (60,240,10)、v4.3 6 聲部和弦 (48+60+64+67+72+76,240,10) 與選配打擊脈衝 (D:36)
 */
bool parseCsvChordLine(
    String line,
    int* midiNotesOut,
    int &noteCountOut,
    int &drumMidiOut,
    uint32_t &durOut,
    uint32_t &gapOut) {
  line.trim();
  if (line.length() == 0) return false;
  if (line.startsWith("#") || line.startsWith("//")) return false;
  if (!isDigit(line[0]) && line[0] != 'D' && line[0] != 'd') return false;

  int c1 = line.indexOf(',');
  if (c1 < 0) return false;
  int c2 = line.indexOf(',', c1 + 1);

  String noteSpec = line.substring(0, c1);
  noteSpec.trim();

  noteCountOut = 0;
  drumMidiOut = 0;
  int startPos = 0;
  while (startPos < (int)noteSpec.length()) {
    int plusPos = noteSpec.indexOf('+', startPos);
    String token = (plusPos < 0) ? noteSpec.substring(startPos) : noteSpec.substring(startPos, plusPos);
    token.trim();
    if (token.startsWith("D:") || token.startsWith("d:")) {
      int dVal = token.substring(2).toInt();
      if (dVal > 0 && dVal <= 127 && drumMidiOut == 0) {
        drumMidiOut = dVal;
      }
    } else if (noteCountOut < MAX_CHORD_VOICES) {
      int midiVal = token.toInt();
      if (midiVal > 0 && midiVal <= 127) {
        midiNotesOut[noteCountOut++] = midiVal;
      }
    }
    if (plusPos < 0) break;
    startPos = plusPos + 1;
  }

  if (c2 < 0) {
    durOut = (uint32_t)line.substring(c1 + 1).toInt();
    gapOut = 20;
  } else {
    durOut = (uint32_t)line.substring(c1 + 1, c2).toInt();
    gapOut = (uint32_t)line.substring(c2 + 1).toInt();
  }

  if (durOut == 0 && gapOut == 0) return false;
  if (durOut > 10000) durOut = 10000;
  if (gapOut > 5000)  gapOut = 5000;
  return true;
}

void scanTxtPlaylist() {
  txtPlaylist.clear();
  hasBootTxt = false;
  bootTxtPath = "";
  if (!sdOK) return;

  int preferredIdx = -1;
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

      if (lower.endsWith(".txt") && !fname.startsWith("/.")) {
        // /boot.txt 專供開機音效使用，不列入日常切歌清單
        if (fname.equalsIgnoreCase("/boot.txt")) {
          hasBootTxt = true;
          bootTxtPath = fname;
        } else {
          if (fname.equalsIgnoreCase("/song.txt")) {
            preferredIdx = (int)txtPlaylist.size();
          }
          txtPlaylist.push_back(fname);
        }
      }
    }
    f.close();
    f = root.openNextFile();
  }
  root.close();

  if (preferredIdx > 0) {
    String songPath = txtPlaylist[preferredIdx];
    txtPlaylist.erase(txtPlaylist.begin() + preferredIdx);
    txtPlaylist.insert(txtPlaylist.begin(), songPath);
  }

  if (hasBootTxt) {
    Serial.printf("[SD] 偵測到開機音效檔：%s（已排除於日常切歌清單外）\n", bootTxtPath.c_str());
  } else {
    Serial.println("[SD] 未偵測到 /boot.txt（開機將使用內建提示音）");
  }

  Serial.printf("[SD] 掃描完成，日常歌單共 %d 首 .txt 譜面：\n", (int)txtPlaylist.size());
  for (size_t i = 0; i < txtPlaylist.size(); i++) {
    Serial.printf("  [%d] %s\n", (int)i + 1, txtPlaylist[i].c_str());
  }
}

void playOneShotTxtFile(const String &path) {
  File bootFile = SD.open(path.c_str());
  if (!bootFile) {
    Serial.printf("[開機] 無法開啟 %s，略過開機音效。\n", path.c_str());
    lockDACMid();
    return;
  }

  Serial.printf("[開機] 播放開機音效檔：%s\n", path.c_str());
  while (bootFile.available()) {
    String line = bootFile.readStringUntil('\n');
    int midiNotes[MAX_CHORD_VOICES] = {0};
    int noteCount = 0;
    int drumMidi = 0;
    uint32_t durMs = 0, gapMs = 0;
    if (!parseCsvChordLine(line, midiNotes, noteCount, drumMidi, durMs, gapMs)) continue;

    if (noteCount <= 0 && drumMidi <= 0) {
      if (!waitSilence(durMs + gapMs, true)) break;
    } else {
      float freqs[MAX_CHORD_VOICES] = {0};
      for (int i = 0; i < noteCount; i++) {
        freqs[i] = midiToFreq(midiNotes[i]);
      }
      if (!playChordSmooth(freqs, noteCount, durMs, true, true, true, drumMidi)) break;
      if (gapMs > 0) {
        if (!waitSilence(gapMs, true)) break;
      }
    }
  }

  bootFile.close();
  lockDACMid();
  Serial.println("[開機] 開機音效播放完畢，進入靜音待命 (DAC=128)。");
}

void runBootFeedback() {
  if (!sdOK) {
    Serial.println("[開機警示] MicroSD 掛載失敗 -> 播放 3 聲低沉警示音");
    playBeepPattern(261.63f, 120, 3, 80);
    return;
  }

  if (hasBootTxt) {
    playOneShotTxtFile(bootTxtPath);
  } else if (!txtPlaylist.empty()) {
    Serial.println("[開機就緒] 找到 .txt 譜面 -> 播放上升就緒提示音");
    playBeepTone(523.25f, 70);
    waitSilence(20, false);
    playBeepTone(783.99f, 70);
  } else {
    Serial.println("[開機提醒] MicroSD 無任何 .txt 譜面 -> 播放 2 聲低沉提示音");
    playBeepPattern(329.63f, 120, 2, 80);
  }

  currentMode = MODE_MUTE;
  lockDACMid();
}

bool openTrack(int idx) {
  closeCurrentSong();
  if (txtPlaylist.empty()) {
    scanTxtPlaylist();
    if (txtPlaylist.empty()) {
      Serial.println("[錯誤] SD 卡根目錄找不到任何可播放的 .txt 譜面檔！");
      playBeepPattern(329.63f, 100, 2, 70);
      return false;
    }
  }

  currentTrackIdx = (idx + (int)txtPlaylist.size()) % (int)txtPlaylist.size();
  String path = txtPlaylist[currentTrackIdx];
  currentSongFile = SD.open(path.c_str());
  if (!currentSongFile) {
    Serial.printf("[錯誤] 無法開啟 %s\n", path.c_str());
    return false;
  }

  Serial.printf("[播放] [%d/%d] %s (Amp=%d/95, Speed=%.2fx, Timbre=%s, Loop=%s, Bass=%s)\n",
                currentTrackIdx + 1, (int)txtPlaylist.size(),
                path.c_str(), dacAmplitude, speedScale,
                musicBoxTimbre ? "BOX" : "SIN",
                loopSingle ? "SINGLE" : "ALL",
                protectBass ? "PROTECT" : "FULL");
  return true;
}

void actionTogglePlayPause() {
  if (currentMode == MODE_LIVE_KEY) {
    currentMode = MODE_MUTE;
    lockDACMid();
    Serial.println("[模式 0] 已透過實體播放鍵退出 21 鍵彈奏並鎖定靜音。");
    return;
  }

  if (currentMode == MODE_TXT_PLAY) {
    closeCurrentSong();
    currentMode = MODE_MUTE;
    lockDACMid();
    Serial.println("[暫停] 已停止播放並鎖定靜音 (DAC=128)。");
  } else {
    currentMode = MODE_TXT_PLAY;
    if (!openTrack(currentTrackIdx)) {
      currentMode = MODE_MUTE;
      lockDACMid();
    }
  }
}

void actionNextTrack() {
  if (txtPlaylist.empty()) scanTxtPlaylist();
  if (!txtPlaylist.empty()) {
    currentMode = MODE_TXT_PLAY;
    openTrack(currentTrackIdx + 1);
  } else {
    Serial.println("[提示] 歌單為空，無法切換下一首。");
    playBeepPattern(329.63f, 100, 2, 70);
  }
}

void actionPrevTrack() {
  if (txtPlaylist.empty()) scanTxtPlaylist();
  if (!txtPlaylist.empty()) {
    currentMode = MODE_TXT_PLAY;
    openTrack(currentTrackIdx - 1);
  } else {
    Serial.println("[提示] 歌單為空，無法切換上一首。");
    playBeepPattern(329.63f, 100, 2, 70);
  }
}

void actionToggleLoopMode(bool withBeep) {
  loopSingle = !loopSingle;
  Serial.printf("[循環] 切換為：%s\n", loopSingle ? "單曲循環 (SINGLE)" : "全部列表循環 (ALL)");
  if (withBeep) {
    if (loopSingle) {
      // 單曲循環：2 聲短提示音 (880Hz, 80ms x 2, 間隔 60ms)
      playBeepPattern(880.0f, 80, 2, 60);
    } else {
      // 全部列表循環：1 聲短提示音 (880Hz, 80ms)
      playBeepPattern(880.0f, 80, 1, 0);
    }
  }
}

void actionToggleTimbre(bool withBeep) {
  musicBoxTimbre = !musicBoxTimbre;
  Serial.printf("[音色] 切換為：%s\n", musicBoxTimbre ? "音樂盒柔音 (BOX)" : "純淨正弦波 (SIN)");
  if (withBeep) {
    if (musicBoxTimbre) {
      // 音樂盒柔音：1 聲低音提示音 (440Hz, 120ms)
      playBeepPattern(440.0f, 120, 1, 0);
    } else {
      // 純淨正弦波：2 聲高音提示音 (1046.5Hz, 90ms x 2, 間隔 60ms)
      playBeepPattern(1046.5f, 90, 2, 60);
    }
  }
}

void stepTxtPlayback() {
  if (!currentSongFile) {
    if (!openTrack(currentTrackIdx)) {
      currentMode = MODE_MUTE;
      lockDACMid();
      return;
    }
  }

  if (!currentSongFile.available()) {
    closeCurrentSong();
    Serial.println("[完成] 本曲播放結束，準備進入下一循環...");
    if (!waitSilence(600, true)) return;
    if (txtPlaylist.empty()) {
      currentMode = MODE_MUTE;
      lockDACMid();
      return;
    }
    if (!loopSingle) {
      currentTrackIdx = (currentTrackIdx + 1) % (int)txtPlaylist.size();
    }
    if (!openTrack(currentTrackIdx)) {
      currentMode = MODE_MUTE;
      lockDACMid();
    }
    return;
  }

  String line = currentSongFile.readStringUntil('\n');
  int midiNotes[MAX_CHORD_VOICES] = {0};
  int noteCount = 0;
  int drumMidi = 0;
  uint32_t durMs = 0, gapMs = 0;
  if (!parseCsvChordLine(line, midiNotes, noteCount, drumMidi, durMs, gapMs)) return;

  uint32_t scaledDur = (uint32_t)max(20.0f, (float)durMs / speedScale);
  uint32_t scaledGap = (uint32_t)((float)gapMs / speedScale);

  if (noteCount <= 0 && drumMidi <= 0) {
    waitSilence(scaledDur + scaledGap, true);
  } else {
    float freqs[MAX_CHORD_VOICES] = {0};
    for (int i = 0; i < noteCount; i++) {
      freqs[i] = midiToFreq(midiNotes[i]);
    }
    if (!playChordSmooth(freqs, noteCount, scaledDur, true, true, true, drumMidi)) return;
    if (scaledGap > 0) {
      waitSilence(scaledGap, true);
    }
  }
}

// ==================== 6. 21 鍵對照、安全自檢與說明選單 ====================
int keyCharToMidi(char c) {
  c = tolower(c);
  switch (c) {
    case 'z': return 48; case 'x': return 50; case 'c': return 52;
    case 'v': return 53; case 'b': return 55; case 'n': return 57; case 'm': return 59;
    case 'a': return 60; case 's': return 62; case 'd': return 64;
    case 'f': return 65; case 'g': return 67; case 'h': return 69; case 'j': return 71;
    case 'q': return 72; case 'w': return 74; case 'e': return 76;
    case 'r': return 77; case 't': return 79; case 'y': return 81; case 'u': return 83;
    default:  return -1;
  }
}

void runGentleSpeakerTest() {
  closeCurrentSong();
  currentMode = MODE_MUTE;
  hasRealSerialCmd();
  Serial.printf("\n[自檢] 開始左右喇叭與立體聲 6 聲部和弦高音清澈自檢 (Amp=%d/95)...\n", dacAmplitude);

  Serial.println("  1/4 左喇叭 (D25 / GPIO 25 -> in L) 440Hz (A4)...");
  if (!playNoteSmooth(440.0f, 700, true, false, true)) return;
  if (!waitSilence(200, true)) return;

  Serial.println("  2/4 右喇叭 (D26 / GPIO 26 -> in R) 523.25Hz (C5)...");
  if (!playNoteSmooth(523.25f, 700, false, true, true)) return;
  if (!waitSilence(200, true)) return;

  Serial.println("  3/4 雙聲道立體聲 4 聲部和弦＋大鼓脈衝 (C4+E4+G4+C5+D:36)...");
  const float chord[] = {261.63f, 329.63f, 392.00f, 523.25f};
  if (!playChordSmooth(chord, 4, 900, true, true, true, 36)) return;
  if (!waitSilence(200, true)) return;

  Serial.println("  4/4 高音清澈度測試 (C6 -> C7 -> C8，含線性內插與高音柔化)...");
  if (!playNoteSmooth(1046.50f, 350, true, true, true)) return;
  if (!waitSilence(70, true)) return;
  if (!playNoteSmooth(2093.00f, 350, true, true, true)) return;
  if (!waitSilence(70, true)) return;
  if (!playNoteSmooth(4186.01f, 400, true, true, true)) return;

  lockDACMid();
  Serial.println("[自檢] 測試結束，已回到待機靜音 (DAC=128)。");
}

void printHelpMenu() {
  Serial.println("\n========= Universe Rhythm v4.3.1 無螢幕四鍵高音清澈強化版 速查 =========");
  Serial.println("  [實體按鈕 1] D27 (GPIO 27) : 上一首 .txt 譜面");
  Serial.println("  [實體按鈕 2] D33 (GPIO 33) : 播放 / 暫停 (或退出 21 鍵彈奏)");
  Serial.println("  [實體按鈕 3] TX2 (GPIO 17) : 下一首 .txt 譜面");
  Serial.println("  [實體按鈕 4] RX2 (GPIO 16) : 短按 (<1s) 切循環 [1聲=全部 / 2聲=單曲]");
  Serial.println("                               長按 (>=1s) 切音色 [1低=音樂盒 / 2高=正弦波]");
  Serial.println("  -----------------------------------------------------------------------");
  Serial.println("  [序列埠 115200] '0'     : 靜音鎖定 (DAC=128)");
  Serial.println("                  't'     : 左右喇叭與和弦＋鼓點＋C6~C8 高音清澈自檢");
  Serial.println("                  '2'/'p' : 播放 / 暫停 .txt 譜面 (支援 6 聲部＋D: 鼓點)");
  Serial.println("                  'n'/'b' : 下一首 / 上一首");
  Serial.println("                  'l'     : 列出 MicroSD .txt 歌單 (含 /boot.txt 狀態)");
  Serial.println("                  '+'/'-' : 調整數位振幅 (8 ~ 95，預設 42，軟限幅防削波)");
  Serial.println("                  '['/']' : 調整播放速度 (0.50x ~ 2.00x)");
  Serial.println("                  'w'     : 切換音色 (音樂盒柔音 / 純淨正弦波)");
  Serial.println("                  'r'     : 切換循環模式 (全部連播 / 單曲循環)");
  Serial.println("                  'f'     : 切換完整原 MIDI 音域 (預設) / 低頻護盆 (<MIDI 48)");
  Serial.println("                  '3'     : 21 鍵即時彈奏 ('<'/'>'/'=' 移調，'0' 或按鈕 2 退出)");
  Serial.println("                  'h'/'?' : 顯示本說明");
  Serial.println("=========================================================================\n");
}

// ==================== 7. 處理實體四鍵與序列埠指令 ====================
void handleButtonEvents() {
  pollButtons();
  if (pendingBtnEvent == BTN_NONE) return;

  BtnEvent ev = pendingBtnEvent;
  pendingBtnEvent = BTN_NONE;

  switch (ev) {
    case BTN_PREV:
      Serial.println("[實體鍵 1] 按下「上一首」(D27 / GPIO 27)");
      actionPrevTrack();
      break;
    case BTN_PLAY:
      Serial.println("[實體鍵 2] 按下「播放 / 暫停」(D33 / GPIO 33)");
      actionTogglePlayPause();
      break;
    case BTN_NEXT:
      Serial.println("[實體鍵 3] 按下「下一首」(TX2 / GPIO 17)");
      actionNextTrack();
      break;
    case BTN_FUNC_SHORT:
      Serial.println("[實體鍵 4] 短按「切換循環模式」(RX2 / GPIO 16)");
      actionToggleLoopMode(true);
      break;
    case BTN_FUNC_LONG:
      Serial.println("[實體鍵 4] 長按「切換合成音色」(RX2 / GPIO 16)");
      actionToggleTimbre(true);
      break;
    default:
      break;
  }
}

void handleSerialCommands() {
  while (hasRealSerialCmd()) {
    char c = Serial.read();

    if (currentMode == MODE_LIVE_KEY) {
      if (c == '0') {
        currentMode = MODE_MUTE;
        lockDACMid();
        Serial.println("[模式 0] 已退出 21 鍵彈奏並鎖定靜音 (DAC=128)。");
        return;
      }
      if (c == '<' || c == ',') {
        liveOctaveShift = constrain(liveOctaveShift - 1, -2, 2);
        Serial.printf("[模式 3] 八度移調：%+d\n", liveOctaveShift);
        continue;
      }
      if (c == '>' || c == '.') {
        liveOctaveShift = constrain(liveOctaveShift + 1, -2, 2);
        Serial.printf("[模式 3] 八度移調：%+d\n", liveOctaveShift);
        continue;
      }
      if (c == '=') {
        liveOctaveShift = 0;
        Serial.println("[模式 3] 八度移調已歸零 (0)");
        continue;
      }
      if (c == ' ') {
        waitSilence(180, false);
        continue;
      }
      int midi = keyCharToMidi(c);
      if (midi > 0) {
        int shifted = constrain(midi + liveOctaveShift * 12, 21, 108);
        Serial.printf("  彈奏 '%c' -> MIDI %d (OCT %+d)\n", c, shifted, liveOctaveShift);
        playNoteSmooth(midiToFreq(shifted), 300, true, true, false);
        waitSilence(40, false);
      }
      continue;
    }

    switch (c) {
      case '0':
        closeCurrentSong();
        currentMode = MODE_MUTE;
        lockDACMid();
        Serial.println("[模式 0] 靜音鎖定 (DAC=128)。");
        break;
      case '2':
      case 'p':
      case 'P':
        actionTogglePlayPause();
        break;
      case 'n':
      case 'N':
        actionNextTrack();
        break;
      case 'b':
      case 'B':
        actionPrevTrack();
        break;
      case 'l':
      case 'L':
        scanTxtPlaylist();
        break;
      case '+':
      case '=':
        dacAmplitude = constrain(dacAmplitude + 4, 8, 95);
        Serial.printf("[音量] 數位振幅 = %d / 95 (建議搭配調整 PAM8403 旋鈕)\n", dacAmplitude);
        break;
      case '-':
      case '_':
        dacAmplitude = constrain(dacAmplitude - 4, 8, 95);
        Serial.printf("[音量] 數位振幅 = %d / 95\n", dacAmplitude);
        break;
      case ']':
        speedScale = constrain(speedScale + 0.10f, 0.50f, 2.00f);
        Serial.printf("[速度] 播放倍率 = %.2fx\n", speedScale);
        break;
      case '[':
        speedScale = constrain(speedScale - 0.10f, 0.50f, 2.00f);
        Serial.printf("[速度] 播放倍率 = %.2fx\n", speedScale);
        break;
      case 'w':
      case 'W':
        actionToggleTimbre(false);
        break;
      case 'r':
      case 'R':
        actionToggleLoopMode(false);
        break;
      case 'f':
      case 'F':
        protectBass = !protectBass;
        Serial.printf("[低頻] 切換為：%s\n", protectBass ? "低頻護盆保護 (<MIDI 48 升八度)" : "完整原 MIDI 音域 (預設)");
        break;
      case 't':
      case 'T':
        runGentleSpeakerTest();
        break;
      case '3':
        closeCurrentSong();
        currentMode = MODE_LIVE_KEY;
        lockDACMid();
        Serial.println("[模式 3] 進入 21 鍵即時彈奏（'<'/'>'/'=' 八度移調，輸入 '0' 或按實體播放鍵退出）。");
        break;
      case 'h':
      case 'H':
      case '?':
        printHelpMenu();
        break;
    }
  }
}

// ==================== 8. 初始化與主迴圈 ====================
void setup() {
  // 第一時間關閉無線射頻降低底噪
  WiFi.disconnect(true);
  WiFi.mode(WIFI_OFF);
  btStop();

  initSineLUT();

  // 初始化四顆實體按鈕（內建上拉電阻）
  pinMode(BTN_PREV_PIN, INPUT_PULLUP);
  pinMode(BTN_PLAY_PIN, INPUT_PULLUP);
  pinMode(BTN_NEXT_PIN, INPUT_PULLUP);
  pinMode(BTN_FUNC_PIN, INPUT_PULLUP);

  // 開機 DAC 軟啟動斜坡 (0 -> 128)，防止喇叭突發爆音
  softRampDAC(0, DAC_MID);

  Serial.begin(115200);
  delay(400);
  Serial.println("\n=====================================================================");
  Serial.println("  Universe Rhythm — ESP32 + PAM8403 (v4.3.1 無螢幕四鍵高音清澈版)");
  Serial.println("=====================================================================");

  SPI.begin(SPI_SCK_PIN, SPI_MISO_PIN, SPI_MOSI_PIN, SD_CS_PIN);
  if (SD.begin(SD_CS_PIN, SPI, 4000000)) {
    sdOK = true;
    Serial.println("[OK] MicroSD 掛載成功！");
    scanTxtPlaylist();
  } else {
    sdOK = false;
    Serial.println("[警告] MicroSD 掛載失敗！請檢查 CS=5/18/19/23 與 VIN 5V 供電");
  }

  printHelpMenu();

  // 執行開機提示音或 /boot.txt，結束後自動鎖定 DAC=128 靜音待命
  runBootFeedback();
}

void loop() {
  handleButtonEvents();
  handleSerialCommands();

  if (currentMode == MODE_TXT_PLAY) {
    stepTxtPlayback();
  } else {
    delay(10);
  }
}