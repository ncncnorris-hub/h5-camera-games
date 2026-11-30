// H5GameBridge adapter (spec v1), shared by every camera game.
// Uses the app's bridge when present; otherwise a browser mock.

const listeners = {};
const pending = new Map();
let seq = 0;

const iosHandler = () => window.webkit?.messageHandlers?.H5GameBridge || null;
const androidObj = () =>
  window.H5GameBridge && typeof window.H5GameBridge.postMessage === 'function' ? window.H5GameBridge : null;

export function transport() {
  return iosHandler() ? 'ios' : androidObj() ? 'android' : null;
}

function emit(event, data) {
  (listeners[event] || []).forEach((fn) => {
    try { fn(data || {}); } catch (e) { console.error(e); }
  });
}

function receive(msg) {
  if (typeof msg === 'string') {
    try { msg = JSON.parse(msg); } catch { return; }
  }
  if (!msg || typeof msg !== 'object') return;
  if (msg.event) return emit(msg.event, msg.data);
  const p = pending.get(String(msg.id));
  if (!p) return;
  pending.delete(String(msg.id));
  clearTimeout(p.timer);
  if (msg.ok) p.resolve(msg.result ?? {});
  else p.reject(bridgeError(msg.error?.code || 'IO_ERROR', msg.error?.message));
}
window.H5GameBridgeReceive = receive;
if (androidObj()) androidObj().onmessage = (e) => receive(e.data);

function bridgeError(code, message) {
  const e = new Error(message || code);
  e.code = code;
  return e;
}

export function call(method, params = {}, timeoutMs = 10000) {
  const t = transport();
  if (!t) return mock(method, params);
  const id = String(++seq);
  const body = JSON.stringify({ v: 1, id, method, params });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(bridgeError('TIMEOUT', `${method} timed out`));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    try {
      t === 'ios' ? iosHandler().postMessage(body) : androidObj().postMessage(body);
    } catch (e) {
      clearTimeout(timer);
      pending.delete(id);
      reject(bridgeError('IO_ERROR', e.message));
    }
  });
}

export function on(event, fn) {
  (listeners[event] = listeners[event] || []).push(fn);
}

/* ---------- file transfer ---------- */

const CHUNK_BYTES = 512 * 1024;

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

// Sends a file in fileChunk calls; returns the transferId for saveMedia/share.
export async function sendFile(blob) {
  const transferId = 't' + Date.now() + Math.random().toString(36).slice(2, 6);
  const total = Math.max(1, Math.ceil(blob.size / CHUNK_BYTES));
  for (let i = 0; i < total; i++) {
    const data = await blobToBase64(blob.slice(i * CHUNK_BYTES, (i + 1) * CHUNK_BYTES));
    await call('fileChunk', { transferId, index: i, total, data });
  }
  return transferId;
}

/* ---------- browser mock ---------- */

const mockFiles = new Map();

function mockBlob(transferId, mime) {
  const f = mockFiles.get(transferId);
  if (!f) return null;
  const parts = f.map((b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
  return new Blob(parts, { type: mime });
}

function readCssSafeArea() {
  const el = document.createElement('div');
  el.style.cssText =
    'position:fixed;visibility:hidden;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
  document.body.appendChild(el);
  const s = getComputedStyle(el);
  const r = {
    top: parseFloat(s.paddingTop) || 0, right: parseFloat(s.paddingRight) || 0,
    bottom: parseFloat(s.paddingBottom) || 0, left: parseFloat(s.paddingLeft) || 0,
  };
  el.remove();
  return r;
}

async function mock(method, p) {
  const ua = navigator.userAgent;
  switch (method) {
    case 'getEnv':
      return {
        appVersion: 'browser', platform: /iPhone|iPad/.test(ua) ? 'ios' : /Android/.test(ua) ? 'android' : 'web',
        osVersion: '', locale: navigator.language, safeArea: readCssSafeArea(), bridgeVersion: 0, mock: true,
      };
    case 'requestCamera':
      return { status: 'granted' };
    case 'fileChunk': {
      const f = mockFiles.get(p.transferId) || [];
      f[p.index] = p.data;
      mockFiles.set(p.transferId, f);
      return {};
    }
    case 'saveMedia': {
      const blob = mockBlob(p.transferId, p.mime);
      if (!blob) throw bridgeError('BAD_PARAMS', 'unknown transferId');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = p.fileName;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      return { saved: true };
    }
    case 'share': {
      const blob = mockBlob(p.transferId, p.mime);
      if (!blob) throw bridgeError('BAD_PARAMS', 'unknown transferId');
      const file = new File([blob], p.fileName, { type: p.mime });
      if (!navigator.canShare?.({ files: [file] })) throw bridgeError('NOT_SUPPORTED', 'Sharing is not available here');
      try {
        await navigator.share({ files: [file] });
        return { completed: true };
      } catch (e) {
        throw bridgeError(e.name === 'AbortError' ? 'CANCELLED' : 'IO_ERROR', e.message);
      }
    }
    case 'fileDiscard':
      mockFiles.delete(p.transferId);
      return {};
    case 'haptic':
      if (navigator.vibrate) { navigator.vibrate(p.style === 'success' ? [15, 60, 15] : 15); return {}; }
      throw bridgeError('NOT_SUPPORTED');
    case 'track':
      return {};
    case 'close':
      history.length > 1 ? history.back() : window.close();
      return {};
    default:
      throw bridgeError('NOT_SUPPORTED', method);
  }
}
