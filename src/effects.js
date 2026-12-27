import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { mulberry, canvasTexture, shared } from './util.js';

// ---- 桌面接觸陰影：從半球多個方向打光累加，烘焙成環境遮蔽貼圖 ------------------------
export function bakeContact(renderer, scene, desk, { y, x0, x1, z0, z1 }, samples = 72) {
  const w = x1 - x0, d = z1 - z0, W = 1024, H = Math.round(1024 * d / w);
  const bake = new THREE.Scene(), light = new THREE.DirectionalLight(0xffffff, Math.PI);
  light.castShadow = true; light.shadow.mapSize.set(1024, 1024); light.shadow.radius = 1.5; light.shadow.bias = -.0008; light.shadow.normalBias = .001;
  Object.assign(light.shadow.camera, { left: -1.6, right: 1.6, top: 1.6, bottom: -1.6, near: .1, far: 6 }); light.shadow.camera.updateProjectionMatrix();
  const recv = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.ShadowMaterial({ color: 0x000000, opacity: 1 }));
  recv.rotation.x = -Math.PI / 2; recv.position.set((x0 + x1) / 2, y, (z0 + z1) / 2); recv.receiveShadow = true;
  // 只讓桌面上的東西投影
  const hidden = []; scene.traverse((o) => { if (o.isMesh && o.castShadow) { const b = new THREE.Box3().setFromObject(o); if (o === desk || b.max.y < y - .001 || b.min.x > x1 + .3 || b.max.x < x0 - .3 || b.max.z < z0 - .25 || b.min.y > 1.9 || (b.max.x - b.min.x) > 1.9 || (b.max.z - b.min.z) > 1.9) { if (!o.isSkinnedMesh) { o.castShadow = false; hidden.push(o); } } } });
  const vis = scene.children.filter((c) => c.isLight && c.visible); vis.forEach((l) => { l.visible = false; });
  bake.add(recv, light, light.target);
  const cam = new THREE.OrthographicCamera(-w / 2, w / 2, d / 2, -d / 2, .01, 1); cam.position.set(recv.position.x, y + .0006, recv.position.z); cam.up.set(0, 0, -1); cam.lookAt(recv.position.x, 0, recv.position.z);
  cam.near = 0; cam.far = .01; cam.updateProjectionMatrix();
  scene.add(light, light.target); light.target.position.copy(recv.position);
  const opt = { type: THREE.HalfFloatType, depthBuffer: false }, one = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType }), sum = new THREE.WebGLRenderTarget(W, H, opt);
  const addQ = new FullScreenQuad(new THREE.ShaderMaterial({ uniforms: { t: { value: one.texture }, k: { value: 1 / samples } }, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendEquation: THREE.AddEquation, depthTest: false, depthWrite: false,
    vertexShader: 'varying vec2 v; void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}', fragmentShader: 'varying vec2 v;uniform sampler2D t;uniform float k;void main(){gl_FragColor=vec4(vec3(texture2D(t,v).a*k),1.);}' }));
  const cc = renderer.getClearColor(new THREE.Color()), ca = renderer.getClearAlpha(), ac = renderer.autoClear;
  renderer.setClearColor(0, 0); renderer.setRenderTarget(sum); renderer.clear();
  // 借用主場景的投影物：把接收面放進主場景，以圖層只畫它
  scene.add(recv); recv.layers.set(5); cam.layers.set(5); light.layers.enable(5); light.shadow.camera.layers.enableAll();
  const bg = scene.background; scene.background = null;
  for (let i = 0; i < samples; i++) {
    const u = (i + .5) / samples, ph = i * 2.399963, r = Math.sqrt(u), up = Math.sqrt(1 - u * .985);
    light.position.copy(recv.position).add(new THREE.Vector3(Math.cos(ph) * r, up, Math.sin(ph) * r).multiplyScalar(3));
    light.shadow.needsUpdate = true; renderer.setRenderTarget(one); renderer.autoClear = true; renderer.render(scene, cam);
    renderer.autoClear = false; renderer.setRenderTarget(sum); addQ.render(renderer);
  }
  renderer.setRenderTarget(null); renderer.autoClear = ac; renderer.setClearColor(cc, ca); scene.background = bg;
  scene.remove(recv, light, light.target); vis.forEach((l) => { l.visible = true; }); hidden.forEach((o) => { o.castShadow = true; }); one.dispose(); light.shadow.map?.dispose();
  desk.material = desk.material.clone(); const m = desk.material;
  m.onBeforeCompile = (s) => {
    s.uniforms.tAO = { value: sum.texture }; s.uniforms.uRect = { value: new THREE.Vector4(x0, z0, w, d) };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWp=(modelMatrix*vec4(position,1.)).xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp; uniform sampler2D tAO; uniform vec4 uRect;')
      .replace('#include <aomap_fragment>', `{ vec2 q=(vWp.xz-uRect.xy)/uRect.zw; float ao=1.-texture2D(tAO,vec2(q.x,1.-q.y)).r; ao=clamp(ao,0.,1.);
        reflectedLight.indirectDiffuse*=pow(ao,1.35); reflectedLight.indirectSpecular*=ao*.35; reflectedLight.directDiffuse*=mix(1.,ao,.35); }`);
  };
  return sum.texture;
}

// ---- 光束裡的浮塵 --------------------------------------------------------------
export function createDust(sunDir) {
  const n = 170, r = mulberry(9), pos = new Float32Array(n * 3), rnd = new Float32Array(n);
  for (let i = 0; i < n; i++) { pos.set([-1.4 + r() * 2.2, .75 + r() * 1.1, -1.1 + r() * 2.1], i * 3); rnd[i] = r(); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aR', new THREE.BufferAttribute(rnd, 1));
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: shared.uTime, uSun: { value: sunDir }, uAmt: { value: 1 } },
    vertexShader: `attribute float aR; varying float vA; uniform float uTime, uAmt; uniform vec3 uSun;
      void main(){ vec3 p=position; float t=uTime*.05+aR*40.; p+=vec3(sin(t*2.1+aR*9.),sin(t*1.3+aR*5.),cos(t*1.7+aR*7.))*.13; p.y+=mod(uTime*.006*(aR+.4),.3)-.15;
        float k=(-1.3-p.z)/uSun.z; vec3 h=p+uSun*k; // 沿日光回推到窗面，只有被照到的灰塵會亮
        float inW=smoothstep(-1.62,-1.5,h.x)*(1.-smoothstep(.5,.62,h.x))*smoothstep(.9,1.,h.y)*(1.-smoothstep(2.2,2.32,h.y));
        vA=uAmt*inW*(.35+.65*sin(uTime*.9+aR*50.)*sin(uTime*.37+aR*20.)); vec4 v=modelViewMatrix*vec4(p,1.); gl_Position=projectionMatrix*v; gl_PointSize=(1.6+aR*3.2)*2.2/-v.z; }`,
    fragmentShader: 'varying float vA; void main(){ float d=length(gl_PointCoord-.5); gl_FragColor=vec4(vec3(1.,.88,.68)*max(vA,0.)*smoothstep(.5,.1,d)*.75,1.); }',
  });
  const p = new THREE.Points(g, m); p.frustumCulled = false; p.userData.update = () => {}; return p;
}

// ---- 咖啡熱氣 ------------------------------------------------------------------
export function createSteam() {
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uTime: shared.uTime, uAmt: { value: 1 } },
    vertexShader: `varying vec2 vUv; uniform float uTime; void main(){ vUv=uv; vec3 p=position; float h=uv.y; p.x+=(sin(h*7.-uTime*1.1)*.010+sin(h*3.-uTime*.6)*.014)*h; gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.); }`,
    fragmentShader: `varying vec2 vUv; uniform float uTime, uAmt;
      float h(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5); }
      float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
      void main(){ vec2 p=vec2(vUv.x*3.,vUv.y*2.6-uTime*.38); float d=n(p+n(p*1.7)*1.4)*.65+n(p*2.6)*.35;
        float a=smoothstep(.42,.85,d)*smoothstep(0.,.12,vUv.y)*(1.-smoothstep(.35,1.,vUv.y))*smoothstep(0.,.3,vUv.x)*smoothstep(1.,.7,vUv.x);
        gl_FragColor=vec4(vec3(1.,.97,.93)*1.1*uAmt,a*.30); }`,
  });
  const g = new THREE.Mesh(new THREE.PlaneGeometry(.075, .20, 1, 24), m); g.geometry.translate(0, .10, 0); g.userData.update = () => {}; return g;
}

// ---- 最後調色：電影感色調、暗角、細顆粒 ------------------------------------------------
export const FinalShader = {
  uniforms: { tDiffuse: { value: null }, tBloom: { value: null }, uBloom: { value: .11 }, uTime: { value: 0 }, uPx: { value: new THREE.Vector2() }, uSharp: { value: 1 }, uExposure: { value: 1.08 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }',
  fragmentShader: /* glsl */`
    varying vec2 vUv; uniform sampler2D tDiffuse,tBloom; uniform float uTime,uExposure,uBloom,uSharp; uniform vec2 uPx;
    vec3 dec(vec3 c){ return c/max(1.-dot(c,vec3(.2126,.7152,.0722)),1e-3); }
    vec3 aces(vec3 v){ const mat3 A=mat3(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777), B=mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602);
      v=A*v; v=(v*(v+.0245786)-.000090537)/(v*(.983729*v+.4329510)+.238081); return clamp(B*v,0.,1.); }
    float h(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233))+uTime*7.1)*43758.5453); }
    void main(){
      // 依局部對比調整強度的銳化，補回放大時損失的清晰度，又不會在高對比邊緣產生白邊
      vec3 m=texture2D(tDiffuse,vUv).rgb, n=texture2D(tDiffuse,vUv+vec2(0.,uPx.y)).rgb, s=texture2D(tDiffuse,vUv-vec2(0.,uPx.y)).rgb, e=texture2D(tDiffuse,vUv+vec2(uPx.x,0.)).rgb, w=texture2D(tDiffuse,vUv-vec2(uPx.x,0.)).rgb;
      vec3 lo=min(m,min(min(n,s),min(e,w))), hi=max(m,max(max(n,s),max(e,w)));
      vec3 amp=sqrt(clamp(min(lo,1.-hi)/max(hi,1e-4),0.,1.))*(-.2*uSharp);
      m=clamp((m+(n+s+e+w)*amp)/(1.+4.*amp),0.,.995);
      vec3 c=(dec(m)+texture2D(tBloom,vUv).rgb*uBloom)*uExposure*1.55;
      c=aces(c);
      float l=dot(c,vec3(.2126,.7152,.0722));
      c=mix(vec3(l),c,1.10);                                        // 飽和度
      c=mix(c*vec3(.965,.985,1.04),c*vec3(1.015,1.0,.975),smoothstep(.12,.75,l)); // 暗部偏冷、亮部偏暖
      vec2 q=vUv-.5; c*=1.-dot(q,q)*.42;
      c=mix(c*12.92,1.055*pow(max(c,0.),vec3(1./2.4))-.055,step(.0031308,c));
      c+=(h(gl_FragCoord.xy)-.5)*.014;
      gl_FragColor=vec4(c,1.);
    }`,
};
