import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { FinalShader } from './effects.js';

const VS = 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }';
const quad = (fragmentShader, uniforms) => new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader, uniforms, depthTest: false, depthWrite: false }));
const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };
const JITTER = Array.from({ length: 16 }, (_, i) => [halton(i + 1, 2) - .5, halton(i + 1, 3) - .5]);

// 時間累積超解析：場景以較低解析度、每格偏移不到一個像素繪製，
// 再依深度把上一格的結果對位疊加到輸出解析度。靜止處會累積出超過單格的細節，同時取代 MSAA
const RESOLVE = /* glsl */`
  varying vec2 vUv; uniform sampler2D tCur, tDepth, tHist; uniform vec2 uIn, uOut, uJit; uniform mat4 uInvVP, uPrevVP; uniform float uReset;
  vec3 enc(vec3 c){ return c/(1.+dot(c,vec3(.2126,.7152,.0722))); }           // 壓低亮點權重，避免閃爍
  vec3 dec(vec3 c){ return c/max(1.-dot(c,vec3(.2126,.7152,.0722)),1e-3); }
  vec3 ycc(vec3 c){ return vec3(dot(c,vec3(.25,.5,.25)),dot(c,vec3(.5,0.,-.5)),dot(c,vec3(-.25,.5,-.25))); }
  vec3 rgb(vec3 c){ return vec3(c.x+c.y-c.z,c.x+c.z,c.x-c.y-c.z); }
  void main(){
    vec2 p=vUv*uIn+uJit; ivec2 ip=ivec2(floor(p)), hi=ivec2(uIn)-1;
    // 只取十字五點：鄰域統計與放大權重共用，取樣數約為 3x3 的一半
    vec3 sum=vec3(0.), m1=vec3(0.), m2=vec3(0.); float ws=0., wm=0.;
    for(int i=0;i<5;i++){
      ivec2 o=i==0?ivec2(0):i==1?ivec2(1,0):i==2?ivec2(-1,0):i==3?ivec2(0,1):ivec2(0,-1);
      vec3 c=enc(min(texelFetch(tCur,clamp(ip+o,ivec2(0),hi),0).rgb,vec3(40.)));
      vec2 d=vec2(ip+o)+.5-p; float w=exp(-dot(d,d)*uScaleK); sum+=c*w; ws+=w; wm=max(wm,w); vec3 k=ycc(c); m1+=k; m2+=k*k;
    }
    vec3 cur=sum/ws; m1/=5.; vec3 sd=sqrt(max(m2/5.-m1*m1,0.));
    vec3 h; float off=0.;
    if(uStatic>.5) h=ycc(texelFetch(tHist,ivec2(gl_FragCoord.xy),0).rgb);        // 鏡頭靜止：逐像素沿用，完全不重新取樣，細節不會變糊
    else { float z=texelFetch(tDepth,clamp(ip,ivec2(0),hi),0).r; vec4 wp=uInvVP*vec4(vec3(vUv,z)*2.-1.,1.), pv=uPrevVP*vec4(wp.xyz/wp.w,1.); vec2 uv=pv.xy/pv.w*.5+.5;
      off=step(1.,max(abs(uv.x-.5),abs(uv.y-.5))*2.); h=ycc(texture2D(tHist,uv).rgb); }
    vec3 lo=m1-sd*2.2, up=m1+sd*2.2;
    vec3 e=(up-lo)*.5+1e-4, v=h-(up+lo)*.5, a=abs(v/e); float t=max(a.x,max(a.y,a.z)); if(t>1.) h=(up+lo)*.5+v/t;  // 移動處捨棄過期的歷史
    float k=max(max(uReset,off), mix(.02,.11,wm)+.10*clamp(t-1.,0.,1.));
    gl_FragColor=vec4(max(mix(rgb(h),cur,k),0.),1.);
  }`;

export class Pipeline {
  constructor(renderer) {
    this.r = renderer; this.n = 0; this.reset = 1; this.prevVP = new THREE.Matrix4(); this.vp = new THREE.Matrix4();
    // R11G11B10 浮點格式的頻寬只有 RGBA16F 的一半，對內建顯示卡差很多
    const small = { format: THREE.RGBFormat, type: THREE.UnsignedInt101111Type, depthBuffer: false };
    this.scene = new THREE.WebGLRenderTarget(4, 4, { ...small, depthBuffer: true, depthTexture: new THREE.DepthTexture(4, 4, THREE.UnsignedIntType) });
    // 累積緩衝必須用 16 位元浮點：低精度格式會吃掉細節並產生斑駁
    this.hist = [0, 1].map(() => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false }));
    this.down = [0, 1, 2, 3].map(() => new THREE.WebGLRenderTarget(4, 4, small));
    this.up = [0, 1, 2].map(() => new THREE.WebGLRenderTarget(4, 4, small));
    const v2 = () => ({ value: new THREE.Vector2() });
    this.qResolve = quad(RESOLVE.replace('uniform float uReset;', 'uniform float uReset, uScaleK, uStatic;'), {
      tCur: { value: null }, tDepth: { value: null }, tHist: { value: null }, uIn: v2(), uOut: v2(), uJit: v2(), uInvVP: { value: new THREE.Matrix4() }, uPrevVP: { value: this.prevVP }, uReset: { value: 1 }, uScaleK: { value: 3.2 }, uStatic: { value: 0 },
    });
    this.qBright = quad(`varying vec2 vUv; uniform sampler2D t; uniform vec2 px;
      vec3 f(vec2 o){ vec3 c=min(texture2D(t,vUv+o*px).rgb,vec3(12.)); float l=max(c.r,max(c.g,c.b)); return c*smoothstep(1.15,2.1,l); }
      void main(){ gl_FragColor=vec4((f(vec2(-1.,-1.))+f(vec2(1.,-1.))+f(vec2(-1.,1.))+f(vec2(1.,1.)))*.25,1.); }`, { t: { value: null }, px: v2() });
    this.qDown = quad(`varying vec2 vUv; uniform sampler2D t; uniform vec2 px;
      void main(){ vec3 c=texture2D(t,vUv).rgb*4.; c+=texture2D(t,vUv+vec2(-1.,-1.)*px).rgb+texture2D(t,vUv+vec2(1.,-1.)*px).rgb+texture2D(t,vUv+vec2(-1.,1.)*px).rgb+texture2D(t,vUv+vec2(1.,1.)*px).rgb; gl_FragColor=vec4(c/8.,1.); }`, { t: { value: null }, px: v2() });
    this.qUp = quad(`varying vec2 vUv; uniform sampler2D t,b; uniform vec2 px;
      void main(){ vec3 c=vec3(0.); for(int i=0;i<8;i++){ float a=float(i)*.7854; c+=texture2D(t,vUv+vec2(cos(a),sin(a))*px*1.5).rgb; } gl_FragColor=vec4(texture2D(b,vUv).rgb+c/8.*1.15,1.); }`, { t: { value: null }, b: { value: null }, px: v2() });
    this.uniforms = THREE.UniformsUtils.clone(FinalShader.uniforms);
    this.qFinal = new FullScreenQuad(new THREE.ShaderMaterial({ ...FinalShader, uniforms: this.uniforms, depthTest: false, depthWrite: false }));
  }

  // out：輸出（畫布）尺寸；scale：場景實際繪製尺寸相對於輸出的比例
  setSize(outW, outH, scale) {
    const w = Math.max(4, Math.round(outW * scale)), h = Math.max(4, Math.round(outH * scale)), u = this.qResolve.material.uniforms;
    this.scene.setSize(w, h); this.hist.forEach((t) => t.setSize(outW, outH));
    this.down.forEach((t, i) => t.setSize(Math.max(2, w >> (i + 2)), Math.max(2, h >> (i + 2))));
    this.up.forEach((t, i) => t.setSize(this.down[i].width, this.down[i].height));
    u.uIn.value.set(w, h); u.uOut.value.set(outW, outH); this.uniforms.uPx.value.set(1 / outW, 1 / outH); this.reset = 1;
  }

  pass(q, src, dst, extra) {
    const u = q.material.uniforms; u.t.value = src.texture; u.px?.value.set(1 / src.width, 1 / src.height); if (extra) u.b.value = extra.texture;
    this.r.setRenderTarget(dst); q.render(this.r);
  }

  render(scene, camera) {
    const { r, down, up } = this, u = this.qResolve.material.uniforms, [jx, jy] = JITTER[this.n++ % JITTER.length], e = camera.projectionMatrix.elements;
    camera.updateMatrixWorld(); this.vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (this.reset) this.prevVP.copy(this.vp);
    u.uStatic.value = this.vp.elements.every((x, i) => Math.abs(x - this.prevVP.elements[i]) < 1e-7) ? 1 : 0;
    u.uInvVP.value.copy(this.vp).invert(); u.uJit.value.set(jx, jy); u.uReset.value = this.reset;
    const e8 = e[8], e9 = e[9]; e[8] -= 2 * jx / this.scene.width; e[9] -= 2 * jy / this.scene.height; camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    r.setRenderTarget(this.scene); r.render(scene, camera);
    e[8] = e8; e[9] = e9; camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();

    const [cur, old] = this.n % 2 ? this.hist : [this.hist[1], this.hist[0]];
    u.tCur.value = this.scene.texture; u.tDepth.value = this.scene.depthTexture; u.tHist.value = old.texture; r.setRenderTarget(cur); this.qResolve.render(r);
    this.prevVP.copy(this.vp); this.reset = 0;

    this.pass(this.qBright, this.scene, down[0]);
    for (let i = 1; i < 4; i++) this.pass(this.qDown, down[i - 1], down[i]);
    this.pass(this.qUp, down[3], up[2], down[2]); this.pass(this.qUp, up[2], up[1], down[1]); this.pass(this.qUp, up[1], up[0], down[0]);
    this.uniforms.tDiffuse.value = cur.texture; this.uniforms.tBloom.value = up[0].texture;
    r.setRenderTarget(null); this.qFinal.render(r);
  }
}
