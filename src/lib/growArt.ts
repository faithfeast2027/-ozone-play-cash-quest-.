// Grow With Me art, all drawn in code (SVG strings, no assets). Used on screen and on the share card.
import type { Kind } from '@/lib/grow';

const BG: Record<string, [string, string]> = {
  none: ['#1b1440', '#2b1d5c'], sunny: ['#7fd3ff', '#fff1b8'], night: ['#060a24', '#23185a'], gold: ['#3a2600', '#b8860b'],
  garden: ['#1f5f3a', '#9fe08a'], beach: ['#5ad1ff', '#ffe3a3'], city: ['#120626', '#4b1a6b'],
};

function sky(decor: string) {
  const [a, b] = BG[decor] ?? BG.none;
  let extra = '';
  if (decor === 'night' || decor === 'none' || decor === 'city') extra += [12, 40, 70, 150, 180, 230, 260].map((x, i) => `<circle cx="${x}" cy="${18 + ((i * 37) % 70)}" r="${i % 2 ? 1.4 : 2}" fill="#fff" opacity=".7"/>`).join('');
  if (decor === 'sunny' || decor === 'beach') extra += '<circle cx="240" cy="44" r="22" fill="#ffd84d"/>';
  if (decor === 'night') extra += '<circle cx="236" cy="42" r="16" fill="#fff6c9"/><circle cx="243" cy="36" r="14" fill="#060a24"/>';
  if (decor === 'city') extra += [0, 34, 70, 112, 150, 196, 236].map((x, i) => `<rect x="${x}" y="${150 - (i % 3) * 22}" width="30" height="${(i % 3) * 22 + 50}" fill="#2a0f48"/>`).join('');
  if (decor === 'gold') extra += [30, 90, 210, 250].map((x) => `<path d="M${x} 40l3 7 7 3-7 3-3 7-3-7-7-3 7-3z" fill="#ffe27a"/>`).join('');
  const ground = decor === 'beach' ? '#f3d38c' : decor === 'garden' ? '#2f8a45' : decor === 'sunny' ? '#58b85c' : 'rgba(255,255,255,.08)';
  return `<defs><linearGradient id="gsky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="280" height="280" rx="28" fill="url(#gsky)"/>${extra}<ellipse cx="140" cy="250" rx="150" ry="34" fill="${ground}"/>`;
}

const face = (cx: number, cy: number, s: number, m: number) => {
  const sad = m < 45;
  return `<circle cx="${cx - 7 * s}" cy="${cy}" r="${2.4 * s}" fill="#1a1030"/><circle cx="${cx + 7 * s}" cy="${cy}" r="${2.4 * s}" fill="#1a1030"/>` +
    (sad ? `<path d="M${cx - 5 * s} ${cy + 9 * s} q${5 * s} ${-5 * s} ${10 * s} 0" stroke="#1a1030" stroke-width="${1.8 * s}" fill="none" stroke-linecap="round"/>`
      : `<path d="M${cx - 5 * s} ${cy + 6 * s} q${5 * s} ${5 * s} ${10 * s} 0" stroke="#1a1030" stroke-width="${1.8 * s}" fill="none" stroke-linecap="round"/>`);
};

function pot(decor: string) {
  const c = decor === 'gold' ? '#e0b030' : '#c8643c';
  return `<path d="M104 212h72l-8 44h-56z" fill="${c}"/><rect x="98" y="204" width="84" height="14" rx="5" fill="${decor === 'gold' ? '#f5cf55' : '#de7a4e'}"/>`;
}

// p = 0..1 overall progress toward day 365
function plant(kind: Kind, p: number, m: number, decor: string) {
  const droop = m < 45 ? 14 : 0;
  let h = 6 + p * 150; // stem height above soil
  const base = 206; let top = base - h;
  if (kind === 'sunflower' && p > 0.45) top = Math.max(top, 1.9 * (8 + (p - 0.45) * 50) + 8); // keep the bloom inside the frame
  if ((kind === 'mango' || kind === 'money') && p > 0.2) top = Math.max(top, 14 + p * 70 + 8); // keep the whole canopy inside the frame
  h = base - top;
  let s = pot(decor);
  if (p < 0.012) return s + '<ellipse cx="140" cy="200" rx="9" ry="6" fill="#7a4a24"/><path d="M140 196q2-6 6-7" stroke="#6bd06b" stroke-width="2" fill="none"/>';
  const trunk = kind === 'mango' || kind === 'money';
  const sw = trunk ? 4 + p * 12 : 3 + p * 4;
  const stemCol = trunk ? '#8a5a2b' : '#3f9b3f';
  if (kind === 'money' && p > 0.25) s += `<path d="M134 ${base} C124 ${base - h * 0.5} 150 ${base - h * 0.6} 140 ${top + 10}" stroke="#a06a35" stroke-width="${sw * 0.5}" fill="none"/><path d="M146 ${base} C156 ${base - h * 0.5} 130 ${base - h * 0.6} 140 ${top + 10}" stroke="#8a5a2b" stroke-width="${sw * 0.5}" fill="none"/>`;
  else s += `<path d="M140 ${base} Q${140 + droop} ${base - h / 2} ${140 + droop} ${top}" stroke="${stemCol}" stroke-width="${sw}" fill="none" stroke-linecap="round"/>`;
  const tx = 140 + droop;
  const leafCol = m < 45 ? '#8fae4a' : kind === 'herb' ? '#3fbf55' : kind === 'money' ? '#2fa860' : '#4cc35a';
  if (kind === 'herb') {
    // classic fan leaves, several pairs up the stem
    const pairs = Math.max(1, Math.round(1 + p * 6));
    const fan = (x: number, y: number, sc: number, dir: number) => {
      const fingers = [-60, -30, 0, 30, 60, -82, 82].map((a, i) => { const len = (i < 5 ? 1 - Math.abs(a) / 120 : 0.45) * 26 * sc; const r = ((a + dir * 35 - 90 + droop) * Math.PI) / 180; const ex = x + Math.cos(r) * len; const ey = y + Math.sin(r) * len; const nx = Math.cos(r + Math.PI / 2) * 3.2 * sc; const ny = Math.sin(r + Math.PI / 2) * 3.2 * sc; return `<path d="M${x} ${y} Q${(x + ex) / 2 + nx} ${(y + ey) / 2 + ny} ${ex} ${ey} Q${(x + ex) / 2 - nx} ${(y + ey) / 2 - ny} ${x} ${y}z" fill="${leafCol}"/>`; });
      return fingers.join('');
    };
    for (let i = 0; i < pairs; i++) { const y = base - (h * (i + 1)) / (pairs + 0.6); const sc = 0.35 + p * 0.9 * (1 - i / (pairs + 2)); s += fan(140 + droop * ((base - y) / h) - 4, y, sc, -1) + fan(140 + droop * ((base - y) / h) + 4, y, sc, 1); }
    s += fan(tx, top, 0.4 + p * 0.7, 0);
    return s;
  }
  if (trunk && p > 0.2) {
    const r = 14 + p * 70;
    s += `<circle cx="${tx}" cy="${top}" r="${r}" fill="${leafCol}"/><circle cx="${tx - r * 0.6}" cy="${top + r * 0.3}" r="${r * 0.7}" fill="${leafCol}" opacity=".9"/><circle cx="${tx + r * 0.6}" cy="${top + r * 0.3}" r="${r * 0.7}" fill="${leafCol}" opacity=".9"/>`;
    if (kind === 'mango' && p > 0.6) { const n = Math.round((p - 0.6) * 22); for (let i = 0; i < n; i++) { const a = i * 2.4; s += `<ellipse cx="${tx + Math.cos(a) * r * 0.75}" cy="${top + Math.sin(a) * r * 0.55 + 8}" rx="6" ry="8" fill="#ffb02e" stroke="#e5601e" stroke-width="1.5"/>`; } }
    if (kind === 'money' && p > 0.7) { const n = Math.round((p - 0.7) * 20); for (let i = 0; i < n; i++) { const a = i * 2.1; s += `<circle cx="${tx + Math.cos(a) * r * 0.7}" cy="${top + Math.sin(a) * r * 0.5}" r="5" fill="#ffd84d" stroke="#b8860b" stroke-width="1.2"/>`; } }
    return s;
  }
  // sprout leaves
  const leaves = Math.max(1, Math.round(1 + p * 8));
  for (let i = 0; i < leaves; i++) { const y = base - (h * (i + 1)) / (leaves + 1); const dir = i % 2 ? 1 : -1; const L = 10 + p * 26; const x = 140 + droop * ((base - y) / h); s += `<path d="M${x} ${y} q${dir * L * 0.6} ${-L * 0.7 + droop * 0.4} ${dir * L} ${droop * 0.3} q${-dir * L * 0.5} ${L * 0.4} ${-dir * L} ${-droop * 0.3}z" fill="${leafCol}"/>`; }
  if (kind === 'sunflower' && p > 0.45) {
    const r = 8 + (p - 0.45) * 50;
    for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; s += `<ellipse cx="${tx + Math.cos(a) * r * 1.25}" cy="${top + Math.sin(a) * r * 1.25}" rx="${r * 0.55}" ry="${r * 0.25}" transform="rotate(${(a * 180) / Math.PI} ${tx + Math.cos(a) * r * 1.25} ${top + Math.sin(a) * r * 1.25})" fill="#ffd21f"/>`; }
    s += `<circle cx="${tx}" cy="${top}" r="${r}" fill="#6b3d12"/>` + face(tx, top - 1, r / 18, m);
  } else if (p > 0.08) s += `<circle cx="${tx}" cy="${top}" r="${4 + p * 6}" fill="${leafCol}"/>`;
  return s;
}

function pet(kind: Kind, p: number, m: number) {
  const s = 0.45 + p * 0.85; // body scale
  const cx = 140; const ground = 236; const bodyR = 34 * s; const cy = ground - bodyR; const headR = 26 * s * (1.15 - p * 0.15);
  const hy = cy - bodyR * 0.85; const col = kind === 'puppy' ? '#c98a4b' : kind === 'kitten' ? '#f2a44a' : '#eeeaf6';
  const dark = kind === 'puppy' ? '#8a5a2b' : kind === 'kitten' ? '#c46f1e' : '#cfc8e0';
  let ears = '';
  if (kind === 'puppy') ears = `<ellipse cx="${cx - headR * 0.85}" cy="${hy + (m < 45 ? 6 : 0)}" rx="${headR * 0.35}" ry="${headR * 0.7}" fill="${dark}" transform="rotate(20 ${cx - headR * 0.85} ${hy})"/><ellipse cx="${cx + headR * 0.85}" cy="${hy + (m < 45 ? 6 : 0)}" rx="${headR * 0.35}" ry="${headR * 0.7}" fill="${dark}" transform="rotate(-20 ${cx + headR * 0.85} ${hy})"/>`;
  if (kind === 'kitten') ears = `<path d="M${cx - headR * 0.9} ${hy - headR * 0.2} l${headR * 0.2} ${-headR * 0.9} l${headR * 0.6} ${headR * 0.55}z" fill="${col}"/><path d="M${cx + headR * 0.9} ${hy - headR * 0.2} l${-headR * 0.2} ${-headR * 0.9} l${-headR * 0.6} ${headR * 0.55}z" fill="${col}"/>`;
  if (kind === 'bunny') { const tilt = m < 45 ? 35 : 8; ears = `<ellipse cx="${cx - headR * 0.4}" cy="${hy - headR * 1.2}" rx="${headR * 0.25}" ry="${headR * 0.9}" fill="${col}" transform="rotate(${-tilt} ${cx - headR * 0.4} ${hy - headR * 0.5})"/><ellipse cx="${cx + headR * 0.4}" cy="${hy - headR * 1.2}" rx="${headR * 0.25}" ry="${headR * 0.9}" fill="${col}" transform="rotate(${tilt} ${cx + headR * 0.4} ${hy - headR * 0.5})"/>`; }
  const tail = kind === 'bunny' ? `<circle cx="${cx + bodyR * 0.95}" cy="${cy + bodyR * 0.3}" r="${bodyR * 0.3}" fill="#fff"/>` : `<path d="M${cx + bodyR * 0.8} ${cy} q${bodyR * 0.7} ${m < 45 ? bodyR * 0.6 : -bodyR * 0.9} ${bodyR * 0.9} ${m < 45 ? bodyR * 0.5 : -bodyR * 0.3}" stroke="${col}" stroke-width="${7 * s}" fill="none" stroke-linecap="round"/>`;
  const feet = `<ellipse cx="${cx - bodyR * 0.5}" cy="${ground - 3}" rx="${bodyR * 0.3}" ry="${6 * s}" fill="${dark}"/><ellipse cx="${cx + bodyR * 0.5}" cy="${ground - 3}" rx="${bodyR * 0.3}" ry="${6 * s}" fill="${dark}"/>`;
  const nose = kind === 'puppy' ? `<ellipse cx="${cx}" cy="${hy + headR * 0.25}" rx="${4 * s}" ry="${3 * s}" fill="#1a1030"/>` : `<path d="M${cx - 3 * s} ${hy + headR * 0.2}h${6 * s}l${-3 * s} ${3 * s}z" fill="#ff7fa8"/>`;
  const collar = p > 0.5 ? `<rect x="${cx - headR * 0.7}" y="${hy + headR * 0.8}" width="${headR * 1.4}" height="${5 * s}" rx="2" fill="#ff4fd8"/><circle cx="${cx}" cy="${hy + headR * 0.8 + 8 * s}" r="${3.5 * s}" fill="#ffd84d"/>` : '';
  return `<g class="g-tail">${tail}</g>` + `<ellipse cx="${cx}" cy="${cy}" rx="${bodyR}" ry="${bodyR * 0.9}" fill="${col}"/>` + feet + ears + `<circle cx="${cx}" cy="${hy}" r="${headR}" fill="${col}"/>` + face(cx, hy - headR * 0.1, s * 1.1, m) + nose + collar;
}

function person(x: number, ground: number, h: number, shirt: string, skin: string, m: number, bump = false) {
  const head = h * 0.2; const hy = ground - h + head;
  return `<rect x="${x - h * 0.16}" y="${hy + head}" width="${h * 0.32}" height="${h * 0.5}" rx="${h * 0.1}" fill="${shirt}"/>` + (bump ? `<ellipse cx="${x + h * 0.14}" cy="${hy + head + h * 0.32}" rx="${h * 0.1}" ry="${h * 0.12}" fill="${shirt}"/>` : '') +
    `<rect x="${x - h * 0.12}" y="${hy + head + h * 0.48}" width="${h * 0.09}" height="${h * 0.28}" fill="#2b2b4a"/><rect x="${x + h * 0.03}" y="${hy + head + h * 0.48}" width="${h * 0.09}" height="${h * 0.28}" fill="#2b2b4a"/>` +
    `<circle cx="${x}" cy="${hy}" r="${head}" fill="${skin}"/>` + face(x, hy - head * 0.1, head / 24, m);
}

function family(p: number, m: number) {
  const g = 238; let s = '';
  // home grows behind them
  const hw = 90 + p * 90; const hh = 50 + p * 60; const hx = 140 - hw / 2;
  s += `<rect x="${hx}" y="${g - hh - 20}" width="${hw}" height="${hh}" fill="rgba(255,255,255,.14)"/><path d="M${hx - 10} ${g - hh - 20}L140 ${g - hh - 20 - 40 - p * 20}L${hx + hw + 10} ${g - hh - 20}z" fill="rgba(255,255,255,.2)"/>`;
  if (p > 0.5) s += `<rect x="${hx + hw * 0.15}" y="${g - hh - 4}" width="16" height="16" fill="#ffe27a" opacity=".8"/><rect x="${hx + hw * 0.7}" y="${g - hh - 4}" width="16" height="16" fill="#ffe27a" opacity=".8"/>`;
  const skinA = '#8d5524'; const skinB = '#c68642';
  s += person(92, g, 96, '#5fe0ff', skinA, m);
  s += `<g class="g-wave"><path d="M106 186 L122 162" stroke="#5fe0ff" stroke-width="8" stroke-linecap="round"/><circle cx="123" cy="160" r="5" fill="${skinA}"/></g>`;
  s += person(150, g, 90, '#ff4fd8', skinB, m, p < 0.08 || (p > 0.78 && p < 0.82));
  if (p >= 0.08 && p < 0.25) s += `<ellipse cx="172" cy="${g - 50}" rx="13" ry="10" fill="#fff"/><circle cx="178" cy="${g - 58}" r="8" fill="${skinA}"/>`; // baby in arms
  else if (p >= 0.25) { const kh = 22 + Math.min(1, (p - 0.25) / 0.6) * 38; s += person(200, g, kh, '#ffd84d', '#a86b3c', m); }
  if (p >= 0.82) s += `<ellipse cx="166" cy="${g - 50}" rx="12" ry="9" fill="#fff"/><circle cx="171" cy="${g - 57}" r="7" fill="${skinB}"/>`;
  if (p >= 0.98) s += [60, 120, 180, 230].map((x, i) => `<circle cx="${x}" cy="${40 + (i % 2) * 14}" r="6" fill="${['#ff4fd8', '#5fe0ff', '#ffd84d', '#7cf08a'][i]}"/><path d="M${x} ${46 + (i % 2) * 14}v20" stroke="#fff" stroke-width="1" opacity=".6"/>`).join(''); // balloons
  return s;
}

export function growSvg(kind: Kind, growthDays: number, moodVal: number, decor = 'none', size = 280) {
  const p = Math.max(0, Math.min(1, growthDays / 365));
  const body = kind === 'family' ? family(p, moodVal) : kind === 'puppy' || kind === 'kitten' || kind === 'bunny' ? pet(kind, p, moodVal) : plant(kind, p, moodVal, decor);
  const grp = kind === 'family' ? 'family' : kind === 'puppy' || kind === 'kitten' || kind === 'bunny' ? 'pet' : 'plant';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 280 280" width="${size}" height="${size}">${sky(decor)}<g class="g-body g-${grp}">${body}</g></svg>`;
}
