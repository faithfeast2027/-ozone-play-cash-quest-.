// Golden Bounty: a live, first-come cash-eligible prize Odane drops on the map.
// One shared store (Supabase realtime on golden_bounties + 20 s poll fallback) feeds the explore banner,
// the Live Map marker and the AR gem, so they all agree on live / claimed status.
import { useEffect, useSyncExternalStore } from 'react';
import { supabase, fetchSubscription, getActivePlayerId } from '@/lib/supabase';

export const BOUNTY_RANGE_M = 60;
export const BOUNTY_MAX_ACC_M = 80;
const POLL_MS = 20_000;

export type GoldenBounty = {
  id: string; lat: number; lng: number; cell_key: string; amount: number;
  created_at: string; expires_at: string;
  claimed_by: string | null; claimed_by_name: string | null; claimed_at: string | null;
};
export type BountyFix = { lat: number; lng: number; acc: number };
export type BountyClaim = { ok: boolean; text: string; amount?: number; member?: boolean };

// ---------------- geo / format helpers ----------------
const toRad = (d: number) => (d * Math.PI) / 180;
export function distM(aLat: number, aLng: number, bLat: number, bLng: number) {
  const R = 6371000, dLat = toRad(bLat - aLat), dLng = toRad(bLng - aLng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}
export function bearingTo(aLat: number, aLng: number, bLat: number, bLng: number) {
  const y = Math.sin(toRad(bLng - aLng)) * Math.cos(toRad(bLat));
  const x = Math.cos(toRad(aLat)) * Math.sin(toRad(bLat)) - Math.sin(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.cos(toRad(bLng - aLng));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}
export function fmtMiles(m: number) {
  const ft = m * 3.28084;
  if (ft < 1000) return `${Math.max(1, Math.round(ft / 5) * 5)} ft`;
  const mi = m / 1609.34;
  return `${mi < 10 ? mi.toFixed(1) : Math.round(mi)} mi`;
}
export function fmtLeft(ms: number) {
  if (ms <= 0) return 'expired';
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m >= 10) return `${m} min`;
  return `${m}:${String(sec).padStart(2, '0')}`;
}
export const fmtDollars = (sparks: number) => (sparks % 100 === 0 ? `$${sparks / 100}` : `$${(sparks / 100).toFixed(2)}`);
export const isLive = (b: GoldenBounty, now = Date.now()) => !b.claimed_by && new Date(b.expires_at).getTime() > now;

// ---------------- shared store ----------------
let bounties: GoldenBounty[] = [];
let snapshot = { bounties, at: 0 };
let subscribers = 0;
let pollTimer: number | null = null;
let channel: ReturnType<typeof supabase.channel> | null = null;
const listeners = new Set<() => void>();
const emit = () => { snapshot = { bounties, at: Date.now() }; listeners.forEach((l) => l()); };

export async function refreshBounties() {
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const { data, error } = await supabase.from('golden_bounties')
    .select('id, lat, lng, cell_key, amount, created_at, expires_at, claimed_by, claimed_by_name, claimed_at')
    .gte('created_at', since).order('created_at', { ascending: false }).limit(30);
  if (error) return; // table not migrated yet or offline: keep last known
  bounties = (data ?? []) as GoldenBounty[];
  emit();
}

function start() {
  refreshBounties();
  pollTimer = window.setInterval(() => { if (document.visibilityState !== 'hidden') refreshBounties(); }, POLL_MS);
  try {
    channel = supabase.channel(`golden-bounties-${Math.random().toString(36).slice(2, 8)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'golden_bounties' }, () => { refreshBounties(); })
      .subscribe();
  } catch { channel = null; }
}
function stop() {
  if (pollTimer != null) window.clearInterval(pollTimer);
  pollTimer = null;
  if (channel) { supabase.removeChannel(channel).catch(() => {}); channel = null; }
}
function subscribe(l: () => void) {
  listeners.add(l);
  if (subscribers++ === 0) start();
  return () => { listeners.delete(l); if (--subscribers === 0) stop(); };
}

/** 1 s ticking clock so countdowns stay fresh. */
export function useNow(ms = 1000) {
  return useSyncExternalStore(
    (l) => { const t = window.setInterval(l, ms); return () => window.clearInterval(t); },
    () => Math.floor(Date.now() / ms) * ms,
  );
}

/** All bounties from the last 24 h (RLS limits to live + recently claimed). */
export function useGoldenBounties() {
  return useSyncExternalStore(subscribe, () => snapshot).bounties;
}

/**
 * The bounty to show: the nearest live one (or newest live one without a position);
 * otherwise the most recent one claimed in the last `claimedWindowMin` minutes (to show "Claimed by …").
 */
export function pickBounty(list: GoldenBounty[], pos: { lat: number; lng: number } | null, now: number, claimedWindowMin = 30) {
  const live = list.filter((b) => isLive(b, now));
  if (live.length) {
    if (!pos) return live[0];
    return live.reduce((a, b) => (distM(pos.lat, pos.lng, b.lat, b.lng) < distM(pos.lat, pos.lng, a.lat, a.lng) ? b : a));
  }
  return list.find((b) => b.claimed_at && now - new Date(b.claimed_at).getTime() < claimedWindowMin * 60_000) ?? null;
}

// ---------------- actions ----------------
export async function claimGoldenBounty(b: GoldenBounty, fix: BountyFix, playerId?: string | null): Promise<BountyClaim> {
  if (fix.acc > BOUNTY_MAX_ACC_M) return { ok: false, text: 'GPS signal too weak. Step outside and try again.' };
  const { data, error } = await supabase.rpc('claim_golden_bounty', {
    p_id: b.id, p_lat: fix.lat, p_lng: fix.lng, p_accuracy: fix.acc, p_player_id: playerId ?? getActivePlayerId(),
  });
  if (error) return { ok: false, text: error.message };
  const r = (data ?? {}) as { ok?: boolean; error?: string; amount?: number };
  refreshBounties();
  if (!r.ok) return { ok: false, text: r.error || 'Could not claim it.' };
  let member = false;
  try {
    const s = await fetchSubscription();
    member = s?.status === 'active' && (!s.current_period_end || new Date(s.current_period_end) > new Date());
  } catch { /* ignore */ }
  const amt = r.amount ?? b.amount;
  return {
    ok: true, amount: amt, member,
    text: `💰 You won the Golden Bounty! +${amt} cash-eligible sparks (${fmtDollars(amt)})${member ? '' : ' · Subscribe to cash it out'}`,
  };
}

/** Admin: create the bounty, then broadcast the push. */
export async function createGoldenBounty(lat: number, lng: number, amount: number, minutes: number) {
  const { data, error } = await supabase.rpc('create_golden_bounty', { p_lat: lat, p_lng: lng, p_amount: amount, p_minutes: minutes });
  if (error) throw new Error(error.message);
  const b = data as GoldenBounty;
  refreshBounties();
  let push = '';
  try {
    const { data: s } = await supabase.auth.getSession();
    const r = await fetch('/api/bounty-push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.session?.access_token ?? ''}` },
      body: JSON.stringify({ bountyId: b.id }),
    });
    const j = (await r.json().catch(() => ({}))) as { sent?: number; total?: number; error?: string };
    push = r.ok ? `Push sent to ${j.sent ?? 0} of ${j.total ?? 0} devices.` : `Push not sent: ${j.error || r.status}`;
  } catch { push = 'Push not sent (network).'; }
  return { bounty: b, push };
}

export async function endGoldenBounty(id: string) {
  const { error } = await supabase.rpc('end_golden_bounty', { p_id: id });
  if (error) throw new Error(error.message);
  refreshBounties();
}

/**
 * Opens the Live Map when the app was launched from the bounty push (?bounty=1) or when an already-open
 * app gets the service worker's notification-click message for it. Returns a cleanup.
 */
export function useBountyDeepLink(open: () => void) {
  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.get('bounty') === '1') {
        open();
        url.searchParams.delete('bounty');
        window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
      }
    } catch { /* ignore */ }
    const sw = navigator.serviceWorker;
    if (!sw) return;
    const onMsg = (e: MessageEvent) => { const d = e.data as { type?: string; url?: string } | null; if (d?.type === 'ozone-open' && (d.url ?? '').includes('bounty=1')) open(); };
    sw.addEventListener('message', onMsg);
    return () => sw.removeEventListener('message', onMsg);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
