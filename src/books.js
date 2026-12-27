import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mulberry, canvasTexture } from './util.js';

// ---- 頁面內容 -------------------------------------------------------------
const paper = (g, w, h, tone = '#eee5d3') => {
  g.fillStyle = tone; g.fillRect(0, 0, w, h);
  const r = mulberry(w + h);
  for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(120,90,50,${r() * .03})`; g.fillRect(r() * w, r() * h, 1 + r() * 3, 1 + r() * 3); }
};

// 課本頁：標題、段落、圖表
function printedPage(seed) {
  return canvasTexture(768, 1024, (g, w, h) => {
    const r = mulberry(seed); paper(g, w, h);
    const L = 78, R = w - 78; let y = 96;
    g.fillStyle = '#4a4038'; g.font = '600 34px Georgia, serif';
    g.fillText(['Light and Seeing', 'Waves in a Room', 'On Quiet Hours', 'Leaves and Shade'][seed % 4], L, y); y += 26;
    g.fillStyle = '#b9825a'; g.fillRect(L, y, 90, 4); y += 40;
    const para = (n) => {
      for (let i = 0; i < n; i++) {
        let x = L; const end = i === n - 1 ? L + (R - L) * (.35 + r() * .4) : R;
        while (x < end - 14) {
          const ww = Math.min(14 + r() * 58, end - x);
          g.fillStyle = `rgba(62,54,48,${.62 + r() * .2})`; g.beginPath(); g.roundRect(x, y, ww, 9, 3); g.fill();
          x += ww + 9;
        }
        y += 25;
      }
      y += 18;
    };
    para(6 + Math.floor(r() * 3));
    if (seed % 2) {
      g.strokeStyle = '#8a7a6c'; g.lineWidth = 3; g.strokeRect(L, y, R - L, 230);
      g.strokeStyle = '#c0714f'; g.beginPath();
      for (let i = 0; i <= 80; i++) { const px = L + 20 + (R - L - 40) * i / 80, py = y + 115 - Math.sin(i * .22) * 70 * Math.exp(-i * .018); i ? g.lineTo(px, py) : g.moveTo(px, py); }
      g.stroke(); g.strokeStyle = '#6f8f9b'; g.beginPath();
      for (let i = 0; i <= 80; i++) { const px = L + 20 + (R - L - 40) * i / 80, py = y + 115 - Math.cos(i * .16) * 48; i ? g.lineTo(px, py) : g.moveTo(px, py); }
      g.stroke(); y += 268;
    }
    while (y < h - 190) para(4 + Math.floor(r() * 4));
    if (r() > .4) { g.fillStyle = 'rgba(247,214,96,.42)'; g.fillRect(L - 4, 250, (R - L) * .7, 20); }
    g.fillStyle = '#7a6c60'; g.font = '22px Georgia, serif'; g.fillText(String(40 + seed), w / 2 - 12, h - 50);
  });
}

export const NOTE = { lines: 17, top: .115, step: .0475, left: .10, right: .92 };

// 筆記本底紙：淡橫線
function ruledPage() {
  return canvasTexture(768, 1024, (g, w, h) => {
    paper(g, w, h, '#e9e3d5');
    g.strokeStyle = 'rgba(120,150,175,.5)'; g.lineWidth = 1.6;
    for (let i = 0; i < NOTE.lines + 1; i++) { const y = (NOTE.top + NOTE.step * (i + .3)) * h; g.beginPath(); g.moveTo(w * .06, y); g.lineTo(w * .96, y); g.stroke(); }
    g.strokeStyle = 'rgba(205,110,100,.45)'; g.beginPath(); g.moveTo(w * .085, 0); g.lineTo(w * .085, h); g.stroke();
  });
}

// 手寫筆跡：程式產生的草寫線條。回傳透明底貼圖
function inkPage(seed) {
  return canvasTexture(1024, 1365, (g, w, h) => {
    const r = mulberry(seed); g.clearRect(0, 0, w, h); g.lineCap = g.lineJoin = 'round';
    for (let i = 0; i < NOTE.lines; i++) {
      const base = (NOTE.top + NOTE.step * (i + .22)) * h; let x = NOTE.left * w;
      const end = (NOTE.left + (NOTE.right - NOTE.left) * (i % 5 === 4 ? .5 : .86 + r() * .14)) * w;
      g.strokeStyle = i % 6 === 0 ? '#a5483a' : '#2f3e63';
      while (x < end) {
        const cw = 17 + r() * 8, ch = 24 + r() * 7;
        if (r() > .12) {
          // 每個「字」由三到六筆組成，像遠看的中文手寫
          const n = 3 + Math.floor(r() * 4);
          for (let k = 0; k < n; k++) {
            g.lineWidth = 1.7 + r() * 1.1; g.beginPath();
            const hor = r() > .45, sx = x + r() * cw * .4, sy = base - ch + r() * ch * .85;
            g.moveTo(hor ? x + r() * 3 : sx, sy);
            g.quadraticCurveTo(sx + cw * .3, sy + (r() - .5) * 8, hor ? x + cw - r() * 3 : sx + (r() - .6) * 9, hor ? sy - 1 - r() * 3 : Math.min(base, sy + ch * (.35 + r() * .5)));
            g.stroke();
          }
        }
        x += cw + 5;
      }
    }
  });
}

// ---- 翻開的書 -------------------------------------------------------------
// 書頁剖面：靠近書脊凹下，往外隆起再緩降
export const pageProfile = (t, T) => T * (.18 + .82 * (1 - Math.exp(-t * 8.5))) * (1 - .30 * t * t);

function pageSurface(w, h, T, side) {
  const nx = 26, nz = 2, pos = [], uv = [], idx = [];
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) {
    const t = i / nx; pos.push(side * t * w, pageProfile(t, T), (j / nz - .5) * h);
    uv.push(side > 0 ? t : 1 - t, 1 - j / nz);
  }
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    const a = i * (nz + 1) + j, b = a + 1, c = a + nz + 1, d = c + 1;
    side > 0 ? idx.push(a, b, c, b, d, c) : idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
function pageSkirt(w, h, T, side) {
  const pos = [], uv = [], idx = [], n = 26, pts = [];
  for (let i = 0; i <= n; i++) pts.push([side * i / n * w, pageProfile(i / n, T), -h / 2]);
  for (let i = n; i >= 0; i--) pts.push([side * i / n * w, pageProfile(i / n, T), h / 2]);
  pts.forEach(([x, y, z], i) => { pos.push(x, y, z, x, 0, z); uv.push(i / pts.length * 3, y / T, i / pts.length * 3, 0); });
  for (let i = 0; i < pts.length - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
const edgeTexture = () => canvasTexture(64, 128, (g, w, h) => {
  g.fillStyle = '#e8dcc4'; g.fillRect(0, 0, w, h); const r = mulberry(8);
  for (let y = 0; y < h; y += 2) { g.fillStyle = `rgba(110,85,55,${.08 + r() * .22})`; g.fillRect(0, y, w, 1); }
}, { repeat: [1, 1] });

function openBook({ w, h, T, cover, left, right }) {
  const grp = new THREE.Group(), edge = new THREE.MeshStandardMaterial({ map: edgeTexture(), roughness: .95, side: THREE.DoubleSide });
  const pages = {};
  for (const [side, mat] of [[-1, left], [1, right]]) {
    const s = new THREE.Mesh(pageSurface(w, h, T, side), mat); s.position.y = .003;
    const k = new THREE.Mesh(pageSkirt(w, h, T, side), edge); k.position.y = .003;
    const c = new THREE.Mesh(new RoundedBoxGeometry(w + .006, .003, h + .010, 1, .0012), new THREE.MeshStandardMaterial({ color: cover, roughness: .65 }));
    c.position.set(side * (w + .006) / 2, .0016, 0);
    for (const m of [s, k, c]) { m.castShadow = m.receiveShadow = true; grp.add(m); }
    pages[side] = s;
  }
  grp.userData.pages = pages;
  return grp;
}

const pageMat = (map) => new THREE.MeshStandardMaterial({ map, roughness: .92 });

// 課本，附一張會翻動的紙
export function createTextbook() {
  const tex = [0, 1, 2, 3].map((i) => printedPage(i + 4));
  const w = .172, h = .242, T = .021;
  const grp = openBook({ w, h, T, cover: '#7f9a8c', left: pageMat(tex[0]), right: pageMat(tex[1]) });
  const nx = 22, nz = 6, geo = new THREE.PlaneGeometry(1, 1, nx, nz);
  const front = new THREE.MeshStandardMaterial({ map: tex[1], roughness: .92, side: THREE.FrontSide });
  const back = new THREE.MeshStandardMaterial({ map: tex[2], roughness: .92, side: THREE.BackSide });
  back.map = tex[2].clone(); back.map.wrapS = THREE.RepeatWrapping; back.map.repeat.x = -1; back.map.offset.x = 1; back.map.needsUpdate = true;
  const leaf = new THREE.Group(); const a = new THREE.Mesh(geo, front), b = new THREE.Mesh(geo, back);
  a.castShadow = true; leaf.add(a, b); leaf.visible = false; grp.add(leaf);
  const P = geo.attributes.position;
  // p: 0（在右側）→ 1（翻到左側）
  const setLeaf = (p) => {
    leaf.visible = p > 0 && p < 1; if (!leaf.visible) return;
    const e = p * p * (3 - 2 * p), th = Math.PI * e, bend = Math.sin(Math.PI * p);
    const xs = [0], ys = [0]; let x = 0, y = 0;
    for (let i = 1; i <= nx; i++) {
      const s = i / nx, phi = th - bend * 1.15 * (s - .15) + (1 - bend) * .25 * Math.exp(-s * 7) * (e < .5 ? 1 : -1);
      x += Math.cos(phi) * w / nx; y += Math.sin(phi) * w / nx; xs.push(x); ys.push(y);
    }
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
      const k = j * (nx + 1) + i, lift = pageProfile(i / nx, T) * (1 - bend) * .98 + T * .25 * bend + .0045;
      P.setXYZ(k, xs[i], Math.max(ys[i], 0) + lift, (j / nz - .5) * h * .995);
    }
    P.needsUpdate = true; geo.computeVertexNormals();
  };
  let idx = 1;
  const commit = () => { // 翻頁結束後換上新內容
    grp.userData.pages[-1].material.map = tex[(idx + 1) % 4]; grp.userData.pages[1].material.map = tex[(idx + 2) % 4];
    idx = (idx + 2) % 4; front.map = tex[idx]; back.map.image = tex[(idx + 1) % 4].image; back.map.needsUpdate = true;
  };
  const begin = () => { grp.userData.pages[1].material.map = tex[(idx + 2) % 4]; };
  return { group: grp, w, h, T, setLeaf, begin, commit };
}

// 筆記本：右頁（她的右手邊）會隨著筆尖逐漸出現字跡
export function createNotebook() {
  const base = ruledPage(), w = .150, h = .212, T = .010;
  const full = inkPage(21), cur = inkPage(34);
  const progress = { value: new THREE.Vector2(0, 0) }, fade = { value: 1 };
  const inkMat = (ink, live) => {
    const m = new THREE.MeshStandardMaterial({ map: base, roughness: .9 });
    m.onBeforeCompile = (s) => {
      s.uniforms.tInk = { value: ink }; s.uniforms.uProg = progress; s.uniforms.uFade = fade;
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D tInk; uniform vec2 uProg; uniform float uFade;')
        .replace('#include <map_fragment>', `#include <map_fragment>
          { vec4 ink = texture2D(tInk, vMapUv, -0.8); float a = ink.a;
            ${live ? `float ln = floor((1. - vMapUv.y - ${NOTE.top.toFixed(4)}) / ${NOTE.step.toFixed(4)} + .62);
            a *= ln < uProg.x ? 1. : (ln > uProg.x ? 0. : step(vMapUv.x, uProg.y)); a *= uFade;` : ''}
            diffuseColor.rgb = mix(diffuseColor.rgb, ink.rgb, a * .9); }`);
    };
    return m;
  };
  const grp = openBook({ w, h, T, cover: '#c98f6b', left: inkMat(full, false), right: inkMat(cur, true) });
  // 頁面座標 → 筆記本區域座標（y 為紙面高度）
  const pagePoint = (u, line, out) => out.set(u * w, pageProfile(u, T) + .0032, (NOTE.top + NOTE.step * (line + .1) - .5) * h);
  return { group: grp, w, h, T, progress, fade, pagePoint };
}

// ---- 闔上的書 -------------------------------------------------------------
export function closedBook(w, h, t, color, seed = 1) {
  const g = new THREE.Group(), cov = new THREE.MeshStandardMaterial({ color, roughness: .62 });
  const block = new THREE.Mesh(new THREE.BoxGeometry(w - .006, t - .006, h - .010), new THREE.MeshStandardMaterial({ map: edgeTexture(), roughness: .95 }));
  block.position.set(.002, 0, 0);
  const plate = new RoundedBoxGeometry(w, .003, h, 1, .0012);
  const top = new THREE.Mesh(plate, cov), bot = new THREE.Mesh(plate, cov); top.position.y = t / 2 - .0015; bot.position.y = -t / 2 + .0015;
  const spineTex = canvasTexture(256, 48, (c, W, H) => {
    c.fillStyle = '#' + new THREE.Color(color).getHexString(); c.fillRect(0, 0, W, H); const r = mulberry(seed * 77);
    c.fillStyle = 'rgba(255,244,220,.75)'; c.fillRect(30, H * .38, 70 + r() * 60, H * .22); c.fillRect(190, H * .38, 34, H * .22);
    c.fillStyle = 'rgba(0,0,0,.18)'; c.fillRect(12, 0, 3, H); c.fillRect(W - 15, 0, 3, H);
  });
  const sp = new THREE.MeshStandardMaterial({ map: spineTex, roughness: .6 });
  const spine = new THREE.Mesh(new THREE.BoxGeometry(.004, t, h), [sp, sp, cov, cov, cov, cov]); spine.position.x = -w / 2 + .001;
  g.add(block, top, bot, spine); g.traverse((o) => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
  return g;
}
