// Nycodizzyyy Radio: album catalog, walk-to-unlock progress, listen-party RPCs, and a tiny
// external store shared by the radio panel and the docked mini-player.
// Playback is always a real YouTube embed (youtube-nocookie.com) so every play counts on YouTube.
import { useSyncExternalStore } from 'react';
import { supabase } from '@/lib/supabase';

export type Track = { n: number; id: string; title: string; seconds: number };

export const ALBUM = 'Otouchdown Pending';
export const ARTIST = 'Nycodizzyyy';
export const ALBUM_PLAYLIST = 'https://www.youtube.com/playlist?list=OLAK5uy_m2tPfJ6uv2U_JtBjvNjxIsSclK7uj_0kI';
export const STEPS_PER_TRACK = 1000;

// Verified via YouTube oEmbed ("Nycodizzyyy - Topic") + the album playlist, 2026-11-28.
// Mirrors soundtrack_tracks in supabase/migrations/20261128050000_nycodizzyyy_soundtrack.sql.
export const TRACKS: Track[] = [
  { n: 1, id: 'i9bh_whuQjc', title: 'Get Up Again', seconds: 121 },
  { n: 2, id: '1FeLy8DWOzk', title: 'Hustle It', seconds: 77 },
  { n: 3, id: 'MplwIKSaOB8', title: 'Roll', seconds: 233 },
  { n: 4, id: 'jSAlf7VI7Wk', title: "It Ain't The Same", seconds: 167 },
  { n: 5, id: 'mfOIYkHPZt8', title: 'Outside', seconds: 188 },
  { n: 6, id: '5YLV4BXJgWw', title: 'God Bless', seconds: 245 },
  { n: 7, id: 'BMXOyyNnAGE', title: 'Lookin 4 Love', seconds: 190 },
  { n: 8, id: 'o3nJSsLYkgw', title: 'Say What You Saying', seconds: 209 },
  { n: 9, id: 'qMPl0n8UlqU', title: 'Ice Cream Shop', seconds: 203 },
  { n: 10, id: 'rpTtCo56ZBE', title: 'IMMORTAL LIFE', seconds: 336 },
  { n: 11, id: '5h3j1X-kA0w', title: 'MAN OF THE YEAR', seconds: 181 },
  { n: 12, id: '7y3RVpGBpcs', title: 'BIG BAKE', seconds: 107 },
  { n: 13, id: 'ww03nl7u7KY', title: 'World On Fire', seconds: 193 },
  { n: 14, id: 'H-zItYm1a8g', title: 'CENTILLIONAIRE', seconds: 214 },
  { n: 15, id: 'uWzSo0h9gPc', title: 'Name of Jesus', seconds: 194 },
];

export const thumb = (id: string) => `https://img.youtube.com/vi/${id}/hqdefault.jpg`;
export const watchUrl = (id: string) => `https://www.youtube.com/watch?v=${id}&list=OLAK5uy_m2tPfJ6uv2U_JtBjvNjxIsSclK7uj_0kI`;
export const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// ---------------------------------------------------------------- server calls
export type Progress = { steps: number; unlocked: number; total: number; newly: number; next_at: number | null };
export type Party = { id: string; started_at: string; ends_at: string; reward: number; claimed: boolean; now?: string };

export async function fetchProgress(): Promise<Progress | null> {
  const { data, error } = await supabase.rpc('get_soundtrack_progress');
  if (error || !data) return null;
  return data as Progress;
}

export async function fetchParty(): Promise<Party | null> {
  const { data, error } = await supabase.rpc('get_listen_party');
  if (error || !data) return null;
  return data as Party;
}

export async function partySongStart(party: string, videoId: string) {
  const { data } = await supabase.rpc('listen_party_song_start', { p_party: party, p_video_id: videoId });
  return (data ?? { ok: false }) as { ok: boolean; reason?: string };
}

export async function claimParty(party: string, videoId: string, playerId?: string) {
  const { data, error } = await supabase.rpc('claim_listen_party', { p_party: party, p_video_id: videoId, p_player_id: playerId || null });
  if (error) throw new Error(error.message);
  return data as { claimed: boolean; sparks?: number; reason?: string; need_seconds?: number };
}

export async function startParty(minutes = 30) {
  const { data, error } = await supabase.rpc('start_listen_party', { p_minutes: minutes });
  if (error) throw new Error(error.message);
  return data as { id: string; ends_at: string; already: boolean };
}

export async function endParty(id: string) {
  const { error } = await supabase.rpc('end_listen_party', { p_party: id });
  if (error) throw new Error(error.message);
}

export async function pushParty(partyId: string) {
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch('/api/party-push', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token ?? ''}` },
    body: JSON.stringify({ partyId }),
  });
  const out = (await res.json().catch(() => ({}))) as { sent?: number; total?: number; error?: string };
  if (!res.ok) throw new Error(out.error || `Push failed (${res.status})`);
  return out;
}

// ---------------------------------------------------------------- shared UI store
type RadioState = { open: boolean; admin: boolean; started: boolean };
let state: RadioState = { open: false, admin: false, started: false };
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => { subs.add(f); return () => subs.delete(f); };

export function useRadioUi() { return useSyncExternalStore(subscribe, () => state); }
export function setRadioUi(patch: Partial<RadioState>) { state = { ...state, ...patch }; emit(); }
/** Open the Nycodizzyyy Radio panel (optionally on the admin listen-party controls). */
export function openRadio(admin = false) { setRadioUi({ open: true, admin }); }

/** Tell AR buddies (and anything else) whether music is playing. ARCompanions listens for this. */
export function announceMusic(playing: boolean, title?: string) {
  try { window.dispatchEvent(new CustomEvent('ozone-music', { detail: { playing, title } })); } catch { /* ignore */ }
}

// ---------------------------------------------------------------- YouTube IFrame API loader
type YTPlayer = {
  playVideo(): void; pauseVideo(): void; loadVideoById(id: string): void; cueVideoById(id: string): void;
  getCurrentTime(): number; getDuration(): number; getPlayerState(): number; destroy(): void;
};
type YTNamespace = { Player: new (el: HTMLElement | string, opts: Record<string, unknown>) => YTPlayer; PlayerState: Record<string, number> };
export type { YTPlayer };

let ytPromise: Promise<YTNamespace> | null = null;
export function loadYouTubeApi(): Promise<YTNamespace> {
  const w = window as unknown as { YT?: YTNamespace & { loaded?: number }; onYouTubeIframeAPIReady?: () => void };
  if (w.YT?.Player) return Promise.resolve(w.YT);
  if (ytPromise) return ytPromise;
  ytPromise = new Promise((resolve, reject) => {
    const prev = w.onYouTubeIframeAPIReady;
    w.onYouTubeIframeAPIReady = () => { prev?.(); if (w.YT) resolve(w.YT); };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.async = true;
    s.onerror = () => { ytPromise = null; reject(new Error('Could not load YouTube.')); };
    document.head.appendChild(s);
  });
  return ytPromise;
}
