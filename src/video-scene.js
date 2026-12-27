import { currentMood } from './mood.js';

// 影片的時間點（秒）：in/out 是姿勢與窗簾最接近的循環接點；look 是她抬頭看鏡頭的片段
const CLIP = { src: 'assets/video/reading.mp4', in: .84, out: 19.92, fade: 1.1, look: { from: 3.15, slow: [3.72, 4.30], rate: .45, fade: .6 } };

const box = document.getElementById('video'), pair = [0, 1].map(() => Object.assign(document.createElement('video'), { muted: true, playsInline: true, preload: 'auto', disablePictureInPicture: true }));
const grade = Object.assign(document.createElement('div'), { className: 'grade' }); box.append(...pair, grade);
let cur = 0, fading = false, looking = false, on = false, timer = 0;

const play = (v) => v.play().catch(() => addEventListener('pointerdown', () => { if (on) v.play(); }, { once: true })); // 少數瀏覽器要先點一下才肯播放
const seek = (v, t) => new Promise((r) => { v.addEventListener('seeked', r, { once: true }); v.currentTime = t; });

// 兩個播放器輪流：下一段先在底下準備好，再疊上來淡入，接點就不會跳
async function crossTo(t, sec) {
  if (fading) return; fading = true; const a = pair[cur], b = pair[1 - cur];
  b.style.transition = 'none'; b.style.opacity = 0; b.style.zIndex = 2; a.style.zIndex = 1; b.playbackRate = 1;
  await seek(b, t); await play(b); void b.offsetWidth; b.style.transition = `opacity ${sec}s linear`; b.style.opacity = 1; cur = 1 - cur;
  setTimeout(() => { a.pause(); a.style.transition = 'none'; a.style.opacity = 0; fading = false; if (!on) b.pause(); }, sec * 1000 + 60);
}
function watch() {
  const v = pair[cur], t = v.currentTime; if (!on || fading) return;
  if (looking) { const [s, e] = CLIP.look.slow; v.playbackRate = t >= s && t < e ? CLIP.look.rate : 1; if (t >= e) looking = false; }
  if (t >= CLIP.out || v.ended) crossTo(CLIP.in, CLIP.fade); else if (v.paused && !document.hidden) play(v);
}
const tone = () => { box.dataset.mood = currentMood(); };

async function init() {
  // 整段先下載成 Blob，任何靜態主機都能準確跳到指定時間
  const res = await fetch(CLIP.src); if (!res.ok) throw new Error(`影片載入失敗（${res.status}）`);
  const url = URL.createObjectURL(await res.blob());
  await Promise.all(pair.map((v) => new Promise((ok, no) => { v.addEventListener('loadeddata', ok, { once: true }); v.addEventListener('error', () => no(new Error('這個瀏覽器無法播放影片')), { once: true }); v.src = url; })));
  await seek(pair[0], CLIP.in); pair[0].style.opacity = 1; tone();
  addEventListener('mood:change', tone); setInterval(tone, 20000);
  // 番茄鐘完成：切到她抬頭看鏡頭的片段，並放慢讓目光停留久一點
  addEventListener('focus:done', () => { if (!on) return; const go = () => (fading ? setTimeout(go, 150) : (looking = true, crossTo(CLIP.look.from, CLIP.look.fade))); go(); });
  document.addEventListener('visibilitychange', () => { if (on && !document.hidden) { tone(); watch(); } });
  return {
    resume() { on = true; tone(); clearInterval(timer); timer = setInterval(watch, 100); return play(pair[cur]); },
    pause() { on = false; clearInterval(timer); pair.forEach((v) => v.pause()); },
  };
}
export const ready = init();
