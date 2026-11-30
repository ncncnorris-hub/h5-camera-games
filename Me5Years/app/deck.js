// The card deck: deck.json is the shipped default; edits made in the editor are
// kept in this browser (localStorage) and used by the game until reset.
//
// Deck shape: { version, title, cover, cards: [{ id, label, image, weight }] }
// `image` is a path relative to deck.json, or a data: URL for uploaded images.

const DECK_URL = new URL('./deck.json', import.meta.url);
const LOCAL_KEY = 'me5.deck';
export const IMAGE_SIZE = 512;

export async function loadDefaultDeck() {
  const res = await fetch(DECK_URL, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`deck.json: ${res.status}`);
  return normalize(await res.json());
}

// The local edit if there is one, else the shipped deck.
export async function loadDeck({ local = true } = {}) {
  if (local) {
    const saved = readLocal();
    if (saved) return saved;
  }
  return loadDefaultDeck();
}

export function readLocal() {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    return raw ? normalize(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

// Throws when storage is full or unavailable.
export function saveLocal(deck) {
  localStorage.setItem(LOCAL_KEY, JSON.stringify(normalize(deck)));
}

export function clearLocal() {
  try { localStorage.removeItem(LOCAL_KEY); } catch {}
}

export function normalize(d) {
  const cards = Array.isArray(d?.cards) ? d.cards : [];
  return {
    version: 1,
    title: typeof d?.title === 'string' ? d.title : 'ME AFTER 5 YEARS',
    cover: typeof d?.cover === 'string' ? d.cover : '5\nYEARS\nlater',
    cards: cards
      .filter((c) => c && typeof c === 'object')
      .map((c, i) => ({
        id: String(c.id || `card-${i + 1}`),
        label: typeof c.label === 'string' ? c.label : '',
        image: typeof c.image === 'string' ? c.image : '',
        weight: Number.isFinite(+c.weight) && +c.weight >= 0 ? +c.weight : 1,
      })),
  };
}

export const imageUrl = (image) => (image ? new URL(image, DECK_URL).href : '');

// Resolves to an <img>, or null if it can't be loaded (the card then uses a placeholder).
export function loadImage(image) {
  const src = imageUrl(image);
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export function uniqueId(deck, base) {
  const slug = String(base || 'card').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'card';
  const ids = new Set(deck.cards.map((c) => c.id));
  if (!ids.has(slug)) return slug;
  let n = 2;
  while (ids.has(`${slug}-${n}`)) n++;
  return `${slug}-${n}`;
}

// Weighted pick; cards with weight 0 still appear in the shuffle but never land.
export function pickWeighted(cards, rand = Math.random) {
  const total = cards.reduce((s, c) => s + c.weight, 0);
  if (total <= 0) return cards[Math.floor(rand() * cards.length)];
  let r = rand() * total;
  for (const c of cards) {
    r -= c.weight;
    if (r < 0) return c;
  }
  return cards[cards.length - 1];
}

// Centre-crops any image file to a square JPEG data URL.
export async function fileToCardImage(file, size = IMAGE_SIZE) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Not an image'));
      i.src = url;
    });
    const s = Math.min(img.naturalWidth, img.naturalHeight);
    const c = document.createElement('canvas');
    c.width = c.height = size;
    c.getContext('2d').drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, size, size);
    return c.toDataURL('image/jpeg', 0.86);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function toJson(deck) {
  return JSON.stringify(normalize(deck), null, 2) + '\n';
}
