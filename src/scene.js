// 畫面來源：影片或 3D 動畫。只載入正在用的那一種，切換時淡接，並暫停看不到的畫面以節省效能
const KEY = 'study-with-me:picture', DEFAULT = 'gemini';
export const SCENES = [['gemini', 'gemini娘'], ['video', '真人影片'], ['3d', '3D 動畫']];
export const getScene = () => { try { const v = localStorage.getItem(KEY); return SCENES.some(([k]) => k === v) ? v : DEFAULT; } catch { return DEFAULT; } };

const FADE = 1200, loaded = {}, ready = {};
const video = async (name) => (await import('./video-scene.js')).createVideoScene(name);
const load = { gemini: () => video('gemini'), video: () => video('video'), '3d': async () => (await import('./main.js')).ready };
let active = null, wanted = null;
const notify = (state, name) => dispatchEvent(new CustomEvent('scene:state', { detail: { state, name } }));

async function show(name) {
  wanted = name; if (active === name) { notify('ready', name); return; }
  notify('loading', name);
  try {
    const next = await (loaded[name] ??= load[name]()); ready[name] = next; if (wanted !== name || active === name) return;
    await next.resume(); if (wanted !== name) { if (active !== name) next.pause(); return; }
    if (name === '3d') ready[active]?.leave(); // 影片疊在 3D 上方，要先淡出才看得到底下
    active = name; document.body.dataset.scene = name; document.getElementById('loading').classList.add('done');
    setTimeout(() => { for (const [k, s] of Object.entries(ready)) if (k !== active) s.pause(); }, FADE + 100); notify('ready', name);
  } catch (e) {
    console.error(e); delete loaded[name]; if (wanted !== name) return;
    wanted = active; notify('error', name);
    if (!active) document.getElementById('msg').textContent = '載入失敗，請檢查網路後重新整理';
  }
}
// 使用者自己選過才記住，否則一律用預設畫面
export function showScene(name) { try { localStorage.setItem(KEY, name); } catch { /* 無痕模式可能無法儲存 */ } return show(name); }
export const activeScene = () => active ?? wanted;
show(getScene());
