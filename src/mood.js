// 三個時段的光線設定，以及依現在時間挑選時段的規則
export const MOODS = {
  day: {
    sunDir: [-2.35, 2.25, -3.0], sun: ['#ffe2bb', 4.3], fill: ['#fff4ea', 1.9], hdr: .30, env: 1.2, curtain: ['#e8c592', .20], exposure: 1.08, dust: 1, gloss: 1,
    sky: { top: [.17, .43, .80], mid: [.39, .62, .87], low: [.62, .80, .93], lit: [1.16, 1.13, 1.08], shade: [.64, .74, .87], glow: [0, 0, 0], gain: 1.12, night: 0 },
    city: { haze: '#c3d8ea', sun: ['#fff0d8', 4.2], hemi: ['#cfe3f7', '#a08c7c', 2.3], windows: 0 },
  },
  dusk: {
    sunDir: [-2.6, 1.30, -3.0], sun: ['#ff8a3c', 6.4], fill: ['#ffd2ac', 1.25], hdr: .08, env: 1.1, curtain: ['#e58a42', .17], exposure: 1.08, dust: 1.2, gloss: .8,
    sky: { top: [.16, .17, .38], mid: [.62, .27, .25], low: [1.05, .45, .13], lit: [1.05, .43, .20], shade: [.27, .16, .26], glow: [1.5, .62, .14], gain: .80, night: .12 },
    city: { haze: '#b8663f', sun: ['#ff8a45', 2.4], hemi: ['#8a6a86', '#5a4040', .85], windows: 1.5 },
  },
  night: {
    sunDir: [-1.9, 2.5, -3.0], sun: ['#8fa8e8', .55], fill: ['#ffcf96', 2.35], hdr: .02, env: 1.35, curtain: ['#c98a55', .03], exposure: 1.12, dust: .12, gloss: .14,
    sky: { top: [.010, .020, .070], mid: [.022, .040, .115], low: [.060, .078, .165], lit: [.120, .145, .235], shade: [.040, .054, .115], glow: [0, 0, 0], gain: 1.0, night: 1 },
    city: { haze: '#1b2442', sun: ['#8ea6e6', .35], hemi: ['#3a4a78', '#4a3524', .40], windows: 2.6 },
  },
};

const KEY = 'study-with-me:mood';
export const MOOD_CHOICES = [['auto', '自動'], ['day', '白天'], ['dusk', '黃昏'], ['night', '夜晚']];
export const getChoice = () => { try { const v = localStorage.getItem(KEY); return MOOD_CHOICES.some(([k]) => k === v) ? v : 'auto'; } catch { return 'auto'; } };
export const setChoice = (v) => { try { localStorage.setItem(KEY, v); } catch { /* 無痕模式可能無法儲存 */ } dispatchEvent(new CustomEvent('mood:change')); };

// 06:00–16:30 白天、16:30–18:30 黃昏，其餘夜晚
export function moodAt(date) { const h = date.getHours() + date.getMinutes() / 60; return h >= 6 && h < 16.5 ? 'day' : h >= 16.5 && h < 18.5 ? 'dusk' : 'night'; }
export const currentMood = (date = new Date()) => { const c = getChoice(); return c === 'auto' ? moodAt(date) : c; };
