import * as THREE from 'three';
import { VRMUtils } from '@pixiv/three-vrm';
import { clamp, damp, lerp, smooth, mulberry } from './util.js';
import { NOTE } from './books.js';
import { DESK_Y } from './room.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const FINGERS = ['Index', 'Middle', 'Ring', 'Little'], JOINTS = ['Proximal', 'Intermediate', 'Distal'];

// ---- 材質：把卡通著色換成半寫實 PBR -------------------------------------------
// 皮膚與布料使用「包裹式」漫射，讓明暗交界柔和並帶一點血色
function wrapDiffuse(mat, wrap, tint) {
  mat.onBeforeCompile = (s) => {
    const chunk = THREE.ShaderChunk.lights_physical_pars_fragment.replace(
      'vec3 irradiance = dotNL * directLight.color;',
      `float rawNL = dot( geometryNormal, directLight.direction );
       vec3 wrapNL = pow( vec3( saturate( ( rawNL + ${wrap.toFixed(3)} ) / ${(1 + wrap).toFixed(3)} ) ), vec3( ${tint.map((x) => x.toFixed(3)).join(',')} ) );
       vec3 irradiance = wrapNL * directLight.color;`)
      // 高光仍用原本的 N·L，否則逆光邊緣會爆亮
      .replace('reflectedLight.directSpecular += irradiance * specularBRDF', 'reflectedLight.directSpecular += dotNL * directLight.color * specularBRDF');
    s.fragmentShader = s.fragmentShader.replace('#include <lights_physical_pars_fragment>', chunk);
  };
  return mat;
}

function convertMaterials(vrm, tex) {
  const cache = new Map();
  const conv = (m) => {
    if (cache.has(m.uuid)) return cache.get(m.uuid);
    const n = m.name, base = { name: n, map: m.map ?? null, side: m.side, transparent: m.transparent, alphaTest: m.alphaTest, depthWrite: m.depthWrite };
    // 換上 tools/make_textures.py 產生的貼圖
    const isBody = /Body.*SKIN/.test(n); if (isBody) base.map = tex.body; if (/Face_00_SKIN/.test(n)) base.map = tex.face; const hi = n.match(/HAIR_0(\d)/); if (hi) base.map = tex.hair[hi[1] - 1];
    let o;
    if (/SKIN/.test(n)) {
      o = wrapDiffuse(new THREE.MeshStandardMaterial({ ...base, normalMap: isBody ? tex.bodyNor : m.normalMap ?? null, roughness: isBody ? .75 : .62, color: isBody ? '#ffffff' : '#fae4d8' }), .32, [1.0, 1.18, 1.26]);
      o.normalScale.setScalar(.6); o.envMapIntensity = 1.0;
    } else if (/HAIR/.test(n)) {
      o = wrapDiffuse(new THREE.MeshStandardMaterial({ ...base, normalMap: m.normalMap ?? null, roughness: .46, color: '#ffffff' }), .3, [1, 1.1, 1.15]);
      o.normalScale.setScalar(.9);
    } else if (/Tops/.test(n)) {
      for (const t of [tex.knit, tex.knitAo]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(9, 9); }
      o = wrapDiffuse(new THREE.MeshStandardMaterial({ ...base, normalMap: tex.knit, bumpMap: null, roughness: .95, color: '#f0dab4' }), .15, [1, 1.08, 1.15]);
      o.normalScale.setScalar(.9);
      const prev = o.onBeforeCompile; o.onBeforeCompile = (s) => { // 針目凹處略暗，遠看也有織紋
        prev(s); s.uniforms.tKnit = { value: tex.knitAo };
        s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D tKnit;')
          .replace('#include <map_fragment>', '#include <map_fragment>\n diffuseColor.rgb *= mix(1., texture2D(tKnit, vNormalMapUv).r * 1.12, .75);');
      };
    } else if (/Bottoms|Shoes/.test(n)) {
      o = new THREE.MeshStandardMaterial({ ...base, roughness: .85, color: '#8f8a92' });
    } else if (/EyeHighlight/.test(n)) {
      o = new THREE.MeshBasicMaterial({ ...base, color: '#ffffff' });
    } else if (/Eyeline|Eyelash|FaceBrow/.test(n)) {
      o = new THREE.MeshBasicMaterial({ ...base, color: /Brow/.test(n) ? '#40383a' : '#4a4042' }); // 睫毛與眼線不受光，低頭時眼神才清楚
    } else if (/FaceMouth/.test(n)) {
      o = new THREE.MeshStandardMaterial({ ...base, roughness: .6, color: '#c47a70' }); // 唇線加深，正常距離才看得出微笑
    } else if (/EyeWhite/.test(n)) {
      o = new THREE.MeshStandardMaterial({ ...base, roughness: .6, color: '#cfc4c0' });
    } else if (/EyeIris/.test(n)) {
      o = new THREE.MeshStandardMaterial({ ...base, roughness: .22, emissive: '#ffffff', emissiveMap: m.map, emissiveIntensity: .16 });
    } else {
      o = wrapDiffuse(new THREE.MeshStandardMaterial({ ...base, roughness: .8 }), .5, [1, 1.1, 1.15]);
    }
    o.renderOrder = m.renderOrder; cache.set(m.uuid, o); return o;
  };
  vrm.scene.traverse((o) => {
    if (!o.isMesh) return;
    // three-vrm 會另外附上描邊材質，半寫實風格不需要
    const src = Array.isArray(o.material) ? o.material[0] : o.material;
    if (Array.isArray(o.material)) o.geometry.clearGroups();
    o.material = conv(src); o.castShadow = !/Eye|Brow|lash|line|Mouth/i.test(src.name); o.receiveShadow = !/Eye(White|Iris|High|Extra)|Mouth|Brow|lash|line/i.test(src.name);
    o.frustumCulled = false;
  });
}

// 把貼身內搭改成寬鬆 T 恤：正面改為從領口自然垂下的平順布面
function drapeTee(vrm) {
  vrm.scene.traverse((o) => {
    if (!o.isMesh || !/Body.*SKIN/.test(o.material.name)) return;
    const g = o.geometry, P = g.attributes.position; let touched = false; const hit = new Uint8Array(P.count);
    for (let i = 0; i < P.count; i++) {
      const x = P.getX(i), y = P.getY(i), z = P.getZ(i), ax = Math.abs(x);
      if (z > -.02 || y > 1.235 || y < .93 || ax > .10) continue;
      const front = y > 1.15 ? lerp(-.110, -.0585, (y - 1.15) / .085) : -.110;
      const k = (1 - smooth(.070, .100, ax)) * (1 - smooth(1.215, 1.235, y)) * smooth(1.02, 1.07, y);
      P.setZ(i, lerp(z, front + x * x * 1.1, k)); hit[i] = 1; touched = true;
    }
    if (!touched) return; P.needsUpdate = true;
    const N0 = g.attributes.normal, old = N0.clone(); g.computeVertexNormals(); const N = g.attributes.normal;
    for (let i = 0; i < P.count; i++) if (!hit[i]) N.setXYZ(i, old.getX(i), old.getY(i), old.getZ(i));
  });
  // 這個場景不需要胸部的彈簧物理
  const sm = vrm.springBoneManager; if (sm) [...sm.joints].forEach((j) => { if (/Bust/i.test(j.bone.name)) sm.deleteJoint(j); });
}

// 範例模型在兩側耳朵上方、前後髮束之間有一道 V 形空隙，會直接看到頭皮。
// 取相鄰髮束的複本，繞著髮旋轉進空隙；骨架權重不變，所以會跟著原本的頭髮物理擺動
const EAR_HAIR = [ // [原髮束編號, 往後轉的角度（度）, 相對髮旋的外擴比例, 經過耳朵時往外撥的距離]
  [11, 11, .992, .0095], [12, -11, .984, .0070], [10, 19, .976, .0045], // 左側
  [24, 11, .992, .0095], [25, -11, .984, .0070], [22, 19, .976, .0045], // 右側
];
function fillEarHair(vrm) {
  const strands = [];
  vrm.scene.traverse((o) => { const m = Array.isArray(o.material) ? o.material[0] : o.material; if (o.isSkinnedMesh && /HAIR/.test(m.name)) strands.push(o); });
  if (strands.length !== 73) { console.warn('髮束數量與預期不同，略過補髮'); return; }
  const crown = V(0, 1.555, .010), Y = V(0, 1, 0), v = V();
  for (const [i, deg, grow, push] of EAR_HAIR) {
    const src = strands[i], g = src.geometry.clone(), P = g.attributes.position, N = g.attributes.normal;
    g.computeBoundingBox(); const side = g.boundingBox.min.x + g.boundingBox.max.x < 0 ? -1 : 1, a = THREE.MathUtils.degToRad(deg) * -side;
    for (let k = 0; k < P.count; k++) {
      v.fromBufferAttribute(P, k).sub(crown).applyAxisAngle(Y, a); v.x *= grow; v.z *= grow; v.add(crown);
      // 經過耳朵時整束往外撥，保留髮束厚度，耳朵才不會穿出來
      v.x += side * push * smooth(1.480, 1.425, v.y) * smooth(-.040, .005, v.z) * smooth(.085, .040, v.z);
      P.setXYZ(k, v.x, v.y, v.z); v.fromBufferAttribute(N, k).applyAxisAngle(Y, a); N.setXYZ(k, v.x, v.y, v.z);
    }
    const m = src.clone(); m.geometry = g; m.name = `earHair_${i}`; src.parent.add(m);
  }
}

// 下顎線：原模型是直線收尖的 V 形，改成較圓的弧線，尖端略往上收。
// 嘴巴與脖子接縫不動；表情是相對位移，所以不受影響
const JAW = { bottom: 1.3178, top: 1.378, round: .46, lift: .0045 };
function mergedNormals(g) { // 位置相同的頂點共用法線，貼圖接縫處才不會出現折線
  const t = new THREE.BufferGeometry(); t.setAttribute('position', g.attributes.position); t.setIndex(g.index); t.computeVertexNormals();
  const P = g.attributes.position, N = t.attributes.normal, sum = new Map(), key = (i) => `${P.getX(i).toFixed(5)},${P.getY(i).toFixed(5)},${P.getZ(i).toFixed(5)}`;
  for (let i = 0; i < P.count; i++) { const k = key(i), v = sum.get(k) ?? V(0, 0, 0); v.x += N.getX(i); v.y += N.getY(i); v.z += N.getZ(i); sum.set(k, v); }
  sum.forEach((v) => v.normalize()); return Array.from({ length: P.count }, (_, i) => sum.get(key(i)));
}
function softenJaw(vrm) {
  const name = (o) => (Array.isArray(o.material) ? o.material[0] : o.material).name, neck = [], faces = [], v = V();
  vrm.scene.traverse((o) => {
    if (!o.isMesh) return; const P = o.geometry.attributes.position;
    if (/Face_00_SKIN/.test(name(o))) faces.push(o);
    if (/Body_00_SKIN/.test(name(o))) for (let i = 0; i < P.count; i++) if (P.getY(i) > 1.27 && P.getY(i) < 1.42) neck.push(V().fromBufferAttribute(P, i));
  });
  for (const o of faces) {
    const g = o.geometry, P = g.attributes.position, before = mergedNormals(g), seam = [], moved = new Uint8Array(P.count);
    for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i); if (neck.some((q) => q.distanceToSquared(v) < 4e-8)) seam.push(v.clone()); }
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i); if (v.y > JAW.top) continue;
      const t = clamp((v.y - JAW.bottom) / (JAW.top - JAW.bottom), .02, 1), w0 = .068 * t ** (.72 - .30 * t), w1 = .068 * Math.sqrt(1 - (1 - t) ** 2);
      let keep = 1; for (const q of seam) keep = Math.min(keep, smooth(.002, .024, q.distanceTo(v)));
      const edge = smooth(.30, .85, Math.abs(v.x) / w0), fade = smooth(1, .72, t);
      v.x *= 1 + (Math.min(w1 / w0, 1.9) - 1) * JAW.round * edge * keep * fade;
      v.y += JAW.lift * (1 - t) ** 2.4 * keep; P.setXYZ(i, v.x, v.y, v.z); moved[i] = 1;
    }
    P.needsUpdate = true; const after = mergedNormals(g), N = g.attributes.normal;
    for (let i = 0; i < P.count; i++) if (moved[i]) { v.fromBufferAttribute(N, i).add(after[i]).sub(before[i]).normalize(); N.setXYZ(i, v.x, v.y, v.z); }
  }
}

// ---- 小工具 -----------------------------------------------------------------
const _m = new THREE.Matrix4(), _x = V(), _y = V(), _z = V();
function basis(dir, normal, out) {
  _x.copy(dir).normalize(); _y.copy(normal).addScaledVector(_x, -normal.dot(_x)).normalize(); _z.crossVectors(_x, _y);
  return out.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
}
const euler = (x, y, z) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, 'XYZ'));

export function createCharacter(vrm, { tex, notebook, textbook, penPrefab, mug, scene, camera }) {
  fillEarHair(vrm); softenJaw(vrm); convertMaterials(vrm, tex); drapeTee(vrm); VRMUtils.rotateVRM0(vrm);
  const root = new THREE.Group(); root.add(vrm.scene); scene.add(root);
  root.position.set(.20, 0, -.30); root.rotation.y = -.10; root.scale.setScalar(1.08);
  const hum = vrm.humanoid, bone = (n) => hum.getNormalizedBoneNode(n);
  hum.autoUpdateHumanBones = true;

  // 記下 T-pose 的關節位置（vrm.scene 區域座標：前方 -Z，她的右手 +X）
  root.updateMatrixWorld(true);
  const local = (o, v = V()) => vrm.scene.worldToLocal(o.getWorldPosition(v));
  const arms = {};
  for (const side of ['left', 'right']) {
    const s = side === 'left' ? -1 : 1, up = bone(side + 'UpperArm'), lo = bone(side + 'LowerArm'), ha = bone(side + 'Hand');
    const a = local(up), b = local(lo), c = local(ha), n0 = V(0, s, 0), d1 = b.clone().sub(a), d2 = c.clone().sub(b);
    arms[side] = {
      s, up, lo, ha, L1: d1.length(), L2: d2.length(), r1: basis(d1, n0, new THREE.Quaternion()).invert(), r2: basis(d2, n0, new THREE.Quaternion()).invert(),
      axis: d2.clone().normalize(), rh: basis(V(s, 0, 0), V(0, -1, 0), new THREE.Quaternion()).invert(), pos: V(), quat: new THREE.Quaternion(), pole: V(),
    };
  }

  // ---- 坐姿 -----------------------------------------------------------------
  const hips = bone('hips'), hipY = .505;
  hips.position.set(hips.position.x, hipY, hips.position.z);
  for (const [n, s] of [['left', -1], ['right', 1]]) {
    bone(n + 'UpperLeg').quaternion.copy(euler(1.50, s * -.05, s * .05)); bone(n + 'LowerLeg').quaternion.copy(euler(-1.50, 0, 0)); bone(n + 'Foot').quaternion.copy(euler(.02, 0, 0));
  }

  // ---- 手指 -----------------------------------------------------------------
  const curl = (side, table) => {
    const s = side === 'left' ? 1 : -1;
    for (const f of FINGERS) { const v = table[f]; JOINTS.forEach((j, i) => bone(side + f + j)?.quaternion.copy(euler(0, (i === 0 ? (v[3] ?? 0) : 0) * -s, v[i] * s))); }
    const t = table.Thumb; bone(side + 'ThumbMetacarpal')?.quaternion.copy(euler(t[0][0], t[0][1] * -s, t[0][2] * s));
    bone(side + 'ThumbProximal')?.quaternion.copy(euler(0, t[1] * -s, 0)); bone(side + 'ThumbDistal')?.quaternion.copy(euler(0, t[2] * -s, 0));
  };
  // 三指握筆：食指順著筆桿按在上面、拇指在側邊、中指在下面托住，無名指和小指收進掌心。
  // 前三指的角度由最佳化求得，指腹剛好貼在筆桿表面
  const PEN = { Index: [.048, .706, .282, -.107], Middle: [.334, .686, .274, .032], Ring: [.58, 1.55, .85, .05], Little: [.55, 1.6, .9, .02], Thumb: [[-.186, -.541, .129], 0, 0] };
  const FLAT = { Index: [.10, .16, .10, .07], Middle: [.12, .18, .12, .01], Ring: [.16, .22, .14, -.05], Little: [.20, .26, .16, -.13], Thumb: [[0, .15, .12], .05, .05] };
  curl('right', PEN); curl('left', FLAT);

  // ---- 筆 -------------------------------------------------------------------
  // 筆是獨立物件，在「手中」與「擱在筆記本上」兩個姿勢之間過渡
  const pen = new THREE.Group(); const pm = penPrefab.clone(); pm.position.set(0, 0, 0); pen.add(pm); scene.add(pen);
  const penCfg = { grip: V(.096, -.033, -.018), dir: V(-.66, .66, -.36).normalize(), tip: .029 }, penHalf = .0865;
  const penHand = new THREE.Object3D(); arms.right.ha.add(penHand);
  const tipLocal = V();
  const placePen = () => { // pen_blue 沿 x 軸，筆尖在 -x 端
    tipLocal.copy(penCfg.grip).addScaledVector(penCfg.dir, -penCfg.tip);
    penHand.quaternion.setFromUnitVectors(V(1, 0, 0), penCfg.dir); penHand.position.copy(tipLocal).addScaledVector(penCfg.dir, penHalf / root.scale.x);
  };
  placePen();
  const penDesk = { pos: V(.090, DESK_Y + .0178, .198), quat: new THREE.Quaternion().setFromUnitVectors(V(1, 0, 0), V(-.975, 0, .222).normalize()) };
  const penDeskTip = V(-penHalf, 0, 0).applyQuaternion(penDesk.quat).add(penDesk.pos);

  // ---- IK -------------------------------------------------------------------
  const qs = () => new THREE.Quaternion(), q1 = qs(), q2 = qs(), qh = qs(), qp = qs(), qr = qs(), tw = qs(), I = qs(), sceneQ = qs();
  const S = V(), T = V(), D = V(), P = V(), E = V(), d1 = V(), d2 = V(), N = V();
  const parentQ = (o, out) => out.copy(sceneQ).multiply(o.parent.getWorldQuaternion(qr));
  const solve = (arm) => {
    arm.up.parent.updateWorldMatrix(true, false); vrm.scene.getWorldQuaternion(sceneQ).invert();
    local(arm.up, S); T.copy(arm.pos); D.subVectors(T, S);
    const max = (arm.L1 + arm.L2) * .995, d = clamp(D.length(), .08, max); D.normalize(); T.copy(S).addScaledVector(D, d);
    const a = (arm.L1 ** 2 + d * d - arm.L2 ** 2) / (2 * d), h = Math.sqrt(Math.max(0, arm.L1 ** 2 - a * a));
    P.copy(arm.pole).addScaledVector(D, -arm.pole.dot(D)).normalize(); E.copy(S).addScaledVector(D, a).addScaledVector(P, h);
    d1.subVectors(E, S).normalize(); d2.subVectors(T, E).normalize(); N.crossVectors(d1, d2).normalize();
    basis(d1, N, q1).multiply(arm.r1); basis(d2, N, q2).multiply(arm.r2); qh.copy(arm.quat);
    // 把手腕扭轉的一半分給前臂，避免袖口擰成糖果紙
    qr.copy(q2).invert().multiply(qh); const p = arm.axis.x * qr.x + arm.axis.y * qr.y + arm.axis.z * qr.z;
    tw.set(arm.axis.x * p, arm.axis.y * p, arm.axis.z * p, qr.w).normalize(); if (tw.w < 0) tw.set(-tw.x, -tw.y, -tw.z, -tw.w);
    q2.multiply(I.identity().slerp(tw, .55));
    parentQ(arm.up, qp); arm.up.quaternion.copy(qp.invert()).multiply(q1);
    arm.lo.quaternion.copy(q1.invert()).multiply(q2); arm.ha.quaternion.copy(q2.invert()).multiply(qh);
  };
  const handQuat = (arm, F, Nn, out) => basis(F, Nn, out).multiply(arm.rh);

  // ---- 可調姿勢參數 -----------------------------------------------------------
  const pose = {
    lean: -.10, headPitch: -.14, headYaw: 0,
    writeF: V(-.582, 0, -.813), writeN: V(-.572, -.711, .409), // 手的小指側靠在紙上，掌心朝左下
     writePole: V(.72, -.62, .30),
    restF: V(.42, -.10, -.90), restN: V(.12, -.99, 0), restPole: V(-.78, -.60, .30), restWorld: V(.265, DESK_Y + .031, .075),
  };

  // 握杯把：四指穿過杯把、拇指壓在上方
  const GRIP = { Index: [.80, 1.20, .60, .02], Middle: [.90, 1.25, .60, 0], Ring: [1.0, 1.25, .60, 0], Little: [1.05, 1.2, .60, 0], Thumb: [[-.15, -.10, .25], -.35, -.40] };
  const mix = (a, b, t) => (Array.isArray(a) ? a.map((x, i) => mix(x, b[i] ?? 0, t)) : lerp(a, b, t));
  const mixTable = (a, b, t) => Object.fromEntries(Object.keys(a).map((k) => [k, mix(a[k], b[k], t)]));

  // 平常與微笑時的表情混合值
  const CALM = { relaxed: .08, happy: 0 }, SMILE = { relaxed: .92, happy: .06 };

  // ---- 行為狀態 ---------------------------------------------------------------
  const rnd = mulberry(77);
  const st = {
    line: 3, u: NOTE.left, mode: 'write', t: 0, dur: 0, next: 0, wrote: 0, leaf: 0, didCommit: false,
    tip: V(), hand: V(), lift: 0, headP: pose.headPitch, headY: 0, headR: 0, lean: 0, lookW: V(), blink: 0, blinkT: 2, blinkPhase: -1, lid: .2, time: 0, still: 0, smile: 0, twist: 0, rest: false, penOnDesk: false, penW: 0, restI: 0, look: V(),
  };
  const lineEnd = (i) => NOTE.left + (NOTE.right - NOTE.left) * (i % 5 === 4 ? .5 : .90);
  const gaze = new THREE.Object3D(); scene.add(gaze); if (vrm.lookAt) { vrm.lookAt.autoUpdate = false; vrm.lookAt.applier = { applyYawPitch() {} }; }
  // 內建的視線範圍很小，讀書時看起來像直視前方，所以自己算眼球角度
  const eye = { yaw: 0, pitch: -.1, down: -.16, up: .10, side: .11 };
  const aimEyes = (dt) => {
    const hd = bone('head'); hd.updateWorldMatrix(true, false); hd.worldToLocal(tmp.copy(st.lookW)).sub(tmp2.set(0, .061, -.031));
    eye.pitch = damp(eye.pitch, clamp(Math.atan2(tmp.y, Math.hypot(tmp.x, tmp.z)) * (st.mode === 'smile' ? .9 : .55), eye.down, eye.up), 16, dt);
    eye.yaw = damp(eye.yaw, clamp(Math.atan2(-tmp.x, -tmp.z) * (st.mode === 'smile' ? .9 : .35), -eye.side, eye.side), 16, dt);
    for (const n of ['leftEye', 'rightEye']) bone(n)?.quaternion.copy(euler(eye.pitch, eye.yaw, 0));
  };
  const go = (mode, dur) => { st.mode = mode; st.t = 0; st.dur = dur; };

  const tipTarget = V(), pg = V(), tmp = V(), tmp2 = V(), handT = V(), qWrite = qs(), qTurn = qs(), qRest = qs(), qChin = qs(), qMug = qs();
  const blend = { write: 1, turn: 0, chin: 0, rest: 0 };

  // ---- 休息：依序伸懶腰、放鬆、喝咖啡、看看你 ----------------------------------------------
  const REST = ['stretch', 'relax', 'sip', 'relax', 'smile', 'relax', 'sip', 'relax'], REST_TIME = { stretch: 6.2, sip: 8.6, smile: 3.8 };
  const LOOKS = [V(-.25, .74, .10), V(-.10, .73, .42), V(.46, .78, .50), V(-.45, .82, .55), V(.10, .95, 1.4)];
  const nextRest = () => { const k = REST[st.restI++ % REST.length]; if (k === 'relax') st.look.copy(LOOKS[Math.floor(rnd() * LOOKS.length)]); go(k, REST_TIME[k] ?? 4 + rnd() * 3); };
  const nextLine = () => { if (st.line + 1 >= NOTE.lines) go('fresh', 1.6); else { st.line++; st.u = NOTE.left; go('write', 0); } };
  const aimHead = (target, L, k) => { // 轉頭看向某個位置，k 為轉動比例
    const hd = bone('head'); hd.updateWorldMatrix(true, false); local(hd, handT); vrm.scene.worldToLocal(tmp2.copy(target)).sub(handT);
    return [clamp(Math.atan2(-tmp2.x, -tmp2.z), -.8, .8) * k, Math.atan2(tmp2.y, Math.hypot(tmp2.x, tmp2.z)) * k - L * 2.65];
  };

  // ---- 咖啡杯：由杯子的位置決定手的位置，兩者才會完全貼合 ----------------------------------
  const kS = 1 / root.scale.x, sceneRot = vrm.scene.getWorldQuaternion(qs()), HANDLE = -1.0; // 杯把朝向她，伸手就能扣住
  const mugPos = mug.position.clone(), mugHome = vrm.scene.worldToLocal(mugPos.clone()), mugQ = qs(), tiltQ = qs(), turnQ = qs(), gripQ = qs(), mugL = V(), mouth = V(), rim = V();
  const gF = V(-.42, -.12, -.90), gN = V(-.90, .05, .42), yaw = (a) => qs().setFromAxisAngle(V(0, 1, 0), a);
  mug.quaternion.copy(sceneRot).multiply(yaw(HANDLE));
  const poseMug = (p, tilt) => { // p：0 在桌上，1 在嘴邊
    tiltQ.setFromAxisAngle(tmp2.set(1, 0, 0), tilt); const a = lerp(HANDLE, -.42, p); mugQ.copy(tiltQ).multiply(yaw(a)); turnQ.copy(tiltQ).multiply(yaw(a + .25)); // 手的朝向跟著杯把轉
    const hd = bone('head'); hd.updateWorldMatrix(true, false); vrm.scene.worldToLocal(hd.localToWorld(mouth.set(0, .0055, -.1055)));
    rim.set(0, .0945 * kS, .0375 * kS).applyQuaternion(tiltQ); mouth.sub(rim);
    mugL.lerpVectors(mugHome, mouth, p); mugL.z -= Math.sin(Math.PI * p) * .055; mugL.y += Math.sin(Math.PI * p) * .02;
    vrm.scene.localToWorld(mug.position.copy(mugL)); mug.quaternion.copy(sceneRot).multiply(mugQ);
  };

  function update(dt) {
    dt = Math.min(dt, .05); st.time += dt; st.t += dt; const t = st.time;

    // 番茄鐘完成：等手邊動作告一段落就抬頭微笑，之後回到同一行繼續寫
    const desk = ['write', 'newline', 'read', 'think'].includes(st.mode);
    if (st.greet && (desk || st.mode === 'relax')) { st.greet = false; st.resume = st.mode === 'write'; go('smile', 5); }
    else if (st.rest && !st.penOnDesk && desk) { st.resume = st.mode === 'write'; go('putdown', 1.7); }        // 開始休息：先把筆放下
    else if (!st.rest && st.penOnDesk && ['relax', 'smile'].includes(st.mode)) go('pickup', 1.6);             // 繼續專注：拿起筆

    // 決定目前動作：寫字 → 換行 → 偶爾思考、看課本、翻頁、看你一眼
    if (st.mode === 'write') {
      const pause = Math.sin(t * 1.3) + Math.sin(t * .47 + 1) > 1.55; // 寫到一半稍微停頓
      st.still = damp(st.still, pause ? 1 : 0, 6, dt); st.u += dt * .118 * smooth(.35, .8, st.t) * (1 - st.still) * (.8 + .35 * Math.sin(t * 2.1));
      if (st.u >= lineEnd(st.line)) {
        st.wrote++; const r = rnd();
        if (st.wrote % 8 === 0) go('turn', 3.4); else if (st.wrote % 4 === 0) go('read', 3.5 + rnd() * 2.5);
        else if (st.wrote === 2 || r > .82) go('smile', 3.6 + rnd() * 1.4); // 抬頭看鏡頭微笑；第一次安排在開場不久
        else if (r > .70) go('think', 3.6 + rnd() * 2.4); else go('newline', .55);
      }
    } else if (st.t >= st.dur) {
      if (st.mode === 'turn') { if (!st.didCommit) { textbook.setLeaf(1); textbook.commit(); } st.didCommit = false; go('read', 2.6); }
      else if (st.mode === 'putdown') { st.penOnDesk = true; nextRest(); }
      else if (st.penOnDesk && st.mode !== 'pickup') { if (st.rest) nextRest(); else go('pickup', 1.6); }
      else {
        st.penOnDesk = false;
        if (st.resume) { st.resume = false; go('write', 0); }
        else if (st.mode === 'fresh') { st.line = 0; st.u = NOTE.left; go('write', 0); }
        else nextLine(); // 寫滿一頁時字跡會淡出，換新的一頁
      }
    }
    const m = st.mode, writing = m === 'write' || m === 'newline', moving = m === 'putdown' || m === 'pickup';
    const reach = m === 'stretch' ? smooth(0, 1.7, st.t) * (1 - smooth(4.3, 6.1, st.t)) : 0;                                   // 伸懶腰的幅度
    const cup = m === 'sip' ? smooth(.1, 1.3, st.t) * (1 - smooth(6.9, 8.4, st.t)) : 0, lift = m === 'sip' ? smooth(1.4, 3.0, st.t) * (1 - smooth(5.0, 6.7, st.t)) : 0; // 手伸向杯子、舉杯
    notebook.fade.value = m === 'fresh' ? 1 - smooth(0, 1.2, st.t) : 1;

    // 筆尖：沿著橫線小幅書寫
    const active = m === 'write' ? (1 - st.still) * smooth(.35, .8, st.t) : 0;
    st.lift = damp(st.lift, m === 'write' ? .0 + st.still * .003 : writing ? .012 : .022, 9, dt);
    notebook.pagePoint(st.u, st.line, pg);
    pg.x += (Math.sin(t * 17) * .0016 + Math.sin(t * 29 + 1) * .0009) * active; pg.z += (Math.sin(t * 23 + .6) * .0026 + Math.sin(t * 13) * .0016) * active;
    pg.y += st.lift + Math.max(0, Math.sin(t * 11)) * .0015 * active; notebook.group.localToWorld(tipTarget.copy(pg));
    if (moving || st.penOnDesk) { tipTarget.copy(penDeskTip); tipTarget.y += .004 + (moving ? .02 * (1 - smooth(.3, .8, m === 'pickup' ? 1.6 - st.t : st.t)) : 0); }
    if (st.tip.lengthSq() === 0) st.tip.copy(tipTarget); const rate = m === 'write' ? lerp(6, 26, smooth(.2, 1, st.t)) : 6; // 換行時先平順移過去，到位才下筆
    st.tip.set(damp(st.tip.x, tipTarget.x, rate, dt), damp(st.tip.y, tipTarget.y, rate, dt), damp(st.tip.z, tipTarget.z, rate, dt));
    notebook.progress.value.set(st.line, st.u);

    // 軀幹：呼吸、前傾、重心微移
    const br = Math.sin(t * 1.55), sway = Math.sin(t * .31) * .012 + Math.sin(t * .17 + 2) * .010;
    const leanT = m === 'smile' ? .055 : m === 'think' ? .05 : m === 'turn' ? -.075 : m === 'relax' ? .06 : m === 'stretch' ? .02 + .13 * reach : m === 'sip' ? lerp(.03, -.05, cup) + .13 * lift : 0;
    st.lean = damp(st.lean, leanT, m === 'turn' || m === 'sip' ? 3.2 : 1.8, dt); st.twist = damp(st.twist, m === 'turn' ? .10 : m === 'sip' ? .10 * cup * (1 - lift) : 0, 3, dt); // 翻頁時身體跟著往前伸
    const L = pose.lean + st.lean; bone('hips').quaternion.copy(euler(L * .35, 0, 0));
    bone('spine').quaternion.copy(euler(L * .9 + br * .006, sway * .6 + st.twist, sway)); bone('chest').quaternion.copy(euler(L * .8 - br * .010, sway * .5 + st.twist, sway * .4));
    bone('upperChest')?.quaternion.copy(euler(L * .6 - br * .012, 0, 0));
    for (const [n, s] of [['left', -1], ['right', 1]]) bone(n + 'Shoulder').quaternion.copy(euler(0, s * .10 * (1 - reach), s * (-.03 + br * .012 + .30 * reach)));

    // 視線與頭部
    let hp = pose.headPitch, hy = 0, hr = .03;
    if (writing || m === 'fresh') { tmp.copy(st.tip); hy = (st.u - .5) * -.16; }
    else if (m === 'read' || m === 'turn') { const k = (t * .55) % 1; textbook.group.localToWorld(tmp.set((m === 'turn' ? .02 : -.06) + (k - .5) * .12, .02, -.08 + ((t * .035) % 1) * .16)); hp = -.12; hy = -.30; hr = -.02; }
    else if (m === 'think') { tmp.set(.05 + Math.sin(t * .5) * .1, .74, .62); hp = -.04; hy = -.12; hr = .10; }
    else if (moving) { tmp.copy(penDesk.pos); hp = -.10; }
    else if (m === 'relax') { tmp.copy(st.look); tmp.x += Math.sin(t * .6) * .03; [hy, hp] = aimHead(tmp, L, .62); hr = .05; }
    else if (m === 'stretch') { tmp.set(.1, 1.6, 1.2); hp = .10 * reach - L * 1.6; hr = .02; }
    else if (m === 'sip') { tmp.copy(mug.position); tmp.y += .05; [hy, hp] = aimHead(tmp, L, .55 * (1 - lift)); hp = lerp(hp, .03 + .10 * smooth(3.0, 3.8, st.t) * (1 - smooth(4.4, 5.0, st.t)) - L * 1.5, lift); hy *= 1 - lift; hr = 0; }
    else { // 看向鏡頭：依鏡頭實際位置算出轉頭角度，再扣掉身體前傾
      tmp.copy(camera.position); const hd = bone('head'); hd.updateWorldMatrix(true, false); local(hd, handT);
      vrm.scene.worldToLocal(tmp2.copy(tmp)).sub(handT);
      hy = clamp(Math.atan2(-tmp2.x, -tmp2.z), -.8, .8); hp = Math.atan2(tmp2.y, Math.hypot(tmp2.x, tmp2.z)) - L * 2.65 - .05; hr = .075;
    }
    if (st.lookW.lengthSq() === 0) st.lookW.copy(tmp);
    st.lookW.lerp(tmp, 1 - Math.exp(-7 * dt)); gaze.position.copy(st.lookW);
    st.headP = damp(st.headP, hp + Math.sin(t * .83) * .012, 3.2, dt); st.headY = damp(st.headY, hy + Math.sin(t * .41) * .02, 2.8, dt); st.headR = damp(st.headR, hr + Math.sin(t * .29) * .015, 2.4, dt);
    bone('neck').quaternion.copy(euler(st.headP * .42, st.headY * .42, st.headR * .4)); bone('head').quaternion.copy(euler(st.headP * .62, st.headY * .58, st.headR * .6));

    aimEyes(dt);

    // 右手：寫字或翻頁
    const R = arms.right; blend.turn = damp(blend.turn, m === 'turn' ? 1 : 0, 3.8, dt);
    handQuat(R, pose.writeF, pose.writeN, qWrite); R.quat.copy(qWrite); R.pole.copy(pose.writePole);
    vrm.scene.worldToLocal(R.pos.copy(st.tip)).sub(tmp2.copy(tipLocal).applyQuaternion(R.quat));
    if (m === 'turn') {
      const p = smooth(.75, 2.75, st.t); if (p > 0 && st.leaf === 0) textbook.begin(); st.leaf = p;
      if (p >= 1 && !st.didCommit) { textbook.setLeaf(1); textbook.commit(); st.didCommit = true; st.leaf = 0; } else if (!st.didCommit) textbook.setLeaf(p);
    } else st.leaf = 0;
    if (blend.turn > .002) {
      // 手捏著書頁靠近自己的外角，跟著書頁一起翻過去
      const a = Math.PI * (m === 'turn' && !st.didCommit ? smooth(.75, 2.75, st.t) : 1), w = textbook.w;
      tmp.set(Math.cos(a) * w * .84, .026 + Math.sin(a) * w * .74, textbook.h * .40);
      textbook.group.localToWorld(tmp); vrm.scene.worldToLocal(tmp);
      handQuat(R, tmp2.set(-.25, -.30, -.92), handT.set(-.45, -.88, .1), qTurn); handT.set(.105, -.030, 0).applyQuaternion(qTurn);
      const e = smooth(0, 1, blend.turn); R.pos.lerp(tmp.sub(handT), e); R.quat.slerp(qTurn, e);
    }
    // 休息時手離開筆，平放在筆記本上
    blend.rest = damp(blend.rest, st.penOnDesk && m !== 'pickup' || (m === 'putdown' && st.t > 1.05) ? 1 : 0, 5, dt); const wr = smooth(0, 1, blend.rest);
    if (wr > .001) {
      handQuat(R, tmp2.set(-.42, -.10, -.90), handT.set(-.12, -.99, 0), qMug); vrm.scene.worldToLocal(tmp.set(.018, DESK_Y + .031 + br * .0008, .070));
      R.pos.lerp(tmp, wr); R.quat.slerp(qMug, wr); R.pole.lerp(tmp2.set(.78, -.60, .30), wr);
    }
    // 喝咖啡：杯子先就位，手再貼到杯把上
    if (m === 'sip') {
      poseMug(lift, .10 * lift + .52 * smooth(2.9, 3.7, st.t) * (1 - smooth(4.5, 5.2, st.t)));
      tmp.set(.058 * kS, .056 * kS, 0).applyQuaternion(mugQ).add(mugL); handQuat(R, gF, gN, gripQ).premultiply(turnQ);
      tmp.sub(tmp2.copy(gF).multiplyScalar(.074).applyQuaternion(turnQ)).sub(tmp2.copy(gN).multiplyScalar(.024).applyQuaternion(turnQ));
      R.pos.lerp(tmp, cup); R.pos.y += Math.sin(Math.PI * cup) * .035 * (1 - lift); R.quat.slerp(gripQ, cup); R.pole.lerp(tmp2.set(.80, -.62, .10), cup);
    } else if (st.wasSip) { mug.position.copy(mugPos); mug.quaternion.copy(sceneRot).multiply(yaw(HANDLE)); }
    st.wasSip = m === 'sip';
    const raise = (arm) => { // 伸懶腰：雙手沿著外側弧線舉過頭頂
      if (reach <= .001) return; const hd = bone('head'); hd.updateWorldMatrix(true, false); local(hd, tmp).add(tmp2.set(arm.s * .058, .352 + Math.sin(t * 5) * .0012 * reach, .035));
      handQuat(arm, tmp2.set(-arm.s * .80, .58, -.12), handT.set(arm.s * .52, .84, .10), qMug);
      arm.pos.lerp(tmp, reach); arm.pos.x += arm.s * Math.sin(Math.PI * reach) * .17; arm.pos.z -= Math.sin(Math.PI * reach) * .05; arm.quat.slerp(qMug, reach); arm.pole.lerp(tmp2.set(arm.s, .05, .42), reach);
    };
    raise(R); solve(R);
    if (wr > .001 || cup > 0 || st.fingers) { curl('right', cup > 0 ? mixTable(FLAT, GRIP, cup) : mixTable(PEN, FLAT, wr)); st.fingers = wr > .001; }

    // 左手：壓著筆記本；思考時托腮
    const Lh = arms.left; blend.chin = damp(blend.chin, m === 'think' ? 1 : 0, 2.8, dt); const e = smooth(0, 1, blend.chin);
    handQuat(Lh, pose.restF, pose.restN, qRest); Lh.quat.copy(qRest); Lh.pole.copy(pose.restPole);
    tmp.copy(pose.restWorld); tmp.y += br * .0008; vrm.scene.worldToLocal(Lh.pos.copy(tmp));
    if (e > .002) {
      const hd = bone('head'); hd.updateWorldMatrix(true, false); local(hd, tmp); tmp.add(tmp2.set(-.062, -.085, -.075));
      handQuat(Lh, tmp2.set(.30, .93, -.10), handT.set(.80, -.20, .45), qChin); Lh.pos.lerp(tmp, e); Lh.quat.slerp(qChin, e);
      Lh.pole.lerp(tmp2.set(-.35, -.90, -.25), e);
    }
    raise(Lh); solve(Lh);

    // 眨眼；往下看時眼皮自然半垂
    st.blinkT -= dt; if (st.blinkT <= 0 && st.blinkPhase < 0) { st.blinkPhase = 0; st.blinkT = rnd() > .82 ? .28 : 2.4 + rnd() * 3.6; }
    let bl = 0; if (st.blinkPhase >= 0) { st.blinkPhase += dt / .19; bl = st.blinkPhase < .4 ? smooth(0, .4, st.blinkPhase) : 1 - smooth(.4, 1, st.blinkPhase); if (st.blinkPhase >= 1) st.blinkPhase = -1; }
    st.lid = damp(st.lid, m === 'smile' ? 0 : m === 'think' ? .12 : m === 'relax' ? .14 : m === 'stretch' ? smooth(.35, .8, reach) : m === 'sip' ? .2 + .55 * lift : .36, 5, dt); const em = vrm.expressionManager;
    em?.setValue('blink', Math.max(bl, st.lid)); st.smile = damp(st.smile, m === 'smile' ? (st.t > .45 ? 1 : 0) : { stretch: .55, sip: .45 * (1 - lift), relax: .35 }[m] ?? 0, m === 'smile' ? 3.2 : 1.6, dt);
    for (const k in SMILE) em?.setValue(k, lerp(CALM[k], SMILE[k], st.smile));

    // 筆的位置：放下或拿起時在手與桌面之間滑過去
    st.penW = clamp(st.penW + ((m === 'putdown' ? st.t > .8 : m === 'pickup' ? st.t < .85 : st.penOnDesk) ? 1 : -1) * dt / .28, 0, 1); const w = smooth(0, 1, st.penW);
    penHand.updateWorldMatrix(true, false); penHand.getWorldPosition(pen.position).lerp(penDesk.pos, w); penHand.getWorldQuaternion(pen.quaternion).slerp(penDesk.quat, w);

    vrm.update(dt);
  }
  const force = (mode, dur = 1e9) => go(mode, dur), greet = () => { st.greet = true; }, setRest = (on) => { st.rest = on; if (on) st.restI = 0; };
  return { root, vrm, update, pose, st, arms, curl, PEN, FLAT, penCfg, placePen, force, greet, setRest, blend, bone, eye, SMILE, NOTE };
}
