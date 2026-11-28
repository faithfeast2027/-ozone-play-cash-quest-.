// Vercel serverless function: push "🎧 Listen party is live" to players when the admin starts a party.
// POST /api/party-push { partyId }   (Authorization: Bearer <admin supabase access token>)
//   -> { sent, failed, removed, total }
// Reuses the Web Push sender + service-role REST helper from push-send.
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT.
import { sb, deliver, type PushSub } from './push-send.js';

type Req = { method?: string; headers: Record<string, string | string[] | undefined>; body?: unknown };
type Res = { status: (code: number) => Res; json: (body: unknown) => void; setHeader: (k: string, v: string) => void };

const env: Record<string, string | undefined> = (globalThis as unknown as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const SUPABASE_URL = env.SUPABASE_URL || 'https://grkppyxvyojtygqxevwz.supabase.co';
const SERVICE_KEY = env.SUPABASE_SERVICE_ROLE_KEY || '';
const ADMIN_EMAIL = 'odrich217@gmail.com';
const pushed = new Set<string>();

export default async function handler(req: Req, res: Res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed' }); }
  if (!SERVICE_KEY || !env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return res.status(503).json({ error: 'Push not configured' });

  const raw = req.headers.authorization;
  const auth = String(Array.isArray(raw) ? raw[0] : raw ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!auth) return res.status(401).json({ error: 'Sign in first' });
  const ur = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { Authorization: `Bearer ${auth}`, apikey: SERVICE_KEY } });
  const user = ur.ok ? ((await ur.json()) as { email?: string }) : null;
  if ((user?.email ?? '').toLowerCase() !== ADMIN_EMAIL) return res.status(403).json({ error: 'Admins only' });

  let body: Record<string, unknown> = {};
  try { body = (typeof req.body === 'string' ? JSON.parse(req.body) : (req.body as Record<string, unknown>)) ?? {}; } catch { return res.status(400).json({ error: 'Invalid JSON' }); }
  const partyId = typeof body.partyId === 'string' && /^[0-9a-f-]{36}$/i.test(body.partyId) ? body.partyId : '';
  if (!partyId) return res.status(400).json({ error: 'partyId required' });
  if (pushed.has(partyId)) return res.status(200).json({ sent: 0, duplicate: true });

  try {
    const pr = await sb(`listen_parties?select=id,ends_at,reward&id=eq.${partyId}`);
    const party = ((await pr.json().catch(() => [])) as { id: string; ends_at: string; reward: number }[])[0];
    if (!party || new Date(party.ends_at).getTime() <= Date.now()) return res.status(400).json({ error: 'Party is not live' });
    pushed.add(partyId);

    // Anyone who opted in to quests or rewards notifications.
    const sr = await sb('push_subscriptions?select=endpoint,p256dh,auth&or=(prefs->>quests.eq.true,prefs->>rewards.eq.true)&limit=5000');
    if (!sr.ok) return res.status(502).json({ error: 'Could not load subscribers' });
    const subs = (await sr.json()) as PushSub[];
    const out = await deliver(subs, {
      title: '🎧 Listen party is live — vibe out and earn sparks',
      body: `Play one full Nycodizzyyy track in the next 30 min for +${party.reward ?? 20} sparks.`,
      url: '/?radio=1',
      tag: `listen-party-${partyId}`,
      category: 'rewards',
    });
    return res.status(200).json({ ...out, total: subs.length });
  } catch (e) {
    console.error('party-push error', e);
    return res.status(500).json({ error: 'Push failed' });
  }
}
