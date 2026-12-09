import { useCallback, useEffect, useRef, useState } from 'react';
import { Car, Sparkles, Ruler, BatteryCharging, Zap, Gauge, Rocket, Coins } from 'lucide-react';
import { creditSparks, fetchWallet, getOrCreatePlayerId } from '@/lib/supabase';
import type { Character } from '@/components/SparkRunGame';
import GameShell, { type Phase, type RunResult } from '@/components/GameShell';
import { Shake, startLoop, loadImage, drawAvatar, roundRect, clamp, lerp, prefersReducedMotion, ROUNDED } from '@/lib/juice';
import { sfx, haptic } from '@/lib/sfx';
import { reportGameResult } from '@/lib/progress';
import '@/sling.css';
const IOS_LITE = typeof navigator !== 'undefined' && (/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)); // iPhone/iPad: lighter drawing so Safari doesn't run out of memory

/**
 * Sling Rider: a 2D side-view slingshot RC-car game. Original art, all drawn in code, no assets.
 * Pull back the slingshot and let go to launch a tiny neon Ozone RC car across a GIANT Centerville strip
 * (huge cones, soda cans, curbs, shopping carts). Hold for gas until the battery runs out. Go the distance.
 * Coins earned per run buy upgrades (launch power, top speed, battery), saved on this device.
 *
 * PUBLIC FLAG: while false, only the admin sees the home card (play-test). Flip to true to open it to everyone.
 */
export const SLING_PUBLIC = true;

type Props = { character: Character; onClose: () => void; onWalletUpdate?: () => void };

type Sub = 'garage' | 'aim' | 'ride';
type Feature =
  | { k: 'hill'; x0: number; len: number; h: number }
  | { k: 'ramp'; x0: number; len: number; h: number }
  | { k: 'curb'; x0: number; len: number; h: number };
type ObKind = 'cone' | 'can' | 'cart';
type Ob = { k: ObKind; x: number; w: number; h: number; hit: boolean; vx: number; vy: number; ox: number; oy: number; rot: number; vr: number; color: string };
type Spark = { x: number; y: number; taken: boolean; t: number };
type Pad = { x: number; used: boolean };
type Save = { coins: number; power: number; speed: number; battery: number };

const BEST_KEY = 'sling_rider_best';
const SAVE_KEY = 'sling_rider_garage';
const REASON = 'sling_rider';
const REWARD_CAP = 150; // must match the server cap for 'sling_rider'
const COOLDOWN_MS = 21000; // server allows one reward per reason every 20 s
const MAX_LVL = 5;
const COSTS = [30, 70, 130, 220, 350];
const WORLD = 800; // world length (units ≈ meters on the HUD)
const G = 14; // gravity
const RUN_CAP = 45; // seconds after launch
const LAUNCH_X = 0; const LAUNCH_Y = 1.6;
const CAR_L = 1.3; const CAR_H = 0.55;
const CAN_COLORS = ['#ff3b5c', '#29d3ff', '#7cf06a', '#ffb02e', '#b46bff'];

const stats = (s: Save) => ({ launch: 16 + 4 * s.power, top: 10 + 3 * s.speed, battery: 10 + 3 * s.battery });
let lastCreditAt = 0; // module-level: survives closing/reopening the game in the same session

function loadSave(): Save {
  try {
    const v = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
    if (v && typeof v === 'object') return { coins: Math.max(0, v.coins | 0), power: clamp(v.power | 0, 0, MAX_LVL), speed: clamp(v.speed | 0, 0, MAX_LVL), battery: clamp(v.battery | 0, 0, MAX_LVL) };
  } catch { /* ignore */ }
  return { coins: 0, power: 0, speed: 0, battery: 0 };
}
function writeSave(s: Save) { try { localStorage.setItem(SAVE_KEY, JSON.stringify(s)); } catch { /* ignore */ } }

function mulberry32(a: number) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function buildWorld(seed: number) {
  const rnd = mulberry32(seed);
  const feats: Feature[] = []; const obs: Ob[] = []; const sparks: Spark[] = []; const pads: Pad[] = [];
  const ob = (k: ObKind, x: number) => {
    const dims = k === 'cone' ? [1.5, 2.2] : k === 'can' ? [1.9, 3.1] : [4.6, 4.4];
    obs.push({ k, x, w: dims[0], h: dims[1], hit: false, vx: 0, vy: 0, ox: 0, oy: 0, rot: 0, vr: 0, color: CAN_COLORS[Math.floor(rnd() * CAN_COLORS.length)] });
  };
  const line = (x: number, y: number, n = 5, gap = 1.6) => { for (let i = 0; i < n; i++) sparks.push({ x: x + i * gap, y, taken: false, t: rnd() * 6 }); };
  // launch arc: high sparks only a strong launch reaches
  for (let i = 0; i < 7; i++) { const x = 14 + i * 6; const p = (x - 10) / 60; sparks.push({ x, y: 2.5 + 9 * Math.sin(Math.PI * clamp(p, 0, 1)), taken: false, t: rnd() * 6 }); }
  let x = 38;
  while (x < WORLD - 30) {
    const r = rnd();
    if (r < 0.22) { const len = 10 + rnd() * 8, h = 1.5 + rnd() * 2; feats.push({ k: 'hill', x0: x, len, h }); line(x + len / 2 - 3.2, h + 1.3); x += len; }
    else if (r < 0.42) {
      const len = 5 + rnd() * 2, h = 2 + rnd() * 1.5; feats.push({ k: 'ramp', x0: x, len, h });
      for (let i = 0; i < 6; i++) sparks.push({ x: x + len + 1.5 + i * 2, y: h + 2.2 + Math.sin(Math.PI * (i / 5)) * 2.4, taken: false, t: rnd() * 6 });
      x += len;
      if (rnd() < 0.55) { x += 7 + rnd() * 3; ob(rnd() < 0.6 ? 'cart' : 'can', x); x += 5; }
    }
    else if (r < 0.57) { const len = 14 + rnd() * 16; feats.push({ k: 'curb', x0: x, len, h: 0.9 }); line(x + 3, 2.1, 6, 1.8); x += len; }
    else if (r < 0.72) { const n = 1 + Math.floor(rnd() * 3); for (let i = 0; i < n; i++) ob('cone', x + i * 2.6); line(x - 1, 3.4, 4); x += n * 2.6; }
    else if (r < 0.82) { ob('can', x); x += 2; }
    else if (r < 0.92) { pads.push({ x, used: false }); line(x + 3, 0.9, 6, 1.5); x += 3; }
    else { ob('cart', x); x += 5; }
    x += 6 + rnd() * 8;
  }
  return { feats, obs, sparks, pads };
}

function groundAt(feats: Feature[], x: number) {
  if (x < 3 && x > -6) return x < 1.2 ? LAUNCH_Y : LAUNCH_Y * clamp(1 - (x - 1.2) / 1.8, 0, 1); // launch curb
  for (const f of feats) {
    if (x < f.x0 || x > f.x0 + f.len) continue;
    const t = (x - f.x0) / f.len;
    if (f.k === 'hill') return f.h * 0.5 * (1 - Math.cos(t * Math.PI * 2));
    if (f.k === 'ramp') return f.h * t;
    const e = 0.6; const d = x - f.x0;
    if (d < e) return f.h * (d / e);
    if (f.len - d < e) return f.h * ((f.len - d) / e);
    return f.h;
  }
  return 0;
}

export default function SlingRider({ character, onClose, onWalletUpdate }: Props) {
  const [phase, setPhase] = useState<Phase>('ready');
  const [sub, setSub] = useState<Sub>('garage');
  const [hud, setHud] = useState({ dist: 0, sparks: 0, batt: 100 });
  const [mode, setMode] = useState('GARAGE');
  const [result, setResult] = useState<RunResult | null>(null);
  const [runId, setRunId] = useState(0);
  const [best, setBest] = useState(() => parseInt(localStorage.getItem(BEST_KEY) || '0', 10) || 0);
  const [save, setSave] = useState<Save>(loadSave);
  const saveRef = useRef(save); saveRef.current = save;
  const subRef = useRef<Sub>('garage'); subRef.current = sub;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastCanvas = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => () => { const c = lastCanvas.current; if (c) { c.width = 0; c.height = 0; } }, []);
  const phaseRef = useRef<Phase>('ready'); phaseRef.current = phase;
  const playerIdRef = useRef(getOrCreatePlayerId());
  const gas = useRef({ key: false, pad: false, touch: false });
  const aim = useRef<{ sx: number; sy: number; dx: number; dy: number; active: boolean }>({ sx: 0, sy: 0, dx: 0, dy: 0, active: false });
  const launchReq = useRef<{ p: number; ang: number } | null>(null);
  const aimScale = useRef(1); // px per pull for full power (set by the loop from canvas size)

  useEffect(() => {
    const isGas = (k: string) => ['ArrowRight', 'd', 'D', 'w', 'W', 'ArrowUp', ' '].includes(k);
    const down = (e: KeyboardEvent) => {
      if (phaseRef.current !== 'playing') return;
      if (subRef.current === 'aim' && (e.key === ' ' || e.key === 'l' || e.key === 'L')) { e.preventDefault(); launchReq.current = { p: 1, ang: 0.72 }; return; }
      if (isGas(e.key)) { e.preventDefault(); gas.current.key = true; }
    };
    const up = (e: KeyboardEvent) => { if (isGas(e.key)) gas.current.key = false; };
    window.addEventListener('keydown', down); window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current; if (!canvas) return;
    const img = loadImage(character.image);
    const reduced = prefersReducedMotion();
    const shake = new Shake();
    type WP = { x: number; y: number; vx: number; vy: number; life: number; max: number; c: string; r: number };
    const wparts: WP[] = [];
    const wpops: Array<{ x: number; y: number; text: string; color: string; size: number; life: number }> = [];
    const trailPts: Array<{ x: number; y: number; life: number }> = [];
    const playing = phase === 'playing';
    const world = buildWorld((Date.now() ^ (runId * 7919)) >>> 0);
    const { feats, obs, sparks, pads } = world;
    const gAt = (x: number) => groundAt(feats, x);
    const slopeAt = (x: number) => (gAt(x + 0.05) - gAt(x - 0.05)) / 0.1;

    // car state
    const car = { x: LAUNCH_X, y: LAUNCH_Y, vx: 0, vy: 0, ang: 0, ground: true, wheel: 0, air: 0 };
    let st = stats(saveRef.current);
    let battery = st.battery; let launched = false; let runT = 0; let stillT = 0; let ended = false;
    let got = 0; let bigAirs = 0; let crashes = 0; let maxX = 0; let time = 0; let hudT = 0; let camX = -4; let camY = 0; let zoom = 1;
    let finishing = 0; let finishWhy = '';

    const finish = (why: string) => {
      if (ended) return; ended = true;
      const dist = Math.max(0, Math.round(maxX));
      const reachedEnd = why === 'end';
      const score = dist;
      const prevBest = parseInt(localStorage.getItem(BEST_KEY) || '0', 10) || 0;
      const isBest = score > prevBest;
      if (isBest) { localStorage.setItem(BEST_KEY, String(score)); setBest(score); }
      const coins = Math.floor(dist / 3) + got * 2 + (reachedEnd ? 60 : 0);
      const next = { ...saveRef.current, coins: saveRef.current.coins + coins };
      writeSave(next); setSave(next);
      const want = Math.min(REWARD_CAP, got + Math.floor(dist / 10) + (reachedEnd ? 20 : 0));
      const rep = reportGameResult('sling', score, reachedEnd || isBest);
      const headline = reachedEnd ? 'End of the strip!' : isBest ? 'New distance record!' : why === 'time' ? "Time's up!" : 'Ride over';
      const base: RunResult = {
        score, best: Math.max(score, prevBest), isBest, xp: rep.xpGained, sparks: want, level: rep.level, leveledUp: rep.leveledUp, win: reachedEnd,
        headline, sub: `${dist} m · ${got} sparks · ${bigAirs} big air${bigAirs === 1 ? '' : 's'} · +${coins} coins for upgrades`,
      };
      if (want > 0) {
        const send = () => {
          lastCreditAt = Date.now();
          creditSparks(playerIdRef.current, want, REASON, character.id)
            .then(() => { fetchWallet(playerIdRef.current).then(() => onWalletUpdate?.()); })
            .catch((e: unknown) => {
              const msg = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? 'Sparks were not saved.');
              setResult((r) => (r ? { ...r, sparks: 0, sub: `${r.sub} · sparks not saved: ${msg}` } : r));
            });
        };
        const wait = lastCreditAt + COOLDOWN_MS - Date.now();
        if (wait > 0) setTimeout(send, wait); else send(); // short runs back-to-back: wait out the server's 20 s cooldown instead of failing
      }
      if (reachedEnd || isBest) sfx.win(); else sfx.over();
      setResult(base);
      setPhase('over');
    };

    lastCanvas.current = canvas;
    const fit = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, IOS_LITE ? 1 : 1.5);
      const w = Math.max(1, canvas.clientWidth), h = Math.max(1, canvas.clientHeight);
      const bw = Math.round(w * dpr), bh = Math.round(h * dpr);
      if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; }
      const ctx = canvas.getContext('2d')!; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return { ctx, w, h };
    };

    const doLaunch = (p: number, ang: number) => {
      st = stats(saveRef.current); battery = st.battery;
      const v = st.launch * (0.35 + 0.65 * p);
      car.vx = Math.cos(ang) * v; car.vy = Math.sin(ang) * v; car.ground = false; car.y = LAUNCH_Y + 0.05;
      launched = true; runT = 0;
      subRef.current = 'ride'; setSub('ride'); setMode('GO!');
      sfx.jump(); sfx.whoosh(); haptic(25); shake.add(4, 0.2);
    };

    const stop = startLoop((rawDt) => {
      const { ctx, w, h } = fit();
      const dt = rawDt * (finishing > 0 ? 0.4 : 1);
      time += rawDt;
      const S0 = Math.min(w / 16, h / 12);
      aimScale.current = Math.min(w, h) * 0.38;

      // ---------- simulation ----------
      if (playing && launchReq.current && subRef.current === 'aim') { const r = launchReq.current; launchReq.current = null; doLaunch(r.p, r.ang); }
      const gasOn = gas.current.key || gas.current.pad || gas.current.touch;
      if (playing && launched && !ended && finishing === 0) {
        runT += dt;
        const steps = Math.max(1, Math.ceil(Math.abs(car.vx) * dt / 0.25));
        const sdt = dt / steps;
        for (let s = 0; s < steps; s++) {
          if (car.ground) {
            const sl = slopeAt(car.x); const cos = 1 / Math.sqrt(1 + sl * sl); const sin = sl * cos;
            let ax = -G * sin * 0.9 - (car.vx > 0 ? 0.6 : -0.6) * (Math.abs(car.vx) > 0.05 ? 1 : 0) - 0.004 * car.vx * Math.abs(car.vx);
            if (gasOn && battery > 0) { if (car.vx < st.top) ax += 8.5; battery = Math.max(0, battery - sdt); }
            car.vx += ax * sdt;
            if (Math.abs(car.vx) < 0.05 && !(gasOn && battery > 0)) car.vx = 0;
            const vy = car.vx * sl;
            const nx = car.x + car.vx * sdt;
            const ballisticY = car.y + vy * sdt - 0.5 * G * sdt * sdt;
            const gy = gAt(nx);
            if (ballisticY > gy + 0.03 && car.vx > 3) { car.ground = false; car.vy = vy; car.x = nx; car.y = ballisticY; car.air = 0; }
            else { car.x = nx; car.y = gy; car.vy = vy; }
          } else {
            car.vy -= G * sdt; car.x += car.vx * sdt; car.y += car.vy * sdt; car.vx *= (1 - 0.02 * sdt);
            car.air += sdt;
            const gy = gAt(car.x);
            if (car.y <= gy) {
              car.y = gy; const sl = slopeAt(car.x);
              const impact = -car.vy + car.vx * sl;
              if (impact > 13) { car.vy = impact * 0.28; car.vx *= 0.86; car.y = gy + 0.02; shake.add(5, 0.25); sfx.hit(); haptic(30); }
              else {
                car.ground = true;
                // keep the momentum along the slope
                const sp = car.vx + car.vy * sl; car.vx = clamp(sp / (1 + sl * sl), 0, 80) * (impact > 6 ? 0.92 : 0.98);
                if (car.air > 1.1) { bigAirs++; wpop('BIG AIR!', '#7cf0ff', 20); sfx.combo(bigAirs); }
                if (impact > 4) dust(car.x, car.y, 10);
              }
            }
          }
        }
        maxX = Math.max(maxX, car.x);
        car.wheel += car.vx * dt * 2.4;
        // angle
        const target = car.ground ? Math.atan(slopeAt(car.x)) : clamp(Math.atan2(car.vy, Math.max(1, car.vx)), -0.9, 0.9);
        car.ang = lerp(car.ang, target, Math.min(1, dt * (car.ground ? 18 : 4)));

        // obstacles
        for (const o of obs) {
          if (o.hit) continue;
          const left = o.x - o.w / 2 - CAR_L / 2, right = o.x + o.w / 2 + CAR_L / 2;
          if (car.x < left || car.x > right) continue;
          const top = gAt(o.x) + o.h;
          if (car.y > top - 0.15) {
            if (!car.ground && car.vy < 0 && car.y < top + 0.25 && o.k === 'cart') { car.vy = Math.abs(car.vy) * 0.45 + 3; car.y = top + 0.26; sfx.jump(); }
            continue;
          }
          // hit it
          o.hit = true; crashes++;
          const hitSpeed = Math.abs(car.vx);
          if (o.k === 'cone') { car.vx *= 0.7; car.vy = Math.max(car.vy, 3); car.ground = false; o.vx = 6 + hitSpeed * 0.6; o.vy = 7; o.vr = 9; wpop('BONK', '#ffb02e', 18); sfx.pop(); }
          else if (o.k === 'can') { car.vx *= 0.42; car.vy = Math.max(car.vy, 2); car.ground = false; o.vx = 3 + hitSpeed * 0.35; o.vy = 2.5; o.vr = 4; wpop('CLANG!', '#ff6b8a', 20); sfx.hit(); }
          else { car.vx = -Math.max(1.5, car.vx * 0.22); car.vy = Math.max(car.vy, 2.5); car.ground = false; car.x = left - 0.05; o.vx = 2.5 + hitSpeed * 0.3; o.vy = 2; o.vr = 1.6; wpop('CRASH!', '#ff4d5e', 22); sfx.hit(); } // cart rolls away so the road is never blocked
          shake.add(o.k === 'cone' ? 3 : 7, 0.3); haptic(o.k === 'cone' ? 15 : 40);
          break;
        }
        for (const o of obs) if (o.hit && (o.vx || o.vy)) { o.ox += o.vx * dt; o.oy += o.vy * dt; o.vy -= G * dt; o.rot += o.vr * dt; if (o.oy < 0) { o.oy = 0; o.vy = -o.vy * 0.3; o.vx *= 0.6; o.vr *= 0.6; if (Math.abs(o.vy) < 0.6) o.vy = 0; if (Math.abs(o.vx) < 0.3) o.vx = 0; } }

        // boost pads
        for (const p of pads) if (!p.used && car.ground && Math.abs(car.x - p.x - 1) < 1.2) { p.used = true; car.vx = Math.min(car.vx + 7, st.top * 1.7 + 6); sfx.combo(5); haptic(20); wpop('BOOST!', '#7cf06a', 20); }
        // sparks
        for (const sp of sparks) if (!sp.taken && Math.abs(sp.x - car.x) < 0.95 && Math.abs(sp.y - (car.y + CAR_H / 2)) < 1.0) {
          sp.taken = true; got++; sfx.coin(got % 12); spawnSpark(sp.x, sp.y);
        }
        // trail
        if (!reduced && !IOS_LITE && Math.abs(car.vx) > 6) trailPts.push({ x: car.x - CAR_L * 0.5, y: car.y + 0.25, life: 0.3 });

        // end checks
        if (Math.abs(car.vx) < 0.35 && car.ground) stillT += dt; else stillT = 0;
        if (car.x >= WORLD) { finishing = 1.2; finishWhy = 'end'; sfx.win(); }
        else if (stillT > (battery > 0 ? 3 : 1.0)) finish('stopped');
        else if (runT > RUN_CAP) finish('time');
      }
      if (finishing > 0) { finishing -= rawDt; if (finishing <= 0) finish(finishWhy); car.x += car.vx * dt; car.wheel += car.vx * dt * 2.4; }
      for (const t of trailPts) t.life -= rawDt;
      while (trailPts.length && trailPts[0].life <= 0) trailPts.shift();
      if (trailPts.length > 60) trailPts.splice(0, trailPts.length - 60);
      for (const q of wpops) q.life -= rawDt;
      while (wpops.length && wpops[0].life <= 0) wpops.shift();
      shake.update(rawDt);

      hudT -= rawDt;
      if (playing && hudT <= 0) {
        hudT = 0.12;
        setHud({ dist: Math.round(Math.max(0, maxX)), sparks: got, batt: Math.round(100 * battery / Math.max(0.1, st.battery)) });
        if (launched && !ended) setMode(battery <= 0 ? 'BATTERY EMPTY: COAST!' : gasOn ? 'GAS' : car.ground ? 'HOLD FOR GAS' : 'AIRBORNE');
      }

      // ---------- camera ----------
      const height = Math.max(0, car.y - gAt(car.x));
      const zTarget = clamp(1 - height / 26, 0.55, 1) * (Math.abs(car.vx) > 18 ? 0.88 : 1);
      zoom = lerp(zoom, zTarget, Math.min(1, rawDt * 2.5));
      const S = S0 * zoom;
      const aimMode = subRef.current !== 'ride';
      const tx = aimMode ? -3.5 : car.x - (w * 0.32) / S;
      camX = lerp(camX, tx, Math.min(1, rawDt * (aimMode ? 6 : 9)));
      const baseY = h * 0.8;
      const wantY = Math.max(0, car.y + 2 - (baseY - h * 0.12) / S); // keep the car on screen when it flies high
      camY = lerp(camY, wantY, Math.min(1, rawDt * 5));
      const X = (x: number) => (x - camX) * S;
      const Y = (y: number) => baseY - (y - camY) * S;

      // ---------- draw ----------
      ctx.save();
      shake.apply(ctx);
      // sky
      const sky = ctx.createLinearGradient(0, 0, 0, h);
      sky.addColorStop(0, '#120634'); sky.addColorStop(0.55, '#3a0f5e'); sky.addColorStop(1, '#ff4fa0');
      ctx.fillStyle = sky; ctx.fillRect(-20, -20, w + 40, h + 40);
      // moon + stars
      ctx.fillStyle = 'rgba(255,240,200,.9)'; ctx.beginPath(); ctx.arc(w * 0.82, h * 0.13, Math.min(w, h) * 0.05, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.7)';
      for (let i = 0; i < 28; i++) { const sx = ((i * 97.3 - camX * 1.5) % (w + 20) + w + 20) % (w + 20) - 10; const sy = (i * 53.7) % (h * 0.45); ctx.globalAlpha = 0.4 + 0.4 * Math.sin(time * 2 + i); ctx.fillRect(sx, sy, 2, 2); }
      ctx.globalAlpha = 1;
      // far parallax: giant store shelf + storefronts
      drawFar(ctx, w, h, camX, S, Y(0), time);
      // ground body
      ctx.fillStyle = '#1b1530';
      ctx.beginPath(); ctx.moveTo(-10, h + 20);
      const x0 = camX - 2, x1 = camX + w / S + 2;
      const step = Math.max(0.25, 6 / S);
      for (let x = x0; x <= x1; x += step) ctx.lineTo(X(x), Y(gAt(x)));
      ctx.lineTo(w + 10, h + 20); ctx.closePath(); ctx.fill();
      // asphalt top edge + lane dashes
      ctx.strokeStyle = '#ff4fd8'; ctx.lineWidth = Math.max(2, S * 0.12); ctx.shadowColor = '#ff4fd8'; ctx.shadowBlur = IOS_LITE ? 0 : 10;
      ctx.beginPath(); let first = true;
      for (let x = x0; x <= x1; x += step) { const px = X(x), py = Y(gAt(x)); if (first) { ctx.moveTo(px, py); first = false; } else ctx.lineTo(px, py); }
      ctx.stroke(); ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(255,230,120,.55)';
      for (let x = Math.floor(x0 / 4) * 4; x < x1; x += 4) { if (gAt(x) === 0 && gAt(x + 1.6) === 0) ctx.fillRect(X(x), Y(0) + S * 0.7, 1.6 * S, Math.max(2, S * 0.12)); }
      // features art (ramps, curbs)
      for (const f of feats) {
        if (f.x0 > x1 || f.x0 + f.len < x0) continue;
        if (f.k === 'ramp') drawRamp(ctx, X, Y, S, f);
        if (f.k === 'curb') { ctx.fillStyle = 'rgba(160,170,200,.18)'; ctx.fillRect(X(f.x0 + 0.6), Y(f.h), (f.len - 1.2) * S, f.h * S); ctx.fillStyle = '#ffd34d'; ctx.fillRect(X(f.x0), Y(f.h) - 1, f.len * S, Math.max(2, S * 0.1)); }
      }
      // distance flags
      for (let m = 50; m < WORLD; m += 50) { if (m < x0 - 2 || m > x1 + 2) continue; const gy = Y(gAt(m)); ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(X(m), gy); ctx.lineTo(X(m), gy - 2.6 * S); ctx.stroke(); ctx.fillStyle = m % 100 === 0 ? '#ffd34d' : '#5fe0ff'; ctx.beginPath(); ctx.moveTo(X(m), gy - 2.6 * S); ctx.lineTo(X(m) + 1.4 * S, gy - 2.25 * S); ctx.lineTo(X(m), gy - 1.9 * S); ctx.fill(); ctx.font = `900 ${Math.max(10, S * 0.5)}px ${ROUNDED}`; ctx.textAlign = 'left'; ctx.fillStyle = '#fff'; ctx.fillText(`${m} m`, X(m) + 3, gy - 2.85 * S); }
      if (WORLD > x0 && WORLD < x1 + 4) { const gx = X(WORLD); ctx.fillStyle = '#7cf06a'; ctx.fillRect(gx, Y(0) - 6 * S, 0.3 * S, 6 * S); ctx.fillRect(gx + 7 * S, Y(0) - 6 * S, 0.3 * S, 6 * S); ctx.fillStyle = 'rgba(10,30,10,.8)'; ctx.fillRect(gx, Y(0) - 6.6 * S, 7.3 * S, 1.4 * S); ctx.fillStyle = '#7cf06a'; ctx.font = `900 ${Math.max(11, S * 0.75)}px ${ROUNDED}`; ctx.textAlign = 'center'; ctx.fillText('END OF THE STRIP', gx + 3.65 * S, Y(0) - 5.65 * S); }
      // boost pads
      for (const p of pads) { if (p.x < x0 - 3 || p.x > x1) continue; const gy = Y(0); ctx.fillStyle = p.used ? 'rgba(124,240,106,.25)' : '#7cf06a'; ctx.shadowColor = '#7cf06a'; ctx.shadowBlur = p.used || IOS_LITE ? 0 : 12; for (let k = 0; k < 3; k++) { const ax = X(p.x + k * 0.7); ctx.beginPath(); ctx.moveTo(ax, gy - 0.05 * S); ctx.lineTo(ax + 0.45 * S, gy - 0.2 * S); ctx.lineTo(ax, gy - 0.35 * S); ctx.lineTo(ax + 0.15 * S, gy - 0.2 * S); ctx.fill(); } ctx.shadowBlur = 0; }
      // obstacles
      for (const o of obs) { const ox = o.x + o.ox; if (ox < x0 - 6 || ox > x1 + 6) continue; drawOb(ctx, o, X(ox), Y(gAt(o.x) + o.oy), S); }
      // launch slingshot
      const aimNow = aim.current;
      let pull = { x: 0, y: 0 }; let p = 0; let ang = 0.7;
      if (playing && subRef.current === 'aim' && aimNow.active) {
        const len = Math.hypot(aimNow.dx, aimNow.dy); p = clamp(len / aimScale.current, 0, 1);
        ang = clamp(Math.atan2(aimNow.dy, -aimNow.dx), 0.08, 1.35);
        pull = { x: -Math.cos(ang) * p * 2.2, y: -Math.sin(ang) * p * 2.2 };
      }
      drawSling(ctx, X, Y, S, subRef.current !== 'ride' || !launched ? pull : null);
      // sparks
      for (const sp of sparks) { if (sp.taken || sp.x < x0 - 1 || sp.x > x1 + 1) continue; drawSparkGem(ctx, X(sp.x), Y(sp.y) + Math.sin(time * 3 + sp.t) * S * 0.12, Math.max(5, S * 0.32), time + sp.t); }
      // trajectory preview
      if (playing && subRef.current === 'aim' && aimNow.active && p > 0.05) {
        const v = stats(saveRef.current).launch * (0.35 + 0.65 * p); const vx = Math.cos(ang) * v, vy = Math.sin(ang) * v;
        ctx.fillStyle = '#ffffff';
        for (let i = 1; i <= 9; i++) { const t = i * 0.12; const px = LAUNCH_X + vx * t, py = LAUNCH_Y + vy * t - 0.5 * G * t * t; ctx.globalAlpha = 1 - i / 11; ctx.beginPath(); ctx.arc(X(px), Y(py + CAR_H / 2), Math.max(2, S * 0.12), 0, Math.PI * 2); ctx.fill(); }
        ctx.globalAlpha = 1;
        ctx.font = `900 ${Math.max(12, S * 0.6)}px ${ROUNDED}`; ctx.textAlign = 'center'; ctx.fillStyle = p > 0.85 ? '#7cf06a' : '#ffd34d';
        ctx.fillText(`${Math.round(p * 100)}% power`, X(LAUNCH_X + 1), Y(LAUNCH_Y + 4.2));
      }
      // trail
      for (const t of trailPts) { ctx.globalAlpha = Math.max(0, t.life / 0.3) * 0.6; ctx.fillStyle = '#5fe0ff'; ctx.beginPath(); ctx.arc(X(t.x), Y(t.y), Math.max(2, S * 0.14), 0, Math.PI * 2); ctx.fill(); }
      ctx.globalAlpha = 1;
      // car
      const cx = launched ? car.x : LAUNCH_X + pull.x; const cy = launched ? car.y : LAUNCH_Y + pull.y;
      drawCar(ctx, X(cx), Y(cy), S, launched ? car.ang : (p > 0 ? ang * 0.5 : 0), car.wheel, img, gasOn && battery > 0 && launched && !ended, time);
      // shadow under flying car
      if (launched && !car.ground) { const gy = Y(gAt(car.x)); const hh = car.y - gAt(car.x); ctx.fillStyle = `rgba(0,0,0,${clamp(0.35 - hh * 0.02, 0.08, 0.35)})`; ctx.beginPath(); ctx.ellipse(X(car.x), gy, S * clamp(0.8 - hh * 0.02, 0.3, 0.8), S * 0.12, 0, 0, Math.PI * 2); ctx.fill(); }
      // world-anchored particles + popups
      drawParticles(ctx, X, Y, S, rawDt);
      drawPops(ctx, X, Y);
      // hints
      if (playing && subRef.current === 'aim') {
        ctx.textAlign = 'center'; ctx.font = `900 ${Math.max(14, S * 0.75)}px ${ROUNDED}`; ctx.fillStyle = '#fff'; ctx.strokeStyle = 'rgba(0,0,0,.45)'; ctx.lineWidth = 4;
        const msg = aimNow.active ? 'Let go to launch!' : 'Drag back to pull the slingshot';
        ctx.strokeText(msg, w / 2, h * 0.16); ctx.fillText(msg, w / 2, h * 0.16);
      }
      if (playing && launched && !ended && car.ground && !gasOn && battery > 0 && runT < 6) {
        ctx.textAlign = 'center'; ctx.font = `900 ${Math.max(13, S * 0.6)}px ${ROUNDED}`; ctx.fillStyle = '#7cf0ff'; ctx.fillText('Hold the screen for gas', w / 2, h * 0.16);
      }
      ctx.restore();
      return undefined;
    });

    // --- small world-space effect helpers ---
    function wpop(text: string, color: string, size: number) { wpops.push({ x: car.x, y: car.y + 2, text, color, size, life: 0.9 }); if (wpops.length > 20) wpops.shift(); }
    function dust(x: number, y: number, n: number) { const c = reduced ? Math.ceil(n / 3) : n; for (let i = 0; i < c; i++) wparts.push({ x, y, vx: -2 + Math.random() * 4 - car.vx * 0.1, vy: 1 + Math.random() * 3, life: 0.5, max: 0.5, c: '#b9a8e8', r: 0.12 + Math.random() * 0.1 }); if (wparts.length > 220) wparts.splice(0, wparts.length - 220); }
    function spawnSpark(x: number, y: number) { const c = reduced ? 4 : 12; for (let i = 0; i < c; i++) { const a = Math.random() * Math.PI * 2, s = 2 + Math.random() * 4; wparts.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0.45, max: 0.45, c: i % 2 ? '#ffe16b' : '#ffffff', r: 0.1 + Math.random() * 0.08 }); } if (wparts.length > 220) wparts.splice(0, wparts.length - 220); }
    function drawParticles(ctx: CanvasRenderingContext2D, X: (x: number) => number, Y: (y: number) => number, S: number, dt: number) {
      for (const q of wparts) { q.life -= dt; q.vy -= 6 * dt; q.x += q.vx * dt; q.y += q.vy * dt; }
      for (let i = wparts.length - 1; i >= 0; i--) if (wparts[i].life <= 0) wparts.splice(i, 1);
      for (const q of wparts) { ctx.globalAlpha = Math.max(0, q.life / q.max); ctx.fillStyle = q.c; ctx.beginPath(); ctx.arc(X(q.x), Y(q.y), Math.max(1.5, q.r * S), 0, Math.PI * 2); ctx.fill(); }
      ctx.globalAlpha = 1;
    }
    function drawPops(ctx: CanvasRenderingContext2D, X: (x: number) => number, Y: (y: number) => number) {
      for (const pp of wpops) {
        const t = 1 - pp.life / 0.9; const px = X(pp.x), py = Y(pp.y) - t * 40;
        ctx.globalAlpha = Math.min(1, pp.life / 0.3); ctx.font = `900 ${pp.size}px ${ROUNDED}`; ctx.textAlign = 'center';
        ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.strokeText(pp.text, px, py); ctx.fillStyle = pp.color; ctx.fillText(pp.text, px, py);
      }
      ctx.globalAlpha = 1;
    }

    return () => { stop(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, runId, character.id]);

  // ---------- input ----------
  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (phaseRef.current !== 'playing') return;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    if (subRef.current === 'aim') { aim.current = { sx: e.clientX, sy: e.clientY, dx: 0, dy: 0, active: true }; sfx.tap(); }
    else if (subRef.current === 'ride') gas.current.touch = true;
  };
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const a = aim.current; if (!a.active || subRef.current !== 'aim') return;
    a.dx = e.clientX - a.sx; a.dy = e.clientY - a.sy;
  };
  const onPointerUp = () => {
    gas.current.touch = false;
    const a = aim.current; if (!a.active) return; a.active = false;
    if (subRef.current !== 'aim') return;
    const len = Math.hypot(a.dx, a.dy); const p = clamp(len / aimScale.current, 0, 1);
    if (p < 0.12) return; // too small a pull: cancel
    launchReq.current = { p, ang: clamp(Math.atan2(a.dy, -a.dx), 0.08, 1.35) };
  };
  const holdGas = useCallback((v: boolean) => { gas.current.pad = v; }, []);

  const buy = (k: 'power' | 'speed' | 'battery') => {
    const s = saveRef.current; const lvl = s[k]; if (lvl >= MAX_LVL) return; const cost = COSTS[lvl];
    if (s.coins < cost) { haptic(8); return; }
    const next = { ...s, coins: s.coins - cost, [k]: lvl + 1 }; writeSave(next); setSave(next); sfx.claim(); haptic(15);
  };
  const toAim = () => { aim.current.active = false; subRef.current = 'aim'; setSub('aim'); setMode('AIM'); sfx.tap(); };
  const start = () => { setResult(null); setHud({ dist: 0, sparks: 0, batt: 100 }); setMode('GARAGE'); subRef.current = 'garage'; setSub('garage'); gas.current = { key: false, pad: false, touch: false }; setRunId((r) => r + 1); setPhase('playing'); };

  const st = stats(save);
  const rows: Array<{ k: 'power' | 'speed' | 'battery'; label: string; icon: JSX.Element; val: string }> = [
    { k: 'power', label: 'Launch power', icon: <Rocket size={16} />, val: `${st.launch} kick` },
    { k: 'speed', label: 'Top speed', icon: <Gauge size={16} />, val: `${st.top} mph` },
    { k: 'battery', label: 'Battery', icon: <BatteryCharging size={16} />, val: `${st.battery.toFixed(1)} s gas` },
  ];

  return (
    <GameShell
      theme="sling" eyebrow={`SLINGSHOT RC CAR / ${character.name.toUpperCase()}`} title="Sling Rider" mode={phase === 'playing' && sub !== 'garage' ? mode : undefined}
      icon={<Car size={20} />} phase={phase} best={best} result={result}
      howTo="Drag back on the slingshot and let go to launch your tiny RC car down a giant Centerville strip. Hold the screen for gas until the battery dies. Jump the carts, grab sparks, then spend coins on upgrades and go farther."
      onStart={start} onRestart={start} onClose={onClose} againLabel="Ride again" startLabel="To the garage"
      hud={<>
        <span className="hud-chip"><Ruler size={14} /> {hud.dist} m</span>
        <span className="hud-chip"><Sparkles size={14} /> {hud.sparks}</span>
        <span className={`hud-chip ${hud.batt <= 15 ? 'sling-low' : ''}`}><BatteryCharging size={14} /> {hud.batt}%</span>
      </>}
      controls={phase === 'playing' && sub === 'ride' ? (
        <button className="arcade-pad sling-gas" onContextMenu={(e) => e.preventDefault()} onPointerDown={(e) => { e.preventDefault(); holdGas(true); }} onPointerUp={() => holdGas(false)} onPointerLeave={() => holdGas(false)} onPointerCancel={() => holdGas(false)} aria-label="Hold for gas"><Zap size={20} /> GAS</button>
      ) : undefined}
      footnote="Drag to aim · hold the screen, GAS, or → / D / Space for gas · sparks + distance earn play sparks"
    >
      <canvas ref={canvasRef} className="arcade-canvas" onContextMenu={(e) => e.preventDefault()} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} />
      {phase === 'playing' && sub === 'garage' && (
        <div className="sling-garage">
          <h3>Garage</h3>
          <p className="sling-coins"><Coins size={16} /> <b>{save.coins.toLocaleString()}</b> coins</p>
          {rows.map((r) => {
            const lvl = save[r.k]; const maxed = lvl >= MAX_LVL; const cost = maxed ? 0 : COSTS[lvl];
            return (
              <div className="sling-row" key={r.k}>
                <span className="sling-row-icon">{r.icon}</span>
                <div className="sling-row-main">
                  <b>{r.label}</b><small>{r.val}</small>
                  <span className="sling-pips">{Array.from({ length: MAX_LVL }, (_, i) => <i key={i} className={i < lvl ? 'on' : ''} />)}</span>
                </div>
                <button className="sling-buy" disabled={maxed || save.coins < cost} onClick={() => buy(r.k)}>{maxed ? 'MAX' : <><Coins size={13} /> {cost}</>}</button>
              </div>
            );
          })}
          <button className="arcade-cta sling-go" onClick={toAim}><Rocket size={18} /> Load the slingshot</button>
          <small className="sling-note">Coins come from distance and sparks. They stay on this device and are only for upgrades.</small>
        </div>
      )}
    </GameShell>
  );
}

// ---------- art (all drawn in code) ----------
function drawFar(ctx: CanvasRenderingContext2D, w: number, h: number, camX: number, S: number, groundY: number, time: number) {
  // giant store shelf far back (slow parallax)
  const par = 0.25; const unit = Math.max(6, S * 0.9);
  const off = -((camX * S * par) % (unit * 18));
  for (let k = -1; k < Math.ceil(w / (unit * 18)) + 2; k++) {
    const bx = off + k * unit * 18;
    ctx.fillStyle = 'rgba(30,14,60,.85)'; ctx.fillRect(bx, groundY - unit * 11, unit * 16, unit * 11);
    ctx.fillStyle = 'rgba(255,79,216,.35)';
    for (let r = 1; r <= 3; r++) ctx.fillRect(bx, groundY - unit * 11 + r * unit * 3.4, unit * 16, Math.max(2, unit * 0.25));
    const boxC = ['#ff6b8a', '#ffd34d', '#5fe0ff', '#7cf06a', '#b46bff'];
    for (let r = 0; r < 3; r++) for (let i = 0; i < 6; i++) {
      const bw = unit * (1.6 + ((i * 7 + r * 3 + k) % 3) * 0.4), bh = unit * (2.2 + ((i + r) % 2) * 0.6);
      ctx.fillStyle = boxC[(i + r * 2 + k + 5) % 5]; ctx.globalAlpha = 0.55;
      ctx.fillRect(bx + unit * 0.4 + i * unit * 2.6, groundY - unit * 11 + r * unit * 3.4 + unit * 3.4 - bh + unit * 0.05, bw, bh - unit * 0.3);
    }
    ctx.globalAlpha = 1;
  }
  // storefront signs (mid parallax)
  const par2 = 0.5; const span = Math.max(220, S * 26);
  const off2 = -((camX * S * par2) % span);
  const signs = ['OZONE PLAY', 'MARKET', 'BARBER', 'WINGS', 'LAUNDRY'];
  ctx.textAlign = 'center';
  for (let k = -1; k < Math.ceil(w / span) + 2; k++) {
    const sx = off2 + k * span; const idx = (((Math.floor((camX * S * par2) / span) + k) % signs.length) + signs.length) % signs.length;
    ctx.fillStyle = 'rgba(12,6,30,.9)'; ctx.fillRect(sx, groundY - span * 0.42, span * 0.8, span * 0.42);
    ctx.fillStyle = 'rgba(255,210,120,.18)'; ctx.fillRect(sx + span * 0.08, groundY - span * 0.25, span * 0.64, span * 0.22);
    const flick = signs[idx] === 'OZONE PLAY' ? 1 : 0.85 + 0.15 * Math.sin(time * 7 + k);
    ctx.globalAlpha = flick; ctx.font = `900 ${Math.max(11, span * 0.07)}px ${ROUNDED}`;
    ctx.fillStyle = idx % 2 ? '#5fe0ff' : '#ff4fd8'; ctx.fillText(signs[idx], sx + span * 0.4, groundY - span * 0.31);
    ctx.globalAlpha = 1;
    // streetlight
    ctx.fillStyle = 'rgba(200,200,255,.35)'; ctx.fillRect(sx + span * 0.9, groundY - span * 0.5, 3, span * 0.5);
    ctx.fillStyle = 'rgba(255,240,180,.9)'; ctx.beginPath(); ctx.arc(sx + span * 0.9 + 1.5, groundY - span * 0.5, 4, 0, Math.PI * 2); ctx.fill();
  }
}

function drawRamp(ctx: CanvasRenderingContext2D, X: (x: number) => number, Y: (y: number) => number, S: number, f: { x0: number; len: number; h: number }) {
  // a giant wooden ruler leaning on a soda can
  const ex = f.x0 + f.len;
  ctx.fillStyle = '#ff3b5c'; roundRect(ctx, X(ex - 1.1), Y(f.h), 1.0 * S, f.h * S, Math.max(2, S * 0.15)); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.7)'; ctx.fillRect(X(ex - 1.1), Y(f.h * 0.6), 1.0 * S, f.h * S * 0.16);
  ctx.fillStyle = '#c0c6d8'; ctx.fillRect(X(ex - 1.1), Y(f.h) - 2, 1.0 * S, Math.max(2, S * 0.12));
  ctx.save(); ctx.beginPath(); ctx.moveTo(X(f.x0), Y(0)); ctx.lineTo(X(ex), Y(f.h)); ctx.lineTo(X(ex), Y(f.h) + 0.35 * S); ctx.lineTo(X(f.x0) + 0.5 * S, Y(0)); ctx.closePath();
  ctx.fillStyle = '#e8b464'; ctx.fill(); ctx.restore();
  ctx.strokeStyle = 'rgba(90,50,10,.7)'; ctx.lineWidth = 1;
  for (let i = 1; i < 10; i++) { const t = i / 10; const px = lerp(X(f.x0), X(ex), t), py = lerp(Y(0), Y(f.h), t); ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + 0.12 * S, py + (i % 5 === 0 ? 0.3 : 0.18) * S); ctx.stroke(); }
  ctx.strokeStyle = '#7cf0ff'; ctx.lineWidth = Math.max(2, S * 0.08); ctx.beginPath(); ctx.moveTo(X(f.x0), Y(0)); ctx.lineTo(X(ex), Y(f.h)); ctx.stroke();
}

function drawOb(ctx: CanvasRenderingContext2D, o: Ob, x: number, y: number, S: number) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(o.rot);
  if (o.k === 'cone') {
    const w = o.w * S, h = o.h * S;
    ctx.fillStyle = '#ff7a1a'; ctx.beginPath(); ctx.moveTo(-w * 0.18, -h); ctx.lineTo(w * 0.18, -h); ctx.lineTo(w * 0.42, -h * 0.12); ctx.lineTo(-w * 0.42, -h * 0.12); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.moveTo(-w * 0.27, -h * 0.62); ctx.lineTo(w * 0.27, -h * 0.62); ctx.lineTo(w * 0.32, -h * 0.46); ctx.lineTo(-w * 0.32, -h * 0.46); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#d4500c'; ctx.fillRect(-w * 0.5, -h * 0.12, w, h * 0.12);
  } else if (o.k === 'can') {
    const w = o.w * S, h = o.h * S;
    const g = ctx.createLinearGradient(-w / 2, 0, w / 2, 0); g.addColorStop(0, shadeC(o.color, -40)); g.addColorStop(0.35, o.color); g.addColorStop(0.55, '#ffffff'); g.addColorStop(0.7, o.color); g.addColorStop(1, shadeC(o.color, -50));
    ctx.fillStyle = g; roundRect(ctx, -w / 2, -h, w, h, w * 0.12); ctx.fill();
    ctx.fillStyle = '#c9cfdd'; ctx.fillRect(-w / 2 + 1, -h, w - 2, h * 0.07); ctx.fillRect(-w / 2 + 1, -h * 0.06, w - 2, h * 0.06);
    ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.font = `900 ${Math.max(8, w * 0.28)}px ${ROUNDED}`; ctx.textAlign = 'center';
    ctx.save(); ctx.translate(0, -h * 0.5); ctx.rotate(-Math.PI / 2); ctx.fillText('FIZZ', 0, w * 0.1); ctx.restore();
  } else {
    const w = o.w * S, h = o.h * S;
    ctx.strokeStyle = '#c9d2ea'; ctx.lineWidth = Math.max(2, S * 0.12);
    ctx.beginPath(); ctx.moveTo(-w / 2, -h); ctx.lineTo(w * 0.42, -h); ctx.lineTo(w * 0.3, -h * 0.35); ctx.lineTo(-w * 0.38, -h * 0.35); ctx.closePath(); ctx.stroke();
    ctx.lineWidth = Math.max(1, S * 0.05);
    for (let i = 1; i < 6; i++) { const t = i / 6; ctx.beginPath(); ctx.moveTo(lerp(-w / 2, -w * 0.38, 0) + t * w * 0.92 - t * 0.0, -h); ctx.lineTo(-w * 0.38 + t * w * 0.68, -h * 0.35); ctx.stroke(); }
    ctx.beginPath(); ctx.moveTo(-w / 2, -h * 0.68); ctx.lineTo(w * 0.36, -h * 0.68); ctx.stroke();
    ctx.lineWidth = Math.max(2, S * 0.12);
    ctx.beginPath(); ctx.moveTo(-w / 2, -h); ctx.lineTo(-w * 0.62, -h * 1.12); ctx.stroke();
    ctx.strokeStyle = '#ff4fd8'; ctx.beginPath(); ctx.moveTo(-w * 0.66, -h * 1.12); ctx.lineTo(-w * 0.52, -h * 1.12); ctx.stroke();
    ctx.strokeStyle = '#c9d2ea'; ctx.beginPath(); ctx.moveTo(-w * 0.3, -h * 0.35); ctx.lineTo(-w * 0.3, -h * 0.1); ctx.moveTo(w * 0.24, -h * 0.35); ctx.lineTo(w * 0.24, -h * 0.1); ctx.stroke();
    ctx.fillStyle = '#20263a'; for (const wx of [-w * 0.3, w * 0.24]) { ctx.beginPath(); ctx.arc(wx, -h * 0.07, h * 0.07, 0, Math.PI * 2); ctx.fill(); }
  }
  ctx.restore();
}

function drawSling(ctx: CanvasRenderingContext2D, X: (x: number) => number, Y: (y: number) => number, S: number, pull: { x: number; y: number } | null) {
  // launch curb
  ctx.fillStyle = '#2a2147'; ctx.fillRect(X(-6), Y(LAUNCH_Y), (6 + 1.2) * S, LAUNCH_Y * S);
  ctx.fillStyle = '#ffd34d'; ctx.fillRect(X(-6), Y(LAUNCH_Y) - 2, 7.2 * S, Math.max(3, S * 0.12));
  // giant popsicle-stick slingshot
  const bx = X(1.0), by = Y(LAUNCH_Y);
  ctx.strokeStyle = '#e8b464'; ctx.lineCap = 'round'; ctx.lineWidth = Math.max(4, S * 0.35);
  ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx, by - 1.6 * S); ctx.lineTo(bx - 0.9 * S, by - 3.2 * S); ctx.moveTo(bx, by - 1.6 * S); ctx.lineTo(bx + 0.9 * S, by - 3.2 * S); ctx.stroke();
  ctx.lineCap = 'butt';
  const lx = bx - 0.9 * S, rx = bx + 0.9 * S, ty = by - 3.1 * S;
  const px = pull ? X(LAUNCH_X + pull.x - 0.55) : X(LAUNCH_X - 0.2); const py = pull ? Y(LAUNCH_Y + pull.y + 0.35) : Y(LAUNCH_Y + 0.35);
  ctx.strokeStyle = '#ff4fd8'; ctx.lineWidth = Math.max(2, S * 0.12); ctx.shadowColor = '#ff4fd8'; ctx.shadowBlur = IOS_LITE ? 0 : 8;
  ctx.beginPath(); ctx.moveTo(lx, ty); ctx.lineTo(px, py); ctx.lineTo(rx, ty); ctx.stroke(); ctx.shadowBlur = 0;
}

function drawCar(ctx: CanvasRenderingContext2D, x: number, y: number, S: number, ang: number, wheel: number, img: HTMLImageElement, gasOn: boolean, time: number) {
  const L = CAR_L * S, H = CAR_H * S;
  ctx.save(); ctx.translate(x, y); ctx.rotate(-ang);
  // exhaust glow when on gas
  if (gasOn) { ctx.fillStyle = `rgba(124,240,255,${0.5 + 0.3 * Math.sin(time * 40)})`; ctx.beginPath(); ctx.ellipse(-L * 0.62, -H * 0.55, L * 0.16, H * 0.16, 0, 0, Math.PI * 2); ctx.fill(); }
  // body
  const g = ctx.createLinearGradient(0, -H * 1.3, 0, -H * 0.2); g.addColorStop(0, '#7cf0ff'); g.addColorStop(1, '#6a2dff');
  ctx.fillStyle = g; ctx.shadowColor = '#5fe0ff'; ctx.shadowBlur = IOS_LITE ? 0 : 12;
  roundRect(ctx, -L / 2, -H * 1.15, L, H * 0.72, H * 0.3); ctx.fill(); ctx.shadowBlur = 0;
  // spoiler
  ctx.fillStyle = '#ff4fd8'; ctx.fillRect(-L * 0.55, -H * 1.42, L * 0.2, H * 0.12); ctx.fillRect(-L * 0.48, -H * 1.32, L * 0.05, H * 0.22);
  // cockpit + driver
  ctx.fillStyle = 'rgba(10,10,30,.7)'; ctx.beginPath(); ctx.ellipse(L * 0.05, -H * 1.12, L * 0.22, H * 0.38, 0, Math.PI, 0); ctx.fill();
  drawAvatar(ctx, img, L * 0.05, -H * 1.3, Math.max(4, H * 0.3), '#ffd34d');
  // Ozone O badge
  ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = Math.max(1.5, S * 0.06); ctx.beginPath(); ctx.arc(-L * 0.24, -H * 0.8, H * 0.18, 0, Math.PI * 2); ctx.stroke();
  // antenna
  ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(-L * 0.35, -H * 1.15); ctx.lineTo(-L * 0.5, -H * 2.2); ctx.stroke();
  ctx.fillStyle = '#ff4fd8'; ctx.beginPath(); ctx.arc(-L * 0.5, -H * 2.2, Math.max(2, S * 0.07), 0, Math.PI * 2); ctx.fill();
  // wheels
  for (const wx of [-L * 0.3, L * 0.32]) {
    ctx.save(); ctx.translate(wx, -H * 0.32); ctx.rotate(-wheel);
    ctx.fillStyle = '#14121f'; ctx.beginPath(); ctx.arc(0, 0, H * 0.34, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffd34d'; ctx.beginPath(); ctx.arc(0, 0, H * 0.15, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#14121f'; ctx.lineWidth = Math.max(1, H * 0.06); ctx.beginPath(); ctx.moveTo(-H * 0.15, 0); ctx.lineTo(H * 0.15, 0); ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

function drawSparkGem(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, t: number) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(Math.sin(t * 2) * 0.2);
  ctx.fillStyle = '#ffe16b'; ctx.shadowColor = '#ffd34d'; ctx.shadowBlur = IOS_LITE ? 0 : 10;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; const rr = i % 2 ? r * 0.42 : r; ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); }
  ctx.closePath(); ctx.fill(); ctx.shadowBlur = 0;
  ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(0, 0, r * 0.25, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function shadeC(hex: string, amt: number) {
  const n = parseInt(hex.slice(1), 16);
  const r = clamp((n >> 16) + amt, 0, 255), g = clamp(((n >> 8) & 255) + amt, 0, 255), b = clamp((n & 255) + amt, 0, 255);
  return `rgb(${r},${g},${b})`;
}
