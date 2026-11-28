// Buddy Battles: turn-based fights between friends' AR buddies (Walk With Me buddies, same levels + gear).
// Online battles are resolved server-side (supabase migration 20261128030000); the math below mirrors
// sanitize_battle_buddy / battle_hit / battle_next_charge exactly so Practice vs Ozone AI plays the same.
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { getBuddy } from '@/lib/buddyLevels';
import { SHOP, VAULT, wornBy } from '@/lib/buddyShop';
import type { PersonaId } from '@/lib/characters';

export type Move = 'strike' | 'charge' | 'guard' | 'signature';
export const MOVES: Move[] = ['strike', 'charge', 'guard', 'signature'];
export const MAX_TURNS = 30;
export const MAX_WAGER = 100;

export const BUDDY_IDS: PersonaId[] = ['ozone', 'volt', 'ember', 'nova'];
export const BUDDY_INFO: Record<PersonaId, { name: string; img: string; sig: string; fx: string; color: string }> = {
  ozone: { name: 'Ozone', img: '/assets/ar/ozone.webp', sig: 'Signal Orb Toss', fx: 'orb', color: '#5cff9d' },
  volt: { name: 'Volt', img: '/assets/ar/volt.webp', sig: 'Lightning Dash', fx: 'zap', color: '#ffe14d' },
  ember: { name: 'Ember', img: '/assets/ar/ember.webp', sig: 'Fire Spin', fx: 'flame', color: '#ff7a2f' },
  nova: { name: 'Nova', img: '/assets/ar/nova.webp', sig: 'Star Float', fx: 'float', color: '#b07bff' },
};
export const buddyInfo = (id?: string | null) => BUDDY_INFO[(BUDDY_IDS.includes(id as PersonaId) ? id : 'ozone') as PersonaId];

export type Fighter = { buddy: PersonaId; level: number; gear: string[]; power: number; hp: number; atk: number; def: number };

const VAULT_IDS = new Set(VAULT.map((i) => i.id));
const KNOWN = new Set([...SHOP, ...VAULT].map((i) => i.id));

/** Same as SQL sanitize_battle_buddy. */
export function makeFighter(buddy: string, level: number, gear: string[]): Fighter {
  const b = (BUDDY_IDS.includes(buddy as PersonaId) ? buddy : 'ozone') as PersonaId;
  const lv = Math.min(20, Math.max(1, Math.floor(level || 1)));
  const slots = new Set<string>(); const g: string[] = []; let power = 0;
  for (const id of gear) {
    if (!KNOWN.has(id)) continue;
    const s = id.split('_')[0];
    if (slots.has(s)) continue;
    slots.add(s); g.push(id); power += VAULT_IDS.has(id) ? 2 : 1;
  }
  return { buddy: b, level: lv, gear: g, power, hp: 80 + lv * 4 + power * 3, atk: 10 + lv + power, def: 4 + Math.floor(lv / 2) + power };
}

const PICK_KEY = 'ozone_ar_buddy_pick';
export function defaultBuddy(): PersonaId {
  try { const v = localStorage.getItem(PICK_KEY); if (BUDDY_IDS.includes(v as PersonaId)) return v as PersonaId; } catch { /* ignore */ }
  return 'ozone';
}
/** The player's buddy as it is on this device: level from buddyLevels, gear from the buddy shop. */
export function mySnapshot(buddy: PersonaId) {
  const level = getBuddy(buddy).level;
  const gear = Object.values(wornBy(buddy)).filter(Boolean) as string[];
  return { buddy, level, gear, fighter: makeFighter(buddy, level, gear) };
}

export const baseDamage = (a: Fighter, d: Fighter) => Math.max(4, 6 + a.atk - d.def);
/** Same as SQL battle_hit. */
export function hit(m: Move, other: Move, charge: number, d: number): number {
  if (m === 'strike') return other === 'guard' ? 0 : other === 'charge' ? Math.floor(d * 1.5) : d;
  if (m === 'guard') return other === 'strike' ? Math.floor(d * 0.5) : 0;
  if (m === 'signature') return Math.floor(d * (1.4 + 0.6 * Math.min(Math.max(charge, 0), 3)) * (other === 'guard' ? 0.5 : 1));
  return 0;
}
/** Same as SQL battle_next_charge. */
export function nextCharge(m: Move, other: Move, charge: number): number {
  if (m === 'charge') return other === 'strike' ? charge : other === 'guard' ? Math.min(3, charge + 2) : Math.min(3, charge + 1);
  if (m === 'signature') return 0;
  return charge;
}
export const effective = (m: Move, charge: number): Move => (m === 'signature' && charge < 1 ? 'strike' : m);

export type Side = { f: Fighter; hp: number; charge: number };
export type TurnResult = { aMove: Move; bMove: Move; aDmg: number; bDmg: number; a: Side; b: Side };
/** Resolve one turn locally (practice). a = player, b = AI. */
export function resolveTurn(a: Side, b: Side, am: Move, bm: Move): TurnResult {
  const ae = effective(am, a.charge), be = effective(bm, b.charge);
  const aDmg = hit(ae, be, a.charge, baseDamage(a.f, b.f));
  const bDmg = hit(be, ae, b.charge, baseDamage(b.f, a.f));
  return {
    aMove: ae, bMove: be, aDmg, bDmg,
    a: { ...a, hp: Math.max(0, a.hp - bDmg), charge: nextCharge(ae, be, a.charge) },
    b: { ...b, hp: Math.max(0, b.hp - aDmg), charge: nextCharge(be, ae, b.charge) },
  };
}

/** Ozone AI: reads the board a little, stays beatable. */
export function aiMove(me: Side, foe: Side, history: Move[]): Move {
  const r = Math.random();
  if (me.charge >= 2 && r < 0.6) return 'signature';
  if (me.charge >= 1 && foe.hp <= baseDamage(me.f, foe.f) * 2 && r < 0.7) return 'signature';
  if (foe.charge >= 2 && r < 0.45) return 'guard';
  const last = history[history.length - 1];
  if (last === 'charge' && r < 0.4) return 'strike';
  if (last === 'guard' && r < 0.4) return 'charge';
  if (last === 'strike' && r < 0.35) return 'guard';
  const pool: Move[] = me.charge > 0 ? ['strike', 'strike', 'charge', 'guard', 'signature'] : ['strike', 'strike', 'charge', 'charge', 'guard'];
  return pool[Math.floor(Math.random() * pool.length)];
}

export const MOVE_INFO: Record<Move, { label: string; icon: string; tip: string }> = {
  strike: { label: 'Strike', icon: '👊', tip: 'Beats Charge · blocked by Guard' },
  charge: { label: 'Charge', icon: '⚡', tip: 'Powers your Signature · beats Guard · Strike interrupts it' },
  guard: { label: 'Guard', icon: '🛡️', tip: 'Blocks Strike and counters · halves Signature' },
  signature: { label: 'Signature', icon: '🌟', tip: 'Big hit, stronger per charge · needs 1+ charge' },
};

// ---------------------------------------------------------------- online
export type Battle = {
  id: string; challenger: string; opponent: string;
  status: 'pending' | 'active' | 'done' | 'declined' | 'cancelled' | 'expired';
  wager: number; c_buddy: Fighter; o_buddy: Fighter | null;
  c_max: number; o_max: number | null; c_hp: number; o_hp: number | null; c_charge: number; o_charge: number;
  turn: number; c_ready: boolean; o_ready: boolean; winner: string | null; result: string | null;
  turn_started_at: string | null; created_at: string; updated_at: string; ended_at: string | null;
};
export type BattleTurn = { battle_id: string; turn: number; c_move: Move; o_move: Move; c_dmg: number; o_dmg: number; c_hp: number; o_hp: number; c_charge: number; o_charge: number };

const COLS = 'id, challenger, opponent, status, wager, c_buddy, o_buddy, c_max, o_max, c_hp, o_hp, c_charge, o_charge, turn, c_ready, o_ready, winner, result, turn_started_at, created_at, updated_at, ended_at';
const rpc = async <T,>(fn: string, args: Record<string, unknown>): Promise<T> => {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
};

export async function fetchMyBattles(userId: string): Promise<Battle[]> {
  const { data, error } = await supabase.from('buddy_battles').select(COLS)
    .or(`challenger.eq.${userId},opponent.eq.${userId}`).order('updated_at', { ascending: false }).limit(40);
  if (error) throw error;
  return (data ?? []) as Battle[];
}
export async function fetchBattle(id: string): Promise<Battle | null> {
  const { data } = await supabase.from('buddy_battles').select(COLS).eq('id', id).maybeSingle();
  return (data as Battle) ?? null;
}
export async function fetchTurns(id: string): Promise<BattleTurn[]> {
  const { data } = await supabase.from('battle_turns').select('*').eq('battle_id', id).order('turn');
  return (data ?? []) as BattleTurn[];
}
export const createBattle = (opponent: string, wager: number, buddy: PersonaId, playerId: string) => {
  const s = mySnapshot(buddy);
  return rpc<string>('create_buddy_battle', { p_opponent: opponent, p_wager: wager, p_buddy: buddy, p_level: s.level, p_gear: s.gear, p_player_id: playerId || null });
};
export const respondBattle = (id: string, accept: boolean, buddy: PersonaId, playerId: string) => {
  const s = mySnapshot(buddy);
  return rpc<string>('respond_buddy_battle', { p_battle: id, p_accept: accept, p_buddy: buddy, p_level: s.level, p_gear: s.gear, p_player_id: playerId || null });
};
export const cancelBattle = (id: string) => rpc<void>('cancel_buddy_battle', { p_battle: id });
export const forfeitBattle = (id: string) => rpc<void>('forfeit_buddy_battle', { p_battle: id });
export const submitMove = (id: string, move: Move) => rpc<{ resolved: boolean; turn: number; done?: boolean; winner?: string | null }>('submit_battle_move', { p_battle: id, p_move: move });
export const claimTimeout = (id: string) => rpc<void>('claim_battle_timeout', { p_battle: id });

/** Push the other player (challenge / your move / result). Best effort. */
export async function notifyBattle(battleId: string) {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    await fetch('/api/game-notify', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token ?? ''}` }, body: JSON.stringify({ kind: 'battle', battleId }) });
  } catch { /* best effort */ }
}

export async function usernamesFor(ids: string[]): Promise<Record<string, string>> {
  const uniq = [...new Set(ids.filter(Boolean))];
  if (!uniq.length) return {};
  const { data } = await supabase.from('profiles').select('id, username').in('id', uniq);
  return Object.fromEntries((data ?? []).map((p: { id: string; username: string | null }) => [p.id, p.username ?? 'Player']));
}

/** Friends + crew mates (both directions), for the challenge list and ghosts. */
export async function fetchGameFriends(userId: string): Promise<{ id: string; username: string }[]> {
  const ids = new Set<string>();
  try {
    const { data } = await supabase.from('friendships').select('user_id, friend_id').or(`user_id.eq.${userId},friend_id.eq.${userId}`);
    (data ?? []).forEach((r: { user_id: string; friend_id: string }) => ids.add(r.user_id === userId ? r.friend_id : r.user_id));
  } catch { /* ignore */ }
  try {
    const { data: mine } = await supabase.from('crew_members').select('crew_id').eq('user_id', userId);
    const crewIds = (mine ?? []).map((m: { crew_id: string }) => m.crew_id);
    if (crewIds.length) {
      const { data: mates } = await supabase.from('crew_members').select('user_id').in('crew_id', crewIds);
      (mates ?? []).forEach((m: { user_id: string }) => ids.add(m.user_id));
    }
  } catch { /* ignore */ }
  ids.delete(userId);
  const names = await usernamesFor([...ids]);
  return [...ids].map((id) => ({ id, username: names[id] ?? 'Player' })).sort((a, b) => a.username.localeCompare(b.username));
}

/** Pending challenges to me + battles waiting on my move. Live via realtime + 60 s poll. */
export function useBattleBadge(userId: string | undefined, paused = false) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!userId) { setN(0); return; }
    let alive = true;
    const check = async () => {
      const { data, error } = await supabase.rpc('my_battle_badge');
      if (alive && !error) setN(Number(data) || 0);
    };
    check();
    const t = window.setInterval(check, 60000);
    const ch = supabase.channel(`battle-badge-${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'buddy_battles' }, () => { check(); })
      .subscribe();
    return () => { alive = false; window.clearInterval(t); supabase.removeChannel(ch); };
  }, [userId, paused]);
  return n;
}
