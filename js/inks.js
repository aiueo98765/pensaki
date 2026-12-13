// インク・ペン先・紙の棚。
// インクは「薄く残ったときの色(thin)」と「たっぷり乗ったときの色(deep)」の二点で決める。
// その間と、その先の濃さは吸光度のカーブで続く。sheen は乾いた濃い所に浮く金属的な照り。

export const INKS = [
  { id: 'natsu', name: '夏の記憶', thin: '#45b4e6', deep: '#0c0fbe', sheen: '#c41d8a', s: [1.5, 2.7], sh: 0.56, flow: 1 },
  { id: 'yoru', name: '夜更け', thin: '#7d9cc6', deep: '#121c4a', sheen: '#b04a5a', s: [1.35, 2.3], sh: 0.19, flow: 0.98 },
  { id: 'rain', name: '雨のち', thin: '#93bdd0', deep: '#2a5878', sheen: '#8a5a7a', s: [1.5, 2.5], sh: 0.10, flow: 1 },
  { id: 'minato', name: '港', thin: '#63d6cf', deep: '#00757f', sheen: '#d1305e', s: [1.15, 2.0], sh: 0.31, flow: 1.02 },
  { id: 'kokage', name: '木陰', thin: '#9ccb86', deep: '#0f5a38', sheen: '#b3322f', s: [1.15, 2.0], sh: 0.30, flow: 1 },
  { id: 'koke', name: '苔', thin: '#cdc96a', deep: '#55641a', sheen: '#7a4a1a', s: [1.5, 2.4], sh: 0.09, flow: 1.04 },
  { id: 'yuyake', name: '夕焼け', thin: '#ffc163', deep: '#e2500f', sheen: '#c9a23a', s: [1.4, 2.4], sh: 0.14, flow: 1.04 },
  { id: 'kohaku', name: '琥珀', thin: '#e6b070', deep: '#8a4513', sheen: '#5f7a3a', s: [1.4, 2.4], sh: 0.11, flow: 1.03 },
  { id: 'ume', name: '紅梅', thin: '#ff9db4', deep: '#cf1650', sheen: '#c7a02c', s: [1.15, 2.1], sh: 0.26, flow: 1 },
  { id: 'budo', name: '葡萄', thin: '#c79ad8', deep: '#54166e', sheen: '#b08a2a', s: [1.2, 2.1], sh: 0.25, flow: 1 },
  { id: 'shu', name: '朱', thin: '#ff8a6a', deep: '#d0210c', sheen: '#c9a23a', s: [1.5, 2.5], sh: 0.10, flow: 1 },
  { id: 'ginnezu', name: '銀鼠', thin: '#bcc0c6', deep: '#565c66', sheen: '#8892a0', s: [1.4, 2.4], sh: 0.12, flow: 1 },
  { id: 'sumi', name: '墨', thin: '#8b8a8c', deep: '#141316', sheen: '#6a6f86', s: [1.3, 2.4], sh: 0.12, flow: 0.96 },
  { id: 'tsukiyo', name: '月夜', thin: '#6ea4bd', deep: '#0a3556', sheen: '#b0433a', s: [1.35, 2.3], sh: 0.16, flow: 1.02, lame: 0.85, lameCol: '#f3d58a' },
  { id: 'hotaru', name: '蛍', thin: '#a9d98e', deep: '#166b4c', sheen: '#b0433a', s: [1.35, 2.3], sh: 0.15, flow: 1.02, lame: 0.8, lameCol: '#ffe7a0' },
];

// w: 中くらいの筆圧での線幅（等倍のときの px）/ lo..hi: 筆圧による幅 / asp: ペン先の平たさ
export const NIBS = [
  { id: 'ef', name: '極細', mark: 'EF', w: 2.5, lo: 0.8, hi: 1.16, soft: 1, asp: 0.92, flow: 0.94 },
  { id: 'f', name: '細字', mark: 'F', w: 3.7, lo: 0.76, hi: 1.22, soft: 1, asp: 0.9, flow: 1 },
  { id: 'm', name: '中字', mark: 'M', w: 4.9, lo: 0.78, hi: 1.22, soft: 1, asp: 0.86, flow: 1.04 },
  { id: 'b', name: '太字', mark: 'B', w: 7, lo: 0.8, hi: 1.2, soft: 1, asp: 0.78, flow: 1.08 },
  { id: 'stub', name: '平たい', mark: 'ST', w: 9, lo: 0.86, hi: 1.12, soft: 1, asp: 0.2, flow: 1.0 },
  { id: 'flex', name: 'しなる', mark: 'FL', w: 4, lo: 0.28, hi: 2.7, soft: 1.45, asp: 0.82, flow: 1.02, thirst: 0.002, dir: 0.34 },
  { id: 'fude', name: 'ふで', mark: 'FD', w: 6.6, lo: 0.12, hi: 2.1, soft: 1.15, asp: 0.66, flow: 1.0, tilt: 0.5, dir: 0.16 },
];

// edge: 縁のゆらぎ / feather: 繊維に沿うにじみ / soft: 縁のやわらかさ / ring: 縁に色が寄る強さ
// tooth: かすれ / sheen: 照りの出やすさ / dry: 乾くまでの秒
export const PAPERS = [
  { id: 'white', name: 'なめらかな白', col: '#fdfdfd', grain: 0.007, bump: 0.005, fiber: 0.004, edge: 0.22, feather: 0.0, soft: 0.3, ring: 0.5, mottle: 0.42, tooth: 0.12, sheen: 1, halo: 0.5, dry: 7 },
  { id: 'cream', name: '生成り', col: '#f8f3e4', grain: 0.016, bump: 0.018, fiber: 0.010, edge: 0.28, feather: 0.1, soft: 0.34, ring: 0.42, mottle: 0.34, tooth: 0.16, sheen: 0.7, halo: 0.5, dry: 6 },
  { id: 'cotton', name: 'コットン', col: '#f6f5f1', grain: 0.035, bump: 0.075, fiber: 0.012, edge: 0.5, feather: 0.35, soft: 0.4, ring: 0.16, mottle: 0.5, tooth: 0.62, sheen: 0.35, halo: 0.7, dry: 4 },
  { id: 'washi', name: '和紙', col: '#f5f0e4', grain: 0.03, bump: 0.035, fiber: 0.15, edge: 0.55, feather: 1.0, soft: 0.5, ring: 0.08, mottle: 0.5, tooth: 0.3, sheen: 0.12, halo: 1.1, dry: 2.6 },
  { id: 'zara', name: 'わら半紙', col: '#e4ddc9', grain: 0.07, bump: 0.05, fiber: 0.16, edge: 0.6, feather: 1.5, soft: 0.6, ring: 0.05, mottle: 0.6, tooth: 0.4, sheen: 0.04, halo: 1.2, dry: 1.8 },
];

export const RULES = [
  { id: 'none', name: '無地', t: 0 },
  { id: 'yoko', name: '横罫', t: 1, g: 64 },
  { id: 'tate', name: '縦罫', t: 2, g: 76 },
  { id: 'grid', name: '方眼', t: 3, g: 32 },
  { id: 'dot', name: 'ドット', t: 4, g: 32 },
  { id: 'genko', name: '原稿用紙', t: 5, g: 92 },
];

const lin = v => v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
export const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
export const hexLin = h => hex(h).map(lin);

// thin/deep の二色から、厚み T の吸光度 k*T^g を求める
export function absorb(ink) {
  const a = hexLin(ink.thin).map(v => -Math.log(Math.max(v, 0.0012)));
  const b = hexLin(ink.deep).map(v => -Math.log(Math.max(v, 0.0012)));
  const g = a.map((v, i) => Math.min(2.4, Math.max(0.55, Math.log(Math.max(v, 1e-3) / Math.max(b[i], 2e-3)) / Math.log(0.3))));
  return { k: b, g };
}
