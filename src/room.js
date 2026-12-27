import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mulberry, canvasTexture, addWind, shared } from './util.js';
import { closedBook, createNotebook, createTextbook } from './books.js';

export const DESK_Y = 0.70;
export const ROOM = { x0: -2.15, x1: 2.45, z0: -1.30, z1: 3.3, h: 2.65 };
export const WIN = { x0: -1.62, x1: 0.62, y0: 0.90, y1: 2.32 };

export async function createRoom(load) {
  const group = new THREE.Group();
  const add = (m, parent = group) => { m.castShadow = m.receiveShadow = true; parent.add(m); return m; };

  // ---- 材質 ---------------------------------------------------------------
  const pbr = async (name, rx, ry, opt = {}) => {
    const [map, nor, arm] = await Promise.all(['diff', 'nor', 'arm'].map((k) => load.texture(`assets/textures/${name}_${k}.jpg`, k === 'diff')));
    const set = [map, nor, arm].map((t) => { const c = t.clone(); c.wrapS = c.wrapT = THREE.RepeatWrapping; c.repeat.set(rx, ry); c.needsUpdate = true; return c; });
    return new THREE.MeshStandardMaterial({ map: set[0], normalMap: set[1], roughnessMap: set[2], ...opt });
  };
  const [deskMat, trimMat, shelfMat, floorMat, linen, wool, sofaWool, pillowMat] = await Promise.all([
    pbr('oak_veneer_01', 2.4, 1.3, { color: '#e6c4a0', roughness: .95 }),
    pbr('oak_veneer_01', 1, 1, { color: '#b98a66', roughness: .85 }),
    pbr('wood_table_001', 1, 1, { color: '#ffd8bd', roughness: 1 }),
    pbr('oak_veneer_01', 4, 4, { color: '#a98466', roughness: .8 }),
    pbr('rough_linen', 3, 6, { color: '#e6d6bd', roughness: 1, side: THREE.DoubleSide }),
    pbr('wool_boucle', 2.2, 2.2, { color: '#a9b7be', roughness: 1 }),
    pbr('wool_boucle', 3.2, 2.2, { color: '#a5b394', roughness: 1 }),
    pbr('rough_linen', 2, 2, { color: '#c4896a', roughness: 1 }),
  ]);
  for (const m of [linen, pillowMat]) m.map = null;
  const wallTex = canvasTexture(512, 512, (g, w, h) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, w, h); const r = mulberry(3);
    for (let i = 0; i < 9000; i++) { g.fillStyle = r() > .5 ? 'rgba(255,255,255,.05)' : 'rgba(0,0,0,.05)'; const s = 1 + r() * 4; g.beginPath(); g.ellipse(r() * w, r() * h, s, s * .6, r() * 3, 0, 7); g.fill(); }
  }, { srgb: false, repeat: [4, 3] });
  const wallMat = new THREE.MeshStandardMaterial({ color: '#d9dcd0', roughness: .95, bumpMap: wallTex, bumpScale: .6 });
  const ceilMat = new THREE.MeshStandardMaterial({ color: '#eee7da', roughness: 1 });
  const frameMat = new THREE.MeshStandardMaterial({ color: '#f1ebe0', roughness: .5 });
  const metal = new THREE.MeshStandardMaterial({ color: '#c8c2b8', roughness: .35, metalness: .85 });

  const box = (w, h, d, mat, x, y, z, r = 0, parent = group) => {
    const m = add(new THREE.Mesh(r ? new RoundedBoxGeometry(w, h, d, 4, r) : new THREE.BoxGeometry(w, h, d), mat), parent);
    m.position.set(x, y, z); return m;
  };

  // ---- 房間外殼 -----------------------------------------------------------
  const { x0, x1, z0, z1, h } = ROOM, T = .16, zc = z0 - T / 2;
  box(WIN.x0 - x0, h, T, wallMat, (x0 + WIN.x0) / 2, h / 2, zc);
  box(x1 - WIN.x1, h, T, wallMat, (x1 + WIN.x1) / 2, h / 2, zc);
  box(WIN.x1 - WIN.x0, WIN.y0, T, wallMat, (WIN.x0 + WIN.x1) / 2, WIN.y0 / 2, zc);
  box(WIN.x1 - WIN.x0, h - WIN.y1, T, wallMat, (WIN.x0 + WIN.x1) / 2, (h + WIN.y1) / 2, zc);
  box(T, h, z1 - z0, wallMat, x0 - T / 2, h / 2, (z0 + z1) / 2);
  box(T, h, z1 - z0, wallMat, x1 + T / 2, h / 2, (z0 + z1) / 2);
  const back = box(x1 - x0, h, T, new THREE.MeshStandardMaterial({ color: '#efeae2', roughness: 1 }), (x0 + x1) / 2, h / 2, z1 + T / 2);
  back.castShadow = false;
  box(x1 - x0 + .4, .1, z1 - z0 + .4, floorMat, (x0 + x1) / 2, -.05, (z0 + z1) / 2);
  box(x1 - x0 + .4, .1, z1 - z0 + .4, ceilMat, (x0 + x1) / 2, h + .05, (z0 + z1) / 2);

  // ---- 窗 -----------------------------------------------------------------
  const wx = (WIN.x0 + WIN.x1) / 2, wy = (WIN.y0 + WIN.y1) / 2, ww = WIN.x1 - WIN.x0, wh = WIN.y1 - WIN.y0;
  box(ww + .16, .05, .30, trimMat, wx, WIN.y0 - .012, z0 + .01, .012);          // 窗台
  box(ww + .14, .07, .05, trimMat, wx, WIN.y1 + .02, z0 + .02, .008);
  for (const x of [WIN.x0 - .03, WIN.x1 + .03]) box(.07, wh + .08, .05, trimMat, x, wy, z0 + .02, .008);
  const mid = wx + .22; // 兩扇推拉窗，交界偏右
  for (const [a, b, z] of [[WIN.x0, mid + .03, z0 - .05], [mid - .03, WIN.x1, z0 - .09]]) {
    const f = .042, c = (a + b) / 2;
    box(b - a, f, .035, frameMat, c, WIN.y0 + f / 2 + .01, z, .005); box(b - a, f, .035, frameMat, c, WIN.y1 - f / 2, z, .005);
    box(f, wh, .035, frameMat, a + f / 2, wy, z, .005); box(f, wh, .035, frameMat, b - f / 2, wy, z, .005);
  }
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(ww, wh), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { uAmt: { value: 1 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: `varying vec2 vUv; uniform float uAmt; void main(){ float d=vUv.x*1.55-vUv.y*.8;
      float s=smoothstep(.40,.42,d)*(1.-smoothstep(.56,.58,d))+.6*smoothstep(.61,.62,d)*(1.-smoothstep(.66,.67,d));
      gl_FragColor=vec4(vec3(1.35),s*uAmt*.085*smoothstep(0.,.5,vUv.y)); }`,
  }));
  glass.position.set(wx, wy, z0 - .11); group.add(glass);

  // ---- 窗簾：立體皺褶＋微風 -------------------------------------------------
  const curtains = [];
  const curtain = (x, w, folds, seed) => {
    const g = new THREE.PlaneGeometry(w, 2.32, 90, 40), p = g.attributes.position, r = mulberry(seed), ph = r() * 6;
    for (let i = 0; i < p.count; i++) {
      const u = p.getX(i) / w + .5, v = .5 - p.getY(i) / 2.32;
      const amp = .030 + .018 * v;
      p.setZ(i, Math.sin(u * folds * 6.283 + ph + Math.sin(v * 2.2 + u * 5) * .35) * amp + Math.sin(u * folds * 2.7 + 1) * .014);
      p.setX(i, p.getX(i) * (1 - .06 * Math.sin(v * 3.1)) + Math.cos(u * folds * 6.283 + ph) * .008);
    }
    g.computeVertexNormals();
    const mat = linen.clone(); mat.emissive = new THREE.Color('#e8c592'); mat.emissiveIntensity = .20; curtains.push(mat);
    mat.onBeforeCompile = (s) => {
      s.uniforms.uTime = shared.uTime; s.uniforms.uWind = shared.uWind;
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime,uWind;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          float cv = clamp(.5 - position.y/2.32, 0., 1.); cv *= cv;
          transformed.z += (sin(uTime*.7+position.x*5.)*.022 + sin(uTime*1.27+position.x*11.+position.y*2.)*.010)*cv*uWind;
          transformed.x += sin(uTime*.53+position.y*1.3)*.016*cv*uWind;`);
    };
    const m = add(new THREE.Mesh(g, mat)); m.position.set(x, 1.24, z0 + .12); return m;
  };
  curtain(.86, .52, 6.5, 2); curtain(-1.78, .46, 6, 5);
  const rod = add(new THREE.Mesh(new THREE.CylinderGeometry(.011, .011, 3.4, 12), metal)); rod.rotation.z = Math.PI / 2; rod.position.set(-.45, 2.42, z0 + .12);

  // ---- 書桌 ---------------------------------------------------------------
  const desk = box(2.9, .036, 1.36, deskMat, -.18, DESK_Y - .018, .56, .008);
  desk.name = 'desk';
  for (const [x, z] of [[-1.55, -.05], [1.19, -.05], [-1.55, 1.16], [1.19, 1.16]]) box(.055, DESK_Y - .036, .055, trimMat, x, (DESK_Y - .036) / 2, z, .006);
  box(2.7, .09, .02, trimMat, -.18, DESK_Y - .085, -.06);

  // ---- 椅子（高背、布套） ----------------------------------------------------
  const chair = new THREE.Group(); chair.position.set(.27, 0, -.40); chair.rotation.y = -.16; group.add(chair);
  const stripe = canvasTexture(512, 128, (g, w, hh) => {
    g.fillStyle = '#b9c2c4'; g.fillRect(0, 0, w, hh);
    [[.08, .05, '#8492a0'], [.20, .02, '#ece6da'], [.29, .07, '#8492a0'], [.45, .02, '#ece6da'], [.55, .05, '#98a4ae'], [.67, .02, '#ece6da'], [.76, .07, '#8492a0'], [.92, .03, '#ece6da']].forEach(([x, ww2, c]) => { g.fillStyle = c; g.fillRect(x * w, 0, ww2 * w, hh); });
  });
  const cover = wool.clone(); cover.color.set('#ffffff'); cover.map = stripe; cover.normalScale.setScalar(1.8);
  const bk = box(.50, .66, .085, cover, 0, .80, -.17, .040, chair); bk.rotation.x = -.09;
  box(.48, .09, .46, wool, 0, .42, .02, .035, chair);
  for (const [x, z] of [[-.2, -.18], [.2, -.18], [-.2, .2], [.2, .2]]) box(.036, .39, .036, trimMat, x, .195, z, .005, chair);

  // ---- 沙發 ---------------------------------------------------------------
  const sofa = new THREE.Group(); sofa.position.set(1.66, 0, -.72); group.add(sofa);
  box(1.35, .30, .86, sofaWool, 0, .20, .04, .05, sofa); box(1.38, .60, .24, sofaWool, 0, .62, -.38, .09, sofa);
  box(.66, .17, .72, sofaWool, -.33, .43, .10, .06, sofa); box(.66, .17, .72, sofaWool, .34, .43, .10, .06, sofa);
  box(.20, .56, .88, sofaWool, -.68, .34, .04, .08, sofa);
  const pillow = (w, t, mat, x, y, z, rot) => { // 中間鼓、四角收尖的抱枕
    const n = 22, parts = [1, -1].map((f) => {
      const g = new THREE.PlaneGeometry(1, 1, n, n), p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const u = p.getX(i) * 2, v = p.getY(i) * 2, puff = Math.sqrt(Math.max(0, (1 - Math.abs(u) ** 2.6) * (1 - Math.abs(v) ** 2.6)));
        const crease = Math.sin(u * 9 + v * 4) * Math.sin(v * 7 - u * 3) * .030 * puff * (1 - puff);
        p.setXYZ(i, f * u * w / 2 * (1 - .07 * (1 - v * v)), v * w / 2 * (1 - .07 * (1 - u * u)), f * (puff * t / 2 + crease));
      }
      g.computeVertexNormals(); return add(new THREE.Mesh(g, mat));
    });
    const g = new THREE.Group(); g.add(...parts); g.position.set(x, y, z); g.rotation.set(...rot); sofa.add(g);
  };
  pillowMat.normalScale.setScalar(1.6);
  pillow(.42, .19, pillowMat, -.44, .70, -.13, [-.28, .30, .14]);
  pillow(.38, .18, wool, .10, .69, -.13, [-.3, -.15, -.18]);

  // ---- 書架 ---------------------------------------------------------------
  const shelf = new THREE.Group(); shelf.position.set(-1.80, 0, -.02); group.add(shelf);
  box(.60, 2.3, .025, shelfMat, 0, 1.15, -.36, 0, shelf); box(.025, 2.3, .72, shelfMat, .30, 1.15, 0, .004, shelf); box(.025, 2.3, .72, shelfMat, -.30, 1.15, 0, .004, shelf);
  const rr = mulberry(19), cols = ['#b96b58', '#d9b48a', '#7d8f86', '#e4d8c3', '#8b6f7e', '#c98f6b', '#5f7480', '#d3a3a0'];
  for (let k = 0; k < 6; k++) {
    const y = .12 + k * .40; box(.58, .024, .70, shelfMat, 0, y, .01, .003, shelf);
    for (let z = -.27; z < .26;) { // 書背朝向房間（+x）
      const t = .022 + rr() * .028, bh = .20 + rr() * .085;
      if (rr() > .13) { const b = closedBook(bh, .17, t, cols[Math.floor(rr() * cols.length)], k * 40 + z * 100); b.rotation.set(Math.PI / 2, 0, -Math.PI / 2); b.position.set(.17, y + .012 + bh / 2, z + t / 2); shelf.add(b); }
      z += t + .002;
    }
  }

  // ---- 下載的 CC0 道具 -------------------------------------------------------
  const names = ['potted_plant_01', 'potted_plant_02', 'potted_plant_04', 'stationery_supplies', 'book_encyclopedia_set_01', 'hanging_picture_frame_01'];
  const gl = Object.fromEntries(await Promise.all(names.map(async (n) => [n, (await load.gltf(`assets/models/${n}/${n}.gltf`)).scene])));
  Object.values(gl).forEach((s) => s.traverse((o) => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; if (o.material.map) o.material.map.anisotropy = 4; } }));

  const windy = (obj, re, opt) => obj.traverse((o) => { if (o.isMesh && re.test(o.name)) { o.material = addWind(o.material.clone(), opt); o.material.side = THREE.DoubleSide; } });
  const big = gl.potted_plant_01; big.position.set(-1.27, .16, -.72); big.scale.setScalar(1.16); big.rotation.y = .8; group.add(big);
  windy(big, /leaves|stem/, { base: .45, height: .9, strength: .016 });
  box(.44, .16, .44, trimMat, -1.27, .08, -.72, .01);
  const broad = gl.potted_plant_02; broad.position.set(-.62, .32, -.80); broad.scale.setScalar(.92); broad.rotation.y = 2.2; group.add(broad);
  windy(broad, /leaves/, { base: 0, height: .5, strength: .014 });
  box(.46, .32, .42, trimMat, -.62, .16, -.80, .01);
  const small = gl.potted_plant_04; small.position.set(-.17, WIN.y0 + .013, z0 + .05); small.scale.setScalar(.85); group.add(small);

  const frame = gl.hanging_picture_frame_01;
  const pic = (x, y, s, seed) => {
    const f = frame.clone(); f.position.set(x, y, z0 + .003); f.scale.setScalar(s); group.add(f);
    const art = canvasTexture(256, 360, (g, w, hh) => {
      const pal = seed ? ['#ead9bf', '#c4705a', '#7f9a7a', '#e5b36c'] : ['#e8dcc8', '#7a93a0', '#d79a76', '#58736a'];
      g.fillStyle = pal[0]; g.fillRect(0, 0, w, hh); g.fillStyle = pal[3]; g.beginPath(); g.arc(w * .62, hh * .30, 46, 0, 7); g.fill();
      g.fillStyle = pal[1]; g.beginPath(); g.moveTo(0, hh * .62); g.bezierCurveTo(w * .3, hh * .42, w * .55, hh * .74, w, hh * .52); g.lineTo(w, hh); g.lineTo(0, hh); g.fill();
      g.fillStyle = pal[2]; g.beginPath(); g.moveTo(0, hh * .80); g.bezierCurveTo(w * .35, hh * .66, w * .6, hh * .92, w, hh * .74); g.lineTo(w, hh); g.lineTo(0, hh); g.fill();
    });
    const a = add(new THREE.Mesh(new THREE.PlaneGeometry(.50 * s, .745 * s), new THREE.MeshStandardMaterial({ map: art, roughness: .8 }))); a.position.set(x, y, z0 + .0145 * s + .004); a.castShadow = false;
  };
  pic(1.36, 1.60, .46, 0); pic(1.68, 1.42, .38, 1);

  // 筆筒與筆
  const st = gl.stationery_supplies, cup = new THREE.Group(); cup.position.set(-.60, DESK_Y, .62); group.add(cup);
  const take = (n) => { const m = st.getObjectByName('stationery_supplies_' + n).clone(); m.position.set(0, 0, 0); m.rotation.set(0, 0, 0); return m; };
  const c0 = take('pencilcup'); c0.position.y = .0366; cup.add(c0);
  ['pencil_new_a', 'pencil_new_b', 'pen_blue', 'pencil_used', 'pen_red', 'pen_fancy'].forEach((n, i) => {
    const m = take(n), a = i * 1.05 + .4; const h2 = new THREE.Group(); m.rotation.z = Math.PI / 2; m.position.y = .082; h2.add(m);
    h2.position.set(Math.cos(a) * .012, .004, Math.sin(a) * .012); h2.rotation.set(Math.sin(a) * .20, 0, -Math.cos(a) * .20); cup.add(h2);
  });
  const loose = take('pencil_old'); loose.position.set(-.43, DESK_Y + .004, .43); loose.rotation.y = .9; group.add(loose);
  const er = take('eraser'); er.position.set(.36, DESK_Y + .0053, .33); er.rotation.y = .7; group.add(er);
  const penPrefab = take('pen_blue');

  // ---- 馬克杯＋杯墊 ---------------------------------------------------------
  const mug = new THREE.Group(); mug.position.set(-.225, DESK_Y, .072); mug.rotation.y = -.35; group.add(mug);
  const prof = [[0, .004], [.030, .004], [.034, .008], [.0385, .03], [.040, .095], [.0385, .0965], [.0372, .095], [.0355, .03], [.030, .010], [0, .010]].map(([x, y]) => new THREE.Vector2(x, y));
  const cer = new THREE.MeshPhysicalMaterial({ color: '#f3ede3', roughness: .28, clearcoat: .5, clearcoatRoughness: .2, side: THREE.DoubleSide });
  add(new THREE.Mesh(new THREE.LatheGeometry(new THREE.SplineCurve(prof).getPoints(60), 48), cer), mug);
  const hd = new THREE.CatmullRomCurve3([[.037, .078], [.055, .082], [.068, .066], [.066, .042], [.052, .028], [.036, .028]].map(([x, y]) => new THREE.Vector3(x, y, 0)));
  add(new THREE.Mesh(new THREE.TubeGeometry(hd, 30, .0052, 12), cer), mug);
  const coffee = add(new THREE.Mesh(new THREE.CircleGeometry(.0375, 40), new THREE.MeshPhysicalMaterial({ color: '#3a1d10', roughness: .3, specularIntensity: .22 })), mug); coffee.rotation.x = -Math.PI / 2; coffee.position.y = .080; coffee.castShadow = false;
  const coaster = add(new THREE.Mesh(new THREE.CylinderGeometry(.062, .062, .005, 40), new THREE.MeshStandardMaterial({ color: '#d8b26a', roughness: 1 }))); coaster.position.set(-.225, DESK_Y + .0025, .072);
  mug.position.y += .004;

  // ---- 書桌右前方的書堆 --------------------------------------------------------
  const stack = [['#8d7aa0', .235, .165, .030, .10], ['#6f8578', .245, .175, .026, -.12], ['#d8a852', .225, .160, .034, .16], ['#5c7f9e', .205, .145, .020, -.05]];
  let sy = DESK_Y; const stackG = new THREE.Group(); stackG.position.set(.50, 0, .56); group.add(stackG);
  stack.forEach(([c, bh, bw, t, ry], i) => { const b = closedBook(bw, bh, t, c, i + 60); b.rotation.y = Math.PI / 2 + .25 + ry; b.position.y = sy + t / 2; sy += t; stackG.add(b); });
  const enc = gl.book_encyclopedia_set_01; // 留作書架上的套書
  const encG = new THREE.Group(); enc.children.slice(0, 9).forEach((b) => encG.add(b.clone())); encG.rotation.y = -Math.PI / 2; encG.scale.setScalar(.92); encG.position.set(.10, .12 + 2 * .40 + .013, .0); 
  shelf.children.filter((b) => b.isGroup && b.position.y > .92 && b.position.y < 1.2).forEach((b) => shelf.remove(b)); encG.position.z = -.12; shelf.add(encG);
  // 書架上的書在畫面外，只留書架本身投影，省下數百次繪製
  shelf.traverse((o) => { if (o.isMesh && o.parent !== shelf) o.castShadow = false; });

  // 便利貼與記事卡
  const sticky = box(.076, .010, .076, new THREE.MeshStandardMaterial({ color: '#efb0b0', roughness: .9 }), .24, DESK_Y + .005, .47); sticky.rotation.y = .35;
  const sticky2 = box(.076, .006, .076, new THREE.MeshStandardMaterial({ color: '#f2dc8c', roughness: .9 }), .31, DESK_Y + .003, .56); sticky2.rotation.y = -.2;

  // ---- 正在使用的書本 ---------------------------------------------------------
  const notebook = createNotebook(); notebook.group.position.set(.14, DESK_Y, .13); group.add(notebook.group);
  const textbook = createTextbook(); textbook.group.position.set(-.155, DESK_Y, .375); group.add(textbook.group);

  return { group, desk, notebook, textbook, penPrefab, mug, curtains, glass };
}
