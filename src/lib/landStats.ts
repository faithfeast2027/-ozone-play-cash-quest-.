import { supabase } from '@/lib/supabase';

/** Monthly cash limit per plan, in sparks (100 sparks = $1). Mirrors member_cash_room() on the server. */
export const PLAN_CAP: Record<string, number> = { walk: 600, stride: 1200, marathon: 2000 };
const GOAL_KEY = 'ozone_land_goal_v1';
export const DEFAULT_GOAL = 300;

export type LandStats = {
  plots: { cell_key: string; name: string | null; visits: number; earned: number; boost_until: string | null }[];
  totalVisits: number;
  lifetimeRent: number;
  monthRent: number;       // all rent this month (cash + play)
  monthRentCash: number;   // rent that counted toward cash this month
  monthWalkCash: number;   // walking cash this month (shares the member limit)
  member: boolean;
  plan: string | null;
  goal: number;            // sparks
  progress: number;        // sparks toward goal
  perDay: number;          // rent pace this month
  projected: number;       // projected progress at month end
  dayOfMonth: number;
  daysInMonth: number;
};

/** Start of this month in America/New_York, as an ISO string (the server uses the same boundary). */
export function nyMonthStart(now = new Date()): { iso: string; day: number; daysInMonth: number } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: 'numeric', day: 'numeric' })
    .formatToParts(now).map((p) => [p.type, p.value]));
  const y = Number(parts.year), m = Number(parts.month), d = Number(parts.day);
  // Find the NY offset at the 1st by probing noon UTC on that day.
  const probe = new Date(Date.UTC(y, m - 1, 1, 12));
  const nyHour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hour12: false }).format(probe));
  const offsetH = 12 - nyHour; // 4 in EDT, 5 in EST
  const start = new Date(Date.UTC(y, m - 1, 1, offsetH));
  return { iso: start.toISOString(), day: d, daysInMonth: new Date(y, m, 0).getDate() };
}

export function getPersonalGoal() { const v = Number(localStorage.getItem(GOAL_KEY)); return v > 0 ? v : DEFAULT_GOAL; }
export function setPersonalGoal(v: number) { localStorage.setItem(GOAL_KEY, String(Math.max(50, Math.round(v)))); }

export async function fetchLandStats(userId: string): Promise<LandStats> {
  const { iso, day, daysInMonth } = nyMonthStart();
  const [plotsRes, ledgerRes, walkRes, subRes] = await Promise.all([
    supabase.from('plots').select('cell_key, name, visits, earned, boost_until').eq('owner_id', userId).order('earned', { ascending: false }).limit(500),
    supabase.from('spark_ledger').select('delta, reason').in('reason', ['plot_rent_cash', 'plot_visit_reward']).gte('created_at', iso).limit(5000),
    supabase.from('walk_sessions').select('cashable_sparks').eq('user_id', userId).gte('ended_at', iso).limit(2000),
    supabase.from('subscriptions').select('status, plan, current_period_end').eq('user_id', userId).order('created_at', { ascending: false }).limit(1).maybeSingle(),
  ]);
  const plots = (plotsRes.data ?? []) as LandStats['plots'];
  const ledger = (ledgerRes.data ?? []) as { delta: number; reason: string }[];
  const monthRentCash = ledger.filter((l) => l.reason === 'plot_rent_cash').reduce((s, l) => s + Math.max(l.delta, 0), 0);
  const monthRent = ledger.reduce((s, l) => s + Math.max(l.delta, 0), 0);
  const monthWalkCash = ((walkRes.data ?? []) as { cashable_sparks: number | null }[]).reduce((s, w) => s + (w.cashable_sparks ?? 0), 0);
  const sub = subRes.data as { status: string; plan: string | null; current_period_end: string | null } | null;
  const member = !!sub && sub.status === 'active' && (!sub.current_period_end || new Date(sub.current_period_end) > new Date());
  const plan = member ? (sub!.plan ?? 'walk') : null;
  const goal = member ? (PLAN_CAP[plan!] ?? 600) : getPersonalGoal();
  const progress = member ? monthRentCash + monthWalkCash : monthRent;
  const perDay = progress / Math.max(day, 1);
  return {
    plots,
    totalVisits: plots.reduce((s, p) => s + (p.visits ?? 0), 0),
    lifetimeRent: plots.reduce((s, p) => s + (p.earned ?? 0), 0),
    monthRent, monthRentCash, monthWalkCash, member, plan, goal, progress,
    perDay, projected: Math.round(perDay * daysInMonth), dayOfMonth: day, daysInMonth,
  };
}
