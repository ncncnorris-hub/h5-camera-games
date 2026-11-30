import * as Bridge from '../../shell/bridge.js';
import { Camera, classifyCameraError } from '../../shell/camera.js';
import { unlockAudio, beep, startMusic } from '../../shell/audio.js';
import { pickMime, startRecording, extensionFor } from '../../shell/recorder.js';
import { ScanEngine, demoSource } from './scan.js';

const HOLD_MS = 800;
const LOW_FPS = 24;
const params = new URLSearchParams(location.search);
const DEMO = params.has('demo');
const DEBUG = params.has('debug');

const $ = (id) => document.getElementById(id);
const app = $('app');
const frame = $('frame');
const view = $('view');
const clipEl = $('clip');
const stillEl = $('still');
const camera = new Camera($('cam'));
const engine = new ScanEngine(view);
const demo = DEMO ? demoSource() : null;

const ICON = {
  down: '<svg viewBox="0 0 24 24"><path d="M12 4v16M6 14l6 6 6-6"/></svg>',
  right: '<svg viewBox="0 0 24 24"><path d="M4 12h16M14 6l6 6-6 6"/></svg>',
  sweep: '<svg viewBox="0 0 24 24"><path d="M4 9h16" stroke="#40e0d0"/><rect x="4" y="4" width="16" height="16" rx="3"/></svg>',
  timer: '<svg viewBox="0 0 24 24"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6"/></svg>',
};

/* ---------- settings ---------- */

const settings = { dir: 'down', sweep: 5, timer: 3 };
try { Object.assign(settings, JSON.parse(localStorage.getItem('tws.settings') || '{}')); } catch {}
const saveSettings = () => { try { localStorage.setItem('tws.settings', JSON.stringify(settings)); } catch {} };

function renderChips() {
  $('btnDir').innerHTML = ICON[settings.dir];
  $('btnSpeed').innerHTML = `${ICON.sweep}<span>${settings.sweep}s</span>`;
  $('btnTimer').innerHTML = `${ICON.timer}<span>${settings.timer}s</span>`;
}

/* ---------- state ---------- */

let state = 'boot';
let session = 0; // bumped whenever a flow is abandoned
let errorKind = null;
let result = null;
let paused = false;
let busy = false;
let lowRes = false;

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

/* ---------- camera ---------- */

function cameraSource() {
  const v = camera.video;
  return { el: v, mirrored: camera.mirrored, width: () => v.videoWidth, height: () => v.videoHeight };
}

async function openCamera(facing = camera.facing) {
  const my = ++session;
  engine.clearScan();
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
  } catch (e) {
    if (my !== session) return;
    console.warn('camera failed', e);
    showError(classifyCameraError(e));
  }
}

function stopPreview() {
  camera.stop();
  engine.detach();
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

/* ---------- run: countdown → scan → result ---------- */

function showCount(n) {
  const el = $('countdown');
  el.textContent = String(n);
  el.classList.remove('tick');
  void el.offsetWidth;
  el.classList.add('tick');
}

const canvasToJpeg = (canvas) => new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.9));

async function startRun() {
  if (state !== 'camera') return;
  unlockAudio();
  const my = ++session;
  setState('countdown');

  for (let n = settings.timer; n > 0; n--) {
    showCount(n);
    beep(880);
    await sleep(1000);
    if (my !== session) return;
  }

  lowRes = engine.fps() < LOW_FPS;
  engine.setResolution(lowRes ? 540 : 720, lowRes ? 960 : 1280);
  beep(1320, 0.18);
  setState('scanning');

  const music = startMusic(settings.sweep + 3);
  const mime = pickMime();
  let rec = null;
  try { if (mime) rec = startRecording(view, music?.track, mime); } catch (e) { console.warn('recording failed', e); }
  haptic('light');

  const completed = await engine.startScan(settings.dir, settings.sweep);
  if (completed && my === session) await sleep(HOLD_MS);
  if (!completed || my !== session) {
    rec?.cancel();
    music?.stop();
    return;
  }

  const [videoBlob, stillBlob] = await Promise.all([
    rec ? rec.stop().catch(() => null) : null,
    canvasToJpeg(engine.frozen),
  ]);
  music?.stop();
  if (my !== session) return;
  haptic('success');
  showResult(videoBlob, stillBlob, mime);
}

function cancelRun() {
  session++;
  engine.cancelScan();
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

function retry() {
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
    const fileName = `timewarpscan-${stamp()}.${item.kind === 'image' ? 'jpg' : extensionFor(mime)}`;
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
  for (const id of ['btnSave', 'btnShare', 'btnRetry']) $(id).disabled = !enabled;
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
  if (state === 'countdown' || state === 'scanning') cancelRun();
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
  if (state === 'countdown' || state === 'scanning') cancelRun();
  else if (state === 'result') retry();
  else close();
});
document.addEventListener('visibilitychange', () => {
  document.visibilityState === 'hidden' ? onPause() : onResume();
});

/* ---------- controls ---------- */

$('btnStart').onclick = startRun;
$('btnCancel').onclick = cancelRun;
$('btnClose').onclick = () => {
  if (state === 'result') leaveResult();
  close();
};
$('btnFlip').onclick = () => {
  if (state === 'camera' && !DEMO) openCamera(camera.facing === 'user' ? 'environment' : 'user');
};
$('btnDir').onclick = () => { settings.dir = settings.dir === 'down' ? 'right' : 'down'; saveSettings(); renderChips(); };
$('btnSpeed').onclick = () => { settings.sweep = settings.sweep === 5 ? 8 : 5; saveSettings(); renderChips(); };
$('btnTimer').onclick = () => { settings.timer = settings.timer === 3 ? 10 : 3; saveSettings(); renderChips(); };
$('btnRetry').onclick = retry;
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
openCamera('user');
