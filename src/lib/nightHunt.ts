// Night Mode Hunts: rare neon gems that appear between 9 pm and 5 am.
// Gem positions are deterministic (same for every player) and recomputed server-side by
// collect_night_gem / night_gem_pos in supabase/migrations/20261128020000_boss_raids_night_hunts.sql.
// Keep NIGHT_CELL, GEMS_PER_CELL, the md5 seed string and nightDate() in sync with the SQL.
import { supabase } from '@/lib/supabase';

export const NIGHT_CELL = 0.005; // ~550 m
export const GEMS_PER_CELL = 2; // ~6 gems within 500 m
export const NIGHT_RADIUS_M = 500;
export const NIGHT_COLLECT_M = 40;
export const NIGHT_MAX = 15;

export type NightGem = { key: string; lat: number; lng: number; hue: 'purple' | 'cyan'; dist: number };

// ---------- md5 (RFC 1321), tiny, no deps ----------
function md5(str: string): string {
  const bytes = new TextEncoder().encode(str);
  const len = bytes.length;
  const nBlocks = ((len + 8) >> 6) + 1;
  const w = new Uint32Array(nBlocks * 16);
  for (let i = 0; i < len; i++) w[i >> 2] |= bytes[i] << ((i % 4) * 8);
  w[len >> 2] |= 0x80 << ((len % 4) * 8);
  w[nBlocks * 16 - 2] = (len * 8) >>> 0;
  w[nBlocks * 16 - 1] = Math.floor((len * 8) / 0x100000000);
  const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  for (let blk = 0; blk < nBlocks; blk++) {
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F: number, g: number;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
      else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      const tmp = D; D = C; C = B;
      const sum = (A + F + K[i] + w[blk * 16 + g]) >>> 0;
      const s = S[(i >> 4) * 4 + (i % 4)];
      B = (B + ((sum << s) | (sum >>> (32 - s)))) >>> 0;
      A = tmp;
    }
    a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
  }
  const hex = (n: number) => Array.from({ length: 4 }, (_, i) => ((n >>> (i * 8)) & 0xff).toString(16).padStart(2, '0')).join('');
  return hex(a0) + hex(b0) + hex(c0) + hex(d0);
}

const toRad = (d: number) => (d * Math.PI) / 180;
export function distM(aLat: number, aLng: number, bLat: number, bLng: number) {
  const dLat = toRad(bLat - aLat), dLng = toRad(bLng - aLng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(s));
}

/** Night hunts show between 9 pm and 5 am on the player's own clock. */
export function isNightLocal(d = new Date()) { const h = d.getHours(); return h >= 21 || h < 5; }

/** The night's seed date: America/New_York time minus 6 h (matches the SQL), YYYY-MM-DD. */
export function nightDate(d = new Date()) {
  return new Date(d.getTime() - 6 * 3600000).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
}

export function gemPos(ci: number, cj: number, night: string, k: number) {
  const h = md5(`${ci}:${cj}:${night}:${k}`);
  const fa = parseInt(h.slice(0, 8), 16) / 4294967295, fb = parseInt(h.slice(8, 16), 16) / 4294967295;
  return { lat: (ci + fa) * NIGHT_CELL, lng: (cj + fb) * NIGHT_CELL, hue: (parseInt(h[16], 16) % 2 ? 'cyan' : 'purple') as NightGem['hue'] };
}

/** All of tonight's gems within `radius` metres of the player, nearest first. */
export function gemsAround(lat: number, lng: number, radius = NIGHT_RADIUS_M, night = nightDate()): NightGem[] {
  const ci0 = Math.floor(lat / NIGHT_CELL), cj0 = Math.floor(lng / NIGHT_CELL);
  const out: NightGem[] = [];
  for (let di = -2; di <= 2; di++) for (let dj = -2; dj <= 2; dj++) {
    const ci = ci0 + di, cj = cj0 + dj;
    for (let k = 0; k < GEMS_PER_CELL; k++) {
      const p = gemPos(ci, cj, night, k);
      const dist = distM(lat, lng, p.lat, p.lng);
      if (dist <= radius) out.push({ key: `${night}:${ci}:${cj}:${k}`, lat: p.lat, lng: p.lng, hue: p.hue, dist });
    }
  }
  return out.sort((a, b) => a.dist - b.dist);
}

export async function fetchClaimedTonight(night = nightDate()): Promise<Set<string>> {
  const { data } = await supabase.from('night_gem_claims').select('gem_key').eq('night', night).limit(100);
  return new Set((data ?? []).map((r) => (r as { gem_key: string }).gem_key));
}

export type NightCollect = { ok: boolean; text: string; reward?: number; count?: number };
export async function collectNightGem(gem: NightGem, f: { lat: number; lng: number; acc: number }, playerId: string | null): Promise<NightCollect> {
  const { data, error } = await supabase.rpc('collect_night_gem', { p_gem_key: gem.key, p_lat: f.lat, p_lng: f.lng, p_acc: f.acc, p_player_id: playerId });
  if (error) return { ok: false, text: error.message };
  const r = data as { reward: number; count: number; max: number; member: boolean };
  return { ok: true, reward: r.reward, count: r.count, text: `+${r.reward} sparks · neon gem ${r.count}/${r.max} tonight${r.member ? ' · member bonus' : ''}` };
}
