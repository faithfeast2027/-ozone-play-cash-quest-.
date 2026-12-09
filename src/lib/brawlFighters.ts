// Block Brawl: fighter roster + full-body skeleton (forward kinematics) + code-drawn cartoon art.
// Everything is drawn with canvas paths, no image assets. Hit points come from the same skeleton
// that is drawn, so a punch or kick visibly lands where it connects.

export type FighterId = 'ozone' | 'oziion' | 'nyco' | 'peach';
export type SpecialKind = 'orb' | 'dash' | 'wave' | 'spin';
export type HairStyle = 'dreads' | 'crown' | 'twists' | 'puffs' | 'braids';

export type FighterDef = {
  id: FighterId;
  name: string;
  tag: string; // one-line style
  style: string; // fighting style label
  speed: number; // walk speed multiplier
  power: number; // damage multiplier
  hp: number;
  special: { kind: SpecialKind; name: string };
  ultra: string;
  look: {
    skin: string; skinDark: string;
    top: string; topHi: string; trim: string;
    pants: string; shoes: string; shoeAccent: string;
    hair: string[]; hairStyle: HairStyle; beard?: boolean;
    chain?: boolean; orb?: boolean; headphones?: boolean; hoops?: boolean; stripes?: boolean; puffer?: boolean; hood?: boolean; camo?: boolean; backpack?: string;
    aura: string;
  };
};

export const ROSTER: FighterDef[] = [
  {
    id: 'ozone', name: 'Ozone', tag: 'The mascot. Holo-orb in hand.', style: 'Balanced brawler',
    speed: 1, power: 1, hp: 100,
    special: { kind: 'orb', name: 'Orb Blast' }, ultra: 'Orb Storm',
    look: { skin: '#8d5a3b', skinDark: '#6b412a', top: '#17181f', topHi: '#2c2f3b', trim: '#3a3e4c', pants: '#2b2f3a', shoes: '#eeeef4', shoeAccent: '#e23a44', hair: ['#d9363e', '#a4aab3'], hairStyle: 'dreads', beard: true, chain: true, orb: true, puffer: true, aura: '#5feaff' },
  },
  {
    id: 'oziion', name: 'OZiiON', tag: 'Red locs. Gold crown.', style: 'Power hitter',
    speed: 0.9, power: 1.15, hp: 105,
    special: { kind: 'dash', name: 'Crown Rush' }, ultra: 'Three Heads One Crown',
    look: { skin: '#6e432b', skinDark: '#52301e', top: '#7a0f1c', topHi: '#a3192b', trim: '#f2c14e', pants: '#151515', shoes: '#161616', shoeAccent: '#f2c14e', hair: ['#e0262e', '#b31b22'], hairStyle: 'crown', beard: true, chain: true, aura: '#ffd34d' },
  },
  {
    id: 'nyco', name: 'Nycodizzyyy', tag: 'Headphones on. Beat drops.', style: 'Rhythm fighter',
    speed: 1, power: 0.95, hp: 100,
    special: { kind: 'wave', name: 'Bass Drop' }, ultra: 'Drop the Beat',
    look: { skin: '#5a3825', skinDark: '#432819', top: '#5b2a86', topHi: '#7438ab', trim: '#f5c542', pants: '#1d2238', shoes: '#f5c542', shoeAccent: '#1d2238', hair: ['#ff2a2a', '#c4161c'], hairStyle: 'twists', beard: true, headphones: true, hood: true, aura: '#b98cff' },
  },
  {
    id: 'peach', name: 'Kirichaaa', tag: 'Young rapper. Blonde-tip locs. Kicks for days.', style: 'Speed kicker',
    speed: 1.2, power: 0.88, hp: 95,
    special: { kind: 'spin', name: 'Kirichaaa Whirl' }, ultra: 'Georgia Heat',
    look: { skin: '#b07a52', skinDark: '#8e5d3b', top: '#4a5560', topHi: '#66727e', trim: '#c9ccd1', pants: '#6b7350', shoes: '#ffffff', shoeAccent: '#ff7a2e', hair: ['#1a1210', '#f2cf6b'], hairStyle: 'braids', puffer: true, hood: true, camo: true, backpack: '#1f8a4c', aura: '#ff9b5c' },
  },
];
export const fighterById = (id: string) => ROSTER.find((f) => f.id === id) ?? ROSTER[0];

// ---------------------------------------------------------------- skeleton
export const BODY = { thigh: 44, shin: 42, torso: 58, neck: 8, head: 17, upper: 30, fore: 28 };
export const FULL_H = 186; // approx standing height (world units)

export type Pose = {
  lean: number; head: number; // torso lean (fwd +), head tilt
  sF: number; eF: number; sB: number; eB: number; // arms: shoulder angle from down (fwd +), elbow bend
  hF: number; kF: number; hB: number; kB: number; // legs: hip angle from down (fwd +), knee bend
  dy: number; rot: number; // vertical offset (- = up), whole-body fall rotation (backward +)
};

export const P = {
  idle: { lean: 0.08, head: 0, sF: 0.7, eF: 2.0, sB: 0.45, eB: 2.15, hF: 0.34, kF: 0.36, hB: -0.3, kB: 0.28, dy: 0, rot: 0 } as Pose,
  jab: { lean: 0.22, head: 0.05, sF: 1.56, eF: 0.04, sB: 0.5, eB: 2.2, hF: 0.45, kF: 0.4, hB: -0.38, kB: 0.2, dy: 2, rot: 0 } as Pose,
  cross: { lean: 0.32, head: 0.08, sF: 0.6, eF: 2.2, sB: 1.52, eB: 0.06, hF: 0.5, kF: 0.5, hB: -0.42, kB: 0.1, dy: 4, rot: 0 } as Pose,
  upperWind: { lean: 0.1, head: 0, sF: 0.2, eF: 1.5, sB: 0.5, eB: 2.1, hF: 0.4, kF: 0.8, hB: -0.35, kB: 0.6, dy: 10, rot: 0 } as Pose,
  upper: { lean: 0.05, head: -0.15, sF: 2.45, eF: 0.75, sB: 0.4, eB: 2.0, hF: 0.25, kF: 0.1, hB: -0.25, kB: 0.05, dy: -6, rot: 0 } as Pose,
  kickWind: { lean: -0.05, head: 0, sF: 0.9, eF: 1.9, sB: 0.3, eB: 2.0, hF: 1.0, kF: 1.6, hB: -0.12, kB: 0.1, dy: 0, rot: 0 } as Pose,
  kick: { lean: -0.32, head: 0.1, sF: 0.9, eF: 1.8, sB: -0.5, eB: 1.2, hF: 1.58, kF: 0.04, hB: -0.1, kB: 0.05, dy: 0, rot: 0 } as Pose,
  block: { lean: -0.06, head: 0.12, sF: 1.05, eF: 2.55, sB: 0.95, eB: 2.65, hF: 0.4, kF: 0.6, hB: -0.35, kB: 0.5, dy: 6, rot: 0 } as Pose,
  hit: { lean: -0.38, head: -0.45, sF: 0.25, eF: 0.7, sB: -0.2, eB: 0.6, hF: 0.25, kF: 0.3, hB: -0.4, kB: 0.4, dy: 2, rot: 0 } as Pose,
  push: { lean: 0.18, head: 0, sF: 1.5, eF: 0.12, sB: 1.42, eB: 0.22, hF: 0.5, kF: 0.5, hB: -0.45, kB: 0.15, dy: 4, rot: 0 } as Pose,
  dash: { lean: 0.62, head: 0.25, sF: 1.0, eF: 1.7, sB: -0.4, eB: 1.3, hF: 0.9, kF: 1.1, hB: -0.7, kB: 0.4, dy: 8, rot: 0 } as Pose,
  stompUp: { lean: 0, head: -0.1, sF: 2.9, eF: 0.3, sB: 2.8, eB: 0.35, hF: 0.6, kF: 1.2, hB: -0.2, kB: 1.0, dy: -38, rot: 0 } as Pose,
  stomp: { lean: 0.2, head: 0.1, sF: 0.9, eF: 0.2, sB: 0.8, eB: 0.3, hF: 0.6, kF: 1.1, hB: -0.6, kB: 0.9, dy: 18, rot: 0 } as Pose,
  win: { lean: 0, head: -0.12, sF: 3.0, eF: 0.25, sB: 0.4, eB: 2.4, hF: 0.15, kF: 0.05, hB: -0.15, kB: 0.05, dy: 0, rot: 0 } as Pose,
  down: { lean: 0, head: 0.1, sF: 2.6, eF: 0.4, sB: 2.4, eB: 0.6, hF: 0.15, kF: 0.25, hB: -0.05, kB: 0.4, dy: 0, rot: 1.5 } as Pose,
};

export function mixPose(a: Pose, b: Pose, t: number): Pose {
  const o = {} as Pose;
  (Object.keys(a) as (keyof Pose)[]).forEach((k) => { o[k] = a[k] + (b[k] - a[k]) * t; });
  return o;
}
export const ease = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

type V = { x: number; y: number };
export type Skel = {
  hip: V; neck: V; head: V; shF: V; elF: V; haF: V; shB: V; elB: V; haB: V; knF: V; ftF: V; knB: V; ftB: V;
  shinF: number; shinB: number; headAng: number; lean: number; f: number; rot: number;
};
const dir = (a: number): V => ({ x: Math.sin(a), y: Math.cos(a) });

/** Builds world-space joints. x,y = fighter ground point; f = facing (1 right, -1 left); s = body scale (boss is bigger). */
export function skeleton(p: Pose, x: number, y: number, f: number, s = 1): Skel {
  const B = BODY;
  const footY = (h: number, k: number) => B.thigh * Math.cos(h) + B.shin * Math.cos(h - k);
  const hipH = Math.max(footY(p.hF, p.kF), footY(p.hB, p.kB));
  const L = (v: V): V => v; // local coords: x forward, y down, origin = ground under hip
  const hip = L({ x: 0, y: -hipH + p.dy });
  const add = (a: V, d: V, len: number): V => ({ x: a.x + d.x * len, y: a.y + d.y * len });
  const up = { x: Math.sin(p.lean), y: -Math.cos(p.lean) };
  const neck = add(hip, up, B.torso);
  const sh = add(hip, up, B.torso - 6);
  const ha = p.lean + p.head;
  const head = add(neck, { x: Math.sin(ha), y: -Math.cos(ha) }, B.head + B.neck - 2);
  const elF = add(sh, dir(p.sF), B.upper); const haF = add(elF, dir(p.sF + p.eF), B.fore);
  const elB = add(sh, dir(p.sB), B.upper); const haB = add(elB, dir(p.sB + p.eB), B.fore);
  const knF = add(hip, dir(p.hF), B.thigh); const ftF = add(knF, dir(p.hF - p.kF), B.shin);
  const knB = add(hip, dir(p.hB), B.thigh); const ftB = add(knB, dir(p.hB - p.kB), B.shin);
  // whole-body fall rotation around the ground point (backward = away from facing)
  const th = -p.rot; const c = Math.cos(th), si = Math.sin(th);
  const W = (v: V): V => { const rx = v.x * c - v.y * si; const ry = v.x * si + v.y * c; return { x: x + rx * f * s, y: y + ry * s }; };
  return {
    hip: W(hip), neck: W(neck), head: W(head), shF: W(sh), elF: W(elF), haF: W(haF), shB: W(sh), elB: W(elB), haB: W(haB),
    knF: W(knF), ftF: W(ftF), knB: W(knB), ftB: W(ftB), shinF: p.hF - p.kF, shinB: p.hB - p.kB, headAng: ha, lean: p.lean, f, rot: p.rot,
  };
}

// ---------------------------------------------------------------- drawing
export type ToScreen = (v: V) => V;
const OUT = '#0b0a10';

function limb(ctx: CanvasRenderingContext2D, pts: V[], w: number, color: string, k: number) {
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y); for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.strokeStyle = OUT; ctx.lineWidth = (w + 4) * k; ctx.stroke();
  ctx.strokeStyle = color; ctx.lineWidth = w * k; ctx.stroke();
}
function dot(ctx: CanvasRenderingContext2D, v: V, r: number, color: string, k: number, outline = true) {
  ctx.beginPath(); ctx.arc(v.x, v.y, r * k, 0, Math.PI * 2);
  if (outline) { ctx.fillStyle = OUT; ctx.beginPath(); ctx.arc(v.x, v.y, (r + 2) * k, 0, Math.PI * 2); ctx.fill(); ctx.beginPath(); ctx.arc(v.x, v.y, r * k, 0, Math.PI * 2); }
  ctx.fillStyle = color; ctx.fill();
}
function shoe(ctx: CanvasRenderingContext2D, foot: V, shinAbs: number, f: number, k: number, look: FighterDef['look']) {
  const a = shinAbs + Math.PI / 2; // shoe points perpendicular to the shin, toward the front
  const dx = Math.sin(a) * f, dy = Math.cos(a);
  const ang = Math.atan2(dy, dx);
  ctx.save(); ctx.translate(foot.x + dx * 5 * k, foot.y + dy * 5 * k); ctx.rotate(ang);
  ctx.fillStyle = OUT; ctx.beginPath(); ctx.ellipse(0, 0, 15 * k, 8 * k, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = look.shoes; ctx.beginPath(); ctx.ellipse(0, -0.5 * k, 13 * k, 6 * k, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = look.shoeAccent; ctx.fillRect(-6 * k, -1 * k, 10 * k, 2.4 * k);
  ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.fillRect(-13 * k, 3.2 * k, 26 * k, 2 * k);
  ctx.restore();
}

export type DrawOpts = { flash?: number; aura?: number; t: number; boss?: boolean; shield?: number; power?: number; holdOrb?: boolean };

/** Draws a full-body fighter from a world skeleton. `S` maps world -> screen, `k` is the world->px scale. */
function bpRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

export function drawFighter(ctx: CanvasRenderingContext2D, def: FighterDef, sk: Skel, S: ToScreen, k: number, o: DrawOpts) {
  const L = def.look; const f = sk.f;
  const s = (v: V) => S(v);
  const hip = s(sk.hip), neck = s(sk.neck), head = s(sk.head);
  const shF = s(sk.shF), elF = s(sk.elF), haF = s(sk.haF), shB = s(sk.shB), elB = s(sk.elB), haB = s(sk.haB);
  const knF = s(sk.knF), ftF = s(sk.ftF), knB = s(sk.knB), ftB = s(sk.ftB);
  // ground shadow
  const g = S({ x: (sk.ftF.x + sk.ftB.x) / 2, y: 0 });
  ctx.fillStyle = 'rgba(0,0,0,.38)'; ctx.beginPath(); ctx.ellipse(g.x, g.y + 2 * k, 38 * k, 7 * k, 0, 0, Math.PI * 2); ctx.fill();
  if (o.aura) {
    ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.35 * o.aura;
    const gr = ctx.createRadialGradient(hip.x, hip.y - 30 * k, 10 * k, hip.x, hip.y - 30 * k, 120 * k);
    gr.addColorStop(0, L.aura); gr.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = gr;
    ctx.beginPath(); ctx.arc(hip.x, hip.y - 30 * k, 120 * k, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  }
  const sleeve = L.puffer ? 15 : 13;
  // back arm + back leg (darker)
  limb(ctx, [hip, knB, ftB], 14, shade(L.pants, -0.18), k); shoe(ctx, ftB, sk.shinB, f, k, L);
  limb(ctx, [shB, elB, haB], sleeve, shade(L.top, -0.15), k); dot(ctx, haB, 6.5, L.skinDark, k);
  if (L.orb && o.holdOrb) drawOrb(ctx, haB.x, haB.y - 9 * k, 9 * k, o.t);
  // torso (tapered quad)
  const tx = neck.x - hip.x, ty = neck.y - hip.y; const tl = Math.hypot(tx, ty) || 1; const nx = -ty / tl, ny = tx / tl;
  if (L.backpack) {
    // green chevron-print designer backpack, worn on the back (behind the torso)
    const sd = nx * f > 0 ? -1 : 1;
    const cxp = hip.x + tx * 0.55 + nx * sd * 17 * k, cyp = hip.y + ty * 0.55 + ny * sd * 17 * k;
    const ang = Math.atan2(ty, tx) + Math.PI / 2;
    ctx.save(); ctx.translate(cxp, cyp); ctx.rotate(ang);
    const bw = 14 * k, bh = 36 * k;
    ctx.fillStyle = OUT; bpRect(ctx, -bw / 2 - 2 * k, -bh / 2 - 2 * k, bw + 4 * k, bh + 4 * k, 6 * k); ctx.fill();
    ctx.fillStyle = L.backpack; bpRect(ctx, -bw / 2, -bh / 2, bw, bh, 5 * k); ctx.fill();
    ctx.save(); ctx.clip(); ctx.strokeStyle = shade(L.backpack, 0.35); ctx.lineWidth = 1.1 * k;
    for (let yy = -bh / 2; yy < bh / 2 + 4 * k; yy += 4 * k) { ctx.beginPath(); for (let xx = -bw / 2 - 4 * k; xx <= bw / 2 + 4 * k; xx += 4 * k) { ctx.lineTo(xx, yy + (((xx / (4 * k)) | 0) % 2 ? 2 * k : 0)); } ctx.stroke(); }
    ctx.restore();
    ctx.strokeStyle = '#e9e2cf'; ctx.lineWidth = 1.6 * k; ctx.beginPath(); ctx.moveTo(-bw / 2 + 2 * k, -bh * 0.18); ctx.lineTo(bw / 2 - 2 * k, -bh * 0.18); ctx.stroke();
    ctx.restore();
  }
  const hw = 13 * k, sw = (L.puffer ? 19 : 17) * k;
  const quad = [{ x: hip.x + nx * hw, y: hip.y + ny * hw }, { x: neck.x + nx * sw, y: neck.y + ny * sw }, { x: neck.x - nx * sw, y: neck.y - ny * sw }, { x: hip.x - nx * hw, y: hip.y - ny * hw }];
  ctx.lineJoin = 'round'; ctx.beginPath(); quad.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath();
  ctx.strokeStyle = OUT; ctx.lineWidth = 9 * k; ctx.stroke(); ctx.fillStyle = L.top; ctx.fill();
  ctx.strokeStyle = L.top; ctx.lineWidth = 5 * k; ctx.stroke();
  // torso details
  const along = (t: number, side: number) => ({ x: hip.x + tx * t + nx * side * k, y: hip.y + ty * t + ny * side * k });
  ctx.lineCap = 'round';
  if (L.puffer) { ctx.strokeStyle = L.topHi; ctx.lineWidth = 2.2 * k; [0.3, 0.55, 0.8].forEach((t) => { const a = along(t, -15), b = along(t, 15); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }); }
  if (L.stripes) { ctx.strokeStyle = L.trim; ctx.lineWidth = 2.6 * k; const a = along(0.05, -11 * f), b = along(0.95, -16 * f); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
  if (L.hood) { ctx.strokeStyle = L.trim; ctx.lineWidth = 2 * k; [-4, 4].forEach((d) => { const a = along(0.9, d), b = along(0.62, d); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }); ctx.fillStyle = L.topHi; const hb = along(1.02, -10 * f); ctx.beginPath(); ctx.arc(hb.x, hb.y, 9 * k, 0, Math.PI * 2); ctx.fill(); }
  // zipper / center line
  ctx.strokeStyle = 'rgba(0,0,0,.28)'; ctx.lineWidth = 1.5 * k; { const a = along(0.05, 3 * f), b = along(0.92, 4 * f); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
  if (L.chain) { const a = along(0.92, -9), b = along(0.92, 9), m = along(0.6, 2 * f); ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 2.6 * k; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.quadraticCurveTo(m.x, m.y, b.x, b.y); ctx.stroke(); ctx.fillStyle = '#ffe58a'; ctx.beginPath(); ctx.arc(m.x, m.y + 2 * k, 3.4 * k, 0, Math.PI * 2); ctx.fill(); }
  // belt line
  { const a = along(0.04, -13), b = along(0.04, 13); ctx.strokeStyle = shade(L.pants, -0.3); ctx.lineWidth = 3 * k; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
  // front leg
  limb(ctx, [hip, knF, ftF], 14.5, L.pants, k);
  if (L.camo) { const cs = [shade(L.pants, -0.35), shade(L.pants, 0.25), '#3d3a2a']; [[hip, knF], [knF, ftF]].forEach(([a, b], si) => { for (let j = 0; j < 4; j++) { const u = 0.15 + j * 0.22; const px = a.x + (b.x - a.x) * u + ((j % 2) ? 3 : -3) * k, py = a.y + (b.y - a.y) * u; ctx.fillStyle = cs[(j + si) % 3]; ctx.beginPath(); ctx.ellipse(px, py, 4.2 * k, 2.6 * k, (j + si) * 0.9, 0, Math.PI * 2); ctx.fill(); } }); }
  shoe(ctx, ftF, sk.shinF, f, k, L);
  // neck + head
  limb(ctx, [neck, { x: neck.x + (head.x - neck.x) * 0.45, y: neck.y + (head.y - neck.y) * 0.45 }], 9, L.skinDark, k);
  drawHead(ctx, def, head, sk.headAng, f, k, o.t, sk.rot);
  // front arm (on top)
  limb(ctx, [shF, elF, haF], sleeve, L.top, k);
  if (L.puffer || L.stripes || L.hood) { ctx.strokeStyle = L.trim; ctx.lineWidth = 2 * k; ctx.beginPath(); const c1 = lerpV(elF, haF, 0.78), c0 = lerpV(elF, haF, 0.7); ctx.moveTo(c0.x, c0.y); ctx.lineTo(c1.x, c1.y); ctx.stroke(); }
  dot(ctx, haF, 7, L.skin, k);
  if (o.shield && o.shield > 0) { ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.strokeStyle = `rgba(120,220,255,${0.4 + 0.3 * Math.sin(o.t * 10)})`; ctx.lineWidth = 4 * k; ctx.beginPath(); ctx.ellipse(hip.x, hip.y - 40 * k, 62 * k, 110 * k, 0, 0, Math.PI * 2); ctx.stroke(); ctx.restore(); }
  if (o.power && o.power > 0) { ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = `rgba(255,120,60,${0.25 + 0.15 * Math.sin(o.t * 16)})`; [haF, haB].forEach((h) => { ctx.beginPath(); ctx.arc(h.x, h.y, 14 * k, 0, Math.PI * 2); ctx.fill(); }); ctx.restore(); }
  if (o.flash && o.flash > 0) { ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = o.flash * 0.8; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 4 * k; ctx.beginPath(); ctx.arc(head.x, head.y, (20 + (1 - o.flash) * 14) * k, 0, Math.PI * 2); ctx.stroke(); ctx.restore(); }
}

function drawHead(ctx: CanvasRenderingContext2D, def: FighterDef, c: V, ang: number, f: number, k: number, t: number, rot: number) {
  const L = def.look; const r = BODY.head * k;
  ctx.save(); ctx.translate(c.x, c.y); ctx.rotate((ang - rot) * f); ctx.scale(f, 1);
  // back hair (behind head)
  if (L.hairStyle === 'dreads' || L.hairStyle === 'crown') {
    const n = 9;
    for (let i = 0; i < n; i++) {
      const a = Math.PI * (1.05 + (i / (n - 1)) * 0.95); // roots across the top-back of the head
      const sx = Math.cos(a) * r * 0.92, sy = Math.sin(a) * r * 0.92;
      const sway = Math.sin(t * 5 + i) * 3 * k;
      const len = (30 + (i % 3) * 7) * k;
      const ex = sx - (10 + i * 1.4) * k + sway, ey = sy + len;
      ctx.lineCap = 'round';
      ctx.strokeStyle = OUT; ctx.lineWidth = 8 * k; ctx.beginPath(); ctx.moveTo(sx, sy); ctx.quadraticCurveTo(sx - 14 * k, sy + len * 0.35, ex, ey); ctx.stroke();
      ctx.strokeStyle = L.hair[i % L.hair.length]; ctx.lineWidth = 5.4 * k; ctx.beginPath(); ctx.moveTo(sx, sy); ctx.quadraticCurveTo(sx - 14 * k, sy + len * 0.35, ex, ey); ctx.stroke();
    }
  }
  if (L.hairStyle === 'braids') {
    // locs pulled back, dark roots, blonde ends
    for (let i = 0; i < 8; i++) {
      const a = Math.PI * (1.0 + (i / 7) * 0.85);
      const sx = Math.cos(a) * r * 0.9, sy = Math.sin(a) * r * 0.9;
      const sway = Math.sin(t * 5 + i) * 2.5 * k;
      const len = (28 + (i % 3) * 5) * k;
      const ex = sx - (12 + i * 1.2) * k + sway, ey = sy + len;
      const cx = sx - 12 * k, cy = sy + len * 0.35;
      const mx = (sx + 2 * cx + ex) / 4, my = (sy + 2 * cy + ey) / 4; // ~midpoint on curve
      const qx = sx + (cx - sx) * 0.5, qy = sy + (cy - sy) * 0.5;
      ctx.lineCap = 'round';
      ctx.strokeStyle = OUT; ctx.lineWidth = 7.4 * k; ctx.beginPath(); ctx.moveTo(sx, sy); ctx.quadraticCurveTo(cx, cy, ex, ey); ctx.stroke();
      ctx.strokeStyle = L.hair[0]; ctx.lineWidth = 5 * k; ctx.beginPath(); ctx.moveTo(sx, sy); ctx.quadraticCurveTo(qx, qy, mx, my); ctx.stroke();
      ctx.strokeStyle = L.hair[1] ?? '#f2cf6b'; ctx.lineWidth = 5 * k; ctx.beginPath(); ctx.moveTo(mx, my); ctx.quadraticCurveTo((cx + ex) / 2, (cy + ey) / 2, ex, ey); ctx.stroke();
    }
  }
  if (L.hairStyle === 'puffs') { [[-r * 0.55, -r * 1.05, r * 0.62], [-r * 1.0, -r * 0.45, r * 0.55]].forEach(([x, y, rr]) => { ctx.fillStyle = OUT; ctx.beginPath(); ctx.arc(x, y, rr + 2 * k, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = L.hair[0]; ctx.beginPath(); ctx.arc(x, y, rr, 0, Math.PI * 2); ctx.fill(); }); }
  // face
  ctx.fillStyle = OUT; ctx.beginPath(); ctx.arc(0, 0, r + 2 * k, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = L.skin; ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
  // ear
  ctx.fillStyle = L.skinDark; ctx.beginPath(); ctx.arc(-r * 0.18, r * 0.1, r * 0.22, 0, Math.PI * 2); ctx.fill();
  // hair cap on top
  ctx.fillStyle = L.hairStyle === 'twists' || L.hairStyle === 'puffs' ? L.hair[0] : L.hair[0];
  ctx.beginPath(); ctx.arc(0, 0, r * 1.02, Math.PI * 1.02, Math.PI * 1.95); ctx.quadraticCurveTo(r * 0.2, -r * 0.45, -r * 0.9, -r * 0.05); ctx.closePath(); ctx.fill();
  if (L.hairStyle === 'dreads' || L.hairStyle === 'crown') { for (let i = 0; i < 6; i++) { const a = Math.PI * (1.08 + i * 0.15); ctx.fillStyle = L.hair[(i + 1) % L.hair.length]; ctx.beginPath(); ctx.arc(Math.cos(a) * r * 0.86, Math.sin(a) * r * 0.86, 4.2 * k, 0, Math.PI * 2); ctx.fill(); } }
  if (L.hairStyle === 'braids') { ctx.strokeStyle = '#4a3a2c'; ctx.lineWidth = 1.3 * k; for (let i = 0; i < 4; i++) { const yy = -r * (0.25 + i * 0.2); ctx.beginPath(); ctx.moveTo(r * 0.55 - i * r * 0.05, yy - r * 0.15); ctx.quadraticCurveTo(0, yy - r * 0.3, -r * 0.85, yy + r * 0.2); ctx.stroke(); } }
  if (L.hairStyle === 'twists') { for (let i = 0; i < 6; i++) { ctx.fillStyle = L.hair[(i + 1) % L.hair.length]; const a = Math.PI * (1.05 + i * 0.16); ctx.beginPath(); ctx.arc(Math.cos(a) * r * 0.95, Math.sin(a) * r * 0.95, 3.2 * k, 0, Math.PI * 2); ctx.fill(); } }
  // eye + brow
  ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.ellipse(r * 0.48, -r * 0.12, r * 0.2, r * 0.17, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = OUT; ctx.beginPath(); ctx.arc(r * 0.55, -r * 0.1, r * 0.1, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = OUT; ctx.lineWidth = 2.6 * k; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(r * 0.28, -r * 0.42); ctx.lineTo(r * 0.74, -r * 0.32); ctx.stroke();
  // nose + mouth
  ctx.fillStyle = L.skinDark; ctx.beginPath(); ctx.arc(r * 0.93, r * 0.1, r * 0.13, 0, Math.PI * 2); ctx.fill();
  if (L.beard) { ctx.fillStyle = '#1b130e'; ctx.beginPath(); ctx.arc(r * 0.15, r * 0.25, r * 0.86, 0.05 * Math.PI, 0.62 * Math.PI); ctx.lineTo(r * 0.1, r * 0.3); ctx.closePath(); ctx.fill(); }
  ctx.strokeStyle = L.beard ? '#f4e6dc' : '#5a2a22'; ctx.lineWidth = 2 * k; ctx.beginPath(); ctx.moveTo(r * 0.55, r * 0.45); ctx.lineTo(r * 0.82, r * 0.42); ctx.stroke();
  if (L.hoops) { ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 1.8 * k; ctx.beginPath(); ctx.arc(-r * 0.18, r * 0.5, r * 0.22, 0, Math.PI * 2); ctx.stroke(); }
  if (L.headphones) {
    ctx.strokeStyle = OUT; ctx.lineWidth = 5 * k; ctx.beginPath(); ctx.arc(-r * 0.1, 0, r * 1.12, Math.PI * 1.08, Math.PI * 1.92); ctx.stroke();
    ctx.strokeStyle = '#2a2a33'; ctx.lineWidth = 3 * k; ctx.stroke();
    ctx.fillStyle = OUT; ctx.beginPath(); ctx.ellipse(-r * 0.15, r * 0.05, r * 0.42, r * 0.5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = L.trim; ctx.beginPath(); ctx.ellipse(-r * 0.15, r * 0.05, r * 0.32, r * 0.4, 0, 0, Math.PI * 2); ctx.fill();
  }
  if (L.hairStyle === 'crown') {
    ctx.translate(-r * 0.05, -r * 1.02);
    ctx.fillStyle = OUT; ctx.beginPath(); crownPath(ctx, r * 1.25, r * 0.85); ctx.lineWidth = 4 * k; ctx.strokeStyle = OUT; ctx.stroke();
    const gg = ctx.createLinearGradient(0, -r * 0.85, 0, 0); gg.addColorStop(0, '#fff0a8'); gg.addColorStop(1, '#e0a92a'); ctx.fillStyle = gg; ctx.fill();
    ctx.fillStyle = '#e0262e'; ctx.beginPath(); ctx.arc(0, -r * 0.25, r * 0.12, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}
function crownPath(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.moveTo(-w / 2, 0); ctx.lineTo(-w / 2, -h * 0.55); ctx.lineTo(-w / 4, -h * 0.25); ctx.lineTo(0, -h); ctx.lineTo(w / 4, -h * 0.25); ctx.lineTo(w / 2, -h * 0.55); ctx.lineTo(w / 2, 0); ctx.closePath();
}

export function drawOrb(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, t: number) {
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  const g = ctx.createRadialGradient(x, y, r * 0.1, x, y, r * 2.2); g.addColorStop(0, 'rgba(160,250,255,.9)'); g.addColorStop(0.4, 'rgba(70,200,255,.45)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r * 2.2, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  ctx.save();
  const g2 = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r); g2.addColorStop(0, '#e9fdff'); g2.addColorStop(0.5, '#62d8ff'); g2.addColorStop(1, '#7b4dff');
  ctx.fillStyle = g2; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = Math.max(1, r * 0.12); ctx.beginPath(); ctx.arc(x, y, r * 0.62, t * 4, t * 4 + 2.2); ctx.stroke();
  ctx.restore();
}

const lerpV = (a: V, b: V, t: number): V => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
export function shade(hex: string, amt: number) {
  const n = parseInt(hex.slice(1), 16); let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const f = (c: number) => Math.max(0, Math.min(255, Math.round(amt < 0 ? c * (1 + amt) : c + (255 - c) * amt)));
  r = f(r); g = f(g); b = f(b);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

/** Small idle portrait for the select screen (draws into its own canvas). */
export function drawPortrait(canvas: HTMLCanvasElement, def: FighterDef, t: number, f = 1) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth || 100, h = canvas.clientHeight || 120;
  if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  const ctx = canvas.getContext('2d'); if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
  const k = Math.min((h * 0.9) / FULL_H, (w * 1.15) / FULL_H);
  const pose = { ...P.idle, dy: Math.sin(t * 5) * 2 };
  const sk = skeleton(pose, 0, 0, f);
  const S = (v: V) => ({ x: w / 2 + v.x * k - 8 * k * f, y: h * 0.95 + v.y * k });
  drawFighter(ctx, def, sk, S, k, { t, holdOrb: true });
}
