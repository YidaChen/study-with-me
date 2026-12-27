import * as THREE from 'three';

// 全場景共用的 uniform：時間與風力
export const shared = {
  uTime: { value: 0 },
  uWind: { value: 1 },
};

export function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
// 與幀率無關的指數趨近
export const damp = (cur, target, rate, dt) => lerp(cur, target, 1 - Math.exp(-rate * dt));

export function canvasTexture(w, h, draw, { srgb = true, repeat = null, anisotropy = 8 } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  return t;
}

// 依世界高度讓植物或布料輕輕擺動
export function addWind(material, { base = 0, height = 1, strength = 0.02, speed = 1.2 } = {}) {
  material.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = shared.uTime;
    sh.uniforms.uWind = shared.uWind;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime; uniform float uWind;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          float hw = clamp((position.y - ${base.toFixed(4)}) / ${height.toFixed(4)}, 0.0, 1.0);
          hw *= hw;
          float ph = position.x * 7.0 + position.z * 9.0;
          float t = uTime * ${speed.toFixed(3)};
          transformed.x += (sin(t + ph * .35) + .45 * sin(t * 2.3 + ph)) * ${strength.toFixed(4)} * hw * uWind;
          transformed.z += (cos(t * .83 + ph * .4) + .4 * sin(t * 2.9 + ph * 1.3)) * ${(strength * 0.8).toFixed(4)} * hw * uWind;
          transformed.y += sin(t * 1.7 + ph * 1.7) * ${(strength * 0.35).toFixed(4)} * hw * uWind;
        }`);
  };
  return material;
}
