// ペン先が紙をこする音。録音ではなく、雑音をその場の速さと筆圧で形づくる。
export class PenSound {
  constructor() { this.on = true; this.v = 0; }
  start() {
    if (this.ac) { if (this.ac.state === 'suspended') this.ac.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    const ac = this.ac = new AC({ latencyHint: 'interactive' }), n = ac.sampleRate * 3 | 0;
    const buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
    let a = 0, g = 0.5, tg = 0.5; // 紙の目：ざらつきが細かく強弱する
    for (let i = 0; i < n; i++) {
      if (i % 90 === 0) tg = Math.pow(Math.random(), 2.2);
      g += (tg - g) * 0.02; const w = Math.random() * 2 - 1; a += (w - a) * 0.6;
      d[i] = a * (0.25 + 0.95 * g);
    }
    const src = this.src = ac.createBufferSource(); src.buffer = buf; src.loop = true;
    const bp = this.bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 3200; bp.Q.value = 0.75;
    const hp = ac.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 900;
    const lo = ac.createBiquadFilter(); lo.type = 'bandpass'; lo.frequency.value = 420; lo.Q.value = 1.1; // 机の鳴り
    this.g = ac.createGain(); this.g.gain.value = 0; this.gl = ac.createGain(); this.gl.gain.value = 0;
    const out = this.out = ac.createGain(); out.gain.value = 0.5; out.connect(ac.destination);
    src.connect(hp); hp.connect(bp); bp.connect(this.g); this.g.connect(out); src.connect(lo); lo.connect(this.gl); this.gl.connect(out); src.start();
  }
  touch(f = 0.5) { // 紙に触れた瞬間の「とっ」
    if (!this.on) return; this.start(); const ac = this.ac; if (!ac) return;
    const t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain();
    o.frequency.setValueAtTime(210, t); o.frequency.exponentialRampToValueAtTime(85, t + 0.03);
    g.gain.setValueAtTime(0.05 + 0.07 * f, t); g.gain.exponentialRampToValueAtTime(0.0005, t + 0.05);
    o.connect(g); g.connect(this.out); o.start(t); o.stop(t + 0.06);
  }
  move(speed, p = 0.5, rough = 0.3) { // speed: px/ms
    if (!this.on || !this.ac) return; const t = this.ac.currentTime, v = Math.min(speed, 4);
    const a = v < 0.01 ? 0 : Math.pow(v / 1.6, 0.7) * (0.35 + 0.65 * p) * (0.10 + 0.16 * rough);
    this.g.gain.setTargetAtTime(a, t, 0.018); this.gl.gain.setTargetAtTime(a * 0.5, t, 0.03);
    this.bp.frequency.setTargetAtTime(2300 + v * 1050, t, 0.03); this.src.playbackRate.setTargetAtTime(0.75 + v * 0.22, t, 0.04);
  }
  stop() { if (!this.ac) return; const t = this.ac.currentTime; this.g.gain.setTargetAtTime(0, t, 0.012); this.gl.gain.setTargetAtTime(0, t, 0.012); }
}
