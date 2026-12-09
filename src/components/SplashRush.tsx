import { useCallback, useEffect, useRef, useState } from 'react';
import { Waves, Sparkles, Trophy, Timer, ChevronLeft, ChevronRight } from 'lucide-react';
import { creditSparks, fetchWallet, getOrCreatePlayerId } from '@/lib/supabase';
import type { Character } from '@/components/SparkRunGame';
import GameShell, { type Phase, type RunResult } from '@/components/GameShell';
import { Particles, Popups, Shake, startLoop, loadImage, drawAvatar, drawGem, roundRect, clamp, lerp, prefersReducedMotion, ROUNDED } from '@/lib/juice';
import { sfx, haptic } from '@/lib/sfx';
import { reportGameResult } from '@/lib/progress';
const IOS_LITE = typeof navigator !== 'undefined' && (/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)); // iPhone/iPad: lighter drawing so Safari doesn't run out of memory

/**
 * Splash Rush: a 2D (pseudo-3D, canvas only) water-slide racer. Original art, no assets.
 * Race 5 riders down a twisty slide. Steer with drag/swipe, arrow keys or the pads.
 * Bump riders off the edge. On sharp curves the outer edge is open (gold lip): fly off it
 * and land back on the slide for a SHORTCUT, or miss and splash out.
 *
 * PUBLIC FLAG: while false, only the admin sees the home card (play-test). Flip to true to open it to everyone.
 */
export const SPLASH_RUSH_PUBLIC = true;

type Props = { character: Character; onClose: () => void; onWalletUpdate?: () => void };

type Proj = { x: number; y: number; w: number; scale: number; camZ: number };
type Gem = { x: number; taken: boolean; t: number };
type Seg = { i: number; curve: number; y1: number; y2: number; open: -1 | 0 | 1; gems: Gem[]; p1: Proj; p2: Proj; clip: number; finish?: boolean; start?: boolean };
type RiderState = 'ride' | 'air' | 'out';
type Rider = { name: string; color: string; z: number; x: number; vx: number; speed: number; max: number; skill: number; lane: number; laneT: number; state: RiderState; t: number; airOk: boolean; hitT: number; bumpCd: number; jumpSeg: number; finished: boolean };

const BEST_KEY = 'splash_rush_best';
const REASON = 'splash_rush';
const REWARD_CAP = 150; // must match the server cap for 'splash_rush'
const SEG = 200;
// Phone-friendly canvas fit: ignores CSS transforms and caps pixel density at 1.5x so older phones stay smooth.
function fitLite(canvas: HTMLCanvasElement) {
  const dpr = Math.min(window.devicePixelRatio || 1, IOS_LITE ? 1 : 1.5);
  const w = Math.max(1, canvas.clientWidth), h = Math.max(1, canvas.clientHeight);
  const bw = Math.round(w * dpr), bh = Math.round(h * dpr);
  if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; }
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h, dpr };
}

const ROAD_W = 1000; // slide half-width (world units)
const CAM_H = 1100;
const CAM_DEPTH = 1 / Math.tan((100 / 2) * Math.PI / 180);
const PLAYER_Z = CAM_H * CAM_DEPTH; // player sits this far ahead of the camera
const DRAW = IOS_LITE ? 56 : 72; // slide segments drawn per frame (lower = smoother on older phones)
const HZ = 0.4; // horizon height (fraction of canvas)
const MAX = SEG * 30; // top speed: 30 segments/s
const CENTRI = 0.15;
const RACE = 1500; // segments from start to finish (~55-65 s)
const START = 12;
const RIVALS: Array<[string, string]> = [['Ripple', '#ff6fa8'], ['Kai', '#ffd34d'], ['Nova', '#b98cff'], ['Jet', '#7cf0b0'], ['Coco', '#ff9b5c']];
const PLACE_BONUS = [40, 25, 15, 0, 0, 0];

function mulberry32(a: number) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const easeIn = (a: number, b: number, p: number) => a + (b - a) * p * p;
const easeInOut = (a: number, b: number, p: number) => a + (b - a) * (-Math.cos(p * Math.PI) / 2 + 0.5);
const ordinal = (n: number) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;
const blankProj = (): Proj => ({ x: 0, y: 0, w: 0, scale: 0, camZ: 0 });

function buildTrack(seed: number): Seg[] {
  const rnd = mulberry32(seed);
  const segs: Seg[] = [];
  let y = 0;
  const push = (curve: number, ny: number, open: -1 | 0 | 1 = 0) => {
    segs.push({ i: segs.length, curve, y1: y, y2: ny, open, gems: [], p1: blankProj(), p2: blankProj(), clip: 0 });
    y = ny;
  };
  const addRoad = (enter: number, hold: number, leave: number, curve: number, dHeight: number) => {
    const startY = y; const endY = y + dHeight * SEG; const total = enter + hold + leave;
    const openSide: -1 | 0 | 1 = Math.abs(curve) >= 4 ? (curve > 0 ? -1 : 1) : 0;
    for (let n = 0; n < enter; n++) push(easeIn(0, curve, n / enter), easeInOut(startY, endY, (n + 1) / total));
    for (let n = 0; n < hold; n++) push(curve, easeInOut(startY, endY, (enter + n + 1) / total), openSide);
    for (let n = 0; n < leave; n++) push(easeInOut(curve, 0, n / leave), easeInOut(startY, endY, (enter + hold + n + 1) / total));
  };
  addRoad(0, START + 30, 10, 0, -2);
  while (segs.length < START + RACE) {
    const r = rnd();
    const dir = rnd() < 0.5 ? -1 : 1;
    if (r < 0.22) addRoad(10, 25 + Math.floor(rnd() * 25), 10, 0, -6 - rnd() * 10);
    else if (r < 0.62) addRoad(18, 30 + Math.floor(rnd() * 25), 18, dir * (3 + Math.floor(rnd() * 4)), -4 - rnd() * 12);
    else if (r < 0.84) { const c = 3 + Math.floor(rnd() * 3); addRoad(14, 22, 14, dir * c, -6); addRoad(14, 22, 14, -dir * c, -6); }
    else addRoad(12, 20, 12, 0, -28 - rnd() * 14); // big drop = speed boost
  }
  const finishAt = START + RACE;
  addRoad(10, DRAW + 80, 10, 0, -2);
  segs[finishAt].finish = true; segs[finishAt + 1].finish = true;
  segs[START].start = true;
  // gem lines: every ~28 segments, 5 gems spaced 3 segments apart; on open curves some sit near the risky edge
  for (let i = START + 20; i < finishAt - 10; i += 24 + Math.floor(rnd() * 10)) {
    const s = segs[i];
    const risky = s.open !== 0 && rnd() < 0.6;
    const gx = risky ? s.open * 0.72 : (rnd() * 1.2 - 0.6);
    for (let k = 0; k < 5; k++) segs[i + k * 3]?.gems.push({ x: gx, taken: false, t: rnd() * 6 });
  }
  return segs;
}

export default function SplashRush({ character, onClose, onWalletUpdate }: Props) {
  const [phase, setPhase] = useState<Phase>('ready');
  const [hud, setHud] = useState({ place: 6, gems: 0, time: 0 });
  const [mode, setMode] = useState('SPLASH RUSH');
  const [result, setResult] = useState<RunResult | null>(null);
  const [runId, setRunId] = useState(0);
  const [best, setBest] = useState(() => parseInt(localStorage.getItem(BEST_KEY) || '0', 10) || 0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  // free the canvas memory right away when the game closes (iPhone Safari is strict about canvas memory)
  const lastCanvas = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => () => { const c = lastCanvas.current; if (c) { c.width = 0; c.height = 0; } }, []);
  const phaseRef = useRef<Phase>('ready'); phaseRef.current = phase;
  const playerIdRef = useRef(getOrCreatePlayerId());
  const keys = useRef({ left: false, right: false });
  const pads = useRef({ left: false, right: false });
  const drag = useRef(0);
  const lastX = useRef<number | null>(null);

  useEffect(() => {
    const set = (e: KeyboardEvent, v: boolean) => {
      if (['ArrowLeft', 'a', 'A'].includes(e.key)) { e.preventDefault(); keys.current.left = v; }
      if (['ArrowRight', 'd', 'D'].includes(e.key)) { e.preventDefault(); keys.current.right = v; }
    };
    const down = (e: KeyboardEvent) => set(e, true); const up = (e: KeyboardEvent) => set(e, false);
    window.addEventListener('keydown', down); window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current; if (!canvas) return;
    const img = loadImage(character.image);
    const reduced = prefersReducedMotion();
    const parts = new Particles(); const pops = new Popups(); const shake = new Shake();
    const playing = phase === 'playing';
    const segs = buildTrack((Date.now() ^ (runId * 7919)) >>> 0);
    const finishZ = (START + RACE) * SEG;
    const segAt = (z: number) => segs[clamp(Math.floor(z / SEG), 0, segs.length - 1)];
    const yAt = (z: number) => { const s = segAt(z); const p = (z % SEG) / SEG; return lerp(s.y1, s.y2, p); };
    const slopeBoost = (s: Seg) => 1 + clamp(-(s.y2 - s.y1) / SEG * 0.6, -0.1, 0.28);

    // player
    let pz = START * SEG + PLAYER_Z; let px = 0; let pvx = 0; let speed = 0;
    let pstate: RiderState = 'ride'; let airT = 0; let airDur = 1; let airV = 0; let outT = 0; let invuln = 0; let bounceCd = 0;
    let gems = 0; let shortcuts = 0; let knockouts = 0;
    let time = 0; let raceT = 0; let countdown = playing ? 2.4 : 0; let lastCount = 4; let hudT = 0;
    let finishing = 0; let ended = false; let place = 6; let flash = 0; let bgX = 0;
    drag.current = 0;

    const lanes = [-0.55, 0.55, -0.25, 0.25, 0];
    const rnd = mulberry32(runId + 17);
    const ai: Rider[] = RIVALS.map(([name, color], k) => ({
      name, color, z: pz + SEG * (2.5 + Math.floor(k / 2) * 2.5), x: lanes[k], vx: 0, speed: 0,
      max: 0.92 + rnd() * 0.1, skill: 0.35 + rnd() * 0.6, lane: lanes[k], laneT: 2 + rnd() * 3,
      state: 'ride', t: 0, airOk: true, hitT: 0, bumpCd: 0, jumpSeg: -1, finished: false,
    }));

    const finish = () => {
      if (ended) return; ended = true;
      const score = Math.max(0, (7 - place) * 150 + gems * 10 + shortcuts * 60 + knockouts * 50);
      const prevBest = parseInt(localStorage.getItem(BEST_KEY) || '0', 10) || 0;
      const isBest = score > prevBest;
      if (isBest) { localStorage.setItem(BEST_KEY, String(score)); setBest(score); }
      const want = Math.min(REWARD_CAP, gems + PLACE_BONUS[place - 1]);
      const rep = reportGameResult('splash', score, place === 1);
      const base: RunResult = {
        score, best: Math.max(score, prevBest), isBest, xp: rep.xpGained, sparks: want, level: rep.level, leveledUp: rep.leveledUp, win: place === 1,
        headline: place === 1 ? 'You won the race!' : place <= 3 ? `${ordinal(place)} place: podium!` : `${ordinal(place)} place`,
        sub: `${ordinal(place)} of 6 · ${gems} gems · ${shortcuts} shortcut${shortcuts === 1 ? '' : 's'} · ${knockouts} knockout${knockouts === 1 ? '' : 's'} · ${raceT.toFixed(1)}s`,
      };
      if (want > 0) {
        creditSparks(playerIdRef.current, want, REASON, character.id)
          .then(() => { fetchWallet(playerIdRef.current).then(() => onWalletUpdate?.()); })
          .catch((e: unknown) => {
            const msg = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? 'Sparks were not saved.');
            setResult((r) => (r ? { ...r, sparks: 0, sub: `${r.sub} · sparks not saved: ${msg}` } : r));
          });
      }
      if (place === 1) sfx.win(); else sfx.over();
      setResult(base);
      setPhase('over');
    };

    const splashAt = (x: number, y: number, big: boolean) => {
      parts.burst(x, y, '#e8fbff', big ? 34 : 14, big ? 360 : 200, { gravity: 520, size: big ? 4 : 3 });
      parts.burst(x, y, '#5fd4ff', big ? 22 : 8, big ? 300 : 160, { gravity: 520 });
    };

    lastCanvas.current = canvas;
    let stage = fitLite(canvas);
    const onResize = () => { stage = fitLite(canvas); };
    window.addEventListener('resize', onResize);

    const project = (p: Proj, wx: number, wy: number, wz: number, camX: number, camY: number, camZ: number, w: number, h: number) => {
      p.camZ = wz - camZ;
      p.scale = CAM_DEPTH / Math.max(1, p.camZ);
      p.x = Math.round(w / 2 + p.scale * (wx - camX) * w / 2);
      p.y = Math.round(h * HZ - p.scale * (wy - camY) * h * (1 - HZ));
      p.w = Math.round(p.scale * ROAD_W * w / 2);
    };

    const poly = (ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, x4: number, y4: number, c: string) => {
      ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineTo(x3, y3); ctx.lineTo(x4, y4); ctx.closePath(); ctx.fill();
    };

    const drawRider = (ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, isPlayer: boolean, lift: number, name?: string) => {
      // shadow on the water
      ctx.fillStyle = 'rgba(0,40,70,.28)'; ctx.beginPath(); ctx.ellipse(x, y - r * 0.15, r * 1.15, r * 0.32, 0, 0, Math.PI * 2); ctx.fill();
      const cy = y - r * 0.55 - lift;
      // tube
      ctx.save();
      const g = ctx.createLinearGradient(x, cy - r * 0.5, x, cy + r * 0.5); g.addColorStop(0, '#ffffff'); g.addColorStop(0.35, color); g.addColorStop(1, 'rgba(0,0,0,.25)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(x, cy, r * 1.1, r * 0.48, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(0,30,60,.55)'; ctx.beginPath(); ctx.ellipse(x, cy - r * 0.05, r * 0.55, r * 0.2, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      if (isPlayer) drawAvatar(ctx, img, x, cy - r * 0.62, r * 0.62, '#5fd4ff');
      else {
        ctx.fillStyle = '#3b2a22'; ctx.beginPath(); ctx.arc(x, cy - r * 0.6, r * 0.5, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, cy - r * 0.78, r * 0.5, Math.PI, 0); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x - r * 0.17, cy - r * 0.58, r * 0.09, 0, Math.PI * 2); ctx.arc(x + r * 0.17, cy - r * 0.58, r * 0.09, 0, Math.PI * 2); ctx.fill();
        if (name && r > 9) {
          ctx.font = `800 ${Math.max(9, Math.round(r * 0.42))}px ${ROUNDED}`; ctx.textAlign = 'center';
          ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.strokeText(name, x, cy - r * 1.35); ctx.fillStyle = color; ctx.fillText(name, x, cy - r * 1.35);
        }
      }
    };

    const stop = startLoop((rawDt) => {
      stage = fitLite(canvas); // refit every frame: keeps size + scale right if the phone resizes or resets the canvas
      const { ctx, w, h } = stage;
      const slow = finishing > 0 ? 0.35 : 1;
      const dt = rawDt * slow;
      time += rawDt;
      bounceCd = Math.max(0, bounceCd - rawDt); invuln = Math.max(0, invuln - rawDt);

      let steer = 0;
      if (keys.current.left || pads.current.left) steer -= 1;
      if (keys.current.right || pads.current.right) steer += 1;
      const dragDx = clamp(drag.current, -0.3, 0.3); drag.current = 0;

      if (playing && countdown > 0) {
        countdown -= rawDt;
        const c = Math.ceil(countdown / 0.8);
        if (c !== lastCount && c > 0) { lastCount = c; sfx.tick(); haptic(8); }
        if (countdown <= 0) { setMode('GO!'); sfx.start(); haptic(20); }
      }
      const racing = playing && countdown <= 0 && !ended;

      // ---------- player ----------
      const pseg = segAt(pz);
      if (!playing) {
        speed = MAX * 0.28; pz += speed * dt;
        if (pz > finishZ - SEG * 40) pz = START * SEG + PLAYER_Z;
      } else if (racing) {
        if (finishing === 0) raceT += dt;
        const pct = speed / MAX;
        if (pstate === 'ride') {
          const top = MAX * slopeBoost(pseg);
          speed = speed < top ? Math.min(top, speed + MAX * 0.42 * dt) : lerp(speed, top, 1 - Math.pow(0.3, dt));
          px += steer * (2.4 * pct + 0.6) * dt + dragDx;
          px -= dt * 2 * pct * pct * pseg.curve * CENTRI;
          px += pvx * dt; pvx *= Math.pow(0.04, dt);
          if (Math.abs(px) > 1) {
            const side = Math.sign(px) as -1 | 1;
            if (pseg.open === side && pct > 0.55) {
              pstate = 'air'; airT = 0; airDur = 1.05; airV = side * 0.5; pvx = 0;
              setMode('AIRTIME!'); sfx.jump(); haptic(25);
            } else {
              px = side * 0.99; pvx = -side * 0.5;
              if (bounceCd <= 0) { bounceCd = 0.4; speed *= 0.9; sfx.tap(); haptic(12); shake.add(4, 0.2); }
            }
          }
          if (!reduced && !IOS_LITE && speed > MAX * 0.4 && Math.random() < 0.5) parts.trail(w / 2 + (Math.random() - 0.5) * w * 0.12, h - 6, 'rgba(232,251,255,.8)', 3);
          pz += speed * dt;
        } else if (pstate === 'air') {
          airT += dt;
          px += airV * dt + steer * 2.1 * dt + dragDx;
          pz += speed * 1.4 * dt;
          if (airT >= airDur) {
            if (Math.abs(px) <= 1.08) {
              pstate = 'ride'; px = clamp(px, -0.98, 0.98); shortcuts++;
              pops.add(w / 2, h * 0.55, 'SHORTCUT! +60', '#ffd34d', 26); splashAt(w / 2, h - 20, false);
              setMode('SHORTCUT'); sfx.combo(4); haptic([20, 30, 20]); shake.add(6, 0.25);
            } else {
              pstate = 'out'; outT = 1.3; flash = 1; splashAt(w / 2, h * 0.8, true);
              setMode('SPLASHED OUT'); sfx.hit(); haptic([40, 30, 60]); shake.add(12, 0.4);
            }
          }
        } else {
          outT -= dt; speed = 0;
          if (outT <= 0) { pstate = 'ride'; px = 0; pvx = 0; speed = MAX * 0.3; invuln = 1.2; setMode('BACK IN'); }
        }
        // gems (only while riding the slide)
        if (pstate === 'ride') {
          const a = Math.floor((pz - speed * dt) / SEG); const b = Math.floor(pz / SEG);
          for (let i = Math.max(0, a); i <= b; i++) for (const g of segs[i].gems) {
            if (!g.taken && Math.abs(g.x - px) < 0.22) {
              g.taken = true; gems++;
              parts.burst(w / 2, h * 0.82, '#b9f17b', 10, 180, { gravity: 120 }); pops.add(w / 2 + 16, h * 0.72, '+1', '#d8ffa8', 18);
              sfx.coin(gems % 12); haptic(5);
            }
          }
        }
      }

      // ---------- rivals ----------
      for (const a of ai) {
        a.hitT = Math.max(0, a.hitT - dt); a.bumpCd = Math.max(0, a.bumpCd - dt);
        if (!playing) { a.z += MAX * 0.28 * dt; if (a.z > finishZ - SEG * 30) a.z = START * SEG + PLAYER_Z + SEG * 3; continue; }
        if (!racing) continue;
        if (a.state === 'out') { a.t -= dt; if (a.t <= 0) { a.state = 'ride'; a.x = 0; a.vx = 0; a.speed = MAX * 0.3; } continue; }
        if (a.state === 'air') {
          a.t -= dt; a.z += a.speed * 1.35 * dt;
          if (a.t <= 0) { if (a.airOk) { a.state = 'ride'; a.x = Math.sign(a.x) * 0.85; } else { a.state = 'out'; a.t = 1.6; } }
          continue;
        }
        const s = segAt(a.z); const pct = a.speed / MAX;
        const gap = (a.z - pz) / SEG;
        const rubber = gap > 35 ? 0.92 : gap < -35 ? 1.07 : 1;
        const target = MAX * a.max * rubber * slopeBoost(s);
        a.speed += clamp(target - a.speed, -MAX * 0.5 * dt, MAX * 0.38 * dt);
        a.laneT -= dt; if (a.laneT <= 0) { a.laneT = 2 + Math.random() * 3; a.lane = Math.random() * 1.2 - 0.6; }
        if (s.open !== 0 && a.jumpSeg !== s.i && Math.floor(a.z / SEG) % 10 === 0) {
          a.jumpSeg = s.i;
          if (Math.random() < 0.18 + 0.25 * a.skill) a.lane = s.open * 1.3;
        }
        a.x -= dt * 2 * pct * pct * s.curve * CENTRI;
        a.x += a.vx * dt; a.vx *= Math.pow(0.05, dt);
        if (Math.abs(a.vx) < 0.35) a.x += clamp(a.lane - a.x, -1, 1) * (1.1 + a.skill) * dt;
        if (Math.abs(a.x) > 1) {
          const side = Math.sign(a.x);
          if (s.open === side && pct > 0.55 && Math.abs(a.vx) < 0.35) { a.state = 'air'; a.t = 1.0; a.airOk = Math.random() < 0.45 + 0.45 * a.skill; a.lane = 0; }
          else if (Math.abs(a.vx) > 0.45) {
            a.state = 'out'; a.t = 1.8;
            if (a.hitT > 0 && racing) { knockouts++; pops.add(w / 2, h * 0.45, `KNOCKOUT! ${a.name}`, '#ff8fb8', 22); sfx.pop(true); haptic([20, 20, 40]); setMode('KNOCKOUT'); }
          } else { a.x = side * 0.98; a.vx = -side * 0.3; a.speed *= 0.97; }
        }
        a.z += a.speed * dt;
        // bump the player
        if (pstate === 'ride' && invuln <= 0 && a.bumpCd <= 0) {
          const dz = a.z - pz;
          if (Math.abs(dz) < SEG * 0.8 && Math.abs(a.x - px) < 0.3) {
            const side = Math.sign(a.x - px) || 1;
            a.vx = side * (1.7 + (speed / MAX) * 0.6); pvx = -side * 0.7; a.hitT = 1.2; a.bumpCd = 0.5;
            if (dz > 0) speed *= 0.96; else a.speed *= 0.9;
            sfx.pop(); haptic(18); shake.add(5, 0.2);
            splashAt(w / 2 + side * w * 0.08, h - 30, false);
          }
        }
        if (a.z >= finishZ) a.finished = true;
      }

      // standings + finish
      if (playing) place = 1 + ai.filter((a) => a.z > pz).length;
      if (racing && finishing === 0 && pz >= finishZ) {
        finishing = 0.0001; setMode(place === 1 ? 'WINNER!' : `${ordinal(place).toUpperCase()} PLACE`);
        parts.burst(w / 2, h * 0.5, '#ffd34d', 40, 380, { gravity: 200 }); parts.burst(w / 2, h * 0.5, '#5fd4ff', 30, 320, { gravity: 200 });
        if (place <= 3) sfx.combo(6);
      }
      if (finishing > 0) { finishing += rawDt; if (finishing > 1.1) finish(); }
      if (racing && raceT > 150 && finishing === 0) { finishing = 0.0001; }

      parts.update(rawDt); pops.update(rawDt); shake.update(rawDt); flash = Math.max(0, flash - rawDt * 2.5);
      hudT += rawDt;
      if (playing && hudT > 0.12) { hudT = 0; setHud({ place, gems, time: Math.floor(raceT) }); }

      // ---------- draw ----------
      const camZ = pz - PLAYER_Z;
      const baseIdx = clamp(Math.floor(camZ / SEG), 0, segs.length - 1);
      const baseSeg = segs[baseIdx];
      const basePct = (camZ % SEG) / SEG;
      const camY = yAt(pz) + CAM_H;
      const camX = px * ROAD_W;
      bgX += pseg.curve * (speed / MAX) * dt * 0.012;

      ctx.save();
      shake.apply(ctx);
      // sky
      const sky = ctx.createLinearGradient(0, 0, 0, h * HZ);
      sky.addColorStop(0, '#1a0638'); sky.addColorStop(0.5, '#7a1fa2'); sky.addColorStop(0.85, '#ff2e93'); sky.addColorStop(1, '#ff8a3d');
      ctx.fillStyle = sky; ctx.fillRect(-20, -20, w + 40, h * HZ + 22);
      // sun + far hills (parallax with curves)
      ctx.fillStyle = '#ffe14d'; ctx.shadowColor = '#ff2e93'; ctx.shadowBlur = 24; ctx.beginPath(); ctx.arc(((0.72 - bgX * 0.3) % 1 + 1) % 1 * w, h * HZ * 0.45, Math.min(w, h) * 0.07, 0, Math.PI * 2); ctx.fill();
      for (let layer = 0; layer < 2; layer++) {
        ctx.shadowBlur = 0; ctx.fillStyle = layer === 0 ? '#3a1466' : '#210a45';
        const off = (bgX * (layer ? 1.2 : 0.6)) * w;
        ctx.beginPath(); ctx.moveTo(-10, h * HZ + 2);
        for (let x = -10; x <= w + 10; x += 12) {
          const u = (x + off) / w;
          ctx.lineTo(x, h * HZ - (layer ? 14 : 26) * (0.6 + 0.4 * Math.sin(u * 9 + layer * 2)) - (layer ? 0 : 10) * Math.sin(u * 23));
        }
        ctx.lineTo(w + 10, h * HZ + 2); ctx.closePath(); ctx.fill();
      }
      // pool far below
      const pool = ctx.createLinearGradient(0, h * HZ, 0, h);
      pool.addColorStop(0, '#0057ff'); pool.addColorStop(1, '#0a0f4d');
      ctx.fillStyle = pool; ctx.fillRect(-20, h * HZ, w + 40, h - h * HZ + 20);
      if (!reduced) {
        ctx.fillStyle = 'rgba(255,255,255,.18)';
        for (let i = 0; i < 18; i++) { const sx = ((i * 97.3 + time * 12 + bgX * w * 2) % (w + 40)) - 20; const sy = h * HZ + ((i * 53.1) % (h * (1 - HZ))); ctx.fillRect(sx, sy, 10 + (i % 3) * 6, 2); }
      }

      // road pass, front to back
      let maxy = h; let x = 0; let dx = -(baseSeg.curve * basePct);
      for (let n = 0; n < DRAW; n++) {
        const s = segs[baseIdx + n]; if (!s) break;
        project(s.p1, x, s.y1, s.i * SEG, camX, camY, camZ, w, h);
        project(s.p2, x + dx, s.y2, (s.i + 1) * SEG, camX, camY, camZ, w, h);
        x += dx; dx += s.curve;
        s.clip = maxy;
        if (s.p1.camZ <= CAM_DEPTH || s.p2.y >= s.p1.y || s.p2.y >= maxy) continue;
        const { p1, p2 } = s;
        const alt = Math.floor(s.i / 3) % 2 === 0;
        const wh1 = p1.w * 0.22; const wh2 = p2.w * 0.22;
        // tube underside / supports
        poly(ctx, p1.x - p1.w * 1.14, p1.y, p1.x + p1.w * 1.14, p1.y, p2.x + p2.w * 1.14, p2.y, p2.x - p2.w * 1.14, p2.y, alt ? '#ffffff' : '#ffd6ec');
        // walls (gold lip where the edge is open for a jump)
        for (const side of [-1, 1] as const) {
          const open = s.open === side;
          const o1 = p1.x + side * p1.w; const o2 = p2.x + side * p2.w;
          if (open) {
            poly(ctx, o1, p1.y, o1 + side * p1.w * 0.1, p1.y - wh1 * 0.25, o2 + side * p2.w * 0.1, p2.y - wh2 * 0.25, o2, p2.y, alt ? '#ffe600' : '#ffb000');
          } else {
            poly(ctx, o1, p1.y, o1 + side * p1.w * 0.14, p1.y - wh1, o2 + side * p2.w * 0.14, p2.y - wh2, o2, p2.y, alt ? '#ff2e93' : '#ff5cb0');
            poly(ctx, o1 + side * p1.w * 0.12, p1.y - wh1, o1 + side * p1.w * 0.16, p1.y - wh1 * 1.05, o2 + side * p2.w * 0.16, p2.y - wh2 * 1.05, o2 + side * p2.w * 0.12, p2.y - wh2, '#ffffff');
          }
        }
        // water bed
        poly(ctx, p1.x - p1.w, p1.y, p1.x + p1.w, p1.y, p2.x + p2.w, p2.y, p2.x - p2.w, p2.y, alt ? '#00c8ff' : '#00e0ff');
        poly(ctx, p1.x - p1.w * 0.32, p1.y, p1.x + p1.w * 0.32, p1.y, p2.x + p2.w * 0.32, p2.y, p2.x - p2.w * 0.32, p2.y, alt ? 'rgba(255,255,255,.16)' : 'rgba(255,255,255,.28)');
        if (s.finish || s.start) {
          const cells = 8;
          for (let c = 0; c < cells; c++) {
            const a1 = -1 + (2 * c) / cells; const a2 = -1 + (2 * (c + 1)) / cells;
            poly(ctx, p1.x + p1.w * a1, p1.y, p1.x + p1.w * a2, p1.y, p2.x + p2.w * a2, p2.y, p2.x + p2.w * a1, p2.y, (c + s.i) % 2 ? '#ffffff' : '#ff2e93');
          }
        }
        maxy = p2.y;
      }

      // sprites, back to front
      const riderBuckets = new Map<number, Array<{ r: Rider | null; z: number }>>();
      for (const a of ai) { const i = Math.floor(a.z / SEG); if (i >= baseIdx && i < baseIdx + DRAW) { const b = riderBuckets.get(i) ?? []; b.push({ r: a, z: a.z }); riderBuckets.set(i, b); } }
      for (let n = DRAW - 1; n >= 0; n--) {
        const s = segs[baseIdx + n]; if (!s || s.p1.camZ <= CAM_DEPTH) continue;
        const items = riderBuckets.get(s.i);
        const hasGems = s.gems.some((g) => !g.taken);
        if (!items && !hasGems) continue;
        ctx.save(); ctx.beginPath(); ctx.rect(0, 0, w, s.clip); ctx.clip();
        if (hasGems) for (const g of s.gems) {
          if (g.taken) continue; g.t += rawDt;
          const gx = s.p1.x + s.p1.w * g.x; const r = Math.max(2, s.p1.w * 0.07);
          drawGem(ctx, gx, s.p1.y - r * 1.4 + Math.sin(g.t * 5) * r * 0.2, r, '#39ff88', '#00a86b', g.t);
        }
        if (items) for (const it of items) {
          const a = it.r!; const p = (a.z % SEG) / SEG;
          const sx = lerp(s.p1.x, s.p2.x, p); const sy = lerp(s.p1.y, s.p2.y, p); const sw = lerp(s.p1.w, s.p2.w, p);
          const r = Math.max(3, sw * 0.2);
          const edge = clamp((Math.abs(a.x) - 0.55) / 0.45, 0, 1);
          const lift = a.state === 'air' ? Math.sin(Math.PI * clamp(1 - a.t, 0, 1)) * sw * 0.5 : edge * edge * sw * 0.2;
          if (a.state === 'out') { if (Math.floor(time * 8) % 2 === 0) continue; }
          drawRider(ctx, sx + sw * a.x, sy, r, a.color, false, lift, a.name);
          if (!reduced && !IOS_LITE && a.state === 'ride' && Math.random() < 0.3) parts.trail(sx + sw * a.x, sy - 2, 'rgba(232,251,255,.7)', 2);
        }
        ctx.restore();
      }
      // the player (always at the bottom centre, camera follows)
      if (pstate !== 'out') {
        const ps = segAt(pz); const pr = ps.p1.w > 0 ? ps.p1.w * 0.2 : w * 0.09;
        const r = Math.min(Math.max(pr, w * 0.06), w * 0.11);
        const edge = clamp((Math.abs(px) - 0.55) / 0.45, 0, 1);
        const lift = pstate === 'air' ? Math.sin(Math.PI * clamp(airT / airDur, 0, 1)) * h * 0.22 : edge * edge * r * 0.8;
        if (invuln <= 0 || Math.floor(time * 10) % 2 === 0) drawRider(ctx, w / 2, h - 6, r, '#5fd4ff', true, lift);
      }
      parts.draw(ctx);
      // speed lines
      if (!reduced && playing && speed > MAX * 0.85 && pstate !== 'out') {
        ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 2;
        for (let i = 0; i < 10; i++) {
          const ang = Math.random() * Math.PI * 2; const r0 = Math.max(w, h) * (0.32 + Math.random() * 0.1);
          const cx = w / 2; const cy = h * HZ;
          ctx.beginPath(); ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0); ctx.lineTo(cx + Math.cos(ang) * (r0 + 40), cy + Math.sin(ang) * (r0 + 40)); ctx.stroke();
        }
      }
      pops.draw(ctx);
      // progress bar (race distance)
      const prog = clamp((pz - START * SEG - PLAYER_Z) / (RACE * SEG), 0, 1);
      ctx.fillStyle = 'rgba(0,0,0,.25)'; roundRect(ctx, 14, 12, w - 28, 6, 3); ctx.fill();
      ctx.fillStyle = '#ff2e93'; roundRect(ctx, 14, 12, (w - 28) * prog, 6, 3); ctx.fill();
      for (const a of ai) { const ap = clamp((a.z - START * SEG - PLAYER_Z) / (RACE * SEG), 0, 1); ctx.fillStyle = a.color; ctx.beginPath(); ctx.arc(14 + (w - 28) * ap, 15, 3, 0, Math.PI * 2); ctx.fill(); }
      ctx.fillStyle = '#5fd4ff'; ctx.beginPath(); ctx.arc(14 + (w - 28) * prog, 15, 5, 0, Math.PI * 2); ctx.fill();
      // countdown
      if (playing && countdown > 0) {
        const c = Math.ceil(countdown / 0.8);
        ctx.font = `900 ${Math.round(Math.min(w, h) * 0.22)}px ${ROUNDED}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.lineWidth = 8; ctx.strokeStyle = 'rgba(0,40,70,.55)'; ctx.strokeText(String(c), w / 2, h * 0.42); ctx.fillStyle = '#ffffff'; ctx.fillText(String(c), w / 2, h * 0.42);
      }
      ctx.restore();
      if (flash > 0) { ctx.fillStyle = `rgba(95,212,255,${flash * 0.4})`; ctx.fillRect(0, 0, w, h); }
      return !ended;
    });
    return () => { stop(); window.removeEventListener('resize', onResize); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, runId, character.id]);

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => { lastX.current = e.clientX; try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ } };
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (lastX.current === null || phaseRef.current !== 'playing') return;
    const rect = e.currentTarget.getBoundingClientRect();
    drag.current += (e.clientX - lastX.current) / (rect.width * 0.5);
    lastX.current = e.clientX;
  };
  const onPointerUp = () => { lastX.current = null; };
  const hold = useCallback((side: 'left' | 'right', v: boolean) => { pads.current[side] = v; }, []);

  const start = () => { setResult(null); setHud({ place: 6, gems: 0, time: 0 }); setMode('READY'); setRunId((r) => r + 1); setPhase('playing'); };

  return (
    <GameShell
      theme="splash" eyebrow={`WATER SLIDE RACE / ${character.name.toUpperCase()}`} title="Splash Rush" mode={phase === 'playing' ? mode : undefined}
      icon={<Waves size={20} />} phase={phase} best={best} result={result}
      howTo="Drag left and right to steer. Bump riders off the slide. On sharp curves the gold edge is open: fly off and land back on for a shortcut, or splash out. Top 3 earn bonus sparks."
      onStart={start} onRestart={start} onClose={onClose} againLabel="Race again" startLabel="Race"
      hud={<>
        <span className="hud-chip"><Trophy size={14} /> {ordinal(hud.place)}/6</span>
        <span className="hud-chip"><Sparkles size={14} /> {hud.gems}</span>
        <span className="hud-chip"><Timer size={14} /> {hud.time}s</span>
      </>}
      controls={<>
        <button className="arcade-pad" onContextMenu={(e) => e.preventDefault()} onPointerDown={(e) => { e.preventDefault(); hold('left', true); }} onPointerUp={() => hold('left', false)} onPointerLeave={() => hold('left', false)} onPointerCancel={() => hold('left', false)} aria-label="Steer left"><ChevronLeft size={22} /></button>
        <button className="arcade-pad" onContextMenu={(e) => e.preventDefault()} onPointerDown={(e) => { e.preventDefault(); hold('right', true); }} onPointerUp={() => hold('right', false)} onPointerLeave={() => hold('right', false)} onPointerCancel={() => hold('right', false)} aria-label="Steer right"><ChevronRight size={22} /></button>
      </>}
      footnote="Drag, arrow keys / A-D or the pads · gems + podium earn play sparks"
    >
      <canvas ref={canvasRef} className="arcade-canvas" onContextMenu={(e) => e.preventDefault()} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} />
    </GameShell>
  );
}
