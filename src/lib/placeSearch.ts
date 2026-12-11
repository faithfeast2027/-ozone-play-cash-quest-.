// Search box lookups for browsing the Live Map (camera only).
// - 5-digit input -> US ZIP centroid from Zippopotam.us (free, no key, CORS-enabled).
// - Anything else -> worldwide place search from Photon by Komoot (photon.komoot.io; free, no key,
//   CORS-enabled, OpenStreetMap data). Called only when the player submits, never per keystroke,
//   with a short cooldown and an in-memory cache to stay well inside fair use. Attribution: © OpenStreetMap.
// - If Photon is unreachable, one fallback try to OSM Nominatim (same submit-only, max ~1 request/second rule,
//   per its usage policy; the browser sends the site's Referer).
// Nothing here touches the player's GPS fix: check-ins and rewards never use these coordinates.

export type MapPlace = { label: string; detail: string; lat: number; lng: number; zoom: number; zip?: string };
export type PlaceResult = { ok: true; place: MapPlace } | { ok: false; reason: 'invalid' | 'notfound' | 'network' | 'slowdown' };

export const isZip = (s: string) => /^\d{5}$/.test(s.trim());
const clean = (s: string) => s.trim().replace(/\s+/g, ' ');
export const isSearchable = (s: string) => { const c = clean(s); return isZip(c) || (c.length >= 2 && c.length <= 80 && !/^\d+$/.test(c)); };

const cache = new Map<string, MapPlace>();
let lastNetAt = 0;
const COOLDOWN_MS = 1000;

const okCoord = (lat: number, lng: number) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

async function getJson(url: string, timeoutMs: number): Promise<{ status: number; json: unknown } | null> {
  const ctl = new AbortController();
  const t = window.setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    return { status: res.status, json: res.ok ? await res.json() : null };
  } catch { return null; } finally { window.clearTimeout(t); }
}

async function zip(zip: string, timeoutMs: number): Promise<PlaceResult> {
  const r = await getJson(`https://api.zippopotam.us/us/${zip}`, timeoutMs);
  if (!r) return { ok: false, reason: 'network' };
  if (r.status === 404) return { ok: false, reason: 'notfound' };
  if (r.status !== 200) return { ok: false, reason: 'network' };
  const p = (r.json as { places?: { 'place name'?: string; 'state abbreviation'?: string; latitude?: string; longitude?: string }[] }).places?.[0];
  const lat = Number(p?.latitude), lng = Number(p?.longitude);
  if (!p || !okCoord(lat, lng)) return { ok: false, reason: 'notfound' };
  const detail = [p['place name'], p['state abbreviation']].filter(Boolean).join(', ');
  return { ok: true, place: { label: zip, detail, lat, lng, zoom: 14.5, zip } };
}

const ZOOM_BY_TYPE: Record<string, number> = { country: 5, state: 7, region: 7, county: 10, city: 12.5, town: 13.5, district: 14, locality: 14, suburb: 14, village: 14.5, neighbourhood: 15 };

async function place(q: string, timeoutMs: number): Promise<PlaceResult> {
  const r = await getJson(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=1&lang=en`, timeoutMs);
  if (!r) return { ok: false, reason: 'network' };
  if (r.status === 429) return { ok: false, reason: 'slowdown' };
  if (r.status !== 200) return { ok: false, reason: 'network' };
  const f = (r.json as { features?: { properties?: Record<string, string>; geometry?: { coordinates?: number[] } }[] }).features?.[0];
  const [lng, lat] = f?.geometry?.coordinates ?? [];
  if (!f || !okCoord(lat, lng)) return { ok: false, reason: 'notfound' };
  const pr = f.properties ?? {};
  const name = pr.name || pr.city || q;
  const detail = [pr.city && pr.city !== name ? pr.city : '', pr.state && pr.state !== name ? pr.state : '', pr.country && pr.country !== name ? pr.country : ''].filter(Boolean).join(', ');
  return { ok: true, place: { label: name, detail, lat, lng, zoom: ZOOM_BY_TYPE[pr.type ?? ''] ?? 15 } };
}

async function nominatim(q: string, timeoutMs: number): Promise<PlaceResult> {
  const r = await getJson(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=jsonv2&limit=1&accept-language=en`, timeoutMs);
  if (!r) return { ok: false, reason: 'network' };
  if (r.status === 429) return { ok: false, reason: 'slowdown' };
  if (r.status !== 200) return { ok: false, reason: 'network' };
  const f = (r.json as { lat?: string; lon?: string; name?: string; display_name?: string; addresstype?: string }[])[0];
  const lat = Number(f?.lat), lng = Number(f?.lon);
  if (!f || !okCoord(lat, lng)) return { ok: false, reason: 'notfound' };
  const name = f.name || q;
  const detail = (f.display_name ?? '').split(', ').filter((x) => x !== name).slice(-2).join(', ');
  return { ok: true, place: { label: name, detail, lat, lng, zoom: ZOOM_BY_TYPE[f.addresstype ?? ''] ?? 13 } };
}

export async function lookupPlace(raw: string, timeoutMs = 8000): Promise<PlaceResult> {
  const q = clean(raw);
  if (!isSearchable(q)) return { ok: false, reason: 'invalid' };
  const key = q.toLowerCase();
  const hit = cache.get(key);
  if (hit) return { ok: true, place: hit };
  const now = Date.now();
  if (now - lastNetAt < COOLDOWN_MS) return { ok: false, reason: 'slowdown' };
  lastNetAt = now;
  let r = isZip(q) ? await zip(q, timeoutMs) : await place(q, timeoutMs);
  if (!r.ok && r.reason === 'network' && !isZip(q)) { await new Promise((ok) => window.setTimeout(ok, COOLDOWN_MS)); r = await nominatim(q, timeoutMs); }
  if (r.ok) cache.set(key, r.place);
  return r;
}
