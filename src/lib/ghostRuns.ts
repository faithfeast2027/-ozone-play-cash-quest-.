// Friendly Ghost Buddies (internal: ghost runs / ghost races).
// Routes are recorded from GPS every few seconds and stored compressed: delta-encoded integers
// [[dlat*1e6, dlng*1e6, dt_seconds], ...] with the first point absolute. The server re-measures
// everything that pays (supabase migration 20261128030000).
import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import type { PersonaId } from '@/lib/characters';

export const MIN_GHOST_M = 300;
export const MAX_AVG_MS = 3.4;     // server rule
const REC_MAX_MS = 3.3;            // a hair under the server rule so rounding never trips it
const REC_EVERY_MS = 3000;
export const GHOST_REWARD = 30;

export type TrackPt = { lat: number; lng: number; t: number };            // t = ms epoch
export type Decoded = { lat: number; lng: number; t: number; d: number }; // t = seconds from start, d = metres from start
export type GhostRun = { id: string; user_id: string; username: string | null; buddy: PersonaId; distance_m: number; duration_s: number; points: number[][]; point_count: number; start_lat: number; start_lng: number; source: string; created_at: string };
export type GhostRace = { id: string; ghost_id: string | null; racer: string; racer_name: string | null; ghost_owner: string; ghost_time_s: number; distance_m: number; started_at: string; finished_at: string | null; racer_time_s: number | null; won: boolean | null; reward: number };

export function haversine(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000, r = (d: number) => (d * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lon2 - lon1) / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
export function bearing(lat1: number, lon1: number, lat2: number, lon2: number) {
  const r = (d: number) => (d * Math.PI) / 180;
  const y = Math.sin(r(lon2 - lon1)) * Math.cos(r(lat2));
  const x = Math.cos(r(lat1)) * Math.sin(r(lat2)) - Math.sin(r(lat1)) * Math.cos(r(lat2)) * Math.cos(r(lon2 - lon1));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export function encodeTrack(pts: TrackPt[]): number[][] {
  if (!pts.length) return [];
  const out: number[][] = [];
  let pla = 0, pln = 0, pt = 0;
  pts.forEach((p, i) => {
    const la = Math.round(p.lat * 1e6), ln = Math.round(p.lng * 1e6), t = Math.round((p.t - pts[0].t) / 1000);
    out.push(i === 0 ? [la, ln, 0] : [la - pla, ln - pln, Math.max(0, t - pt)]);
    pla = la; pln = ln; pt = i === 0 ? 0 : Math.max(pt, t);
  });
  return out;
}
export function decodeTrack(enc: number[][]): Decoded[] {
  const out: Decoded[] = [];
  let la = 0, ln = 0, t = 0, d = 0;
  enc.forEach((e, i) => {
    la += e[0]; ln += e[1]; t += i === 0 ? 0 : e[2];
    const lat = la / 1e6, lng = ln / 1e6;
    if (i > 0) { const p = out[i - 1]; d += haversine(p.lat, p.lng, lat, lng); }
    out.push({ lat, lng, t, d });
  });
  return out;
}

/** Where the ghost is `sec` seconds into its run. */
export function ghostAt(track: Decoded[], sec: number): { lat: number; lng: number; d: number; done: boolean } {
  if (!track.length) return { lat: 0, lng: 0, d: 0, done: true };
  const last = track[track.length - 1];
  if (sec >= last.t) return { lat: last.lat, lng: last.lng, d: last.d, done: true };
  let lo = 0, hi = track.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (track[mid].t <= sec) lo = mid; else hi = mid; }
  const a = track[lo], b = track[hi];
  const f = b.t > a.t ? (sec - a.t) / (b.t - a.t) : 1;
  return { lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f, d: a.d + (b.d - a.d) * f, done: false };
}

export const fmtTime = (s: number) => { const m = Math.floor(s / 60), r = Math.round(s % 60); return `${m}:${String(r).padStart(2, '0')}`; };
export const fmtDist = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${Math.round(m)} m`);
export const pace = (g: { distance_m: number; duration_s: number }) => g.distance_m / Math.max(1, g.duration_s);

/**
 * GPS route recorder. Keeps a point every ~3 s, drops GPS jumps and anything faster than jogging pace
 * (same idea as Walk & Earn's filter), so recorded routes always pass the server's plausibility checks.
 */
export function useRouteRecorder(active: boolean) {
  const [points, setPoints] = useState<TrackPt[]>([]);
  const [distance, setDistance] = useState(0);
  const [fix, setFix] = useState<{ lat: number; lng: number; acc: number } | null>(null);
  const [gps, setGps] = useState<'idle' | 'searching' | 'on' | 'denied'>('idle');
  const ptsRef = useRef<TrackPt[]>([]);
  const distRef = useRef(0);
  const reset = useCallback(() => { ptsRef.current = []; distRef.current = 0; setPoints([]); setDistance(0); }, []);
  useEffect(() => {
    if (!active) { setGps('idle'); return; }
    if (!navigator.geolocation) { setGps('denied'); return; }
    setGps('searching');
    const id = navigator.geolocation.watchPosition(
      ({ coords, timestamp }) => {
        setGps('on');
        const p = { lat: coords.latitude, lng: coords.longitude, t: timestamp || Date.now() };
        setFix({ lat: p.lat, lng: p.lng, acc: coords.accuracy });
        if (coords.accuracy > 60) return;
        const list = ptsRef.current; const last = list[list.length - 1];
        if (!last) { ptsRef.current = [p]; setPoints([p]); return; }
        const dt = (p.t - last.t) / 1000;
        if (dt * 1000 < REC_EVERY_MS) return;
        const d = haversine(last.lat, last.lng, p.lat, p.lng);
        if (d < 2) { return; }
        if (d > 200 || d / dt > REC_MAX_MS) return;
        distRef.current += d;
        ptsRef.current = [...list, p].slice(-2900);
        setPoints(ptsRef.current); setDistance(distRef.current);
      },
      (err) => { if (err.code === 1) setGps('denied'); },
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [active]);
  const elapsed = points.length > 1 ? (points[points.length - 1].t - points[0].t) / 1000 : 0;
  return { points, distance, elapsed, fix, gps, reset, ptsRef, distRef };
}

/** Distance covered by a recorded track (metres). */
export const trackDistance = (pts: TrackPt[]) => pts.reduce((s, p, i) => (i ? s + haversine(pts[i - 1].lat, pts[i - 1].lng, p.lat, p.lng) : 0), 0);

const rpc = async <T,>(fn: string, args: Record<string, unknown>): Promise<T> => {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
};
const COLS = 'id, user_id, username, buddy, distance_m, duration_s, points, point_count, start_lat, start_lng, source, created_at';
/** My ghosts + friends' / crew mates' ghosts (RLS decides what is visible). */
export async function fetchGhosts(): Promise<GhostRun[]> {
  const { data, error } = await supabase.from('ghost_runs').select(COLS).order('created_at', { ascending: false }).limit(120);
  if (error) throw error;
  return (data ?? []) as GhostRun[];
}
export async function fetchRaces(userId: string): Promise<GhostRace[]> {
  const { data } = await supabase.from('ghost_races').select('*').or(`racer.eq.${userId},ghost_owner.eq.${userId}`).not('finished_at', 'is', null).order('finished_at', { ascending: false }).limit(30);
  return (data ?? []) as GhostRace[];
}
export const saveGhost = (pts: TrackPt[], buddy: PersonaId, source: 'walk' | 'walkwithme' | 'race') => rpc<string>('save_ghost_run', { p_points: encodeTrack(pts), p_buddy: buddy, p_source: source });
export const startRace = (ghostId: string) => rpc<string>('start_ghost_race', { p_ghost: ghostId });
export type RaceResult = { won: boolean; reward: number; reason: string | null; racer_time: number; ghost_time: number; distance: number; covered: number };
export const finishRace = (raceId: string, pts: TrackPt[], playerId: string) => rpc<RaceResult>('finish_ghost_race', { p_race: raceId, p_points: encodeTrack(pts), p_player_id: playerId || null });
export async function deleteGhost(id: string) { const { error } = await supabase.from('ghost_runs').delete().eq('id', id); if (error) throw new Error(error.message); }

export async function notifyGhostOwner(raceId: string) {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    await fetch('/api/game-notify', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token ?? ''}` }, body: JSON.stringify({ kind: 'ghost', raceId }) });
  } catch { /* best effort */ }
}
