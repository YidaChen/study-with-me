import { currentMood } from './mood.js';

// 影片設定。時間單位為秒。
//   in / out：循環的起訖，會以 fade 秒淡接；不寫 out 就是從第一格播到最後一格，再直接從頭播放
//   look：番茄鐘完成時切過去的片段（她看向鏡頭）；slow 與 rate 可讓目光停留久一點
//   whole：完整顯示畫面不裁切，視窗比例不同時用模糊背景補邊
const CLIPS = {
  gemini: { src: 'assets/video/gemini.mp4', in: 0, look: { from: 24.2, fade: .8 }, whole: true },
  video: { src: 'assets/video/reading.mp4', in: .84, out: 19.92, fade: 1.1, look: { from: 3.15, slow: [3.72, 4.30], rate: .45, fade: .6 } },
};
const host = document.getElementById('video'), bar = document.querySelector('#bar i'), RATIO = 16 / 9;
let top = 0;

// 整段先下載成 Blob，任何靜態主機都能準確跳到指定時間
async function download(src) {
  const res = await fetch(src); if (!res.ok) throw new Error(`影片載入失敗（${res.status}）`);
  const total = Number(res.headers.get('content-length')) || 0, reader = res.body.getReader(), parts = []; let got = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; if (total) bar.style.width = `${Math.min(100, got / total * 100)}%`; }
  return URL.createObjectURL(new Blob(parts, { type: 'video/mp4' }));
}

export async function createVideoScene(name) {
  const clip = CLIPS[name], layer = document.createElement('div'); layer.className = `clip${clip.whole ? ' whole' : ''}`; layer.dataset.clip = name;
  const pair = [0, 1].map(() => Object.assign(document.createElement('video'), { muted: true, playsInline: true, preload: 'auto', disablePictureInPicture: true, loop: !clip.out }));
  const back = Object.assign(document.createElement('div'), { className: 'back' }), grade = Object.assign(document.createElement('div'), { className: 'grade' });
  layer.append(back, ...pair, grade);
  let cur = 0, fading = false, looking = false, on = false, timer = 0;

  const play = (v) => v.play().catch(() => addEventListener('pointerdown', () => { if (on) v.play(); }, { once: true })); // 少數瀏覽器要先點一下才肯播放
  const seek = (v, t) => new Promise((r) => { v.addEventListener('seeked', r, { once: true }); v.currentTime = t; });

  // 兩個播放器輪流：下一段先在底下準備好，再疊上來淡入，接點就不會跳
  async function crossTo(t, sec) {
    if (fading) return; fading = true; const a = pair[cur], b = pair[1 - cur];
    b.style.transition = 'none'; b.style.opacity = 0; b.style.zIndex = 2; a.style.zIndex = 1; b.playbackRate = 1;
    await seek(b, t); await play(b); void b.offsetWidth; b.style.transition = `opacity ${sec}s linear`; b.style.opacity = 1; cur = 1 - cur;
    // 等新畫面真的完全顯示，才收掉舊畫面
    const done = () => { clearTimeout(late); b.removeEventListener('transitionend', done); a.pause(); a.style.transition = 'none'; a.style.opacity = 0; fading = false; if (!on) b.pause(); };
    const late = setTimeout(done, sec * 1000 + 4000); b.addEventListener('transitionend', done);
  }
  function watch() {
    const v = pair[cur], t = v.currentTime, { slow, rate } = clip.look; if (!on || fading) return;
    if (looking && slow) { v.playbackRate = t >= slow[0] && t < slow[1] ? rate : 1; if (t >= slow[1]) looking = false; }
    if (clip.out && (v.ended || t >= clip.out)) crossTo(clip.in, clip.fade); else if (v.paused && !document.hidden) play(v);
  }
  const tone = () => { layer.dataset.mood = currentMood(); };
  const fit = () => { const r = innerWidth / innerHeight; layer.dataset.edge = !clip.whole || Math.abs(r - RATIO) < .01 ? '' : r > RATIO ? 'side' : 'tall'; };

  const url = await download(clip.src);
  await Promise.all(pair.map((v) => new Promise((ok, no) => { v.addEventListener('loadeddata', ok, { once: true }); v.addEventListener('error', () => no(new Error('這個瀏覽器無法播放影片')), { once: true }); v.src = url; })));
  await seek(pair[0], clip.in); pair[0].style.opacity = 1;
  if (clip.whole) { const c = document.createElement('canvas'); c.width = 96; c.height = 54; c.getContext('2d').drawImage(pair[0], 0, 0, 96, 54); back.style.backgroundImage = `url(${c.toDataURL('image/jpeg', .9)})`; }
  tone(); fit(); host.append(layer);
  addEventListener('resize', fit); addEventListener('mood:change', tone); setInterval(tone, 20000);
  // 番茄鐘完成：切到她看向鏡頭的片段
  addEventListener('focus:done', () => { const go = () => { if (!on) return; if (fading) { setTimeout(go, 150); return; } looking = true; crossTo(clip.look.from, clip.look.fade); }; go(); });
  document.addEventListener('visibilitychange', () => { if (on && !document.hidden) { tone(); watch(); } });
  return {
    resume() { on = true; tone(); clearInterval(timer); timer = setInterval(watch, 100); layer.style.zIndex = ++top; void layer.offsetWidth; layer.classList.add('on'); return play(pair[cur]); },
    leave() { layer.classList.remove('on'); },
    pause() { on = false; clearInterval(timer); layer.classList.remove('on'); pair.forEach((v) => v.pause()); },
  };
}
