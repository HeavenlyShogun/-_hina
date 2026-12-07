export const AUDIO_SOURCE_CATEGORIES = [
  { id: 'all', label: '全部音源 All' },
  { id: 'wav-sample', label: 'WAV 原聲採樣' },
  { id: 'gm-soundfont', label: 'GM SoundFont' },
  { id: 'synthesized', label: 'Web Audio 合成' },
];

export const AUDIO_ENGINE_MODES = [
  {
    id: 'auto',
    label: '智慧混合 Auto',
    description: '優先載入 WAV / GM 採樣，未就緒時無縫降級合成器',
  },
  {
    id: 'sampled',
    label: '採樣音源 Sampled',
    description: '強制使用 Tone.Sampler 與 FluidR3 GM 真實樂器採樣',
  },
  {
    id: 'synthesized',
    label: '純合成 Synth',
    description: '零延遲 Web Audio / PolySynth 合成音色，不消耗網路頻寬',
  },
];

export const AVAILABLE_INSTRUMENTS = {
  'midi-original': {
    id: 'midi-original',
    label: 'MIDI Original',
    type: 'sampled',
    sourceCategory: 'midi-original',
    sourceLabel: 'MIDI 原始音色映射',
    defaultTestNote: 'C4',
    icon: 'music',
    selectable: false,
    description: 'Use the original MIDI instrument where available',
  },
  piano: {
    id: 'piano',
    label: 'Piano / 鋼琴',
    type: 'sampled',
    sourceCategory: 'wav-sample',
    sourceLabel: 'WAV 原聲採樣',
    defaultTestNote: 'C4',
    icon: 'piano',
    description: 'Tone.Sampler WAV grand piano samples',
  },
  'bright-acoustic-piano': {
    id: 'bright-acoustic-piano',
    label: 'Bright Piano',
    type: 'sampled',
    sourceCategory: 'gm-soundfont',
    sourceLabel: 'FluidR3 GM 音源',
    defaultTestNote: 'C4',
    icon: 'piano',
    selectable: false,
    description: 'FluidR3 bright acoustic piano SoundFont',
  },
  'electric-guitar-clean': {
    id: 'electric-guitar-clean',
    label: 'Guitar / 吉他',
    type: 'sampled',
    sourceCategory: 'wav-sample',
    sourceLabel: 'WAV 原聲採樣',
    defaultTestNote: 'G3',
    icon: 'guitar',
    description: 'Tone.Sampler WAV acoustic guitar samples',
  },
  bass: {
    id: 'bass',
    label: 'Bass / 貝斯',
    type: 'sampled',
    sourceCategory: 'gm-soundfont',
    sourceLabel: 'FluidR3 GM 音源',
    defaultTestNote: 'E2',
    icon: 'music',
    description: 'GM electric bass finger SoundFont samples',
  },
  drums: {
    id: 'drums',
    label: 'Drums / 架子鼓',
    type: 'sampled',
    sourceCategory: 'wav-sample',
    sourceLabel: 'WAV 鼓組採樣',
    defaultTestNote: 'C2',
    icon: 'drum',
    description: 'Acoustic drum SoundFont samples',
  },
  'orchestral-harp': {
    id: 'orchestral-harp',
    label: 'Harp / 豎琴',
    type: 'sampled',
    sourceCategory: 'wav-sample',
    sourceLabel: 'WAV 原聲採樣',
    defaultTestNote: 'C4',
    icon: 'music',
    description: 'Tone.Sampler WAV harp samples',
  },
  'concert-flute': {
    id: 'concert-flute',
    label: 'Flute / 長笛',
    type: 'sampled',
    sourceCategory: 'wav-sample',
    sourceLabel: 'WAV 原聲採樣',
    defaultTestNote: 'C5',
    icon: 'waves',
    description: 'Tone.Sampler WAV flute samples',
  },
  'acoustic-drums': {
    id: 'acoustic-drums',
    label: 'Drums',
    type: 'sampled',
    sourceCategory: 'wav-sample',
    sourceLabel: 'WAV 鼓組採樣',
    defaultTestNote: 'C2',
    icon: 'drum',
    selectable: false,
    description: 'Tone.Sampler WAV acoustic drum samples',
  },
  'tongue-drum': {
    id: 'tongue-drum',
    label: 'Tongue Drum / 空靈鼓',
    type: 'sampled',
    sourceCategory: 'gm-soundfont',
    sourceLabel: 'FluidR3 GM 音源',
    defaultTestNote: 'G4',
    icon: 'drum',
    description: 'Real steel tongue drum SoundFont samples',
  },
  violin: {
    id: 'violin',
    label: 'Violin / 小提琴',
    type: 'sampled',
    sourceCategory: 'gm-soundfont',
    sourceLabel: 'FluidR3 GM 音源',
    defaultTestNote: 'A4',
    icon: 'music',
    description: 'GM violin SoundFont samples',
  },
  'electric-guitar': {
    id: 'electric-guitar',
    label: 'Electric Guitar / 電吉他',
    type: 'sampled',
    sourceCategory: 'gm-soundfont',
    sourceLabel: 'FluidR3 GM 音源',
    defaultTestNote: 'E3',
    icon: 'guitar',
    description: 'GM electric guitar clean SoundFont samples',
  },
  glockenspiel: {
    id: 'glockenspiel',
    label: 'Glockenspiel / 鋼片琴',
    type: 'sampled',
    sourceCategory: 'gm-soundfont',
    sourceLabel: 'FluidR3 GM 音源',
    defaultTestNote: 'C5',
    icon: 'music',
    description: 'GM glockenspiel SoundFont samples',
  },
  'tongue-drum-electronic': {
    id: 'tongue-drum-electronic',
    label: 'Electronic Drum',
    type: 'synthesized',
    sourceCategory: 'synthesized',
    sourceLabel: 'Tone.PolySynth 合成',
    defaultTestNote: 'G4',
    icon: 'audio-lines',
    description: 'Synthesized tongue drum layer',
  },
  'retro-saw-synth': {
    id: 'retro-saw-synth',
    label: 'Synth Lead',
    type: 'synthesized',
    sourceCategory: 'synthesized',
    sourceLabel: 'Tone.PolySynth 合成',
    defaultTestNote: 'C4',
    icon: 'waves',
    description: 'Bright electronic lead with a lowpass envelope',
  },
  'cozy-triangle-lead': {
    id: 'cozy-triangle-lead',
    label: 'Soft Lead',
    type: 'synthesized',
    sourceCategory: 'synthesized',
    sourceLabel: 'Tone.PolySynth 合成',
    defaultTestNote: 'C4',
    icon: 'audio-lines',
    description: 'Warm electronic lead with soft attack and release',
  },
  'breath-flute': {
    id: 'breath-flute',
    label: 'Breath Flute',
    type: 'synthesized',
    sourceCategory: 'synthesized',
    sourceLabel: 'Web Audio 氣音合成',
    defaultTestNote: 'C5',
    icon: 'waves',
    description: 'Soft sine flute with slow breath noise',
  },
};

export const SUPPORTED_TONES = Object.keys(AVAILABLE_INSTRUMENTS);

export function getInstrumentDefinition(id) {
  return AVAILABLE_INSTRUMENTS[id] ?? null;
}

export function listAvailableInstruments(category = 'all') {
  return Object.values(AVAILABLE_INSTRUMENTS).filter((instrument) => {
    if (instrument.selectable === false) return false;
    if (!category || category === 'all') return true;
    return instrument.sourceCategory === category;
  });
}
