// Time-warp scan engine: draws the live source into the output canvas and,
// during a scan, freezes everything the line has passed.
//
// A source is { el, width(), height(), mirrored, tick?(now) } where el is a
// <video> or <canvas>.

const LINE_COLOR = '#40e0d0';
const LINE_GLOW = 'rgba(64, 224, 208, 0.85)';

export class ScanEngine {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.frozen = document.createElement('canvas');
    this.fctx = this.frozen.getContext('2d');
    this.source = null;
    this.gen = 0;
    this.scan = null; // { dir, sweepMs, start, prev, phase: 'running'|'done', resolve }
    this.frameTimes = [];
    this.setResolution(720, 1280);
  }

  setResolution(w, h) {
    if (this.canvas.width === w && this.canvas.height === h) return;
    this.canvas.width = this.frozen.width = w;
    this.canvas.height = this.frozen.height = h;
  }

  attach(source) {
    this.source = source;
    const gen = ++this.gen;
    this.frameTimes = [];
    this._schedule(gen);
  }

  detach() {
    this.gen++;
    this.source = null;
  }

  // Average frames per second over the last second.
  fps() {
    const now = performance.now();
    const recent = this.frameTimes.filter((t) => now - t <= 1000);
    return recent.length;
  }

  // Resolves true when the line reaches the far edge, false if cancelled.
  startScan(dir, sweepSeconds) {
    this.cancelScan();
    this.fctx.clearRect(0, 0, this.frozen.width, this.frozen.height);
    return new Promise((resolve) => {
      this.scan = { dir, sweepMs: sweepSeconds * 1000, start: performance.now(), prev: 0, phase: 'running', resolve };
    });
  }

  cancelScan() {
    if (this.scan?.phase === 'running') this.scan.resolve(false);
    this.scan = null;
  }

  // Back to the live preview after a finished scan.
  clearScan() {
    this.scan = null;
  }

  _schedule(gen) {
    if (gen !== this.gen || !this.source) return;
    const el = this.source.el;
    const next = () => this._frame(gen);
    if (el instanceof HTMLVideoElement && 'requestVideoFrameCallback' in el) el.requestVideoFrameCallback(next);
    else requestAnimationFrame(next);
  }

  _frame(gen) {
    if (gen !== this.gen || !this.source) return;
    const now = performance.now();
    this.frameTimes.push(now);
    if (this.frameTimes.length > 90) this.frameTimes.shift();

    const scan = this.scan;
    if (scan?.phase === 'done') {
      this.ctx.drawImage(this.frozen, 0, 0);
    } else if (this._drawLive(now) && scan?.phase === 'running') {
      this._advance(scan, now);
    }
    this._schedule(gen);
  }

  _drawLive(now) {
    const src = this.source;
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

  _advance(scan, now) {
    const W = this.canvas.width, H = this.canvas.height;
    const down = scan.dir === 'down';
    const size = down ? H : W;
    const pos = Math.min(size, Math.round(((now - scan.start) / scan.sweepMs) * size));

    // Freeze the strip the line crossed since the last frame, from this frame.
    if (pos > scan.prev) {
      const d = pos - scan.prev;
      if (down) this.fctx.drawImage(this.canvas, 0, scan.prev, W, d, 0, scan.prev, W, d);
      else this.fctx.drawImage(this.canvas, scan.prev, 0, d, H, scan.prev, 0, d, H);
      scan.prev = pos;
    }
    if (pos > 0) {
      if (down) this.ctx.drawImage(this.frozen, 0, 0, W, pos, 0, 0, W, pos);
      else this.ctx.drawImage(this.frozen, 0, 0, pos, H, 0, 0, pos, H);
    }
    if (pos < size) {
      this._drawLine(down, pos);
    } else {
      scan.phase = 'done';
      scan.resolve(true);
    }
  }

  _drawLine(down, pos) {
    const c = this.ctx;
    const thick = Math.max(3, Math.round(this.canvas.width / 180));
    c.save();
    c.shadowColor = LINE_GLOW;
    c.shadowBlur = thick * 4;
    c.fillStyle = LINE_COLOR;
    if (down) c.fillRect(0, pos - thick / 2, this.canvas.width, thick);
    else c.fillRect(pos - thick / 2, 0, thick, this.canvas.height);
    c.restore();
  }
}

// Moving colour bars, for trying the game without a camera (?demo=1).
export function demoSource() {
  const el = document.createElement('canvas');
  el.width = 720; el.height = 1280;
  const c = el.getContext('2d');
  return {
    el, mirrored: false,
    width: () => el.width, height: () => el.height,
    tick(now) {
      const t = now / 1000;
      c.fillStyle = '#1d2b2a';
      c.fillRect(0, 0, el.width, el.height);
      for (let i = 0; i < 7; i++) {
        c.fillStyle = `hsl(${i * 50} 75% 58%)`;
        c.fillRect(180 + i * 52 + Math.sin(t * 2.4 + i * 0.5) * 160, 380, 34, 900);
      }
      c.fillStyle = '#f1d4b8';
      c.beginPath();
      c.arc(360 + Math.sin(t * 1.3) * 60, 300, 130, 0, Math.PI * 2);
      c.fill();
    },
  };
}
