// Walk treasure: while you walk, your AR buddies find coins and rare gems.
// Collectibles are just for fun and buddy XP. They are never sparks or cash.
import { useSyncExternalStore } from 'react';

export type TreasureId = 'coin' | 'ruby' | 'diamond' | 'rainbow';
export type TreasureDef = { id: TreasureId; name: string; icon: string; rarity: 'Common' | 'Rare' | 'Epic' | 'Legendary'; weight: number; xp: number; color: string };

export const TREASURES: TreasureDef[] = [
  { id: 'coin', name: 'Gold coin', icon: '🪙', rarity: 'Common', weight: 72, xp: 1, color: '#ffd23f' },
  { id: 'ruby', name: 'Ruby', icon: '♦️', rarity: 'Rare', weight: 20, xp: 5, color: '#ff3b5c' },
  { id: 'diamond', name: 'Diamond', icon: '💎', rarity: 'Epic', weight: 7, xp: 15, color: '#7fe3ff' },
  { id: 'rainbow', name: 'Rainbow star gem', icon: '🌈', rarity: 'Legendary', weight: 1, xp: 50, color: '#d38bff' },
];
export const treasureById = (id: TreasureId) => TREASURES.find((t) => t.id === id)!;

export const STEPS_PER_FIND = 12;
const DAILY_CAP = 250;
const KEY = 'ozone_treasure_v1';

type Stash = { counts: Record<TreasureId, number>; day: string; today: number };
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
const empty = (): Stash => ({ counts: { coin: 0, ruby: 0, diamond: 0, rainbow: 0 }, day: today(), today: 0 });

let stash: Stash = (() => { try { const s = JSON.parse(localStorage.getItem(KEY) || 'null'); return s?.counts ? { ...empty(), ...s, counts: { ...empty().counts, ...s.counts } } : empty(); } catch { return empty(); } })();
const listeners = new Set<() => void>();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(stash)); } catch { /* ignore */ } listeners.forEach((l) => l()); };

/** Roll one find. Returns null once today's cap is reached. */
export function rollTreasure(rand = Math.random): TreasureDef | null {
  if (stash.day !== today()) stash = { ...stash, day: today(), today: 0 };
  if (stash.today >= DAILY_CAP) return null;
  const total = TREASURES.reduce((s, t) => s + t.weight, 0);
  let r = rand() * total;
  const t = TREASURES.find((x) => (r -= x.weight) < 0) ?? TREASURES[0];
  stash = { ...stash, today: stash.today + 1, counts: { ...stash.counts, [t.id]: stash.counts[t.id] + 1 } };
  save();
  return t;
}

export function useTreasure() {
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => stash);
}
/** Spend treasure if the stash covers the whole price. Returns false (and spends nothing) otherwise. */
export function spendTreasure(price: Partial<Record<TreasureId, number>>): boolean {
  const entries = Object.entries(price) as [TreasureId, number][];
  if (entries.some(([id, n]) => (stash.counts[id] ?? 0) < n)) return false;
  const counts = { ...stash.counts };
  for (const [id, n] of entries) counts[id] -= n;
  stash = { ...stash, counts }; save();
  return true;
}
export const canAfford = (price: Partial<Record<TreasureId, number>>) => (Object.entries(price) as [TreasureId, number][]).every(([id, n]) => (stash.counts[id] ?? 0) >= n);
export const treasureCapReached = () => stash.day === today() && stash.today >= DAILY_CAP;
