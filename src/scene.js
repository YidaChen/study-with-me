// 畫面來源：3D 動畫或真人影片。只載入正在用的那一種，切換時淡接，並暫停看不到的那一邊以節省效能
const KEY = 'study-with-me:scene';
export const SCENES = [['3d', '3D 動畫'], ['video', '真人影片']];
export const getScene = () => { try { const v = localStorage.getItem(KEY); return SCENES.some(([k]) => k === v) ? v : '3d'; } catch { return '3d'; } };

const FADE = 1200, loaded = {};
const load = { '3d': async () => (await import('./main.js')).ready, video: async () => (await import('./video-scene.js')).ready };
let active = null, wanted = null;
const notify = (state, name) => dispatchEvent(new CustomEvent('scene:state', { detail: { state, name } }));

export async function showScene(name) {
  wanted = name; if (active === name) { notify('ready', name); return; }
  notify('loading', name);
  try {
    const next = await (loaded[name] ??= load[name]()); if (wanted !== name || active === name) return;
    const prev = active && await loaded[active];
    await next.resume(); if (wanted !== name) { next.pause(); return; }
    active = name; document.body.dataset.scene = name; document.getElementById('loading').classList.add('done');
    try { localStorage.setItem(KEY, name); } catch { /* 無痕模式可能無法儲存 */ }
    setTimeout(() => { if (active === name) prev?.pause(); }, FADE + 100); notify('ready', name);
  } catch (e) {
    console.error(e); delete loaded[name]; if (wanted !== name) return;
    wanted = active; notify('error', name);
    if (!active) document.getElementById('msg').textContent = '載入失敗，請檢查網路後重新整理';
  }
}
showScene(getScene());
