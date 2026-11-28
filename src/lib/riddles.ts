// AI Riddle Hunts: client wrappers. /api/riddle hides a riddle at a real nearby place (server-side only);
// hints, warmer/colder checks and solving are Supabase RPCs that never reveal where the target is.
import { supabase } from '@/lib/supabase';

export type Hunt = {
  id: string; status: 'active' | 'solved' | 'abandoned' | 'expired'; riddle: string; hints: string[];
  hints_used: number; max_hints: number; hint_radius_m: number; reward_now: number; reward?: number | null;
  created_at: string; expires_at: string; place?: string | null; kind?: string | null;
};
export type HuntsToday = { used: number; max: number; active: Hunt | null; history: Hunt[] };
export type Warmth = 'start' | 'warmer' | 'colder' | 'same' | 'hot' | 'here' | 'wait' | 'weak' | 'glitch';

const msg = (e: unknown) => (e && typeof e === 'object' && 'message' in e ? String((e as { message: string }).message) : 'Something went wrong. Try again.');
async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args ?? {});
  if (error) throw new Error(msg(error));
  return data as T;
}

export const huntsToday = () => rpc<HuntsToday>('riddle_hunts_today');
export const revealHint = (id: string) => rpc<Hunt>('reveal_riddle_hint', { p_hunt: id });
export const abandonHunt = (id: string) => rpc<Hunt>('abandon_riddle', { p_hunt: id });
export const checkWarmth = (id: string, lat: number, lng: number, acc: number) =>
  rpc<{ signal: Warmth; retry_in?: number }>('check_riddle_warmth', { p_hunt: id, p_lat: lat, p_lng: lng, p_acc: acc });
export const solveRiddle = (id: string, lat: number, lng: number, acc: number, playerId?: string) =>
  rpc<{ solved: boolean; hot?: boolean; reward?: number; hunt?: Hunt }>('solve_riddle', { p_hunt: id, p_lat: lat, p_lng: lng, p_acc: acc, p_player_id: playerId || null });

export async function startHunt(lat: number, lng: number, acc: number): Promise<{ hunt: Hunt; resumed?: boolean }> {
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch('/api/riddle', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token ?? ''}` },
    body: JSON.stringify({ lat, lng, acc }),
  });
  const body = (await res.json().catch(() => ({}))) as { hunt?: Hunt; resumed?: boolean; error?: string };
  if (!res.ok || !body.hunt) throw new Error(body.error || 'Ozone lost signal. Try again.');
  return { hunt: body.hunt, resumed: body.resumed };
}

export const WARMTH_TEXT: Record<Warmth, { label: string; icon: string; tone: string }> = {
  start: { label: 'Signal locked. Start walking!', icon: '📡', tone: 'neutral' },
  warmer: { label: 'Getting warmer!', icon: '🔥', tone: 'warm' },
  colder: { label: 'Getting colder…', icon: '🧊', tone: 'cold' },
  same: { label: 'About the same. Try another way.', icon: '〰️', tone: 'neutral' },
  hot: { label: 'Super hot! You are really close.', icon: '🌋', tone: 'hot' },
  here: { label: 'You are here! Open the chest!', icon: '🎯', tone: 'hot' },
  wait: { label: 'Recharging the compass…', icon: '⏳', tone: 'neutral' },
  weak: { label: 'GPS signal is weak. Step into the open.', icon: '📶', tone: 'neutral' },
  glitch: { label: 'Whoa, that was fast. Compass recalibrating.', icon: '🌀', tone: 'neutral' },
};
