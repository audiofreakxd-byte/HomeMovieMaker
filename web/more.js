/* menus, clipboard, recording, scenes, auto movie, snapshots, audio levels */
'use strict';
let clipb = null;
const clone = o => JSON.parse(JSON.stringify(o));
function copy() { const it = findSel(); if (!it || !['clip', 'music', 'title'].includes(sel.k)) return say('Select a clip, sound or title first.'); clipb = { k: sel.k, o: clone(it) }; say('Copied.'); }
function cut() { copy(); if (clipb && findSel() && sel.k === clipb.k && sel.id === clipb.o.id) removeSel(); }
function paste() {
  if (!clipb) return say('Nothing to paste yet.'); toMovie();
  edit(() => { const n = clone(clipb.o); n.id = uid(); if (n.media && !P.media.some(m => m.id === n.media) && M[n.media]) P.media.push({ id: n.media, path: M[n.media].path });
    if (clipb.k === 'clip') { delete n.tr; const i = sel?.k === 'clip' ? P.clips.findIndex(c => c.id === sel.id) + 1 : P.clips.length; P.clips.splice(i, 0, n); } else { n.start = T; (clipb.k === 'music' ? P.music : P.titles).push(n); } sel = { k: clipb.k, id: n.id }; });
}
function clipMenu(it) {
  const m = [['Cut', cut, 'Ctrl+X'], ['Copy', copy, 'Ctrl+C'], ['Duplicate', () => { copy(); paste(); }], null, ['Effects…', () => fxDlg(it.id)], ['Split at playhead', split, 'M']];
  if (it.type === 'video') { m.push(['Split into scenes', () => scenes(null, it.id)]); if (M[it.media]?.audio) m.push(null, ['Volume…', () => volDlg(it)], [it.vol === 0 ? 'Unmute' : 'Mute', () => edit(() => it.vol = it.vol === 0 ? 1 : 0)], [(it.afi ? '✓ ' : '') + 'Fade sound in', () => edit(() => it.afi = !it.afi)], [(it.afo ? '✓ ' : '') + 'Fade sound out', () => edit(() => it.afo = !it.afo)], ['Separate the sound', () => detach(it), '', speed(it) !== 1 || it.vol === 0]); }
  if (it.type === 'title') m.push(['Edit title…', () => titleDlg(it, false)]);
  if (it.type !== 'video') m.push(['Length…', () => lenDlg(it)]); return m;
}
function detach(it) { edit(() => { const l = layout().find(l => l.c === it), n = { id: uid(), media: it.media, start: l.s, in: it.in, out: it.out, vol: it.vol ?? 1, fi: !!it.afi, fo: !!it.afo }; it.vol = 0; P.music.push(n); sel = { k: 'music', id: n.id }; }); mode = 'time'; render(); say('The sound is now its own item you can move and trim.'); }

/* scenes: from an imported file (mid) or from a clip already in the movie (cid) */
async function scenes(mid, cid) {
  const c0 = cid && P.clips.find(c => c.id === cid), id = mid || c0.media; if (!usable(id)) return; say('Looking for scene changes…', 600000); let ts;
  try { ts = await api('/api/scenes', { id }); } catch (e) { say('', 1); return oops('Couldn\'t find scenes', e); }
  const base = c0 ? P.clips.find(c => c.id === cid) : newClip(id); if (!base) return; const cuts = [base.in]; for (const t of ts) if (t - cuts[cuts.length - 1] >= .5 && base.out - t >= .5) cuts.push(t); cuts.push(base.out);
  if (cuts.length < 3) return say('No scene changes were found in this clip.');
  toMovie(); edit(() => { const parts = cuts.slice(0, -1).map((a, i) => { const n = clone(base); n.id = uid(); n.in = a; n.out = cuts[i + 1]; if (i) { delete n.tr; n.fx = n.fx.filter(f => !/^in(black|white)$/.test(f)); delete n.afi; } if (i < cuts.length - 2) { n.fx = n.fx.filter(f => !f.startsWith('out')); delete n.afo; } return n; }); if (c0) P.clips.splice(P.clips.findIndex(c => c.id === cid), 1, ...parts); else P.clips.push(...parts); });
  say(`Split into ${cuts.length - 1} scenes.`);
}

/* auto movie */
const STYLES = { fade: ['Gentle fades', ['fade', 'fadeblack'], [], 12, 5], show: ['Slideshow', ['slidel', 'slideu', 'fade', 'boxc'], [], 10, 4], flip: ['Shapes and wipes', ['circle', 'star', 'wiper', 'heart', 'checker', 'diamond', 'splith'], [], 10, 4], fast: ['Highlights, fast cuts', [null, 'pixel', null, 'wipel'], ['contrast'], 4, 2], old: ['Old movie', ['fadeblack', 'iris', 'fade'], ['film2'], 12, 5], dream: ['Dream', ['dissolve', 'clouds', 'fadewhite'], ['glow'], 12, 6] };
async function autoDlg() {
  const r = await modal('Auto movie', `<div style="width:360px"><label class="fl"><span>Style</span><select id="as">${Object.entries(STYLES).map(([k, s]) => `<option value="${k}">${s[0]}</option>`).join('')}</select></label><label class="fl"><span>Title at the beginning (optional)</span><input type="text" id="at"></label><div style="color:#4c636f">Uses all your imported videos and pictures, plus your first music file.${P.clips.length ? ' This replaces what\'s in your movie now, but you can undo it.' : ''}</div></div>`, CANCEL + '<button class="btn pri" id="ok">Make movie</button>', done => $('#ok').onclick = () => done([$('#as').value, $('#at').value.trim()])); if (r) autoMovie(...r);
}
function autoMovie(k, title) {
  const [, trs, fx, vmax, pic] = STYLES[k], ok = P.media.filter(m => M[m.id] && !M[m.id].error), mus = ok.find(m => M[m.id].kind === 'audio'); toMovie();
  edit(() => { P.titles = []; P.clips = ok.filter(m => M[m.id].kind !== 'audio').map((m, i) => { const c = newClip(m.id); if (c.type === 'video') { const len = Math.min(vmax, c.out); c.in = (c.out - len) * (k === 'fast' ? .4 : 0); c.out = c.in + len; } else { c.out = pic; c.fx.push(i % 2 ? 'zoomout' : 'zoomin'); } c.fx.push(...fx); return c; });
    if (title) P.clips.unshift({ id: uid(), type: 'title', text: title, sub: '', font: 'sans-serif', size: 60, bold: true, fg: '#ffffff', bg: k === 'old' ? '#000000' : '#12395c', anim: k === 'fast' ? 'shrink' : 'fade', pos: 'middle', in: 0, out: 4, fx: [] });
    P.clips.forEach((c, i) => { const t = trs[i % trs.length]; if (i && t) c.tr = { id: t, d: k === 'fast' ? .5 : 1.5 }; }); if (P.clips.length) { P.clips[0].fx.push('inblack'); P.clips[P.clips.length - 1].fx.push('outblack'); }
    P.music = mus ? [{ id: uid(), media: mus.id, start: 0, in: 0, out: Math.min(M[mus.id].duration, total()), vol: 1, fo: true }] : []; if (mus) P.bal = .4; });
  T = 0; seekAll(); say('Movie made. Press Undo to go back.');
}

/* snapshot */
async function snapshot() {
  if (solo ? M[solo.id]?.kind === 'audio' : !P.clips.length) return say('There\'s no picture in the preview to save.'); stop(); const h = 1080, w = Math.round(h * W0() / H0), c = mk(w, h), g = c.getContext('2d'); g.fillRect(0, 0, w, h);
  if (solo) { const m = M[solo.id], s = m.kind === 'image' ? image(m.id) : vids.solo; fit(g, s, s.naturalWidth || s.videoWidth, s.naturalHeight || s.videoHeight, w, h); }
  else { const L = layout(), i = active(L, T), a = L[i], b = L[i + 1], A = mk(w, h), B = mk(w, h); drawClip(a, T - a.s, A); if (b?.tn && T >= b.s) { drawClip(b, T - b.s, B); mix(g, A, B, b.c.tr.id, (T - b.s) / (b.tn / FPS), w, h); } else g.drawImage(A, 0, 0); for (const t of P.titles) if (T >= t.start && T <= t.start + t.dur) drawTitle(g, t, T - t.start, t.dur, w, h, false); }
  const blob = await new Promise(r => c.toBlob(r, 'image/png')), f = await files('Save snapshot', 'image', 'save', 'Snapshot.png'); if (!f) return; const put = o => api(`/api/snapshot?path=${encodeURIComponent(f[0])}${o}`, blob, true);
  try { let r = await put(''); if (r.exists) { if (!await ask('Replace file?', `${r.exists.split('/').pop()} already exists. Replace it?`, 'Replace')) return; r = await put('&overwrite=1'); } importPaths([r.path]); } catch (e) { oops('Couldn\'t save the picture', e); }
}

/* recording */
const micErr = (e, what) => oops(`Couldn't use the ${what}`, e.name === 'NotAllowedError' ? `Home Movie Maker wasn't allowed to use the ${what}. Start again and choose Allow when asked.` : e.name === 'NotFoundError' ? `No ${what} was found. Plug one in and try again.` : e);
const recType = l => l.find(t => MediaRecorder.isTypeSupported(t)) || '';
async function sendRec(chunks, type, what, name) { const b = new Blob(chunks, { type }); return api(`/api/upload?convert=${what}&name=${encodeURIComponent(name)}`, b, true); }
const stamp = () => { const d = new Date(), p = n => String(n).padStart(2, 0); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}`; };
async function narrate() {
  if (rec) return stopNar(); if (!P.clips.length) return say('Add a clip to the storyboard first.'); toMovie(); stop(); let st; try { st = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (e) { return micErr(e, 'microphone'); }
  if (T >= total() - .1) { T = 0; seekAll(); } const mr = new MediaRecorder(st, { mimeType: recType(['audio/webm;codecs=opus', 'audio/ogg;codecs=opus']) }), ch = []; mr.ondataavailable = e => ch.push(e.data);
  rec = { mr, st, start: T, hush: true, t0: 0 }; const me = rec; mr.onstop = async () => { st.getTracks().forEach(t => t.stop()); rec = null; $('#recbar').hidden = true; $('[data-a=narrate]').textContent = 'Narrate'; say('Saving narration…', 60000);
    try { const m = await sendRec(ch, mr.mimeType, 'audio', `Narration ${stamp()}.webm`); if (m.error) throw new Error(m.error); edit(() => { M[m.id] = m; P.media.push({ id: m.id, path: m.path }); const n = { id: uid(), media: m.id, nar: true, start: me.start, in: 0, out: m.duration, vol: 1, fo: false }; P.music.push(n); sel = { k: 'music', id: n.id }; }); mode = 'time'; T = me.start; render(); seekAll(); say('Narration added.'); } catch (e) { oops('Couldn\'t save the narration', e); } };
  mr.start(500); rec.t0 = performance.now(); $('#recbar').hidden = false; $('[data-a=narrate]').textContent = 'Stop narration'; play();
  const tick = setInterval(() => { if (rec !== me) return clearInterval(tick); $('#recbar').textContent = `● Recording ${fmt((performance.now() - me.t0) / 1000).slice(2, 7)}. Movie sound is off so it isn't recorded.`; if (!playing) stopNar(); }, 200);
}
function stopNar() { if (rec?.mr.state === 'recording') rec.mr.stop(); stop(); }
async function webcam() {
  let st; try { st = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: true }); } catch (e) { return micErr(e, 'webcam and microphone'); } let mr, ch = [], keep = false, res; const ended = new Promise(r => res = r);
  await modal('Record from webcam', '<video id="wv" autoplay muted playsinline style="width:560px;max-width:80vw;background:#000;display:block"></video><div id="wt" style="margin-top:8px">Ready to record</div>', CANCEL + '<button class="btn pri" id="ok">Start recording</button>', done => { $('#wv').srcObject = st; const t = { a: 0 }; $('#ok').onclick = () => { if (!mr) { mr = new MediaRecorder(st, { mimeType: recType(['video/webm;codecs=vp8,opus', 'video/webm']), videoBitsPerSecond: 8e6 }); mr.ondataavailable = e => ch.push(e.data); mr.onstop = () => res(); mr.start(500); t.a = performance.now(); $('#ok').textContent = 'Stop and save'; const i = setInterval(() => { if (!$('#wt') || mr.state !== 'recording') return clearInterval(i); $('#wt').textContent = '● Recording ' + fmt((performance.now() - t.a) / 1000).slice(2, 7); }, 200); } else { keep = true; done(1); } }; });
  if (mr?.state === 'recording') { mr.stop(); await ended; } st.getTracks().forEach(t => t.stop()); if (!keep) return; say('Saving recording…', 600000); try { got([await sendRec(ch, mr.mimeType, 'video', `Webcam ${stamp()}.webm`)]); } catch (e) { oops('Couldn\'t save the recording', e); }
}

/* audio levels and options */
const levels = () => modal('Audio levels', `<label class="fl" style="width:380px"><span style="display:flex;justify-content:space-between"><b>Sound in your clips</b><b>Music and narration</b></span><input type="range" id="bl" min="-100" max="100" value="${(P.bal || 0) * 100}" style="width:100%"></label><div style="color:#4c636f">Middle plays both at full volume. Slide toward one side to quieten the other.</div>`, '<button class="btn" id="mid">Center</button>' + CANCEL + '<button class="btn pri" id="ok">Apply</button>', done => { $('#mid').onclick = () => $('#bl').value = 0; $('#ok').onclick = () => { const v = $('#bl').value / 100; done(1); edit(() => P.bal = v); }; });
const options = () => modal('Options', `<div style="width:320px"><label class="fl"><span>New pictures last, in seconds</span><input type="text" id="o1" value="${P.pic || 5}"></label><label class="fl"><span>New transitions last, in seconds</span><input type="text" id="o2" value="${P.tdur || 1.5}"></label></div>`, CANCEL + '<button class="btn pri" id="ok">Apply</button>', done => $('#ok').onclick = () => { const a = parseFloat($('#o1').value), b = parseFloat($('#o2').value); if (!(a > 0) || !(b > 0)) return; done(1); edit(() => { P.pic = clamp(a, .5, 600); P.tdur = clamp(b, .2, 10); }); });
const keys = () => modal('Keyboard shortcuts', '<table style="border-spacing:14px 4px">' + [['Space', 'Play or pause'], ['Left / Right', 'Move one frame'], ['Home / End', 'Go to start or end'], ['M', 'Split the clip'], ['Delete', 'Remove what\'s selected'], ['Ctrl+X, C, V', 'Cut, copy, paste'], ['Ctrl+T', 'Storyboard or timeline'], ['Ctrl+I', 'Import media']].map(r => `<tr><td><b>${r[0]}</b></td><td>${r[1]}</td></tr>`).join('') + '</table>', '<button class="btn pri" data-x="">Close</button>');

/* look */
function applyPrefs() { document.body.classList.toggle('light', prefs.pale); const s = document.documentElement.style; s.setProperty('--tw', prefs.size + 'px'); s.setProperty('--side', prefs.side + '%'); s.setProperty('--cell', clamp(prefs.story - 62, 90, 260) + 'px'); $('#bottom').style.height = prefs[mode === 'time' ? 'time' : 'story'] + 'px'; }
const setPref = (k, v) => () => { prefs[k] = v; applyPrefs(); autosave(); };
/* menus */
const tick = (on, n) => (on ? '✓ ' : '') + n;
const MENUS = {
  File: () => [['New project', async () => { if (await okToLose()) { await load(blank(), null); autosave(); } }], ['Open project…', openP, 'Ctrl+O'], ['Save project', () => saveP(), 'Ctrl+S'], ['Save project as…', () => saveP(true)], null, ['Import media…', ACT.import, 'Ctrl+I'], ['Record from webcam…', webcam], null, ['Publish movie…', ACT.publish, 'Ctrl+P', !P.clips.length]],
  Edit: () => { const ok = sel && ['clip', 'music', 'title'].includes(sel.k); return [['Undo', ACT.undo, 'Ctrl+Z', !undoS.length], ['Redo', ACT.redo, 'Ctrl+Y', !redoS.length], null, ['Cut', cut, 'Ctrl+X', !ok], ['Copy', copy, 'Ctrl+C', !ok], ['Paste', paste, 'Ctrl+V', !clipb], ['Remove', removeSel, 'Del', !sel], null, ['Clear the whole movie', () => { toMovie(); edit(() => { P.clips = []; P.music = []; P.titles = []; }); }, '', !P.clips.length && !P.music.length && !P.titles.length]]; },
  View: () => [[tick(mode === 'story', 'Storyboard'), () => { mode = 'story'; render(); }, 'Ctrl+T'], [tick(mode === 'time', 'Timeline'), () => { mode = 'time'; render(); }], null, ...[['media', 'Imported media'], ['fx', 'Effects'], ['tr', 'Transitions']].map(([k, n]) => [tick(view === k, n), () => { view = k; render(); }]), null, ['Zoom timeline to fit', () => { mode = 'time'; zoom = clamp(($('#tl').clientWidth - 130) / Math.max(1, total()), 3, 300); render(); $('#tl').scrollLeft = 0; }, '', !P.clips.length], ['Full screen', () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()], null, [tick(prefs.pale, 'All light blue'), setPref('pale', true)], [tick(!prefs.pale, 'Classic'), setPref('pale', false)], ...[[106, 'Small pictures'], [150, 'Medium pictures'], [200, 'Large pictures']].map(([v, n]) => [tick(prefs.size === v, n), setPref('size', v)]), null, [tick(P.aspect === '16:9', 'Widescreen (16:9)'), () => edit(() => P.aspect = '16:9')], [tick(P.aspect === '4:3', 'Standard (4:3)'), () => edit(() => P.aspect = '4:3')]],
  Tools: () => [['Auto movie…', autoDlg, '', $('#bar [data-a=auto]').disabled], ['Titles and credits…', titleMenu], ['Narrate', narrate, '', !P.clips.length], ['Audio levels…', levels], ['Save snapshot…', snapshot], null, ['Options…', options]],
  Clip: () => sel?.k === 'clip' && findSel() ? clipMenu(findSel()) : [['Select a clip first', () => {}, '', true]],
  Play: () => [[playing ? 'Pause' : 'Play', play, 'Space'], ['Play from start', ACT.fromstart], ['Back one frame', ACT.prev, 'Left'], ['Forward one frame', ACT.next, 'Right'], ['Go to start', () => seek(0), 'Home'], ['Go to end', () => seek(1e9), 'End']],
  Help: () => [['Keyboard shortcuts', keys], ['About Home Movie Maker', () => modal('About Home Movie Maker', `Home Movie Maker ${esc(DEF.version || '')}<br>A simple movie editor. Everything stays on your computer.`, '<button class="btn pri" data-x="">Close</button>')]]
};
function openMenu(n) { const b = $(`[data-m=${n}]`), r = b.getBoundingClientRect(); popup(MENUS[n](), r.left, r.bottom); menuOpen = n; }
let menuOpen = null; $('#menus').onpointerover = e => { const n = e.target.dataset.m; if (n && !$('#pop').hidden && menuOpen && n !== menuOpen) openMenu(n); };
document.addEventListener('contextmenu', () => menuOpen = null, true);
Object.assign(ACT, { narrate, webcam, snapshot, levels });
$('#pick').onchange = e => { view = e.target.value; $('#find').value = ''; e.target.blur(); render(); }; $('#find').oninput = () => { renderGrid(); paintThumbs(); };

(async () => { TR = await api('/transitions.json'); TR.forEach(t => TRm[t.id] = t); DEF = await api('/api/defaults'); history.replaceState(null, '', '/'); const a = await api('/api/autosave').catch(() => null); Object.assign(prefs, a?.prefs || {}); applyPrefs(); render(); if (a?.project?.media?.length || a?.project?.clips?.length) { await load(a.project, a.path, a.dirty); say('Picked up where you left off. Use File > New project to start fresh.', 8000); } window.ready = true; })();
