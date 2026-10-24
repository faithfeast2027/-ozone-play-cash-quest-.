// Buddy cosmetics shop. Items cost sparks (spent server-side through apply_spark_event, which
// validates the balance). Ownership + what each buddy wears live in localStorage and ride cloud save.
import { useSyncExternalStore } from 'react';
import { creditSparks, fetchWallet, getActivePlayerId } from '@/lib/supabase';
import { spendTreasure, type TreasureId } from '@/lib/treasure';

export type Slot = 'hat' | 'face' | 'glow';
export type ShopItem = { id: string; slot: Slot; name: string; icon: string; cost: number; color?: string; treasure?: Partial<Record<TreasureId, number>>; rainbow?: boolean };
export const SHOP: ShopItem[] = [
  { id: 'hat_cap', slot: 'hat', name: 'Ball Cap', icon: '🧢', cost: 40 },
  { id: 'hat_party', slot: 'hat', name: 'Party Hat', icon: '🥳', cost: 60 },
  { id: 'hat_cowboy', slot: 'hat', name: 'Cowboy Hat', icon: '🤠', cost: 90 },
  { id: 'hat_top', slot: 'hat', name: 'Top Hat', icon: '🎩', cost: 120 },
  { id: 'hat_halo', slot: 'hat', name: 'Halo', icon: '😇', cost: 200 },
  { id: 'face_shades', slot: 'face', name: 'Shades', icon: '🕶️', cost: 50 },
  { id: 'face_specs', slot: 'face', name: 'Nerd Specs', icon: '👓', cost: 50 },
  { id: 'face_star', slot: 'face', name: 'Star Eyes', icon: '🤩', cost: 110 },
  { id: 'glow_ozone', slot: 'glow', name: 'Ozone Glow', icon: '💚', cost: 80, color: '#5cff9d' },
  { id: 'glow_fire', slot: 'glow', name: 'Fire Glow', icon: '🔥', cost: 100, color: '#ff7a2f' },
  { id: 'glow_ice', slot: 'glow', name: 'Ice Glow', icon: '🧊', cost: 100, color: '#6fd8ff' },
  { id: 'glow_royal', slot: 'glow', name: 'Royal Glow', icon: '💜', cost: 150, color: '#b07bff' },
];
/** Treasure vault: exclusive gear only buyable with walk treasure (never sparks). */
export const VAULT: ShopItem[] = [
  { id: 'hat_gold_crown', slot: 'hat', name: 'Gold Crown', icon: '👑', cost: 0, treasure: { coin: 150 } },
  { id: 'face_ruby_goggles', slot: 'face', name: 'Ruby Goggles', icon: '🥽', cost: 0, treasure: { ruby: 20 } },
  { id: 'glow_ruby', slot: 'glow', name: 'Ruby Glow', icon: '♦️', cost: 0, color: '#ff3b5c', treasure: { ruby: 30 } },
  { id: 'hat_diamond_tiara', slot: 'hat', name: 'Diamond Tiara', icon: '💎', cost: 0, treasure: { diamond: 12 } },
  { id: 'glow_diamond', slot: 'glow', name: 'Diamond Glow', icon: '💠', cost: 0, color: '#7fe3ff', treasure: { diamond: 10 } },
  { id: 'glow_rainbow', slot: 'glow', name: 'Rainbow Aura', icon: '🌈', cost: 0, color: '#ff5ad1', rainbow: true, treasure: { rainbow: 2 } },
];
const HAT_ICON: Record<string, string> = { hat_cap: '🧢', hat_party: '🎉', hat_cowboy: '🤠', hat_top: '🎩', hat_halo: '✨', hat_gold_crown: '👑', hat_diamond_tiara: '💎' };
const FACE_ICON: Record<string, string> = { face_shades: '🕶️', face_specs: '👓', face_star: '⭐', face_ruby_goggles: '🥽' };
export const wornIcon = (item: ShopItem) => (item.slot === 'hat' ? HAT_ICON[item.id] : item.slot === 'face' ? FACE_ICON[item.id] : item.icon);
export const itemById = (id?: string | null) => SHOP.find((i) => i.id === id) ?? VAULT.find((i) => i.id === id) ?? null;

type State = { owned: string[]; worn: Record<string, Partial<Record<Slot, string>>> };
const KEY = 'ozone_buddy_shop_v1';
const load = (): State => { try { const s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (s?.owned) return { owned: s.owned, worn: s.worn ?? {} }; } catch { /* ignore */ } return { owned: [], worn: {} }; };
let state = load();
const subs = new Set<() => void>();
const commit = (next: State) => { state = next; try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* ignore */ } subs.forEach((f) => f()); };
export const useShop = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => state);
export const wornBy = (buddy: string) => state.worn[buddy] ?? {};

/** Toggle an owned item on a buddy (one item per slot). */
export function wear(buddy: string, item: ShopItem) {
  if (!state.owned.includes(item.id)) return;
  const cur = { ...(state.worn[buddy] ?? {}) };
  if (cur[item.slot] === item.id) delete cur[item.slot]; else cur[item.slot] = item.id;
  commit({ ...state, worn: { ...state.worn, [buddy]: cur } });
}

export async function sparkBalance(): Promise<number | null> {
  const pid = getActivePlayerId(); if (!pid) return null;
  try { return (await fetchWallet(pid))?.sparks ?? 0; } catch { return null; }
}

/** Buy a vault item with walk treasure, then put it on the buddy. */
export function buyWithTreasure(item: ShopItem, buddy: string) {
  if (state.owned.includes(item.id)) { wear(buddy, item); return; }
  if (!item.treasure || !spendTreasure(item.treasure)) throw new Error('Not enough treasure yet. Keep walking!');
  commit({ ...state, owned: [...state.owned, item.id] });
  wear(buddy, item);
}

/** Buy with sparks, then put it on the buddy. Throws a friendly message on failure. */
export async function buy(item: ShopItem, buddy: string) {
  if (state.owned.includes(item.id)) { wear(buddy, item); return; }
  const pid = getActivePlayerId();
  if (!pid) throw new Error('Sign in to shop with your sparks.');
  try { await creditSparks(pid, -item.cost, 'character_purchase', `buddy_shop:${item.id}`); }
  catch (e) { const m = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e); throw new Error(/not enough/i.test(m) ? 'Not enough sparks yet. Grab some drops!' : 'Purchase failed. Try again.'); }
  commit({ ...state, owned: [...state.owned, item.id] });
  wear(buddy, item);
}
