// ひと筆の座標列 → ペン先が紙に触れた跡（dab）の列。
// ここで決まるのは「線幅」と「その場所に残るインクの厚み」。色は engine.js 側。
//
// 点は 6 個組: x, y（紙の座標）, 筆圧 0..1（-1 = 筆圧なし）, 時刻ms, 方位rad（-1 = 不明）, 仰角rad

export const STRIDE = 6;
export const DAB = 8;

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const mix = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// 1次元のなめらかなノイズ（インクの出のむら用）
function hash1(i, seed) {
  let h = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(seed | 0, 0xc2b2ae35);
  h ^= h >>> 13; h = Math.imul(h, 0x27d4eb2f); h ^= h >>> 15;
  return (h >>> 0) / 4294967295;
}
function noise1(x, seed) {
  const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
  return mix(hash1(i, seed), hash1(i + 1, seed), u) * 2 - 1;
}

// 前後から一回ずつ均す（遅れの出ない指数平均）
function smooth(a, n, k) {
  if (n < 3 || k <= 0.5) return;
  const c = 1 - Math.exp(-1 / k);
  let v = a[0];
  for (let i = 0; i < n; i++) { v += (a[i] - v) * c; a[i] = v; }
  v = a[n - 1];
  for (let i = n - 1; i >= 0; i--) { v += (a[i] - v) * c; a[i] = v; }
}

export const DEFAULT_AZ = 62 * Math.PI / 180; // ペン軸が右下へ倒れる向き（右手）

/**
 * st: { p:number[], nib, size, seed, zs, rest, mouse, flow, az }
 * done: 書き終えたか（払いの抜き・止めの溜まりは書き終えてから決まる）
 */
export function buildDabs(st, done = true) {
  const P = st.p, n = (P.length / STRIDE) | 0, nib = st.nib;
  const W = nib.w * (st.size || 1);
  const zs = st.zs || 1;
  const baseR = W * 0.5;
  if (!n) return { data: new Float32Array(0), n: 0, box: [0, 0, 0, 0] };

  // ---- 1. 点をなめらかな曲線にして細かく刻む
  const step = clamp(baseR * 0.3, 0.22, 1.2);
  const X = [], Y = [], PR = [], T = [], AZ = [], AL = [];
  const put = (x, y, p, t, az, al) => { X.push(x); Y.push(y); PR.push(p); T.push(t); AZ.push(az); AL.push(al); };
  const g = (i, k) => P[i * STRIDE + k];
  put(g(0, 0), g(0, 1), g(0, 2), g(0, 3), g(0, 4), g(0, 5));
  const line = (i, t0, j, t1) => { // 点 i..j の間（比率 t0..t1）を直線で
    const ax = mix(g(i, 0), g(j, 0), t0), ay = mix(g(i, 1), g(j, 1), t0), bx = mix(g(i, 0), g(j, 0), t1), by = mix(g(i, 1), g(j, 1), t1);
    const m = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step));
    for (let s = 1; s <= m; s++) {
      const u = mix(t0, t1, s / m);
      put(mix(ax, bx, s / m), mix(ay, by, s / m), mix(g(i, 2), g(j, 2), u), mix(g(i, 3), g(j, 3), u), g(j, 4), mix(g(i, 5), g(j, 5), u));
    }
  };
  if (n === 2) line(0, 0, 1, 1);
  else if (n > 2) {
    line(0, 0, 1, 0.5);
    for (let i = 1; i < n - 1; i++) {
      const ax = (g(i - 1, 0) + g(i, 0)) / 2, ay = (g(i - 1, 1) + g(i, 1)) / 2;
      const cx = g(i, 0), cy = g(i, 1);
      const bx = (g(i, 0) + g(i + 1, 0)) / 2, by = (g(i, 1) + g(i + 1, 1)) / 2;
      const len = Math.hypot(cx - ax, cy - ay) + Math.hypot(bx - cx, by - cy);
      const m = Math.max(1, Math.ceil(len / step));
      for (let s = 1; s <= m; s++) {
        const u = s / m, a = (1 - u) * (1 - u), b = 2 * u * (1 - u), c = u * u;
        const pa = (g(i - 1, 2) + g(i, 2)) / 2, pb = (g(i, 2) + g(i + 1, 2)) / 2;
        const ta = (g(i - 1, 3) + g(i, 3)) / 2, tb = (g(i, 3) + g(i + 1, 3)) / 2;
        put(a * ax + b * cx + c * bx, a * ay + b * cy + c * by,
          a * pa + b * g(i, 2) + c * pb, a * ta + b * g(i, 3) + c * tb, g(i, 4), g(i, 5));
      }
    }
    line(n - 2, 0.5, n - 1, 1);
  }
  const N = X.length;
  const S = new Float32Array(N);
  for (let i = 1; i < N; i++) S[i] = S[i - 1] + Math.hypot(X[i] - X[i - 1], Y[i] - Y[i - 1]);
  const L = S[N - 1];
  const unit = N > 1 ? Math.max(L / (N - 1), 1e-3) : step; // 1刻みの長さ

  // ---- 2. 速さ（画面の px/ms）
  const V = new Float32Array(N);
  const win = Math.max(2, Math.round(3 / zs / unit));
  for (let i = 0; i < N; i++) {
    const a = Math.max(0, i - win), b = Math.min(N - 1, i + win);
    V[i] = clamp((S[b] - S[a]) * zs / Math.max(T[b] - T[a], 0.5), 0.005, 9);
  }
  smooth(V, N, 5 / zs / unit);

  // ---- 3. 筆圧。マウスや指には無いので、速さから手の力の抜けを推しはかる
  const F = new Float32Array(N);
  const real = PR[0] >= 0 && !st.mouse;
  const vEnd = N > 4 ? V[Math.max(0, N - 1 - Math.round(4 / zs / unit))] : 0;
  const rest = st.rest || 0;
  const flick = done ? sstep(0.3, 1.5, vEnd) * (1 - sstep(40, 140, rest)) : 0; // 払いで抜けたか
  if (real) {
    for (let i = 0; i < N; i++) F[i] = clamp(PR[i], 0, 1);
    smooth(F, N, 1.6 / zs / unit);
  } else {
    for (let i = 0; i < N; i++) F[i] = 0.66 - 0.3 * Math.tanh(V[i] / 2.2) + 0.1 * noise1(S[i] * zs / 52, st.seed + 5) + 0.05 * noise1(S[i] * zs / 17, st.seed + 7);
    const dir = nib.dir ?? 0.05; // 下へ引くとき力が入り、上へ払うとき抜ける
    for (let i = 0; i < N; i++) {
      const a = Math.max(0, i - win), b = Math.min(N - 1, i + win), dx = X[b] - X[a], dy = Y[b] - Y[a], m = Math.hypot(dx, dy);
      if (m > 1e-4) F[i] = clamp(F[i] + dir * (dy * 0.92 + dx * 0.2) / m, 0.03, 1);
    }
    smooth(F, N, 7 / zs / unit);
    const inLen = Math.min(5 / zs, L * 0.25); // 入り
    for (let i = 0; i < N && S[i] < inLen; i++) F[i] *= mix(0.72, 1, S[i] / inLen);
    if (done) { // 止めても、離れぎわは少しだけ痩せる
      const o = Math.min(L * 0.3, baseR * 1.8);
      for (let i = N - 1; i >= 0 && L - S[i] < o; i--) F[i] *= mix(0.5, 1, Math.sqrt((L - S[i]) / o));
    }
    if (flick > 0) {
      const out = Math.min(L * 0.5, mix(6, 46, flick) / zs);
      for (let i = N - 1; i >= 0; i--) {
        const d = L - S[i]; if (d > out) break;
        const u = d / out;
        F[i] *= mix(1, mix(0.04, 1, Math.pow(u, 0.75)), flick);
      }
    }
  }

  // ---- 4. 線幅
  const R = new Float32Array(N);
  const soft = nib.soft ?? 1;
  for (let i = 0; i < N; i++) {
    const p = F[i];
    let k = mix(nib.lo, nib.hi, Math.pow(p, soft));
    k *= mix(0.34, 1, sstep(0, 0.16, p));                 // 紙を離れる寸前は接点が痩せる
    k *= 1 - 0.13 * Math.tanh(V[i] / 2.2);                // 速いと痩せ
    k *= 1 + 0.11 / (1 + V[i] / 0.09);                    // 止まると紙へ広がる
    if (AL[i] > 0) k *= 1 + (nib.tilt ?? 0.18) * Math.cos(AL[i]);
    k *= 1 + 0.022 * noise1(S[i] / (baseR * 2.6), st.seed + 11) + 0.045 * noise1(S[i] / (baseR * 9), st.seed + 13);
    R[i] = Math.max(baseR * k, 0.16);
  }
  smooth(R, N, baseR * 0.8 / unit);

  // ---- 5. インクの厚み。ペン先の溜まりから出て、足りなくなれば薄くなる
  const H = new Float32Array(N);
  const flow = (st.flow ?? 1) * (nib.flow ?? 1);
  let vol = 1;
  for (let i = 0; i < N; i++) {
    const ds = i ? S[i] - S[i - 1] : 0, dt = i ? Math.max(T[i] - T[i - 1], 0) : 0;
    vol += (1 - vol) * (1 - Math.exp(-dt / 240));
    vol = Math.max(0, vol - ds * zs * R[i] / baseR * (nib.thirst ?? 0.0011));
    let h = 0.66 + 0.74 / (1 + 0.85 * Math.pow(V[i] / 1.1, 1.1)); // 速くても色は残る（マウスは手書きより何倍も速い）
    h *= 0.76 + 0.24 * vol;
    h *= 0.82 + 0.36 * F[i];
    h *= mix(0.34, 1, sstep(0, 0.22, F[i]));
    h *= 1 + 0.2 * noise1(S[i] * zs / 44, st.seed) + 0.09 * noise1(S[i] * zs / 11, st.seed + 3);
    H[i] = h * flow;
  }
  // 乾くまでのあいだに、濡れた線の中をインクが動く：均しながら、太い所へ寄る
  smooth(H, N, baseR * 1.9 / unit);
  const Rm = Float32Array.from(R);
  smooth(Rm, N, baseR * 6 / unit);
  for (let i = 0; i < N; i++) H[i] *= Math.pow(clamp(R[i] / Rm[i], 0.4, 1.8), 0.6);
  // 入りの一滴と、止めの溜まり
  const short = Math.min(1, L / (baseR * 16)); // 短い点画には溜まるほど出ていない
  const bead = done ? (0.26 * short + 0.45 * sstep(60, 600, rest)) * (1 - flick) : 0.1;
  const tl = baseR * 3.2, hl = baseR * 1.6;
  for (let i = 0; i < N; i++) {
    H[i] += 0.12 * short * flow * Math.exp(-S[i] / hl) + bead * flow * Math.exp(-(L - S[i]) / tl);
  }
  if (rest > 60 && done) {
    const sp = 0.22 * (1 - Math.exp(-rest / 900));
    for (let i = N - 1; i >= 0 && L - S[i] < baseR * 2; i--) R[i] *= 1 + sp * Math.exp(-Math.pow((L - S[i]) / baseR, 2));
  }

  // ---- 6. 跡を並べる
  const out = [];
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, rm = 0;
  const asp = nib.asp ?? 1;
  const emit = (i, f, ds) => {
    const j = Math.min(i + 1, N - 1);
    const x = mix(X[i], X[j], f), y = mix(Y[i], Y[j], f), r = mix(R[i], R[j], f), h = mix(H[i], H[j], f);
    const ia = Math.max(0, i - 1), ib = Math.min(N - 1, i + 2);
    const phi = Math.atan2(Y[ib] - Y[ia], X[ib] - X[ia]);
    const az = AZ[i] >= 0 ? AZ[i] : (st.az ?? DEFAULT_AZ);
    out.push(x, y, r, Math.max(r * asp, 0.2), az - Math.PI / 2, h, phi, ds);
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (r > rm) rm = r;
  };
  if (L < baseR * 0.25) {
    // ちょんと置いただけの点
    const r = baseR * mix(nib.lo, nib.hi, Math.pow(F[0] || 0.5, soft)) * (1.02 + 0.3 * (1 - Math.exp(-rest / 700)));
    const az = AZ[0] >= 0 ? AZ[0] : (st.az ?? DEFAULT_AZ);
    for (let k = -1; k <= 1; k++) {
      out.push(X[0] + k * r * 0.12, Y[0] + k * r * 0.1, r, Math.max(r * mix(asp, 1, 0.3), 0.3), az - Math.PI / 2, 1.3 * flow, 0.6, r * 0.8);
    }
    x0 = x1 = X[0]; y0 = y1 = Y[0]; rm = r * 1.2;
  } else {
    let pos = 0, i = 0;
    while (pos <= L && i < N) {
      while (i < N - 2 && S[i + 1] < pos) i++;
      const f = N > 1 ? clamp((pos - S[i]) / Math.max(S[Math.min(i + 1, N - 1)] - S[i], 1e-6), 0, 1) : 0;
      const ds = clamp(R[i] * Math.min(asp * 1.4, 1) * 0.3, 0.14, 3);
      emit(i, f, ds);
      if (pos === L) break;
      pos = Math.min(pos + ds, L);
    }
  }
  return { data: new Float32Array(out), n: out.length / DAB, box: [x0 - rm, y0 - rm, x1 + rm, y1 + rm] };
}
