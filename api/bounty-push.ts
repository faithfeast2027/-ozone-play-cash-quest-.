// Vercel serverless function: broadcast "Golden Bounty dropped!" to every push subscriber with the
// 'drops' preference on. Admin only (JWT email), like push-send.ts broadcast. Reuses push-send exports.
//
// POST /api/bounty-push { bountyId }  -> { sent, failed, removed, total }
import { sb, deliver, type PushSub } from './push-send.js';

type Req = { method?: string; headers: Record<string, string | string[] | undefined>; body?: unknown };
type Res = { status: (code: number) => Res; json: (body: unknown) => void; setHeader: (k: string, v: string) => void };

const env: Record<string, string | undefined> = (globalThis as unknown as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const SUPABASE_URL = env.SUPABASE_URL || 'https://grkppyxvyojtygqxevwz.supabase.co';
const SERVICE_KEY = env.SUPABASE_SERVICE_ROLE_KEY || '';
const ADMIN_EMAIL = 'odrich217@gmail.com';
const pushed = new Set<string>();

function header(req: Req, name: string) { const v = req.headers[name.toLowerCase()]; return Array.isArray(v) ? v[0] : v; }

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

  const auth = header(req, 'authorization') ?? '';
  const token = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  const user = token ? await getUser(token) : null;
  if (!user) return res.status(401).json({ error: 'Sign in first' });
  if ((user.email ?? '').toLowerCase() !== ADMIN_EMAIL) return res.status(403).json({ error: 'Admins only' });

  let body: Record<string, unknown> = {};
  try { body = (typeof req.body === 'string' ? JSON.parse(req.body) : (req.body as Record<string, unknown>)) ?? {}; } catch { return res.status(400).json({ error: 'Invalid JSON' }); }
  const bountyId = typeof body.bountyId === 'string' && /^[0-9a-f-]{36}$/i.test(body.bountyId) ? body.bountyId : '';
  if (!bountyId) return res.status(400).json({ error: 'bountyId required' });
  if (pushed.has(bountyId)) return res.status(200).json({ sent: 0, duplicate: true });

  try {
    // Only push for a bounty that is actually live.
    const br = await sb(`golden_bounties?select=id,amount,expires_at,claimed_by&id=eq.${bountyId}`);
    const b = ((await br.json().catch(() => [])) as { id: string; amount: number; expires_at: string; claimed_by: string | null }[])[0];
    if (!b || b.claimed_by || new Date(b.expires_at).getTime() <= Date.now()) return res.status(409).json({ error: 'Bounty is not live' });
    pushed.add(bountyId);

    const dollars = b.amount % 100 === 0 ? `$${b.amount / 100}` : `$${(b.amount / 100).toFixed(2)}`;
    const r = await sb('push_subscriptions?select=endpoint,p256dh,auth&prefs->>drops=eq.true&limit=5000');
    if (!r.ok) return res.status(502).json({ error: 'Could not load subscribers' });
    const subs = (await r.json()) as PushSub[];
    const out = await deliver(subs, {
      title: '💰 Golden Bounty dropped!',
      body: `${dollars} is live on the map. First one there wins it.`,
      url: '/?bounty=1',
      tag: `golden-bounty-${bountyId}`,
      category: 'drops',
    });
    return res.status(200).json({ ...out, total: subs.length });
  } catch (e) {
    console.error('bounty-push error', e);
    return res.status(500).json({ error: 'Push failed' });
  }
}
