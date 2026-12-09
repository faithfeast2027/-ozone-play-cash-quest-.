// Artist Radio: paid "Featured Artists" spots inside Nycodizzyyy Radio.
// Players read live spots straight from the tables (RLS only returns active spots inside their dates).
// Admin writes go through SECURITY DEFINER RPCs (SQL applied by hand in the Supabase SQL Editor: artist_radio.sql, Dec 2026).
// Playback is a real YouTube embed (youtube-nocookie.com), so every play counts on the artist's YouTube.
import { supabase } from '@/lib/supabase';

export type FeaturedTrack = { video_id: string; title: string; seconds: number | null; position: number };
export type FeaturedArtist = { id: string; name: string; link: string | null; ends_at: string; tracks: FeaturedTrack[] };
export type AdminFeatured = { id: string; name: string; link: string | null; active: boolean; live: boolean; starts_at: string; ends_at: string; tracks: number };
export type NewTrack = { video_id: string; title: string; seconds?: number | null };
export type PlayingFeatured = { artist: FeaturedArtist; index: number };

export async function fetchFeaturedArtists(): Promise<FeaturedArtist[]> {
  const { data, error } = await supabase
    .from('featured_artists')
    .select('id, name, link, ends_at, featured_artist_tracks(video_id, title, seconds, position)')
    .order('created_at', { ascending: true });
  if (error || !data) return []; // table missing or offline: section just stays hidden
  type Row = { id: string; name: string; link: string | null; ends_at: string; featured_artist_tracks: FeaturedTrack[] | null };
  return (data as unknown as Row[])
    .map((a) => ({ id: a.id, name: a.name, link: a.link, ends_at: a.ends_at,
      tracks: [...(a.featured_artist_tracks ?? [])].sort((x, y) => x.position - y.position) }))
    .filter((a) => a.tracks.length > 0);
}

export async function adminListFeatured(): Promise<AdminFeatured[]> {
  const { data, error } = await supabase.rpc('admin_list_featured_artists');
  if (error) throw new Error(error.message);
  return (data ?? []) as AdminFeatured[];
}

export async function adminAddFeatured(name: string, link: string, days: number, tracks: NewTrack[]) {
  const { data, error } = await supabase.rpc('add_featured_artist', { p_name: name, p_link: link || null, p_days: days, p_tracks: tracks });
  if (error) throw new Error(error.message);
  return data as { id: string; tracks: number; ends_at: string };
}

export async function adminExtendFeatured(id: string, days: number) {
  const { error } = await supabase.rpc('extend_featured_artist', { p_artist: id, p_days: days });
  if (error) throw new Error(error.message);
}

export async function adminEndFeatured(id: string) {
  const { error } = await supabase.rpc('end_featured_artist', { p_artist: id });
  if (error) throw new Error(error.message);
}

/** Pull an 11-char YouTube video id out of a URL (youtube.com, music.youtube.com, youtu.be, shorts) or a bare id. */
export function parseVideoId(input: string): string | null {
  const s = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  try {
    const u = new URL(s.startsWith('http') ? s : `https://${s}`);
    const host = u.hostname.replace(/^www\.|^m\./, '');
    let id: string | null = null;
    if (host === 'youtu.be') id = u.pathname.slice(1, 12);
    else if (host.endsWith('youtube.com') || host.endsWith('youtube-nocookie.com')) {
      id = u.searchParams.get('v');
      if (!id) { const m = u.pathname.match(/\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{11})/); id = m ? m[1] : null; }
    }
    return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
  } catch { return null; }
}

/** Title from YouTube oEmbed (CORS-enabled). Returns null if YouTube doesn't know the id. */
export async function lookupTitle(id: string): Promise<{ title: string; author: string } | null> {
  try {
    const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`);
    if (!r.ok) return null;
    const j = (await r.json()) as { title?: string; author_name?: string };
    return j.title ? { title: j.title, author: j.author_name ?? '' } : null;
  } catch { return null; }
}

export const featuredWatchUrl = (id: string) => `https://www.youtube.com/watch?v=${id}`;
export const daysLeft = (iso: string) => Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000));
