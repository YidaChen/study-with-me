import { FocusTimer, dayKey, formatClock, formatTotal, LIMITS } from './timer.js';
import { MOOD_CHOICES, getChoice, setChoice } from './mood.js';
import { SCENES, getScene, showScene, activeScene } from './scene.js';

const R = 188, LEN = 2 * Math.PI * R, NAME = '陪你讀書';
const host = document.createElement('div'); host.id = 'focus-ui';
host.innerHTML = `
  <section id="focus" aria-label="番茄鐘">
    <div class="dial">
      <svg viewBox="0 0 400 400" aria-hidden="true"><circle class="disc" cx="200" cy="200" r="${R}"/><circle class="track" cx="200" cy="200" r="${R}"/><circle class="ring" cx="200" cy="200" r="${R}" stroke-dasharray="${LEN}"/></svg>
      <div class="face">
        <div class="modes quiet" role="group" aria-label="計時方式"><button type="button" data-mode="pomodoro">番茄鐘</button><button type="button" data-mode="stopwatch">正計時</button></div>
        <div class="big" role="timer"></div>
        <p class="sub clock"></p>
        <p class="sub today"></p>
        <div class="actions quiet"><button type="button" class="primary" data-act="toggle"></button><button type="button" data-act="reset">重設</button></div>
      </div>
    </div>
    <div class="tools quiet"><button type="button" data-act="settings">設定</button><button type="button" data-act="stats">統計</button><button type="button" data-act="hide">隱藏</button></div>
  </section>
  <button type="button" id="reveal">顯示番茄鐘</button>

  <dialog id="settings" aria-labelledby="settings-title">
    <h2 id="settings-title">設定</h2>
    <div class="row" style="margin-top:0"><label for="minutes">番茄鐘長度（分鐘）</label>
      <div class="stepper"><button type="button" data-step="-5" aria-label="減少 5 分鐘">−</button><input id="minutes" type="number" inputmode="numeric" min="${LIMITS.min}" max="${LIMITS.max}" step="1"><button type="button" data-step="5" aria-label="增加 5 分鐘">+</button></div></div>
    <div class="presets">${[25, 45, 50, 60].map((m) => `<button type="button" data-min="${m}">${m} 分</button>`).join('')}</div>
    <p class="note" id="later" hidden>這一輪已經開始，新的長度會從下一個番茄鐘套用。</p>
    <div class="row"><label for="sound">完成時播放提示音</label><input id="sound" type="checkbox"></div>
    <div class="row"><label for="notify">完成時跳出桌面通知</label><input id="notify" type="checkbox"></div>
    <p class="note" id="notify-note" hidden></p>
    <div class="row"><span id="scene-label">畫面</span><div class="seg" role="group" aria-labelledby="scene-label">${SCENES.map(([k, n]) => `<button type="button" data-scene="${k}">${n}</button>`).join('')}</div></div>
    <p class="note" id="scene-note" role="status" hidden></p>
    <div class="row"><span id="mood-label">時段</span><div class="seg" role="group" aria-labelledby="mood-label">${MOOD_CHOICES.map(([k, n]) => `<button type="button" data-mood="${k}">${n}</button>`).join('')}</div></div>
    <p class="note">快捷鍵：空白鍵開始或暫停，H 隱藏或顯示。</p>
    <div class="end"><button type="button" class="primary" data-close autofocus>關閉</button></div>
  </dialog>

  <dialog id="stats" aria-labelledby="stats-title">
    <h2 id="stats-title">今日專注</h2>
    <p class="total"></p><p class="note count" style="margin-top:2px"></p>
    <div class="week"><button type="button" data-week="-1" aria-label="前 7 天">‹</button><span></span><button type="button" data-week="1" aria-label="後 7 天">›</button></div>
    <table><caption hidden>每日專注時長</caption><tbody></tbody></table>
    <p class="note sum"></p>
    <p class="note">紀錄只存在這個瀏覽器，清除網站資料就會消失。</p>
    <div class="end"><button type="button" class="primary" data-close autofocus>關閉</button></div>
  </dialog>`;
document.body.append(host);
const $ = (s) => host.querySelector(s), $$ = (s) => [...host.querySelectorAll(s)];
const ui = { box: $('#focus'), dial: $('.dial'), ring: $('.ring'), big: $('.big'), clock: $('.clock'), today: $('.sub.today'), toggle: $('[data-act="toggle"]'), reset: $('[data-act="reset"]'), reveal: $('#reveal'), settings: $('#settings'), stats: $('#stats'), minutes: $('#minutes'), sound: $('#sound'), notify: $('#notify'), notifyNote: $('#notify-note') };

// ---- 提示音：三個柔和的鐘聲，直接合成，不需要音檔 -------------------------------------
let audio = null;
const unlock = () => { try { audio ??= new AudioContext(); if (audio.state === 'suspended') audio.resume(); } catch { audio = null; } };
function chime() {
  if (!audio) return;
  [[0, 659.25], [.38, 783.99], [.76, 1046.5]].forEach(([at, f]) => [[1, .16], [2.01, .05], [3.02, .02]].forEach(([k, v]) => {
    const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + at + .03; o.frequency.value = f * k;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + .012); g.gain.exponentialRampToValueAtTime(.0004, t + 1.9 / k + .4); o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 2.6);
  }));
}

// ---- 桌面通知：只在你沒有看著這個視窗時跳出 -------------------------------------------
const canNotify = 'Notification' in window;
function notifyDone() {
  if (!timer.s.notify || !canNotify || Notification.permission !== 'granted' || (!document.hidden && document.hasFocus())) return;
  try { const n = new Notification('番茄鐘完成', { body: `專注了 ${formatTotal(timer.s.round)}，休息一下吧`, tag: 'study-with-me', silent: timer.s.sound }); n.onclick = () => { window.focus(); n.close(); }; } catch { /* 部分手機瀏覽器不支援 */ }
}
async function setNotify(on) {
  let note = '';
  if (on && !canNotify) { on = false; note = '這個瀏覽器不支援桌面通知。'; }
  else if (on && Notification.permission !== 'granted' && (await Notification.requestPermission()) !== 'granted') { on = false; note = '瀏覽器目前封鎖這個網站的通知，請在網址列左側的網站權限中改為允許。'; }
  timer.s.notify = on; timer.save(); ui.notify.checked = on; ui.notifyNote.textContent = note; ui.notifyNote.hidden = !note;
}

let message = '', weekOffset = 0;
export const timer = new FocusTimer({
  storage: localStorage,
  onDone() { if (timer.s.sound) chime(); notifyDone(); dispatchEvent(new CustomEvent('focus:done')); hold(); awake(); },
  onSuspend() { message = '電腦休眠過，已暫停'; hold(); awake(); },
});

// 計時中持有鎖，瀏覽器比較不會凍結背景分頁
let release = null;
function hold() {
  if (timer.running && !release) navigator.locks?.request('study-with-me:running', { mode: 'shared' }, () => new Promise((r) => { release = r; })).catch(() => {});
  else if (!timer.running && release) { release(); release = null; }
}

let resting = null; export const isResting = () => !!resting;
const set = (el, text) => { if (el.textContent !== text) el.textContent = text; };
const clockText = { format: (d) => `${d.getHours() < 12 ? '上午' : '下午'} ${String(d.getHours() % 12 || 12).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` };
function render() {
  const up = timer.mode === 'stopwatch', text = formatClock(up ? timer.elapsed : timer.remaining, up);
  set(ui.big, text); ui.big.classList.toggle('long', text.length > 6);
  ui.ring.style.strokeDashoffset = (LEN * (1 - (timer.done ? 1 : timer.ring))).toFixed(1); ui.dial.classList.toggle('done', timer.done);
  set(ui.clock, timer.done ? '完成了，休息一下吧' : message || clockText.format(new Date())); set(ui.today, `今日 ${formatTotal(timer.today.ms)}`);
  set(ui.toggle, timer.running ? '暫停' : timer.done ? '再來一個' : timer.started ? '繼續' : '開始'); ui.reset.hidden = !timer.started || timer.done;
  $$('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === timer.mode)));
  ui.box.hidden = timer.s.hidden; ui.reveal.hidden = !timer.s.hidden;
  // 告訴房間裡的她現在該專注還是休息：完成或暫停時休息，還沒開始時照常讀書
  const rest = !timer.running && timer.started; if (rest !== resting) { resting = rest; dispatchEvent(new CustomEvent('focus:rest', { detail: rest })); }
  const title = timer.done ? `完成！${NAME}` : timer.running ? `${text}｜${NAME}` : NAME; if (document.title !== title) document.title = title;
}

// ---- 操作 -------------------------------------------------------------------
// 計時中且滑鼠沒動時，只留下圓環與時間
let calmTimer = 0;
function awake() {
  host.classList.remove('calm'); ui.reveal.classList.add('show'); clearTimeout(calmTimer);
  calmTimer = setTimeout(() => { ui.reveal.classList.remove('show'); if (timer.running) host.classList.add('calm'); }, 3500);
}
addEventListener('pointermove', awake); addEventListener('pointerdown', awake);

const act = {
  toggle() { message = ''; unlock(); timer.toggle(); hold(); awake(); },
  reset() { message = ''; timer.reset(); hold(); },
  hide() { timer.s.hidden = !timer.s.hidden; timer.save(); awake(); },
  settings() { syncSettings(); ui.settings.showModal(); },
  stats() { weekOffset = 0; renderStats(); ui.stats.showModal(); },
};
host.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (e.target.tagName === 'DIALOG') return e.target.close(); if (!b) return;
  const d = b.dataset;
  if (d.act) act[d.act](); else if (d.mode) { message = ''; timer.setMode(d.mode); hold(); }
  else if (b === ui.reveal) act.hide(); else if ('close' in d) b.closest('dialog').close();
  else if (d.min) { timer.setMinutes(d.min); syncSettings(); } else if (d.step) { const m = timer.s.minutes, s = Number(d.step); timer.setMinutes(s > 0 ? Math.floor(m / 5) * 5 + 5 : Math.ceil(m / 5) * 5 - 5 || 1); syncSettings(); }
  else if (d.scene) { showScene(d.scene); } else if (d.mood) { setChoice(d.mood); syncSettings(); } else if (d.week) { weekOffset += Number(d.week); renderStats(); }
  if (e.detail && b.closest('#focus')) b.blur(); // 用滑鼠點完就放掉焦點，空白鍵才會是開始或暫停
  render();
});
addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.altKey || e.metaKey || e.repeat || host.querySelector('dialog[open]')) return;
  if (e.key.toLowerCase() === 'h') { document.activeElement?.blur(); act.hide(); render(); }
  else if (e.code === 'Space' && !e.target.closest?.('button, input')) { e.preventDefault(); act.toggle(); render(); }
});

// 切換畫面時顯示進度：第一次切到 3D 要下載模型，會等比較久
let sceneShown = getScene();
function syncScene(name) { sceneShown = name; $$('[data-scene]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.scene === name))); }
addEventListener('scene:state', ({ detail: { state, name } }) => {
  const note = $('#scene-note'), label = SCENES.find(([k]) => k === name)[1];
  if (state === 'loading') syncScene(name); if (state === 'error') syncScene(activeScene());
  note.textContent = state === 'loading' ? `正在載入${label}…` : state === 'error' ? `${label}載入失敗，請檢查網路後再試一次。` : ''; note.hidden = !note.textContent;
});

function syncSettings() {
  syncScene(sceneShown);
  ui.minutes.value = timer.s.minutes; ui.sound.checked = timer.s.sound; ui.notify.checked = timer.s.notify && canNotify && Notification.permission === 'granted';
  $$('[data-mood]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mood === getChoice()))); $('#later').hidden = !(timer.inRound && timer.s.round !== timer.s.minutes * 60000);
  $$('[data-min]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.min) === timer.s.minutes)));
}
ui.minutes.addEventListener('change', () => { if (ui.minutes.value.trim()) timer.setMinutes(ui.minutes.value); syncSettings(); render(); });
ui.notify.addEventListener('change', () => setNotify(ui.notify.checked));
ui.sound.addEventListener('change', () => { timer.s.sound = ui.sound.checked; timer.save(); if (ui.sound.checked) { unlock(); chime(); } });

const week = '日一二三四五六', md = (d) => `${d.getMonth() + 1}/${d.getDate()}`;
function renderStats() {
  const now = new Date(), end = new Date(now); end.setDate(now.getDate() + weekOffset * 7);
  const t = timer.today, days = timer.log.range(end, 7), max = Math.max(...days.map((d) => d.ms), 1), today = dayKey(now);
  set($('.total'), formatTotal(t.ms)); set($('.count'), `完成 ${t.done} 個番茄鐘`); set($('.week span'), `${md(days[0].date)} – ${md(days[6].date)}`); $('[data-week="1"]').disabled = weekOffset >= 0;
  $('tbody').replaceChildren(...days.reverse().map((d) => {
    const tr = document.createElement('tr'); tr.className = d.key === today ? 'today' : d.ms < 60000 ? 'empty' : '';
    const th = document.createElement('th'); th.scope = 'row'; th.textContent = d.key === today ? '今天' : `${md(d.date)}（${week[d.date.getDay()]}）`;
    const bar = document.createElement('td'); bar.className = 'bar'; const i = document.createElement('i'); i.style.width = `${d.ms / max * 100}%`; bar.append(i);
    const time = document.createElement('td'); time.className = 'time'; time.textContent = formatTotal(d.ms); tr.append(th, bar, time); return tr;
  }));
  set($('.sum'), `這 7 天合計 ${formatTotal(days.reduce((a, d) => a + d.ms, 0))}`);
}

// ---- 心跳：放在 Worker，背景分頁也能準時響鈴 ----------------------------------------
const beat = () => { timer.tick(); render(); };
try { const w = new Worker(URL.createObjectURL(new Blob(['setInterval(()=>postMessage(0),250)'], { type: 'text/javascript' }))); w.onmessage = beat; w.onerror = () => setInterval(beat, 500); } catch { setInterval(beat, 500); }
addEventListener('pagehide', () => { timer.tick(); timer.save(); });
document.addEventListener('visibilitychange', () => { beat(); if (document.hidden) timer.save(); });
render(); awake();
