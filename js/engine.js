// インクの描画エンジン（WebGL2）
//  S … いま描いている一筆ぶんの素（厚み・回数・半幅・縁からの深さ）
//  P0/P1/W … 紙に定着したもの（吸光度 / 照り / 濡れ＋ラメ）
//  L0/L1/LW … まだペンが離れていない一筆。離した瞬間に同じ計算で P へ移す
import { FULL_VS, PAPER_FS, DAB_VS, DAB_FS, BAKE_FS, FLAT_FS, COMP_FS } from './shaders.js';
import { DAB } from './stroke.js';
import { absorb, hexLin } from './inks.js';

const PAPER_PX = 1024;

export class InkEngine {
  constructor(canvas) {
    const gl = this.gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    if (!gl) throw new Error('webgl2');
    if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) throw new Error('float');
    gl.getExtension('OES_texture_float_linear');
    this.canvas = canvas;
    this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    this.vao0 = gl.createVertexArray();
    this.pr = {
      dab: this.program(DAB_VS, DAB_FS), bake: this.program(FULL_VS, BAKE_FS),
      comp: this.program(FULL_VS, COMP_FS), flat: this.program(FULL_VS, FLAT_FS),
    };
    this.cache = new WeakMap();
    this.inkCache = new WeakMap();
    this.paperTex = this.makePaper();
    this.view = { x: 0, y: 0, z: 1 };
    this.dpr = 1;
    this.tilt = [0, 0];
    this.main = null;
    this.liveBuf = gl.createBuffer(); this.liveVao = this.vao(this.liveBuf);
    this.liveBox = null; this.liveOn = false;
    this.wetUntil = 0; this.wetBox = null; this.last = 0;
  }

  program(vs, fs) {
    const gl = this.gl, p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o);
      if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o));
      gl.attachShader(p, o);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i).name; u[a] = gl.getUniformLocation(p, a); }
    return { p, u };
  }

  tex(w, h, ifmt, fmt, type, filter) {
    const gl = this.gl, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, fmt, type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  fbo(...tex) {
    const gl = this.gl, f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    tex.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0));
    gl.drawBuffers(tex.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    return f;
  }

  // 一面ぶんの下絵。live=false なら書き込み中の層を持たない（書き出し・見本用）
  surface(w, h, live) {
    const gl = this.gl, F = [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT], B = [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE], W = [gl.RG16F, gl.RG, gl.HALF_FLOAT];
    const s = { w, h };
    s.S = this.tex(w, h, ...F, gl.NEAREST); s.fS = this.fbo(s.S);
    const set = () => { const a = this.tex(w, h, ...F, gl.LINEAR), b = this.tex(w, h, ...B, gl.LINEAR), c = this.tex(w, h, ...W, gl.LINEAR); return { a, b, c, f: this.fbo(a, b, c), fw: this.fbo(c) }; };
    s.P = set(); if (live) s.L = set();
    gl.disable(gl.SCISSOR_TEST); gl.clearColor(0, 0, 0, 0);
    for (const f of [s.fS, s.P.f, s.L && s.L.f]) if (f) { gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.clear(gl.COLOR_BUFFER_BIT); }
    return s;
  }
  freeSurface(s) {
    const gl = this.gl;
    for (const k of [s.P, s.L]) if (k) { [k.a, k.b, k.c].forEach(t => gl.deleteTexture(t)); gl.deleteFramebuffer(k.f); gl.deleteFramebuffer(k.fw); }
    gl.deleteTexture(s.S); gl.deleteFramebuffer(s.fS);
  }

  makePaper() {
    const gl = this.gl, N = PAPER_PX;
    const c = document.createElement('canvas'); c.width = c.height = N;
    const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, N, N);
    let s = 20260712; const rnd = () => (s = Math.imul(s ^ s >>> 15, 0x2c1b3c6d), s ^= s >>> 12, s = Math.imul(s, 0x297a2d39) + 0x9e3779b9 | 0, ((s ^ s >>> 15) >>> 0) / 4294967296);
    g.lineCap = 'round';
    for (let i = 0; i < 3400; i++) { // 繊維：ゆるく曲がった細い線を、端でつながるように四隅へも描く
      const x = rnd() * N, y = rnd() * N, a = rnd() * 6.283, l = 14 + rnd() * rnd() * 120, b = (rnd() - 0.5) * l * 0.7;
      const ex = Math.cos(a) * l, ey = Math.sin(a) * l, mx = ex / 2 - Math.sin(a) * b, my = ey / 2 + Math.cos(a) * b;
      const v = 40 + rnd() * 200 | 0; g.strokeStyle = `rgba(${v},${v},${v},${0.35 + rnd() * 0.6})`; g.lineWidth = 0.5 + rnd() * rnd() * 2.2;
      for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) {
        if (x + ox < -150 || x + ox > N + 150 || y + oy < -150 || y + oy > N + 150) continue;
        g.beginPath(); g.moveTo(x + ox, y + oy); g.quadraticCurveTo(x + ox + mx, y + oy + my, x + ox + ex, y + oy + ey); g.stroke();
      }
    }
    const fib = this.tex(1, 1, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, c);
    const t = this.tex(N, N, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    const f = this.fbo(t), p = this.program(FULL_VS, PAPER_FS);
    gl.viewport(0, 0, N, N); gl.disable(gl.BLEND); gl.disable(gl.SCISSOR_TEST); gl.useProgram(p.p); gl.bindVertexArray(this.vao0);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, fib);
    gl.uniform1i(p.u.uFib, 0); gl.uniform1f(p.u.uSize, N); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.deleteFramebuffer(f); gl.deleteTexture(fib);
    gl.bindTexture(gl.TEXTURE_2D, t); gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    const an = gl.getExtension('EXT_texture_filter_anisotropic'); if (an) gl.texParameterf(gl.TEXTURE_2D, an.TEXTURE_MAX_ANISOTROPY_EXT, 4);
    return t;
  }

  vao(buf) {
    const gl = this.gl, v = gl.createVertexArray();
    gl.bindVertexArray(v); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    for (let i = 0; i < 2; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, DAB * 4, i * 16); gl.vertexAttribDivisor(i, 1); }
    gl.bindVertexArray(null);
    return v;
  }
  gpu(st) {
    let c = this.cache.get(st);
    if (!c) {
      const gl = this.gl, b = gl.createBuffer(), d = st.dabs();
      gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, d.data, gl.STATIC_DRAW);
      c = { b, v: this.vao(b), n: d.n, box: d.box };
      this.cache.set(st, c);
    }
    return c;
  }
  forget(st) { const c = this.cache.get(st); if (c) { this.gl.deleteBuffer(c.b); this.gl.deleteVertexArray(c.v); this.cache.delete(st); } }

  resize(cssW, cssH, dpr) {
    const w = Math.max(1, Math.round(cssW * dpr)), h = Math.max(1, Math.round(cssH * dpr));
    this.dpr = dpr;
    if (this.main && this.main.w === w && this.main.h === h) return false;
    if (this.main) this.freeSurface(this.main);
    this.canvas.width = w; this.canvas.height = h;
    this.main = this.surface(w, h, true);
    this.bufView = { ...this.view };
    return true;
  }
  setPaper(paper, rule) { this.paper = paper; this.rule = rule; }

  margin(scale, paper) { return 0.75 + 1.4 / scale + paper.feather * 1.5 + paper.halo * 0.45 + paper.edge * 0.6; }

  inkU(ink) {
    let u = this.inkCache.get(ink);
    if (!u) {
      const { k, g } = absorb(ink);
      u = { k, g, halo: k.map((v, i) => v * Math.pow(0.26, g[i])), sheen: hexLin(ink.sheen), s: [ink.s[0], ink.s[1], ink.sh, ink.lame || 0] };
      this.inkCache.set(ink, u);
    }
    return u;
  }

  // 紙の座標の箱 → 面の px の箱（はみ出しは切る）
  pxBox(sf, v, box, M) {
    const s = v.s, x0 = Math.max(0, Math.floor((box[0] - M - v.x) * s) - 1), y0 = Math.max(0, Math.floor((box[1] - M - v.y) * s) - 1);
    const x1 = Math.min(sf.w, Math.ceil((box[2] + M - v.x) * s) + 1), y1 = Math.min(sf.h, Math.ceil((box[3] + M - v.y) * s) + 1);
    return x1 > x0 && y1 > y0 ? [x0, y0, x1 - x0, y1 - y0] : null;
  }

  drawS(sf, v, M, vao, n, r) {
    const gl = this.gl, p = this.pr.dab;
    gl.bindFramebuffer(gl.FRAMEBUFFER, sf.fS); gl.viewport(0, 0, sf.w, sf.h);
    gl.enable(gl.SCISSOR_TEST); gl.scissor(...r); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendEquationSeparate(gl.FUNC_ADD, gl.MAX); gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(p.p); gl.uniform3f(p.u.uV, v.s, v.x, v.y); gl.uniform2f(p.u.uRes, sf.w, sf.h); gl.uniform1f(p.u.uM, M);
    gl.bindVertexArray(vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
  }
  bake(sf, v, M, ink, paper, target, r, age, add) {
    const gl = this.gl, p = this.pr.bake, u = this.inkU(ink);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.f); gl.viewport(0, 0, sf.w, sf.h);
    gl.enable(gl.SCISSOR_TEST); gl.scissor(...r);
    if (add) { gl.enable(gl.BLEND); gl.blendEquation(gl.FUNC_ADD); gl.blendFunc(gl.ONE, gl.ONE); } else gl.disable(gl.BLEND);
    gl.useProgram(p.p); gl.bindVertexArray(this.vao0);
    this.bind(p.u.uS, 0, sf.S); this.bind(p.u.uPaper, 1, this.paperTex);
    gl.uniform3f(p.u.uV, v.s, v.x, v.y); gl.uniform1f(p.u.uM, M); gl.uniform1f(p.u.uAge, age);
    gl.uniform3fv(p.u.uK, u.k); gl.uniform3fv(p.u.uG, u.g); gl.uniform3fv(p.u.uHaloK, u.halo); gl.uniform3fv(p.u.uSheenCol, u.sheen); gl.uniform4fv(p.u.uSheen, u.s);
    gl.uniform4f(p.u.uP1, paper.edge, paper.feather, paper.soft, paper.ring);
    gl.uniform4f(p.u.uP2, paper.mottle, paper.tooth, paper.sheen, paper.halo);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  bind(loc, i, t) { const gl = this.gl; gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(loc, i); }
  clearT(target, r) {
    const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, target.f);
    if (r) { gl.enable(gl.SCISSOR_TEST); gl.scissor(...r); } else gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  }

  // 一筆を P へ定着
  put(sf, v, st, paper, now, clip) {
    const M = this.margin(v.s, paper), c = this.gpu(st); if (!c.n) return;
    let r = this.pxBox(sf, v, c.box, M); if (!r) return;
    if (clip) { // 描き直す範囲だけ
      const x0 = Math.max(r[0], clip[0]), y0 = Math.max(r[1], clip[1]), x1 = Math.min(r[0] + r[2], clip[0] + clip[2]), y1 = Math.min(r[1] + r[3], clip[1] + clip[3]);
      if (x1 <= x0 || y1 <= y0) return; r = [x0, y0, x1 - x0, y1 - y0];
    }
    const age = now == null || !st.at ? 9 : Math.max(0, (now - st.at) / 1000 / paper.dry);
    this.drawS(sf, v, M, c.v, c.n, r);
    this.bake(sf, v, M, st.ink, paper, sf.P, r, age, true);
  }

  vv(view = this.bufView) { return { s: view.z * this.dpr, x: view.x, y: view.y }; }

  // 今の見え方で全部描き直す
  rebuild(strokes, now) {
    this.bufView = { ...this.view };
    this.clearT(this.main.P); const v = this.vv();
    for (const st of strokes) this.put(this.main, v, st, this.paper, now);
    this.touchWet(now, this.paper.dry);
  }
  // 箱の中だけ描き直す（取り消し・消しゴム）
  rebuildBox(strokes, box, now) {
    const v = this.vv(), M = this.margin(v.s, this.paper), r = this.pxBox(this.main, v, box, M); if (!r) return;
    this.clearT(this.main.P, r);
    for (const st of strokes) this.put(this.main, v, st, this.paper, now, r);
  }

  live(ink, d) {
    const gl = this.gl, sf = this.main, v = this.vv(), M = this.margin(v.s, this.paper);
    if (this.liveBox) this.clearT(sf.L, this.liveBox);
    this.liveOn = false; if (!d || !d.n) { this.liveBox = null; return; }
    const r = this.pxBox(sf, v, d.box, M); this.liveBox = r; if (!r) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.liveBuf); gl.bufferData(gl.ARRAY_BUFFER, d.data, gl.DYNAMIC_DRAW);
    this.drawS(sf, v, M, this.liveVao, d.n, r);
    this.bake(sf, v, M, ink, this.paper, sf.L, r, 0, false);
    this.liveOn = true;
  }
  commit(st, now) {
    this.live(null, null);
    this.put(this.main, this.vv(), st, this.paper, now);
    this.touchWet(now, this.paper.dry);
  }
  touchWet(now, dry) { this.wetUntil = Math.max(this.wetUntil, now + dry * 1700); this.last = this.last || now; }

  // 乾く：濡れの高さを一定の速さで下げる（薄い縁から先に乾く）
  dryStep(now) {
    if (now >= this.wetUntil) { this.last = 0; return false; }
    const dt = this.last ? Math.min(now - this.last, 200) / 1000 : 0; this.last = now;
    if (!dt) return true;
    const gl = this.gl, sf = this.main, p = this.pr.flat;
    gl.bindFramebuffer(gl.FRAMEBUFFER, sf.P.fw); gl.viewport(0, 0, sf.w, sf.h); gl.disable(gl.SCISSOR_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(p.p); gl.bindVertexArray(this.vao0);
    gl.blendEquation(gl.FUNC_REVERSE_SUBTRACT); gl.uniform4f(p.u.uC, dt / this.paper.dry, 0, 0, 0); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.blendEquation(gl.MAX); gl.uniform4f(p.u.uC, 0, 0, 0, 0); gl.drawArrays(gl.TRIANGLES, 0, 3);
    return true;
  }

  composite(sf, fbo, v, bv, paper, rule, o) {
    const gl = this.gl, p = this.pr.comp, u = p.u;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.viewport(0, 0, sf.w, sf.h); gl.disable(gl.SCISSOR_TEST); gl.disable(gl.BLEND);
    gl.useProgram(p.p); gl.bindVertexArray(this.vao0);
    const L = sf.L || sf.P;
    [[u.uP0, sf.P.a], [u.uP1, sf.P.b], [u.uW, sf.P.c], [u.uL0, L.a], [u.uL1, L.b], [u.uLW, L.c], [u.uPaper, this.paperTex]].forEach(([l, t], i) => this.bind(l, i, t));
    gl.uniform3f(u.uV, v.s, v.x, v.y); gl.uniform3f(u.uB, bv.s, bv.x, bv.y); gl.uniform2f(u.uRes, sf.w, sf.h);
    gl.uniform1f(u.uFlip, o.flip ? 1 : 0); gl.uniform1f(u.uLive, o.live ? 1 : 0); gl.uniform1f(u.uClear, o.clear ? 1 : 0); gl.uniform1f(u.uBright, 1);
    gl.uniform1f(u.uRule, rule ? rule.t : 0); gl.uniform1f(u.uGap, rule && rule.g || 1);
    gl.uniform3fv(u.uPaperCol, hexLin(paper.col)); gl.uniform4f(u.uPp, paper.grain, paper.bump, paper.fiber, 0);
    gl.uniform3fv(u.uRuleCol, hexLin(rule && rule.t === 5 ? '#d9a08c' : '#c3cedb')); gl.uniform3fv(u.uLameCol, hexLin('#ffe3a0'));
    gl.uniform2f(u.uTilt, ...(o.tilt || [0, 0])); gl.uniform4f(u.uTile, ...(o.tile || [0, 0, sf.w, sf.h]));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  frame() {
    this.composite(this.main, null, this.vv(this.view), this.vv(), this.paper, this.rule, { flip: true, live: this.liveOn, tilt: this.tilt });
  }

  // 別の大きさで描き起こす（保存・見本札）。view: {x,y,s} s = px / 紙
  snapshot({ strokes, w, h, view, paper = this.paper, rule = null, clear = false, now = null, tilt, tile }) {
    const gl = this.gl, sf = this.snap && this.snap.w === w && this.snap.h === h ? this.snap : this.surface(w, h, false);
    if (this.snap && this.snap !== sf) this.freeSurface(this.snap);
    this.snap = sf; this.clearT(sf.P);
    for (const st of strokes) this.put(sf, view, st, paper, now);
    const t = this.tex(w, h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST), f = this.fbo(t);
    this.composite(sf, f, view, view, paper, rule, { clear, tilt, tile });
    const img = new ImageData(w, h), raw = new Uint8Array(img.data.buffer);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, raw);
    gl.deleteFramebuffer(f); gl.deleteTexture(t);
    return img;
  }
  // 大きな一枚は升目に分けて描く（メモリを食わない・継ぎ目は出ない）
  async render({ w, h, view, ...o }) {
    const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'), N = 1024;
    for (let y = 0; y < h; y += N) for (let x = 0; x < w; x += N) {
      g.putImageData(this.snapshot({ ...o, w: N, h: N, view: { s: view.s, x: view.x + x / view.s, y: view.y + y / view.s }, tile: [x, y, w, h] }), x, y);
      await new Promise(r => setTimeout(r));
    }
    this.endSnap(); return c;
  }
  endSnap() { if (this.snap) { this.freeSurface(this.snap); this.snap = null; } }
}
