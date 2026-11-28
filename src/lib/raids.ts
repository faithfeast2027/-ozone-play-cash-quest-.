// AR Boss Raids: client helpers. Server rules live in hit_boss / spawn_boss_raid
// (supabase/migrations/20261128020000_boss_raids_night_hunts.sql).
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { allBuddies } from '@/lib/buddyLevels';

export type BossType = 'smog_king' | 'static_titan' | 'gloom_golem';
export type Boss = { id: BossType; name: string; color: string; glow: string; eye: string; tagline: string };
export const BOSSES: Record<BossType, Boss> = {
  smog_king: { id: 'smog_king', name: 'Smog King', color: '#8a8f6a', glow: '#d6ff6b', eye: '#ffef5a', tagline: 'Crowned in exhaust. Clear the air!' },
  static_titan: { id: 'static_titan', name: 'Static Titan', color: '#3b5bd6', glow: '#6be4ff', eye: '#ffffff', tagline: 'Crackling with stolen signal.' },
  gloom_golem: { id: 'gloom_golem', name: 'Gloom Golem', color: '#5b2a6e', glow: '#ff4f9a', eye: '#ff8fbd', tagline: 'Built from every grey Monday.' },
};
export const RAID_RANGE_M = 80;
export const MAX_TAPS_PER_PLAYER = 300;

export type Raid = {
  id: string; boss_type: BossType; place_name: string; lat: number; lng: number;
  max_hp: number; hp: number; loot: number; status: 'live' | 'defeated' | 'expired';
  mvp_name: string | null; ends_at: string; created_at: string;
};
export type RaidHit = { user_id: string; username: string | null; damage: number; taps: number; reward: number; is_mvp: boolean };
export type HitResult = { status: 'live' | 'defeated'; hp: number; max_hp: number; dealt: number; taps_used: number; my_damage: number; my_taps: number; reward?: number; mvp_name?: string; is_mvp?: boolean; per_hit?: number };

const RAID_COLS = 'id, boss_type, place_name, lat, lng, max_hp, hp, loot, status, mvp_name, ends_at, created_at';
export const isLive = (r?: Raid | null) => !!r && r.status === 'live' && new Date(r.ends_at).getTime() > Date.now() && r.hp > 0;

export async function fetchLiveRaids(): Promise<Raid[]> {
  const { data } = await supabase.from('boss_raids').select(RAID_COLS).eq('status', 'live').gt('ends_at', new Date().toISOString()).order('created_at', { ascending: false }).limit(20);
  return (data ?? []) as Raid[];
}
export async function fetchRaid(id: string): Promise<Raid | null> {
  const { data } = await supabase.from('boss_raids').select(RAID_COLS).eq('id', id).maybeSingle();
  return (data as Raid | null) ?? null;
}
export async function fetchLeaderboard(id: string): Promise<RaidHit[]> {
  const { data } = await supabase.from('boss_raid_hits').select('user_id, username, damage, taps, reward, is_mvp').eq('raid_id', id).order('damage', { ascending: false }).limit(10);
  return (data ?? []) as RaidHit[];
}
export async function fetchMyHit(id: string, userId: string): Promise<RaidHit | null> {
  const { data } = await supabase.from('boss_raid_hits').select('user_id, username, damage, taps, reward, is_mvp').eq('raid_id', id).eq('user_id', userId).maybeSingle();
  return (data as RaidHit | null) ?? null;
}

/** Best on-device AR buddy level (buddy levels are stored locally; server clamps the bonus). */
export function bestBuddyLevel(): number {
  try { return Math.max(1, ...Object.values(allBuddies(['ozone', 'volt', 'ember', 'nova'])).map((b) => b.level || 1)); } catch { return 1; }
}
export const damagePerHit = (lvl = bestBuddyLevel()) => 10 + 2 * Math.floor(Math.min(20, Math.max(1, lvl)) / 5);

export async function hitBoss(raidId: string, f: { lat: number; lng: number; acc: number }, taps: number, playerId: string | null): Promise<HitResult> {
  const { data, error } = await supabase.rpc('hit_boss', { p_raid: raidId, p_lat: f.lat, p_lng: f.lng, p_acc: f.acc, p_taps: Math.max(1, Math.min(10, taps)), p_buddy_level: bestBuddyLevel(), p_player_id: playerId });
  if (error) throw new Error(error.message);
  return data as HitResult;
}

export async function spawnRaid(boss: BossType, lat: number, lng: number, place: string): Promise<string> {
  const { data, error } = await supabase.rpc('spawn_boss_raid', { p_boss: boss, p_lat: lat, p_lng: lng, p_place: place });
  if (error) throw new Error(error.message);
  return data as string;
}
export async function endRaid(id: string) { const { error } = await supabase.rpc('end_boss_raid', { p_raid: id }); if (error) throw new Error(error.message); }

/** Admin push: "👹 Boss raid at <place>! Crew up." (server checks admin). */
export async function sendRaidPush(raidId: string) {
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch('/api/raid-push', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token ?? ''}` }, body: JSON.stringify({ raidId }) });
  const out = (await res.json().catch(() => ({}))) as { sent?: number; total?: number; error?: string };
  if (!res.ok) throw new Error(out.error || `Push failed (${res.status})`);
  return out;
}

/** Live raids, refreshed every 30 s (and on realtime changes when available). */
export function useLiveRaids(enabled = true) {
  const [raids, setRaids] = useState<Raid[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let on = true;
    const load = () => fetchLiveRaids().then((r) => { if (on) setRaids(r); }).catch(() => {});
    load();
    const t = window.setInterval(load, 30000);
    const ch = supabase.channel(`raids-${Math.random().toString(36).slice(2)}`).on('postgres_changes', { event: '*', schema: 'public', table: 'boss_raids' }, load).subscribe();
    return () => { on = false; window.clearInterval(t); supabase.removeChannel(ch); };
  }, [enabled]);
  return raids.filter(isLive);
}

export function fmtLeft(endsAt: string) {
  const ms = Math.max(0, new Date(endsAt).getTime() - Date.now());
  const m = Math.floor(ms / 60000), s = Math.floor((ms % 60000) / 1000);
  return `${m}:${String(s).padStart(2, '0')}`;
}
