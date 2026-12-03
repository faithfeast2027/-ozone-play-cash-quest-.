// Egg Hatching: client wrappers for the hatchery RPCs + buddy variant looks.
// The server decides everything that matters (egg tier, check-in progress, what hatches); this file only
// calls the RPCs, describes variants, and mirrors the worn looks to localStorage so AR buddies can show them.
import type { CSSProperties } from 'react';
import { useSyncExternalStore } from 'react';
import { supabase } from '@/lib/supabase';

export type EggTier = 'common' | 'rare' | 'legendary';
export type Creature = 'ozone' | 'volt' | 'ember' | 'nova' | 'zephy' | 'lumo';
export type VariantColor = 'classic' | 'aqua' | 'rose' | 'lime' | 'gold' | 'shadow';
export type Aura = 'spark' | 'frost' | 'flame' | 'night' | 'rain';
export type Egg = {
  id: string; tier: EggTier; km: number; condition: 'night' | 'rain' | null; source: 'daily' | 'checkin';
  status: 'stored' | 'incubating' | 'hatched'; found_at: string; incubate_started_at: string | null; hatched_at: string | null;
  creature: Creature | null; color: VariantColor | null; aura: Aura | null; shiny: boolean; walked_m: number | null;
};
export type HatcheryState = {
  eggs: Egg[]; collection: Egg[]; looks: Partial<Record<string, Egg>>; daily_claimed: boolean;
  checkin_eggs_today: number; night_now: boolean; max_incubating: number; max_stored: number; checkin_cap: number;
};

export const TIER_INFO: Record<EggTier, { name: string; km: number; color: string; spot: string }> = {
  common: { name: 'Common', km: 2, color: '#b9f17b', spot: '#5c9e3a' },
  rare: { name: 'Rare', km: 5, color: '#6fd8ff', spot: '#2c6fb3' },
  legendary: { name: 'Legendary', km: 10, color: '#ffb84d', spot: '#c45cff' },
};
export const CREATURE_INFO: Record<Creature, { name: string; img?: string; blurb: string }> = {
  ozone: { name: 'Ozone', img: '/assets/ar/ozone.webp', blurb: 'Your hype field buddy' },
  volt: { name: 'Volt', img: '/assets/ar/volt.webp', blurb: 'Electric speedster' },
  ember: { name: 'Ember', img: '/assets/ar/ember.webp', blurb: 'Fiery streak keeper' },
  nova: { name: 'Nova', img: '/assets/ar/nova.webp', blurb: 'Cosmic strategist' },
  zephy: { name: 'Zephy', blurb: 'Hatch-only cloud sprite that rides the ozone breeze' },
  lumo: { name: 'Lumo', blurb: 'Hatch-only glow jelly that floats through the night' },
};
export const isBuddy = (c: Creature | null | undefined): c is 'ozone' | 'volt' | 'ember' | 'nova' => c === 'ozone' || c === 'volt' || c === 'ember' || c === 'nova';

export const COLOR_INFO: Record<VariantColor, { name: string; filter: string }> = {
  classic: { name: 'Classic', filter: '' },
  aqua: { name: 'Aqua', filter: 'hue-rotate(165deg) saturate(1.25)' },
  rose: { name: 'Rose', filter: 'hue-rotate(295deg) saturate(1.35)' },
  lime: { name: 'Lime', filter: 'hue-rotate(80deg) saturate(1.3)' },
  gold: { name: 'Gold', filter: 'sepia(.55) saturate(2.1) hue-rotate(-12deg) brightness(1.08)' },
  shadow: { name: 'Shadow', filter: 'grayscale(.55) brightness(.78) contrast(1.25)' },
};
export const AURA_INFO: Record<Aura, { name: string; color: string; icon: string }> = {
  spark: { name: 'Spark aura', color: '#ffd84d', icon: '⚡' },
  frost: { name: 'Frost aura', color: '#7fe3ff', icon: '❄️' },
  flame: { name: 'Flame aura', color: '#ff7a2f', icon: '🔥' },
  night: { name: 'Moon aura', color: '#a98bff', icon: '🌙' },
  rain: { name: 'Rain aura', color: '#5fb3ff', icon: '🌧️' },
};

export const variantName = (e: Pick<Egg, 'color' | 'aura' | 'shiny'>) =>
  [e.shiny ? 'Shiny' : '', e.color && e.color !== 'classic' ? COLOR_INFO[e.color].name : '', e.aura ? AURA_INFO[e.aura].name.replace(' aura', '') : ''].filter(Boolean).join(' ') || 'Classic';

/** CSS filter for a variant (color + aura glow + shiny), merged after any existing filter. */
export function variantFilter(v: Pick<Egg, 'color' | 'aura' | 'shiny'>, base = 'drop-shadow(0 6px 10px rgba(0,0,0,.45))') {
  const parts = [v.color ? COLOR_INFO[v.color].filter : ''];
  if (v.shiny) parts.push('brightness(1.12) saturate(1.4) drop-shadow(0 0 5px #fff)');
  if (v.aura) { const c = AURA_INFO[v.aura].color; parts.push(`drop-shadow(0 0 10px ${c}) drop-shadow(0 0 20px ${c})`); }
  parts.push(base);
  return parts.filter(Boolean).join(' ');
}

// ---------------- RPCs ----------------
const msg = (e: unknown) => (e && typeof e === 'object' && 'message' in e ? String((e as { message: string }).message) : 'Something went wrong. Try again.');
async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args ?? {});
  if (error) throw new Error(msg(error));
  return data as T;
}
export async function fetchHatchery(): Promise<HatcheryState> {
  const s = await rpc<HatcheryState>('hatchery_state');
  syncLooks(s.looks);
  return s;
}
export const claimDailyEgg = () => rpc<{ claimed: boolean; reason?: string; egg?: Egg }>('claim_daily_egg');
export const startIncubation = (id: string) => rpc<Egg>('start_incubation', { p_egg: id });
export const hatchEgg = (id: string, weather?: string | null) => rpc<Egg>('hatch_egg', { p_egg: id, p_weather: weather ?? null });
export async function setBuddyLook(buddy: string, egg: Egg | null) {
  await rpc('set_buddy_look', { p_buddy: buddy, p_egg: egg?.id ?? null });
  const next = { ...looks };
  if (egg) next[buddy] = { id: egg.id, color: egg.color, aura: egg.aura, shiny: egg.shiny }; else delete next[buddy];
  commitLooks(next);
}

/** Call after a successful Live Map / AR check-in. Never throws; resolves to the found egg or null. */
export async function tryEggAfterCheckIn(playerId?: string): Promise<Egg | null> {
  try {
    const r = await rpc<{ egg: Egg | null }>('grant_egg_after_checkin', { p_player_id: playerId || null });
    if (r?.egg) { try { window.dispatchEvent(new Event(EGG_EVENT)); } catch { /* ignore */ } }
    return r?.egg ?? null;
  } catch { return null; }
}
export const EGG_EVENT = 'ozone-egg-found';

// ---------------- worn looks (mirrored for AR buddies) ----------------
type Look = Pick<Egg, 'color' | 'aura' | 'shiny'> & { id: string };
const LOOK_KEY = 'ozone_hatch_looks_v1';
let looks: Record<string, Look> = (() => { try { return JSON.parse(localStorage.getItem(LOOK_KEY) || '{}') ?? {}; } catch { return {}; } })();
const subs = new Set<() => void>();
function commitLooks(next: Record<string, Look>) {
  looks = next;
  try { localStorage.setItem(LOOK_KEY, JSON.stringify(looks)); } catch { /* ignore */ }
  subs.forEach((f) => f());
}
function syncLooks(server: Partial<Record<string, Egg>>) {
  const next: Record<string, Look> = {};
  for (const [b, e] of Object.entries(server ?? {})) if (e) next[b] = { id: e.id, color: e.color, aura: e.aura, shiny: e.shiny };
  if (JSON.stringify(next) !== JSON.stringify(looks)) commitLooks(next);
}
export const useBuddyLooks = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => looks);

/**
 * Wraps an AR buddy <img>'s className/style with its worn hatched look (if any).
 * Usage: <img {...withLook(looks, id, className, style)} />
 */
export function withLook(all: Record<string, Look>, buddy: string, className?: string, style?: CSSProperties): { className?: string; style?: CSSProperties } {
  const l = all[buddy];
  if (!l) return { className, style };
  const base = typeof style?.filter === 'string' ? style.filter : 'drop-shadow(0 6px 10px rgba(0,0,0,.45))';
  return { className: [className, 'hatch-look'].filter(Boolean).join(' '), style: { ...style, filter: variantFilter(l, base) } };
}

export const walkedPct = (e: Egg) => Math.min(1, (e.walked_m ?? 0) / (e.km * 1000));

/** Eggs hatch from Live Map check-ins: each check-in banks 500 m, so 1 km = 2 check-ins. */
export const CHECKIN_M = 500;
export const checkinsNeeded = (km: number) => km * 2;
export const checkinsDone = (e: Egg) => Math.floor((e.walked_m ?? 0) / CHECKIN_M);
export const checkinLabel = (km: number) => `${checkinsNeeded(km)} check-ins`;
