// Vercel serverless function: this week's top inviters (public, names masked).
// GET /api/top-inviters  -> { since, leaders: [{ name, count }] }
type Req = { method?: string };
type Res = { status: (code: number) => Res; json: (body: unknown) => void; setHeader: (k: string, v: string) => void };
const env: Record<string, string | undefined> = (globalThis as unknown as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const SUPABASE_URL = env.SUPABASE_URL || 'https://grkppyxvyojtygqxevwz.supabase.co';
const SERVICE_KEY = env.SUPABASE_SERVICE_ROLE_KEY || '';
async function sb<T>(path: string): Promise<T[]> {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } });
  if (!r.ok) throw new Error(`${path.split('?')[0]}: ${r.status}`);
  return (await r.json()) as T[];
}
const mask = (n: string) => { const s = n.trim(); if (!s) return 'Player'; return s.length <= 3 ? s[0] + '**' : s.slice(0, 3) + '*'.repeat(Math.min(4, s.length - 3)); };
function weekStart(now = new Date()) { const d = new Date(now); const day = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - day); d.setUTCHours(4, 0, 0, 0); if (d > now) d.setUTCDate(d.getUTCDate() - 7); return d; }
export default async function handler(_req: Req, res: Res) {
  res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
  try {
    const since = weekStart().toISOString();
    const refs = await sb<{ referrer_id: string }>(`referrals?select=referrer_id&created_at=gte.${encodeURIComponent(since)}&limit=50000`);
    const counts = new Map<string, number>(); refs.forEach((r) => counts.set(r.referrer_id, (counts.get(r.referrer_id) ?? 0) + 1));
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
    let names = new Map<string, string>();
    if (top.length) {
      const ids = top.map(([id]) => id).join(',');
      const profs = await sb<{ id: string; username: string | null }>(`profiles?select=id,username&id=in.(${ids})`).catch(() => []);
      names = new Map(profs.map((p) => [p.id, p.username ?? '']));
    }
    res.status(200).json({ since, leaders: top.map(([id, count]) => ({ name: mask(names.get(id) || 'Player'), count })) });
  } catch (e) { res.status(200).json({ since: null, leaders: [], error: String((e as Error).message) }); }
}
