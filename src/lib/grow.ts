// Grow With Me: raise a plant, a pet or a little family in real calendar time.
// Everything is saved on this phone (localStorage). Nothing here earns sparks or touches cash-outs;
// sparks are only ever SPENT (extra slots, decor) through the existing purchase path.
import { creditSparks, getActivePlayerId, fetchWallet } from '@/lib/supabase';
import { supabase } from '@/lib/supabase';
import { localDateKey } from '@/lib/progress';

export type Kind = 'sunflower' | 'mango' | 'money' | 'herb' | 'puppy' | 'kitten' | 'bunny' | 'family';
export type Group = 'plant' | 'pet' | 'family';
export type CareAction = 'water' | 'play' | 'clean' | 'love';
export type DayCare = { water?: number; play?: number; clean?: number; love?: number; treats?: number; bonus?: number; done?: string[]; friend?: number };
export type Grow = { id: string; kind: Kind; name: string; startedAt: string; care: Record<string, DayCare>; decor?: string };
type Save = { grows: Grow[]; slots: number; owned: string[]; adult: boolean };

export const KINDS: Record<Kind, { group: Group; label: string; blurb: string; adult?: boolean }> = {
  sunflower: { group: 'plant', label: 'Sunflower', blurb: 'Seed to a giant golden bloom.' },
  mango: { group: 'plant', label: 'Mango tree', blurb: 'Grows into a big tree full of mangoes.' },
  money: { group: 'plant', label: 'Money tree', blurb: 'Lucky braided trunk, glossy leaves.' },
  herb: { group: 'plant', label: 'Weed plant', blurb: 'A big leafy plant. 21+ only.', adult: true },
  puppy: { group: 'pet', label: 'Puppy', blurb: 'Newborn pup to loyal big dog.' },
  kitten: { group: 'pet', label: 'Kitten', blurb: 'Tiny kitten to chill grown cat.' },
  bunny: { group: 'pet', label: 'Bunny', blurb: 'Little bunny to big fluffy rabbit.' },
  family: { group: 'family', label: 'Family', blurb: 'A couple, a baby on the way, and a home that grows.' },
};

export const CARE_LABEL: Record<Group, Record<CareAction, string>> = {
  plant: { water: 'Water', play: 'Sunlight', clean: 'Trim', love: 'Talk to it' },
  pet: { water: 'Feed', play: 'Play', clean: 'Bath', love: 'Cuddle' },
  family: { water: 'Cook dinner', play: 'Family time', clean: 'Clean house', love: 'Hug it out' },
};

export const STAGES: { at: number; plant: string; pet: string; family: string }[] = [
  { at: 0, plant: 'Seed', pet: 'Newborn', family: 'Baby on the way' },
  { at: 7, plant: 'Sprout', pet: 'Baby', family: 'Getting ready' },
  { at: 30, plant: 'Seedling', pet: 'Little one', family: 'Baby is here' },
  { at: 90, plant: 'Growing', pet: 'Playful pup', family: 'Crawling baby' },
  { at: 180, plant: 'Big and strong', pet: 'Teen', family: 'Toddler' },
  { at: 300, plant: 'Almost grown', pet: 'Young adult', family: 'Little kid + new baby' },
  { at: 365, plant: 'Full grown', pet: 'All grown up', family: 'Big happy family' },
];

export const MAX_SLOTS = 3;
export const SLOT_COST = 100;
export const STEPS_PER_TREAT = 200;
export const MAX_TREATS = 5;
/** Extra growth a day can earn from surprises and care games (in growth days). Never sparks. */
export const MAX_BONUS = 0.5;
export const DECOR: { id: string; label: string; cost?: number; streak?: number }[] = [
  { id: 'none', label: 'Classic' },
  { id: 'sunny', label: 'Sunny day', streak: 3 },
  { id: 'night', label: 'Night sky', streak: 7 },
  { id: 'gold', label: 'Gold', streak: 30 },
  { id: 'garden', label: 'Garden', cost: 40 },
  { id: 'beach', label: 'Beach', cost: 40 },
  { id: 'city', label: 'City lights', cost: 60 },
];

const KEY = 'ozone_grow_v1';
const DAY = 86400000;

// ---- time. Players can't skip time. Fast-forward exists only on test builds (never on the real site).
const PROD_HOSTS = ['ozonecashquest.io', 'www.ozonecashquest.io'];
export const IS_TEST_HOST = typeof window !== 'undefined' && !PROD_HOSTS.includes(window.location.hostname);
let simDays = 0;
if (IS_TEST_HOST && typeof window !== 'undefined') {
  const n = Number(new URLSearchParams(window.location.search).get('growsim'));
  if (Number.isFinite(n) && n > 0) simDays = Math.min(400, Math.floor(n));
}
export const SIMULATING = simDays > 0;
const now = () => Date.now();

// ---- storage
function load(): Save {
  try { const s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (s && Array.isArray(s.grows)) return { slots: 1, owned: [], adult: false, ...s }; } catch { /* ignore */ }
  return { grows: [], slots: 1, owned: [], adult: false };
}
let state: Save = load();
const subs = new Set<() => void>();
function commit(next: Save) { state = next; try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* full */ } subs.forEach((f) => f()); }
export const getGrowState = () => state;
export function subscribeGrow(f: () => void) { subs.add(f); return () => { subs.delete(f); }; }

export function setAdult(v: boolean) {
  // Unchecking also hides any weed grow from view (kept, not deleted).
  commit({ ...state, adult: v });
}

export function startGrow(kind: Kind, name: string): Grow {
  if (KINDS[kind].adult && !state.adult) throw new Error('Check the 21+ box first.');
  if (state.grows.length >= state.slots) throw new Error('All your spots are full.');
  const start = new Date(now() - simDays * DAY);
  start.setHours(0, 0, 0, 0);
  const g: Grow = { id: Math.random().toString(36).slice(2, 10), kind, name: name.trim().slice(0, 18) || KINDS[kind].label, startedAt: start.toISOString(), care: {} };
  commit({ ...state, grows: [...state.grows, g] });
  return g;
}

export function removeGrow(id: string) { commit({ ...state, grows: state.grows.filter((g) => g.id !== id) }); }
const patch = (id: string, f: (g: Grow) => Grow) => commit({ ...state, grows: state.grows.map((g) => (g.id === id ? f(g) : g)) });

export function care(id: string, action: CareAction) {
  const k = localDateKey(new Date(now()));
  patch(id, (g) => { const d = g.care[k] ?? {}; if ((d[action] ?? 0) >= 1) return g; return { ...g, care: { ...g.care, [k]: { ...d, [action]: 1 } } }; });
}
export function giveTreat(id: string, available: number) {
  const k = localDateKey(new Date(now()));
  patch(id, (g) => { const d = g.care[k] ?? {}; const t = d.treats ?? 0; if (t >= Math.min(MAX_TREATS, available)) return g; return { ...g, care: { ...g.care, [k]: { ...d, treats: t + 1 } } }; });
}
export function setDecor(id: string, decor: string) { patch(id, (g) => ({ ...g, decor })); }

// ---- derived stats
const caredOn = (d?: DayCare) => !!d && ((d.water ?? 0) + (d.play ?? 0) + (d.clean ?? 0) + (d.love ?? 0)) > 0;
export function dayNumber(g: Grow) { return Math.floor((now() - new Date(g.startedAt).getTime()) / DAY) + 1; }
export function todayCare(g: Grow): DayCare { return g.care[localDateKey(new Date(now()))] ?? {}; }

/** Growth days: a cared-for day counts fully, a missed day counts half (it never dies or shrinks).
 *  Treats from walking add a little extra. Simulated test days count as cared. */
export function growthDays(g: Grow) {
  const start = new Date(g.startedAt).getTime();
  const days = dayNumber(g);
  let total = 0;
  for (let i = 0; i < days; i++) {
    const key = localDateKey(new Date(start + i * DAY + DAY / 2));
    const d = g.care[key];
    const isToday = i === days - 1;
    if (caredOn(d)) total += 1;
    else if (SIMULATING && !isToday) total += 1;
    else if (!isToday) total += 0.5;
    total += Math.min(MAX_TREATS, d?.treats ?? 0) * 0.05;
    total += Math.min(MAX_BONUS, d?.bonus ?? 0) + Math.min(0.3, d?.friend ?? 0);
  }
  return Math.min(365, total);
}
export function stageIndex(g: Grow) { const gd = growthDays(g); let i = 0; STAGES.forEach((s, j) => { if (gd >= s.at) i = j; }); return i; }
export function stageLabel(g: Grow) { return STAGES[stageIndex(g)][KINDS[g.kind].group]; }
export function nextStage(g: Grow) { const i = stageIndex(g); return i < STAGES.length - 1 ? STAGES[i + 1] : null; }

export function streak(g: Grow) {
  let n = 0; let t = now();
  if (!caredOn(g.care[localDateKey(new Date(t))])) t -= DAY; // today not done yet still keeps yesterday's streak
  const start = new Date(g.startedAt).getTime();
  while (t >= start - DAY / 2 && (caredOn(g.care[localDateKey(new Date(t))]) || (SIMULATING && t < now() - DAY / 2))) { n++; t -= DAY; }
  return n;
}
/** 0-100. Misses make it sad/droopy; it always bounces back after care. Never below 20. */
export function mood(g: Grow) {
  const today = todayCare(g);
  const doneToday = (['water', 'play', 'clean', 'love'] as CareAction[]).filter((a) => (today[a] ?? 0) > 0).length;
  if (doneToday > 0) return Math.min(100, 55 + doneToday * 11 + Math.min(MAX_TREATS, today.treats ?? 0) * 1);
  let t = now() - DAY; let missed = 0;
  const start = new Date(g.startedAt).getTime();
  while (t >= start && !caredOn(g.care[localDateKey(new Date(t))]) && !SIMULATING && missed < 5) { missed++; t -= DAY; }
  if (dayNumber(g) === 1) return 70;
  return Math.max(20, 70 - missed * 20);
}
export const moodWord = (m: number, group: Group) => (m >= 85 ? (group === 'plant' ? 'Thriving' : 'So happy') : m >= 60 ? 'Doing good' : m >= 40 ? (group === 'plant' ? 'A little thirsty' : 'Misses you') : group === 'plant' ? 'Droopy' : 'Sad, come back');

export function decorUnlocked(id: string, g: Grow) {
  const d = DECOR.find((x) => x.id === id); if (!d) return false;
  if (!d.cost && !d.streak) return true;
  if (d.streak && streak(g) >= d.streak) return true;
  return state.owned.includes(id);
}

// ---- sparks (spend only)
async function spend(cost: number, ref: string) {
  const pid = getActivePlayerId();
  if (!pid) throw new Error('Sign in to use your sparks.');
  try { await creditSparks(pid, -cost, 'character_purchase', ref); }
  catch (e) { const m = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e); throw new Error(/not enough|insufficient/i.test(m) ? 'Not enough sparks yet. Walk or grab some drops!' : 'Purchase failed. Try again.'); }
}
export async function buySlot() {
  if (state.slots >= MAX_SLOTS) throw new Error('You have every spot.');
  await spend(SLOT_COST, `grow:slot${state.slots + 1}`);
  commit({ ...state, slots: state.slots + 1 });
}
export async function buyDecor(id: string) {
  const d = DECOR.find((x) => x.id === id); if (!d?.cost || state.owned.includes(id)) return;
  await spend(d.cost, `grow:decor:${id}`);
  commit({ ...state, owned: [...state.owned, id] });
}
export async function sparkBalance(): Promise<number | null> {
  const pid = getActivePlayerId(); if (!pid) return null;
  try { return (await fetchWallet(pid))?.sparks ?? 0; } catch { return null; }
}

/** Steps walked today with Walk for Sparks (read-only). 200 steps = 1 treat. */
export async function stepsToday(): Promise<number> {
  try {
    const { data: s } = await supabase.auth.getSession();
    if (!s.session) return 0;
    const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
    const { data } = await supabase.from('walk_sessions').select('steps').gte('started_at', midnight.toISOString()).limit(50);
    return (data ?? []).reduce((a: number, r: { steps: number | null }) => a + (r.steps ?? 0), 0);
  } catch { return 0; }
}

// ---- round 2: bonus growth from surprises + care games, renaming, friend waters (all on this phone)
export function didToday(g: Grow, key: string) { return (todayCare(g).done ?? []).includes(key); }
/** Records a once-a-day event (surprise or care game) and adds a little bonus growth (capped per day). */
export function addBonus(id: string, key: string, amount: number) {
  const k = localDateKey(new Date(now()));
  let added = 0;
  patch(id, (g) => {
    const d = g.care[k] ?? {}; const done = d.done ?? [];
    if (done.includes(key)) return g;
    const b = d.bonus ?? 0; added = Math.max(0, Math.min(MAX_BONUS - b, amount));
    return { ...g, care: { ...g.care, [k]: { ...d, done: [...done, key], bonus: b + added } } };
  });
  return added;
}
export function renameGrow(id: string, name: string) { const n = name.replace(/[<>]/g, '').trim().slice(0, 18); if (n) patch(id, (g) => ({ ...g, name: n })); }
/** Friends who watered your garden today add a small boost (capped). */
export function setFriendWaters(id: string, count: number) {
  const k = localDateKey(new Date(now()));
  patch(id, (g) => { const d = g.care[k] ?? {}; const f = Math.min(0.3, count * 0.1); if ((d.friend ?? 0) === f) return g; return { ...g, care: { ...g.care, [k]: { ...d, friend: f } } }; });
}

export type Surprise = 'bugs' | 'thirsty' | 'walk' | 'hungry' | 'firststeps';
export const SURPRISE_TEXT: Record<Surprise, { title: string; hint: string }> = {
  bugs: { title: 'Bugs on the leaves!', hint: 'Squish them all before time runs out.' },
  thirsty: { title: 'Thirsty day!', hint: 'Drag the watering can onto it, fast.' },
  walk: { title: 'Wants a walk!', hint: 'Hold the walk button until the path is done.' },
  hungry: { title: 'Snack attack!', hint: 'Tap the treats to catch them before they drop.' },
  firststeps: { title: 'First steps!', hint: 'Cheer the baby on: tap each step as it happens.' },
};
function hash(str: string) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
/** One surprise some days (about 3 in 4), picked from the date so it is the same all day. */
export function surpriseFor(g: Grow): Surprise | null {
  const h = hash(g.id + localDateKey(new Date(now())));
  if (h % 4 === 0 || dayNumber(g) === 1) return null;
  const grp = KINDS[g.kind].group; const gd = growthDays(g);
  const list: Surprise[] = grp === 'plant' ? ['bugs', 'thirsty'] : grp === 'pet' ? ['walk', 'hungry'] : gd >= 60 && gd < 300 ? ['firststeps', 'walk'] : ['walk', 'hungry'];
  return list[(h >> 3) % list.length];
}

/** Name ideas shown prefilled when starting a grow (player can change it). */
export const NAME_IDEAS: Record<Kind, string[]> = {
  sunflower: ['Sunny', 'Goldie', 'Sunshine', 'Big Bloom'],
  mango: ['Mango Joe', 'Sweetie', 'Island Tree', 'Juicy'],
  money: ['Lucky', 'Bag Tree', 'Rich Leaf', 'Bread'],
  herb: ['Greenie', 'Leafy', 'Big Green', 'Kush Kid'],
  puppy: ['Buddy', 'Bella', 'Rocky', 'Coco'],
  kitten: ['Whiskers', 'Mittens', 'Luna', 'Shadow'],
  bunny: ['Hop', 'Cotton', 'Thumper', 'Snowball'],
  family: ['The Fam', 'Our House', 'Team Us', 'Love Crew'],
};
export function nameIdea(kind: Kind, avoid?: string) {
  const list = NAME_IDEAS[kind].filter((n) => n !== avoid);
  return list[Math.floor(Math.random() * list.length)] ?? KINDS[kind].label;
}
/** True when the player never picked a name (still the plain kind label). */
export const needsName = (kind: Kind, name: string) => name.trim().toLowerCase() === KINDS[kind].label.toLowerCase();
export const cleanName = (s: string) => s.replace(/[<>]/g, '').slice(0, 18);
