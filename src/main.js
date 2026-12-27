import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { createRoom, DESK_Y } from './room.js';
import { bakeCity, createBackdrop } from './sky.js';
import { createCharacter } from './character.js';
import { bakeContact, createDust, createSteam } from './effects.js';
import { Pipeline } from './post.js';
import { damp, shared } from './util.js';
import { MOODS, currentMood } from './mood.js';
import { isResting } from './timer-ui.js';

// 補光的陰影只作用在人物附近：接近陰影相機遠端時淡出，牆面才不會留下切齊的邊界
THREE.ShaderChunk.lights_fragment_begin = THREE.ShaderChunk.lights_fragment_begin.replace(
  /directLight\.color \*= \( directLight\.visible && receiveShadow \) \? (getShadow\( directionalShadowMap\[ i \][^;]*?\)) : 1\.0;/,
  (_, call) => `{ float dirShadow = 1.0;
    #if UNROLLED_LOOP_INDEX > 0
      float shadowFade = smoothstep( .86, .96, vDirectionalShadowCoord[ i ].z / vDirectionalShadowCoord[ i ].w );
      if ( directLight.visible && receiveShadow && shadowFade < 1.0 ) dirShadow = mix( ${call}, 1.0, shadowFade );
    #else
      if ( directLight.visible && receiveShadow && dot( geometryNormal, directLight.direction ) > -.5 ) dirShadow = ${call};
    #endif
    directLight.color *= dirShadow; }`);
// 柔和陰影的取樣角度原本只跟螢幕位置有關，雜訊固定不動，會在臉上留下網點。
// 改為逐格以黃金比例旋轉取樣角度，多格累積後就是平滑的陰影。格數藏在 shadow.radius 的千分位（見 frame）
THREE.ShaderChunk.shadowmap_pars_fragment = THREE.ShaderChunk.shadowmap_pars_fragment.replace(
  'interleavedGradientNoise( gl_FragCoord.xy )', '( interleavedGradientNoise( gl_FragCoord.xy ) + mod( floor( shadowRadius * 1000.0 + 0.5 ), 100.0 ) * 0.61803399 )');
if (!THREE.ShaderChunk.lights_fragment_begin.includes('dirShadow')) console.warn('陰影淡出未套用：three.js 著色器片段已變更');

// 畫面會累積多格細節，所以貼圖可以取用更細的層級，文字和木紋才會清楚
for (const [chunk, map] of [['map_fragment', 'map'], ['normal_fragment_maps', 'normalMap'], ['roughnessmap_fragment', 'roughnessMap']]) {
  THREE.ShaderChunk[chunk] = THREE.ShaderChunk[chunk].replace(new RegExp(`texture2D\\( ${map}, (\\w+) \\)`, 'g'), `texture2D( ${map}, $1, -${map === 'map' ? '0.8' : '0.4'} )`);
}

const ui = { msg: document.getElementById('msg'), bar: document.querySelector('#bar i'), box: document.getElementById('loading') };
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.NoToneMapping;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene(); scene.background = new THREE.Color('#d9e6f0');
const camera = new THREE.PerspectiveCamera(31, 16 / 9, .1, 60);
const view = { pos: new THREE.Vector3(-.20, 1.17, 1.92), target: new THREE.Vector3(-.20, .965, 0), amp: new THREE.Vector2(.11, .05) };

// ---- 載入 -------------------------------------------------------------------
const manager = new THREE.LoadingManager();
manager.onProgress = (_, a, b) => { ui.bar.style.width = `${Math.round(a / b * 100)}%`; };
const texL = new THREE.TextureLoader(manager), gltfL = new GLTFLoader(manager), vrmL = new GLTFLoader(manager);
vrmL.register((p) => new VRMLoaderPlugin(p));
const load = {
  texture: async (u, srgb) => { const t = await texL.loadAsync(u); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; },
  gltf: (u) => gltfL.loadAsync(u),
};

async function init() {
  const marks = [['start', performance.now()]], mark = (n) => marks.push([n, performance.now()]);
  const sunDir = new THREE.Vector3(...MOODS.day.sunDir).normalize();
  const skinTex = async (u, srgb = true) => { const t = await load.texture(u, srgb); t.flipY = false; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; };
  const [hdr, room, vrmG, body, bodyNor, face, knit, knitAo, ...hair] = await Promise.all([
    new HDRLoader(manager).loadAsync('assets/hdri/rooftop_day_1k.hdr'), createRoom(load),
    vrmL.loadAsync('assets/character/AvatarSample_A.vrm'),
    skinTex('assets/character/body_tee.jpg'), skinTex('assets/character/body_tee_nor.jpg', false),
    skinTex('assets/character/face.jpg'), skinTex('assets/character/knit_nor.jpg', false), skinTex('assets/character/knit_ao.jpg', false), ...[1, 2, 3, 4].map((i) => skinTex(`assets/character/hair_0${i}.jpg`)),
  ]);
  mark('assets'); ui.msg.textContent = '正在打開窗簾'; await new Promise((r) => setTimeout(r, 30));
  scene.add(room.group);
  const nb = room.notebook.group, tb = room.textbook.group; nb.rotation.y = Math.PI - .16; tb.rotation.y = Math.PI - .12;
  scene.updateMatrixWorld(true);

  // ---- 燈光 -----------------------------------------------------------------
  const sun = new THREE.DirectionalLight('#ffe2bb', 4.3);
  sun.target.position.set(.05, .8, .1); sun.position.copy(sun.target.position).addScaledVector(sunDir, 6);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -2.1, right: 2.1, top: 1.9, bottom: -1.7, near: .5, far: 10 });
  sun.shadow.bias = -.0006; sun.shadow.normalBias = .012; sun.shadow.radius = 3.2;
  const fill = new THREE.DirectionalLight('#fff4ea', 1.9); fill.position.set(-1.35, 2.35, 2.1); fill.target.position.set(.2, .9, -.1);
  // far 刻意設短，牆面與窗簾不會出現第二組影子
  // 補光也投射柔和陰影，下巴、瀏海與手臂下方才有立體感
  fill.castShadow = true; fill.shadow.mapSize.set(1536, 1536); fill.shadow.radius = 4.5; fill.shadow.bias = -.0008; fill.shadow.normalBias = .010;
  Object.assign(fill.shadow.camera, { left: -1.9, right: 1.5, top: 1.25, bottom: -1.15, near: .3, far: 3.42 });
  scene.add(sun, sun.target, fill, fill.target);

  sun.shadow.autoUpdate = fill.shadow.autoUpdate = false;
  const backdrop = createBackdrop();
  backdrop.position.set(-.55, 2.35, -8); scene.add(backdrop);

  VRMUtils.removeUnnecessaryVertices(vrmG.scene);
  camera.position.copy(view.pos); camera.lookAt(view.target);
  const girl = createCharacter(vrmG.userData.vrm, { tex: { body, bodyNor, face, knit, knitAo, hair }, notebook: room.notebook, textbook: room.textbook, penPrefab: room.penPrefab, mug: room.mug, scene, camera });
  for (let i = 0; i < 90; i++) girl.update(1 / 30);

  mark('girl');
  const steam = createSteam(), dust = createDust(sunDir), post = new Pipeline(renderer); steam.visible = dust.visible = false; scene.add(steam, dust);

  // ---- 時段：設定燈光與天空，再從房間中央擷取兩次，得到該時段真正的室內反射光 ------------------
  const pm = new THREE.PMREMGenerator(renderer);
  hdr.mapping = THREE.EquirectangularReflectionMapping; const hdrEnv = pm.fromEquirectangular(hdr).texture; hdr.dispose();
  let mood = null, moodName = '', cityRT = null, envRT = null;
  const applyMood = (name) => {
    mood = MOODS[name]; moodName = name; const u = backdrop.material.uniforms, k = mood.sky;
    sunDir.set(...mood.sunDir).normalize(); sun.position.copy(sun.target.position).addScaledVector(sunDir, 6);
    sun.color.set(mood.sun[0]); sun.intensity = mood.sun[1]; fill.color.set(mood.fill[0]); fill.intensity = mood.fill[1];
    for (const [n, v] of [['uTop', k.top], ['uMid', k.mid], ['uLow', k.low], ['uLit', k.lit], ['uShade', k.shade], ['uGlow', k.glow]]) u[n].value.set(...v);
    u.uGain.value = k.gain; u.uNight.value = k.night; cityRT?.dispose(); cityRT = bakeCity(renderer, sunDir, mood.city); u.tCity.value = cityRT.texture;
    room.curtains.forEach((m) => { m.emissive.set(mood.curtain[0]); m.emissiveIntensity = mood.curtain[1]; });
    dust.material.uniforms.uAmt.value = mood.dust; room.glass.material.uniforms.uAmt.value = mood.gloss; steam.material.uniforms.uAmt.value = .25 + .75 * mood.gloss; post.uniforms.uExposure.value = mood.exposure;
    girl.root.visible = steam.visible = dust.visible = false; sun.shadow.needsUpdate = fill.shadow.needsUpdate = true;
    scene.environment = hdrEnv; scene.environmentIntensity = mood.hdr;
    for (let i = 0; i < 2; i++) {
      const old = envRT; envRT = pm.fromScene(scene, 0, .05, 30, { size: 256, position: new THREE.Vector3(-.1, 1.15, .75) });
      scene.environment = envRT.texture; scene.environmentIntensity = mood.env; old?.dispose();
    }
    girl.root.visible = steam.visible = dust.visible = true; post.reset = 1;
  };
  applyMood(currentMood());
  mark('mood');
  bakeContact(renderer, scene, room.desk, { y: DESK_Y + .0008, x0: -1.63, x1: 1.27, z0: -.12, z1: 1.24 });

  mark('contact');

  // ---- 尺寸與畫質 -------------------------------------------------------------
  // 固定以 1920×1080 的像素量完整繪製；視窗較小時就用螢幕的實際像素。
  // 以實際像素計算，所以 Windows 縮放或瀏覽器縮放都不會影響清晰度
  const res = { maxPixels: 1920 * 1080, fps: 30 };
  const resize = () => {
    const w = innerWidth, h = innerHeight, dpr = devicePixelRatio || 1; camera.aspect = w / h;
    // 直式或較窄的視窗：拉大視角並把鏡頭轉向人物
    const narrow = THREE.MathUtils.clamp((16 / 9 - camera.aspect) / 1.2, 0, 1);
    camera.fov = 31 + narrow * 9; view.shift = narrow * .42; camera.updateProjectionMatrix();
    renderer.setPixelRatio(dpr * Math.min(1, Math.sqrt(res.maxPixels / (w * h * dpr * dpr)))); renderer.setSize(w, h, false); post.setSize(renderer.domElement.width, renderer.domElement.height, 1);
  };
  let resizeTimer = 0;
  addEventListener('resize', () => { if (dbg.stop) return; resize(); clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (!dbg.stop) calibrate(0); }, 350); }); resize();

  // ---- 滑鼠視差 ---------------------------------------------------------------
  const ptr = new THREE.Vector2(), cur = new THREE.Vector2(); const calm = matchMedia('(prefers-reduced-motion: reduce)').matches ? .3 : 1;
  addEventListener('pointermove', (e) => ptr.set(e.clientX / innerWidth * 2 - 1, e.clientY / innerHeight * 2 - 1));
  document.addEventListener('pointerleave', () => ptr.set(0, 0));

  let time = 0, tick = 0; const dbg = { free: false, noPost: false };
  const frame = (dt) => {
    time += dt; shared.uTime.value = time; shared.uWind.value = .75 + .45 * Math.sin(time * .23) + .2 * Math.sin(time * .61 + 1);
    girl.update(dt); steam.userData.update(time); dust.userData.update(time);
    // 雲飄過時日光緩緩明暗
    const c = .93 + .07 * Math.sin(time * .11) + .04 * Math.sin(time * .27 + 2); sun.intensity = mood.sun[1] * c;
    steam.position.copy(room.mug.position); steam.position.y += .09;
    if (!dbg.free) {
      cur.x = damp(cur.x, ptr.x, 2.6, dt); cur.y = damp(cur.y, ptr.y, 2.6, dt);
      if (cur.distanceToSquared(ptr) < 1e-6) cur.copy(ptr); // 完全停住，累積的細節才會維持銳利
      const ix = cur.x, iy = cur.y;
      camera.position.set(view.pos.x + (view.shift || 0) + ix * view.amp.x * calm, view.pos.y - iy * view.amp.y * calm, view.pos.z);
      camera.lookAt(view.target.x + (view.shift || 0) + ix * .015, view.target.y, view.target.z);
    }
    // 兩盞燈的陰影輪流更新，動作很慢，看不出差別
    sun.shadow.radius = 3.2 + (tick % 16) * .001; fill.shadow.radius = 4.5 + (tick % 16) * .001;
    sun.shadow.needsUpdate = tick % 2 === 0; fill.shadow.needsUpdate = tick++ % 2 === 1;
    post.uniforms.uTime.value = time % 10; post.render(scene, camera);
  };

  // 解析度固定，只依顯示卡實測速度決定幀率（60、30 或 20），鎖定後間隔才會均勻
  const calibrate = (dt) => {
    const gl = renderer.getContext(), px = new Uint8Array(4), sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    for (let i = 0; i < 2; i++) frame(dt); sync();
    const t0 = performance.now(); for (let i = 0; i < 6; i++) frame(dt); sync();
    dbg.ms = (performance.now() - t0) / 6; res.fps = dbg.ms < 14.5 ? 60 : dbg.ms < 34 ? 30 : 20;
  };

  // 執行中若持續偏慢，重新量測顯示卡再決定幀率：
  // 分頁在背景或被遮住時瀏覽器會自己降速，那種慢和顯示卡無關
  let last = performance.now(), win = [], slow = 0, checked = 0, raf = 0;
  const loop = (now) => {
    if (dbg.stop) return; raf = requestAnimationFrame(loop);
    if (res.fps < 60 && now - last < 1000 / res.fps - 6) return; // 鎖定幀率，間隔才會均勻
    const dt = (now - last) / 1000; last = now;
    if (dt > .15) { win = []; slow = 0; frame(.1); return; }
    frame(dt); win.push(dt);
    if (win.length >= 90) {
      const mid = win.sort((x, y) => x - y)[45]; dbg.fps = 1 / mid; win = []; slow = mid > 1.3 / res.fps ? slow + 1 : 0;
      if (slow >= 2 && now - checked > 15000) { checked = now; slow = 0; calibrate(0); last = performance.now(); }
    }
  };
  // 開啟當下若顯示卡正忙，量到的結果會偏低；過一會兒再測，恢復該有的幀率
  let retries = 3; const recheck = () => { if (!dbg.stop && !document.hidden && res.fps < 30) { calibrate(0); last = performance.now(); } if (--retries > 0) setTimeout(recheck, 15000); };
  setTimeout(recheck, 12000);
  // ---- 切換時段：先留住目前畫面，在底下換好光線，再慢慢淡出 ------------------------------
  const switchMood = (name = currentMood()) => {
    if (dbg.stop || name === moodName) return; // 暫停中不必換，恢復時會補上
    const c = document.createElement('canvas'), el = renderer.domElement; c.width = el.width; c.height = el.height; c.className = 'mood-fade';
    frame(0); c.getContext('2d').drawImage(el, 0, 0); el.after(c);
    requestAnimationFrame(() => setTimeout(() => {
      applyMood(name); for (let i = 0; i < 3; i++) frame(0); last = performance.now();
      c.style.opacity = 0; setTimeout(() => c.remove(), 2200);
    }, 0));
  };
  addEventListener('mood:change', () => switchMood()); setInterval(() => switchMood(), 20000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) switchMood(); });
  Object.assign(dbg, { THREE, scene, camera, renderer, girl, room, view, sun, fill, backdrop, post, frame, resize, calibrate, res, applyMood, switchMood, run() { dbg.stop = false; last = performance.now(); cancelAnimationFrame(raf); raf = requestAnimationFrame(loop); } });
  addEventListener('focus:done', girl.greet); addEventListener('focus:rest', (e) => girl.setRest(e.detail)); girl.setRest(isResting());
  window.__room = dbg;
  calibrate(1 / 60); frame(1 / 60); mark('first'); dbg.timing = marks.slice(1).map(([k, t], i) => `${k} ${Math.round(t - marks[i][1])}ms`); dbg.stop = true;
  // 由 scene.js 決定何時播放：切到影片時暫停，才不會白白佔用顯示卡
  return {
    pause() { dbg.stop = true; }, leave() {},
    resume() { if (!dbg.stop) return; resize(); if (currentMood() !== moodName) applyMood(currentMood()); frame(0); dbg.run(); },
  };
}
export const ready = init();
