// Vercel serverless function (Node runtime): AI Riddle Hunts.
// POST /api/riddle { lat, lng, acc }  (Authorization: Bearer <supabase access token>)
//   -> 200 { hunt: { id, riddle, hints: [], hints_used, max_hints, hint_radius_m, reward_now, created_at, expires_at }, resumed? }
// The server picks a real named place within 800 m from OpenStreetMap (Overpass), Ozone (Gemini) writes a riddle
// and 3 hints about it, and the hunt is stored in riddle_hunts with the service role. The target name/lat/lng and
// unrevealed hints never leave the server; the client only gets the riddle text and a rough search radius.
// Hints, warmer/colder checks and solving go through Supabase RPCs (reveal_riddle_hint, check_riddle_warmth, solve_riddle).
// Max 3 hunts per ET day (also enforced by a DB trigger). Falls back to template riddles when Gemini is unavailable.
// Plain fetch, no npm deps. Env: GEMINI_API_KEY (optional, templates otherwise), SUPABASE_SERVICE_ROLE_KEY, SUPABASE_URL.

type Req = { method?: string; headers: Record<string, string | string[] | undefined>; body?: unknown; socket?: { remoteAddress?: string } };
type Res = { status: (code: number) => Res; json: (body: unknown) => void; setHeader: (k: string, v: string) => void };

const env: Record<string, string | undefined> = (globalThis as unknown as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const SUPABASE_URL = env.SUPABASE_URL || env.VITE_SUPABASE_URL || 'https://grkppyxvyojtygqxevwz.supabase.co';
const SUPABASE_ANON_KEY = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY ||
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imdya3BweXh2eW9qdHlncXhldnd6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI0MzQ0OTEsImV4cCI6MjEwODAxMDQ5MX0.VLzb1MsqRcTEsa8NvejpEBkCjhGq3LtzbxCvQ_CPwRU';
const SERVICE_KEY = env.SUPABASE_SERVICE_ROLE_KEY || '';
// Same fallback chain as api/ozone-chat.ts: a 404/429/5xx moves on to the next model.
const MODELS = [env.GEMINI_MODEL, 'gemini-2.5-flash-lite', 'gemini-2.0-flash', 'gemini-2.5-flash', 'gemini-flash-lite-latest', 'gemini-flash-latest', 'gemini-2.0-flash-lite'].filter(Boolean) as string[];
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const RADIUS = 800;
const MIN_DIST = 90;
const DAILY_MAX = 3;

// ---- in-memory rate limit (per warm instance) ----
const hits = new Map<string, number[]>();
function rateLimited(key: string, max = 6, windowMs = 60_000) {
  const now = Date.now();
  const list = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  list.push(now); hits.set(key, list);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.length || now - v[v.length - 1] > windowMs) hits.delete(k);
  return list.length > max;
}
const header = (req: Req, name: string) => { const v = req.headers[name.toLowerCase()]; return Array.isArray(v) ? v[0] : v; };
const clientIp = (req: Req) => { const f = header(req, 'x-forwarded-for'); return (f ? f.split(',')[0].trim() : '') || header(req, 'x-real-ip') || req.socket?.remoteAddress || 'unknown'; };

async function verifyUser(token: string): Promise<string | null> {
  try {
    const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { Authorization: `Bearer ${token}`, apikey: SUPABASE_ANON_KEY } });
    if (!r.ok) return null;
    const u = (await r.json().catch(() => ({}))) as { id?: string };
    return u?.id ?? null;
  } catch { return null; }
}

async function sb(path: string, init: RequestInit = {}) {
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
  });
}

/** Start of today in America/New_York as an ISO string. */
function etDayStartISO(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(now).map((p) => [p.type, p.value]));
  const asUTC = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  const offset = asUTC - Math.floor(now.getTime() / 1000) * 1000; // ET wall clock minus real UTC
  return new Date(Date.UTC(+parts.year, +parts.month - 1, +parts.day) - offset).toISOString();
}

function distM(a: number, b: number, c: number, d: number) {
  const R = 6371000, r = (x: number) => (x * Math.PI) / 180;
  const h = Math.sin(r(c - a) / 2) ** 2 + Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(r(d - b) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function compass(a: number, b: number, c: number, d: number) {
  const r = (x: number) => (x * Math.PI) / 180;
  const y = Math.sin(r(d - b)) * Math.cos(r(c));
  const x = Math.cos(r(a)) * Math.sin(r(c)) - Math.sin(r(a)) * Math.cos(r(c)) * Math.cos(r(d - b));
  const deg = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  return ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(deg / 45) % 8];
}

// ---------------- places ----------------
type Kind = 'park' | 'cafe' | 'library' | 'worship' | 'artwork' | 'landmark' | 'fountain' | 'museum';
type Place = { name: string; kind: Kind; lat: number; lng: number; dist: number; tags: Record<string, string> };
type OsmEl = { type: string; lat?: number; lon?: number; center?: { lat: number; lon: number }; bounds?: { minlat: number; minlon: number; maxlat: number; maxlon: number }; tags?: Record<string, string> };

function kindOf(t: Record<string, string>): Kind | null {
  if (t.leisure === 'park' || t.leisure === 'garden') return 'park';
  if (t.amenity === 'cafe') return 'cafe';
  if (t.amenity === 'library') return 'library';
  if (t.amenity === 'place_of_worship') return 'worship';
  if (t.amenity === 'fountain') return 'fountain';
  if (t.tourism === 'artwork') return 'artwork';
  if (t.tourism === 'museum') return 'museum';
  if (t.tourism === 'attraction' || t.tourism === 'viewpoint' || t.historic) return 'landmark';
  return null;
}

async function findPlaces(lat: number, lng: number): Promise<Place[]> {
  const a = `(around:${RADIUS},${lat.toFixed(6)},${lng.toFixed(6)})`;
  const q = `[out:json][timeout:12];(
nwr${a}["name"]["leisure"~"^(park|garden)$"];
nwr${a}["name"]["amenity"~"^(cafe|library|place_of_worship|fountain)$"];
nwr${a}["name"]["tourism"~"^(artwork|attraction|museum|viewpoint)$"];
nwr${a}["name"]["historic"]["historic"!~"^(grave|tomb|boundary_stone|milestone)$"];
);out bb qt 150;`;
  for (const url of OVERPASS) {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 13_000);
    try {
      const r = await fetch(url, { method: 'POST', signal: ctl.signal, headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'OzoneCashQuest/1.0 (riddle hunts)' }, body: `data=${encodeURIComponent(q)}` });
      if (!r.ok) continue;
      const j = (await r.json().catch(() => null)) as { elements?: OsmEl[] } | null;
      if (!j?.elements) continue;
      const seen = new Set<string>();
      const out: Place[] = [];
      for (const el of j.elements) {
        const tags = el.tags ?? {}; const name = (tags.name || '').trim(); const kind = kindOf(tags);
        if (!name || !kind || name.length > 80) continue;
        let plat = el.lat, plng = el.lon;
        if (plat == null && el.bounds) {
          const b = el.bounds;
          if (distM(b.minlat, b.minlon, b.maxlat, b.maxlon) > 320) continue; // too big to "arrive" at its middle
          plat = (b.minlat + b.maxlat) / 2; plng = (b.minlon + b.maxlon) / 2;
        }
        if (plat == null && el.center) { plat = el.center.lat; plng = el.center.lon; }
        if (plat == null || plng == null) continue;
        const d = distM(lat, lng, plat, plng);
        if (d < MIN_DIST || d > RADIUS) continue;
        const key = name.toLowerCase();
        if (seen.has(key)) continue; seen.add(key);
        out.push({ name, kind, lat: plat, lng: plng, dist: d, tags });
      }
      return out;
    } catch { /* try the next mirror */ } finally { clearTimeout(t); }
  }
  throw new Error('overpass_unavailable');
}

function choose(places: Place[]): Place {
  // Prefer a comfortable 150-600 m walk and a mix of kinds.
  const weight = (p: Place) => (p.dist >= 150 && p.dist <= 600 ? 3 : 1) * (p.kind === 'artwork' || p.kind === 'landmark' || p.kind === 'fountain' ? 1.4 : 1);
  const total = places.reduce((s, p) => s + weight(p), 0);
  let r = Math.random() * total;
  for (const p of places) { r -= weight(p); if (r <= 0) return p; }
  return places[0];
}

const KIND_WORD: Record<Kind, string> = { park: 'park', cafe: 'cafe', library: 'library', worship: 'place of worship', artwork: 'piece of public art', landmark: 'landmark', fountain: 'fountain', museum: 'museum' };

// ---------------- riddle writing ----------------
type Written = { riddle: string; hints: string[]; ai: boolean };

function maskName(text: string, name: string) {
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(new RegExp(esc, 'gi'), 'this spot');
}

function fallbackRiddle(p: Place, dir: string): Written {
  const T: Record<Kind, string[]> = {
    park: ['I have no roof but plenty of shade, where dogs and kids and picnics are made. Find my benches, trees and grass. Come say hi before the daylight has passed.', 'Green is my carpet, the sky is my ceiling. Swings and squirrels give me my feeling. Where am I?'],
    cafe: ['I wake up the town with a roasty perfume. Mugs clink and laptops hum in my room. Where am I?', 'Beans become magic behind my counter. Foam hearts and pastries are what you encounter. Find me!'],
    library: ['I hold a thousand worlds but never leave my place. Whisper when you visit, and borrow some space. Where am I?', 'My shelves are stacked with stories untold. A card is your key, and reading is gold.'],
    worship: ['People gather here in quiet and song. My doors have welcomed neighbors for long. Find me, and be respectful when you come along.'],
    artwork: ['I never speak, yet I tell a tale. Painted or sculpted, I am art without a sale. Find me where the public can see.'],
    landmark: ['I have stood here while the city grew. Locals know my story, now you will too. Find me!'],
    fountain: ['I dance all day but never take a step. Coins make wishes in the water I have kept.'],
    museum: ['Behind my doors the past is on display. Treasures and stories live here every day.'],
  };
  const list = T[p.kind];
  const street = p.tags['addr:street'];
  const first = p.name.replace(/^the\s+/i, '');
  return {
    riddle: list[Math.floor(Math.random() * list.length)],
    hints: [
      `You are looking for a ${KIND_WORD[p.kind]}.`,
      `Head ${dir}. It is about ${Math.round(p.dist / 100) * 100} m from where this hunt started${street ? `, on or near ${street}` : ''}.`,
      `Its name starts with "${first.slice(0, Math.min(3, first.length))}" and has ${first.split(/\s+/).length} word${first.split(/\s+/).length === 1 ? '' : 's'}.`,
    ],
    ai: false,
  };
}

async function writeRiddle(key: string | undefined, p: Place, dir: string): Promise<Written> {
  const fb = fallbackRiddle(p, dir);
  if (!key) return fb;
  const facts = [
    `Name: ${p.name}`, `Kind: ${KIND_WORD[p.kind]}`,
    p.tags.cuisine && `Cuisine: ${p.tags.cuisine}`, p.tags.religion && `Religion: ${p.tags.religion}`, p.tags.denomination && `Denomination: ${p.tags.denomination}`,
    p.tags.artwork_type && `Artwork type: ${p.tags.artwork_type}`, p.tags.artist_name && `Artist: ${p.tags.artist_name}`, p.tags.historic && `Historic type: ${p.tags.historic}`,
    p.tags['addr:street'] && `Street: ${p.tags['addr:street']}`, p.tags.description && `Description: ${String(p.tags.description).slice(0, 200)}`,
    `Direction from the player: ${dir}`, `Distance from the player: about ${Math.round(p.dist / 50) * 50} m`,
  ].filter(Boolean).join('\n');
  const system = `You are Ozone, the upbeat field-buddy host of the Ozone Play city exploration app. You write short, clever, family-friendly riddles that send a player on a walk to a real nearby place. Output only JSON.`;
  const prompt = `Write a riddle hunt for this real place:\n${facts}\n\nReturn JSON exactly like {"riddle":"...","hints":["...","...","..."]}.\nRules:\n- riddle: 2 to 4 short rhyming or playful lines, under 320 characters. Describe what the place is or what happens there. NEVER include the place's name or any word from its name.\n- hints: 3 hints that each reveal more. Hint 1: what kind of place it is. Hint 2: the direction and rough distance, plus the street if known. Hint 3: nearly gives it away (first letters of the name or a famous detail), still without the full name.\n- Safe for teens, no scary or unsafe instructions, never tell them to trespass or enter private property.`;
  const body = JSON.stringify({
    system_instruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { temperature: 0.9, maxOutputTokens: 500, responseMimeType: 'application/json' },
    safetySettings: [
      { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_LOW_AND_ABOVE' },
      { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_LOW_AND_ABOVE' },
      { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_LOW_AND_ABOVE' },
      { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
    ],
  });
  for (const model of MODELS) {
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 12_000);
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: ctl.signal }).finally(() => clearTimeout(t));
      if ([404, 429, 500, 503].includes(r.status)) continue;
      if (!r.ok) return fb;
      const data = (await r.json().catch(() => ({}))) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
      const text = (data.candidates?.[0]?.content?.parts ?? []).map((x) => x.text ?? '').join('').trim().replace(/^```(json)?|```$/g, '');
      const j = JSON.parse(text) as { riddle?: unknown; hints?: unknown };
      const riddle = typeof j.riddle === 'string' ? j.riddle.trim().slice(0, 400) : '';
      const hints = Array.isArray(j.hints) ? j.hints.filter((h): h is string => typeof h === 'string' && !!h.trim()).map((h) => h.trim().slice(0, 240)).slice(0, 3) : [];
      if (!riddle || hints.length < 3) return fb;
      return { riddle: maskName(riddle, p.name), hints: [maskName(hints[0], p.name), maskName(hints[1], p.name), maskName(hints[2], p.name)], ai: true };
    } catch { /* bad JSON / timeout: try the next model */ }
  }
  return fb;
}

// ---------------- handler ----------------
const SAFE_COLS = 'id,status,riddle,hints_used,hint_radius_m,created_at,expires_at';
type Row = { id: string; status: string; riddle: string; hints_used: number; hint_radius_m: number; created_at: string; expires_at: string };
const publicHunt = (h: Row) => ({ ...h, hints: [], max_hints: 3, reward_now: Math.max(40 - 10 * (h.hints_used || 0), 10) });

export default async function handler(req: Req, res: Res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed' }); }
  const auth = header(req, 'authorization') ?? '';
  const token = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  if (!token) return res.status(401).json({ error: 'Sign in to start a riddle hunt.' });
  if (rateLimited(`ip:${clientIp(req)}`, 10)) return res.status(429).json({ error: 'Slow down a sec. Try again in a minute.' });
  if (!SERVICE_KEY) return res.status(503).json({ error: 'Riddle hunts are not switched on yet.' });
  const userId = await verifyUser(token);
  if (!userId) return res.status(401).json({ error: 'Your session expired. Sign in again.' });
  if (rateLimited(`user:${userId}`, 4)) return res.status(429).json({ error: 'Slow down a sec. Try again in a minute.' });

  let body: { lat?: unknown; lng?: unknown; acc?: unknown } = {};
  try { body = (typeof req.body === 'string' ? JSON.parse(req.body) : (req.body as typeof body)) ?? {}; } catch { return res.status(400).json({ error: 'Invalid JSON' }); }
  const lat = Number(body.lat), lng = Number(body.lng), acc = Number(body.acc ?? 0);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return res.status(400).json({ error: 'Turn on location to start a riddle hunt.' });
  if (Number.isFinite(acc) && acc > 300) return res.status(400).json({ error: 'GPS is too fuzzy right now. Step outside and try again.' });

  try {
    const now = new Date().toISOString();
    await sb(`riddle_hunts?user_id=eq.${userId}&status=eq.active&expires_at=lte.${encodeURIComponent(now)}`, { method: 'PATCH', body: JSON.stringify({ status: 'expired' }) });
    const active = await sb(`riddle_hunts?select=${SAFE_COLS}&user_id=eq.${userId}&status=eq.active&order=created_at.desc&limit=1`);
    const activeRows = active.ok ? ((await active.json()) as Row[]) : [];
    if (activeRows[0]) return res.status(200).json({ hunt: publicHunt(activeRows[0]), resumed: true });

    const today = await sb(`riddle_hunts?select=id&user_id=eq.${userId}&created_at=gte.${encodeURIComponent(etDayStartISO())}`);
    const used = today.ok ? ((await today.json()) as unknown[]).length : 0;
    if (used >= DAILY_MAX) return res.status(429).json({ error: `That's all ${DAILY_MAX} riddle hunts for today. New riddles at midnight ET!`, code: 'daily_cap' });

    let places: Place[];
    try { places = await findPlaces(lat, lng); }
    catch { return res.status(503).json({ error: 'The map service is busy. Try again in a minute.' }); }
    if (!places.length) return res.status(404).json({ error: 'No named spots within a 10-minute walk to hide a riddle. Try a busier area!' });

    const target = choose(places);
    const dir = compass(lat, lng, target.lat, target.lng);
    const w = await writeRiddle(env.GEMINI_API_KEY, target, dir);
    const radius = Math.min(Math.ceil((target.dist + 100) / 100) * 100, 900);

    const ins = await sb(`riddle_hunts?select=${SAFE_COLS}`, {
      method: 'POST', headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ user_id: userId, riddle: w.riddle, hints: w.hints, target_name: target.name, target_kind: target.kind, target_lat: target.lat, target_lng: target.lng, origin_lat: lat, origin_lng: lng, hint_radius_m: radius, ai: w.ai }),
    });
    if (!ins.ok) {
      const txt = await ins.text().catch(() => '');
      if (/riddle_daily_cap/.test(txt)) return res.status(429).json({ error: `That's all ${DAILY_MAX} riddle hunts for today. New riddles at midnight ET!`, code: 'daily_cap' });
      if (/riddle_active/.test(txt)) return res.status(409).json({ error: 'Finish or skip your current riddle first.' });
      console.error('riddle insert failed', ins.status, txt.slice(0, 300));
      return res.status(502).json({ error: 'Could not hide the riddle. Try again.' });
    }
    const row = ((await ins.json()) as Row[])[0];
    return res.status(200).json({ hunt: publicHunt(row), ai: w.ai });
  } catch (e) {
    console.error('riddle error', e);
    return res.status(502).json({ error: 'Ozone lost signal. Try again.' });
  }
}
