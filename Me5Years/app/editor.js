import {
  loadDeck, loadDefaultDeck, readLocal, saveLocal, clearLocal, normalize,
  loadImage, uniqueId, fileToCardImage, toJson,
} from './deck.js';
import { renderFace, renderCover } from './card.js';
import { Me5Engine, demoSource } from './effect.js';

const $ = (id) => document.getElementById(id);
const THUMB = 256;

let deck = null;
let selected = null; // card object
const images = new Map(); // image string → Promise<img|null>
const faces = new Map(); // card → canvas (preview size)
const thumbs = new Map(); // card → canvas (grid size)

const engine = new Me5Engine($('preview'));
engine.attach(demoSource());

/* ---------- images + faces ---------- */

function image(src) {
  if (!images.has(src)) images.set(src, loadImage(src));
  return images.get(src);
}

async function refreshFace(card) {
  const img = await image(card.image);
  faces.set(card, renderFace(card, img));
  thumbs.set(card, renderFace(card, img, THUMB));
}

async function refreshAll() {
  faces.clear();
  thumbs.clear();
  await Promise.all(deck.cards.map(refreshFace));
  syncEngine();
  renderGrid();
}

function syncEngine() {
  engine.setDeck(deck, { cover: renderCover(deck.cover), faces });
}

/* ---------- persistence ---------- */

function persist() {
  try {
    saveLocal(deck);
  } catch {
    toast('Storage is full — remove or replace some uploaded images');
  }
  $('status').hidden = !readLocal();
}

/* ---------- grid ---------- */

function oddsOf(card) {
  const total = deck.cards.reduce((s, c) => s + c.weight, 0);
  if (total <= 0) return 100 / deck.cards.length;
  return (card.weight / total) * 100;
}

const pct = (n) => (n >= 10 || n === 0 ? `${Math.round(n)}%` : `${n.toFixed(1)}%`);

function renderGrid() {
  const grid = $('grid');
  grid.replaceChildren();
  for (const card of deck.cards) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tile' + (card === selected ? ' selected' : '');
    b.title = card.label || card.id;
    const face = thumbs.get(card);
    if (face) b.append(cloneCanvas(face));
    const odds = document.createElement('span');
    odds.className = 'odds' + (card.weight === 0 ? ' zero' : '');
    odds.textContent = pct(oddsOf(card));
    b.append(odds);
    b.onclick = () => select(card === selected ? null : card);
    grid.append(b);
  }
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'tile add';
  add.title = 'Add card';
  add.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>';
  add.onclick = addCard;
  grid.append(add);
}

function cloneCanvas(src) {
  const c = document.createElement('canvas');
  c.width = src.width;
  c.height = src.height;
  c.getContext('2d').drawImage(src, 0, 0);
  return c;
}

/* ---------- sheet ---------- */

function select(card) {
  selected = card;
  engine.resetRoll();
  engine.pin(card);
  renderGrid();
  const sheet = $('sheet');
  sheet.hidden = !card;
  if (!card) return;
  $('cardLabel').value = card.label;
  $('cardWeight').value = card.weight;
  $('btnDelete').disabled = deck.cards.length <= 1;
  renderSheet();
}

function renderSheet() {
  if (!selected) return;
  const src = thumbs.get(selected);
  const c = $('sheetFace');
  if (src) {
    c.width = src.width;
    c.height = src.height;
    c.getContext('2d').drawImage(src, 0, 0);
  }
  $('cardOdds').textContent = `${pct(oddsOf(selected))} chance to land`;
}

async function changed(card) {
  await refreshFace(card);
  syncEngine();
  persist();
  renderGrid();
  if (card === selected) renderSheet();
}

$('cardLabel').addEventListener('input', (e) => {
  if (!selected) return;
  selected.label = e.target.value;
  changed(selected);
});

$('cardWeight').addEventListener('input', (e) => {
  if (!selected) return;
  const v = Math.max(0, Math.min(100, Math.round((+e.target.value || 0) * 10) / 10));
  selected.weight = v;
  persist();
  renderGrid();
  renderSheet();
});

$('sheetImage').onclick = () => $('fileImage').click();

$('fileImage').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file || !selected) return;
  try {
    selected.image = await fileToCardImage(file);
    await changed(selected);
  } catch {
    toast('That file isn’t an image');
  }
});

$('btnDelete').onclick = () => {
  if (!selected || deck.cards.length <= 1) return;
  const i = deck.cards.indexOf(selected);
  deck.cards.splice(i, 1);
  faces.delete(selected);
  thumbs.delete(selected);
  syncEngine();
  persist();
  select(deck.cards[Math.min(i, deck.cards.length - 1)] || null);
};

$('btnDone').onclick = () => select(null);
$('sheet').addEventListener('submit', (e) => e.preventDefault());

async function addCard() {
  const card = { id: uniqueId(deck, 'card'), label: 'new card', image: '', weight: 1 };
  deck.cards.push(card);
  await refreshFace(card);
  syncEngine();
  persist();
  select(card);
  $('cardLabel').focus();
  $('cardLabel').select();
}

/* ---------- title + cover ---------- */

$('title').addEventListener('input', (e) => {
  deck.title = e.target.value;
  syncEngine();
  persist();
});

$('cover').addEventListener('input', (e) => {
  deck.cover = e.target.value;
  select(null);
  syncEngine();
  persist();
});

/* ---------- preview ---------- */

$('btnRoll').onclick = () => {
  if (!deck.cards.length) return;
  engine.pin(null);
  engine.startRoll();
};

/* ---------- import / export / reset ---------- */

$('btnExport').onclick = () => {
  const blob = new Blob([toJson(deck)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'deck.json';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
};

$('btnImport').onclick = () => $('fileDeck').click();

$('fileDeck').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    const next = normalize(JSON.parse(await file.text()));
    if (!next.cards.length) throw new Error('empty');
    await use(next);
    persist();
  } catch {
    toast('That isn’t a valid deck file');
  }
});

$('btnReset').onclick = async () => {
  if (!readLocal()) return;
  if (!confirm('Discard all local edits and go back to the shipped deck?')) return;
  clearLocal();
  await use(await loadDefaultDeck());
  $('status').hidden = true;
};

/* ---------- toast ---------- */

let toastTimer = 0;
function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3000);
}

/* ---------- boot ---------- */

async function use(next) {
  deck = next;
  selected = null;
  $('sheet').hidden = true;
  engine.resetRoll();
  engine.pin(null);
  $('title').value = deck.title;
  $('cover').value = deck.cover;
  await refreshAll();
}

(async () => {
  try {
    await use(await loadDeck());
  } catch {
    toast('Couldn’t load deck.json');
    await use(normalize({ cards: [] }));
  }
  $('status').hidden = !readLocal();
})();
