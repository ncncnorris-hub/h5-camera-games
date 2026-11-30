// Card rendering and the roll timeline, matched to the trend's reference clips.
// Everything is drawn on a canvas so the recorder captures it.

import { pickWeighted, loadImage } from './deck.js';

// Layout on the 720×1280 output canvas (scaled for other sizes).
export const BASE_W = 720;
const TITLE_Y = 92;
const TITLE_SIZE = 58;
const CARD_SIZE = 296;
const CARD_TOP = 166;

// Roll timeline, in seconds from the start of recording.
export const T = {
  coverHold: 0.3, // "5 YEARS later" sits still
  edgeOn: 2.0, // cover has turned edge-on; faces start changing
  faceUp: 3.0, // card faces the camera again, still flickering
  land: 4.0, // result locks in
  faceEvery: 0.1,
};
const REEL_LENGTH = Math.round((T.land - T.edgeOn) / T.faceEvery);

const RED = '#e8384f';
const FONT_ROUND = '"SF Pro Rounded", ui-rounded, "Nunito", "Arial Rounded MT Bold", system-ui, -apple-system, sans-serif';
const FONT_TITLE = 'system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif';

/* ---------- faces ---------- */

function frameAndClip(c, S) {
  const b = Math.round(S * 0.012);
  c.fillStyle = RED;
  c.fillRect(0, 0, S, S);
  c.fillStyle = '#fff';
  c.fillRect(b, b, S - 2 * b, S - 2 * b);
  const inset = b * 2;
  return { x: inset, y: inset, s: S - 2 * inset };
}

function fitFont(c, text, weight, family, maxSize, maxWidth) {
  let size = maxSize;
  c.font = `${weight} ${size}px ${family}`;
  const w = c.measureText(text).width;
  if (w > maxWidth) {
    size = Math.floor((size * maxWidth) / w);
    c.font = `${weight} ${size}px ${family}`;
  }
  return size;
}

function outlinedText(c, text, x, y, size) {
  c.lineJoin = 'round';
  c.lineWidth = Math.max(3, size * 0.16);
  c.strokeStyle = '#000';
  c.fillStyle = '#fff';
  c.strokeText(text, x, y);
  c.fillText(text, x, y);
}

function hue(id) {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}

function drawPlaceholder(c, card, r) {
  const g = c.createLinearGradient(r.x, r.y, r.x + r.s, r.y + r.s);
  const h = hue(card.id);
  g.addColorStop(0, `hsl(${h} 12% 34%)`);
  g.addColorStop(1, `hsl(${h} 18% 10%)`);
  c.fillStyle = g;
  c.fillRect(r.x, r.y, r.s, r.s);
  if (!card.label) {
    c.fillStyle = 'rgba(255,255,255,0.35)';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    fitFont(c, card.id, 700, FONT_ROUND, r.s * 0.14, r.s * 0.8);
    c.fillText(card.id, r.x + r.s / 2, r.y + r.s * 0.4);
  }
}

// A card face: frame, image (or placeholder) and caption.
export function renderFace(card, img, S = CARD_SIZE) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const c = cv.getContext('2d');
  const r = frameAndClip(c, S);
  if (img) {
    const iw = img.naturalWidth, ih = img.naturalHeight, m = Math.min(iw, ih);
    c.drawImage(img, (iw - m) / 2, (ih - m) / 2, m, m, r.x, r.y, r.s, r.s);
  } else {
    drawPlaceholder(c, card, r);
  }
  const label = card.label.trim();
  if (label) {
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const size = fitFont(c, label, 900, FONT_ROUND, r.s * 0.28, r.s * 0.9);
    outlinedText(c, label, S / 2, r.y + r.s * 0.72, size);
  }
  return cv;
}

// The opening card: white text lines on black.
export function renderCover(text, S = CARD_SIZE) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const c = cv.getContext('2d');
  const r = frameAndClip(c, S);
  c.fillStyle = '#000';
  c.fillRect(r.x, r.y, r.s, r.s);
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length) {
    const lh = Math.min(r.s * 0.24, (r.s * 0.8) / lines.length);
    c.fillStyle = '#fff';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    lines.forEach((line, i) => {
      fitFont(c, line, 800, FONT_ROUND, lh * 0.92, r.s * 0.86);
      c.fillText(line, S / 2, r.y + r.s / 2 + (i - (lines.length - 1) / 2) * lh);
    });
  }
  return cv;
}

/* ---------- drawing on the output canvas ---------- */

export function drawTitle(c, text, W) {
  if (!text.trim()) return;
  const k = W / BASE_W;
  c.save();
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const size = fitFont(c, text, 900, FONT_TITLE, TITLE_SIZE * k, W * 0.86);
  c.lineJoin = 'round';
  c.lineWidth = size * 0.17;
  c.strokeStyle = '#000';
  c.fillStyle = '#fff';
  c.strokeText(text, W / 2, TITLE_Y * k);
  c.fillText(text, W / 2, TITLE_Y * k);
  c.restore();
}

// Draws a face turned `deg` degrees about its vertical axis (-90…90),
// as perspective-scaled vertical strips.
export function drawCard(c, face, deg, W) {
  const k = W / BASE_W;
  const S = CARD_SIZE * k;
  const cx = W / 2, cy = CARD_TOP * k + S / 2;
  const a = (deg * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
  if (Math.abs(cos) < 0.004) return;
  if (Math.abs(deg) < 0.05) {
    c.drawImage(face, cx - S / 2, cy - S / 2, S, S);
    return;
  }
  const f = S * 2.4; // camera distance
  const N = 48;
  const fw = face.width / N;
  const proj = (x) => {
    const z = x * sin;
    const p = f / (f + z);
    return { x: cx + x * cos * p, p };
  };
  for (let i = 0; i < N; i++) {
    const p0 = proj((i / N - 0.5) * S), p1 = proj(((i + 1) / N - 0.5) * S);
    const h = (S * (p0.p + p1.p)) / 2;
    const x = Math.min(p0.x, p1.x);
    c.drawImage(face, i * fw, 0, fw, face.height, x, cy - h / 2, Math.abs(p1.x - p0.x) + 0.7, h);
  }
}

/* ---------- roll ---------- */

const easeIn = (p) => Math.pow(p, 1.7);
const clamp01 = (p) => Math.min(1, Math.max(0, p));

// One roll: the result is chosen up front and the reel ends on it.
export class Roll {
  constructor(cards, rand = Math.random) {
    this.result = pickWeighted(cards, rand);
    this.reel = buildReel(cards, this.result, rand);
  }

  // { face: 'cover' | card, deg, index, landed } at t seconds.
  at(t) {
    if (t < T.edgeOn) {
      const deg = t < T.coverHold ? 0 : 90 * easeIn(clamp01((t - T.coverHold) / (T.edgeOn - T.coverHold)));
      return { face: 'cover', deg, index: -1, landed: false };
    }
    if (t >= T.land) return { face: this.result, deg: 0, index: REEL_LENGTH, landed: true };
    const index = Math.min(REEL_LENGTH - 1, Math.floor((t - T.edgeOn) / T.faceEvery));
    const q = clamp01((t - T.edgeOn) / (T.faceUp - T.edgeOn));
    return { face: this.reel[index], deg: -90 * Math.pow(1 - q, 1.3), index, landed: false };
  }
}

function buildReel(cards, result, rand) {
  const reel = [];
  let bag = [];
  for (let i = 0; i < REEL_LENGTH; i++) {
    if (!bag.length) bag = shuffle(cards.slice(), rand);
    let pick = bag.pop();
    const prev = reel[i - 1];
    const nearEnd = i >= REEL_LENGTH - 2;
    if (cards.length > 2 && (pick === prev || (nearEnd && pick === result))) {
      const j = bag.findIndex((c) => c !== prev && !(nearEnd && c === result));
      if (j >= 0) [pick] = bag.splice(j, 1, pick);
    }
    reel.push(pick);
  }
  return reel;
}

function shuffle(a, rand) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/* ---------- face cache ---------- */

// Loads every card image and pre-renders all faces for a deck.
export async function buildFaces(deck, S = CARD_SIZE) {
  const imgs = await Promise.all(deck.cards.map((c) => loadImage(c.image)));
  const faces = new Map();
  deck.cards.forEach((c, i) => faces.set(c, renderFace(c, imgs[i], S)));
  return { cover: renderCover(deck.cover, S), faces, missing: imgs.filter((i) => !i).length };
}
