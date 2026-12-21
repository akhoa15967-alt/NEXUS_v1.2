'use strict';
/* NEXUS — bộ phân tích âm thanh: 5 dải tần, RMS, phổ 64 băng, waveform 32 mẫu, beat (bass flux) & transient (high flux).
   Đối tượng kết quả được tái sử dụng giữa các lần gọi: phải serialize (sendMessage) ngay sau analyze(). */
class NexusHist {
  constructor(n) { this.buf = new Float32Array(n); this.n = n; this.i = 0; this.c = 0; }
  push(v) { this.buf[this.i] = v; this.i = (this.i + 1) % this.n; if (this.c < this.n) this.c++; }
  reset() { this.i = 0; this.c = 0; }
  mean() { let m = 0; for (let k = 0; k < this.c; k++) m += this.buf[k]; return this.c ? m / this.c : 0; }
  std(m) { let s = 0; for (let k = 0; k < this.c; k++) { const d = this.buf[k] - m; s += d * d; } return this.c ? Math.sqrt(s / this.c) : 0; }
}
class NexusAudioEngine {
  constructor(ctx, opts = {}) {
    this.ctx = ctx;
    this.sensitivity = Math.max(0.3, opts.sensitivity || 1);
    const a = ctx.createAnalyser();
    a.fftSize = 2048; a.smoothingTimeConstant = 0.4; a.minDecibels = -88; a.maxDecibels = -12;
    this.analyser = a; this.input = a;
    this.n = a.frequencyBinCount;
    this.freq = new Uint8Array(this.n);
    this.time = new Uint8Array(a.fftSize);
    this.prev = new Float32Array(this.n);
    this.peak = new Float32Array(5).fill(0.35);
    this.hB = new NexusHist(45); this.hH = new NexusHist(45);
    this.out = { b: [0, 0, 0, 0, 0], rms: 0, beat: 0, trans: 0, spec: new Array(64).fill(0), wave: new Array(32).fill(0), silent: false, ac: 'running' };
    this.lastT = performance.now(); this.lastBeat = 0; this.lastTrans = 0; this.silentSince = null;
    this._setup();
  }
  _setup() {   // tính lại bảng bin theo sample rate hiện tại
    this.sr = this.ctx.sampleRate > 0 ? this.ctx.sampleRate : 48000;
    const hz = this.hz = this.sr / this.analyser.fftSize, n = this.n;
    const bin = (f) => Math.max(1, Math.min(n - 1, Math.round(f / hz)));
    this.ranges = [[20, 150], [150, 400], [400, 2000], [2000, 5000], [5000, 16000]].map(([l, h]) => { const lo = bin(l); return [lo, Math.min(n, Math.max(lo + 1, bin(h)))]; });
    const bl = bin(30); this.bassFlux = [bl, Math.min(n, Math.max(bl + 1, bin(200)))];
    const hl = bin(2000); this.highFlux = [hl, Math.min(n, Math.max(hl + 1, bin(12000)))];
    this.prev.fill(0); this.hB.reset(); this.hH.reset();
  }
  _at(x) {
    const i = Math.max(0, Math.min(this.n - 2, Math.floor(x))), t = Math.min(1, Math.max(0, x - i));
    return this.freq[i] * (1 - t) + this.freq[i + 1] * t;
  }
  analyze() {
    if (this.ctx.sampleRate !== this.sr) this._setup();
    const f = this.freq, o = this.out, now = performance.now();
    this.analyser.getByteFrequencyData(f);
    this.analyser.getByteTimeDomainData(this.time);
    const decay = Math.pow(0.9992, Math.min(1000, Math.max(0, now - this.lastT)) / 30); this.lastT = now;

    for (let b = 0; b < 5; b++) {
      const lo = this.ranges[b][0], hi = this.ranges[b][1]; let s = 0;
      for (let i = lo; i < hi; i++) s += f[i];
      const e = s / (Math.max(1, hi - lo) * 255);
      this.peak[b] = Math.max(e, this.peak[b] * decay);                 // AGC theo từng dải, theo thời gian thực
      o.b[b] = Math.round(Math.min(1, e / Math.max(this.peak[b], 0.3)) * 1000) / 1000;
    }
    let sq = 0; const tl = this.time.length;
    for (let i = 0; i < tl; i++) { const v = (this.time[i] - 128) / 128; sq += v * v; }
    const rms = Math.sqrt(sq / tl); o.rms = Math.round(rms * 1000) / 1000;

    const fmin = 30, fmax = 16000;           // phổ 64 băng, thang log
    for (let k = 0; k < 64; k++) {
      const b0 = fmin * Math.pow(fmax / fmin, k / 64) / this.hz, b1 = fmin * Math.pow(fmax / fmin, (k + 1) / 64) / this.hz; let v;
      if (b1 - b0 < 1) v = this._at((b0 + b1) / 2);
      else { let s = 0, c = 0; for (let i = Math.floor(b0); i <= Math.min(this.n - 1, Math.floor(b1)); i++) { s += f[i]; c++; } v = c ? s / c : 0; }
      v = v * (1 + k / 64 * 0.5);
      o.spec[k] = Number.isFinite(v) ? Math.max(0, Math.min(255, Math.round(v))) : 0;
    }
    const step = tl / 32;
    for (let i = 0; i < 32; i++) o.wave[i] = this.time[Math.floor(i * step)] - 128;

    let fb = 0, fh = 0;                       // spectral flux
    const b0 = this.bassFlux[0], b1 = this.bassFlux[1], h0 = this.highFlux[0], h1 = this.highFlux[1];
    for (let i = b0; i < b1; i++) { const d = f[i] - this.prev[i]; if (d > 0) fb += d; }
    for (let i = h0; i < h1; i++) { const d = f[i] - this.prev[i]; if (d > 0) fh += d; }
    for (let i = 0; i < this.n; i++) this.prev[i] = f[i];
    fb /= Math.max(1, b1 - b0) * 255; fh /= Math.max(1, h1 - h0) * 255;

    o.beat = 0; o.trans = 0;
    if (this.hB.c >= 12) {
      const m = this.hB.mean(), thr = m + Math.max(0.010, (1.6 / this.sensitivity) * this.hB.std(m));
      if (fb > thr && fb > 0.018 && o.b[0] > 0.3 && now - this.lastBeat > 230) {
        o.beat = Math.round(Math.min(1, 0.5 + (fb - thr) * 10 + o.b[0] * 0.25) * 1000) / 1000; this.lastBeat = now;
      }
    }
    if (this.hH.c >= 12) {
      const m = this.hH.mean(), thr = m + Math.max(0.008, (1.5 / this.sensitivity) * this.hH.std(m));
      if (fh > thr && fh > 0.012 && rms > 0.01 && now - this.lastTrans > 90) {
        o.trans = Math.round(Math.min(1, 0.45 + (fh - thr) * 14) * 1000) / 1000; this.lastTrans = now;
      }
    }
    this.hB.push(fb); this.hH.push(fh);

    if (rms < 0.003) { if (this.silentSince == null) this.silentSince = now; } else this.silentSince = null;
    o.silent = this.silentSince != null && now - this.silentSince > 1500;
    o.ac = this.ctx.state;
    return o;
  }
  dispose() { try { this.analyser.disconnect(); } catch {} }
}
if (typeof module !== 'undefined') module.exports = NexusAudioEngine;
