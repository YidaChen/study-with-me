// 計時與每日統計的核心邏輯，不碰畫面，方便單獨測試。
// 一律用實際經過的時間計算，所以分頁在背景被降速也不會走慢

const DAY = 86400000;
export const LIMITS = { min: 1, max: 180 };
const GAP = 10 * 60000; // 正計時中斷超過這個時間，視為電腦睡眠或關閉，不計入

export const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const nextMidnight = (t) => { const d = new Date(t); d.setHours(24, 0, 0, 0); return d.getTime(); };

// 每日紀錄：{ '2026-12-27': { ms: 專注毫秒, done: 完成的番茄鐘數 } }
export class DailyLog {
  constructor(storage, key = 'study-with-me:log') { this.storage = storage; this.key = key; this.pending = {}; }

  read() { try { return JSON.parse(this.storage.getItem(this.key)) || {}; } catch { return {}; } }

  add(day, ms, done = 0) { const p = (this.pending[day] ??= { ms: 0, done: 0 }); p.ms += ms; p.done += done; }

  // 一段時間跨過午夜時，分別記到兩天
  addSpan(from, to) { while (from < to) { const end = Math.min(to, nextMidnight(from)); this.add(dayKey(from), end - from); from = end; } }

  get(day) { const a = this.read()[day], b = this.pending[day]; return { ms: (a?.ms || 0) + (b?.ms || 0), done: (a?.done || 0) + (b?.done || 0) }; }

  // 先讀最新內容再累加，同時開兩個分頁也不會互相蓋掉
  flush() {
    if (!Object.keys(this.pending).length) return;
    const all = this.read();
    for (const [day, p] of Object.entries(this.pending)) all[day] = { ms: Math.round((all[day]?.ms || 0) + p.ms), done: (all[day]?.done || 0) + p.done };
    try { this.storage.setItem(this.key, JSON.stringify(all)); this.pending = {}; } catch { /* 無法儲存時先留在記憶體 */ }
  }

  // 以 end 那天為最後一天，往前共 n 天
  range(end, n) { const d = new Date(end); d.setHours(12, 0, 0, 0); return Array.from({ length: n }, (_, i) => { const t = new Date(d); t.setDate(d.getDate() - (n - 1 - i)); const key = dayKey(t); return { key, date: t, ...this.get(key) }; }); }
}

export class FocusTimer {
  constructor({ storage, now = () => Date.now(), onDone = () => {}, onSuspend = () => {} }) {
    Object.assign(this, { storage, now, onDone, onSuspend }); this.log = new DailyLog(storage);
    const s = this.load(); const minutes = this.clampMinutes(s.minutes ?? 25);
    // 兩種模式各自保留進度，切換時不會遺失
    this.s = { mode: s.mode === 'stopwatch' ? 'stopwatch' : 'pomodoro', minutes, sound: s.sound ?? true, notify: s.notify ?? false, hidden: s.hidden ?? false, round: s.round > 0 ? s.round : minutes * 60000, elapsed: { pomodoro: Math.max(0, s.elapsed?.pomodoro || 0), stopwatch: Math.max(0, s.elapsed?.stopwatch || 0) } };
    if (this.s.elapsed.pomodoro >= this.s.round) this.s.elapsed.pomodoro = 0;
    if (!this.s.elapsed.pomodoro) this.s.round = minutes * 60000;
    this.running = false; this.done = false; this.last = 0; this.saved = 0;
  }

  load() { try { return JSON.parse(this.storage.getItem('study-with-me:timer')) || {}; } catch { return {}; } }
  save() { this.log.flush(); try { this.storage.setItem('study-with-me:timer', JSON.stringify(this.s)); } catch { /* 無痕模式可能無法儲存 */ } }
  clampMinutes(m) { return Math.min(LIMITS.max, Math.max(LIMITS.min, Math.round(Number(m)) || 25)); }

  get mode() { return this.s.mode; }
  get elapsed() { return this.s.elapsed[this.s.mode]; }
  get started() { return this.elapsed > 0; }
  get inRound() { return !this.done && (this.s.elapsed.pomodoro > 0 || (this.running && this.mode === 'pomodoro')); }
  get remaining() { return Math.max(0, this.s.round - this.s.elapsed.pomodoro); }
  // 圓環：番茄鐘是剩餘比例；正計時每小時繞一圈
  get ring() { return this.mode === 'pomodoro' ? this.remaining / this.s.round : (this.elapsed % 3600000) / 3600000; }
  get today() { return this.log.get(dayKey(this.now())); }

  start() {
    if (this.running) return;
    if (this.done) this.reset();
    if (this.mode === 'pomodoro' && !this.started) this.s.round = this.s.minutes * 60000;
    this.running = true; this.last = this.now(); this.save();
  }
  pause() { if (!this.running) return; this.tick(); this.running = false; this.save(); }
  toggle() { this.running ? this.pause() : this.start(); }
  reset() { this.pause(); this.done = false; this.s.elapsed[this.mode] = 0; this.s.round = this.s.minutes * 60000; this.save(); } // 已專注的時間仍保留在統計
  setMode(mode) { if (mode === this.mode) return; this.pause(); if (this.done) this.reset(); this.s.mode = mode; this.save(); }
  // 進行到一半時改長度，下一個番茄鐘才套用
  setMinutes(m) { this.s.minutes = this.clampMinutes(m); if (!this.inRound) { this.done = false; this.s.elapsed.pomodoro = 0; this.s.round = this.s.minutes * 60000; } this.save(); return this.s.minutes; }

  tick() {
    if (!this.running) return;
    const t = this.now(), from = this.last; let d = t - from; this.last = t; if (d <= 0) return;
    if (this.mode === 'stopwatch') {
      if (d > GAP) { this.running = false; this.save(); this.onSuspend(); return; }
      this.s.elapsed.stopwatch += d; this.log.addSpan(from, from + d);
    } else {
      d = Math.min(d, this.remaining); this.s.elapsed.pomodoro += d; this.log.addSpan(from, from + d);
      if (this.remaining <= 0) { this.log.add(dayKey(from + d), 0, 1); this.running = false; this.done = true; this.save(); this.onDone(); return; }
    }
    if (t - this.saved > 5000 || t < this.saved) { this.saved = t; this.save(); }
  }
}

const pad = (n) => String(n).padStart(2, '0');
export function formatClock(ms, up) {
  const s = up ? Math.floor(ms / 1000) : Math.ceil(ms / 1000);
  return up && s >= 3600 ? `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}` : `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
}
// 滿 1 小時用小數小時（6.5 小時），不足 1 小時才用分
export function formatTotal(ms) { const m = Math.floor(ms / 60000); return m < 60 ? `${m} 分` : `${Number((ms / 3600000).toFixed(1))} 小時`; }
export { DAY };
