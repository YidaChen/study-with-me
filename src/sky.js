import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mulberry, canvasTexture, shared } from './util.js';

// 建築立面貼圖：窗格、陽台與些微髒污
function facadeTexture(seed, wall, glass, style) {
  return canvasTexture(256, 256, (g, w, h) => {
    const r = mulberry(seed);
    g.fillStyle = wall; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 260; i++) {
      g.fillStyle = r() > .5 ? 'rgba(255,255,255,.035)' : 'rgba(40,20,20,.035)';
      g.fillRect(r() * w, r() * h, 4 + r() * 40, 2 + r() * 26);
    }
    const nx = style === 2 ? 1 : 4, ny = 4, cw = w / nx, ch = h / ny;
    for (let y = 0; y < ny; y++) {
      g.fillStyle = 'rgba(0,0,0,.10)'; g.fillRect(0, y * ch, w, 3);
      for (let x = 0; x < nx; x++) {
        const px = x * cw, py = y * ch;
        const ww = style === 2 ? cw : cw * .5, wh = ch * (style === 1 ? .62 : .5);
        const ox = (cw - ww) / 2, oy = ch * .22;
        g.fillStyle = 'rgba(255,250,240,.55)'; g.fillRect(px + ox - 3, py + oy - 3, ww + 6, wh + 6);
        const lg = g.createLinearGradient(0, py + oy, 0, py + oy + wh);
        const lit = r();
        lg.addColorStop(0, lit > .8 ? '#e9dcc0' : glass); lg.addColorStop(1, '#39424f');
        g.fillStyle = lg; g.fillRect(px + ox, py + oy, ww, wh);
        g.fillStyle = 'rgba(245,240,232,.8)';
        const m = style === 2 ? 5 : 2;
        for (let k = 1; k < m; k++) g.fillRect(px + ox + ww * k / m - 1.5, py + oy, 3, wh);
        if (style === 1) { g.fillStyle = 'rgba(70,60,60,.5)'; g.fillRect(px + ox - 6, py + oy + wh * .72, ww + 12, 3); }
      }
    }
  }, { repeat: [1, 1] });
}

// 夜晚的窗光：與立面窗格對齊，但一次涵蓋 16 層，亮燈位置才不會每層重複
function litTexture(seed, style) {
  return canvasTexture(512, 512, (g, w, h) => {
    const r = mulberry(seed + 900), nx = style === 2 ? 4 : 16, ny = 16, cw = w / nx, ch = h / ny, m = style === 2 ? 5 : 2;
    g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      const ww = style === 2 ? cw : cw * .5, wh = ch * (style === 1 ? .62 : .5), px = x * cw + (cw - ww) / 2, py = y * ch + ch * .22, on = r() < .36;
      for (let k = 0; k < m; k++) {
        if (style === 2 ? r() > .42 : !on) continue;
        const v = .35 + r() * .65, cool = r() > .82; g.fillStyle = `rgb(${(cool ? [205, 224, 255] : [255, 200, 128]).map((c) => Math.round(c * v)).join(',')})`;
        g.fillRect(px + ww * k / m + .6, py, ww / m - 1.2, wh);
      }
    }
  }, { repeat: [1, 1] });
}

// 不規則的樹冠，避免看起來像光滑圓球
function bush(size, color, r) {
  const g = new THREE.IcosahedronGeometry(size, 3), p = g.attributes.position, v = new THREE.Vector3(), o = r() * 50;
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    const n = Math.sin(v.x * 5 + o) * Math.sin(v.y * 6 + o * 1.7) * Math.sin(v.z * 5 + o * .6) + .5 * Math.sin(v.x * 13 + o) * Math.sin(v.y * 12 - o) * Math.sin(v.z * 14 + o);
    v.multiplyScalar(size * (.86 + n * .34)); p.setXYZ(i, v.x, v.y * .82, v.z);
  }
  g.computeVertexNormals();
  return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color, roughness: 1, flatShading: true }));
}

// 窗外城市：用真正的 3D 方塊街區，只在載入時算一次存成貼圖
export function bakeCity(renderer, sunDir, look) {
  const scene = new THREE.Scene();
  const haze = new THREE.Color(look.haze);
  scene.fog = new THREE.Fog(haze, 60, 520);
  const sun = new THREE.DirectionalLight(...look.sun);
  sun.position.copy(sunDir).multiplyScalar(150).add(new THREE.Vector3(40, 0, 60));
  sun.target.position.set(0, 0, -90);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -150, right: 150, top: 150, bottom: -150, near: 1, far: 500 });
  sun.shadow.bias = -0.002; sun.shadow.normalBias = .3;
  scene.add(sun, sun.target, new THREE.HemisphereLight(...look.hemi));

  const r = mulberry(11), rLit = mulberry(12); // 窗光用另一組亂數，三個時段的大樓排列才會一致
  const looks = [
    ['#b9695c', '#8fa9c0', 0], ['#c98b72', '#9fb7cb', 1], ['#d9c5a8', '#8ea6bb', 0], ['#e3d8c8', '#a8bccd', 1],
    ['#8f7f86', '#b4c4d2', 0], ['#a9b4bd', '#9ec0dc', 2], ['#c9a089', '#90a5b8', 0], ['#7d6a72', '#a3b7c9', 1],
  ].map(([c, gl, s], i) => ({ map: facadeTexture(100 + i, c, gl, s), lit: look.windows ? litTexture(100 + i, s) : null }));
  const roofs = ['#8c6f66', '#a4958a', '#b5553f', '#77706f', '#9a8e88'];

  const addBox = (x, z, w, d, h, style, y0 = -16) => {
    const { map: tex, lit } = looks[style % looks.length];
    const side = (len) => {
      const u = Math.max(1, Math.round(len / 9)), v = Math.max(1, Math.round(h / 11)), t = tex.clone(); t.repeat.set(u, v); t.needsUpdate = true;
      const m = new THREE.MeshStandardMaterial({ map: t, roughness: .85 });
      if (lit) { const e = lit.clone(); e.repeat.set(u / 4, v / 4); e.offset.set(Math.floor(rLit() * 16) / 4, Math.floor(rLit() * 16) / 4); e.needsUpdate = true; m.emissive.set('#fff'); m.emissiveMap = e; m.emissiveIntensity = look.windows; }
      return m;
    };
    const mx = side(d), mz = side(w);
    const roof = new THREE.MeshStandardMaterial({ color: roofs[Math.floor(r() * roofs.length)], roughness: .95 });
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [mx, mx, roof, roof, mz, mz]);
    m.position.set(x, y0 + h / 2, z); m.castShadow = m.receiveShadow = true; scene.add(m);
    // 屋頂的女兒牆、水塔、綠化
    const top = y0 + h;
    const lip = new THREE.Mesh(new THREE.BoxGeometry(w + .5, .7, d + .5), roof); lip.position.set(x, top, z); lip.castShadow = true; scene.add(lip);
    const n = 1 + Math.floor(r() * 3);
    for (let i = 0; i < n; i++) {
      const s = 1.2 + r() * 2.6;
      const green = r() > .62;
      const o = green
        ? bush(s * .42, '#75874a', r)
        : new THREE.Mesh(new RoundedBoxGeometry(s * 1.2, s, s, 2, .1), new THREE.MeshStandardMaterial({ color: r() > .5 ? '#d8d4cc' : '#94898a', roughness: .8 }));
      o.position.set(x + (r() - .5) * w * .7, top + (green ? s * .25 : s * .5), z + (r() - .5) * d * .7); o.castShadow = o.receiveShadow = true; scene.add(o);
    }
  };
  for (let row = 0; row < 11; row++) {
    const z = -52 - row * 21 - row * row * 1.4;
    const span = 46 + row * 22;
    for (let x = -span; x < span;) {
      const w = 9 + r() * 12;
      const tall = row > 6 && r() > .84 ? 12 + r() * 16 : 0;
      const h = 9 + r() * 7 + row * .55 + tall;
      addBox(x + w / 2, z - r() * 7, w, 10 + r() * 7, h, Math.floor(r() * looks.length));
      x += w + 1.5 + r() * 5;
    }
  }
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(900, 700), new THREE.MeshStandardMaterial({ color: '#8d8b88', roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; ground.position.set(0, -16, -250); ground.receiveShadow = true; scene.add(ground);
  for (let i = 0; i < 150; i++) {
    const t = bush(1.7 + r() * 2, new THREE.Color().setHSL(.21 + r() * .06, .30, .24 + r() * .10), r);
    t.position.set((r() - .5) * 190, -13.5 + r() * 3.2, -34 - r() * 130); t.castShadow = t.receiveShadow = true; scene.add(t);
  }

  const cam = new THREE.PerspectiveCamera(36, 2.4, 1, 900);
  cam.position.set(0, 6.5, 0); cam.lookAt(0, 1.2, -60);
  const rt = new THREE.WebGLRenderTarget(2048, 853, {
    type: THREE.HalfFloatType, samples: 4, generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
  });
  const old = renderer.getClearAlpha(); const oldC = renderer.getClearColor(new THREE.Color());
  renderer.setClearColor(0x000000, 0);
  renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, cam); renderer.setRenderTarget(null);
  renderer.setClearColor(oldC, old);
  scene.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); [].concat(o.material).forEach((m) => { m.map?.dispose(); m.emissiveMap?.dispose(); m.dispose(); }); } });
  sun.shadow.map?.dispose();
  return rt;
}

function noiseTexture() {
  const N = 256, data = new Uint8Array(N * N * 4), r = mulberry(5);
  for (let i = 0; i < data.length; i++) data[i] = r() * 255;
  const t = new THREE.DataTexture(data, N, N);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
  return t;
}

// 天空＋會飄動的雲＋城市剪影，畫在窗外的大平面上
export function createBackdrop() {
  const v3 = () => new THREE.Vector3();
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: shared.uTime, tCity: { value: null }, uTop: { value: v3() }, uMid: { value: v3() }, uLow: { value: v3() }, uLit: { value: v3() }, uShade: { value: v3() }, uGlow: { value: v3() }, uNight: { value: 0 }, tNoise: { value: noiseTexture() }, uGain: { value: 1.12 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
    fragmentShader: /* glsl */`
      varying vec2 vUv; uniform float uTime, uGain, uNight; uniform vec3 uTop, uMid, uLow, uLit, uShade, uGlow; uniform sampler2D tCity, tNoise;
      float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
      float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return texture2D(tNoise,(i+f+.5)/256.).r; }
      float fbm(vec2 p){ float a=.5,s=0.; mat2 m=mat2(1.6,1.2,-1.2,1.6); for(int i=0;i<5;i++){ s+=a*n(p); p=m*p; a*=.5; } return s; }
      float cloud(vec2 p){
        float big = n(p*.55+vec2(3.1,7.7));
        float d = fbm(p*1.35) + (big-.5)*.75;
        return d;
      }
      void main(){
        vec2 uv = vUv;
        float h = clamp((uv.y - .335) / .24, 0., 2.);                 // 0 = 地平線，1 = 窗戶可見範圍頂端
        vec3 sky = mix(mix(uLow, uMid, smoothstep(-.05, .55, h)), uTop, smoothstep(.35, 1.25, h));
        vec2 gd = (uv - vec2(.415, .352)) * vec2(1.5, 2.6); sky += uGlow * exp(-dot(gd, gd) * 26.);      // 夕陽光暈
        vec2 sc = uv * vec2(430., 290.), si = floor(sc); float sr = hash(si);                             // 星星
        float star = step(.982, sr) * smoothstep(.36, .05, length(fract(sc) - .5 - (vec2(hash(si + 7.), hash(si + 13.)) - .5) * .4)) * (.55 + .45 * sin(uTime * (1. + sr * 2.) + sr * 90.));
        vec2 md = (uv - vec2(.583, .492)) * vec2(15., 10.1); float disc = smoothstep(.150, .138, length(md)), bite = smoothstep(.150, .134, length(md - vec2(-.062, .040)));
        vec3 nightGlow = vec3(.80, .85, 1.) * star * .9 * smoothstep(.12, .5, h) + vec3(.30, .34, .46) * exp(-dot(md, md) * 7.) * .30; // 月暈
        float moon = disc * (1. - bite);
        sky += nightGlow * smoothstep(.5, 1., uNight);
        // 積雲：底部較平、頂部蓬鬆，越靠近地平線越小越扁
        vec2 p = vec2((uv.x-.5)*15. + uTime*.030 + 3.7, h*2.7);
        float d = cloud(p) - .10*abs(h-.62);
        float a = smoothstep(.53, .60, d);
        float lit = clamp((d - cloud(p + vec2(-.18, .28)))*2.6 + .60, 0., 1.);
        vec3 col = mix(uShade, uLit, lit);
        float veil = smoothstep(.40,.75, fbm(vec2(p.x*.35, p.y*1.6)+9.)) * .22;
        a = max(a * .97, veil) * smoothstep(.02, .22, h);
        sky = mix(sky, col, a); sky += vec3(1.7, 1.55, 1.2) * moon * (1. - a * .75) * smoothstep(.5, 1., uNight);
        vec2 cuv = vec2(uv.x, (uv.y + .022)/.60);
        vec4 c = texture2D(tCity, vec2(cuv.x, min(cuv.y, .99)), 1.9) * (1. - smoothstep(.90, .97, cuv.y)); // 平滑收尾，避免貼圖上緣出現細線
        vec3 o = sky*(1.-c.a) + c.rgb*.62;
        gl_FragColor = vec4(o*uGain, 1.);
      }`,
    depthWrite: true, toneMapped: false,
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(15, 10.1), mat);
  return m;
}
