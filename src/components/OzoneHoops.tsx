import { useEffect, useRef, useState } from 'react';
import { Dribbble } from 'lucide-react';
import { creditSparks, fetchWallet, getOrCreatePlayerId } from '@/lib/supabase';
import type { Character } from '@/components/SparkRunGame';
import GameShell, { type Phase, type RunResult } from '@/components/GameShell';
import { Particles, Popups, Shake, fitCanvas, startLoop, loadImage, drawAvatar, clamp, lerp } from '@/lib/juice';
import { sfx, haptic } from '@/lib/sfx';
import { reportGameResult } from '@/lib/progress';
import '@/hoops.css';

type Props = { character: Character; onClose: () => void; onWalletUpdate?: () => void };
type Mode = 'levels' | 'horse' | 'shootout';
type Who = 'you' | 'ai';

type Spot = { id: string; name: string; x: number; y: number; power: number; pts: number };
// x/y are fractions of the court; power is the ideal swipe strength (0..1)
const SPOTS: Spot[] = [
  { id: 'lc', name: 'Left corner', x: 0.1, y: 0.74, power: 0.66, pts: 3 },
  { id: 'lw', name: 'Left wing', x: 0.22, y: 0.88, power: 0.72, pts: 3 },
  { id: 'top', name: 'Top of the key', x: 0.5, y: 0.94, power: 0.78, pts: 3 },
  { id: 'rw', name: 'Right wing', x: 0.78, y: 0.88, power: 0.72, pts: 3 },
  { id: 'rc', name: 'Right corner', x: 0.9, y: 0.74, power: 0.66, pts: 3 },
  { id: 'ft', name: 'Free throw', x: 0.5, y: 0.66, power: 0.5, pts: 2 },
  { id: 'lb', name: 'Left block', x: 0.32, y: 0.52, power: 0.36, pts: 2 },
  { id: 'rb', name: 'Right block', x: 0.68, y: 0.52, power: 0.36, pts: 2 },
];
const WORD = 'HORSE';
const SHOOTOUT_SECS = 60;
const BEST_KEY = 'ozone_hoops_best';
const LEVEL_KEY = 'ozone_hoops_level';
// Levels: easy to hard. tol = make-window multiplier, guide 2 = full green arc, 1 = short arc, 0 = none.
// move = how far the hoop slides (fraction of width), speed = how fast.
type Level = { shots: number; need: number; tol: number; guide: 0 | 1 | 2; move: number; speed: number; pool: string[] };
const LEVELS: Level[] = [
  { shots: 8, need: 4, tol: 1.5, guide: 2, move: 0, speed: 0, pool: ['lb', 'rb', 'ft'] },
  { shots: 8, need: 5, tol: 1.35, guide: 2, move: 0, speed: 0, pool: ['lb', 'rb', 'ft'] },
  { shots: 8, need: 5, tol: 1.3, guide: 2, move: 0.12, speed: 0.7, pool: ['lb', 'rb', 'ft'] },
  { shots: 10, need: 6, tol: 1.2, guide: 2, move: 0, speed: 0, pool: ['ft', 'lc', 'rc', 'lb', 'rb'] },
  { shots: 10, need: 6, tol: 1.15, guide: 2, move: 0.16, speed: 0.9, pool: ['ft', 'lc', 'rc', 'lb', 'rb'] },
  { shots: 10, need: 6, tol: 1.05, guide: 1, move: 0, speed: 0, pool: ['ft', 'lc', 'rc', 'lw', 'rw'] },
  { shots: 10, need: 6, tol: 1.05, guide: 1, move: 0.18, speed: 1.1, pool: ['ft', 'lc', 'rc', 'lw', 'rw'] },
  { shots: 12, need: 7, tol: 1.0, guide: 1, move: 0, speed: 0, pool: ['lc', 'lw', 'top', 'rw', 'rc'] },
  { shots: 12, need: 7, tol: 1.0, guide: 1, move: 0.22, speed: 1.3, pool: ['lc', 'lw', 'top', 'rw', 'rc', 'ft'] },
  { shots: 12, need: 7, tol: 0.95, guide: 0, move: 0, speed: 0, pool: ['lc', 'lw', 'top', 'rw', 'rc'] },
  { shots: 12, need: 7, tol: 0.95, guide: 0, move: 0.24, speed: 1.5, pool: ['lc', 'lw', 'top', 'rw', 'rc'] },
  { shots: 12, need: 8, tol: 0.9, guide: 0, move: 0.28, speed: 1.8, pool: ['lc', 'lw', 'top', 'rw', 'rc'] },
];
const STATIC_LEVEL: Level = { shots: 0, need: 0, tol: 1, guide: 2, move: 0, speed: 0, pool: [] };
const levelSparks = (n: number) => 15 + n * 10;

type Shot = {
  owner: Who; fx: number; fy: number; tx: number; ty: number; t: number; dur: number;
  powErr: number; powTol: number; xTol: number; make: boolean; swish: boolean; miss: 'short' | 'long' | 'left' | 'right' | null;
  stage: 'fly' | 'drop' | 'bounce'; st: number; bx: number; by: number; bvx: number; bvy: number;
};

const spotDifficulty = (s: Spot) => clamp((s.power - 0.36) / 0.42, 0, 1); // 0 easy .. 1 deep

export default function OzoneHoops({ character, onClose, onWalletUpdate }: Props) {
  const [phase, setPhase] = useState<Phase>('ready');
  const [mode, setMode] = useState<Mode>('levels');
  const [maxLevel, setMaxLevel] = useState(() => clamp(parseInt(localStorage.getItem(LEVEL_KEY) || '1', 10) || 1, 1, LEVELS.length));
  const [level, setLevel] = useState(maxLevel);
  const [cleared, setCleared] = useState(false);
  const [result, setResult] = useState<RunResult | null>(null);
  const [runId, setRunId] = useState(0);
  const [best, setBest] = useState(() => parseInt(localStorage.getItem(BEST_KEY) || '0', 10) || 0);
  const [hud, setHud] = useState({ you: 0, ai: 0, score: 0, time: SHOOTOUT_SECS, streak: 0, made: 0, left: 0 });
  const [banner, setBanner] = useState('');
  const [spotId, setSpotId] = useState('ft');
  const [canPick, setCanPick] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const playerId = useRef(getOrCreatePlayerId());
  const spotRef = useRef<Spot>(SPOTS[5]);
  const pickRef = useRef(false);

  const chooseSpot = (id: string) => {
    if (!pickRef.current) return;
    const s = SPOTS.find((x) => x.id === id); if (!s) return;
    spotRef.current = s; setSpotId(id); sfx.tap(); haptic(6);
  };

  useEffect(() => {
    if (phase !== 'playing') return;
    const canvas = canvasRef.current; if (!canvas) return;
    let stage = fitCanvas(canvas);
    const onResize = () => { stage = fitCanvas(canvas); };
    window.addEventListener('resize', onResize);
    const img = loadImage(character.image);
    const parts = new Particles(); const pops = new Popups(); const shake = new Shake();

    // ---------- game state ----------
    let time = 0; let netSway = 0; let flash = 0;
    let shot: Shot | null = null;
    let canShoot = false;
    let drag: { x0: number; y0: number; x: number; y: number } | null = null;
    let done = false; let timers: number[] = [];
    const later = (ms: number, fn: () => void) => { timers.push(window.setTimeout(fn, ms)); };
    // HORSE
    const letters = { you: 0, ai: 0 };
    let setter: Who = 'you'; let matching = false; let makes = 0; let attempts = 0;
    // Shootout
    const lv: Level = mode === 'levels' ? LEVELS[level - 1] : STATIC_LEVEL;
    let lvMade = 0; let lvLeft = lv.shots;
    const hoopOff = (t: number) => (lv.move ? Math.sin(t * lv.speed * 1.6) * lv.move : 0);
    let score = 0; let streak = 0; let clock = SHOOTOUT_SECS; let rack = 0; let swishes = 0; let shootMakes = 0;

    const geo = () => {
      const { w, h } = stage;
      const hoopX = w / 2 + hoopOff(time) * w; const rimY = h * 0.22; const rimR = Math.min(w * 0.085, 34);
      const courtTop = h * 0.3; const courtBot = h * 0.98;
      const sx = (s: Spot) => lerp(w * 0.06, w * 0.94, s.x);
      const sy = (s: Spot) => lerp(courtTop, courtBot, s.y);
      const hoopAt = (t: number) => w / 2 + hoopOff(t) * w;
      return { w, h, hoopX, rimY, rimR, courtTop, courtBot, sx, sy, hoopAt };
    };

    const setPick = (v: boolean) => { pickRef.current = v; setCanPick(v); };
    const pushHud = () => setHud({ you: letters.you, ai: letters.ai, score, time: Math.ceil(clock), streak, made: lvMade, left: lvLeft });

    const tols = (sp: Spot) => { const diff = spotDifficulty(sp); return { powTol: (0.14 - diff * 0.04) * lv.tol, angTol: (0.2 - diff * 0.05) * lv.tol }; };
    // aim error is measured against the hoop where it is now; make/miss is decided when the ball arrives
    const fire = (owner: Who, powErr: number, angErr: number, sp: Spot) => {
      const g = geo();
      const { powTol, angTol } = tols(sp);
      const fx = g.sx(sp); const fy = g.sy(sp) - 26;
      const tx = g.hoopX + clamp(angErr * 140, -g.rimR * 2.6, g.rimR * 2.6);
      let ty = g.rimY + clamp(-powErr * 160, -g.rimR * 2.2, g.rimR * 1.6);
      if (Math.abs(powErr) <= powTol) ty = g.rimY - 2;
      const dur = 0.75 + sp.power * 0.35;
      shot = { owner, fx, fy, tx, ty, t: 0, dur, powErr, powTol, xTol: angTol * 140, make: false, swish: false, miss: null, stage: 'fly', st: 0, bx: 0, by: 0, bvx: 0, bvy: 0 };
      sfx.shoot?.(); haptic(10);
      canShoot = false; setPick(false);
    };

    // AI shot: pick a plausible error for its make chance
    const aiShoot = (s: Spot, bonus = 0) => {
      const diff = spotDifficulty(s);
      const chance = clamp(0.84 - diff * 0.34 + bonus, 0.35, 0.92);
      const make = Math.random() < chance;
      const { powTol, angTol } = tols(s);
      const sign = () => (Math.random() < 0.5 ? -1 : 1);
      let pe = (Math.random() - 0.5) * powTol * 1.2; let ae = (Math.random() - 0.5) * angTol * 1.2;
      if (!make) { if (Math.random() < 0.6) pe = sign() * powTol * (1.2 + Math.random() * 0.8); else ae = sign() * angTol * (1.2 + Math.random() * 0.8); }
      fire('ai', pe, ae, s);
    };

    const aiPickSpot = () => {
      const pool = letters.ai >= 3 ? SPOTS.filter((s) => s.pts === 2) : SPOTS; // play safe when close to losing
      return pool[Math.floor(Math.random() * pool.length)];
    };

    const finish = () => {
      if (done) return; done = true; canShoot = false; setPick(false);
      let sparks = 0; let won = false; let finalScore = 0; let headline = ''; let sub = '';
      if (mode === 'levels') {
        won = lvMade >= lv.need; finalScore = lvMade;
        sparks = won ? levelSparks(level) : 0;
        headline = won ? (level >= LEVELS.length ? 'All levels cleared!' : `Level ${level} cleared`) : `Level ${level} failed`;
        sub = `${lvMade}/${lv.shots} makes · needed ${lv.need}`;
        if (won) {
          const next = Math.min(LEVELS.length, level + 1);
          if (next > (parseInt(localStorage.getItem(LEVEL_KEY) || '1', 10) || 1)) { localStorage.setItem(LEVEL_KEY, String(next)); setMaxLevel(next); }
          setLevel(next);
        }
        setCleared(won);
      } else if (mode === 'horse') {
        won = letters.ai >= WORD.length;
        finalScore = makes;
        sparks = won ? 120 + (WORD.length - letters.you) * 10 : 15 + letters.ai * 5;
        headline = won ? 'You beat Ozone at HORSE' : 'Ozone wins HORSE';
        sub = `You ${WORD.slice(0, letters.you) || 'clean'} · Ozone ${WORD.slice(0, letters.ai) || 'clean'} · ${makes}/${attempts} makes`;
      } else {
        finalScore = score; won = false;
        sparks = Math.min(200, score * 3);
        headline = 'Shootout over';
        sub = `${shootMakes} buckets · ${swishes} swishes`;
      }
      sparks = Math.min(250, sparks);
      const prevBest = parseInt(localStorage.getItem(BEST_KEY) || '0', 10) || 0;
      const bestScore = mode === 'shootout' ? Math.max(prevBest, finalScore) : prevBest;
      const isBest = mode === 'shootout' && finalScore > prevBest;
      if (isBest) { localStorage.setItem(BEST_KEY, String(finalScore)); setBest(finalScore); }
      if (sparks > 0) {
        creditSparks(playerId.current, sparks, 'mancala_island', character.id)
          .then(() => { fetchWallet(playerId.current).then(() => onWalletUpdate?.()); })
          .catch(() => {});
      }
      const rep = reportGameResult('mancala', finalScore, won && mode === 'horse');
      if (won) { sfx.win?.(); haptic([20, 50, 20, 50, 40]); } else sfx.over();
      later(900, () => {
        setResult({ score: finalScore, best: bestScore, isBest, xp: rep.xpGained, sparks, level: rep.level, leveledUp: rep.leveledUp, headline, sub, win: won });
        setPhase('over');
      });
    };

    // ---------- HORSE turn flow ----------
    const youSetTurn = () => {
      setter = 'you'; matching = false; setPick(true); canShoot = true;
      setBanner('Your shot. Pick a spot, then swipe up');
    };
    const aiSetTurn = () => {
      setter = 'ai'; matching = false; canShoot = false; setPick(false);
      const s = aiPickSpot(); spotRef.current = s; setSpotId(s.id);
      setBanner(`Ozone calls ${s.name}`);
      later(1100, () => aiShoot(s));
    };

    const resolveHorse = (sh: Shot) => {
      const s = spotRef.current;
      if (sh.owner === 'you') { attempts++; if (sh.make) makes++; }
      if (!matching) {
        // the setter's shot
        if (sh.make) {
          matching = true;
          if (sh.owner === 'you') { setBanner(`Ozone has to match: ${s.name}`); later(1200, () => aiShoot(s, -0.04)); }
          else { setBanner(`Match it: ${s.name}. Swipe up`); canShoot = true; }
        } else {
          if (sh.owner === 'you') { setBanner('Missed. Ozone takes control'); later(1200, aiSetTurn); }
          else { setBanner('Ozone missed. Your call'); later(1100, youSetTurn); }
        }
        return;
      }
      // the matcher's shot
      const matcher: Who = sh.owner;
      if (!sh.make) {
        letters[matcher]++; pushHud();
        const letter = WORD[letters[matcher] - 1];
        flash = 1; shake.add(5, 0.3);
        if (letters[matcher] >= WORD.length) { setBanner(matcher === 'you' ? 'H-O-R-S-E. Ozone wins' : 'H-O-R-S-E! You win'); finish(); return; }
        setBanner(matcher === 'you' ? `You get an ${letter}` : `Ozone gets an ${letter}`);
      } else {
        setBanner(matcher === 'you' ? 'Matched it!' : 'Ozone matched it');
      }
      // setter keeps control after a make
      later(1300, () => (setter === 'you' ? youSetTurn() : aiSetTurn()));
    };

    // ---------- Shootout flow ----------
    const rackSpots = [5, 0, 1, 2, 3, 4, 6, 7];
    const nextRack = () => { const s = SPOTS[rackSpots[rack % rackSpots.length]]; spotRef.current = s; setSpotId(s.id); canShoot = true; };
    const resolveShootout = (sh: Shot) => {
      const g = geo();
      if (sh.make) {
        streak++; shootMakes++;
        let pts = spotRef.current.pts + (sh.swish ? 1 : 0);
        if (sh.swish) swishes++;
        if (streak >= 3) pts *= 2;
        score += pts;
        pops.add(g.hoopX, g.rimY - 30, streak >= 3 ? `🔥 +${pts}` : `+${pts}`, streak >= 3 ? '#ff8a3d' : '#ffd34d', 22);
        rack++;
      } else { streak = 0; }
      pushHud();
      setBanner(streak >= 3 ? 'ON FIRE: double points' : '');
      if (clock > 0) later(220, nextRack);
    };

    // ---------- Levels flow ----------
    const nextLevelShot = () => {
      const pool = lv.pool.map((id) => SPOTS.find((x) => x.id === id)!).filter(Boolean);
      const sp = pool[Math.floor(Math.random() * pool.length)];
      spotRef.current = sp; setSpotId(sp.id); canShoot = true;
    };
    const resolveLevel = (sh: Shot) => {
      const g = geo();
      lvLeft--;
      if (sh.make) { lvMade++; pops.add(g.hoopX, g.rimY - 30, sh.swish ? 'SWISH +1' : '+1', '#ffd34d', 22); }
      pushHud();
      const needLeft = lv.need - lvMade;
      if (needLeft <= 0) { finish(); return; }
      if (needLeft > lvLeft) { setBanner('Not enough shots left'); finish(); return; }
      setBanner(`${needLeft} more to clear · ${lvLeft} shots left`);
      later(260, nextLevelShot);
    };

    // ---------- input ----------
    const pos = (e: PointerEvent) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const down = (e: PointerEvent) => { if (!canShoot || shot) return; const p = pos(e); drag = { x0: p.x, y0: p.y, x: p.x, y: p.y }; canvas.setPointerCapture?.(e.pointerId); };
    const move = (e: PointerEvent) => { if (!drag) return; const p = pos(e); drag.x = p.x; drag.y = p.y; };
    const up = () => {
      if (!drag) return; const d = drag; drag = null;
      const dx = d.x - d.x0; const dy = d.y - d.y0;
      if (dy > -24 || !canShoot || shot) return;
      const g = geo(); const s = spotRef.current;
      const power = clamp(Math.hypot(dx, dy) / (g.h * 0.45), 0, 1.2);
      const need = Math.atan2(g.hoopX - g.sx(s), g.sy(s) - g.rimY);
      const ang = Math.atan2(dx, -dy);
      if (mode === 'horse') setPick(false);
      fire('you', power - s.power, ang - need, s);
    };
    canvas.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);

    // ---------- start ----------
    letters.you = 0; letters.ai = 0; pushHud();
    if (mode === 'horse') { spotRef.current = SPOTS[5]; setSpotId('ft'); youSetTurn(); }
    else if (mode === 'levels') { setBanner(`Level ${level}: make ${lv.need} of ${lv.shots}${lv.move ? ' · moving hoop' : ''}`); nextLevelShot(); }
    else { setBanner('Swipe up. 3 in a row = on fire'); nextRack(); }

    // ---------- loop ----------
    const drawBall = (ctx: CanvasRenderingContext2D, x: number, y: number, r: number, rot: number) => {
      ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
      const gr = ctx.createRadialGradient(-r * 0.3, -r * 0.3, r * 0.1, 0, 0, r);
      gr.addColorStop(0, '#ffb070'); gr.addColorStop(1, '#e2620f');
      ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#4a1d05'; ctx.lineWidth = Math.max(1, r * 0.09);
      ctx.beginPath(); ctx.moveTo(-r, 0); ctx.lineTo(r, 0); ctx.moveTo(0, -r); ctx.lineTo(0, r); ctx.stroke();
      ctx.beginPath(); ctx.arc(-r * 1.25, 0, r * 0.95, -0.7, 0.7); ctx.stroke();
      ctx.beginPath(); ctx.arc(r * 1.25, 0, r * 0.95, Math.PI - 0.7, Math.PI + 0.7); ctx.stroke();
      ctx.restore();
    };

    const stop = startLoop((dt) => {
      const { ctx } = stage; const g = geo(); const { w, h } = g;
      time += dt; netSway = Math.max(0, netSway - dt * 2.2); flash = Math.max(0, flash - dt * 2);
      parts.update(dt); pops.update(dt); shake.update(dt);

      if (mode === 'shootout' && !done) {
        clock = Math.max(0, clock - dt);
        if (Math.floor(clock * 4) !== Math.floor((clock + dt) * 4)) pushHud();
        if (clock <= 0 && !shot) finish();
        if (clock <= 0) canShoot = false;
      }

      // advance shot
      if (shot) {
        const sh = shot;
        if (sh.stage === 'fly') {
          sh.t += dt / sh.dur;
          if (sh.t >= 1) {
            sh.t = 1; sh.st = 0;
            const xErr = sh.tx - g.hoopX;
            const powOk = Math.abs(sh.powErr) <= sh.powTol; const xOk = Math.abs(xErr) <= sh.xTol;
            sh.make = powOk && xOk;
            sh.swish = sh.make && Math.abs(sh.powErr) <= sh.powTol * 0.45 && Math.abs(xErr) <= sh.xTol * 0.45;
            if (!sh.make) {
              const pn = Math.abs(sh.powErr) / sh.powTol; const an = Math.abs(xErr) / sh.xTol;
              sh.miss = pn >= an ? (sh.powErr < 0 ? 'short' : 'long') : (xErr < 0 ? 'left' : 'right');
            }
            if (sh.make) {
              sh.stage = 'drop'; netSway = 1;
              parts.burst(g.hoopX, g.rimY + 10, sh.swish ? '#ffd34d' : '#ff8fbd', sh.swish ? 22 : 12, 180);
              if (sh.swish) pops.add(g.hoopX, g.rimY - 52, 'SWISH', '#fff3b0', 20);
              sfx.pop?.(true); haptic([10, 30, 10]);
            } else {
              sh.stage = 'bounce'; sh.bx = sh.tx; sh.by = sh.ty; shake.add(3, 0.18);
              const out = sh.miss === 'left' ? -1 : sh.miss === 'right' ? 1 : (Math.random() < 0.5 ? -1 : 1);
              sh.bvx = out * (120 + Math.random() * 80); sh.bvy = sh.miss === 'long' ? -260 : -160;
              sfx.tick?.();
            }
          }
        } else {
          sh.st += dt;
          if (sh.stage === 'bounce') { sh.bvy += 900 * dt; sh.bx += sh.bvx * dt; sh.by += sh.bvy * dt; }
          if (sh.st > (sh.stage === 'drop' ? 0.45 : 0.75)) {
            shot = null;
            if (mode === 'horse') resolveHorse(sh); else if (mode === 'levels') resolveLevel(sh); else resolveShootout(sh);
          }
        }
      }

      // ---------- draw ----------
      ctx.save(); shake.apply(ctx);
      const bg = ctx.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, '#1a0820'); bg.addColorStop(0.32, '#2a0d2e'); bg.addColorStop(1, '#3b1a12');
      ctx.fillStyle = bg; ctx.fillRect(-10, -10, w + 20, h + 20);
      // crowd lights
      for (let i = 0; i < 26; i++) { const x = (i * 97.3) % w; const y = (i * 37.1) % (h * 0.18); ctx.globalAlpha = 0.25 + 0.25 * Math.sin(time * 2 + i); ctx.fillStyle = i % 3 ? '#ff8fbd' : '#ffd34d'; ctx.beginPath(); ctx.arc(x, y + 6, 1.6, 0, Math.PI * 2); ctx.fill(); }
      ctx.globalAlpha = 1;
      // floor
      const fl = ctx.createLinearGradient(0, g.courtTop, 0, h);
      fl.addColorStop(0, '#6b3a1c'); fl.addColorStop(1, '#a8642f');
      ctx.fillStyle = fl; ctx.beginPath(); ctx.moveTo(w * 0.12, g.courtTop); ctx.lineTo(w * 0.88, g.courtTop); ctx.lineTo(w + 10, h + 10); ctx.lineTo(-10, h + 10); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(255,240,220,.55)'; ctx.lineWidth = 2;
      // paint / key
      ctx.fillStyle = 'rgba(255,90,140,.22)';
      ctx.beginPath(); ctx.moveTo(w * 0.38, g.courtTop); ctx.lineTo(w * 0.62, g.courtTop); ctx.lineTo(w * 0.65, lerp(g.courtTop, g.courtBot, 0.62)); ctx.lineTo(w * 0.35, lerp(g.courtTop, g.courtBot, 0.62)); ctx.closePath(); ctx.fill(); ctx.stroke();
      // 3pt arc
      ctx.beginPath(); ctx.ellipse(w / 2, g.courtTop, w * 0.42, (g.courtBot - g.courtTop) * 0.82, 0, 0.05, Math.PI - 0.05); ctx.stroke();
      // spots
      for (const s of SPOTS) {
        const active = s.id === spotRef.current.id;
        ctx.beginPath(); ctx.ellipse(g.sx(s), g.sy(s), active ? 20 : 12, active ? 8 : 5, 0, 0, Math.PI * 2);
        ctx.fillStyle = active ? 'rgba(255,211,77,.85)' : 'rgba(255,255,255,.22)'; ctx.fill();
      }
      // backboard + rim (back)
      const bw = g.rimR * 3.6; const bh = g.rimR * 2.3;
      ctx.fillStyle = 'rgba(255,255,255,.1)'; ctx.strokeStyle = '#ff8fbd'; ctx.lineWidth = 3;
      ctx.shadowColor = '#ff8fbd'; ctx.shadowBlur = 14;
      ctx.beginPath(); ctx.rect(g.hoopX - bw / 2, g.rimY - bh - 4, bw, bh); ctx.fill(); ctx.stroke();
      ctx.shadowBlur = 0; ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 2;
      ctx.strokeRect(g.hoopX - g.rimR * 0.8, g.rimY - g.rimR * 1.3, g.rimR * 1.6, g.rimR * 1.0);
      ctx.strokeStyle = '#ff5a1f'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.ellipse(g.hoopX, g.rimY, g.rimR, g.rimR * 0.28, 0, Math.PI, Math.PI * 2); ctx.stroke();
      // net
      ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 1.3;
      const sway = Math.sin(time * 26) * netSway * 6; const netH = g.rimR * 1.2 * (1 + netSway * 0.25);
      for (let i = 0; i <= 6; i++) { const t = i / 6; const x0 = g.hoopX - g.rimR + t * g.rimR * 2; const x1 = g.hoopX - g.rimR * 0.55 + t * g.rimR * 1.1 + sway; ctx.beginPath(); ctx.moveTo(x0, g.rimY); ctx.lineTo(x1, g.rimY + netH); ctx.stroke(); }
      for (let j = 1; j <= 3; j++) { const t = j / 3.4; const rw = lerp(g.rimR, g.rimR * 0.55, t); ctx.beginPath(); ctx.ellipse(g.hoopX + sway * t, g.rimY + netH * t, rw, rw * 0.22, 0, 0, Math.PI * 2); ctx.stroke(); }

      // shooter avatar
      const s = spotRef.current; const showShooter = mode !== 'horse' || !(shot && shot.owner === 'ai') && !(mode === 'horse' && setter === 'ai' && !matching && !shot);
      const ax = g.sx(s); const ay = g.sy(s) - 22;
      if (mode === 'horse' && !showShooter) {
        ctx.fillStyle = '#8bd1ff'; ctx.shadowColor = '#8bd1ff'; ctx.shadowBlur = 16; ctx.beginPath(); ctx.arc(ax, ay, 20, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0;
        ctx.fillStyle = '#10213a'; ctx.font = '900 13px ui-rounded, system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('OZ', ax, ay);
      } else { drawAvatar(ctx, img, ax, ay, 20, '#ffd34d'); }

      // ball
      if (shot) {
        const sh = shot; const r0 = Math.min(w, h) * 0.04; let bx: number; let by: number; let r: number;
        if (sh.stage === 'fly') {
          const t = sh.t; const arc = h * (0.2 + 0.18 * (sh.fy - sh.ty) / h);
          bx = lerp(sh.fx, sh.tx, t); by = lerp(sh.fy, sh.ty, t) - Math.sin(Math.PI * t) * arc; r = lerp(r0, r0 * 0.6, t);
        } else if (sh.stage === 'drop') { bx = sh.tx + (g.hoopX - sh.tx) * Math.min(1, sh.st * 4); by = g.rimY + sh.st * h * 0.35; r = r0 * 0.6; }
        else { bx = sh.bx; by = sh.by; r = r0 * 0.6; }
        drawBall(ctx, bx, by, r, time * 9);
      } else if (canShoot) {
        const r0 = Math.min(w, h) * 0.04; drawBall(ctx, ax + 16, ay - 18 + Math.sin(time * 6) * 2, r0, 0);
      }
      // rim front (over the ball)
      ctx.strokeStyle = '#ff5a1f'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.ellipse(g.hoopX, g.rimY, g.rimR, g.rimR * 0.28, 0, 0, Math.PI); ctx.stroke();

      // aim guide + power meter while dragging
      if (drag) {
        const dx = drag.x - drag.x0; const dy = drag.y - drag.y0; const p = clamp(Math.hypot(dx, dy) / (h * 0.45), 0, 1.2);
        const { powTol, angTol } = tols(s);
        const need = Math.atan2(g.hoopX - ax, ay + 22 - g.rimY); const ang = dy < 0 ? Math.atan2(dx, -dy) : need;
        const pe = p - s.power; const ae = ang - need;
        const tx = g.hoopX + clamp(ae * 140, -g.rimR * 2.6, g.rimR * 2.6);
        const arrive = g.hoopAt(time + 0.75 + s.power * 0.35);
        const good = lv.guide === 2 && Math.abs(pe) <= powTol && Math.abs(tx - arrive) <= angTol * 140;
        const ty = g.rimY + clamp(-pe * 160, -g.rimR * 2.2, g.rimR * 1.6);
        const arc = h * (0.2 + 0.18 * (ay - ty) / h);
        ctx.fillStyle = good ? '#7dffa8' : 'rgba(255,255,255,.8)';
        if (good) { ctx.shadowColor = '#7dffa8'; ctx.shadowBlur = 10; }
        const dots = lv.guide === 2 ? 18 : lv.guide === 1 ? 7 : 0;
        for (let k = 1; k <= dots; k++) { const t = k / 18; const x = lerp(ax, tx, t); const y = lerp(ay, ty, t) - Math.sin(Math.PI * t) * arc; ctx.beginPath(); ctx.arc(x, y, 4.2 - t * 1.6, 0, Math.PI * 2); ctx.fill(); }
        ctx.shadowBlur = 0;
        ctx.strokeStyle = good ? '#7dffa8' : 'rgba(255,255,255,.7)'; ctx.lineWidth = 3;
        if (lv.guide === 2) { ctx.beginPath(); ctx.arc(tx, ty, 9, 0, Math.PI * 2); ctx.stroke(); }
        const mh = h * 0.4; const mx = w - 24; const my = h * 0.38;
        ctx.fillStyle = 'rgba(0,0,0,.4)'; ctx.fillRect(mx - 8, my, 16, mh);
        const zLo = clamp(s.power - powTol, 0, 1); const zHi = clamp(s.power + powTol, 0, 1);
        if (lv.guide >= 1) ctx.fillStyle = 'rgba(125,255,168,.35)'; if (lv.guide >= 1) ctx.fillRect(mx - 8, my + mh * (1 - zHi), 16, mh * (zHi - zLo));
        ctx.fillStyle = good ? '#7dffa8' : p > zHi ? '#ff6b6b' : '#ffd34d';
        ctx.fillRect(mx - 8, my + mh * (1 - Math.min(1, p)), 16, Math.max(3, mh * Math.min(1, p)) * 0 + 4);
        ctx.fillRect(mx - 4, my + mh * (1 - Math.min(1, p)), 8, mh * Math.min(1, p));
      }

      parts.draw(ctx); pops.draw(ctx);
      if (flash > 0) { ctx.fillStyle = `rgba(255,80,120,${flash * 0.18})`; ctx.fillRect(0, 0, w, h); }
      ctx.restore();
    });

    return () => {
      stop(); timers.forEach((t) => clearTimeout(t)); timers = [];
      canvas.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      window.removeEventListener('resize', onResize);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, runId]);

  const start = () => { setResult(null); setCleared(false); setBanner(''); setHud({ you: 0, ai: 0, score: 0, time: SHOOTOUT_SECS, streak: 0, made: 0, left: mode === 'levels' ? LEVELS[level - 1].shots : 0 }); setRunId((r) => r + 1); setPhase('playing'); };

  const letterRow = (n: number) => WORD.split('').map((c, i) => <i key={i} className={i < n ? 'on' : ''}>{c}</i>);

  const hudNode = mode === 'levels'
    ? <><span className="hud-chip">Lvl {level}</span><span className="hud-chip">🏀 {hud.made}/{LEVELS[level - 1].need}</span><span className="hud-chip">Shots {hud.left}</span></>
    : mode === 'horse'
    ? <><span className="hoops-letters"><b>You</b>{letterRow(hud.you)}</span><span className="hoops-letters ai"><b>Ozone</b>{letterRow(hud.ai)}</span></>
    : <><span className="hud-chip">⏱ {hud.time}s</span><span className="hud-chip">🏀 {hud.score}</span>{hud.streak >= 3 && <span className="hud-chip warn">🔥 x2</span>}</>;

  const controls = phase !== 'playing'
    ? <div className="hoops-ctrl"><div className="hoops-modes">
        <button className={mode === 'levels' ? 'on' : ''} onClick={() => { setMode('levels'); sfx.tap(); }}>Levels</button>
        <button className={mode === 'horse' ? 'on' : ''} onClick={() => { setMode('horse'); sfx.tap(); }}>HORSE vs Ozone</button>
        <button className={mode === 'shootout' ? 'on' : ''} onClick={() => { setMode('shootout'); sfx.tap(); }}>60s Shootout</button>
      </div>
      {mode === 'levels' && <div className="hoops-spots">{LEVELS.map((L, i) => <button key={i} disabled={i + 1 > maxLevel} className={i + 1 === level ? 'on' : ''} onClick={() => { setLevel(i + 1); sfx.tap(); }}>{i + 1 > maxLevel ? '🔒' : ''}{i + 1}{L.move ? ' ↔' : ''}</button>)}</div>}</div>
    : mode === 'horse' && canPick
      ? <div className="hoops-spots">{SPOTS.map((s) => <button key={s.id} className={s.id === spotId ? 'on' : ''} onClick={() => chooseSpot(s.id)}>{s.name}</button>)}</div>
      : undefined;

  return (
    <GameShell
      theme="hoops" eyebrow={`OZONE COURT / ${character.name.toUpperCase()}`} title="Ozone Hoops"
      mode={phase === 'playing' ? (mode === 'levels' ? `LEVEL ${level}` : mode === 'horse' ? 'HORSE' : 'SHOOTOUT') : undefined}
      icon={<Dribbble size={20} />} phase={phase} best={mode === 'shootout' ? best : 0} result={result}
      howTo={mode === 'levels'
        ? `Level ${level} of ${LEVELS.length}: make ${LEVELS[level - 1].need} of ${LEVELS[level - 1].shots}.${LEVELS[level - 1].move ? ' The hoop moves, so lead it.' : ''} Drag up to aim, let go to shoot. Levels start easy and the aim guide fades as you climb.`
        : mode === 'horse'
        ? 'Drag up from anywhere to aim. The dotted arc turns green when it\'s going in, then let go. Make your called shot and Ozone has to match it or take a letter. First to spell HORSE loses.'
        : 'Drag up to aim (green arc = bucket), let go to shoot. 2s and 3s, +1 for a swish, and 3 in a row puts you on fire for double points. 60 seconds.'}
      hud={hudNode} controls={controls}
      onStart={start} onRestart={start} onClose={onClose}
      startLabel={mode === 'levels' ? `Play level ${level}` : mode === 'horse' ? 'Play HORSE' : 'Start shootout'}
      againLabel={mode === 'levels' ? (cleared ? `Play level ${level}` : 'Retry level') : 'Play again'}
      footnote={mode === 'levels' ? `Clear level ${level} for ${levelSparks(level)} sparks.` : mode === 'horse' ? 'Win HORSE for up to 170 sparks.' : 'Shootout pays 3 sparks a point.'}
    >
      <canvas ref={canvasRef} className="arcade-canvas hoops-canvas" />
      {phase === 'playing' && banner && <div className="hoops-banner" key={banner}>{banner}</div>}
    </GameShell>
  );
}
