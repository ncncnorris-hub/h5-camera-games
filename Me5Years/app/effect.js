// Draws the live camera plus the title and card into the output canvas every frame.
//
// A source is { el, width(), height(), mirrored, tick?(now) } where el is a
// <video> or <canvas>.

import { Roll, drawTitle, drawCard } from './card.js';

export class Me5Engine {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.source = null;
    this.deck = null;
    this.art = null; // { cover, faces }
    this.roll = null; // { roll, start, lastIndex, landed, onFace, onLand }
    this.pinned = null;
    this.gen = 0;
    this.frameTimes = [];
    this.setResolution(720, 1280);
  }

  setResolution(w, h) {
    if (this.canvas.width === w && this.canvas.height === h) return;
    this.canvas.width = w;
    this.canvas.height = h;
  }

  setDeck(deck, art) {
    this.deck = deck;
    this.art = art;
  }

  attach(source) {
    this.source = source;
    const gen = ++this.gen;
    this.frameTimes = [];
    const loop = () => {
      if (gen !== this.gen) return;
      this._frame();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  detach() {
    this.gen++;
    this.source = null;
  }

  fps() {
    const now = performance.now();
    return this.frameTimes.filter((t) => now - t <= 1000).length;
  }

  // Starts the roll. onFace(index) fires on every face change, onLand(card) once.
  startRoll({ onFace, onLand } = {}) {
    const cards = this.deck?.cards || [];
    if (!cards.length) return null;
    this.roll = { roll: new Roll(cards), start: performance.now(), lastIndex: -1, landed: false, onFace, onLand };
    return this.roll.roll.result;
  }

  // Back to the "5 YEARS later" cover.
  resetRoll() {
    this.roll = null;
  }

  // Editor preview: show one card face-up instead of the cover (null to clear).
  pin(card) {
    this.pinned = card;
  }

  _frame() {
    const now = performance.now();
    this.frameTimes.push(now);
    if (this.frameTimes.length > 90) this.frameTimes.shift();
    const c = this.ctx, W = this.canvas.width, H = this.canvas.height;
    if (!this._drawLive(now)) {
      c.fillStyle = '#000';
      c.fillRect(0, 0, W, H);
    }
    if (!this.deck || !this.art) return;
    drawTitle(c, this.deck.title, W);

    const r = this.roll;
    if (!r) {
      const pinned = this.pinned && this.art.faces.get(this.pinned);
      drawCard(c, pinned || this.art.cover, 0, W);
      return;
    }
    const s = r.roll.at((now - r.start) / 1000);
    if (s.index !== r.lastIndex) {
      r.lastIndex = s.index;
      if (s.index >= 0 && !s.landed) r.onFace?.(s.index);
    }
    if (s.landed && !r.landed) {
      r.landed = true;
      r.onLand?.(s.face);
    }
    const face = s.face === 'cover' ? this.art.cover : this.art.faces.get(s.face);
    if (face) drawCard(c, face, s.deg, W);
  }

  _drawLive(now) {
    const src = this.source;
    if (!src) return false;
    src.tick?.(now);
    const vw = src.width(), vh = src.height();
    if (!vw || !vh) return false;
    const W = this.canvas.width, H = this.canvas.height;
    const s = Math.max(W / vw, H / vh);
    const sw = W / s, sh = H / s;
    const c = this.ctx;
    c.save();
    if (src.mirrored) { c.translate(W, 0); c.scale(-1, 1); }
    c.drawImage(src.el, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, W, H);
    c.restore();
    return true;
  }
}

// A slowly drifting gradient with a head shape, for trying the game without a camera (?demo=1).
export function demoSource() {
  const el = document.createElement('canvas');
  el.width = 720; el.height = 1280;
  const c = el.getContext('2d');
  return {
    el, mirrored: false,
    width: () => el.width, height: () => el.height,
    tick(now) {
      const t = now / 1000;
      const g = c.createLinearGradient(0, 0, 0, el.height);
      g.addColorStop(0, '#3b4252');
      g.addColorStop(1, '#14161b');
      c.fillStyle = g;
      c.fillRect(0, 0, el.width, el.height);
      const x = 360 + Math.sin(t * 0.9) * 40;
      c.fillStyle = '#c9a487';
      c.beginPath();
      c.ellipse(x, 640, 150, 190, 0, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = '#2a2320';
      c.beginPath();
      c.ellipse(x, 520, 170, 110, 0, Math.PI, Math.PI * 2);
      c.fill();
      c.fillStyle = '#4a5d73';
      c.fillRect(x - 260, 860, 520, 500);
    },
  };
}
