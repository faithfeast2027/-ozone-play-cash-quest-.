import { supabase } from '@/lib/supabase';

// OFF SWITCH: set to false and push -> only the admin account sees Send Sparks.
export const SPARK_GIFTS_PUBLIC = true;

export const GIFT_EMOJIS = ['🎁', '🔥', '❤️', '👏', '💪', '⚡'] as const;
export const GIFT_AMOUNTS = [10, 25, 50, 100] as const;

export type GiftTarget = { id: string; username: string; avatar: string | null };
export type GiftTargets = { targets: GiftTarget[]; sent_today: number; send_cap: number; min: number; max: number };
export type GiftResult = { id: string; amount: number; cash_part: number; status: 'play' | 'held' | 'flagged'; repeat: boolean };
export type NewGift = { id: string; amount: number; cash_part: number; emoji: string | null; status: string; from: string };
export type GiftRow = {
  id: string; created_at: string; amount: number; cash_part: number; emoji: string | null; status: string;
  release_at: string | null; cash_released: number; direction: 'sent' | 'received'; other: string;
};
export type AdminGift = {
  id: string; created_at: string; amount: number; cash_part: number; status: string; flag_reasons: string[];
  sender_name: string; receiver_name: string; sender_joined: string; receiver_joined: string;
};

const DEVICE_KEY = 'ozone_gift_device';
export function giftDeviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) { id = `d_${crypto.randomUUID()}`; localStorage.setItem(DEVICE_KEY, id); }
    return id;
  } catch { return 'd_unknown_device'; }
}

const clean = (msg: string | undefined) => (msg || 'Something went wrong. Try again.').replace(/^.*?exception:\s*/i, '');
const notReady = (code?: string) => code === 'PGRST202' || code === '42883' || code === 'PGRST205';

export async function loadTargets(): Promise<GiftTargets | 'not_ready'> {
  const { data, error } = await supabase.rpc('spark_gift_targets');
  if (error) { if (notReady(error.code)) return 'not_ready'; throw new Error(clean(error.message)); }
  return data as GiftTargets;
}

export async function sendGift(to: string, amount: number, emoji: string | null, clientId: string, playerId?: string | null): Promise<GiftResult> {
  const { data, error } = await supabase.rpc('spark_gift_send', {
    p_to: to, p_amount: amount, p_emoji: emoji, p_client_id: clientId, p_player_id: playerId ?? null, p_device: giftDeviceId(),
  });
  if (error) throw new Error(clean(error.message));
  return data as GiftResult;
}

export async function claimGifts(playerId?: string | null): Promise<{ released: number; new_gifts: NewGift[] } | null> {
  const { data, error } = await supabase.rpc('spark_gift_claim', { p_player_id: playerId ?? null, p_device: giftDeviceId() });
  if (error) return null;
  return data as { released: number; new_gifts: NewGift[] };
}

export async function giftHistory(): Promise<GiftRow[]> {
  const { data, error } = await supabase.rpc('spark_gift_history');
  if (error) throw new Error(clean(error.message));
  return (data ?? []) as GiftRow[];
}

export async function adminGifts(onlyFlagged: boolean): Promise<AdminGift[]> {
  const { data, error } = await supabase.rpc('admin_spark_gifts', { p_only_flagged: onlyFlagged });
  if (error) throw new Error(clean(error.message));
  return (data ?? []) as AdminGift[];
}

export async function adminReview(id: string, approve: boolean): Promise<string> {
  const { data, error } = await supabase.rpc('admin_spark_gift_review', { p_id: id, p_approve: approve });
  if (error) throw new Error(clean(error.message));
  return data as string;
}

export function statusLabel(r: { status: string; cash_part: number; release_at?: string | null; cash_released?: number }): string {
  if (r.cash_part === 0 || r.status === 'play') return 'Play sparks';
  if (r.status === 'held') {
    const d = r.release_at ? Math.max(1, Math.ceil((new Date(r.release_at).getTime() - Date.now()) / 86400000)) : 7;
    return `${r.cash_part} cash-eligible in ${d} day${d === 1 ? '' : 's'}`;
  }
  if (r.status === 'flagged') return `${r.cash_part} cash part under review`;
  if (r.status === 'released') return `${r.cash_released ?? r.cash_part} now cash-eligible`;
  if (r.status === 'denied') return 'Play sparks (cash part not approved)';
  return r.status;
}
