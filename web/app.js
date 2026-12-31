'use strict';
const $ = s => document.querySelector(s), FPS = 30;
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const uid = () => Math.random().toString(36).slice(2, 10);
const fmt = t => { t = Math.max(0, t); const m = Math.floor(t / 60), s = t - m * 60; return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, 0)}:${s.toFixed(2).padStart(5, '0')}`; };
async function api(p, body, raw) {
  const r = await fetch(p, body === undefined ? {} : { method: 'POST', body: raw ? body : JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Home Movie Maker stopped responding. Close this window and start it again.');
  return j;
}

/* ---------------- project state ---------------- */
const blank = () => ({ v: 1, aspect: '16:9', bal: 0, pic: 5, tdur: 1.5, media: [], clips: [], music: [], titles: [] });
let P = blank(), M = {}, path = null, dirty = false, undoS = [], redoS = [];
let sel = null, view = 'media', mode = 'story', zoom = 40, T = 0, playing = false, solo = null, TR = [], TRm = {};
let status0 = 0;
const say = (m, ms = 5000) => { $('#status').textContent = m; clearTimeout(status0); status0 = setTimeout(() => $('#status').textContent = '', ms); };
const snap = () => JSON.stringify(P);
function edit(fn) { const b = snap(); fn(); if (snap() === b) return; undoS.push(b); if (undoS.length > 100) undoS.shift(); redoS = []; changed(); }
let saveT = 0;
function changed() { dirty = true; if (!findSel()) sel = null; T = clamp(T, 0, total()); render(); seekAll(); clearTimeout(saveT); saveT = setTimeout(autosave, 600); }
const prefs = { pale: false, size: 106, side: 40, story: 226, time: 276 };
const autosave = () => api('/api/autosave', { path, project: P, dirty, prefs }).catch(() => {});
function hist(from, to) { if (!from.length) return; stop(); to.push(snap()); P = JSON.parse(from.pop()); changed(); }
const findSel = () => sel && (sel.k === 'media' ? P.media.find(m => m.id === sel.id) : sel.k === 'tr' ? P.clips.find(c => c.id === sel.id && c.tr) : (P[{ clip: 'clips', music: 'music', title: 'titles' }[sel.k]] || []).find(c => c.id === sel.id));

const FX = [
  ['blur', 'Blur'], ['bright', 'Brighter'], ['dark', 'Darker'], ['contrast', 'High contrast'], ['vivid', 'Vivid'], ['gray', 'Black and white'], ['sepia', 'Sepia tone'],
  ['film1', 'Old film, light'], ['film2', 'Old film, medium'], ['film3', 'Old film, heavy'], ['huecycle', 'Hue cycle'], ['negative', 'Negative'], ['posterize', 'Posterize'], ['threshold', 'Threshold'],
  ['edges', 'Edge detection'], ['pixelate', 'Pixelate'], ['vignette', 'Vignette'], ['zoomin', 'Slow zoom in'], ['zoomout', 'Slow zoom out'], ['panl', 'Pan left'], ['panr', 'Pan right'], ['panu', 'Pan up'], ['pand', 'Pan down'], ['pulse', 'Pulse'], ['shake', 'Shake'], ['warm', 'Warm'], ['cool', 'Cool'], ['rose', 'Rose tint'], ['cyan', 'Blueprint tint'], ['night', 'Night vision'], ['sharpen', 'Sharpen'], ['glow', 'Soft glow'], ['solar', 'Solarize'], ['scan', 'TV lines'], ['bars', 'Widescreen bars'], ['mirrorh', 'Mirrored halves'], ['quad', 'Kaleidoscope'], ['tile', 'Four pictures'], ['fliph', 'Mirror sideways'], ['flipv', 'Mirror upside down'],
  ['rot90', 'Rotate right'], ['rot270', 'Rotate left'], ['rot180', 'Rotate half turn'], ['fast', 'Speed up, double'], ['slow', 'Slow down, half'],
  ['inblack', 'Fade in from black'], ['outblack', 'Fade out to black'], ['inwhite', 'Fade in from white'], ['outwhite', 'Fade out to white']];
const FXn = Object.fromEntries(FX);
const speed = c => c.type === 'video' ? clamp(c.fx.reduce((s, f) => s * (f === 'fast' ? 2 : f === 'slow' ? .5 : 1), 1), .5, 2) : 1;
const rotOf = c => c.fx.reduce((r, f) => r + (f.startsWith('rot') ? +f.slice(3) : 0), 0) % 360;
const frames = c => Math.max(3, Math.round((c.out - c.in) / speed(c) * FPS));
function layout() {
  let pos = 0, prev = 0;
  return P.clips.map((c, i) => {
    const n = frames(c); let tn = i && c.tr ? Math.floor(Math.min(c.tr.d * FPS, prev / 2, n / 2)) : 0; if (tn < 2) tn = 0;
    pos -= tn; const r = { c, n, tn, s: pos / FPS, e: (pos + n) / FPS, d: n / FPS }; pos += n; prev = n; return r;
  });
}
const total = () => { const l = layout(); return l.length ? l[l.length - 1].e : 0; };
const nameOf = c => c.type === 'title' ? (c.text || 'Title') : (M[c.media]?.name || c.name || 'Missing file');
const W0 = () => P.aspect === '16:9' ? 960 : 720, H0 = 540;

/* ---------------- drawing ---------------- */
const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const cv = $('#cv'), cx = cv.getContext('2d');
let bA, bB, bT, mask;
function sizeCanvas() { cv.width = W0(); cv.height = H0; [bA, bB, bT] = [0, 0, 0].map(() => mk(W0(), H0)); mask = mk(256, 144); cv.style.setProperty('--ar', W0() / H0); }
const imgs = {}, vids = {}, auds = {};
function image(id) { if (!imgs[id]) { const i = imgs[id] = new Image(); i.onload = () => { draw(); paintThumbs(); }; i.src = '/media/' + id; } return imgs[id]; }
function mediaEl(store, key, id, tag) {
  let v = store[key];
  if (v && v.dataset.m !== id) { drop(store, key); v = null; }
  if (!v) { v = store[key] = document.createElement(tag); v.dataset.m = id; v.preload = 'auto'; v.src = '/media/' + id; v.onseeked = v.onloadeddata = () => { if (!playing) seekAll(); }; }
  return v;
}
function drop(store, k) { const v = store[k]; if (v) { v.pause(); v.removeAttribute('src'); v.load(); delete store[k]; } }

const noise = mk(256, 256); { const g = noise.getContext('2d'), d = g.createImageData(256, 256); for (let i = 0; i < d.data.length; i += 4) { d.data[i] = d.data[i + 1] = d.data[i + 2] = Math.random() * 255; d.data[i + 3] = 255; } g.putImageData(d, 0, 0); }
const SEP = 'sepia(1)', GR = 'grayscale(1)';
function film(g, src, w, h, t, f, amt, fl) {
  g.filter = `${f} brightness(${1 + fl * 2 * Math.sin(t * 23) * Math.sin(t * 7)})`; g.drawImage(src, 0, 0); g.filter = 'none';
  g.globalAlpha = amt; g.globalCompositeOperation = 'overlay'; const ox = Math.random() * 200, oy = Math.random() * 200;
  for (let x = -ox; x < w; x += 256) for (let y = -oy; y < h; y += 256) g.drawImage(noise, x, y);
  g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; vig(g, w, h, .6);
}
function vig(g, w, h, a) { const r = g.createRadialGradient(w / 2, h / 2, h * .25, w / 2, h / 2, Math.hypot(w, h) / 2); r.addColorStop(0, '#0000'); r.addColorStop(1, `rgba(0,0,0,${a})`); g.fillStyle = r; g.fillRect(0, 0, w, h); }
const flt = f => (g, s) => { g.filter = f; g.drawImage(s, 0, 0); g.filter = 'none'; };
const veil = (col, out) => (g, s, w, h, t, d) => { g.drawImage(s, 0, 0); const f = Math.min(1, d / 2), a = out ? 1 - (d - t) / f : 1 - t / f; if (a > 0) { g.globalAlpha = clamp(a, 0, 1); g.fillStyle = col; g.fillRect(0, 0, w, h); g.globalAlpha = 1; } };
const zoomer = z => (g, s, w, h, t, d) => { const k = z(clamp(t / d, 0, 1)); g.drawImage(s, w / 2 - w * k / 2, h / 2 - h * k / 2, w * k, h * k); };
const pan = f => (g, s, w, h, t, d) => { const [x, y] = f(clamp(t / d, 0, 1)); g.drawImage(s, -x * w * .25, -y * h * .25, w * 1.25, h * 1.25); };
const FXD = {
  blur: (g, s, w, h) => { g.drawImage(s, 0, 0); g.filter = `blur(${h * .011}px)`; g.drawImage(s, 0, 0); g.filter = 'none'; }, bright: flt('brightness(1.35)'), dark: flt('brightness(.65)'), contrast: flt('contrast(1.5)'), vivid: flt('saturate(2.2)'), gray: flt(GR), sepia: flt(SEP), negative: flt('invert(1)'),
  posterize: flt('url(#f-post)'), threshold: flt('url(#f-thr)'), edges: flt('url(#f-edge)'),
  film1: (g, s, w, h, t) => film(g, s, w, h, t, '', .1, .02), film2: (g, s, w, h, t) => film(g, s, w, h, t, SEP, .2, .05), film3: (g, s, w, h, t) => film(g, s, w, h, t, GR, .38, .1),
  huecycle: (g, s, w, h, t) => { g.filter = `hue-rotate(${t * 72}deg)`; g.drawImage(s, 0, 0); g.filter = 'none'; },
  pixelate: (g, s, w, h) => { const a = 64, b = Math.round(64 * h / w), m = mk(a, b), q = m.getContext('2d'); q.imageSmoothingQuality = 'high'; q.drawImage(s, 0, 0, a, b); g.imageSmoothingEnabled = false; g.drawImage(m, 0, 0, w, h); g.imageSmoothingEnabled = true; },
  vignette: (g, s, w, h) => { g.drawImage(s, 0, 0); vig(g, w, h, .85); },
  ...Object.fromEntries(['warm', 'cool', 'night', 'rose', 'cyan', 'sharpen', 'solar'].map(k => [k, flt(`url(#f-${k})`)])),
  bars: (g, s, w, h) => { g.drawImage(s, 0, 0); g.fillStyle = '#000'; const b = Math.round(h * .12); g.fillRect(0, 0, w, b); g.fillRect(0, h - b, w, b); },
  scan: (g, s, w, h) => { g.drawImage(s, 0, 0); g.fillStyle = '#0006'; const p = Math.max(2, h / 120); for (let y = 0; y < h; y += p) g.fillRect(0, y, w, p / 2); },
  mirrorh: (g, s, w, h) => { g.drawImage(s, 0, 0, w / 2, h, 0, 0, w / 2, h); g.save(); g.translate(w, 0); g.scale(-1, 1); g.drawImage(s, 0, 0, w / 2, h, 0, 0, w / 2, h); g.restore(); },
  quad: (g, s, w, h) => { for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { g.save(); g.translate(x * w, y * h); g.scale(x ? -1 : 1, y ? -1 : 1); g.drawImage(s, 0, 0, w / 2, h / 2, 0, 0, w / 2, h / 2); g.restore(); } },
  tile: (g, s, w, h) => { for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) g.drawImage(s, x * w / 2, y * h / 2, w / 2, h / 2); },
  shake: (g, s, w, h, t) => g.drawImage(s, -.05 * w * (1 + .8 * Math.sin(t * 31)), -.05 * h * (1 + .8 * Math.sin(t * 23 + 1)), w * 1.1, h * 1.1),
  glow: (g, s, w, h) => { g.drawImage(s, 0, 0); g.globalCompositeOperation = 'screen'; g.globalAlpha = .55; g.filter = `blur(${h * .022}px)`; g.drawImage(s, 0, 0); g.filter = 'none'; g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; },
  pulse: (g, s, w, h, t) => { const k = 1.08 + .08 * Math.sin(t * 6.2832); g.drawImage(s, w / 2 - w * k / 2, h / 2 - h * k / 2, w * k, h * k); },
  panl: pan(p => [1 - p, .5]), panr: pan(p => [p, .5]), panu: pan(p => [.5, 1 - p]), pand: pan(p => [.5, p]),
  fliph: (g, s, w) => { g.save(); g.translate(w, 0); g.scale(-1, 1); g.drawImage(s, 0, 0); g.restore(); }, flipv: (g, s, w, h) => { g.save(); g.translate(0, h); g.scale(1, -1); g.drawImage(s, 0, 0); g.restore(); },
  zoomin: zoomer(p => 1 + .35 * p), zoomout: zoomer(p => 1.35 - .35 * p), inblack: veil('#000'), outblack: veil('#000', 1), inwhite: veil('#fff'), outwhite: veil('#fff', 1)
};
function applyFx(buf, fx, t, d) {
  const w = buf.width, h = buf.height, tmp = w === bT.width && h === bT.height ? bT : mk(w, h);
  for (const f of fx) { if (!FXD[f]) continue; const g = tmp.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, w, h); FXD[f](g, buf, w, h, t, d); buf.getContext('2d').drawImage(tmp, 0, 0); }
}
function fit(g, src, sw, sh, w, h, rot = 0) {
  if (!sw) return; const side = rot % 180 !== 0, k = side ? Math.min(w / sh, h / sw) : Math.min(w / sw, h / sh);
  g.save(); g.translate(w / 2, h / 2); g.rotate(rot * Math.PI / 180); g.drawImage(src, -sw * k / 2, -sh * k / 2, sw * k, sh * k); g.restore();
}
/* titles: one image, then moved the same way as in the exported movie */
function titleImage(t, w, h, card, chars = 1e9) {
  const u = h / 540, size = t.size * u, fam = t.font, probe = mk(8, 8).getContext('2d'), maxW = w * .88, set = (g, sub) => g.font = `${t.bold && !sub ? 'bold ' : ''}${sub ? size * .6 : size}px ${fam}`;
  if (t.anim === 'ticker') { const s = [t.text, t.sub].filter(Boolean).join('   ').replace(/\n/g, '   '); set(probe, 0); const c = mk(Math.min(16000, Math.ceil(probe.measureText(s).width / 2) * 2 + 20), h), g = c.getContext('2d'); set(g, 0); g.textBaseline = 'middle'; g.fillStyle = t.fg; g.shadowColor = card ? '#0000' : '#000c'; g.shadowBlur = 6 * u; g.fillText(s, 10, card || t.pos === 'middle' ? h / 2 : t.pos === 'top' ? h * .12 : h * .88); return c; }
  const lines = [];
  for (const [txt, sub] of [[t.text, 0], [t.sub, 1]]) { if (!txt) continue; set(probe, sub);
    for (const para of txt.split('\n')) { let cur = ''; for (const word of para.split(' ')) { const next = cur ? cur + ' ' + word : word; if (cur && probe.measureText(next).width > maxW) { lines.push([cur, sub]); cur = word; } else cur = next; } lines.push([cur, sub]); } }
  const lh = l => (l[1] ? size * .6 : size) * 1.3, hh = lines.reduce((a, l) => a + lh(l), 0), scroll = t.anim === 'scroll';
  const c = mk(w, scroll ? Math.ceil(hh / 2) * 2 + 4 : h), g = c.getContext('2d');
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = t.fg; if (!card) { g.shadowColor = '#000c'; g.shadowBlur = 6 * u; g.shadowOffsetY = 2 * u; }
  let y = scroll ? 0 : card || t.pos === 'middle' ? (h - hh) / 2 : t.pos === 'top' ? h * .07 : h * .93 - hh;
  for (const l of lines) { set(g, l[1]); if (chars < 1e9) { g.textAlign = 'left'; g.fillText(l[0].slice(0, Math.max(0, chars)), w / 2 - g.measureText(l[0]).width / 2, y + lh(l) / 2); chars -= l[0].length; } else g.fillText(l[0], w / 2, y + lh(l) / 2); y += lh(l); }
  return c;
}
const tcache = new Map();
const SEQ = ['type', 'grow', 'shrink', 'spin', 'bounce', 'unroll', 'blurin', 'stretch', 'rise', 'tumble', 'swing'];
const ANIMS = [['none', 'None'], ['fade', 'Fade in and out'], ['scroll', 'Scroll up'], ['slide', 'Fly across'], ['ticker', 'News ticker'], ['type', 'Typewriter'], ['grow', 'Grow in'], ['shrink', 'Shrink in'], ['spin', 'Spin in'], ['bounce', 'Drop and bounce'], ['unroll', 'Unroll'], ['blurin', 'Come into focus'], ['stretch', 'Stretch in'], ['rise', 'Rise'], ['tumble', 'Flip over'], ['swing', 'Swing in']];
const inLen = (t, d) => t.anim === 'type' ? Math.min(d * .6, (t.text.length + t.sub.length) * .06 + .05) : Math.min(1, d / 3), outLen = d => Math.min(.5, d / 4);
function drawSeq(g, t, local, d, w, h, card) {
  const a = clamp(local / inLen(t, d), 0, 1), e = 1 - (1 - a) ** 3, b = clamp((d - local) / outLen(d), 0, 1), k = t.anim, u = h / 540;
  const im = k === 'type' && a < 1 ? titleImage(t, w, h, card, Math.floor(a * (t.text.length + t.sub.length))) : staticTitle(t, w, h, card);
  g.save(); g.globalAlpha = b * (['grow', 'shrink', 'blurin', 'stretch', 'rise'].includes(k) ? a : 1);
  const cy = card || t.pos === 'middle' ? h / 2 : t.pos === 'top' ? h * .15 : h * .85, about = f => { g.translate(w / 2, cy); f(); g.translate(-w / 2, -cy); };
  if (k === 'grow') about(() => g.scale(.2 + .8 * e, .2 + .8 * e)); if (k === 'shrink') about(() => g.scale(3 - 2 * e, 3 - 2 * e)); if (k === 'spin') about(() => { g.rotate((e - 1) * 6.283); g.scale(Math.max(.001, e), Math.max(.001, e)); });
  if (k === 'stretch') about(() => g.scale(4 - 3 * e, 1)); if (k === 'tumble') about(() => g.scale(1, Math.cos((1 - e) * 4.712) || .001)); if (k === 'rise') g.translate(0, (1 - e) * h * .15); if (k === 'swing') { g.translate(w / 2, 0); g.rotate(Math.cos(a * 9) * (1 - a) ** 2 * .6); g.translate(-w / 2, 0); }
  if (k === 'bounce') { const n = 7.5625; let q = a; q = q < 1 / 2.75 ? n * q * q : q < 2 / 2.75 ? n * (q -= 1.5 / 2.75) * q + .75 : q < 2.5 / 2.75 ? n * (q -= 2.25 / 2.75) * q + .9375 : n * (q -= 2.625 / 2.75) * q + .984375; g.translate(0, (q - 1) * h); }
  if (k === 'unroll') { g.beginPath(); g.rect(w / 2 - w / 2 * e, 0, w * e, h); g.clip(); } if (k === 'blurin' && a < 1) g.filter = `blur(${(1 - e) * 24 * u}px)`;
  g.drawImage(im, 0, 0); g.restore();
}
/* pictures for the published movie: one for simple titles, one per changing frame for the rest */
async function titleAssets(t, d, w, h, card, req) {
  const up = async c => { const id = await asset(c); req.assets.push(id); return id; }; if (!SEQ.includes(t.anim)) return { asset: await up(titleImage(t, w, h, card)) };
  const n = Math.max(1, Math.round(d * FPS)), frames = [], seq = [], c = mk(w, h), g = c.getContext('2d'); let hold = -1;
  for (let i = 0; i < n; i++) { const x = i / FPS, still = x >= inLen(t, d) && d - x >= outLen(d); if (still && hold >= 0) { seq.push(hold); continue; } g.clearRect(0, 0, w, h); drawSeq(g, t, x, d, w, h, card); frames.push(await up(c)); seq.push(frames.length - 1); if (still) hold = frames.length - 1; }
  return { frames, seq };
}
function staticTitle(t, w, h, card) { const key = JSON.stringify([t.text, t.sub, t.size, t.font, t.bold, t.fg, t.pos, t.anim, w, h, card]); let im = tcache.get(key); if (!im) { if (tcache.size > 40) tcache.clear(); tcache.set(key, im = titleImage(t, w, h, card)); } return im; }
function drawTitle(g, t, local, d, w, h, card) {
  if (SEQ.includes(t.anim)) return drawSeq(g, t, local, d, w, h, card);
  const im = staticTitle(t, w, h, card);
  let x = 0, y = 0, a = 1;
  if (t.anim === 'scroll') y = h - (h + im.height) * local / d;
  if (t.anim === 'ticker') x = w - (w + im.width) * local / d;
  if (t.anim === 'slide') x = -w * (1 - Math.min(1, local / .7)) ** 3 + w * Math.max(0, 1 - (d - local) / .7) ** 3;
  if (t.anim === 'fade') { const f = Math.min(.7, d / 3); a = clamp(Math.min(local / f, (d - local) / f), 0, 1); }
  g.globalAlpha = a; g.drawImage(im, x, y); g.globalAlpha = 1;
}
/* transitions: the same formulas (transitions.json) drive preview and export */
const FN = {}, FIELD = {};
const ENV = { hypot: Math.hypot, abs: Math.abs, atan2: Math.atan2, mod: (a, b) => a - b * Math.trunc(a / b), floor: Math.floor, min: Math.min, max: Math.max, sin: Math.sin, cos: Math.cos };
function field(t, w, h) {
  const k = t.id + w + 'x' + h + P.aspect; if (FIELD[k]) return FIELD[k];
  FN[t.id] ||= new Function(...Object.keys(ENV), 'u', 'v', 'a', 'x', 'y', 'return ' + t.f);
  const o = new Float32Array(w * h), a = W0() / H0; let i = 0;
  for (let r = 0; r < h; r++) for (let q = 0; q < w; q++) { const u = (q + .5) / w, v = (r + .5) / h; o[i++] = FN[t.id](...Object.values(ENV), u, v, a, (u - .5) * a, v - .5); }
  return FIELD[k] = o;
}
function mix(g, A, B, id, p, w, h) {
  const t = TRm[id] || TRm.fade, x = t.x; p = clamp(p, 0, 1);
  if (t.f) {
    const mw = w > 300 ? 256 : 64, mh = w > 300 ? 144 : 36, f = field(t, mw, mh), s = t.s || .04, m = w > 300 ? mask : mk(mw, mh), q = m.getContext('2d'), im = q.createImageData(mw, mh);
    for (let i = 0; i < f.length; i++) im.data[i * 4 + 3] = clamp((p * (1 + s) - f[i]) / s, 0, 1) * 255;
    q.putImageData(im, 0, 0); g.drawImage(A, 0, 0); const n = B === bB ? bT : mk(w, h), z = n.getContext('2d'); z.clearRect(0, 0, w, h); z.drawImage(m, 0, 0, w, h); z.globalCompositeOperation = 'source-in'; z.drawImage(B, 0, 0); z.globalCompositeOperation = 'source-over'; g.drawImage(n, 0, 0); return;
  }
  if (x.startsWith('slide')) { const [dx, dy] = { slideleft: [-1, 0], slideright: [1, 0], slideup: [0, -1], slidedown: [0, 1] }[x]; g.drawImage(A, dx * p * w, dy * p * h); g.drawImage(B, dx * (p - 1) * w, dy * (p - 1) * h); return; }
  if (x === 'pixelize') { const n = Math.max(1, Math.ceil(Math.min(p, 1 - p) * 50) / 50 * h / 10), m = mk(Math.max(2, w / n), Math.max(2, h / n)), q = m.getContext('2d'); q.drawImage(A, 0, 0, m.width, m.height); q.globalAlpha = p; q.drawImage(B, 0, 0, m.width, m.height); g.imageSmoothingEnabled = false; g.drawImage(m, 0, 0, w, h); g.imageSmoothingEnabled = true; return; }
  if (x === 'fadeblack' || x === 'fadewhite') { g.fillStyle = x === 'fadeblack' ? '#000' : '#fff'; g.fillRect(0, 0, w, h); g.globalAlpha = Math.abs(1 - 2 * p); g.drawImage(p < .5 ? A : B, 0, 0); g.globalAlpha = 1; return; }
  g.drawImage(A, 0, 0); g.globalAlpha = p; g.drawImage(B, 0, 0); g.globalAlpha = 1;
}
function drawClip(l, t, buf) {
  const g = buf.getContext('2d'), w = buf.width, h = buf.height, c = l.c; g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
  if (c.type === 'title') { g.fillStyle = c.bg; g.fillRect(0, 0, w, h); drawTitle(g, c, t, l.d, w, h, true); }
  else if (c.type === 'image') { const i = image(c.media); fit(g, i, i.naturalWidth, i.naturalHeight, w, h, rotOf(c)); }
  else { const v = vids[c.id]; if (v && v.readyState >= 2) fit(g, v, v.videoWidth, v.videoHeight, w, h, rotOf(c)); }
  applyFx(buf, c.fx, t, l.d);
}
function active(L, t) { let i = L.findIndex(l => t < l.e - 1e-6); if (i < 0) i = L.length - 1; return i; }
function draw() {
  const w = cv.width, h = cv.height; cx.fillStyle = '#000'; cx.fillRect(0, 0, w, h);
  if (solo) { const m = M[solo.id]; if (m?.kind === 'image') { const i = image(m.id); fit(cx, i, i.naturalWidth, i.naturalHeight, w, h); } else if (m?.kind === 'video') { const v = vids.solo; if (v?.readyState >= 2) fit(cx, v, v.videoWidth, v.videoHeight, w, h); } else if (m) { cx.fillStyle = '#9fc6d8'; cx.font = '22px sans-serif'; cx.textAlign = 'center'; cx.fillText('♪  ' + m.name, w / 2, h / 2); } }
  else { const L = layout(); if (L.length) { const i = active(L, T), a = L[i], b = L[i + 1]; drawClip(a, T - a.s, bA); if (b && b.tn && T >= b.s) { drawClip(b, T - b.s, bB); mix(cx, bA, bB, b.c.tr.id, (T - b.s) / (b.tn / FPS), w, h); } else cx.drawImage(bA, 0, 0);
    for (const t of P.titles) if (T >= t.start && T <= t.start + t.dur) drawTitle(cx, t, T - t.start, t.dur, w, h, false); } }
  hud();
}
function hud() {
  const d = solo ? M[solo.id]?.duration || 0 : total(), t = solo ? solo.t : T, s = $('#seek'); if (document.activeElement !== s || playing) s.value = d ? t / d * 1000 : 0;
  $('#time').textContent = `${fmt(t)} / ${fmt(d)}`; $('#play').textContent = playing ? '❚❚' : '▶'; $('#vname').textContent = solo ? 'Preview: ' + (M[solo.id]?.name || '') : P.clips.length ? 'Preview: your movie' : 'Preview';
  const ph = $('#ph'); if (ph) { ph.style.left = 106 + T * zoom + 'px'; if (playing) { const b = $('#tl'), x = 106 + T * zoom; if (x > b.scrollLeft + b.clientWidth - 40) b.scrollLeft = x - 160; } }
  $('#split').disabled = !!solo || !P.clips.length;
}
/* ---------------- playback ---------------- */
let rec = null;
const gain = side => clamp(1 + side * (P.bal || 0), 0, 1);  // -1: sound in clips, 1: music and narration
function syncMedia() {
  const L = layout(), keep = new Set(); let wait = false;
  if (!solo) for (const l of L) {
    if (l.c.type !== 'video' || !M[l.c.media]?.ready || T < l.s - 3 || T > l.e + .1) continue;
    const v = mediaEl(vids, l.c.id, l.c.media, 'video'), sp = speed(l.c), on = T >= l.s && T < l.e, tgt = clamp(l.c.in + clamp(T - l.s, 0, l.d) * sp, 0, Math.max(0, M[l.c.media].duration - .04)); keep.add(l.c.id);
    const nx = L[L.indexOf(l) + 1]; let vol = (l.c.vol ?? 1) * gain(-1); { const f = Math.min(1, l.d / 2), x = T - l.s; if (l.c.afi) vol *= clamp(x / f, 0, 1); if (l.c.afo) vol *= clamp((l.d - x) / f, 0, 1); } if (l.tn && T < l.s + l.tn / FPS) vol *= clamp((T - l.s) / (l.tn / FPS), 0, 1); if (nx?.tn && T > nx.s) vol *= clamp(1 - (T - nx.s) / (nx.tn / FPS), 0, 1);
    v.volume = rec?.hush ? 0 : clamp(vol, 0, 1);
    if (playing && on) { if (v.playbackRate !== sp) v.playbackRate = sp; if (Math.abs(v.currentTime - tgt) > .3 && !v.seeking) v.currentTime = tgt; if (v.paused && !v.ended) v.play().catch(() => {}); if (v.readyState < 2) wait = true; }
    else { if (!v.paused) v.pause(); if (Math.abs(v.currentTime - tgt) > .01 && !v.seeking) v.currentTime = tgt; }
  }
  for (const k in vids) if (!keep.has(k) && !(solo && k === 'solo')) drop(vids, k);
  const ka = new Set();
  if (!solo) for (const m of P.music) { const d = m.out - m.in, x = T - m.start; if (!M[m.media]?.ready || x < -3 || x > d) continue; ka.add(m.id); const a = mediaEl(auds, m.id, m.media, 'audio'), tgt = m.in + Math.max(0, x);
    const fd = Math.min(1, d / 2); a.volume = rec?.hush ? 0 : clamp((m.vol ?? 1) * gain(1) * (m.fi ? clamp(x / fd, 0, 1) : 1) * (m.fo ?? true ? clamp((d - x) / fd, 0, 1) : 1), 0, 1); if (playing && x >= 0 && !wait) { if (Math.abs(a.currentTime - tgt) > .3 && !a.seeking) a.currentTime = tgt; if (a.paused) a.play().catch(() => {}); } else { if (!a.paused) a.pause(); if (Math.abs(a.currentTime - tgt) > .05 && !a.seeking) a.currentTime = tgt; } }
  for (const k in auds) if (!ka.has(k)) drop(auds, k);
  return wait;
}
function seekAll() { if (!playing) { syncMedia(); draw(); } }
let last = 0;
function loop(now) {
  if (!playing) return; const dt = Math.min(.1, (now - last) / 1000); last = now;
  if (solo) { const v = vids.solo; if (v) { solo.t = v.currentTime; if (v.ended) playing = false; } }
  else { if (!syncMedia()) T += dt; if (T >= total()) { T = total(); stop(); return; } }
  draw(); requestAnimationFrame(loop);
}
function play() {
  if (playing) return stop();
  if (solo) { const v = vids.solo; if (!v) return; if (v.ended) v.currentTime = 0; v.play().catch(() => {}); } else { if (!P.clips.length) return say('Add a clip to the storyboard first.'); if (T >= total() - .02) T = 0; }
  playing = true; last = performance.now(); requestAnimationFrame(loop);
}
function stop() { playing = false; for (const v of [...Object.values(vids), ...Object.values(auds)]) v.pause(); seekAll(); }
function seek(t) { if (solo) { const d = M[solo.id].duration || 0; solo.t = clamp(t, 0, d); if (vids.solo) vids.solo.currentTime = solo.t; hud(); return; } T = clamp(Math.round(t * FPS) / FPS, 0, total()); if (playing) syncMedia(); else seekAll(); }
function setSolo(id) { stop(); drop(vids, 'solo'); solo = id ? { id, t: 0 } : null; if (id && M[id].kind !== 'image' && M[id].ready) mediaEl(vids, 'solo', id, 'video'); seekAll(); }
const toMovie = () => { if (solo) setSolo(null); };

/* ---------------- lists on screen ---------------- */
const samp = {}; function sample(w, h, k) { const key = w + k + ''; if (samp[key]) return samp[key]; const c = mk(w, h), g = c.getContext('2d'), sky = g.createLinearGradient(0, 0, 0, h); if (k) { sky.addColorStop(0, '#f7b267'); sky.addColorStop(1, '#c8553d'); } else { sky.addColorStop(0, '#6fb7dd'); sky.addColorStop(1, '#d6eef5'); } g.fillStyle = sky; g.fillRect(0, 0, w, h); g.fillStyle = k ? '#ffe9b8' : '#fff7d0'; g.beginPath(); g.arc(w * (k ? .7 : .25), h * .35, h * .13, 0, 7); g.fill(); g.fillStyle = k ? '#5b2333' : '#3d7a4f'; g.beginPath(); g.moveTo(0, h); g.lineTo(0, h * .75); g.lineTo(w * .3, h * .5); g.lineTo(w * .55, h * .78); g.lineTo(w * .75, h * .6); g.lineTo(w, h * .8); g.lineTo(w, h); g.fill(); return samp[key] = c; }
function paint(c, now) {
  const g = c.getContext('2d'), w = c.width, h = c.height, id = c.dataset.id;
  if (c.dataset.t === 'tr') mix(g, sample(w, h, 0), sample(w, h, 1), id, now === undefined ? (/^fade./.test(id) ? .3 : .4) : (now / 1400) % 1.25, w, h);
  else if (c.dataset.t === 'fx') { const b = mk(w, h); const q = b.getContext('2d'); if (id.startsWith('rot')) { q.fillRect(0, 0, w, h); fit(q, sample(w, h, 0), w, h, w, h, +id.slice(3)); } else q.drawImage(sample(w, h, 0), 0, 0); const d = 3, t = now === undefined ? (id.startsWith('in') ? .5 : id.startsWith('out') ? 2.5 : 1.5) : (now / 1000) % 3; applyFx(b, [id], t, d); g.drawImage(b, 0, 0); if (id === 'fast' || id === 'slow') { g.fillStyle = '#fff'; g.strokeStyle = '#0008'; g.lineWidth = 3; g.font = 'bold 20px sans-serif'; g.textAlign = 'center'; const s = id === 'fast' ? '2×' : '½×'; g.strokeText(s, w / 2, h * .6); g.fillText(s, w / 2, h * .6); } }
  else { const l = layout().find(l => l.c.id === id); if (l) { const o = l.c.anim; l.c.anim = 'none'; drawClip(l, l.d / 2, c); l.c.anim = o; } }
}
const paintThumbs = () => document.querySelectorAll('canvas[data-t]').forEach(c => paint(c));
let hov = null; document.addEventListener('pointerover', e => { const c = e.target.closest('.it')?.querySelector('canvas[data-t]') || null; if (c === hov) return; if (hov) paint(hov); hov = c; if (c) requestAnimationFrame(function f(n) { if (hov === c && c.isConnected) { paint(c, n); requestAnimationFrame(f); } }); });
function thumbStyle(id) { return `style="background-image:url(/thumb/${id})"`; }
function renderGrid() {
  document.querySelectorAll('#tasks [data-v]').forEach(b => b.classList.toggle('on', b.dataset.v === view));
  const g = $('#grid'), H = $('#hint'), q = $('#find').value.trim().toLowerCase(), hit = n => !q || n.toLowerCase().includes(q); $('#pick').value = view;
  if (view === 'media') {
    H.textContent = 'Drag clips to the storyboard';
    g.innerHTML = P.media.map(({ id }) => { const m = M[id]; if (!m || !hit(m.name)) return ''; const s = sel?.k === 'media' && sel.id === id; return `<button class="it ${s ? 'sel' : ''} ${m.error ? 'bad' : ''}" data-d="media" data-id="${id}" title="${esc(m.path)}"><div class="th" ${m.error ? '' : thumbStyle(id)}>${m.duration ? `<em>${fmt(m.duration).slice(2, 7)}</em>` : ''}</div><span>${esc(m.error ? m.name + ': ' + m.error : m.ready ? m.name : 'Preparing ' + m.name + '…')}</span></button>`; }).join('') || (P.media.length ? '<div class="empty">Nothing matches your search.</div>' : '') || '<div class="empty">No media yet. Import videos, pictures or music, or drop files from your file manager into this window.<br><button class="btn" data-a="import">Import media</button></div>';
  } else {
    const list = view === 'tr' ? TR.map(t => [t.id, t.n]) : FX; H.textContent = view === 'tr' ? 'Drag to the box between two clips' : 'Drag onto a clip';
    g.innerHTML = list.filter(t => hit(t[1])).map(([id, n]) => `<button class="it" data-d="${view}" data-id="${id}"><div class="th"><canvas width="212" height="120" data-t="${view}" data-id="${id}"></canvas></div><span>${n}</span></button>`).join('') || '<div class="empty">Nothing matches your search.</div>';
  }
}
const isSel = (k, id) => sel?.k === k && sel.id === id ? 'sel' : '';
function renderTl() {
  const L = layout(), el = $('#tl'), sx = el.scrollLeft; $('#bottom').style.height = prefs[mode === 'time' ? 'time' : 'story'] + 'px'; $('#mode').textContent = mode === 'story' ? 'Show timeline' : 'Show storyboard'; $('#zooms').hidden = mode === 'story';
  const th = c => c.type === 'title' ? `<div class="th" style="background:none;padding:0"><canvas width="240" height="${P.aspect === '16:9' ? 135 : 180}" data-t="title" data-id="${c.id}" style="width:100%;height:100%;object-fit:contain"></canvas></div>` : `<div class="th" ${thumbStyle(c.media)}></div>`;
  if (mode === 'story') {
    el.innerHTML = '<div class="sb">' + L.map((l, i) => `${i ? `<button class="tbox ${l.c.tr ? '' : 'off'} ${isSel('tr', l.c.id)}" data-tbox="${l.c.id}" data-drop="tr" data-id="${l.c.id}" title="${l.c.tr ? TRm[l.c.tr.id]?.n : 'Drop a transition here'}">${l.c.tr ? `<canvas width="104" height="104" data-t="tr" data-id="${l.c.tr.id}"></canvas>` : ''}</button>` : ''}<div class="cell ${isSel('clip', l.c.id)}" data-d="clip" data-id="${l.c.id}" data-drop="cell" data-i="${i}">${th(l.c)}<button class="fxb ${l.c.fx.length ? 'on' : ''}" data-fxb="${l.c.id}" title="Effects on this clip">★ ${l.c.fx.length || ''}</button><span class="nm">${esc(nameOf(l.c))}</span></div>`).join('') + `${L.length ? '<div class="tbox off"></div>' : ''}<div class="cell blank" data-drop="end">${L.length ? 'Drag the next clip here' : 'Drag your first clip here'}</div>` + (L.length ? '' : '<div class="tbox off"></div><div class="cell blank" data-drop="end"></div>'.repeat(4)) + '</div>';
  } else {
    const W = Math.max(total() + 10, 30) * zoom, step = [1, 2, 5, 10, 30, 60, 300].find(s => s * zoom >= 62) || 600; let r = ''; for (let s = 0; s * zoom < W; s += step) r += `<i style="left:${s * zoom}px">${fmt(s).slice(2, 7)}</i>`;
    const seg = (k, o, s, d, cls, label, st = '') => `<div class="seg ${cls} ${isSel(k, o.id)}" data-d="${k}" data-id="${o.id}" ${k === 'clip' ? `data-drop="cell" data-i="${P.clips.indexOf(o)}"` : ''} style="left:${s * zoom}px;width:${Math.max(6, d * zoom)}px;${st}" title="${esc(label)}"><i class="hd l" data-h="l"></i><span>${esc(label)}</span><i class="hd r" data-h="r"></i></div>`;
    el.innerHTML = `<div class="tm" style="width:${W + 106}px"><div class="row r"><div class="lab">Time</div>${r}</div>
    <div class="row v" data-drop="track"><div class="lab">Video</div>${L.map((l, i) => seg('clip', l.c, l.s + l.tn / FPS / 2, l.d - (l.tn + (L[i + 1]?.tn || 0)) / FPS / 2, '', (l.c.fx.length ? '★ ' : '') + nameOf(l.c), l.c.type === 'title' ? `background:${l.c.bg}` : `background-image:url(/thumb/${l.c.media})`)).join('')}</div>
    <div class="row" data-drop="track"><div class="lab">Clip sound</div>${L.map((l, i) => l.c.type === 'video' && M[l.c.media]?.audio ? seg('clip', l.c, l.s + l.tn / FPS / 2, l.d - (l.tn + (L[i + 1]?.tn || 0)) / FPS / 2, 'au' + (l.c.vol === 0 ? ' off' : ''), l.c.vol === 0 ? 'Muted' : `Volume ${Math.round((l.c.vol ?? 1) * 100)}%` + (l.c.afi ? ', fades in' : '') + (l.c.afo ? ', fades out' : '')).replace(/<i class="hd[^>]*><\/i>/g, '') : '').join('')}</div>
    <div class="row" data-drop="track"><div class="lab">Transition</div>${L.filter(l => l.tn).map(l => seg('tr', l.c, l.s, l.tn / FPS, 'tr', TRm[l.c.tr.id]?.n || '').replace(/<i class="hd l"[^>]*><\/i>/, '')).join('')}</div>
    <div class="row" data-drop="music"><div class="lab">Audio/Music</div>${P.music.filter(m => !m.nar).map(m => seg('music', m, m.start, m.out - m.in, 'mu', M[m.media]?.name || 'Missing file', `background-image:url(/thumb/${m.media})`)).join('')}</div>
    <div class="row" data-drop="music"><div class="lab">Narration</div>${P.music.filter(m => m.nar).map(m => seg('music', m, m.start, m.out - m.in, 'mu na', M[m.media]?.name || 'Missing file', `background-image:url(/thumb/${m.media})`)).join('')}</div>
    <div class="row" data-drop="titles"><div class="lab">Title overlay</div>${P.titles.map(t => seg('title', t, t.start, t.dur, 'ti', t.text || 'Title')).join('')}</div><div id="ph"></div></div>`;
  }
  el.scrollLeft = sx;
}
function render() {
  if (cv.width !== W0() || !bA) sizeCanvas(); renderGrid(); renderTl(); paintThumbs(); hud();
  const b = a => document.querySelector(`#bar [data-a=${a}]`); b('undo').disabled = !undoS.length; b('redo').disabled = !redoS.length; b('publish').disabled = !P.clips.length; b('auto').disabled = !P.media.some(m => ['video', 'image'].includes(M[m.id]?.kind)); $('[data-a=email]').disabled = !P.clips.length;
  $('#pname').textContent = (path ? path.split('/').pop().replace(/\.homereel$/, '') : 'Untitled') + (dirty ? ' (not saved)' : ''); document.title = $('#pname').textContent + ' - Home Movie Maker';
}

/* ---------------- editing ---------------- */
const newClip = id => { const m = M[id]; return { id: uid(), type: m.kind, media: id, name: m.name, in: 0, out: m.kind === 'image' ? P.pic || 5 : m.duration, fx: [], vol: 1 }; };
function usable(id) { const m = M[id]; if (!m || m.error) { say(m?.error || 'That file is missing.'); return false; } return true; }
function addMusic(id, at) { edit(() => { const m = { id: uid(), media: id, start: Math.max(0, at), in: 0, out: M[id].duration, vol: 1 }; P.music.push(m); sel = { k: 'music', id: m.id }; }); if (mode === 'story') { mode = 'time'; render(); } }
function addMedia(id, i = P.clips.length) { if (!usable(id)) return; toMovie(); if (M[id].kind === 'audio') return addMusic(id, 0); edit(() => { const c = newClip(id); P.clips.splice(i, 0, c); sel = { k: 'clip', id: c.id }; }); T = layout()[i].s; seekAll(); }
function moveClip(id, i) { edit(() => { const a = P.clips.findIndex(c => c.id === id), [c] = P.clips.splice(a, 1); P.clips.splice(i > a ? i - 1 : i, 0, c); }); }
function addFx(id, fx) { edit(() => { const c = P.clips.find(c => c.id === id); if (c.fx.length < 6) c.fx.push(fx); else say('A clip can have up to six effects.'); }); toMovie(); }
function setTr(id, tr) { if (P.clips[0]?.id === id) return say('A transition goes between two clips. Drop it on the second clip.'); edit(() => { const c = P.clips.find(c => c.id === id); c.tr = { id: tr, d: c.tr?.d || P.tdur || 1.5 }; sel = { k: 'tr', id }; }); toMovie(); const l = layout().find(l => l.c.id === id); T = l.s + l.tn / FPS / 2; seekAll(); }
function removeSel() {
  if (!sel) return; const { k, id } = sel; stop();
  edit(() => { if (k === 'clip') P.clips = P.clips.filter(c => c.id !== id); if (k === 'music') P.music = P.music.filter(c => c.id !== id); if (k === 'title') P.titles = P.titles.filter(c => c.id !== id); if (k === 'tr') delete P.clips.find(c => c.id === id).tr;
    if (k === 'media') { P.media = P.media.filter(m => m.id !== id); P.clips = P.clips.filter(c => c.media !== id); P.music = P.music.filter(c => c.media !== id); if (solo?.id === id) setSolo(null); } if (P.clips[0]) delete P.clips[0].tr; });
}
function split() {
  if (solo) return; const L = layout(), l = L[active(L, T)]; if (!l) return; const x = Math.round((T - l.s) * FPS) / FPS; if (x < .1 || l.d - x < .1) return say('Move the playhead further into the clip to split it.');
  stop(); edit(() => { const at = l.c.in + x * speed(l.c), n = JSON.parse(JSON.stringify(l.c)); n.id = uid(); delete n.tr; n.in = at; l.c.out = at; l.c.fx = l.c.fx.filter(f => !f.startsWith('out')); n.fx = n.fx.filter(f => !/^in(black|white)$/.test(f)); P.clips.splice(P.clips.indexOf(l.c) + 1, 0, n); sel = { k: 'clip', id: n.id }; });
}
function select(k, id) { sel = { k, id }; if (k === 'media') setSolo(id); else { toMovie(); const l = layout().find(l => l.c.id === id); if (l && !playing && (T < l.s || T >= l.e)) seek(l.s + (k === 'tr' ? l.tn / FPS / 2 : 0)); } render(); }

/* ---------------- dragging and trimming ---------------- */
let drag = null;
document.addEventListener('pointerdown', e => {
  if (!e.target.closest('#pop')) $('#pop').hidden = true; if (e.button || e.target.closest('dialog')) return;
  if (e.target.classList.contains('grip')) { const id = e.target.id; drag = { go: ev => { if (id === 'gx') prefs.side = clamp((innerWidth - ev.clientX) / innerWidth * 100, 26, 60); else prefs[mode === 'time' ? 'time' : 'story'] = Math.round(clamp(innerHeight - ev.clientY, 150, innerHeight - 330)); applyPrefs(); }, grip: true }; e.preventDefault(); return; }
  if (e.target.closest('.row.r')) { toMovie(); const go = ev => seek((ev.clientX - $('.tm').getBoundingClientRect().left - 106) / zoom); go(e); drag = { go }; return; }
  const h = e.target.closest('.hd'), s = e.target.closest('[data-d]'); if (!s || e.target.closest('.fxb')) return;
  drag = { k: s.dataset.d, id: s.dataset.id, x: e.clientX, y: e.clientY, h: h?.dataset.h, label: s.querySelector('span')?.textContent || '', before: snap(), tl: !!s.closest('.tm') };
  const o = drag.k === 'tr' && drag.tl || ['clip', 'music', 'title'].includes(drag.k) ? { ...(P.clips.concat(P.music, P.titles).find(c => c.id === drag.id)) } : null; drag.o = o && JSON.parse(JSON.stringify(o));
});
function trim(dx) {
  const { k, id, o, h } = drag, it = P.clips.concat(P.music, P.titles).find(c => c.id === id), f = v => Math.round(v * FPS) / FPS;
  if (k === 'clip') { const sp = speed(o), max = o.type === 'video' ? M[o.media]?.duration || o.out : 3600, d = f(dx) * sp; if (h === 'l') { if (o.type === 'video') it.in = clamp(o.in + d, 0, o.out - .2); else it.out = clamp(o.out - d, .5, max); } else it.out = clamp(o.out + d, o.in + .2, max); say(`Length: ${fmt((it.out - it.in) / sp)}`, 1500); { const L = layout(), n = L.findIndex(l => l.c.id === id); T = h === 'l' ? L[n].s + L[n].tn / FPS : (L[n + 1]?.tn ? L[n + 1].s : L[n].e) - 1 / FPS; } }
  if (k === 'tr') { it.tr.d = clamp(o.tr.d + dx, .2, 10); say(`Transition: ${it.tr.d.toFixed(2)} s`, 1500); }
  if (k === 'music') { if (!h) it.start = Math.max(0, f(o.start + dx)); else if (h === 'l') { const d = clamp(dx, Math.max(-o.in, -o.start), o.out - o.in - .5); it.in = o.in + d; it.start = o.start + d; } else it.out = clamp(o.out + dx, o.in + .5, M[o.media]?.duration || o.out); }
  if (k === 'title') { if (!h) it.start = Math.max(0, f(o.start + dx)); else if (h === 'l') { const d = clamp(dx, -o.start, o.dur - .5); it.start = o.start + d; it.dur = o.dur - d; } else it.dur = Math.max(.5, o.dur + dx); }
}
const slides = () => drag.tl && (drag.h || drag.k === 'music' || drag.k === 'title');
document.addEventListener('pointermove', e => {
  if (!drag) return; if (drag.go) return drag.go(e); const dx = e.clientX - drag.x; if (!drag.on && Math.hypot(dx, e.clientY - drag.y) < 5) return; if (!drag.on) { drag.on = true; if (slides()) { stop(); toMovie(); sel = { k: drag.k, id: drag.id }; } }
  if (slides()) { trim(dx / zoom); renderTl(); seekAll(); return; }
  if (drag.k === 'tr' && drag.tl) return;
  let g = $('#ghost'); if (!g) { g = document.createElement('div'); g.id = 'ghost'; g.textContent = drag.label; document.body.append(g); } g.style.left = e.clientX + 12 + 'px'; g.style.top = e.clientY + 10 + 'px';
  document.querySelectorAll('.over').forEach(x => x.classList.remove('over')); target(e)?.classList.add('over');
});
const target = e => { let t = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-drop]'); if (t && drag.k === 'clip' && t.dataset.drop === 'tr') t = t.nextElementSibling; return t; };
document.addEventListener('pointercancel', () => { $('#ghost')?.remove(); drag = null; });
document.addEventListener('pointerup', e => {
  const d = drag; if (!d) return; $('#ghost')?.remove(); if (d.go) { drag = null; if (d.grip) autosave(); return; }
  if (!d.on) { drag = null; const el = document.elementFromPoint(e.clientX, e.clientY); if (el?.closest('.fxb')) return; if (['media', 'clip', 'music', 'title', 'tr'].includes(d.k) && !(d.k === 'tr' && !d.tl)) { if (d.k === 'media' && M[d.id]?.error) say(M[d.id].error); else select(d.k, d.id); } return; }
  if (slides()) { drag = null; if (snap() !== d.before) { undoS.push(d.before); redoS = []; changed(); } return; }
  const t = target(e); drag = null; document.querySelectorAll('.over').forEach(x => x.classList.remove('over')); if (!t) return;
  const at = t.dataset.drop, r = t.getBoundingClientRect(), x = d.k && $('.tm') ? (e.clientX - $('.tm').getBoundingClientRect().left - 106) / zoom : 0; let i = P.clips.length;
  if (at === 'cell') i = +t.dataset.i + (e.clientX > r.left + r.width / 2 ? 1 : 0); if (at === 'tr') i = P.clips.findIndex(c => c.id === t.dataset.id);
  if (at === 'track') { const L = layout(); i = L.filter(l => (l.s + l.e) / 2 < x).length; }
  const cell = at === 'cell' ? P.clips[+t.dataset.i].id : null;
  if (d.k === 'media') { if (M[d.id]?.kind === 'audio') { if (usable(d.id)) { toMovie(); addMusic(d.id, mode === 'time' ? x : 0); } } else addMedia(d.id, i); }
  else if (d.k === 'clip') moveClip(d.id, i);
  else if (d.k === 'fx') cell ? addFx(cell, d.id) : say('Drop the effect onto a clip.');
  else if (d.k === 'tr' && !d.tl) { const c = at === 'tr' ? t.dataset.id : cell; c ? setTr(c, d.id) : say('Drop the transition between two clips.'); }
});
document.addEventListener('dblclick', e => { const s = e.target.closest('[data-d]'); if (!s || e.target.closest('dialog')) return; const { d: k, id } = s.dataset; if (k === 'media') addMedia(id); if (k === 'fx') sel?.k === 'clip' ? addFx(sel.id, id) : say('Select a clip first, then double-click an effect.'); if (k === 'tr' && !s.closest('.tm')) sel && ['clip', 'tr'].includes(sel.k) ? setTr(sel.id, id) : say('Select a clip first, then double-click a transition.'); if (k === 'title') titleDlg(P.titles.find(t => t.id === id), true); if (k === 'clip') { const c = P.clips.find(c => c.id === id); if (c.type === 'title') titleDlg(c, false); } });
document.addEventListener('contextmenu', e => {
  if (e.target.closest('dialog,input,textarea')) return; if (!e.target.closest('#bottom,#content')) return e.preventDefault(); e.preventDefault(); const tb = e.target.closest('[data-tbox]'), s = tb || e.target.closest('[data-d]'); if (!s) return; const k = tb ? 'tr' : s.dataset.d, id = s.dataset.id; if (k === 'fx' || (k === 'tr' && !tb && !s.closest('.tm'))) return; if (k === 'tr' && !P.clips.find(c => c.id === id)?.tr) return; select(k, id); const it = findSel(), m = [];
  if (k === 'media') { m.push(['Add to storyboard', () => addMedia(id)]); if (M[id]?.kind === 'video') m.push(['Split into scenes', () => scenes(id)]); }
  if (k === 'clip') { m.push(...clipMenu(it)); }
  if (k === 'music') m.push(['Cut', cut, 'Ctrl+X'], ['Copy', copy, 'Ctrl+C'], ['Volume…', () => volDlg(it)], [(it.fi ? '✓ ' : '') + 'Fade in', () => edit(() => it.fi = !it.fi)], [((it.fo ?? true) ? '✓ ' : '') + 'Fade out', () => edit(() => it.fo = !(it.fo ?? true))], ['Move to playhead', () => edit(() => it.start = T)]); if (k === 'title') m.push(['Edit title…', () => titleDlg(it, true)]); if (k === 'tr') m.push(['Length…', () => lenDlg(it, true)]);
  m.push(null, ['Remove', removeSel, 'Del']); popup(m, e.clientX, e.clientY);
});
function popup(items, x, y) { const p = $('#pop'); p.innerHTML = items.map((m, i) => m ? `<button data-pi="${i}" ${m[3] ? 'disabled' : ''}>${esc(m[0])}<kbd>${m[2] || ''}</kbd></button>` : '<hr>').join(''); p.hidden = false; p.style.left = Math.min(x, innerWidth - p.offsetWidth - 6) + 'px'; p.style.top = Math.min(y, innerHeight - p.offsetHeight - 6) + 'px'; p.onclick = e => { const b = e.target.closest('[data-pi]'); if (b) { p.hidden = true; items[b.dataset.pi][1](); } }; }

/* ---------------- dialogs ---------------- */
const dlg = $('#dlg'); let dlgDone = null;
function modal(title, body, foot, setup) { stop(); if (dlg.open) dlg.close(); dlg.innerHTML = `<h3>${esc(title)}</h3><div class="db">${body}</div><div class="df">${foot}</div>`; dlg.showModal(); return new Promise(r => { dlgDone = r; const done = v => { const f = dlgDone; dlgDone = null; if (dlg.open) dlg.close(); f?.(v); }; dlg.onclose = () => { const f = dlgDone; dlgDone = null; f?.(null); }; dlg.querySelectorAll('[data-x]').forEach(b => b.onclick = () => done(b.dataset.x || null)); setup?.(done); }); }
const CANCEL = '<button class="btn" data-x="">Cancel</button>';
const ask = (t, text, yes) => modal(t, `<div style="max-width:420px">${esc(text)}</div>`, CANCEL + `<button class="btn pri" data-x="y">${yes}</button>`);
const oops = (t, e) => modal(t, `<div class="err">${esc(e.message || e)}</div>`, '<button class="btn pri" data-x="">Close</button>');
const lastDir = {};
/* what: media|video|image|audio|project, how: open|save|folder */
function files(title, what, how, fname = '') {
  let cur = null, picked = new Set(), anchor = -1;
  return modal(title, `<div class="path"><button class="btn" id="up">Up</button><input type="text" id="fp" aria-label="Folder" spellcheck="false"></div><div class="fb"><div class="pl"></div><div class="ls"></div></div>${how === 'save' ? '<label class="fl" style="margin-top:10px"><span>File name</span><input type="text" id="fn"></label>' : ''}<div class="err" id="fe"></div>`, CANCEL + `<button class="btn pri" id="ok">${how === 'save' ? 'Save' : how === 'folder' ? 'Use this folder' : what === 'project' ? 'Open' : 'Import'}</button>`, done => {
    const ls = dlg.querySelector('.ls'), ok = $('#ok'), join = n => cur.path.replace(/\/$/, '') + '/' + n; if (how === 'save') $('#fn').value = fname;
    const upd = () => { ok.disabled = how === 'open' && !picked.size; ls.querySelectorAll('[data-f]').forEach(b => b.classList.toggle('sel', picked.has(+b.dataset.f))); };
    const go = async p => { try { const n = await api(`/api/ls?want=${what}&path=${encodeURIComponent(p || '')}`); cur = n; lastDir[what] = n.path; picked.clear(); $('#fe').textContent = ''; $('#fp').value = n.path; dlg.querySelector('.pl').innerHTML = n.places.map(x => `<button data-p="${esc(x.path)}" class="${x.path === n.path ? 'sel' : ''}">${esc(x.name)}</button>`).join('');
      ls.innerHTML = n.dirs.map(d => `<button class="dir" data-p="${esc(join(d))}">▸ ${esc(d)}</button>`).join('') + (how === 'folder' ? '' : n.files.map((f, i) => `<button data-f="${i}">${{ video: '▦', image: '▨', audio: '♪', project: '★' }[f.kind]} ${esc(f.name)}</button>`).join('')) || '<div style="padding:12px;color:#4c636f">Nothing here to open.</div>'; upd(); } catch (e) { $('#fe').textContent = e.message; } };
    const finish = () => { if (how === 'folder') return done([cur.path]); if (how === 'save') { const n = $('#fn').value.trim(); if (!n || /[\\/]/.test(n)) return $('#fe').textContent = 'Type a file name without slashes.'; return done([join(n)]); } done([...picked].sort((a, b) => a - b).map(i => join(cur.files[i].name))); };
    dlg.querySelector('.fb').onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.p) return go(b.dataset.p); const i = +b.dataset.f; if (how === 'save') { $('#fn').value = cur.files[i].name; return; } if (what === 'project') picked = new Set([i]); else if (e.shiftKey && anchor >= 0) for (let k = Math.min(i, anchor); k <= Math.max(i, anchor); k++) picked.add(k); else picked.has(i) ? picked.delete(i) : picked.add(i); anchor = i; upd(); };
    ls.ondblclick = e => { const b = e.target.closest('[data-f]'); if (b && how === 'open') { picked.add(+b.dataset.f); finish(); } }; $('#up').onclick = () => go(cur.parent); $('#fp').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); go(e.target.value); } }; ok.onclick = finish; if ($('#fn')) $('#fn').onkeydown = e => { if (e.key === 'Enter') finish(); };
    go(lastDir[what] || { video: DEF.videos }[what] || '');
  });
}
async function importPaths(paths) { say(`Importing ${paths.length === 1 ? paths[0].split('/').pop() : paths.length + ' files'}…`, 60000); try { got(await api('/api/import', { paths })); } catch (e) { oops('Import failed', e); } }
function got(list) { edit(() => list.forEach(m => { M[m.id] = m; if (!m.error && !P.media.some(x => x.id === m.id)) P.media.push({ id: m.id, path: m.path }); })); view = 'media'; render(); seekAll(); const bad = list.filter(m => m.error); if (bad.length) oops('Some files were not imported', bad.map(m => `${m.name}: ${m.error}`).join('\n')); say(`Imported ${list.length - bad.length} file${list.length - bad.length === 1 ? '' : 's'}.`); }
async function importUI(what) { const r = await files('Import media', what, 'open'); if (r?.length) importPaths(r); }
setInterval(async () => { if (!Object.values(M).some(m => !m.ready && !m.error)) return; const l = await api('/api/media').catch(() => []); let ch = false; for (const m of l) if (M[m.id] && (M[m.id].ready !== m.ready || M[m.id].error !== m.error)) { M[m.id] = m; ch = true; } if (ch) { render(); if (!playing) { solo ? setSolo(solo.id) : seekAll(); } } }, 1000);

const volDlg = it => modal('Volume', `<label class="fl" style="width:320px"><span>Volume: <b id="vv"></b></span><input type="range" id="vr" min="0" max="200" style="width:100%" value="${(it.vol ?? 1) * 100}"></label><div style="max-width:320px;color:#4c636f">Anything above 100% is only heard in the published movie, not in the preview.</div>`, CANCEL + '<button class="btn pri" id="ok">Apply</button>', done => { const r = $('#vr'), f = () => $('#vv').textContent = r.value + '%'; r.oninput = f; f(); $('#ok').onclick = () => { const v = r.value / 100; done(1); edit(() => it.vol = v); }; });
const lenDlg = (it, tr) => modal('Length', `<label class="fl"><span>Seconds</span><input type="text" id="ln" value="${+(tr ? it.tr.d : it.out - it.in).toFixed(2)}"></label>`, CANCEL + '<button class="btn pri" id="ok">Apply</button>', done => { $('#ln').select(); const f = () => { const v = parseFloat($('#ln').value.replace(',', '.')); if (!(v > 0)) return; done(1); edit(() => tr ? it.tr.d = clamp(v, .2, 10) : it.out = clamp(v, .5, 3600)); }; $('#ok').onclick = f; $('#ln').onkeydown = e => { if (e.key === 'Enter') f(); }; });
function fxDlg(id) { const c = P.clips.find(c => c.id === id); let fx = [...c.fx]; modal('Effects on this clip', '<div class="fxl"><div>Available<ul id="fa"></ul></div><div>On this clip, in order<ul id="fo"></ul></div></div><div style="margin-top:8px;color:#4c636f">Click an effect to add it. Click one on the right to remove it.</div>', CANCEL + '<button class="btn pri" id="ok">Apply</button>', done => { const r = () => { $('#fa').innerHTML = FX.map(([i, n]) => `<li><button data-i="${i}">${n}</button></li>`).join(''); $('#fo').innerHTML = fx.map((f, i) => `<li><button data-i="${i}">${FXn[f]} ✕</button></li>`).join(''); }; r(); $('#fa').onclick = e => { const i = e.target.dataset.i; if (i && fx.length < 6) { const s = $('#fa').scrollTop; fx.push(i); r(); $('#fa').scrollTop = s; } }; $('#fo').onclick = e => { const i = e.target.dataset.i; if (i) { fx.splice(i, 1); r(); } }; $('#ok').onclick = () => { done(1); edit(() => c.fx = fx); }; }); }

const FONTS = [['sans-serif', 'Sans'], ['serif', 'Serif'], ['monospace', 'Typewriter'], ['"Comic Neue","Comic Sans MS",cursive', 'Handwritten'], ['Impact,"Anton","League Gothic","DejaVu Sans Condensed",sans-serif', 'Poster']];
async function titleMenu() { const r = await modal('Titles and credits', `<div style="display:grid;gap:8px;width:300px">${[['start', 'Title at the beginning'], ['before', 'Title before the selected clip'], ['over', 'Title on top of the movie, at the playhead'], ['end', 'Credits at the end']].map(([k, n]) => `<button class="btn" data-x="${k}" ${(k === 'before' && sel?.k !== 'clip') || (k === 'over' && !P.clips.length) ? 'disabled' : ''}>${n}</button>`).join('')}</div>`, CANCEL); if (r) titleDlg(null, r === 'over', r); }
function titleDlg(t, over, where) {
  const o = t ? JSON.parse(JSON.stringify(t)) : { id: uid(), text: where === 'end' ? 'The End' : 'My movie', sub: '', font: 'sans-serif', size: over ? 38 : 56, bold: true, fg: '#ffffff', bg: '#12395c', anim: where === 'end' ? 'scroll' : 'fade', pos: 'bottom', ...(over ? { start: Math.min(T, Math.max(0, total() - 1)), dur: 4 } : { type: 'title', in: 0, out: where === 'end' ? 6 : 4, fx: [] }) };
  const op = (l, v) => l.map(([k, n]) => `<option value="${esc(k)}" ${k === v ? 'selected' : ''}>${n}</option>`).join('');
  modal(t ? 'Edit title' : 'Add title', `<div class="tdl"><div><label class="fl"><span>Title</span><textarea id="t-text" rows="3">${esc(o.text)}</textarea></label><label class="fl"><span>Smaller text underneath</span><textarea id="t-sub" rows="3">${esc(o.sub)}</textarea></label>
   <div class="two"><label class="fl"><span>Font</span><select id="t-font">${op(FONTS, o.font)}</select></label><label class="fl"><span>Animation</span><select id="t-anim">${op(ANIMS, o.anim)}</select></label></div>
   <div class="two"><label class="fl"><span>Text color</span><input type="color" id="t-fg" value="${o.fg}"></label>${over ? `<label class="fl"><span>Position</span><select id="t-pos">${op([['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']], o.pos)}</select></label>` : `<label class="fl"><span>Background</span><input type="color" id="t-bg" value="${o.bg}"></label>`}</div>
   <label class="fl"><span>Text size</span><input type="range" id="t-size" min="18" max="140" value="${o.size}" style="width:100%"></label></div><canvas id="tc" width="${W0()}" height="${H0}"></canvas></div>`, CANCEL + `<button class="btn pri" id="ok">${t ? 'Apply' : 'Add title'}</button>`, done => {
    const read = () => { for (const k of ['text', 'sub', 'font', 'anim', 'fg', 'bg', 'pos', 'size']) { const e = $('#t-' + k); if (e) o[k] = k === 'size' ? +e.value : e.value; } }; dlg.oninput = read; $('#t-text').select(); const t0 = performance.now(), d = over ? o.dur : o.out - o.in, c = $('#tc');
    requestAnimationFrame(function f(n) { if (!c.isConnected || !dlg.open) return; const g = c.getContext('2d'); if (over) g.drawImage(bA, 0, 0); else { g.fillStyle = o.bg; g.fillRect(0, 0, c.width, c.height); } drawTitle(g, o, Math.max(0, n - t0) / 1000 % d, d, c.width, c.height, !over); requestAnimationFrame(f); });
    $('#ok').onclick = () => { read(); if (!o.text.trim() && !o.sub.trim()) return $('#t-text').focus(); done(1); toMovie(); edit(() => { if (t) Object.assign(t, o); else if (over) { P.titles.push(o); sel = { k: 'title', id: o.id }; mode = 'time'; } else { const i = where === 'start' ? 0 : where === 'end' ? P.clips.length : P.clips.findIndex(c => c.id === sel.id); P.clips.splice(i, 0, o); sel = { k: 'clip', id: o.id }; } }); if (!t && !over) seek(layout().find(l => l.c.id === o.id).s + 1); };
  });
}

/* ---------------- projects ---------------- */
async function okToLose() { return !dirty || !(P.clips.length || P.media.length) || await ask('Unsaved changes', 'Your changes to this project haven\'t been saved. Continue without saving?', 'Continue without saving'); }
async function load(proj, p, d = false) { stop(); setSolo(null); const n = { ...blank(), ...proj }; const paths = n.media.map(m => m.path), l = paths.length ? await api('/api/import', { paths }) : []; M = {}; l.forEach(m => M[m.id] = m); P = n; path = p; sel = null; T = 0; undoS = []; redoS = []; changed(); dirty = d; render(); const miss = l.filter(m => m.error); if (miss.length) oops('Some files are missing', 'These files were moved or deleted since the project was saved. Put them back, then open the project again:\n\n' + miss.map(m => m.path).join('\n')); }
async function openP() { if (!await okToLose()) return; const r = await files('Open project', 'project', 'open'); if (r?.length) try { await load(await api('/api/open', { path: r[0] }), r[0]); } catch (e) { oops('Couldn\'t open the project', e); } }
async function saveP(as) { let p = path, ow = !as && !!path; if (!p || as) { const r = await files('Save project', 'project', 'save', path ? path.split('/').pop() : 'My movie.homereel'); if (!r) return; p = r[0]; } try { let r = await api('/api/save', { path: p, project: P, overwrite: ow }); if (r.exists) { if (!await ask('Replace file?', `${r.exists.split('/').pop()} already exists. Replace it?`, 'Replace')) return; r = await api('/api/save', { path: p, project: P, overwrite: true }); } path = r.path; dirty = false; render(); autosave(); say('Project saved.'); } catch (e) { oops('Couldn\'t save the project', e); } }

/* ---------------- publish ---------------- */
let DEF = { videos: '' }, pubDir = null;
async function asset(canvas) { const b = await new Promise(r => canvas.toBlob(r, 'image/png')); return (await api('/api/asset', b, true)).id; }
let mail = false;
async function publish(name, dir, q) {
  if (!P.clips.length) return; const bad = P.clips.concat(P.music).find(c => c.media && (!M[c.media] || (M[c.media].error && !M[c.media].duration))); if (bad) return oops('Can\'t publish yet', 'A file used in this movie is missing: ' + nameOf(bad));
  if (!name) { const r = await modal('Publish movie', `<div style="width:420px"><label class="fl"><span>File name</span><input type="text" id="pn" value="${esc((path ? path.split('/').pop().replace(/\.homereel$/, '') : 'My movie') + '.mp4')}"></label><div class="fl"><span>Folder</span><div class="path"><input type="text" id="pd" value="${esc(pubDir || DEF.videos)}"><button class="btn" id="pb">Browse…</button></div></div><label class="fl"><span>Quality</span><select id="pq"><option value="1080">High definition, 1080p</option><option value="720" selected>High definition, 720p</option><option value="480">Smaller file, 480p</option></select></label><label class="fl"><span>Format</span><select id="pf"><option value=".mp4">MP4, plays almost everywhere</option><option value=".wmv">WMV, Windows Media</option><option value=".avi">AVI, older players</option></select></label></div>`, CANCEL + '<button class="btn pri" id="ok">Publish</button>', done => { const g = k => done([k, $('#pn').value.trim(), $('#pd').value.trim(), +$('#pq').value]); $('#pf').onchange = e => $('#pn').value = $('#pn').value.replace(/\.(mp4|wmv|avi)$/i, '') + e.target.value; if (mail) $('#pq').value = '480'; $('#pb').onclick = () => g('browse'); $('#ok').onclick = () => g('go'); }); if (!r) return; pubDir = r[2]; if (r[0] === 'browse') { const f = await files('Choose a folder', 'video', 'folder'); if (f) pubDir = f[0]; return publish(); } [, name, dir, q] = r; if (!name || /[\\/]/.test(name)) return oops('Check the file name', 'Type a file name without slashes.'); }
  const h = q, w = Math.round(h * (P.aspect === '16:9' ? 16 / 9 : 4 / 3) / 2) * 2, L = layout(), req = { out: dir.replace(/[\\/]$/, '') + '/' + name, width: w, height: h, clips: [], music: P.music.map(m => ({ ...m, volume: (m.vol ?? 1) * gain(1), afi: m.fi, afo: m.fo ?? true })), titles: [], assets: [] };
  say('Preparing…', 60000);
  try {
    for (const l of L) { const c = l.c, o = { kind: c.type, media: c.media, in: c.in, n: l.n, tn: l.tn, tr: c.tr?.id, fx: c.fx, speed: speed(c), rot: rotOf(c), volume: (c.vol ?? 1) * gain(-1), afi: c.afi, afo: c.afo };
      if (c.type === 'title') { Object.assign(o, { anim: c.anim, bg: c.bg }, await titleAssets(c, l.d, w, h, true, req)); }
      if (c.type === 'image') { const im = image(c.media); await im.decode(); const cv2 = mk(w, h), g = cv2.getContext('2d'); g.imageSmoothingQuality = 'high'; g.fillRect(0, 0, w, h); fit(g, im, im.naturalWidth, im.naturalHeight, w, h, rotOf(c)); o.asset = await asset(cv2); req.assets.push(o.asset); }
      req.clips.push(o); }
    for (const t of P.titles) req.titles.push({ start: t.start, dur: t.dur, anim: t.anim, ...await titleAssets(t, t.dur, w, h, false, req) });
    let r = await api('/api/export', req); if (r.exists) { if (!await ask('Replace file?', `${r.exists.split('/').pop()} already exists. Replace it?`, 'Replace')) return; await api('/api/export', { ...req, overwrite: true }); }
  } catch (e) { return oops('Couldn\'t publish', e); }
  say('', 1); let job = {};
  const timer = setInterval(async () => { try { job = await api('/api/job'); } catch (e) { job = { state: 'error', error: e.message }; } const b = $('#pp'); if (b) { b.value = job.progress || 0; $('#ps').textContent = `${job.step || ''} (${Math.round((job.progress || 0) * 100)}%)`; } if (job.state !== 'running') { clearInterval(timer); finish(); } }, 400);
  const finish = async () => { if (job.state === 'done') { const r = await modal('Your movie is ready', `<div style="max-width:440px;user-select:text;overflow-wrap:anywhere">${esc(job.out)}</div>`, '<button class="btn" data-x="email">Email</button><button class="btn" data-x="folder">Open folder</button><button class="btn" data-x="play">Play movie</button><button class="btn pri" data-x="">Close</button>'); if (r === 'email') api('/api/email', {}).catch(e => oops('Couldn\'t start an email', e)); else if (r) api('/api/reveal', { play: r === 'play' }); } else if (job.state === 'cancelled') { if (dlg.open) dlg.close(); say('Publishing cancelled.'); } else oops('Couldn\'t publish', job.error || 'Unknown problem'); };
  modal('Publishing', '<div style="width:400px"><progress id="pp" max="1" value="0"></progress><div id="ps" style="margin-top:8px">Starting</div></div>', '<button class="btn" id="pc">Cancel</button>', () => { $('#pc').onclick = () => api('/api/cancel', {}); dlg.oncancel = e => { if ($('#pp')) { e.preventDefault(); api('/api/cancel', {}); } }; });
}

/* ---------------- commands ---------------- */
const ACT = {
  import: () => importUI('media'), 'import-video': () => importUI('video'), 'import-image': () => importUI('image'), 'import-audio': () => importUI('audio'), undo: () => hist(undoS, redoS), redo: () => hist(redoS, undoS), auto: () => autoDlg(), publish: () => { mail = false; publish(); }, email: () => { mail = true; publish(); }, title: titleMenu,
  play, prev: () => { stop(); seek((solo ? solo.t : T) - 1 / FPS); }, next: () => { stop(); seek((solo ? solo.t : T) + 1 / FPS); }, split, mode: () => { mode = mode === 'story' ? 'time' : 'story'; render(); }, zin: () => { zoom = Math.min(300, zoom * 1.5); render(); }, zout: () => { zoom = Math.max(3, zoom / 1.5); render(); }, fromstart: () => { stop(); toMovie(); T = 0; seekAll(); play(); }
};
document.addEventListener('click', e => { const b = e.target.closest('button'); if (!b || b.closest('dialog')) return; const d = b.dataset; if (d.a) { b.blur(); ACT[d.a](); } else if (d.v) { view = d.v; $('#find').value = ''; render(); } else if (d.m) openMenu(d.m); else if (d.fxb) { select('clip', d.fxb); fxDlg(d.fxb); } else if (d.tbox) { P.clips.find(c => c.id === d.tbox)?.tr ? select('tr', d.tbox) : (view = 'tr', render(), say('Drag a transition into the box.')); } });
document.addEventListener('keydown', e => {
  if (dlg.open || (e.target.matches('input[type=text],textarea,select'))) return; const k = e.key.toLowerCase(); let f = null;
  if (e.ctrlKey || e.metaKey) f = { z: e.shiftKey ? ACT.redo : ACT.undo, y: ACT.redo, s: () => saveP(e.shiftKey), o: openP, p: () => publish(), i: ACT.import, t: ACT.mode, c: copy, x: cut, v: paste }[k];
  else f = { ' ': play, delete: removeSel, backspace: removeSel, m: split, arrowleft: ACT.prev, arrowright: ACT.next, home: () => seek(0), end: () => seek(1e9), escape: () => $('#pop').hidden = true }[k];
  if (f) { e.preventDefault(); f(); }
});
$('#seek').oninput = e => seek(e.target.value / 1000 * (solo ? M[solo.id].duration || 0 : total())); $('#seek').onchange = e => e.target.blur();
document.addEventListener('dragover', e => e.preventDefault());
document.addEventListener('drop', async e => { e.preventDefault(); const fs = [...e.dataTransfer.files]; if (!fs.length) return; const l = []; for (const f of fs) { say(`Importing ${f.name}…`, 600000); try { l.push(await api('/api/upload?name=' + encodeURIComponent(f.name), f, true)); } catch (x) { l.push({ id: uid(), name: f.name, error: x.message }); } } got(l); });
setInterval(() => api('/api/ping').catch(() => say('Home Movie Maker stopped responding. Your work is autosaved. Start it again to continue.', 60000)), 20000);
addEventListener('pagehide', () => navigator.sendBeacon('/api/autosave', JSON.stringify({ path, project: P, dirty, prefs })));
