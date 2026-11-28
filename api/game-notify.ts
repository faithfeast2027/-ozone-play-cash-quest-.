// @ts-nocheck -- Vercel Node function; @types/node is not installed in this repo (same as push-send.ts).
// Push notifications for Buddy Battles and Friendly Ghost Buddies.
//
// POST /api/game-notify { kind: 'battle', battleId }  caller must be a player in that battle.
//   Pushes the OTHER player: new challenge / challenge accepted / your move / battle result.
// POST /api/game-notify { kind: 'ghost', raceId }     caller must be the racer of a won, just-finished race.
//   Pushes the ghost's owner: "<name> beat your Friendly Ghost".
// Uses the 'crew' notification preference (friends & crew). Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, VAPID_*.
import { sb, deliver } from './push-send.js';

const env = (globalThis as any).process?.env ?? {};
const SUPABASE_URL = env.SUPABASE_URL || 'https://grkppyxvyojtygqxevwz.supabase.co';
const SERVICE_KEY = env.SUPABASE_SERVICE_ROLE_KEY || '';
const UUID = /^[0-9a-f-]{36}$/i;
const sent = new Set<string>();

async function getUser(token: string) {
  try {
    const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { Authorization: `Bearer ${token}`, apikey: SERVICE_KEY } });
    if (!r.ok) return null;
    const u = await r.json();
    return u?.id ? { id: u.id as string } : null;
  } catch { return null; }
}
async function one(path: string) { const r = await sb(path); const rows = await r.json().catch(() => []); return Array.isArray(rows) ? rows[0] : null; }
async function nameOf(id: string) { return (await one(`profiles?select=username&id=eq.${id}`))?.username || 'A friend'; }
async function pushTo(userId: string, data: object) {
  const r = await sb(`push_subscriptions?select=endpoint,p256dh,auth&prefs->>crew=eq.true&user_id=eq.${userId}`);
  const subs = await r.json().catch(() => []);
  if (!Array.isArray(subs) || !subs.length) return { sent: 0 };
  return deliver(subs, data);
}

export default async function handler(req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed' }); }
  if (!SERVICE_KEY || !env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return res.status(200).json({ sent: 0, configured: false });
  const auth = String(req.headers?.authorization ?? '');
  const token = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  const user = token ? await getUser(token) : null;
  if (!user) return res.status(401).json({ error: 'Sign in first' });
  let body: any = {};
  try { body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body ?? {}); } catch { return res.status(400).json({ error: 'Invalid JSON' }); }

  try {
    if (body.kind === 'battle') {
      const id = String(body.battleId ?? '');
      if (!UUID.test(id)) return res.status(400).json({ error: 'battleId required' });
      const b = await one(`buddy_battles?select=id,challenger,opponent,status,wager,turn,c_ready,o_ready,winner&id=eq.${id}`);
      if (!b || (b.challenger !== user.id && b.opponent !== user.id)) return res.status(403).json({ error: 'Not your battle' });
      const target = b.challenger === user.id ? b.opponent : b.challenger;
      const targetReady = target === b.challenger ? b.c_ready : b.o_ready;
      const key = `${id}:${b.status}:${b.turn}:${b.c_ready}:${b.o_ready}`;
      if (sent.has(key)) return res.status(200).json({ sent: 0, duplicate: true });
      sent.add(key); if (sent.size > 5000) sent.clear();
      const name = await nameOf(user.id);
      let title = '', text = '';
      if (b.status === 'pending' && user.id === b.challenger) { title = '⚔️ Buddy Battle challenge!'; text = `${name} challenged your buddy${b.wager ? ` for ⚡ ${b.wager} sparks` : ''}. Tap to fight.`; }
      else if (b.status === 'active' && b.turn === 1 && !b.c_ready && !b.o_ready) { title = '⚔️ Challenge accepted!'; text = `${name} accepted your Buddy Battle. Make your first move!`; }
      else if (b.status === 'active' && !targetReady) { title = '⚔️ Your move!'; text = `${name} is waiting on you in Buddy Battles (turn ${b.turn}).`; }
      else if (b.status === 'done') { title = '⚔️ Battle over'; text = b.winner === target ? `You beat ${name}! 🏆` : b.winner ? `${name} won the Buddy Battle. Rematch?` : `Your battle with ${name} ended in a draw.`; }
      else return res.status(200).json({ sent: 0 });
      const out = await pushTo(target, { title, body: text, url: '/?battle=1', tag: `battle-${id}`, category: 'crew' });
      return res.status(200).json(out);
    }

    if (body.kind === 'ghost') {
      const id = String(body.raceId ?? '');
      if (!UUID.test(id)) return res.status(400).json({ error: 'raceId required' });
      if (sent.has(`g:${id}`)) return res.status(200).json({ sent: 0, duplicate: true });
      const r = await one(`ghost_races?select=id,racer,racer_name,ghost_owner,won,finished_at,ghost_time_s,racer_time_s,distance_m&id=eq.${id}`);
      if (!r || r.racer !== user.id) return res.status(403).json({ error: 'Not your race' });
      if (!r.won || r.ghost_owner === user.id || !r.finished_at || Date.now() - Date.parse(r.finished_at) > 10 * 60_000) return res.status(200).json({ sent: 0 });
      sent.add(`g:${id}`);
      const by = Math.max(1, Math.round(r.ghost_time_s - Number(r.racer_time_s)));
      const dist = r.distance_m >= 1000 ? `${(r.distance_m / 1000).toFixed(2)} km` : `${r.distance_m} m`;
      const out = await pushTo(r.ghost_owner, { title: '👻 Your Friendly Ghost got beat!', body: `${r.racer_name || 'A friend'} beat your ${dist} ghost by ${by}s. Race back?`, url: '/?ghosts=1', tag: `ghost-${id}`, category: 'crew' });
      return res.status(200).json(out);
    }
    return res.status(400).json({ error: 'Unknown kind' });
  } catch (e) {
    console.error('game-notify error', e);
    return res.status(500).json({ error: 'Notify failed' });
  }
}
