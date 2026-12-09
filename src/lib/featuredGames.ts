// Featured Games: paid spots Odane sells to indie web-game makers (they pay him directly, outside the app).
// Players read live spots straight from the table (RLS only returns active spots inside their dates).
// Admin writes go through SECURITY DEFINER RPCs (SQL applied by hand in the Supabase SQL Editor: featured_games.sql, Dec 2026).
// No sparks, no wallet, no Stripe.
import { supabase } from '@/lib/supabase';

export type FeaturedGame = {
  id: string; name: string; maker: string; maker_link: string | null; game_url: string;
  thumb_url: string | null; description: string | null; ends_at: string;
};
export type AdminFeaturedGame = { id: string; name: string; maker: string; game_url: string; active: boolean; live: boolean; starts_at: string; ends_at: string };
export type NewFeaturedGame = { name: string; maker: string; makerLink: string; gameUrl: string; thumbUrl: string; description: string; days: number };

export async function fetchFeaturedGames(): Promise<FeaturedGame[]> {
  const { data, error } = await supabase
    .from('featured_games')
    .select('id, name, maker, maker_link, game_url, thumb_url, description, ends_at')
    .order('sort', { ascending: true })
    .order('created_at', { ascending: true });
  if (error || !data) return []; // table missing or offline: section just stays hidden
  return (data as FeaturedGame[]).filter((g) => isHttpsUrl(g.game_url));
}

export async function adminListFeaturedGames(): Promise<AdminFeaturedGame[]> {
  const { data, error } = await supabase.rpc('admin_list_featured_games');
  if (error) throw new Error(error.message);
  return (data ?? []) as AdminFeaturedGame[];
}

export async function adminAddFeaturedGame(g: NewFeaturedGame) {
  const { data, error } = await supabase.rpc('add_featured_game', {
    p_name: g.name, p_maker: g.maker, p_maker_link: g.makerLink || null, p_game_url: g.gameUrl,
    p_thumb_url: g.thumbUrl || null, p_description: g.description || null, p_days: g.days,
  });
  if (error) throw new Error(error.message);
  return data as { id: string; ends_at: string };
}

export async function adminExtendFeaturedGame(id: string, days: number) {
  const { error } = await supabase.rpc('extend_featured_game', { p_game: id, p_days: days });
  if (error) throw new Error(error.message);
}

export async function adminEndFeaturedGame(id: string) {
  const { error } = await supabase.rpc('end_featured_game', { p_game: id });
  if (error) throw new Error(error.message);
}

/** true only for a well-formed https:// URL (no http, javascript:, data:, etc.). */
export function isHttpsUrl(s: string | null | undefined): boolean {
  if (!s) return false;
  try { const u = new URL(s.trim()); return u.protocol === 'https:' && !!u.hostname && u.hostname.includes('.'); } catch { return false; }
}

/** Accepts "itch.io/…" or "https://…"; returns a clean https URL or null. Rejects http://. */
export function normalizeHttps(input: string): string | null {
  const s = input.trim();
  if (!s) return null;
  if (/^http:\/\//i.test(s)) return null;
  const withScheme = /^https:\/\//i.test(s) ? s : (/^[a-z][a-z0-9+.-]*:/i.test(s) ? '' : `https://${s}`);
  return isHttpsUrl(withScheme) ? new URL(withScheme).toString() : null;
}

export const hostOf = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
export const gameDaysLeft = (iso: string) => Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000));
