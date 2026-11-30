import * as Bridge from '../../shell/bridge.js';
import { Camera, classifyCameraError } from '../../shell/camera.js';
import { unlockAudio } from '../../shell/audio.js';
import { pickMime, startRecording, extensionFor } from '../../shell/recorder.js';
import { loadDeck } from './deck.js';
import { buildFaces } from './card.js';
import { Me5Engine, demoSource } from './effect.js';

const MAX_SECONDS = 30;
const LOW_FPS = 24;
const params = new URLSearchParams(location.search);
const DEMO = params.has('demo');
const DEBUG = params.has('debug');
const NO_MIC = params.get('mic') === '0' || DEMO;
const DEFAULT_DECK = params.get('deck') === 'default';

const $ = (id) => document.getElementById(id);
const app = $('app');
const frame = $('frame');
const view = $('view');
const clipEl = $('clip');
const stillEl = $('still');
const camera = new Camera($('cam'));
const engine = new Me5Engine(view);
const demo = DEMO ? demoSource() : null;

const ICON = {
  timer: '<svg viewBox="0 0 24 24"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6"/></svg>',
};

/* ---------- settings ---------- */

const TIMERS = [0, 3, 10];
const settings = { timer: 0 };
try { Object.assign(settings, JSON.parse(localStorage.getItem('me5.settings') || '{}')); } catch {}
const saveSettings = () => { try { localStorage.setItem('me5.settings', JSON.stringify(settings)); } catch {} };

function renderChips() {
  $('btnTimer').innerHTML = settings.timer ? `${ICON.timer}<span>${settings.timer}s</span>` : ICON.timer;
  $('btnTimer').classList.toggle('off', !settings.timer);
}

/* ---------- state ---------- */

let state = 'boot';
let session = 0; // bumped whenever a flow is abandoned
let errorKind = null;
let result = null;
let run = null; // { rec, audio, mime, landed, startedAt, timer }
let paused = false;
let busy = false;
let lowRes = false;
let mic = null;
let deckInfo = { cards: 0, missing: 0, local: false };

function setState(s) {
  state = s;
  app.dataset.state = s;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const haptic = (style) => Bridge.call('haptic', { style }).catch(() => {});

/* ---------- layout ---------- */

function layout() {
  const W = window.innerWidth, H = window.innerHeight;
  let w = W, h = (W * 16) / 9;
  if (h > H) { h = H; w = (H * 9) / 16; }
  frame.style.width = `${w}px`;
  frame.style.height = `${h}px`;
}

function applySafeArea(sa) {
  if (!sa) return;
  for (const side of ['top', 'right', 'bottom', 'left']) {
    if (typeof sa[side] === 'number') app.style.setProperty(`--app-sa-${side}`, `${sa[side]}px`);
  }
}

/* ---------- deck ---------- */

async function prepareDeck() {
  let deck;
  try {
    deck = await loadDeck({ local: !DEFAULT_DECK });
  } catch (e) {
    console.warn('deck failed', e);
    deck = { title: 'ME AFTER 5 YEARS', cover: '5\nYEARS\nlater', cards: [] };
  }
  const art = await buildFaces(deck);
  engine.setDeck(deck, art);
  deckInfo = { cards: deck.cards.length, missing: art.missing, local: !DEFAULT_DECK && !!localStorage.getItem('me5.deck') };
}

/* ---------- camera + mic ---------- */

function cameraSource() {
  const v = camera.video;
  return { el: v, mirrored: camera.mirrored, width: () => v.videoWidth, height: () => v.videoHeight };
}

async function openCamera(facing = camera.facing) {
  const my = ++session;
  engine.resetRoll();
  if (DEMO) {
    engine.attach(demo);
    setState('camera');
    return;
  }
  try {
    const perm = await Bridge.call('requestCamera', {}, 60000).catch(() => ({ status: 'granted' }));
    if (my !== session) return;
    if (perm.status !== 'granted') return showError('denied');
    await camera.start(facing);
    if (my !== session) return;
    engine.attach(cameraSource());
    setState('camera');
    openMic();
  } catch (e) {
    if (my !== session) return;
    console.warn('camera failed', e);
    showError(classifyCameraError(e));
  }
}

// Best effort: without a microphone the video records the card sounds only.
async function openMic() {
  if (NO_MIC || mic) return;
  try {
    mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch (e) {
    console.warn('mic unavailable', e);
  }
}

function closeMic() {
  mic?.getTracks().forEach((t) => t.stop());
  mic = null;
}

function stopPreview() {
  camera.stop();
  closeMic();
  engine.detach();
}

/* ---------- audio: card ticks to speaker + recording, mic to recording only ---------- */

function startAudio() {
  const ctx = unlockAudio();
  if (!ctx) return null;
  const out = ctx.createGain();
  out.gain.value = 0.25;
  out.connect(ctx.destination);
  const dest = ctx.createMediaStreamDestination ? ctx.createMediaStreamDestination() : null;
  if (dest) out.connect(dest);
  let micNode = null;
  if (dest && mic) {
    micNode = ctx.createMediaStreamSource(mic);
    micNode.connect(dest);
  }
  const blip = (freq, dur, type = 'square', vol = 0.5) => {
    const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + dur + 0.02);
  };
  return {
    track: dest ? dest.stream.getAudioTracks()[0] : null,
    tick: () => blip(1400, 0.03, 'square', 0.25),
    land: () => { blip(660, 0.25, 'triangle', 0.8); blip(990, 0.35, 'triangle', 0.5); },
    stop() {
      micNode?.disconnect();
      out.disconnect();
    },
  };
}

/* ---------- errors ---------- */

const ERRORS = {
  denied: { text: 'Camera access is off', action: 'Open settings', run: () => Bridge.call('openSettings').catch(() => {}) },
  busy: { text: 'Another app is using the camera', action: 'Retry', run: () => openCamera() },
  unsupported: { text: 'The camera isn’t available here', action: 'Close', run: () => close() },
};

function showError(kind) {
  errorKind = kind;
  stopPreview();
  const e = ERRORS[kind] || ERRORS.unsupported;
  $('errText').textContent = e.text;
  $('errAction').textContent = e.action;
  setState('error');
}

/* ---------- run: countdown → record + roll → stop → result ---------- */

function showCount(n) {
  const el = $('countdown');
  el.textContent = String(n);
  el.classList.remove('tick');
  void el.offsetWidth;
  el.classList.add('tick');
}

const canvasToJpeg = (canvas) => new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.9));
const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

async function startRun() {
  if (state !== 'camera' || !engine.deck?.cards.length) return;
  const ctx = unlockAudio();
  const my = ++session;

  if (settings.timer) {
    setState('countdown');
    $('btnStop').disabled = false;
    for (let n = settings.timer; n > 0; n--) {
      showCount(n);
      if (ctx) quickBeep(ctx);
      await sleep(1000);
      if (my !== session) return;
    }
  }

  lowRes = engine.fps() < LOW_FPS;
  engine.setResolution(lowRes ? 540 : 720, lowRes ? 960 : 1280);
  const audio = startAudio();
  const mime = pickMime();
  let rec = null;
  try { if (mime) rec = startRecording(view, audio?.track, mime); } catch (e) { console.warn('recording failed', e); }

  run = { rec, audio, mime, landed: false, still: null, startedAt: performance.now(), timer: 0 };
  setState('recording');
  $('btnStop').disabled = true;
  $('elapsed').textContent = fmt(0);
  haptic('light');

  engine.startRoll({
    onFace: () => audio?.tick(),
    onLand: async () => {
      if (my !== session || !run) return;
      run.landed = true;
      audio?.land();
      haptic('success');
      $('btnStop').disabled = false;
      await sleep(300);
      if (my === session && run) run.still = await canvasToJpeg(view);
    },
  });

  run.timer = setInterval(() => {
    if (my !== session || !run) return;
    const s = (performance.now() - run.startedAt) / 1000;
    $('elapsed').textContent = fmt(s);
    if (s >= MAX_SECONDS) stopRun();
  }, 250);
}

function quickBeep(ctx) {
  const t = ctx.currentTime;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.value = 880;
  g.gain.setValueAtTime(0.2, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
  o.connect(g).connect(ctx.destination);
  o.start(t);
  o.stop(t + 0.14);
}

function endRun() {
  if (!run) return null;
  clearInterval(run.timer);
  const r = run;
  run = null;
  return r;
}

async function stopRun() {
  if (state !== 'recording' || !run?.landed) return;
  const my = session;
  const r = endRun();
  const [videoBlob, stillBlob] = await Promise.all([
    r.rec ? r.rec.stop().catch(() => null) : null,
    r.still || canvasToJpeg(view),
  ]);
  r.audio?.stop();
  if (my !== session) return;
  showResult(videoBlob, stillBlob, r.mime);
}

function cancelRun() {
  session++;
  const r = endRun();
  r?.rec?.cancel();
  r?.audio?.stop();
  engine.resetRoll();
  setState('camera');
}

/* ---------- result ---------- */

function showResult(videoBlob, stillBlob, mime) {
  stopPreview();
  result = {
    video: videoBlob?.size ? { blob: videoBlob, mime: videoBlob.type || mime } : null,
    still: stillBlob,
    urls: [],
    transfers: {},
  };
  stillEl.src = track(URL.createObjectURL(stillBlob));
  if (result.video) {
    clipEl.src = track(URL.createObjectURL(videoBlob));
    clipEl.style.visibility = 'visible';
    clipEl.muted = false;
    clipEl.play().catch(() => { clipEl.muted = true; clipEl.play().catch(() => {}); });
  } else {
    stillEl.style.visibility = 'visible';
  }
  setState('result');
}

function track(url) {
  result.urls.push(url);
  return url;
}

clipEl.addEventListener('error', () => {
  if (state !== 'result' || !result) return;
  result.video = null; // unplayable here: fall back to the still
  clipEl.style.visibility = 'hidden';
  stillEl.style.visibility = 'visible';
});

function leaveResult() {
  if (!result) return;
  clipEl.pause();
  clipEl.removeAttribute('src');
  clipEl.load();
  clipEl.style.visibility = stillEl.style.visibility = 'hidden';
  result.urls.forEach((u) => URL.revokeObjectURL(u));
  Object.values(result.transfers).forEach((transferId) => Bridge.call('fileDiscard', { transferId }).catch(() => {}));
  result = null;
}

function again() {
  leaveResult();
  openCamera();
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function exportError(e, method) {
  if (e.code === 'PERMISSION_DENIED') return 'Photos access is off';
  if (e.code === 'NOT_SUPPORTED') return 'Not available in this app version';
  return method === 'share' ? 'Couldn’t share. Try again.' : 'Couldn’t save. Try again.';
}

async function exportResult(method) {
  if (!result || busy) return;
  const item = result.video
    ? { kind: 'video', blob: result.video.blob, mime: result.video.mime }
    : { kind: 'image', blob: result.still, mime: 'image/jpeg' };
  busy = true;
  setResultButtons(false);
  try {
    let transferId = result.transfers[item.kind];
    if (!transferId) {
      transferId = await Bridge.sendFile(item.blob);
      if (!result) return;
      result.transfers[item.kind] = transferId;
    }
    const mime = item.mime.split(';')[0];
    const fileName = `me5years-${stamp()}.${item.kind === 'image' ? 'jpg' : extensionFor(mime)}`;
    await Bridge.call(method, { transferId, kind: item.kind, mime, fileName }, 60000);
    if (method === 'saveMedia') toast('Saved');
  } catch (e) {
    if (e.code !== 'CANCELLED') toast(exportError(e, method));
  } finally {
    busy = false;
    setResultButtons(true);
  }
}

function setResultButtons(enabled) {
  for (const id of ['btnSave', 'btnShare', 'btnAgain']) $(id).disabled = !enabled;
}

let toastTimer = 0;
function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

/* ---------- lifecycle ---------- */

function close() {
  Bridge.call('close').catch(() => {});
}

function onPause() {
  if (paused) return;
  paused = true;
  if (state === 'countdown' || state === 'recording') cancelRun();
  session++;
  stopPreview();
  if (state === 'result') clipEl.pause();
}

function onResume() {
  if (!paused) return;
  paused = false;
  if (state === 'result') {
    if (result?.video) clipEl.play().catch(() => {});
    return;
  }
  if (state === 'camera' || state === 'boot' || (state === 'error' && errorKind !== 'unsupported')) openCamera();
}

Bridge.on('pause', onPause);
Bridge.on('resume', onResume);
Bridge.on('back', () => {
  if (state === 'countdown') cancelRun();
  else if (state === 'recording') run?.landed ? stopRun() : cancelRun();
  else if (state === 'result') again();
  else close();
});
document.addEventListener('visibilitychange', () => {
  document.visibilityState === 'hidden' ? onPause() : onResume();
});

/* ---------- controls ---------- */

$('btnRecord').onclick = startRun;
$('btnStop').onclick = () => (state === 'countdown' ? cancelRun() : stopRun());
$('btnClose').onclick = () => {
  if (state === 'result') leaveResult();
  close();
};
$('btnFlip').onclick = () => {
  if (state === 'camera' && !DEMO) openCamera(camera.facing === 'user' ? 'environment' : 'user');
};
$('btnTimer').onclick = () => {
  settings.timer = TIMERS[(TIMERS.indexOf(settings.timer) + 1) % TIMERS.length];
  saveSettings();
  renderChips();
};
$('btnAgain').onclick = again;
$('btnSave').onclick = () => exportResult('saveMedia');
$('btnShare').onclick = () => exportResult('share');
$('errAction').onclick = () => ERRORS[errorKind]?.run();

/* ---------- debug overlay (?debug=1) ---------- */

if (DEBUG) {
  app.classList.add('debug');
  setInterval(() => {
    $('debug').textContent = [
      `state   ${state}`,
      `fps     ${engine.fps()}`,
      `canvas  ${view.width}×${view.height}${lowRes ? ' (low)' : ''}`,
      `camera  ${DEMO ? 'demo' : camera.active ? `${camera.facing} ${camera.video.videoWidth}×${camera.video.videoHeight}` : 'off'}`,
      `mic     ${mic ? 'on' : 'off'}`,
      `deck    ${deckInfo.cards} cards${deckInfo.missing ? `, ${deckInfo.missing} placeholder` : ''}${deckInfo.local ? ', local edit' : ''}`,
      `record  ${pickMime() || 'unsupported'}`,
      `bridge  ${Bridge.transport() || 'mock'}`,
    ].join('\n');
  }, 500);
}

/* ---------- boot ---------- */

if (DEMO) $('btnFlip').style.visibility = 'hidden';
renderChips();
layout();
window.addEventListener('resize', layout);
Bridge.call('getEnv').then((env) => applySafeArea(env.safeArea)).catch(() => {});
prepareDeck().then(() => openCamera('user'));
