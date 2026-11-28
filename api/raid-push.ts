// @ts-nocheck -- Node types are not installed in this repo (same as push-send.ts).
// POST /api/raid-push { raidId }  admin only (JWT email)
//   -> pushes "👹 Boss raid at <place>! Crew up." to every device with "drops" notifications on.
// Reuses the Web Push sender in push-send.ts. Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, VAPID_*.
import { sb, deliver, type PushSub } from './push-send.js';

type Req = { method?: string; headers: Record<string, string | string[] | undefined>; body?: unknown };
type Res = { status: (code: number) => Res; json: (body: unknown) => void; setHeader: (k: string, v: string) => void };

const env: Record<string, string | undefined> = (globalThis as unknown as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const SUPABASE_URL = env.SUPABASE_URL || 'https://grkppyxvyojtygqxevwz.supabase.co';
const SERVICE_KEY = env.SUPABASE_SERVICE_ROLE_KEY || '';
const ADMIN_EMAIL = 'odrich217@gmail.com';
const BOSS_NAMES: Record<string, string> = { smog_king: 'Smog King', static_titan: 'Static Titan', gloom_golem: 'Gloom Golem' };

async function getUser(token: string): Promise<{ id: string; email?: string } | null> {
  try {
    const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { Authorization: `Bearer ${token}`, apikey: SERVICE_KEY } });
    if (!r.ok) return null;
    const u = (await r.json()) as { id?: string; email?: string };
    return u?.id ? { id: u.id, email: u.email } : null;
  } catch { return null; }
}

export default async function handler(req: Req, res: Res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed' }); }
  if (!SERVICE_KEY || !env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return res.status(503).json({ error: 'Push not configured' });

  const h = req.headers['authorization'];
  const auth = (Array.isArray(h) ? h[0] : h) ?? '';
  const token = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  const user = token ? await getUser(token) : null;
  if (!user) return res.status(401).json({ error: 'Sign in first' });
  if ((user.email ?? '').toLowerCase() !== ADMIN_EMAIL) return res.status(403).json({ error: 'Admins only' });

  let body: Record<string, unknown> = {};
  try { body = (typeof req.body === 'string' ? JSON.parse(req.body) : (req.body as Record<string, unknown>)) ?? {}; } catch { return res.status(400).json({ error: 'Invalid JSON' }); }
  const raidId = typeof body.raidId === 'string' && /^[0-9a-f-]{36}$/i.test(body.raidId) ? body.raidId : '';
  if (!raidId) return res.status(400).json({ error: 'raidId required' });

  try {
    const rr = await sb(`boss_raids?select=id,boss_type,place_name,status&id=eq.${raidId}`);
    const raid = ((await rr.json().catch(() => [])) as { id: string; boss_type: string; place_name: string; status: string }[])[0];
    if (!raid) return res.status(404).json({ error: 'Raid not found' });
    if (raid.status !== 'live') return res.status(400).json({ error: 'Raid is not live' });
    const place = (raid.place_name || 'a secret spot').replace(/\s+/g, ' ').trim().slice(0, 60);
    const sr = await sb('push_subscriptions?select=endpoint,p256dh,auth&prefs->>drops=eq.true&limit=5000');
    if (!sr.ok) return res.status(502).json({ error: 'Could not load subscribers' });
    const subs = (await sr.json()) as PushSub[];
    const out = await deliver(subs, {
      title: `👹 Boss raid at ${place}! Crew up.`,
      body: `${BOSS_NAMES[raid.boss_type] ?? 'A boss'} is live for 60 minutes. Team up on the Live Map and split the loot.`,
      url: `/?raid=${raid.id}`, tag: `raid-${raid.id}`, category: 'drops',
    });
    return res.status(200).json({ ...out, total: subs.length });
  } catch (e) {
    console.error('raid-push error', e);
    return res.status(500).json({ error: 'Push failed' });
  }
}
