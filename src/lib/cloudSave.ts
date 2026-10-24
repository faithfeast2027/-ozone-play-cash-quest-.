// Cloud saves + instant resume. Progress (XP, daily quests, buddy levels, buddy picks, settings)
// is mirrored into the signed-in player's Supabase auth user_metadata, so it follows them to any
// device. No new tables. Kept small on purpose (metadata rides in the session token).
import type { User } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';

const STAMP = 'ozone_cloud_stamp';
const FIXED = ['ozone_buddy_levels_v1', 'ozone_buddy_shop_v1', 'ozone_treasure_v1', 'ozone_ar_buddy_pick', 'ozone_ar_buddy_voice', 'ozone_last_tab'];
// Device settings (buddy show/hide, Reduce motion) stay on the device: syncing them let an old
// setting from another phone switch the buddies off again after every sign-in.
const keysFor = (uid: string) => [`ozone_daily_${uid}`, `ozone_xp_${uid}`, ...FIXED];

type Save = { t: number; d: Record<string, string> };
const get = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const put = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };

/** Restore a newer cloud save into localStorage. Synchronous: call before progress loads. Returns true if restored. */
export function restoreCloudSave(user: User | null | undefined): boolean {
  if (!user) return false;
  const remote = (user.user_metadata?.ozone_save ?? null) as Save | null;
  if (!remote?.t || !remote.d) return false;
  const local = Number(get(`${STAMP}_${user.id}`) || 0);
  if (remote.t <= local) return false;
  const allowed = new Set(keysFor(user.id));
  for (const [k, v] of Object.entries(remote.d)) if (allowed.has(k) && typeof v === 'string') put(k, v);
  put(`${STAMP}_${user.id}`, String(remote.t));
  return true;
}

let timer: number | null = null;
let lastSent = '';
let uid: string | null = null;

async function push() {
  if (!uid) return;
  const d: Record<string, string> = {};
  for (const k of keysFor(uid)) { const v = get(k); if (v != null) d[k] = v; }
  const body = JSON.stringify(d);
  if (body === lastSent) return;
  const t = Date.now();
  try {
    const { error } = await supabase.auth.updateUser({ data: { ozone_save: { t, d } } });
    if (!error) { lastSent = body; put(`${STAMP}_${uid}`, String(t)); }
  } catch { /* offline: try again next time */ }
}

/** Start syncing for this user: every 45 s when something changed, and whenever the app is hidden. */
export function startCloudSync(userId: string | null | undefined) {
  uid = userId ?? null;
  if (timer) { window.clearInterval(timer); timer = null; }
  if (!uid) return () => {};
  timer = window.setInterval(push, 45000);
  const onHide = () => { if (document.visibilityState === 'hidden') push(); };
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', push);
  return () => { if (timer) window.clearInterval(timer); timer = null; document.removeEventListener('visibilitychange', onHide); window.removeEventListener('pagehide', push); };
}
export const saveNow = () => push();
