import { InkEngine } from './engine.js';
import { buildDabs, STRIDE, DAB } from './stroke.js';
import { steady, levelOf } from './steady.js';
import { INKS, NIBS, PAPERS, RULES } from './inks.js';
import { PenSound } from './sound.js';
import * as store from './store.js';

const $ = s => document.querySelector(s), clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const now = () => performance.timeOrigin + performance.now();
const stage = $('#stage'), cv = $('#paper'), body = document.body, desk = $('#desk'), deskIn = $('#deskIn');
const by = (a, id) => a.find(x => x.id === id) || a[0];

// ------------------------------------------------------------ 状態
const pref = Object.assign({
  ink: 'natsu', nib: 'f', size: 1, paper: 'white', rule: 'none', stab: 2, sound: true, left: false,
  custom: [], page: null, saveClear: false, saveArea: 'ink', finger: 'draw', fingerSet: false,
}, store.loadPrefs());
const inks = () => [...INKS, ...pref.custom];
const firstView = () => ({ x: 0, y: 0, z: innerWidth < 760 ? 0.8 : 1 });
let page = null, strokes = [], undo = [], redo = [];
let view = firstView();
let eng, dirty = true, needRebuild = false, viewAt = 0, raf = 0;
const sound = new PenSound(); sound.on = pref.sound;
const keep = () => store.savePrefs(pref);

try { eng = new InkEngine(cv); } catch (e) { $('#nogl').hidden = false; throw e; }
cv.addEventListener('webglcontextlost', e => { e.preventDefault(); flush().finally(() => location.reload()); });

const ink = () => by(inks(), pref.ink), nib = () => by(NIBS, pref.nib);
const paper = () => by(PAPERS, pref.paper), rule = () => by(RULES, pref.rule);
const AZ = () => (pref.left ? 118 : 62) * Math.PI / 180;

// ペン先の跡の計算は、書き終えた線につき一度だけ
function arm(st) { let d; st.dabs = () => d ||= buildDabs(st, true); return st; }
const newStroke = (o = {}) => ({
  p: [], ink: ink(), nib: nib(), size: pref.size, seed: (Math.random() * 1e9) | 0, zs: view.z,
  rest: 0, mouse: true, flow: ink().flow, az: AZ(), at: 0, ...o,
});

// ------------------------------------------------------------ 描画の拍（動いているあいだだけ回る）
const wake = () => { if (!raf) raf = requestAnimationFrame(tick); };
const kick = () => { dirty = true; wake(); };
let heavy = 0, dried = 0;
function tick() {
  raf = 0;
  const t = now(); let more = false;
  if (cur) { advance(t); liveDraw(); more = true; }
  if (play) more = playStep(t) || more;
  if (needRebuild) {
    // 軽ければ毎コマ、重ければ手が止まってから描き直す（そのあいだは下絵を伸縮して見せる）
    if (heavy < 9 || t - viewAt > 130) {
      const a = performance.now();
      eng.view = { ...view }; eng.rebuild(strokes, t); needRebuild = false;
      heavy = Math.max(performance.now() - a, strokes.length / (coarse ? 18 : 60));
    } else more = true;
    dirty = true;
  }
  if (dirty || t - dried > 45) { dried = t; if (eng.dryStep(t)) { dirty = true; more = true; } } else if (t < eng.wetUntil) more = true; // 乾くだけなら毎秒20コマで足りる
  if (tiltStep()) { dirty = true; more = true; }
  if (dirty) { eng.view = { ...view }; eng.frame(); dirty = false; }
  if (more) wake();
}
function setView(v) {
  view = v; viewAt = now(); needRebuild = true;
  const z = $('#zoom'); z.hidden = Math.abs(view.z - firstView().z) < 0.005; z.textContent = Math.round(view.z * 100) + '%';
  kick(); saveSoon();
}
const toPage = (x, y) => [view.x + x / view.z, view.y + y / view.z];
function zoomAt(x, y, z) {
  z = clamp(z, 0.2, 10); const [a, b] = toPage(x, y);
  setView({ z, x: a - x / z, y: b - y / z });
}
function layout() {
  const w = innerWidth, h = innerHeight;
  const d = Math.min(devicePixelRatio || 1, 3, Math.sqrt((coarse ? 4.2e6 : 5.6e6) / (w * h)));
  document.documentElement.style.setProperty('--paper', paper().col);
  eng.view = { ...view }; eng.setPaper(paper(), rule()); eng.resize(w, h, d);
  needRebuild = true; kick();
}

// ------------------------------------------------------------ 書く
let cur = null, f = null, raw = null;
const coarse = matchMedia('(pointer:coarse)').matches;
const TAU = { mouse: 4, pen: 2, touch: 4 }; // 入力の段々だけを取る短い平均(ms)。震えは steady.js が取る

function begin(e) {
  const [x, y] = toPage(e.clientX, e.clientY), type = e.pointerType, real = type === 'pen' && e.pressure > 0;
  const t = now(), pos = tiltOf(e);
  cur = newStroke({ mouse: !real, t0: t, id: e.pointerId });
  f = { x, y, x1: x, y1: y, p: real ? e.pressure : -1, t, tau: pref.stab ? TAU[type] ?? 4 : 0.01, lv: levelOf(type, pref.stab), ox: x, oy: y, moved: t, v: 0 };
  raw = { x, y, p: f.p, t, pos };
  push(x, y, f.p, 0, pos);
  body.classList.add('drawing'); $('#hint').classList.add('off');
  sound.touch(real ? e.pressure : 0.5);
  kick();
}
// 傾きが取れるペンなら方位と仰角を使う
function tiltOf(e) {
  if (e.pointerType !== 'pen') return [-1, -1];
  let az = e.azimuthAngle, al = e.altitudeAngle;
  if (az === undefined) {
    const tx = (e.tiltX || 0) * Math.PI / 180, ty = (e.tiltY || 0) * Math.PI / 180;
    if (!tx && !ty) return [-1, -1];
    az = Math.atan2(Math.tan(ty), Math.tan(tx)); al = Math.atan(1 / Math.hypot(Math.tan(tx), Math.tan(ty)));
  }
  if (al > 1.5) return [-1, -1]; // ほぼ垂直なら方位は当てにならない
  return [(az + Math.PI * 2) % (Math.PI * 2), al];
}
function push(x, y, p, t, pos) { cur.p.push(x, y, p, t, pos[0], pos[1]); }
// 入力を一歩進め、動いていれば点を足す
function follow(x, y, p, t, pos) {
  const dt = Math.max(t - f.t, 0.2), k = 1 - Math.exp(-dt / f.tau);
  f.x1 += (x - f.x1) * k; f.y1 += (y - f.y1) * k; // 二段がけ：一段だと点ごとに角が立つ
  f.x += (f.x1 - f.x) * k; f.y += (f.y1 - f.y) * k; f.t = t;
  if (p >= 0) f.p += (p - f.p) * Math.min(1, k * 1.4);
  const d = Math.hypot(f.x - f.ox, f.y - f.oy) * view.z;
  f.v += (d / dt - f.v) * 0.3;
  if (d > 0.9) { push(f.x, f.y, f.p, t - cur.t0, pos); f.ox = f.x; f.oy = f.y; f.moved = t; }
}
function move(e) {
  const list = e.getCoalescedEvents?.() || []; if (!list.length) list.push(e);
  for (const c of list) {
    const t = performance.timeOrigin + c.timeStamp, [x, y] = toPage(c.clientX, c.clientY);
    raw = { x, y, p: cur.mouse ? -1 : c.pressure, t: Math.max(t, f.t + 0.2), pos: tiltOf(c) };
    follow(raw.x, raw.y, raw.p, raw.t, raw.pos);
  }
  kick();
}
function advance(t) { // 手が止まっていても線は追いつく
  if (t - f.t > 7) follow(raw.x, raw.y, raw.p, t, raw.pos);
  sound.move(f.v, f.p < 0 ? 0.5 : f.p, paper().edge);
}
// 補正で遅れているぶんは、見た目だけカーソルの位置まで継ぎ足す（線はいつも指した所に出る）
function liveDraw() {
  const gap = Math.hypot(raw.x - f.x, raw.y - f.y) * view.z > 0.5;
  if (gap) push(raw.x, raw.y, f.p, Math.max(f.t, raw.t) - cur.t0 + f.tau * 2, raw.pos);
  eng.live(cur.ink, buildDabs({ ...cur, p: steady(cur.p, cur.zs, f.lv) }, false)); dirty = true;
  if (gap) cur.p.length -= STRIDE;
}
function end() {
  if (!cur) return;
  const t = now();
  const still = t - f.moved;
  for (let i = 0; i < 7 && Math.hypot(raw.x - f.x, raw.y - f.y) * view.z > 0.6; i++) follow(raw.x, raw.y, raw.p, f.t + f.tau * 0.9, raw.pos);
  if (cur.p.length > STRIDE && Math.hypot(raw.x - f.ox, raw.y - f.oy) * view.z > 0.2) push(raw.x, raw.y, f.p, f.t - cur.t0, raw.pos); // 最後は離した所ちょうどまで
  cur.rest = clamp(still, 0, 2500); cur.at = t; cur.p = Float32Array.from(steady(cur.p, cur.zs, f.lv));
  const st = arm(cur); cur = null;
  sound.stop(); body.classList.remove('drawing');
  strokes.push(st); eng.commit(st, t); record({ add: st }); kick();
}
function cancel() {
  if (!cur) return;
  cur = null; eng.live(null, null); sound.stop(); body.classList.remove('drawing'); kick();
}

// ------------------------------------------------------------ 戻す・進む・消す
function record(op) { undo.push(op); if (undo.length > 400) undo.shift(); redo = []; sync(); saveSoon(); }
const grow = (a, b) => a ? [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])] : b.slice();
function apply(op, back) {
  let box = null;
  if (op.add) {
    if (back) strokes.splice(strokes.indexOf(op.add), 1); else strokes.push(op.add);
    box = op.add.dabs().box;
  }
  if (op.del) for (const { st, i } of back ? op.del : [...op.del].reverse()) {
    if (back) strokes.splice(i, 0, st); else strokes.splice(strokes.indexOf(st), 1);
    box = grow(box, st.dabs().box);
  }
  if (box && !needRebuild) eng.rebuildBox(strokes, box, now());
  kick(); sync(); saveSoon();
}
function doUndo() { if (cur) return; stopPlay(); const o = undo.pop(); if (o) { redo.push(o); apply(o, true); } }
function doRedo() { if (cur) return; stopPlay(); const o = redo.pop(); if (o) { undo.push(o); apply(o, false); } }

let erasing = false, rub = null;
function rubAt(x, y) {
  const [px, py] = toPage(x, y), r = 11 / view.z; let box = null;
  for (let i = strokes.length - 1; i >= 0; i--) {
    const st = strokes[i], d = st.dabs(), b = d.box;
    if (px < b[0] - r || py < b[1] - r || px > b[2] + r || py > b[3] + r) continue;
    let hit = false;
    for (let k = 0; k < d.data.length && !hit; k += DAB) hit = Math.hypot(d.data[k] - px, d.data[k + 1] - py) < r + d.data[k + 2];
    if (hit) { strokes.splice(i, 1); rub.list.push({ st, i }); box = grow(box, b); }
  }
  if (box) { if (!needRebuild) eng.rebuildBox(strokes, box, now()); kick(); }
}
function rubEnd() { if (rub.list.length) record({ del: rub.list.reverse() }); rub = null; }
function setErase(v) {
  erasing = v; body.classList.toggle('erase', v); $('[data-a=erase]').setAttribute('aria-pressed', v);
  if (!v) $('#ring').classList.remove('on');
}

// ------------------------------------------------------------ ポインター
const ptr = new Map(); let pinch = null, pan = null, space = false;
const touches = () => [...ptr.values()].filter(p => p.type === 'touch');
const startPan = e => { pan = { id: e.pointerId, x: e.clientX, y: e.clientY, v: { ...view } }; };
stage.addEventListener('contextmenu', e => e.preventDefault());
stage.addEventListener('pointerdown', e => {
  try { stage.setPointerCapture(e.pointerId); } catch { /* 合成イベントでは取れない */ }
  if (light.on) { light.grab = [e.clientX, e.clientY, ...light.t]; light.far = false; return; }
  if (openAs) { closeDesk(); return; }
  if (play) { stopPlay(); return; }
  ptr.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
  if (e.pointerType === 'pen') {
    pinch = pan = null;
    if (!pref.fingerSet) { pref.fingerSet = true; pref.finger = 'move'; keep(); if (coarse) toast('ペンで書けます。指は紙を動かします'); }
  }
  if (e.pointerType === 'touch') {
    // 指は一本で書く・二本で動かす。ペンを使う人なら、指は紙を動かすだけ（手のひらで書けてしまわない）
    const tc = touches();
    if (tc.length > 1 || pref.finger === 'move') {
      if (cur && ptr.get(cur.id)?.type === 'touch') cancel();
      if (tc.length === 2) {
        pan = null;
        pinch = { d: Math.hypot(tc[0].x - tc[1].x, tc[0].y - tc[1].y), x: (tc[0].x + tc[1].x) / 2, y: (tc[0].y + tc[1].y) / 2, v: { ...view } };
      } else if (tc.length === 1 && !cur) startPan(e);
      return;
    }
  }
  if (cur || rub) return;
  if (e.button === 1 || (e.button === 2 && e.pointerType === 'mouse') || space) { startPan(e); body.classList.add('pan'); return; }
  if (erasing || (e.pointerType === 'pen' && (e.buttons & 34))) { rub = { id: e.pointerId, list: [] }; rubAt(e.clientX, e.clientY); return; }
  if (e.button > 0) return;
  begin(e);
});
stage.addEventListener('pointermove', e => {
  if (light.on) { light.move(e); return; }
  const p = ptr.get(e.pointerId); if (p) { p.x = e.clientX; p.y = e.clientY; }
  if (erasing && (e.pointerType === 'mouse' || e.buttons)) ring(e);
  if (cur?.id === e.pointerId) { move(e); return; }
  if (rub?.id === e.pointerId) { const l = e.getCoalescedEvents?.() || []; for (const c of l.length ? l : [e]) rubAt(c.clientX, c.clientY); return; }
  if (pinch) {
    const tc = touches(); if (tc.length < 2) return;
    const d = Math.hypot(tc[0].x - tc[1].x, tc[0].y - tc[1].y), x = (tc[0].x + tc[1].x) / 2, y = (tc[0].y + tc[1].y) / 2;
    const z = clamp(pinch.v.z * d / pinch.d, 0.2, 10);
    setView({ z, x: pinch.v.x + pinch.x / pinch.v.z - x / z, y: pinch.v.y + pinch.y / pinch.v.z - y / z });
  } else if (pan?.id === e.pointerId) setView({ z: pan.v.z, x: pan.v.x - (e.clientX - pan.x) / pan.v.z, y: pan.v.y - (e.clientY - pan.y) / pan.v.z });
});
function up(e) {
  if (light.on) { const g = light.grab; light.grab = null; if (g && !light.far) setLight(false); return; }
  ptr.delete(e.pointerId);
  if (cur?.id === e.pointerId) { if (e.type === 'pointercancel') cancel(); else end(); }
  if (rub?.id === e.pointerId) rubEnd();
  if (pan?.id === e.pointerId) { pan = null; if (!space) body.classList.remove('pan'); }
  if (touches().length < 2) pinch = null;
}
stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
stage.addEventListener('wheel', e => {
  e.preventDefault(); if (light.on || cur) return;
  const m = e.deltaMode === 1 ? 32 : 1;
  if (e.ctrlKey || e.metaKey) { zoomAt(e.clientX, e.clientY, view.z * Math.exp(-e.deltaY * m * 0.0022)); return; }
  const side = e.shiftKey && !e.deltaX;
  setView({ ...view, x: view.x + (side ? e.deltaY : e.deltaX) * m / view.z, y: view.y + (side ? 0 : e.deltaY) * m / view.z });
}, { passive: false });
const resetZoom = () => zoomAt(innerWidth / 2, innerHeight / 2, firstView().z);
$('#zoom').onclick = resetZoom;

// 消すときだけ、当たる範囲を輪で見せる
function ring(e) { const r = $('#ring'); r.style.transform = `translate(${e.clientX}px,${e.clientY}px)`; r.classList.add('on'); }
stage.addEventListener('pointerleave', () => $('#ring').classList.remove('on'));

// ------------------------------------------------------------ 光にかざす
const light = {
  on: false, t: [0, 0], c: [0, 0], grab: null, far: false,
  move(e) {
    if (this.grab) {
      const dx = e.clientX - this.grab[0], dy = e.clientY - this.grab[1]; if (Math.hypot(dx, dy) > 6) this.far = true;
      this.t = [clamp(this.grab[2] + dx / innerWidth * 2.4, -1, 1), clamp(this.grab[3] + dy / innerHeight * 2.4, -1, 1)];
    } else if (e.pointerType === 'mouse') this.t = [e.clientX / innerWidth * 2 - 1, e.clientY / innerHeight * 2 - 1];
    kick();
  },
};
function setLight(v) {
  light.on = v; body.classList.toggle('light', v); $('[data-a=light]').setAttribute('aria-pressed', v); $('[data-a=light]').textContent = v ? '紙をもどす' : '光にかざす';
  light.t = v ? [0.25, -0.2] : [0, 0]; light.grab = null;
  if (v) { stopPlay(); closeDesk(); setErase(false); }
  kick();
}
addEventListener('deviceorientation', e => {
  if (!light.on || light.grab || e.gamma == null) return;
  light.t = [clamp(e.gamma / 28, -1, 1), clamp((e.beta - 40) / 28, -1, 1)]; kick();
});
function tiltStep() {
  const [a, b] = light.t, c = light.c; if (Math.abs(a - c[0]) + Math.abs(b - c[1]) < 0.002) return false;
  c[0] += (a - c[0]) * 0.14; c[1] += (b - c[1]) * 0.14; eng.tilt = [c[0], c[1]];
  body.style.setProperty('--ry', (c[0] * 13).toFixed(2) + 'deg'); body.style.setProperty('--rx', (-c[1] * 11).toFixed(2) + 'deg');
  return true;
}

// ------------------------------------------------------------ 書き順の再生
let play = null;
function startPlay() {
  if (play) { stopPlay(); return; }
  if (!strokes.length) return;
  closeDesk(); setErase(false);
  play = { list: strokes.slice(), done: [], i: 0, t: 0, last: 0, wait: 250 };
  needRebuild = false; eng.view = { ...view }; eng.rebuild([], now());
  $('[data-a=play]').textContent = '止める'; kick();
}
function stopPlay() {
  if (!play) return;
  play = null; eng.live(null, null); sound.stop(); needRebuild = true;
  $('[data-a=play]').textContent = '書き順を再生'; kick();
}
function playStep(t) {
  const dt = play.last ? Math.min(t - play.last, 50) * 1.35 : 0; play.last = t;
  if (needRebuild) { eng.view = { ...view }; eng.rebuild(play.done, t); needRebuild = false; }
  const s = play.list[play.i];
  if (play.wait > 0) { play.wait -= dt; if (play.wait <= 0) sound.touch(); return true; } // 画と画のあいだ
  play.t += dt;
  const n = s.p.length / STRIDE; let k = 1; while (k < n && s.p[k * STRIDE + 3] <= play.t) k++;
  const j = (k - 1) * STRIDE;
  if (k > 1) sound.move(Math.hypot(s.p[j] - s.p[j - STRIDE], s.p[j + 1] - s.p[j + 1 - STRIDE]) * s.zs / Math.max(1, s.p[j + 3] - s.p[j + 3 - STRIDE]), 0.5, paper().edge);
  if (k < n) eng.live(s.ink, buildDabs({ ...s, p: s.p.subarray(0, k * STRIDE) }, false));
  else {
    const c = { ...s, at: t }; eng.commit(c, t); play.done.push(c); sound.stop();
    const nx = play.list[++play.i];
    if (!nx) { play.done.forEach(d => eng.forget(d)); play = null; $('[data-a=play]').textContent = '書き順を再生'; dirty = true; return true; }
    play.t = 0; play.wait = clamp((nx.at - s.at) - nx.p[nx.p.length - STRIDE + 3], 60, 260);
  }
  dirty = true; return true;
}

// ------------------------------------------------------------ 紙の出し入れ
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
function pack() {
  const used = {}; for (const s of strokes) used[s.ink.id] = s.ink;
  return {
    id: page, at: Date.now(), view: { ...view }, paper: pref.paper, rule: pref.rule, inks: used,
    strokes: strokes.map(s => ({ p: s.p, ink: s.ink.id, nib: s.nib.id, size: s.size, seed: s.seed, zs: s.zs, rest: s.rest, mouse: s.mouse, flow: s.flow, az: s.az, at: s.at })),
  };
}
const unpack = d => { const all = [...INKS, ...Object.values(d.inks)]; return d.strokes.map(s => arm({ ...s, ink: by(all, s.ink), nib: by(NIBS, s.nib) })); };
let saveT = 0, touched = false;
const saveSoon = () => { if (!page) return; touched = true; clearTimeout(saveT); saveT = setTimeout(flush, 700); };
async function flush() {
  clearTimeout(saveT); if (!page || !touched) return; touched = false;
  try { if (!strokes.length && !(await store.loadPage(page))) return; await store.savePage(pack()); } catch { toast('この端末に保存できませんでした'); }
}
document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
addEventListener('pagehide', flush);
function show(d) {
  stopPlay(); for (const s of strokes) eng.forget(s);
  strokes = d ? unpack(d) : []; undo = []; redo = []; page = pref.page = d ? d.id : uid();
  if (d) { pref.paper = d.paper; pref.rule = d.rule; view = { ...d.view }; } else view = firstView();
  keep(); $('#hint').classList.toggle('off', strokes.length > 0); eng.wetUntil = 0;
  layout(); setView(view); clearTimeout(saveT); touched = false; sync(); peek();
}

// ------------------------------------------------------------ 見本札（本番と同じエンジンで塗る）
const thumbs = new Map();
function paint(canvas, key, w, h, list, o = {}) {
  const d = clamp(devicePixelRatio || 1, 1.5, 2.5), W = Math.round(w * d), H = Math.round(h * d);
  canvas.width = W; canvas.height = H;
  const k = key && key + W; let img = k && thumbs.get(k);
  if (!img) {
    img = eng.snapshot({ strokes: list, w: W, h: H, view: { s: d * (o.z || 1), x: o.x || 0, y: o.y || 0 }, paper: o.paper || PAPERS[0], rule: o.rule });
    if (!o.keep) list.forEach(s => eng.forget(s));
    if (k) thumbs.set(k, img);
  }
  canvas.getContext('2d').putImageData(img, 0, 0);
}
function path(fn, n, o, v = 0.6) { // 手の速さをつけた見本の一筆
  const p = []; let t = 0, lx, ly;
  for (let i = 0; i <= n; i++) {
    const [x, y, k = 1] = fn(i / n); if (i) t += Math.hypot(x - lx, y - ly) / (v * k);
    p.push(x, y, -1, t, -1, -1); lx = x; ly = y;
  }
  return arm({ p: Float32Array.from(p), seed: 7, size: 1, zs: 1, rest: 120, mouse: true, flow: 1, az: 62 * Math.PI / 180, at: 0, nib: NIBS[2], ink: ink(), ...o });
}
const SWAB = { id: 'swab', w: 21, lo: 0.8, hi: 1.15, soft: 1, asp: 0.8, flow: 0.8 };
const smear = (k, w, h) => [
  path(u => [12 + (w - 26) * u, h * 0.28 + Math.sin(u * 5) * 2.2, 2.6 - 2.2 * u], 40, { ink: k, nib: SWAB, seed: 3, flow: k.flow }),
  path(u => [w - 14 - (w - 32) * u, h * 0.28 + 13 + Math.sin(u * 4) * 1.8, 2.4 - 2 * u], 40, { ink: k, nib: SWAB, seed: 9, flow: k.flow * 0.86 }),
];
const curl = (k, nb, x, y, w, h, n, seed = 5, size = 1) => path(u => {
  const a = u * n * 6.283;
  return [x + w * u + Math.sin(a) * h * 0.4, y - Math.cos(a) * h * 0.5 * (1 - 0.25 * Math.sin(u * 9)), 0.5 + Math.abs(Math.sin(a * 0.5 + 0.5))];
}, n * 22, { ink: k, nib: nb, seed, size, flow: k.flow });
const inkArt = (c, k, w, h, key) => paint(c, key, w, h, [...smear(k, w, h), curl(k, NIBS[2], 14, h * 0.8, w - 30, h * 0.19, 6)]);
const nibArt = (c, nb, w, h) => paint(c, null, w, h, [
  curl(ink(), nb, 13, h * 0.3, w - 32, h * 0.3, 3, 5, pref.size),
  path(u => [13 + (w * 0.36) * u, h * 0.64 - 3 * u, 0.5 + Math.sin(u * 3.1) * 0.5], 20, { ink: ink(), nib: nb, seed: 21, size: pref.size, rest: 200 }),
  path(u => [w * 0.34 - u * u * w * 0.2, h * 0.56 + u * h * 0.36, 0.3 + u * 2.6], 24, { ink: ink(), nib: nb, seed: 23, size: pref.size, rest: 0 }),
  path(u => [w * 0.5 + u * w * 0.38, h * 0.62 + Math.pow(u, 0.8) * h * 0.27, 0.25 + u * u * 3.2], 24, { ink: ink(), nib: nb, seed: 25, size: pref.size, rest: 0 }),
]);
function peek() {
  const [a, b, c] = document.querySelectorAll('.peek'), sm = innerWidth <= 760, w = sm ? 92 : 104, h = sm ? 40 : 44;
  paint(a.firstElementChild, null, w, h, smear(ink(), w, h * 1.18)); a.lastElementChild.textContent = ink().name;
  paint(b.firstElementChild, null, w, h, [curl(ink(), nib(), 14, h * 0.55, w - 28, h * 0.5, 4, 5, Math.min(pref.size, 1.6))]);
  b.lastElementChild.textContent = `${nib().name} ${nib().mark}`;
  paint(c.firstElementChild, null, w, h, [], { paper: paper(), rule: rule(), z: rule().t === 5 ? 0.42 : 0.5, x: 20, y: 20 });
  c.lastElementChild.textContent = rule().t ? rule().name : paper().name;
}

// ------------------------------------------------------------ 机（引き出し）
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const esc = s => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const btn = (cls, text, fn) => { const b = el('button', cls); b.textContent = text; b.onclick = fn; return b; };
let openAs = null;
function openDesk(name) {
  if (openAs === name) { closeDesk(); return; }
  stopPlay(); deskIn.replaceChildren(); openAs = name; DRAWERS[name]();
  body.classList.add('open'); desk.inert = false; desk.setAttribute('aria-hidden', 'false'); mark();
  const on = deskIn.querySelector('.card[aria-pressed=true]'), r = on?.parentElement;
  if (r) r.scrollLeft = on.offsetLeft - r.clientWidth / 2 + on.offsetWidth / 2;
}
function closeDesk() {
  if (!openAs) return;
  openAs = null; lazyId++; body.classList.remove('open'); desk.inert = true; desk.setAttribute('aria-hidden', 'true'); mark(); eng.endSnap();
}
const mark = () => document.querySelectorAll('#acts button').forEach(b => { if (['pages', 'save', 'more'].includes(b.dataset.a)) b.setAttribute('aria-expanded', openAs === b.dataset.a); });
const row = () => {
  const r = el('div', 'row');
  r.addEventListener('wheel', e => { if (!e.deltaX && r.scrollWidth > r.clientWidth) { r.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
  deskIn.append(r); return r;
};
function card(r, label, on, click, cls = '') {
  const b = el('button', 'card ' + cls, `<canvas></canvas><b>${label}</b>`); b.setAttribute('aria-pressed', on); b.onclick = () => click(b); r.append(b); return b;
}
const pick = (r, b, sel = '.card') => r.querySelectorAll(sel).forEach(x => x.setAttribute('aria-pressed', x === b));
function slider(label, min, max, step, val, fmt, on) {
  const l = el('label', 'f', `${label}<output></output><input type="range" min="${min}" max="${max}" step="${step}">`), i = l.querySelector('input'), o = l.querySelector('output');
  i.value = val; o.textContent = fmt(+i.value); i.oninput = () => { o.textContent = fmt(+i.value); on(+i.value); }; return l;
}
function choice(box, label, key, list, on) {
  const d = el('div', 'opt', `<span>${label}</span>`);
  for (const [v, t] of list) {
    const b = btn('', t, () => { pref[key] = v; keep(); pick(d, b, 'button'); on?.(v); }); b.setAttribute('aria-pressed', pref[key] === v); d.append(b);
  }
  box.append(d);
}
let lazyId = 0;
function lazy(jobs) { // 札は手を止めない程度に少しずつ塗る
  const id = ++lazyId;
  const go = () => {
    if (id !== lazyId || !openAs) return;
    const t = performance.now(); while (jobs.length && performance.now() - t < 12) jobs.shift()();
    if (jobs.length) requestAnimationFrame(go); else eng.endSnap();
  };
  go();
}

const DRAWERS = {
  ink() {
    const r = row(), jobs = [];
    for (const k of inks()) {
      const c = card(r, esc(k.name), k.id === pref.ink, b => {
        if (pref.ink === k.id && k.custom) { mix(k); return; } // 自作の瓶は、もう一度押すと作り直せる
        pref.ink = k.id; keep(); pick(r, b); setErase(false); peek();
      });
      jobs.push(() => inkArt(c.firstElementChild, k, 108, 96, 'ink' + JSON.stringify(k)));
    }
    const m = el('button', 'card make', 'インクを<br>調合する'); m.onclick = () => mix(); r.append(m); lazy(jobs);
  },
  nib() {
    const r = row(), cs = []; let h;
    const draw = () => lazy(cs.map(([c, n]) => () => nibArt(c.firstElementChild, n, 108, 96)));
    for (const n of NIBS) cs.push([card(r, `${n.name}<i>${n.mark}</i>`, n.id === pref.nib, b => { pref.nib = n.id; keep(); pick(r, b); setErase(false); peek(); }), n]);
    r.append(el('div', 'gap')); const t = el('div', 'tune');
    t.append(
      slider('線の太さ', 0.5, 3, 0.05, pref.size, v => v.toFixed(2) + '倍', v => { pref.size = v; keep(); clearTimeout(h); h = setTimeout(() => { draw(); peek(); }, 60); }),
      slider('手ぶれ補正', 0, 4, 1, pref.stab, v => ['なし', '弱い', 'ふつう', '強い', 'とても強い'][v], v => { pref.stab = v; keep(); }),
    );
    r.append(t); draw();
  },
  paper() {
    const r = row(), jobs = [], chg = () => { keep(); layout(); peek(); saveSoon(); };
    for (const p of PAPERS) {
      const c = card(r, p.name, p.id === pref.paper, b => { pref.paper = p.id; pick(r, b, '.pp'); chg(); }, 'pp');
      jobs.push(() => paint(c.firstElementChild, 'pp' + p.id + JSON.stringify(ink()), 108, 96, [curl(ink(), NIBS[2], 12, 42, 70, 34, 3)], { paper: p, z: 1.15 }));
    }
    r.append(el('div', 'gap'));
    for (const q of RULES) {
      const c = card(r, q.name, q.id === pref.rule, b => { pref.rule = q.id; pick(r, b, '.small'); chg(); }, 'small');
      jobs.push(() => paint(c.firstElementChild, 'rl' + q.id, 84, 70, [], { rule: q, z: q.t === 5 ? 0.28 : 0.46, x: 14, y: 14 }));
    }
    lazy(jobs);
  },
  async pages() {
    const r = row(), n = el('button', 'card make', '新しい紙'); r.append(n);
    n.onclick = async () => { await flush(); show(null); closeDesk(); };
    await flush();
    const all = (await store.listPages().catch(() => [])).sort((a, b) => b.at - a.at), jobs = [];
    if (openAs !== 'pages') return;
    for (const d of all) {
      const t = new Date(d.at), c = card(r, `${t.getMonth() + 1}月${t.getDate()}日 ${t.getHours()}:${String(t.getMinutes()).padStart(2, '0')}`, d.id === page,
        async () => { if (d.id !== page) { await flush(); show(d); } closeDesk(); }, 'page');
      jobs.push(() => {
        const s = unpack(d); let b = null; for (const q of s) b = grow(b, q.dabs().box); b ||= [0, 0, 300, 200];
        const z = Math.min(168 / (b[2] - b[0] + 40), 112 / (b[3] - b[1] + 40), 1);
        paint(c.firstElementChild, null, 168, 112, s, { paper: by(PAPERS, d.paper), z, x: (b[0] + b[2]) / 2 - 84 / z, y: (b[1] + b[3]) / 2 - 56 / z });
      });
      const x = el('span', 'del', '×'); x.setAttribute('role', 'button'); x.setAttribute('aria-label', 'この紙を捨てる');
      x.onclick = async e => {
        e.stopPropagation(); const was = d.id === page; if (was) { clearTimeout(saveT); touched = false; }
        await store.deletePage(d.id); c.remove(); if (was) show(null);
        toast('紙を捨てました', '元に戻す', async () => { await store.savePage(d); if (was) show(d); closeDesk(); });
      };
      c.append(x);
    }
    lazy(jobs);
  },
  save() {
    const w = el('div', 'form'), c = el('canvas'), g = el('div', 'grow'), o = el('div', 'opts'), b = el('div', 'btns'); w.append(c, g); g.append(o, b); deskIn.append(w);
    const draw = () => {
      const a = area(), z = Math.min(Math.min(330, innerWidth - 32) / a.w, 190 / a.h), W = Math.max(60, a.w * z), H = Math.max(40, a.h * z);
      c.style.width = W + 'px'; c.style.height = H + 'px';
      if (!pref.saveClear) { paint(c, null, W, H, strokes, { paper: paper(), rule: rule(), z, x: a.x, y: a.y, keep: true }); return; }
      const d = clamp(devicePixelRatio || 1, 1.5, 2.5), cw = c.width = Math.round(W * d), ch = c.height = Math.round(H * d), q = c.getContext('2d');
      const im = eng.snapshot({ strokes, w: cw, h: ch, view: { s: cw / a.w, x: a.x, y: a.y }, paper: paper(), clear: true }), t = el('canvas');
      for (let y = 0; y < ch; y += 12) for (let x = 0; x < cw; x += 12) { q.fillStyle = (x + y) / 12 % 2 ? '#dfe2e8' : '#fff'; q.fillRect(x, y, 12, 12); }
      t.width = cw; t.height = ch; t.getContext('2d').putImageData(im, 0, 0); q.drawImage(t, 0, 0);
    };
    choice(o, '切り取り', 'saveArea', [['ink', '書いた所'], ['view', '画面のまま']], draw);
    choice(o, '背景', 'saveClear', [[false, '紙ごと'], [true, '透過']], draw);
    const s = btn('btn', 'PNGで保存', async () => {
      s.disabled = true; s.textContent = '描き起こしています';
      const a = el('a'), d = new Date(), z = v => String(v).padStart(2, '0'); a.href = URL.createObjectURL(await image());
      a.download = `ペン先_${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}_${z(d.getHours())}${z(d.getMinutes())}.png`; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2e4); closeDesk(); toast('画像を保存しました');
    });
    b.append(s, btn('btn sub', 'コピー', async () => {
      try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': image() })]); closeDesk(); toast('画像をコピーしました'); } catch { toast('コピーできませんでした。PNGで保存を使ってください'); }
    }));
    draw();
  },
  more() {
    const w = el('div', 'form'), o = el('div', 'opts grow'), b = el('div', 'btns'); w.append(o, b); deskIn.append(w);
    choice(o, '筆記音', 'sound', [[true, '鳴らす'], [false, '鳴らさない']], v => { sound.on = v; if (!v) sound.stop(); });
    if (navigator.maxTouchPoints) choice(o, '指で', 'finger', [['draw', '書く'], ['move', '紙を動かす']], () => { pref.fingerSet = true; keep(); });
    choice(o, '利き手', 'left', [[false, '右手'], [true, '左手']]);
    b.append(btn('btn sub', '書き順を再生', startPlay), btn('btn sub', '光にかざす', () => setLight(true)), btn('btn sub', '全部消す', () => {
      closeDesk(); if (!strokes.length) return;
      const del = strokes.map((st, i) => ({ st, i })); strokes = []; eng.rebuild([], now()); record({ del }); kick(); toast('全部消しました', '元に戻す', doUndo);
    }));
  },
};

// 調合
function mix(src) {
  const base = src || ink(), k = { ...base, s: [...base.s], id: 'c' + uid(), custom: true, name: src ? src.name : '新しいインク' };
  deskIn.replaceChildren(); openAs = 'mix'; lazyId++;
  const w = el('div', 'form'), c = el('canvas'), g = el('div', 'grow'), q = el('div', 'cols'), b = el('div', 'btns');
  c.style.cssText = 'width:200px;height:170px'; w.append(c, g); g.append(q, b); deskIn.append(w);
  let h = 0; const draw = () => { if (!h) h = requestAnimationFrame(() => { h = 0; if (openAs === 'mix') inkArt(c, { ...k }, 200, 170, null); }); };
  const color = (t, key) => { const l = el('label', 'f', `${t}<input type="color">`), i = l.lastElementChild; i.value = k[key]; i.oninput = () => { k[key] = i.value; draw(); }; q.append(l); };
  color('薄く残る色', 'thin'); color('溜まった色', 'deep'); color('照りの色', 'sheen');
  q.append(
    slider('照り', 0, 0.9, 0.01, k.sh, v => Math.round(v / 0.9 * 100) + '%', v => { k.sh = v; k.s = [1.6 - v * 0.6, 2.7 - v * 0.6]; draw(); }),
    slider('ラメ', 0, 1, 0.05, k.lame || 0, v => Math.round(v * 100) + '%', v => { k.lame = v; draw(); }),
    slider('インクの出', 0.6, 1.5, 0.05, k.flow, v => v < 0.85 ? '渋め' : v > 1.15 ? 'たっぷり' : 'ふつう', v => { k.flow = v; draw(); }),
  );
  const nm = el('label', 'f', '名前<input type="text" maxlength="12">'), ni = nm.lastElementChild; ni.value = k.name; q.append(nm);
  const back = () => { openAs = null; openDesk('ink'); };
  b.append(btn('btn', 'この瓶を使う', () => {
    k.name = ni.value.trim() || '名もないインク'; pref.custom = pref.custom.filter(i => i !== src); pref.custom.push(k); pref.ink = k.id; keep(); setErase(false); peek(); back();
  }), btn('btn sub', 'やめる', back));
  if (src) b.append(btn('btn sub', '捨てる', () => { pref.custom = pref.custom.filter(i => i !== src); pref.ink = INKS[0].id; keep(); peek(); back(); }));
  draw();
}

// ------------------------------------------------------------ 書き出し
function area() {
  if (pref.saveArea === 'view' || !strokes.length) return { x: view.x, y: view.y, w: innerWidth / view.z, h: innerHeight / view.z };
  let b = null; for (const s of strokes) b = grow(b, s.dabs().box);
  const m = Math.max(28, Math.max(b[2] - b[0], b[3] - b[1]) * 0.09);
  return { x: b[0] - m, y: b[1] - m, w: b[2] - b[0] + m * 2, h: b[3] - b[1] + m * 2 };
}
async function image() {
  const a = area(), s = Math.min(6, 3600 / Math.max(a.w, a.h));
  const c = await eng.render({ strokes, w: Math.round(a.w * s), h: Math.round(a.h * s), view: { s, x: a.x, y: a.y }, paper: paper(), rule: pref.saveClear ? null : rule(), clear: pref.saveClear });
  return new Promise(r => c.toBlob(r, 'image/png'));
}

let toastT;
function toast(msg, act, fn) {
  const t = $('#toast'); t.textContent = msg;
  if (act) t.append(btn('', act, () => { t.classList.remove('on'); fn(); }));
  t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), act ? 6000 : 2200);
}

// ------------------------------------------------------------ 全画面
const root = document.documentElement, fullNow = () => document.fullscreenElement || document.webkitFullscreenElement;
const canFull = document.fullscreenEnabled || document.webkitFullscreenEnabled; // iPhone の Safari には無いので、そのときはボタンごと出さない
async function toggleFull() {
  if (cur || !canFull) return;
  try {
    if (fullNow()) await (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else if (root.requestFullscreen) await root.requestFullscreen({ navigationUI: 'hide' });
    else await root.webkitRequestFullscreen();
  } catch { toast('この画面では全画面にできません。ブラウザで開いてください'); }
}
$('[data-a=full]').hidden = !canFull;
for (const n of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(n, () => $('[data-a=full]').setAttribute('aria-pressed', !!fullNow()));

// ------------------------------------------------------------ ボタンとキー
const ACT = {
  undo: doUndo, redo: doRedo, erase: () => { closeDesk(); setErase(!erasing); }, play: startPlay, light: () => setLight(!light.on),
  pages: () => openDesk('pages'), save: () => openDesk('save'), full: toggleFull, more: () => openDesk('more'),
};
$('#acts').addEventListener('click', e => { const b = e.target.closest('button'); if (b) ACT[b.dataset.a](); });
$('#cards').addEventListener('click', e => { const b = e.target.closest('button'); if (b) openDesk(b.dataset.d); });
function sync() { $('[data-a=undo]').disabled = !undo.length; $('[data-a=redo]').disabled = !redo.length; $('[data-a=play]').disabled = !strokes.length; }
addEventListener('keydown', e => {
  if (e.target.matches?.('input[type=text]')) return;
  const k = e.key.toLowerCase(), c = e.ctrlKey || e.metaKey;
  if (c && k === 'z') { e.preventDefault(); if (e.shiftKey) doRedo(); else doUndo(); }
  else if (c && k === 'y') { e.preventDefault(); doRedo(); }
  else if (c && k === 's') { e.preventDefault(); openDesk('save'); }
  else if (c && k === '0') { e.preventDefault(); resetZoom(); }
  else if (k === 'escape') { if (cur) cancel(); else if (light.on) setLight(false); else if (play) stopPlay(); else if (openAs) closeDesk(); else if (erasing) setErase(false); }
  else if (k === ' ' && !e.target.closest?.('button,input')) { e.preventDefault(); if (!e.repeat) { space = true; body.classList.add('pan'); } }
  else if (!c && k === 'f' && !e.repeat) toggleFull();
  else if (!c && k === 'e') { closeDesk(); setErase(!erasing); }
  else if (!c && (k === '[' || k === ']')) { pref.size = clamp(+(pref.size + (k === ']' ? 0.1 : -0.1)).toFixed(2), 0.5, 3); keep(); peek(); toast(`線の太さ ${pref.size.toFixed(1)}倍`); }
});
addEventListener('keyup', e => { if (e.key === ' ') { space = false; if (!pan) body.classList.remove('pan'); } });
addEventListener('blur', () => { space = false; body.classList.remove('pan'); });
let rs; addEventListener('resize', () => { clearTimeout(rs); rs = setTimeout(() => { layout(); peek(); }, 60); });

// ------------------------------------------------------------ はじまり
(async () => show(pref.page ? await store.loadPage(pref.page).catch(() => null) : null))();

// 手元での確認用
if (location.hostname === '127.0.0.1') window.__p = {
  get strokes() { return strokes; }, set strokes(v) { strokes = v; }, get view() { return view; }, get heavy() { return heavy; },
  setView, eng, pref, inks, NIBS, PAPERS, show, arm, record, kick, newStroke, peek, image, buildDabs, steady, levelOf,
};
