'use strict';
/* NEXUS — Bar Mode (v1.2): hàng cột phổ chạy ngang đáy video + khối cầu nhỏ ở giữa + đường kẻ phản ứng phía trên.
   Ba kiểu chuyển động: 'wave' (uốn sóng), 'noise' (nhiễu loạn), 'stair' (bậc thang). Camera trực giao, 1 đơn vị = 1 pixel CSS. */
(function () {
  if (window.NexusVisualizer) return;
  const T = window.THREE;
  if (!T) { console.error('[NEXUS] Three.js chưa được nạp'); return; }
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const lerp = (a, b, t) => a + (b - a) * t;
  const approach = (cur, tgt, rise, fall, dt) => cur + (tgt - cur) * (1 - Math.exp(-(tgt > cur ? rise : fall) * dt));
  const ADD = T.AdditiveBlending;
  const ZERO5 = Object.freeze([0, 0, 0, 0, 0]);
  const MODES = ['wave', 'noise', 'stair'];
  const MAXBARS = 64, HALF = MAXBARS / 2, STEPS = 14, LM = 240;

  const BAR_VS = `
    uniform float uCx,uHalfW; varying float vY,vH,vWy,vX;
    void main(){ vec4 wp=instanceMatrix*vec4(position,1.0);
      vY=position.y; vH=instanceMatrix[1][1]; vWy=wp.y; vX=clamp(abs(wp.x-uCx)/uHalfW,0.0,1.0);
      gl_Position=projectionMatrix*modelViewMatrix*wp; }`;
  const BAR_FS = `
    uniform float uSeg,uSegH,uCap,uBeat,uBase; uniform vec3 uC0,uC1,uC2; varying float vY,vH,vWy,vX;
    void main(){
      if(uSeg>0.5){ float s=fract((vWy-uBase)/uSegH); if(s>0.78) discard; }
      vec3 base=vX<0.5?mix(uC0,uC1,vX*2.0):mix(uC1,uC2,(vX-0.5)*2.0);
      vec3 col=mix(base*0.5,base*1.15+vec3(0.12),vY);
      float cap=step((1.0-vY)*vH,uCap);
      col=mix(col,vec3(0.9,1.0,1.0),cap*0.85);
      col*=1.0+uBeat*0.3;
      gl_FragColor=vec4(col,0.95); }`;
  const CORE_VS = `
    uniform float uTime,uMid,uBeat; varying vec3 vN; varying vec3 vP; varying vec3 vView;
    void main(){
      vec3 p=position;
      float n=sin(p.x*3.1+uTime*1.3)*sin(p.y*3.7-uTime*1.1)*sin(p.z*2.9+uTime*0.9);
      float n2=sin(p.x*7.0-uTime*2.0+p.y*5.0)*sin(p.z*6.0+uTime*1.7);
      float d=n*(0.09+uMid*0.30)+n2*uMid*0.12+uBeat*0.28;
      vec3 pos=p+normal*d; vP=pos; vN=normalize(normalMatrix*normal); vView=vec3(0.0,0.0,1.0);
      gl_Position=projectionMatrix*modelViewMatrix*vec4(pos,1.0); }`;
  const CORE_FS = `
    uniform float uTime,uBass,uBeat; varying vec3 vN; varying vec3 vP; varying vec3 vView;
    void main(){
      vec3 N=normalize(vN),V=normalize(vView);
      float fr=pow(1.0-max(dot(N,V),0.0),2.4);
      float w1=sin(vP.x*5.0+sin(vP.y*4.0+uTime*1.6)*2.0+uTime*2.0);
      float w2=sin(vP.y*6.0+sin(vP.z*5.0-uTime*1.3)*2.0-uTime*1.5);
      float w3=sin(vP.z*7.0+vP.x*3.0+uTime*2.4);
      float veins=pow(1.0-abs(w1*w2),6.0)*0.9+pow(1.0-abs(w3),10.0)*0.5;
      vec3 cy=vec3(0.0,0.9,1.0),vi=vec3(0.55,0.25,1.0);
      vec3 base=mix(vi,cy,0.5+0.5*w1*w3);
      vec3 col=base*(0.35+fr*1.2)+cy*veins*(0.5+uBass*0.7)+vec3(1.0)*fr*uBeat*0.5;
      col*=1.0+uBeat*0.6;
      float a=clamp(0.3+fr*0.8+veins*0.4+(uBass*0.35+uBeat*0.5)*0.2,0.0,1.0);
      gl_FragColor=vec4(col,a); }`;

  function glowTexture() {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(120,230,255,.55)');
    gr.addColorStop(0.6, 'rgba(110,70,255,.18)'); gr.addColorStop(1, 'rgba(60,0,160,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    return new T.CanvasTexture(c);
  }
  const bump = (u, c, w) => { const z = (u - c) / w; return Math.exp(-z * z); };
  // Một nhịp tim (ECG): sóng P nhỏ, Q lõm, R nhọn cao, S lõm, sóng T
  const ecg = (u) => 0.14 * bump(u, 0.12, 0.05) - 0.22 * bump(u, 0.27, 0.018) + 1.0 * bump(u, 0.33, 0.022) - 0.35 * bump(u, 0.39, 0.022) + 0.28 * bump(u, 0.62, 0.08);

  class NexusVisualizer {
    constructor(canvas) {
      this.canvas = canvas; this.disposed = false; this.running = false; this.raf = 0;
      this.time = 0; this.last = 0; this.fps = 60; this.lowFrames = 0; this.quality = 0; this.lost = false;
      this.mode = 'wave'; this.w = 600; this.h = 200; this.lay = null;
      this.tg = { b: [0, 0, 0, 0, 0], spec: new Float32Array(64), bpm: 0, phase: 0, confidence: 0 };
      this.lastFeed = 0; this.pulses = []; this.ripple = null; this.flash = 0; this.jit = 0;
      this.renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
      this.renderer.setClearColor(0x000000, 0);
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.scene = new T.Scene();
      this.camera = new T.OrthographicCamera(0, this.w, this.h, 0, -100, 100);
      this._buildBars(); this._buildCore(); this._buildLine();
      this._onLost = (e) => { e.preventDefault(); this.lost = true; };
      this._onRestored = () => { this.lost = false; };
      canvas.addEventListener('webglcontextlost', this._onLost); canvas.addEventListener('webglcontextrestored', this._onRestored);
      this._loop = this._loop.bind(this);
      this.resize(canvas.clientWidth || 600, canvas.clientHeight || 200);
    }

    /* ---------- CỘT PHỔ ---------- */
    _buildBars() {
      const geo = new T.PlaneGeometry(1, 1); geo.translate(0, 0.5, 0);
      this.barU = { uCx: { value: 0 }, uHalfW: { value: 1 }, uBase: { value: 0 }, uSeg: { value: 0 }, uSegH: { value: 10 }, uCap: { value: 3 }, uBeat: { value: 0 },
        uC0: { value: new T.Color(0xffd84a) }, uC1: { value: new T.Color(0xffa900) }, uC2: { value: new T.Color(0xff6a00) } };
      this.bars = new T.InstancedMesh(geo, new T.ShaderMaterial({ uniforms: this.barU, vertexShader: BAR_VS, fragmentShader: BAR_FS, transparent: true, depthWrite: false }), MAXBARS);
      this.glowBars = new T.InstancedMesh(geo, new T.MeshBasicMaterial({ color: 0xffc42e, transparent: true, opacity: 0.16, blending: ADD, depthWrite: false }), MAXBARS);
      this.bars.frustumCulled = this.glowBars.frustumCulled = false; this.bars.renderOrder = 1; this.glowBars.renderOrder = 0;
      this.bars.instanceMatrix.setUsage(T.DynamicDrawUsage); this.glowBars.instanceMatrix.setUsage(T.DynamicDrawUsage);
      this.scene.add(this.glowBars, this.bars);
      this.hL = new Float32Array(HALF); this.hR = new Float32Array(HALF); this.raw = new Float32Array(HALF); this.shp = new Float32Array(HALF);
    }
    _updateBars(dt, stale) {
      const L = this.lay, n = L.nSide, mode = this.mode, t = this.time, c = this.core, tg = this.tg.spec;
      const barMax = L.barMax, segH = barMax / STEPS, arr = this.bars.instanceMatrix.array, garr = this.glowBars.instanceMatrix.array;
      const raw = this.raw, shp = this.shp, jit = this.jit, stair = mode === 'stair';
      let front = -1, rpow = 0;
      if (this.ripple) { const age = t - this.ripple.t0; if (age > 1.6) this.ripple = null; else { front = age * n * 1.2; rpow = this.ripple.pow * Math.exp(-2.0 * age); } }
      for (let side = 0; side < 2; side++) {
        const H = side ? this.hR : this.hL;
        for (let i = 0; i < n; i++) {                       // phổ → độ cao, từ tâm (bass) ra mép (treble)
          const pos = Math.min(63, (n > 1 ? i / (n - 1) : 0) * 63 + side * 0.6), i0 = Math.floor(pos), f = pos - i0, i1 = Math.min(63, i0 + 1);
          raw[i] = stale ? 0 : tg[i0] * (1 - f) + tg[i1] * f;
        }
        for (let i = 0; i < n; i++) shp[i] = Math.pow(raw[i], 1.15) * (1 + 0.7 * (n > 1 ? i / (n - 1) : 0));
        for (let i = 0; i < n; i++) {
          let tgt;
          if (mode === 'wave') {                           // uốn sóng: làm mượt giữa các cột + sóng chạy + gợn lan từ tâm khi có beat
            const s = 0.25 * shp[i > 0 ? i - 1 : 0] + 0.5 * shp[i] + 0.25 * shp[i < n - 1 ? i + 1 : n - 1];
            const z = (i - front) / 3;
            tgt = s * (1 + 0.22 * Math.sin(i * 0.38 - t * 3.2 + side * 0.7) * (0.25 + c.bass)) + (front >= 0 ? rpow * Math.exp(-z * z) * 0.5 : 0);
          } else if (mode === 'noise') {                   // nhiễu loạn: mỗi cột dao động độc lập, giật nhanh
            const nz = 0.5 + 0.5 * Math.sin(t * (9 + (i % 7)) + i * 12.9898 + side * 3.1) * Math.sin(t * (5 + (i % 5) * 1.3) + i * 4.37);
            tgt = shp[i] * (0.4 + 1.0 * nz) + jit * 0.18 * nz;
          } else tgt = shp[i];                              // bậc thang: lượng tử hóa khi hiển thị
          tgt = clamp(tgt, 0, 1.05);
          const atk = (14 + ((i * 7 + side * 3) % 9) * 2) * (stair ? 1.5 : 1), rel = 3 + ((i * 5 + side) % 7) * 0.7;
          const h = H[i] = Math.min(barMax, approach(H[i], tgt * barMax, atk, rel, dt));
          const hd = Math.min(barMax, stair ? Math.max(1, Math.round(h / segH)) * segH : Math.max(3, h));
          const x = side ? L.cx + L.gapHalf + L.bw / 2 + i * L.pitch : L.cx - L.gapHalf - L.bw / 2 - i * L.pitch;
          const o = (side * n + i) * 16;
          arr[o] = L.bw; arr[o + 5] = hd; arr[o + 10] = 1; arr[o + 12] = x; arr[o + 13] = L.y0; arr[o + 14] = 0; arr[o + 15] = 1;
          garr[o] = L.bw * 2.4; garr[o + 5] = hd + 10; garr[o + 10] = 1; garr[o + 12] = x; garr[o + 13] = L.y0 - 4; garr[o + 14] = 0; garr[o + 15] = 1;
        }
      }
      this.bars.instanceMatrix.needsUpdate = true; this.glowBars.instanceMatrix.needsUpdate = true;
      this.barU.uBeat.value = clamp(this.flash, 0, 1); this.barU.uSeg.value = stair ? 1 : 0;
    }

    /* ---------- KHỐI CẦU NHỎ Ở GIỮA ---------- */
    _buildCore() {
      this.coreU = { uTime: { value: 0 }, uBass: { value: 0 }, uMid: { value: 0 }, uBeat: { value: 0 } };
      this.coreMesh = new T.Mesh(new T.IcosahedronGeometry(1, 4), new T.ShaderMaterial({ uniforms: this.coreU, vertexShader: CORE_VS, fragmentShader: CORE_FS, transparent: true, depthWrite: false, blending: ADD }));
      this.shell = new T.Mesh(new T.IcosahedronGeometry(1.3, 1), new T.MeshBasicMaterial({ color: 0x35d6ff, wireframe: true, transparent: true, opacity: 0.32, blending: ADD, depthWrite: false }));
      this.glowTex = glowTexture();
      this.glow = new T.Sprite(new T.SpriteMaterial({ map: this.glowTex, transparent: true, blending: ADD, depthWrite: false, opacity: 0.8 }));
      this.glow.renderOrder = 3; this.coreMesh.renderOrder = 4; this.shell.renderOrder = 5;
      this.coreGroup = new T.Group(); this.coreGroup.add(this.glow, this.coreMesh, this.shell); this.scene.add(this.coreGroup);
      this.core = { bass: 0, mid: 0, tre: 0, x: 0, v: 0, beat: 0, sc: 1 };
    }
    _updateCore(dt, tb) {
      const c = this.core, L = this.lay;
      c.bass = approach(c.bass, tb[0], 14, 3.2, dt); c.mid = approach(c.mid, tb[2], 8, 4, dt); c.tre = approach(c.tre, tb[4], 18, 6, dt);
      const acc = (c.bass * 0.9 - c.x) * 70 - c.v * 11; c.v += acc * dt; c.x = clamp(c.x + c.v * dt, -0.05, 1.15);   // lò xo theo bass
      c.beat *= Math.exp(-10.5 * dt);
      const rhythmPulse = this.tg.confidence > 0.45 && this.tg.bpm >= 40
        ? Math.exp(-this.tg.phase * 16) * this.tg.confidence * 0.72 : 0;
      c.beat = Math.max(c.beat, rhythmPulse);
      const tempoRate = this.tg.bpm > 0 ? clamp(this.tg.bpm / 120, 0.55, 1.8) : 1;
      const sc = c.sc = L.sr * (1 + c.x * 0.22 + c.beat * 1.05);
      this.coreMesh.scale.setScalar(sc); this.shell.scale.setScalar(sc);
      this.coreMesh.rotation.y += dt * (0.65 + c.mid * 1.35 + tempoRate * c.beat * 0.22);
      this.coreMesh.rotation.x += dt * (0.22 + c.bass * 0.65 + c.beat * 0.16);
      this.shell.rotation.y -= dt * (0.5 + tempoRate * 0.12); this.shell.rotation.z += dt * 0.2;
      this.glow.scale.setScalar(sc * 4.8 * (1 + c.beat * 0.9));
      this.glow.material.opacity = clamp(0.45 + c.bass * 0.25 + c.beat * 0.45, 0, 1);
      const u = this.coreU; u.uTime.value = this.time; u.uBass.value = c.bass; u.uMid.value = c.mid; u.uBeat.value = clamp(c.beat, 0, 1);
    }

    /* ---------- ĐƯỜNG KẺ PHÍA TRÊN ---------- */
    _buildLine() {
      this.lineY = new Float32Array(LM); this.lcBase = new Float32Array(LM * 3);
      const idx = []; for (let j = 0; j < LM - 1; j++) { const a = 2 * j; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      const mk = (op, order) => {
        const g = new T.BufferGeometry();
        g.setAttribute('position', new T.BufferAttribute(new Float32Array(LM * 6), 3).setUsage(T.DynamicDrawUsage));
        g.setAttribute('color', new T.BufferAttribute(new Float32Array(LM * 6), 3).setUsage(T.DynamicDrawUsage)); g.setIndex(idx);
        const m = new T.Mesh(g, new T.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: op, blending: ADD, depthWrite: false, side: T.DoubleSide }));
        m.frustumCulled = false; m.renderOrder = order; this.scene.add(m); return m;
      };
      this.lineGlow = mk(0.3, 2); this.lineCore = mk(1, 6);
    }
    _updateLine(dt, tb) {
      const L = this.lay, M = LM, W = L.W, c = this.core, t = this.time, mode = this.mode, A = L.lineAmp, cx = W / 2;
      for (let k = this.pulses.length - 1; k >= 0; k--) if (t - this.pulses[k].t0 > this.pulses[k].life) this.pulses.splice(k, 1);
      const amp = clamp(0.2 + c.x * 0.9 + c.beat * 0.7, 0, 1.6);     // biên độ theo chuyển động của khối cầu
      const nzAmp = (mode === 'noise' ? 0.3 : 0.06) * (0.25 + tb[4] * 1.2 + this.jit);
      const k = 1 - Math.exp(-32 * dt);
      const pc = this.lineCore.geometry.attributes.position.array, pg = this.lineGlow.geometry.attributes.position.array;
      const cc = this.lineCore.geometry.attributes.color.array, cg = this.lineGlow.geometry.attributes.color.array;
      for (let j = 0; j < M; j++) {
        const x = j / (M - 1) * W, xn = (x - cx) / cx, ax = Math.abs(xn), env = 1 - 0.45 * ax;
        let y = (Math.sin(xn * 7 + t * 2.2) * 0.22 + Math.sin(xn * 13 - t * 3.1) * 0.12) * (0.25 + c.bass * 1.1) * env * amp;
        for (let p = 0; p < this.pulses.length; p++) {              // nhịp tim lan ra hai phía từ khối cầu
          const P = this.pulses[p], age = t - P.t0, u = (P.speed * age - Math.abs(x - cx)) / P.len;
          if (u > 0 && u < 1) y += P.pow * ecg(u) * Math.exp(-1.6 * age) * (1 - 0.4 * ax);
        }
        if (nzAmp > 0.001) y += nzAmp * Math.sin(t * (21 + (j % 5) * 3) + j * 7.13) * Math.sin(t * 13 + j * 2.9);
        y = clamp(y, -0.4, 1.25);
        if (mode === 'stair') { y = Math.round(y * 5) / 5; this.lineY[j] = y; }   // nhảy thẳng tới từng nấc
        else this.lineY[j] += (y - this.lineY[j]) * k;
        const py = L.lineBase + this.lineY[j] * A, b = 0.7 + 0.9 * Math.min(1, Math.abs(this.lineY[j])), o = j * 6, q = j * 3;
        pc[o + 1] = py - 1.25; pc[o + 4] = py + 1.25; pg[o + 1] = py - 4.5; pg[o + 4] = py + 4.5;
        const r = this.lcBase[q] * b, g = this.lcBase[q + 1] * b, bl = this.lcBase[q + 2] * b;
        cc[o] = cc[o + 3] = r; cc[o + 1] = cc[o + 4] = g; cc[o + 2] = cc[o + 5] = bl; cg[o] = cg[o + 3] = r; cg[o + 1] = cg[o + 4] = g; cg[o + 2] = cg[o + 5] = bl;
      }
      for (const m of [this.lineCore, this.lineGlow]) { m.geometry.attributes.position.needsUpdate = true; m.geometry.attributes.color.needsUpdate = true; }
    }

    /* ---------- ĐIỀU PHỐI ---------- */
    _onBeat(I) {
      this.core.beat = Math.max(this.core.beat, I); this.flash = Math.max(this.flash, I);
      this.ripple = { t0: this.time, pow: I };
      this.pulses.push({ t0: this.time, pow: 0.9 + 0.5 * I, speed: this.lay.W * 0.85, len: this.lay.W * 0.2, life: 1.4 });
      if (this.pulses.length > 6) this.pulses.shift();
    }
    _onTrans(I) { this.jit = Math.max(this.jit, I); }
    setMode(m) { if (MODES.indexOf(m) >= 0) { this.mode = m; this.ripple = null; } }
    feed(f) {
      if (!this.running || this.disposed || !f || !f.b || !f.spec) return;   // đang ẩn/tạm dừng: không tích tụ sự kiện
      const n = (x) => (Number.isFinite(x) ? x : 0);
      this.lastFeed = performance.now();
      for (let i = 0; i < 5; i++) this.tg.b[i] = clamp(n(f.b[i]), 0, 1);
      for (let i = 0; i < 64; i++) this.tg.spec[i] = clamp(n(f.spec[i]) / 255, 0, 1);
      this.tg.bpm = clamp(n(f.bpm), 0, 240);
      this.tg.phase = clamp(n(f.beatPhase), 0, 1);
      this.tg.confidence = clamp(n(f.tempoConfidence), 0, 1);
      if (f.beat > 0) this._onBeat(clamp(n(f.beat), 0, 1));
      if (f.trans > 0) this._onTrans(clamp(n(f.trans), 0, 1));
    }
    update(dt) {
      const stale = performance.now() - this.lastFeed > 600, tb = stale ? ZERO5 : this.tg.b;
      this.flash *= Math.exp(-7 * dt); this.jit *= Math.exp(-9 * dt);
      this._updateCore(dt, tb); this._updateBars(dt, stale); this._updateLine(dt, tb);
    }
    _loop(ts) {
      if (!this.running || this.disposed) return;
      this.raf = requestAnimationFrame(this._loop);
      const t = ts / 1000; let dt = this.last ? t - this.last : 0.016; this.last = t;
      if (dt > 0 && dt < 0.2) { this.fps = lerp(this.fps, 1 / dt, 0.05); this.lowFrames = this.fps < 35 ? this.lowFrames + 1 : Math.max(0, this.lowFrames - 1); }
      if (this.lowFrames > 120) this._degrade();
      dt = Math.min(Math.max(dt, 0.001), 0.05); this.time += dt;
      if (this.lost) return;
      this.update(dt); this.renderer.render(this.scene, this.camera);
    }
    _degrade() {   // chỉ giảm độ phân giải khi FPS thấp kéo dài; hình dạng giữ nguyên
      this.lowFrames = 0; if (this.quality >= 2) return; this.quality++;
      this.dpr = this.quality === 1 ? 1 : 0.75; this.resize(this.w, this.h);
    }
    _layout() {
      const W = this.w, H = this.h, y0 = 4, barMax = Math.max(20, 0.5 * H), lineAmp = 0.13 * H, gap = Math.max(8, 0.04 * H);
      const sr = clamp(Math.min(barMax * 0.21, 38), 10, 40), gapHalf = sr * 1.6 + 10;
      const bw = clamp(W / 110, 5, 12), pitch = bw + Math.max(6, bw * 0.85);
      const nSide = clamp(Math.floor((W / 2 - gapHalf - bw) / pitch), 8, HALF);
      const L = this.lay = { W, H, y0, barMax, lineAmp, gap, lineBase: y0 + barMax + gap + 0.4 * lineAmp, sr, gapHalf, bw, pitch, nSide, cx: W / 2, cy: y0 + Math.max(sr * 1.2, barMax * 0.45) };
      const u = this.barU; u.uCx.value = L.cx; u.uHalfW.value = W / 2; u.uBase.value = y0; u.uSegH.value = barMax / STEPS;
      this.bars.count = this.glowBars.count = 2 * nSide;
      this.coreGroup.position.set(L.cx, L.cy, 0);
      const pc = this.lineCore.geometry.attributes.position.array, pg = this.lineGlow.geometry.attributes.position.array;
      for (let j = 0; j < LM; j++) {
        const x = j / (LM - 1) * W, ax = Math.abs((x - L.cx) / L.cx), o = j * 6, q = j * 3;
        pc[o] = pc[o + 3] = pg[o] = pg[o + 3] = x; pc[o + 2] = pc[o + 5] = pg[o + 2] = pg[o + 5] = 0;
        const a = Math.min(1, ax * 2), b = Math.max(0, ax * 2 - 1);   // tâm trắng-lơ → xanh → tím ở mép
        this.lcBase[q] = lerp(lerp(0.7, 0.2, a), 0.6, b); this.lcBase[q + 1] = lerp(lerp(1, 0.55, a), 0.3, b); this.lcBase[q + 2] = 1;
      }
      this.lineY.fill(0);
    }
    resize(w, h) {
      this.w = Math.max(40, Math.round(w)); this.h = Math.max(40, Math.round(h));
      this.renderer.setPixelRatio(this.dpr); this.renderer.setSize(this.w, this.h, false);
      const c = this.camera; c.left = 0; c.right = this.w; c.top = this.h; c.bottom = 0; c.updateProjectionMatrix();
      this._layout();
    }
    setActive(on) {
      if (this.disposed) return;
      if (on && !this.running) { this.running = true; this.last = 0; this.fps = 60; this.lowFrames = 0; this.pulses.length = 0; this.ripple = null; this.raf = requestAnimationFrame(this._loop); }
      else if (!on && this.running) { this.running = false; cancelAnimationFrame(this.raf); this.raf = 0; }
    }
    dispose() {
      if (this.disposed) return; this.setActive(false); this.disposed = true; this.pulses.length = 0;
      this.canvas.removeEventListener('webglcontextlost', this._onLost); this.canvas.removeEventListener('webglcontextrestored', this._onRestored);
      this.scene.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); } });
      if (this.glowTex) this.glowTex.dispose();
      this.bars.dispose(); this.glowBars.dispose();
      this.renderer.dispose(); try { this.renderer.forceContextLoss(); } catch {}
    }
  }
  window.NexusVisualizer = NexusVisualizer;
})();
