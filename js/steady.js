// 手ぶれ補正。書いた線を前後の両方から見て均すので、遅れが出ない（始点と、いまペンのある所はほぼ動かない。最大 2px）。
//
// 均す幅を何段か用意しておき、場所ごとに「元の線から D 以上は離れない」いちばん広い幅を選ぶ。
// 震えは幅が小さいので消え、角・小さな輪・はねは大きく動いてしまうので自動で弱まって残る。
import { STRIDE } from './stroke.js';

// 強さ 0..4 ごとの [どれだけ動かしてよいか, いちばん広い均しの幅, 丸い所で動かしてよい量]（画面の px）
const LEVEL = {
  mouse: [null, [2.2, 16, 1.6], [5.5, 50, 3.2], [8, 64, 4.4], [12, 80, 6]],
  touch: [null, [1.6, 12, 1.3], [3.8, 32, 2.6], [6, 50, 3.6], [10, 80, 5.5]],
  pen: [null, [0.6, 8, 0.6], [1.6, 20, 1.2], [3, 32, 2], [6, 50, 3.5]],
};
export const levelOf = (type, n) => (LEVEL[type] || LEVEL.mouse)[n];

const SIGMA = [3, 5, 8, 12.5, 20, 32, 50, 80];

/** P: STRIDE 個組の点列, zs: 画面/紙 の倍率, lv: levelOf の値 → 均した点列（number[]） */
export function steady(P, zs, lv) {
  const n = (P.length / STRIDE) | 0;
  if (!lv || n < 3) return Array.from(P);
  const h = 1.6, D = lv[0];

  // ---- 1. 画面の px で、等間隔に並べ直す
  const X = [], Y = [], src = [];
  let x0 = P[0] * zs, y0 = P[1] * zs, left = 0, total = 0;
  X.push(x0); Y.push(y0); src.push(0);
  for (let i = 1; i < n; i++) {
    const x1 = P[i * STRIDE] * zs, y1 = P[i * STRIDE + 1] * zs, d = Math.hypot(x1 - x0, y1 - y0);
    let s = h - left;
    for (; s <= d; s += h) { const u = s / d; X.push(x0 + (x1 - x0) * u); Y.push(y0 + (y1 - y0) * u); src.push(i - 1 + u); }
    left = d - (s - h); total += d; x0 = x1; y0 = y1;
  }
  if (left < h * 0.5 && X.length > 1) { X.pop(); Y.pop(); src.pop(); }
  X.push(x0); Y.push(y0); src.push(n - 1);
  const N = X.length;
  if (N < 5) return Array.from(P);

  // ---- 2. 幅を変えて均す（丸みを縮めない4次の核。端は点対称に折り返すので、折り返した点から動かない）
  const E = Math.min(D * 0.4, 2);
  // 折り返す点。端の点そのものは震えのどこかで止まった所なので、手前の流れから見た位置へ少し（E まで）寄せる
  const tip = (sg, end) => {
    const se = sg * 0.7 / h, m = Math.min(N - 1, Math.ceil(se * 2.5)), x = end ? X[N - 1] : X[0], y = end ? Y[N - 1] : Y[0];
    let w = 0, a = 0, b = 0, p = 0, q = 0, c = 0, d = 0;
    for (let k = 0; k <= m; k++) {
      const g = Math.exp(-k * k / (2 * se * se)), i = end ? N - 1 - k : k;
      w += g; a += g * k; b += g * k * k; p += g * X[i]; q += g * Y[i]; c += g * k * X[i]; d += g * k * Y[i];
    }
    const det = w * b - a * a; if (m < 4 || det < 1e-6) return [x, y];
    const dx = (b * p - a * c) / det - x, dy = (b * q - a * d) / det - y, l = Math.hypot(dx, dy), f = l > E ? E / l : 1;
    return [x + dx * f, y + dy * f];
  };
  const at = (A, j, s, e) => j < 0 ? 2 * s - A[Math.min(-j, N - 1)] : j >= N ? 2 * e - A[Math.max(2 * N - 2 - j, 0)] : A[j];
  const blur = sg => {
    const [sx, sy] = tip(sg, false), [ex, ey] = tip(sg, true);
    const s = sg / h, R = Math.ceil(s * 3), K = new Float64Array(R + 1);
    let w = 0;
    for (let k = 0; k <= R; k++) { const u = k / s; K[k] = (3 - u * u) / 2 * Math.exp(-u * u / 2); w += k ? K[k] * 2 : K[k]; }
    const x = new Float64Array(N), y = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      let a = K[0] * X[i], b = K[0] * Y[i];
      if (i >= R && i < N - R) for (let k = 1; k <= R; k++) { a += K[k] * (X[i - k] + X[i + k]); b += K[k] * (Y[i - k] + Y[i + k]); }
      else for (let k = 1; k <= R; k++) { a += K[k] * (at(X, i - k, sx, ex) + at(X, i + k, sx, ex)); b += K[k] * (at(Y, i - k, sy, ey) + at(Y, i + k, sy, ey)); }
      x[i] = a / w; y[i] = b / w;
    }
    return [x, y];
  };
  const sg = SIGMA.filter((s, i) => i === 0 || (s <= lv[1] * 1.05 && s <= total / 2.6));
  const B = sg.map(blur);

  // ---- 3. 場所ごとに、動きすぎない範囲でいちばん広い幅を選ぶ
  const lvl = new Float64Array(N), ok = new Uint8Array(N).fill(1);
  for (let k = 1; k < B.length; k++) {
    const r = Math.round(sg[k] * 1.1 / h);
    let last = -1e9; // 近くに「動きすぎ」があれば、そこも広げない（角の手前がふくらむのを防ぐ）
    const bad = new Uint8Array(N);
    const [px, py] = B[k - 1], w = Math.max(2, Math.round(sg[k] * 1.5 / h)), e = Math.max(1, w >> 2);
    for (let i = 0; i < N; i++) {
      const gone = Math.hypot(B[k][0][i] - B[0][0][i], B[k][1][i] - B[0][1][i]);
      if (gone > D) { bad[i] = 1; continue; }
      // 均す幅のあいだに大きく曲がっているなら震えではなく丸みなので、強い設定でも少ししか動かさない（輪や弧が縮むのを防ぐ）
      if (gone < lv[2]) continue;
      const p = Math.max(0, i - w), q = Math.min(N - 1, i + w); if (q - p < e * 2 + 2) continue;
      const ax = px[p + e] - px[p], ay = py[p + e] - py[p], bx = px[q] - px[q - e], by = py[q] - py[q - e];
      if (Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by)) * Math.min(2, 2 * w / (q - p)) > 1.2) bad[i] = 1;
    }
    for (let i = 0; i < N; i++) { if (bad[i]) last = i; if (i - last <= r) ok[i] = 0; }
    last = 1e9;
    for (let i = N - 1; i >= 0; i--) { if (bad[i]) last = i; if (last - i <= r) ok[i] = 0; }
    for (let i = 0; i < N; i++) if (ok[i]) lvl[i] = k;
  }
  // 幅の切り替わりで段が付かないように、幅そのものもなだらかに
  const c = 1 - Math.exp(-h / 7);
  for (let v = lvl[0], i = 0; i < N; i++) { v += (lvl[i] - v) * c; lvl[i] = v; }
  for (let v = lvl[N - 1], i = N - 1; i >= 0; i--) { v += (lvl[i] - v) * c; lvl[i] = v; }

  // ---- 4. 点列に戻す（筆圧・時刻・傾きは元の線の同じ所から）
  const out = [];
  for (let i = 0; i < N; i++) {
    const k = Math.min(lvl[i] | 0, B.length - 1), f = lvl[i] - k, m = Math.min(k + 1, B.length - 1);
    const a = Math.min(src[i] | 0, n - 2) * STRIDE, b = a + STRIDE, u = src[i] - a / STRIDE;
    out.push((B[k][0][i] * (1 - f) + B[m][0][i] * f) / zs, (B[k][1][i] * (1 - f) + B[m][1][i] * f) / zs,
      P[a + 2] + (P[b + 2] - P[a + 2]) * u, P[a + 3] + (P[b + 3] - P[a + 3]) * u, P[b + 4], P[b + 5]);
  }
  return out;
}
