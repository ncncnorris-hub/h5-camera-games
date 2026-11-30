// Web Audio: unlock on a tap, countdown beeps, and a placeholder music loop
// that plays on the speaker and feeds a track for recording.

let ctx = null;

export function unlockAudio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

export function beep(freq = 880, duration = 0.12, volume = 0.2) {
  if (!ctx) return;
  const t = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(volume, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + duration);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + duration + 0.02);
}

// Placeholder until the licensed track arrives: a soft pentatonic arpeggio.
const NOTES = [220, 261.63, 293.66, 329.63, 392, 440, 392, 329.63];

export function startMusic(seconds = 12) {
  if (!ctx) return null;
  const out = ctx.createGain();
  out.gain.value = 0.18;
  out.connect(ctx.destination);
  const dest = ctx.createMediaStreamDestination ? ctx.createMediaStreamDestination() : null;
  if (dest) out.connect(dest);

  const step = 0.25;
  const t0 = ctx.currentTime + 0.05;
  const oscs = [];
  for (let i = 0; i * step < seconds; i++) {
    const t = t0 + i * step;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.value = NOTES[i % NOTES.length] * (i % 16 < 8 ? 1 : 1.5);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.6, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + step * 0.95);
    osc.connect(g).connect(out);
    osc.start(t);
    osc.stop(t + step);
    oscs.push(osc);
  }

  return {
    track: dest ? dest.stream.getAudioTracks()[0] : null,
    stop() {
      oscs.forEach((o) => { try { o.stop(); } catch {} });
      out.disconnect();
    },
  };
}
