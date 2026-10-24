// Vercel serverless function: admin-only overview of every player's land and monthly goal progress.
// GET /api/admin-land  (Authorization: Bearer <supabase access token of the admin>)
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
type Req = { method?: string; headers: Record<string, string | string[] | undefined> };
type Res = { status: (code: number) => Res; json: (body: unknown) => void; setHeader: (k: string, v: string) => void };

const env: Record<string, string | undefined> = (globalThis as unknown as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const SUPABASE_URL = env.SUPABASE_URL || 'https://grkppyxvyojtygqxevwz.supabase.co';
const SERVICE_KEY = env.SUPABASE_SERVICE_ROLE_KEY || '';
const ADMIN_EMAIL = 'odrich217@gmail.com';
const PLAN_CAP: Record<string, number> = { walk: 600, stride: 1200, marathon: 2000 };

async function sb<T>(path: string): Promise<T[]> {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } });
  if (!r.ok) throw new Error(`${path.split('?')[0]}: ${r.status}`);
  return (await r.json()) as T[];
}

function nyMonthStart(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(now).map((p) => [p.type, p.value]));
  const y = Number(parts.year), m = Number(parts.month), d = Number(parts.day);
  const probe = new Date(Date.UTC(y, m - 1, 1, 12));
  const nyHour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hour12: false }).format(probe));
  return { iso: new Date(Date.UTC(y, m - 1, 1, 12 - nyHour)).toISOString(), day: d, daysInMonth: new Date(y, m, 0).getDate() };
}

export default async function handler(req: Req, res: Res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const auth = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    const ur = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { Authorization: `Bearer ${auth}`, apikey: SERVICE_KEY } });
    const user = ur.ok ? ((await ur.json()) as { email?: string }) : null;
    if ((user?.email ?? '').toLowerCase() !== ADMIN_EMAIL) return res.status(403).json({ error: 'Admins only' });

    const { iso, day, daysInMonth } = nyMonthStart();
    const since = encodeURIComponent(iso);
    const [plots, subs, walks, ledger, wallets, profiles] = await Promise.all([
      sb<{ owner_id: string; owner_name: string | null; visits: number; earned: number; boost_until: string | null }>('plots?select=owner_id,owner_name,visits,earned,boost_until&limit=20000'),
      sb<{ user_id: string; status: string; plan: string | null; current_period_end: string | null; created_at: string }>('subscriptions?select=user_id,status,plan,current_period_end,created_at&order=created_at.desc&limit=20000'),
      sb<{ user_id: string; cashable_sparks: number | null }>(`walk_sessions?select=user_id,cashable_sparks&ended_at=gte.${since}&limit=50000`),
      sb<{ wallet_id: string; delta: number; reason: string }>(`spark_ledger?select=wallet_id,delta,reason&reason=in.(plot_rent_cash,plot_visit_reward)&created_at=gte.${since}&limit=100000`),
      sb<{ id: string; user_id: string | null }>('wallet?select=id,user_id&limit=50000'),
      sb<{ id: string; username: string | null }>('profiles?select=id,username&limit=50000').catch(() => []),
    ]);

    const walletUser = new Map(wallets.map((w) => [w.id, w.user_id]));
    const names = new Map(profiles.map((p) => [p.id, p.username]));
    type Row = { user_id: string; name: string; plots: number; visits: number; lifetimeRent: number; boosted: number; monthRent: number; monthRentCash: number; monthWalkCash: number; member: boolean; plan: string | null; goal: number; progress: number; pct: number; perDay: number; projectedPct: number };
    const rows = new Map<string, Row>();
    const row = (id: string): Row => {
      let r = rows.get(id);
      if (!r) { r = { user_id: id, name: names.get(id) || 'Player', plots: 0, visits: 0, lifetimeRent: 0, boosted: 0, monthRent: 0, monthRentCash: 0, monthWalkCash: 0, member: false, plan: null, goal: 0, progress: 0, pct: 0, perDay: 0, projectedPct: 0 }; rows.set(id, r); }
      return r;
    };
    const now = Date.now();
    for (const p of plots) { const r = row(p.owner_id); r.plots++; r.visits += p.visits ?? 0; r.lifetimeRent += p.earned ?? 0; if (p.boost_until && new Date(p.boost_until).getTime() > now) r.boosted++; if (!names.get(p.owner_id) && p.owner_name) r.name = p.owner_name; }
    const seenSub = new Set<string>();
    for (const s of subs) {
      if (seenSub.has(s.user_id)) continue; seenSub.add(s.user_id);
      const active = s.status === 'active' && (!s.current_period_end || new Date(s.current_period_end).getTime() > now);
      if (active) { const r = row(s.user_id); r.member = true; r.plan = s.plan ?? 'walk'; }
    }
    for (const w of walks) if (rows.has(w.user_id)) rows.get(w.user_id)!.monthWalkCash += w.cashable_sparks ?? 0;
    for (const l of ledger) {
      const uid = walletUser.get(l.wallet_id); if (!uid || l.delta <= 0) continue;
      const r = row(uid); r.monthRent += l.delta; if (l.reason === 'plot_rent_cash') r.monthRentCash += l.delta;
    }
    for (const r of rows.values()) {
      r.goal = r.member ? (PLAN_CAP[r.plan!] ?? 600) : 300;
      r.progress = r.member ? r.monthRentCash + r.monthWalkCash : r.monthRent;
      r.pct = Math.round((r.progress / r.goal) * 1000) / 10;
      r.perDay = Math.round((r.progress / Math.max(day, 1)) * 10) / 10;
      r.projectedPct = Math.round(((r.perDay * daysInMonth) / r.goal) * 1000) / 10;
    }
    const list = [...rows.values()].sort((a, b) => b.pct - a.pct || b.plots - a.plots);
    return res.status(200).json({
      month: iso, day, daysInMonth,
      totals: {
        players: list.length,
        landowners: list.filter((r) => r.plots > 0).length,
        plots: plots.length,
        members: list.filter((r) => r.member).length,
        goalHit: list.filter((r) => r.pct >= 100).length,
        onPace: list.filter((r) => r.pct < 100 && r.projectedPct >= 100).length,
        monthRent: list.reduce((s, r) => s + r.monthRent, 0),
        monthCashOwed: list.reduce((s, r) => s + (r.member ? Math.min(r.progress, r.goal) : 0), 0),
      },
      rows: list,
    });
  } catch (e) {
    return res.status(500).json({ error: (e as Error).message });
  }
}
