// Grow Together (co-grow) and Friends' gardens. Server data lives in grow_shared / grow_members / grow_care
// (applied Dec 28, 2026). Friends' gardens need grow_friends_DRAFT_not_applied.sql (NOT run yet).
// Nothing here earns sparks or touches cash-outs. No free text between players: preset emoji only.
import { supabase } from '@/lib/supabase';
import { localDateKey } from '@/lib/progress';
import type { CareAction, Kind, Grow } from '@/lib/grow';
import { KINDS } from '@/lib/grow';

/** OFF SWITCHES. Admin always sees both for testing. */
export const GROW_TOGETHER_PUBLIC = true;
export const GROW_FRIENDS_PUBLIC = true;

export const CHEERS = ['🌱', '💧', '❤️', '🔥', '👏', '⏰'] as const;
export type Cheer = (typeof CHEERS)[number];
export type Shared = { id: string; kind: Kind; name: string; started_at: string; invite_code: string; created_by: string };
export type CareRow = { user_id: string; day: string; action: CareAction | 'treat' | 'cheer'; emoji: string | null; created_at: string };
export type Member = { user_id: string; username: string };

const rpc = async <T,>(fn: string, args: Record<string, unknown>): Promise<T> => {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(/21\+/.test(error.message) ? 'Weed grows are 21+ only for both players.' : /not found/i.test(error.message) ? 'Invite code not found.' : /full/i.test(error.message) ? 'That grow is full (4 players max).' : /Sign in/i.test(error.message) ? 'Sign in first.' : 'Something went wrong. Try again.');
  return data as T;
};
export async function myUserId() { const { data } = await supabase.auth.getSession(); return data.session?.user.id ?? null; }
export const createShared = (kind: Kind, name: string, adult: boolean) => rpc<Shared>('grow_create', { p_kind: kind, p_name: name.trim().slice(0, 18) || KINDS[kind].label, p_21: adult });
export const joinShared = (code: string, adult: boolean) => rpc<string>('grow_join', { p_code: code.trim().toUpperCase(), p_21: adult });

export async function listShared(): Promise<Shared[]> {
  const { data, error } = await supabase.from('grow_shared').select('id, kind, name, started_at, invite_code, created_by').order('created_at');
  if (error) throw new Error('Could not load shared grows.');
  return (data ?? []) as Shared[];
}
export async function sharedDetail(id: string): Promise<{ members: Member[]; care: CareRow[] }> {
  const [{ data: mem }, { data: care }] = await Promise.all([
    supabase.from('grow_members').select('user_id').eq('grow_id', id),
    supabase.from('grow_care').select('user_id, day, action, emoji, created_at').eq('grow_id', id).order('created_at', { ascending: false }).limit(2000),
  ]);
  const ids = (mem ?? []).map((m: { user_id: string }) => m.user_id);
  let names: Record<string, string> = {};
  if (ids.length) { const { data: p } = await supabase.from('profiles').select('id, username').in('id', ids); names = Object.fromEntries((p ?? []).map((r: { id: string; username: string | null }) => [r.id, r.username || 'Player'])); }
  return { members: ids.map((u) => ({ user_id: u, username: names[u] ?? 'Player' })), care: (care ?? []) as CareRow[] };
}
export async function careShared(id: string, action: CareAction) {
  const { error } = await supabase.from('grow_care').insert({ grow_id: id, action, day: localDateKey(new Date()) });
  if (error && !/duplicate|unique/i.test(error.message)) throw new Error('Could not save. Try again.');
}
export async function cheerShared(id: string, emoji: Cheer) {
  const { error } = await supabase.from('grow_care').insert({ grow_id: id, action: 'cheer', emoji, day: localDateKey(new Date()) });
  if (error) throw new Error('Could not send cheer.');
}
export async function leaveShared(id: string) { const uid = await myUserId(); if (uid) await supabase.from('grow_members').delete().eq('grow_id', id).eq('user_id', uid); }

/** Turn a shared grow + its care log into the same shape the solo screens use. */
export function sharedAsGrow(s: Shared, care: CareRow[]): Grow {
  const byDay: Grow['care'] = {};
  for (const r of care) { if (r.action === 'cheer' || r.action === 'treat') continue; const d = (byDay[r.day] ??= {}); d[r.action] = 1; }
  const start = new Date(s.started_at + 'T00:00:00');
  return { id: s.id, kind: s.kind, name: s.name, startedAt: start.toISOString(), care: byDay };
}
export function caredToday(care: CareRow[], members: Member[]) {
  const today = localDateKey(new Date());
  const who = new Map<string, Set<string>>();
  for (const r of care) if (r.day === today && r.action !== 'cheer') { if (!who.has(r.user_id)) who.set(r.user_id, new Set()); who.get(r.user_id)!.add(r.action); }
  return members.map((m) => ({ ...m, actions: [...(who.get(m.user_id) ?? [])] }));
}
export function myDoneToday(care: CareRow[], uid: string | null) {
  const today = localDateKey(new Date()); const done: Partial<Record<CareAction, boolean>> = {};
  for (const r of care) if (r.day === today && r.user_id === uid && r.action !== 'cheer' && r.action !== 'treat') done[r.action] = true;
  return done;
}

// ---- Friends' gardens (needs the friends migration)
export type ShowGrow = { kind: Kind; name: string; gdays: number; mood: number; decor: string; day: number };
export type FriendGarden = { user_id: string; username: string; gardenName?: string | null; grows: ShowGrow[]; wateredToday: boolean };
export async function setShowcase(visible: boolean, grows: ShowGrow[]) {
  const uid = await myUserId(); if (!uid) throw new Error('Sign in first.');
  const safe = grows.filter((g) => !KINDS[g.kind].adult).slice(0, 3); // weed grows are never shown to friends
  const { error } = await supabase.from('grow_showcase').upsert({ user_id: uid, visible, snapshot: safe, updated_at: new Date().toISOString() });
  if (error) throw new Error('Could not update your garden.');
}
export async function friendGardens(): Promise<FriendGarden[]> {
  const uid = await myUserId(); if (!uid) return [];
  const { data: fr } = await supabase.from('friendships').select('user_id, friend_id').or(`user_id.eq.${uid},friend_id.eq.${uid}`);
  const ids = [...new Set((fr ?? []).map((r: { user_id: string; friend_id: string }) => (r.user_id === uid ? r.friend_id : r.user_id)))].filter((x) => x !== uid);
  if (!ids.length) return [];
  const today = localDateKey(new Date());
  const [{ data: show }, { data: prof }, { data: mine }] = await Promise.all([
    supabase.from('grow_showcase').select('*').in('user_id', ids).eq('visible', true),
    supabase.from('profiles').select('id, username').in('id', ids),
    supabase.from('grow_visits').select('to_user').eq('from_user', uid).eq('day', today).eq('kind', 'water'),
  ]);
  const names = Object.fromEntries((prof ?? []).map((p: { id: string; username: string | null }) => [p.id, p.username || 'Player']));
  const watered = new Set((mine ?? []).map((v: { to_user: string }) => v.to_user));
  return (show ?? []).map((s: { user_id: string; snapshot: ShowGrow[]; garden_name?: string | null }) => ({ user_id: s.user_id, username: names[s.user_id] ?? 'Player', gardenName: s.garden_name ?? null, grows: (s.snapshot ?? []).filter((g) => !KINDS[g.kind]?.adult), wateredToday: watered.has(s.user_id) }));
}
export async function visitFriend(to: string, kind: 'water' | 'cheer', emoji?: Cheer) {
  const { error } = await supabase.from('grow_visits').insert({ to_user: to, kind, emoji: emoji ?? null, day: localDateKey(new Date()) });
  if (error && !/duplicate|unique/i.test(error.message)) throw new Error('Could not visit right now.');
}
/** Who watered or cheered my garden today. */
export async function myVisitsToday(): Promise<{ waters: number; cheers: { username: string; emoji: string }[] }> {
  const uid = await myUserId(); if (!uid) return { waters: 0, cheers: [] };
  const { data } = await supabase.from('grow_visits').select('from_user, kind, emoji').eq('to_user', uid).eq('day', localDateKey(new Date()));
  const rows = (data ?? []) as { from_user: string; kind: string; emoji: string | null }[];
  const ids = [...new Set(rows.map((r) => r.from_user))];
  let names: Record<string, string> = {};
  if (ids.length) { const { data: p } = await supabase.from('profiles').select('id, username').in('id', ids); names = Object.fromEntries((p ?? []).map((r: { id: string; username: string | null }) => [r.id, r.username || 'Player'])); }
  return { waters: rows.filter((r) => r.kind === 'water').length, cheers: rows.filter((r) => r.kind === 'cheer' && r.emoji).map((r) => ({ username: names[r.from_user] ?? 'Player', emoji: r.emoji! })) };
}

/** Rename for shared grows + garden names need grow_rename_DRAFT_not_applied.sql. Flip to true once it has run. */
export const GROW_RENAME_DB = false;
export async function renameShared(id: string, name: string) {
  const n = name.replace(/[<>]/g, '').trim().slice(0, 18); if (!n) throw new Error('Pick a name (1-18 letters).');
  await rpc<null>('grow_rename', { p_grow: id, p_name: n });
}
export async function setGardenName(name: string) {
  const uid = await myUserId(); if (!uid) throw new Error('Sign in first.');
  const n = name.replace(/[<>]/g, '').trim().slice(0, 24) || null;
  const { error } = await supabase.from('grow_showcase').upsert({ user_id: uid, garden_name: n, updated_at: new Date().toISOString() });
  if (error) throw new Error('Could not save your garden name.');
}
