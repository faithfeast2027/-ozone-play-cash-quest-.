// Buddy leveling: each AR buddy earns XP from steps, drops, and moves, levels up, and unlocks new moves.
// Stored on-device in localStorage (no DB tables), same approach as player quests in progress.ts.
import type { PersonaId } from '@/lib/characters';

export const MAX_LEVEL = 20;
const KEY = 'ozone_buddy_levels_v1';

export type Unlock = { level: number; id: string; label: string; kind: 'dance' | 'trail' | 'aura' | 'evolve' };
export const UNLOCKS: Unlock[] = [
  { level: 3, id: 'moonwalk', label: 'Moonwalk dance', kind: 'dance' },
  { level: 5, id: 'robot', label: 'Robot dance', kind: 'dance' },
  { level: 7, id: 'trail', label: 'Sparkle trail', kind: 'trail' },
  { level: 10, id: 'aura', label: 'Power aura', kind: 'aura' },
  { level: 13, id: 'helicopter', label: 'Helicopter spin', kind: 'dance' },
  { level: 20, id: 'evolved', label: 'Evolved form', kind: 'evolve' },
];

/** XP needed to go from `level` to `level + 1`. */
export const xpToNext = (level: number) => 60 + 40 * level;

export type BuddyProgress = { xp: number; level: number; day: string; tapXp: number };
type Store = Partial<Record<PersonaId, BuddyProgress>>;

const today = () => new Date().toLocaleDateString('en-CA');
const load = (): Store => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };
const save = (s: Store) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* ignore */ } };

export function getBuddy(id: PersonaId): BuddyProgress {
  const b = load()[id] ?? { xp: 0, level: 1, day: today(), tapXp: 0 };
  if (b.day !== today()) return { ...b, day: today(), tapXp: 0 };
  return b;
}

export const unlocked = (level: number) => UNLOCKS.filter((u) => u.level <= level);
export const nextUnlock = (level: number) => UNLOCKS.find((u) => u.level > level) ?? null;
export const has = (level: number, id: string) => UNLOCKS.some((u) => u.id === id && u.level <= level);

const TAP_DAILY_CAP = 40;

/**
 * Add XP to a buddy. `tap` XP (signature moves, dance breaks) is capped per day so taps can't be farmed.
 * Returns the new progress and any unlocks gained by leveling up.
 */
export function addXp(id: PersonaId, amount: number, tap = false): { progress: BuddyProgress; leveled: number[]; gained: Unlock[] } {
  const s = load();
  const b = getBuddy(id);
  let add = Math.max(0, Math.floor(amount));
  if (tap) { add = Math.min(add, Math.max(0, TAP_DAILY_CAP - b.tapXp)); b.tapXp += add; }
  const leveled: number[] = [];
  if (b.level < MAX_LEVEL) {
    b.xp += add;
    while (b.level < MAX_LEVEL && b.xp >= xpToNext(b.level)) { b.xp -= xpToNext(b.level); b.level += 1; leveled.push(b.level); }
    if (b.level >= MAX_LEVEL) b.xp = 0;
  }
  s[id] = b; save(s);
  const gained = UNLOCKS.filter((u) => leveled.includes(u.level));
  return { progress: b, leveled, gained };
}

export function allBuddies(ids: PersonaId[]): Record<string, BuddyProgress> {
  return Object.fromEntries(ids.map((i) => [i, getBuddy(i)]));
}
