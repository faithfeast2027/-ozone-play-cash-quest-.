import { useCallback, useEffect, useRef, useState } from 'react';
import { Swords, Trophy, Timer, ChevronLeft, ChevronRight, Shield, Hand, Footprints, Star, Zap, Crown } from 'lucide-react';
import { creditSparks, fetchWallet, fetchWalkHistory, getOrCreatePlayerId } from '@/lib/supabase';
import type { Character } from '@/components/SparkRunGame';
import GameShell, { type Phase, type RunResult } from '@/components/GameShell';
import { Particles, Popups, Shake, startLoop, clamp, prefersReducedMotion, ROUNDED, roundRect } from '@/lib/juice';
import { sfx, haptic } from '@/lib/sfx';
import { reportGameResult } from '@/lib/progress';
import { ROSTER, fighterById, skeleton, drawFighter, drawOrb, drawPortrait, mixPose, ease, P, FULL_H, shade, type FighterDef, type FighterId, type Pose, type Skel } from '@/lib/brawlFighters';
import '@/brawl.css';
const IOS_LITE = typeof navigator !== 'undefined' && (/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)); // iPhone/iPad: lighter drawing so Safari doesn't run out of memory

/**
 * Block Brawl: an original 2D street-fighting game (canvas only, code-drawn art, no assets).
 * Full-body jointed fighters; hits are tested against the same skeleton that is drawn.
 * Tap = punch (chains jab > cross > uppercut), swipe up / forward = kick, hold = block.
 * Rewards are PLAY sparks only (never cashable) through the arcade path, reason 'street_brawl'.
 *
 * PUBLIC FLAG: while false, only the admin sees the home card (play-test). Flip to true to open it to everyone.
 */
export const BRAWL_PUBLIC = true;

type Props = { character: Character; onClose: () => void; onWalletUpdate?: () => void };
type Diff = 'easy' | 'normal' | 'hard';
type Arena = 'strip' | 'court';
type FState = 'idle' | 'walk' | 'jab' | 'cross' | 'upper' | 'kick' | 'block' | 'special' | 'ultra' | 'hit' | 'down' | 'ko' | 'win';
type Fighter = {
  def: FighterDef; x: number; f: number; hp: number; maxHp: number; meter: number; state: FState; t: number; hitDone: number;
  stun: number; vx: number; flash: number; specCd: number; buffered: { a: Act; t: number } | null; power: number; shield: number; shieldHits: number;
  pow: number; spd: number; boss: boolean; scale: number; ultraHits: number; finisher: boolean; wins: number; downs: number;
};
type Act = 'punch' | 'kick' | 'special' | 'ultra';
type Proj = { x: number; y: number; vx: number; owner: number; dmg: number; r: number; kind: 'orb' | 'wave'; life: number; big: boolean; hit: boolean };
type Crowd = { x: number; s: number; c: string; ph: number; row: number };

const BEST_KEY = 'street_brawl_best';
const BOSS_KEY = 'street_brawl_boss_';
const REASON = 'street_brawl';
const REWARD_CAP = 150; // must match the server cap for 'street_brawl'
const ROUND_T = 60;
const ARENA_HALF = 330; // world units either side of center
const MIN_GAP = 52;
const DIFF: Record<Diff, { react: number; block: number; aggro: number; dmg: number; label: string }> = {
  easy: { react: 0.55, block: 0.12, aggro: 0.45, dmg: 0.8, label: 'Easy' },
  normal: { react: 0.36, block: 0.32, aggro: 0.62, dmg: 1, label: 'Normal' },
  hard: { react: 0.22, block: 0.5, aggro: 0.78, dmg: 1.12, label: 'Hard' },
};
// attack frames: dur, active window, damage, reach type
const ATK: Record<'jab' | 'cross' | 'upper' | 'kick', { dur: number; a0: number; a1: number; dmg: number; heavy: boolean; push: number }> = {
  jab: { dur: 0.26, a0: 0.07, a1: 0.15, dmg: 5, heavy: false, push: 26 },
  cross: { dur: 0.3, a0: 0.09, a1: 0.17, dmg: 7, heavy: false, push: 34 },
  upper: { dur: 0.42, a0: 0.15, a1: 0.25, dmg: 10, heavy: true, push: 60 },
  kick: { dur: 0.44, a0: 0.16, a1: 0.27, dmg: 9, heavy: false, push: 48 },
};

function mulberry32(a: number) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function fitLite(canvas: HTMLCanvasElement) {
  const dpr = Math.min(window.devicePixelRatio || 1, IOS_LITE ? 1 : 1.5);
  const w = Math.max(1, canvas.clientWidth), h = Math.max(1, canvas.clientHeight);
  const bw = Math.round(w * dpr), bh = Math.round(h * dpr);
  if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; }
  const ctx = canvas.getContext('2d')!; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}
const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
/** Boss of the Block: same boss for everyone each day (seeded by date). */
export function bossOfTheDay(exclude?: string) {
  const k = todayKey(); let seed = 0; for (const ch of k) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const r = mulberry32(seed); const pool = ROSTER.filter((f) => f.id !== exclude);
  return pool[Math.floor(r() * pool.length)];
}

function newFighter(def: FighterDef, x: number, f: number, boss = false, diffDmg = 1): Fighter {
  const maxHp = Math.round(def.hp * (boss ? 1.5 : 1));
  return { def, x, f, hp: maxHp, maxHp, meter: 0, state: 'idle', t: 0, hitDone: 0, stun: 0, vx: 0, flash: 0, specCd: 1.5, buffered: null, power: 0, shield: 0, shieldHits: 0, pow: def.power * (boss ? 1.22 : 1) * diffDmg, spd: def.speed * (boss ? 1.08 : 1), boss, scale: boss ? 1.12 : 1, ultraHits: 0, finisher: false, wins: 0, downs: 0 };
}

// ----------------------------------------------------------------- pose per state
function poseOf(F: Fighter, time: number): Pose {
  const t = F.t;
  const bob = prefersReducedMotion() ? 0 : Math.sin(time * 6 + F.x * 0.01) * 2;
  const idle = { ...P.idle, dy: bob };
  const seq = (frames: Array<[number, Pose]>) => {
    for (let i = 0; i < frames.length - 1; i++) {
      const [t0, a] = frames[i]; const [t1, b] = frames[i + 1];
      if (t <= t1) return mixPose(a, b, ease((t - t0) / Math.max(0.0001, t1 - t0)));
    }
    return frames[frames.length - 1][1];
  };
  switch (F.state) {
    case 'walk': {
      const ph = time * 11 * F.spd; const s = Math.sin(ph);
      return { ...idle, hF: 0.34 + s * 0.38, kF: 0.4 + Math.max(0, -s) * 0.6, hB: -0.3 - s * 0.38, kB: 0.3 + Math.max(0, s) * 0.6, dy: Math.abs(Math.cos(ph)) * -3 };
    }
    case 'jab': return seq([[0, idle], [ATK.jab.a0, P.jab], [ATK.jab.a1, P.jab], [ATK.jab.dur, idle]]);
    case 'cross': return seq([[0, idle], [ATK.cross.a0, P.cross], [ATK.cross.a1, P.cross], [ATK.cross.dur, idle]]);
    case 'upper': return seq([[0, idle], [0.09, P.upperWind], [ATK.upper.a0, P.upper], [ATK.upper.a1, P.upper], [ATK.upper.dur, idle]]);
    case 'kick': return seq([[0, idle], [0.1, P.kickWind], [ATK.kick.a0, P.kick], [ATK.kick.a1, P.kick], [ATK.kick.dur, idle]]);
    case 'block': return P.block;
    case 'hit': return seq([[0, P.hit], [0.12, P.hit], [0.3, idle]]);
    case 'down': return seq([[0, P.hit], [0.3, P.down], [0.95, P.down], [1.35, idle]]);
    case 'ko': return seq([[0, P.hit], [0.5, P.down]]);
    case 'win': { const w = { ...P.win, dy: prefersReducedMotion() ? 0 : -Math.abs(Math.sin(time * 5)) * 8 }; return seq([[0, idle], [0.35, w], [99, w]]); }
    case 'special': case 'ultra': return specialPose(F);
    default: return idle;
  }
}
function specDur(F: Fighter) { const u = F.state === 'ultra'; switch (F.def.special.kind) { case 'orb': return u ? 1.25 : 0.55; case 'dash': return u ? 1.35 : 0.6; case 'wave': return u ? 1.2 : 0.7; case 'spin': return u ? 1.3 : 0.65; } }
function specialPose(F: Fighter): Pose {
  const t = F.t; const k = F.def.special.kind; const u = F.state === 'ultra';
  if (k === 'orb') { const cyc = u ? (t % 0.4) / 0.4 : t / 0.55; return cyc < 0.35 ? mixPose(P.idle, P.upperWind, ease(cyc / 0.35)) : mixPose(P.upperWind, P.push, ease((cyc - 0.35) / 0.2)); }
  if (k === 'dash') { const cyc = u ? (t % 0.45) / 0.45 : t / 0.6; const run = Math.sin(t * 28); return cyc < 0.2 ? mixPose(P.idle, P.dash, ease(cyc / 0.2)) : { ...P.dash, hF: 0.9 + run * 0.5, hB: -0.7 - run * 0.5 }; }
  if (k === 'wave') { const cyc = u ? (t % 0.4) / 0.4 : t / 0.7; return cyc < 0.5 ? mixPose(P.idle, P.stompUp, ease(cyc / 0.5)) : mixPose(P.stompUp, P.stomp, ease((cyc - 0.5) / 0.2)); }
  // spin kick
  return t < 0.12 ? mixPose(P.idle, P.kickWind, ease(t / 0.12)) : { ...P.kick, dy: -14 - Math.sin(t * 12) * 6 };
}
const busy = (s: FState) => s !== 'idle' && s !== 'walk' && s !== 'block';
const attacking = (s: FState) => s === 'jab' || s === 'cross' || s === 'upper' || s === 'kick' || s === 'special' || s === 'ultra';

export default function StreetBrawl({ character, onClose, onWalletUpdate }: Props) {
  const [phase, setPhase] = useState<Phase>('ready');
  const [picking, setPicking] = useState(false);
  const [pick, setPick] = useState<FighterId>('ozone');
  const [arena, setArena] = useState<Arena>('strip');
  const [diff, setDiff] = useState<Diff>('normal');
  const [boss, setBoss] = useState(false);
  const [walk, setWalk] = useState<{ steps: number; charge: number } | null>(null);
  const [hud, setHud] = useState({ round: 1, me: 0, cpu: 0, time: ROUND_T });
  const [mode, setMode] = useState('BLOCK BRAWL');
  const [orbReady, setOrbReady] = useState(true);
  const [ultraReady, setUltraReady] = useState(false);
  const [finReady, setFinReady] = useState(false);
  const [result, setResult] = useState<RunResult | null>(null);
  const [runId, setRunId] = useState(0);
  const [best, setBest] = useState(() => parseInt(localStorage.getItem(BEST_KEY) || '0', 10) || 0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  // free the canvas memory right away when the game closes (iPhone Safari is strict about canvas memory)
  const lastCanvas = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => () => { const c = lastCanvas.current; if (c) { c.width = 0; c.height = 0; } }, []);
  const playerIdRef = useRef(getOrCreatePlayerId());
  const input = useRef({ left: false, right: false, block: false, padBlock: false, holdBlock: false, queue: [] as Act[], orb: false });
  const touch = useRef<{ x: number; y: number; t: number; id: number; moved: boolean; timer: number | null } | null>(null);
  const matchCfg = useRef({ pick, arena, diff, boss });
  const bossDef = bossOfTheDay(pick);
  const bossBeaten = localStorage.getItem(BOSS_KEY + todayKey()) === '1';

  // walking pre-charges Ultra: today's banked steps (completed walks), read-only
  useEffect(() => {
    let alive = true;
    fetchWalkHistory(20).then((list) => {
      if (!alive) return; const day = todayKey();
      const steps = list.filter((s) => { const d = new Date(s.ended_at || s.started_at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` === day; }).reduce((a, s) => a + (s.steps || 0), 0);
      setWalk({ steps, charge: Math.min(50, Math.floor(steps / 200)) }); // 200 steps = +1%, max 50% (10,000 steps)
    }).catch(() => { if (alive) setWalk({ steps: 0, charge: 0 }); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const map: Record<string, Act> = { j: 'punch', J: 'punch', k: 'kick', K: 'kick', u: 'special', U: 'special', i: 'ultra', I: 'ultra' };
    const down = (e: KeyboardEvent) => {
      if (['ArrowLeft', 'a', 'A'].includes(e.key)) { e.preventDefault(); input.current.left = true; }
      if (['ArrowRight', 'd', 'D'].includes(e.key)) { e.preventDefault(); input.current.right = true; }
      if (['l', 'L', 'ArrowDown', 's', 'S'].includes(e.key)) { e.preventDefault(); input.current.block = true; }
      if (map[e.key] && !e.repeat) input.current.queue.push(map[e.key]);
      if ((e.key === 'o' || e.key === 'O') && !e.repeat) input.current.orb = true;
    };
    const up = (e: KeyboardEvent) => {
      if (['ArrowLeft', 'a', 'A'].includes(e.key)) input.current.left = false;
      if (['ArrowRight', 'd', 'D'].includes(e.key)) input.current.right = false;
      if (['l', 'L', 'ArrowDown', 's', 'S'].includes(e.key)) input.current.block = false;
    };
    window.addEventListener('keydown', down); window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  }, []);

  // ---------------------------------------------------------------- the match loop
  useEffect(() => {
    const canvas = canvasRef.current; if (!canvas) return;
    const playing = phase === 'playing' && !picking;
    const cfg = matchCfg.current;
    const reduced = prefersReducedMotion();
    const parts = new Particles(); const pops = new Popups(); const shake = new Shake();
    const D = DIFF[cfg.diff];
    const pDef = fighterById(cfg.pick);
    const cDef = cfg.boss ? bossOfTheDay(cfg.pick) : (() => { const pool = ROSTER.filter((f) => f.id !== cfg.pick); return pool[Math.floor(Math.random() * pool.length)]; })();
    const me = newFighter(pDef, -120, 1);
    const cpu = newFighter(cDef, 120, -1, cfg.boss, cfg.boss ? 1.1 : D.dmg);
    const startCharge = walk?.charge ?? 0;
    me.meter = startCharge;
    const FF = [me, cpu];
    const projs: Proj[] = [];
    const rnd = mulberry32((Date.now() ^ (runId * 7919)) >>> 0);
    const crowd: Crowd[] = [];
    const palette = ['#2c2440', '#3a2a3a', '#25304a', '#3b2f26', '#2f3a33', '#402435'];
    for (let i = 0; i < 70; i++) crowd.push({ x: -ARENA_HALF - 160 + rnd() * (ARENA_HALF * 2 + 320), s: 0.8 + rnd() * 0.35, c: palette[Math.floor(rnd() * palette.length)], ph: rnd() * 6, row: i < 46 ? 0 : 1 });
    crowd.sort((a, b) => a.row - b.row);

    let time = 0; let round = 1; let roundT = ROUND_T; let stage: 'intro' | 'fight' | 'ko' | 'over' = 'intro'; let stageT = 0;
    let hitstop = 0; let slow = 0; let hype = 0; let combo = 0; let comboT = 0; let maxCombo = 0; let hits = 0; let perfectRounds = 0;
    let orbUsed = false; let banner = ''; let bannerT = 0; let bannerColor = '#fff'; let darken = 0; let ended = false; let lastSec = ROUND_T;
    const ai = { t: 0.5, move: 0, block: false };
    let camX = 0; let lastUltra = false; let lastFin = false;
    let W = 360, H = 560;
    const setBanner = (s: string, c = '#ffffff', d = 1.1) => { banner = s; bannerT = d; bannerColor = c; };
    setUltraReady(false); setFinReady(false); setOrbReady(true);

    const resetRound = () => {
      me.x = -120; cpu.x = 120; me.f = 1; cpu.f = -1; me.hp = me.maxHp; cpu.hp = cpu.maxHp; projs.length = 0;
      FF.forEach((F) => { F.state = 'idle'; F.t = 0; F.stun = 0; F.vx = 0; F.buffered = null; F.specCd = 1.2; F.power = 0; F.shield = 0; F.downs = 0; });
      roundT = ROUND_T; lastSec = ROUND_T; stage = 'intro'; stageT = 0; combo = 0;
      setHud({ round, me: me.wins, cpu: cpu.wins, time: ROUND_T });
    };

    const scaleK = () => Math.min((H * 0.5) / FULL_H, (W * 0.6) / FULL_H);
    const groundY = () => H * 0.86;
    const toS = (v: { x: number; y: number }) => { const k = scaleK(); return { x: W / 2 + (v.x - camX) * k, y: groundY() + v.y * k }; };

    const setState = (F: Fighter, s: FState) => { F.state = s; F.t = 0; F.hitDone = 0; };
    const doAct = (F: Fighter, a: Act) => {
      const self = F === me;
      if (a === 'punch') {
        const next: FState = F.state === 'jab' ? 'cross' : F.state === 'cross' ? 'upper' : 'jab';
        setState(F, next); sfx.whoosh(); if (self) haptic(6); return true;
      }
      if (a === 'kick') { setState(F, 'kick'); sfx.whoosh(); if (self) haptic(8); return true; }
      if (a === 'special') {
        if (self && F.finisher) { F.finisher = false; hype = 0; setState(F, 'ultra'); F.ultraHits = 0; setBanner('BLOCK PARTY FINISHER!', '#ffd34d', 1.2); darken = 0.6; sfx.levelUp(); haptic([30, 30, 60]); return true; }
        if (F.specCd > 0) return false;
        F.specCd = 4.5; setState(F, 'special'); F.ultraHits = 0; sfx.shoot(); if (self) haptic(14);
        return true;
      }
      if (a === 'ultra') {
        if (F.meter < 100) return false;
        F.meter = 0; setState(F, 'ultra'); F.ultraHits = 0; setBanner(F.def.ultra.toUpperCase(), F.def.look.aura, 1.3); darken = 0.75; slow = reduced ? 0 : 0.35;
        sfx.levelUp(); haptic([30, 40, 80]); shake.add(6, 0.3); return true;
      }
      return false;
    };
    const tryAct = (F: Fighter, a: Act) => {
      if (F.stun > 0 || F.state === 'hit' || F.state === 'down' || F.state === 'ko' || F.state === 'win') { F.buffered = { a, t: 0.25 }; return; }
      if (a === 'punch' && (F.state === 'jab' || F.state === 'cross')) {
        const A = ATK[F.state]; if (F.t >= A.a1 - 0.02) { doAct(F, a); return; } F.buffered = { a, t: 0.3 }; return;
      }
      if (busy(F.state)) { F.buffered = { a, t: 0.25 }; return; }
      doAct(F, a);
    };

    const hurt = (F: Fighter) => {
      const top = F.state === 'down' || F.state === 'ko' ? -40 : -FULL_H * F.scale;
      return { x0: F.x - 26 * F.scale, x1: F.x + 26 * F.scale, y0: top, y1: 0 };
    };
    const land = (atk: Fighter, def: Fighter, dmg: number, opts: { heavy?: boolean; push?: number; at: { x: number; y: number }; unblockable?: boolean; label?: string }) => {
      if (def.state === 'ko' || def.state === 'down') return false;
      const blocking = def.state === 'block' && !opts.unblockable && Math.sign(atk.x - def.x) === def.f;
      let d = dmg * atk.pow * (atk.power > 0 ? 2 : 1);
      const S = toS(opts.at);
      if (def.shield > 0 && def.shieldHits > 0) {
        def.shieldHits--; if (def.shieldHits <= 0) def.shield = 0;
        parts.burst(S.x, S.y, '#8fe8ff', 18, 240); sfx.tick(); pops.add(S.x, S.y - 20, 'SHIELD', '#8fe8ff', 16); def.x -= def.f * 10; return true;
      }
      if (blocking) {
        d *= 0.15; def.hp = Math.max(1, def.hp - d); def.x -= def.f * (opts.push ?? 30) * 0.5; def.meter = Math.min(100, def.meter + 3); atk.meter = Math.min(100, atk.meter + 2);
        parts.burst(S.x, S.y, '#9fd8ff', 12, 200, { gravity: 0 }); sfx.tick(); haptic(def === me ? 10 : 4);
        hitstop = 0.04; return true;
      }
      def.hp = Math.max(0, def.hp - d); def.flash = 1; def.x -= def.f * (opts.push ?? 30);
      atk.meter = Math.min(100, atk.meter + 9); def.meter = Math.min(100, def.meter + 5);
      const heavy = !!opts.heavy;
      parts.burst(S.x, S.y, '#fff3b0', heavy ? 26 : 14, heavy ? 340 : 230, { gravity: 120, size: heavy ? 4 : 3 });
      parts.burst(S.x, S.y, atk.def.look.aura, heavy ? 14 : 6, 200, { gravity: 0, shape: 'spark' });
      pops.add(S.x, S.y - 26, opts.label ?? (heavy ? 'POW!' : d >= 7 ? 'BAM!' : 'POP'), heavy ? '#ffd34d' : '#ffffff', heavy ? 26 : 18);
      if (heavy) { sfx.hit(); shake.add(9, 0.3); hitstop = 0.11; } else { sfx.pop(); shake.add(4, 0.15); hitstop = 0.06; }
      haptic(def === me ? [20, 20, 30] : heavy ? 22 : 10);
      if (atk === me) {
        hits++; combo = comboT > 0 ? combo + 1 : 1; comboT = 1.1; maxCombo = Math.max(maxCombo, combo);
        hype = Math.min(100, hype + 3 + Math.min(combo, 6) * 1.5);
        if (combo >= 3) pops.add(S.x, S.y - 54, `${combo} HIT COMBO`, '#7cf0b0', 18);
        if (combo >= 3) sfx.combo(combo);
      }
      if (def.hp <= 0) {
        setState(def, 'ko'); def.stun = 99; setState(atk, 'win');
        stage = 'ko'; stageT = 0; slow = reduced ? 0 : 0.8; setBanner('K.O.!', '#ff5c5c', 1.8); shake.add(14, 0.5); sfx.hit(); haptic([40, 30, 80]);
        parts.burst(S.x, S.y, '#ffd34d', 40, 380, { gravity: 200, size: 4 });
        return true;
      }
      if (heavy) { setState(def, 'down'); def.stun = 1.35; def.downs++; }
      else { setState(def, 'hit'); def.stun = 0.3; }
      return true;
    };

    const attackPoint = (F: Fighter, sk: Skel) => (F.state === 'kick' || (F.state === 'special' || F.state === 'ultra') && F.def.special.kind === 'spin' ? sk.ftF : F.state === 'cross' ? sk.haB : sk.haF);
    const inBox = (p: { x: number; y: number }, b: ReturnType<typeof hurt>, pad = 10) => p.x > b.x0 - pad && p.x < b.x1 + pad && p.y > b.y0 - pad && p.y < b.y1 + pad;

    const updateFighter = (F: Fighter, O: Fighter, dt: number, ctl: { move: number; block: boolean }) => {
      F.t += dt; F.flash = Math.max(0, F.flash - dt * 5); F.specCd = Math.max(0, F.specCd - dt); F.power = Math.max(0, F.power - dt);
      if (F.shield > 0) { F.shield = Math.max(0, F.shield - dt); if (F.shield === 0) F.shieldHits = 0; }
      if (F.stun > 0 && F.state !== 'ko') F.stun -= dt;
      if (F.buffered) { F.buffered.t -= dt; if (F.buffered.t <= 0) F.buffered = null; }
      if (F.state === 'ko' || F.state === 'win') return;
      // face the opponent when free
      if (!busy(F.state)) F.f = O.x >= F.x ? 1 : -1;
      if (F.state === 'hit' && F.t > 0.3) setState(F, 'idle');
      if (F.state === 'down' && F.t > 1.35) { setState(F, 'idle'); F.stun = 0; }
      for (const key of ['jab', 'cross', 'upper', 'kick'] as const) if (F.state === key && F.t >= ATK[key].dur) setState(F, 'idle');
      if ((F.state === 'special' || F.state === 'ultra') && F.t >= specDur(F)) setState(F, 'idle');
      // buffered input
      if (F.buffered && !busy(F.state) && F.stun <= 0) { const a = F.buffered.a; F.buffered = null; doAct(F, a); }
      else if (F.buffered && F.buffered.a === 'punch' && (F.state === 'jab' || F.state === 'cross') && F.t >= ATK[F.state].a1 - 0.02) { F.buffered = null; doAct(F, 'punch'); }
      // movement / block
      if (!busy(F.state) && F.stun <= 0) {
        if (ctl.block) { if (F.state !== 'block') setState(F, 'block'); }
        else if (ctl.move !== 0) { if (F.state !== 'walk') setState(F, 'walk'); F.x += ctl.move * 150 * F.spd * dt; }
        else if (F.state !== 'idle') setState(F, 'idle');
      }
      // active hit windows (tested on the drawn skeleton)
      const sk = skeleton(poseOf(F, time), F.x, 0, F.f, F.scale);
      if (F.state === 'jab' || F.state === 'cross' || F.state === 'upper' || F.state === 'kick') {
        const A = ATK[F.state];
        if (F.t >= A.a0 && F.t <= A.a1 && !F.hitDone) {
          const p = attackPoint(F, sk);
          if (inBox(p, hurt(O), 8)) { F.hitDone = 1; land(F, O, A.dmg, { heavy: A.heavy, push: A.push, at: p }); }
        }
        if (F.t < A.a0) F.x += F.f * 40 * dt; // step in
      }
      if (F.state === 'special' || F.state === 'ultra') specialTick(F, O, sk, dt);
      F.x = clamp(F.x, -ARENA_HALF, ARENA_HALF);
    };

    const specialTick = (F: Fighter, O: Fighter, sk: Skel, dt: number) => {
      const u = F.state === 'ultra'; const kind = F.def.special.kind; const t = F.t;
      const dmg = u ? 7.5 : 12; const maxHits = u ? 4 : 1;
      if (kind === 'orb') {
        const cycle = u ? 0.4 : 9; const fireAt = u ? 0.22 : 0.3;
        const ci = Math.floor(t / cycle); const local = t - ci * cycle;
        if (local >= fireAt && F.hitDone <= ci && F.ultraHits < maxHits) {
          F.hitDone = ci + 1; F.ultraHits++;
          const h = sk.haF; projs.push({ x: h.x + F.f * 12, y: h.y, vx: F.f * (u ? 520 : 430), owner: F === me ? 0 : 1, dmg: u ? 7 : 11, r: u ? 18 : 14, kind: 'orb', life: 1.6, big: u, hit: false });
          sfx.shoot();
        }
      } else if (kind === 'wave') {
        const cycle = u ? 0.4 : 9; const fireAt = u ? 0.28 : 0.5;
        const ci = Math.floor(t / cycle); const local = t - ci * cycle;
        if (local >= fireAt && F.hitDone <= ci && F.ultraHits < (u ? 3 : 1)) {
          F.hitDone = ci + 1; F.ultraHits++;
          projs.push({ x: F.x + F.f * 30, y: -14, vx: F.f * (u ? 380 : 330), owner: F === me ? 0 : 1, dmg: u ? 9 : 12, r: 26, kind: 'wave', life: 1.4, big: u, hit: false });
          shake.add(u ? 8 : 5, 0.25); sfx.hit();
          const g = toS({ x: F.x, y: 0 }); parts.burst(g.x, g.y, F.def.look.aura, 16, 260, { gravity: 300 });
        }
      } else {
        // dash / spin: body travels forward and hits on contact
        const moving = kind === 'dash' ? t > 0.12 : t > 0.1;
        if (moving) F.x += F.f * (kind === 'dash' ? (u ? 380 : 470) : (u ? 220 : 260)) * dt;
        const every = u ? 0.28 : 9;
        const ci = Math.floor(t / every);
        const p = kind === 'spin' ? sk.ftF : { x: F.x + F.f * 26, y: -110 };
        if (moving && F.hitDone <= ci && F.ultraHits < maxHits && inBox(p, hurt(O), 14)) {
          F.hitDone = ci + 1; F.ultraHits++;
          const last = F.ultraHits >= maxHits;
          land(F, O, dmg, { heavy: last, push: last ? 70 : 20, at: p, label: u ? (last ? 'CROWNED!' : 'HIT!') : undefined });
          if (u && F.def.id === 'oziion' && !last) pops.add(toS(p).x, toS(p).y - 60, ['ONE', 'TWO', 'THREE'][Math.min(2, F.ultraHits - 1)], '#ffd34d', 22);
        }
      }
    };

    const updateProjs = (dt: number) => {
      for (const pr of projs) {
        pr.x += pr.vx * dt; pr.life -= dt;
        const tgt = FF[1 - pr.owner]; const src = FF[pr.owner];
        if (!pr.hit && inBox(pr, hurt(tgt), pr.r * 0.7)) {
          pr.hit = true; pr.life = 0;
          land(src, tgt, pr.dmg, { heavy: pr.big || pr.kind === 'wave', push: pr.kind === 'wave' ? 50 : 36, at: { x: pr.x, y: pr.y }, label: pr.kind === 'wave' ? 'BOOM!' : 'ZAP!' });
        }
      }
      for (let i = projs.length - 1; i >= 0; i--) if (projs[i].life <= 0 || Math.abs(projs[i].x) > ARENA_HALF + 200) projs.splice(i, 1);
    };

    const cpuThink = (dt: number) => {
      const ctl = { move: ai.move, block: ai.block };
      if (stage !== 'fight' || cpu.state === 'ko' || me.state === 'ko') return { move: 0, block: false };
      ai.t -= dt;
      const dist = Math.abs(me.x - cpu.x); const toward = Math.sign(me.x - cpu.x) || 1;
      const threat = attacking(me.state) && dist < 150 && me.t < 0.2;
      const projThreat = projs.some((p) => p.owner === 0 && Math.abs(p.x - cpu.x) < 200 && Math.sign(cpu.x - p.x) === Math.sign(p.vx));
      if ((threat || projThreat) && ai.block === false && rnd() < (cfg.boss ? 0.6 : D.block) * dt * 8) { ai.block = true; ai.t = 0.35 + rnd() * 0.3; ai.move = 0; }
      if (ai.t <= 0) {
        const aggro = cfg.boss ? 0.85 : D.aggro;
        ai.block = false; ai.t = (cfg.boss ? 0.18 : D.react) * (0.6 + rnd() * 0.8);
        if (cpu.meter >= 100 && dist < 260 && rnd() < 0.7) { tryAct(cpu, 'ultra'); return ctl; }
        if (cpu.specCd <= 0 && dist > 140 && dist < 320 && rnd() < 0.35) { tryAct(cpu, 'special'); return ctl; }
        if (dist > 95) { ai.move = rnd() < aggro ? toward : rnd() < 0.3 ? -toward : 0; }
        else {
          ai.move = rnd() < 0.15 ? -toward : 0;
          if (rnd() < aggro) {
            const r = rnd();
            if (r < 0.55) { tryAct(cpu, 'punch'); if (rnd() < aggro) cpu.buffered = { a: 'punch', t: 0.35 }; }
            else if (r < 0.85) tryAct(cpu, 'kick');
            else if (cpu.specCd <= 0) tryAct(cpu, 'special');
          } else if (rnd() < 0.4) { ai.block = true; ai.t = 0.3 + rnd() * 0.3; }
        }
      }
      return { move: ai.move, block: ai.block };
    };

    const finish = () => {
      if (ended) return; ended = true;
      const won = me.wins > cpu.wins;
      const score = Math.max(0, hits * 10 + me.wins * 200 + (won ? 500 : 0) + perfectRounds * 300 + maxCombo * 25 + (cfg.boss && won ? 400 : 0));
      const prevBest = parseInt(localStorage.getItem(BEST_KEY) || '0', 10) || 0;
      const isBest = score > prevBest; if (isBest) { localStorage.setItem(BEST_KEY, String(score)); setBest(score); }
      const bossBonus = cfg.boss && won ? 30 : 0;
      if (cfg.boss && won) localStorage.setItem(BOSS_KEY + todayKey(), '1');
      const want = Math.min(REWARD_CAP, (won ? 50 : 10) + me.wins * 20 + perfectRounds * 15 + Math.min(30, Math.floor(hits / 2)) + bossBonus);
      const rep = reportGameResult('brawl', score, won);
      const base: RunResult = {
        score, best: Math.max(score, prevBest), isBest, xp: rep.xpGained, sparks: want, level: rep.level, leveledUp: rep.leveledUp, win: won,
        headline: won ? (cfg.boss ? `You beat the Boss of the Block!` : 'You run the block!') : `${cpu.def.name} took it`,
        sub: `${me.wins}-${cpu.wins} rounds · ${hits} hits · best combo ${maxCombo}${perfectRounds ? ` · ${perfectRounds} perfect` : ''} · vs ${cpu.def.name}${cfg.boss ? ' (boss)' : ` (${D.label})`}`,
      };
      if (want > 0) {
        creditSparks(playerIdRef.current, want, REASON, cfg.pick)
          .then(() => { fetchWallet(playerIdRef.current).then(() => onWalletUpdate?.()); })
          .catch((e: unknown) => {
            const msg = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? 'Sparks were not saved.');
            setResult((r) => (r ? { ...r, sparks: 0, sub: `${r.sub} · sparks not saved: ${msg}` } : r));
          });
      }
      if (won) sfx.win(); else sfx.over();
      setResult(base); setPhase('over');
    };

    // ---------------------------------------------------------------- drawing
    const drawArena = (ctx: CanvasRenderingContext2D, w: number, h: number, k: number) => {
      const gy = groundY();
      const sky = ctx.createLinearGradient(0, 0, 0, gy);
      if (cfg.arena === 'strip') { sky.addColorStop(0, '#070818'); sky.addColorStop(0.6, '#1b1240'); sky.addColorStop(1, '#3a1a4a'); }
      else { sky.addColorStop(0, '#050a16'); sky.addColorStop(0.65, '#10223a'); sky.addColorStop(1, '#1e3348'); }
      ctx.fillStyle = sky; ctx.fillRect(0, 0, w, h);
      // moon + stars
      ctx.fillStyle = 'rgba(255,255,255,.75)';
      for (let i = 0; i < 26; i++) { const sx = ((i * 97.3 + 13) % 1) * w + ((i * 53) % w); const sy = ((i * 37) % 100) / 100 * gy * 0.45; ctx.globalAlpha = 0.3 + ((i * 7) % 10) / 14; ctx.fillRect(sx % w, sy, 1.6, 1.6); }
      ctx.globalAlpha = 1;
      const mx = w * 0.82 - camX * k * 0.05; ctx.fillStyle = '#fff6d6'; ctx.beginPath(); ctx.arc(mx, gy * 0.16, 16, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255,246,214,.12)'; ctx.beginPath(); ctx.arc(mx, gy * 0.16, 34, 0, Math.PI * 2); ctx.fill();
      // Georgia pines (parallax)
      const pine = (px: number, base: number, ph: number, col: string) => { ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(px, base - ph); ctx.lineTo(px - ph * 0.22, base - ph * 0.45); ctx.lineTo(px - ph * 0.12, base - ph * 0.45); ctx.lineTo(px - ph * 0.3, base); ctx.lineTo(px + ph * 0.3, base); ctx.lineTo(px + ph * 0.12, base - ph * 0.45); ctx.lineTo(px + ph * 0.22, base - ph * 0.45); ctx.closePath(); ctx.fill(); };
      for (let i = -6; i < 16; i++) { const px = i * 46 - (camX * k * 0.15) % 46 + ((i * 17) % 11); pine(px, gy * 0.62, 60 + ((i * 29) % 30), cfg.arena === 'strip' ? '#0d0b22' : '#08131f'); }
      const midShift = -camX * k * 0.45;
      if (cfg.arena === 'strip') {
        // strip-mall storefronts
        const top = gy * 0.42, bot = gy * 0.72; const sw = 120 * k;
        const signs = [['MARKET', '#ff5c8a'], ['WINGS', '#ffd34d'], ['BARBER', '#5feaff'], ['OZONE PLAY', '#b9f17b'], ['LAUNDRY', '#b98cff'], ['YOUR BIZ HERE', '#ff9b5c'], ['GROCERY', '#7cf0b0']];
        ctx.fillStyle = '#17122c'; ctx.fillRect(0, top, w, bot - top);
        for (let i = -2; i < 9; i++) {
          const sx = w / 2 + midShift + (i - 3) * sw; if (sx + sw < 0 || sx > w) continue;
          const [label, col] = signs[((i % 7) + 7) % 7];
          ctx.fillStyle = '#1f1838'; ctx.fillRect(sx + 3, top + 4, sw - 6, bot - top - 4);
          const win = ctx.createLinearGradient(0, top + 26 * k, 0, bot); win.addColorStop(0, shade(col, -0.55)); win.addColorStop(1, '#120e22');
          ctx.fillStyle = win; ctx.fillRect(sx + 10, top + 28 * k, sw - 20, bot - top - 30 * k);
          ctx.save(); ctx.shadowColor = col; ctx.shadowBlur = reduced ? 0 : 12; ctx.fillStyle = col; ctx.font = `900 ${Math.round(12 * k)}px ${ROUNDED}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          const flick = reduced ? 1 : (Math.sin(time * 9 + i * 3) > -0.95 ? 1 : 0.4); ctx.globalAlpha = flick; ctx.fillText(label, sx + sw / 2, top + 15 * k); ctx.restore();
        }
        ctx.fillStyle = '#0c0a1a'; ctx.fillRect(0, top - 6, w, 8);
      } else {
        // chain-link fence + court lights
        const top = gy * 0.38;
        ctx.strokeStyle = 'rgba(150,180,210,.18)'; ctx.lineWidth = 1;
        for (let x = (midShift % 14) - 14; x < w + 14; x += 14) { ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x + 30, gy * 0.74); ctx.moveTo(x + 30, top); ctx.lineTo(x, gy * 0.74); ctx.stroke(); }
        ctx.fillStyle = '#26384c'; for (let x = (midShift % 90) - 90; x < w + 90; x += 90) ctx.fillRect(x, top - 4, 4, gy * 0.74 - top + 4);
        ctx.fillRect(0, top - 4, w, 3);
      }
      // street lights
      for (let i = -2; i < 5; i++) {
        const lx = w / 2 + midShift * 1.2 + i * 210 * k; if (lx < -60 || lx > w + 60) continue;
        ctx.fillStyle = '#222838'; ctx.fillRect(lx - 2, gy * 0.3, 4, gy * 0.5);
        ctx.fillStyle = '#ffe9a8'; ctx.beginPath(); ctx.ellipse(lx + 10, gy * 0.3, 10, 4, 0, 0, Math.PI * 2); ctx.fill();
        const cone = ctx.createRadialGradient(lx + 10, gy * 0.3, 2, lx + 10, gy * 0.9, gy * 0.6); cone.addColorStop(0, 'rgba(255,233,168,.22)'); cone.addColorStop(1, 'rgba(255,233,168,0)');
        ctx.fillStyle = cone; ctx.beginPath(); ctx.moveTo(lx + 10, gy * 0.3); ctx.lineTo(lx - 70, gy); ctx.lineTo(lx + 90, gy); ctx.closePath(); ctx.fill();
      }
      // back crowd
      drawCrowd(ctx, 0, k);
      // ground
      const gr = ctx.createLinearGradient(0, gy - 30 * k, 0, h);
      if (cfg.arena === 'strip') { gr.addColorStop(0, '#2a2733'); gr.addColorStop(1, '#141219'); } else { gr.addColorStop(0, '#2c4a5e'); gr.addColorStop(1, '#16283a'); }
      ctx.fillStyle = gr; ctx.fillRect(0, gy - 34 * k, w, h - gy + 34 * k);
      // floor markings
      ctx.save();
      if (cfg.arena === 'strip') {
        ctx.strokeStyle = 'rgba(255,240,180,.55)'; ctx.lineWidth = 3 * k;
        for (let i = -6; i < 7; i++) { const x = toS({ x: i * 110, y: 0 }).x; ctx.beginPath(); ctx.moveTo(x, gy - 30 * k); ctx.lineTo(x - 30 * k, h); ctx.stroke(); }
        // puddle reflection
        ctx.globalAlpha = 0.18; ctx.fillStyle = '#ff5c8a'; ctx.beginPath(); ctx.ellipse(toS({ x: -60, y: 0 }).x, gy + 12 * k, 70 * k, 6 * k, 0, 0, Math.PI * 2); ctx.fill();
      } else {
        ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 2.5 * k;
        const c = toS({ x: 0, y: 0 }); ctx.beginPath(); ctx.ellipse(c.x, gy - 6 * k, 90 * k, 16 * k, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(c.x, gy - 34 * k); ctx.lineTo(c.x, h); ctx.stroke();
        const l = toS({ x: -ARENA_HALF - 20, y: 0 }); const r = toS({ x: ARENA_HALF + 20, y: 0 });
        ctx.beginPath(); ctx.moveTo(l.x, gy - 30 * k); ctx.lineTo(l.x - 20 * k, h); ctx.moveTo(r.x, gy - 30 * k); ctx.lineTo(r.x + 20 * k, h); ctx.stroke();
      }
      ctx.restore();
      // props: cones + trash can at arena edges
      const prop = (wx: number, kind: 'cone' | 'can') => {
        const p = toS({ x: wx, y: 0 });
        if (kind === 'cone') { ctx.fillStyle = '#ff7a2a'; ctx.beginPath(); ctx.moveTo(p.x, p.y - 30 * k); ctx.lineTo(p.x - 11 * k, p.y); ctx.lineTo(p.x + 11 * k, p.y); ctx.closePath(); ctx.fill(); ctx.fillStyle = '#fff'; ctx.fillRect(p.x - 6 * k, p.y - 17 * k, 12 * k, 4 * k); ctx.fillStyle = '#222'; ctx.fillRect(p.x - 14 * k, p.y - 2 * k, 28 * k, 3 * k); }
        else { ctx.fillStyle = '#7b8496'; roundRect(ctx, p.x - 15 * k, p.y - 44 * k, 30 * k, 44 * k, 4 * k); ctx.fill(); ctx.fillStyle = '#5b6274'; for (let i = -1; i <= 1; i++) ctx.fillRect(p.x + i * 8 * k - 1.5 * k, p.y - 40 * k, 3 * k, 38 * k); ctx.fillStyle = '#9aa3b6'; ctx.fillRect(p.x - 17 * k, p.y - 48 * k, 34 * k, 6 * k); }
      };
      prop(-ARENA_HALF - 50, 'can'); prop(ARENA_HALF + 40, 'cone'); prop(ARENA_HALF + 75, 'cone');
    };
    const drawCrowd = (ctx: CanvasRenderingContext2D, row: number, k: number) => {
      const gy = groundY();
      const jump = (c: Crowd) => (reduced ? 0 : Math.max(0, Math.sin(time * (5 + hype / 25) + c.ph)) * (4 + hype / 10));
      for (const c of crowd) {
        if (c.row !== row) continue;
        const p = toS({ x: c.x, y: 0 });
        const baseY = row === 0 ? gy - 36 * k : h0() ;
        const s = c.s * k * (row === 0 ? 0.85 : 0.95);
        const y = baseY - jump(c) * s;
        ctx.fillStyle = row === 0 ? c.c : '#07060c';
        roundRect(ctx, p.x - 13 * s, y - 52 * s, 26 * s, 52 * s, 10 * s); ctx.fill();
        ctx.beginPath(); ctx.arc(p.x, y - 62 * s, 10 * s, 0, Math.PI * 2); ctx.fill();
        if (hype > 40 && Math.sin(c.ph * 3) > 0) { ctx.lineCap = 'round'; ctx.strokeStyle = ctx.fillStyle as string; ctx.lineWidth = 6 * s; ctx.beginPath(); ctx.moveTo(p.x + 9 * s, y - 46 * s); ctx.lineTo(p.x + 16 * s, y - 74 * s - jump(c) * s); ctx.stroke(); }
        if (row === 0 && Math.sin(c.ph * 7) > 0.85) { ctx.fillStyle = 'rgba(255,255,255,.7)'; ctx.fillRect(p.x - 2 * s, y - 80 * s, 4 * s, 6 * s); } // phone lights
      }
    };
    const h0 = () => H + 20;

    const drawBar = (ctx: CanvasRenderingContext2D, x: number, y: number, bw: number, bh: number, v: number, right: boolean, c1: string, c2: string) => {
      ctx.fillStyle = 'rgba(0,0,0,.55)'; roundRect(ctx, x - 2, y - 2, bw + 4, bh + 4, 5); ctx.fill();
      const fw = bw * clamp(v, 0, 1); const gx = ctx.createLinearGradient(x, 0, x + bw, 0); gx.addColorStop(0, c1); gx.addColorStop(1, c2);
      ctx.fillStyle = gx; roundRect(ctx, right ? x + bw - fw : x, y, Math.max(0.1, fw), bh, 3); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.25)'; ctx.fillRect(right ? x + bw - fw : x, y, fw, bh * 0.35);
    };
    const drawHud = (ctx: CanvasRenderingContext2D, w: number) => {
      const pad = 10, bw = (w - pad * 2 - 64) / 2, bh = 13, y = 12;
      ctx.save();
      drawBar(ctx, pad, y, bw, bh, me.hp / me.maxHp, true, '#ff5c5c', '#ffd34d');
      drawBar(ctx, w - pad - bw, y, bw, bh, cpu.hp / cpu.maxHp, false, '#ffd34d', '#ff5c5c');
      ctx.font = `900 11px ${ROUNDED}`; ctx.textBaseline = 'top'; ctx.fillStyle = '#fff';
      ctx.textAlign = 'left'; ctx.fillText(hudName(me.def.name), pad, y + bh + 5);
      ctx.textAlign = 'right'; ctx.fillText((cpu.boss ? 'BOSS ' : '') + hudName(cpu.def.name), w - pad, y + bh + 5);
      // round pips
      for (let i = 0; i < 2; i++) { ctx.fillStyle = i < me.wins ? '#ffd34d' : 'rgba(255,255,255,.2)'; ctx.beginPath(); ctx.arc(pad + bw - 6 - i * 13, y + bh + 11, 4.5, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = i < cpu.wins ? '#ffd34d' : 'rgba(255,255,255,.2)'; ctx.beginPath(); ctx.arc(w - pad - bw + 6 + i * 13, y + bh + 11, 4.5, 0, Math.PI * 2); ctx.fill(); }
      // timer
      ctx.fillStyle = 'rgba(0,0,0,.6)'; roundRect(ctx, w / 2 - 26, y - 4, 52, 38, 9); ctx.fill(); ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = roundT < 10 ? '#ff5c5c' : '#ffd34d'; ctx.font = `900 22px ${ROUNDED}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(Math.ceil(roundT)), w / 2, y + 15);
      ctx.fillStyle = '#ff3b5c'; roundRect(ctx, w / 2 - 30, y + 36, 60, 14, 4); ctx.fill(); ctx.fillStyle = '#fff'; ctx.font = `900 9px ${ROUNDED}`; ctx.fillText(`ROUND ${round}`, w / 2, y + 43.5);
      // ultra meters
      const my = y + bh + 26, mw = bw * 0.75;
      drawBar(ctx, pad, my, mw, 6, me.meter / 100, false, '#3aa0ff', me.meter >= 100 ? '#ffffff' : '#5feaff');
      drawBar(ctx, w - pad - mw, my, mw, 6, cpu.meter / 100, true, cpu.meter >= 100 ? '#ffffff' : '#5feaff', '#3aa0ff');
      ctx.font = `800 8px ${ROUNDED}`; ctx.textBaseline = 'top'; ctx.fillStyle = me.meter >= 100 ? '#ffffff' : '#9fd8ff';
      ctx.textAlign = 'left'; ctx.fillText(me.meter >= 100 ? 'ULTRA READY' : 'ULTRA', pad, my + 9);
      ctx.textAlign = 'right'; ctx.fillStyle = '#9fd8ff'; ctx.fillText('ULTRA', w - pad, my + 9);
      // crowd hype (player)
      const hx = pad, hy = my + 22, hw = mw;
      drawBar(ctx, hx, hy, hw, 5, hype / 100, false, '#ff5cb0', hype >= 100 ? '#ffffff' : '#ffd34d');
      ctx.fillStyle = hype >= 100 ? '#ffd34d' : '#ffb3d6'; ctx.textAlign = 'left'; ctx.fillText(hype >= 100 ? 'HYPE MAX: FINISHER READY (★)' : 'CROWD HYPE', hx, hy + 8);
      // arena tag
      ctx.font = `900 9px ${ROUNDED}`; ctx.textAlign = 'center'; ctx.fillStyle = 'rgba(0,0,0,.5)'; roundRect(ctx, w / 2 - 62, y + 56, 124, 16, 5); ctx.fill();
      ctx.fillStyle = '#ff7a7a'; ctx.fillText(`LIVE · ${cfg.arena === 'strip' ? 'CENTERVILLE STRIP' : 'PARK COURT'}`, w / 2, y + 60);
      ctx.restore();
    };

    if (playing) resetRound();
    lastCanvas.current = canvas;
    let stg = fitLite(canvas);
    const stop = startLoop((rawDt) => {
      stg = fitLite(canvas); const { ctx, w, h } = stg; W = w; H = h;
      time += rawDt;
      let dt = rawDt;
      if (hitstop > 0) { hitstop -= rawDt; dt = 0; }
      if (slow > 0) { slow -= rawDt; dt *= 0.35; }
      darken = Math.max(0, darken - rawDt * 0.9); bannerT = Math.max(0, bannerT - rawDt);
      comboT = Math.max(0, comboT - rawDt); if (comboT === 0) combo = 0;
      hype = Math.max(0, hype - rawDt * (hype >= 100 ? 0 : 2.5));
      if (hype >= 100 && !me.finisher) { me.finisher = true; setBanner('CROWD IS HYPED!', '#ff5cb0', 1); sfx.combo(9); }

      if (playing) {
        stageT += rawDt;
        if (stage === 'intro') {
          if (stageT < 0.05) setBanner(`ROUND ${round}`, '#ffd34d', 1.1);
          if (stageT > 1.1 && banner.startsWith('ROUND')) { setBanner('FIGHT!', '#ff5c5c', 0.8); sfx.start(); haptic(20); }
          if (stageT > 1.7) { stage = 'fight'; stageT = 0; }
        }
        const fighting = stage === 'fight';
        // player input
        const inp = input.current;
        const myCtl = { move: fighting ? (inp.left ? -1 : 0) + (inp.right ? 1 : 0) : 0, block: fighting && (inp.block || inp.padBlock || inp.holdBlock) };
        if (fighting) { while (inp.queue.length) tryAct(me, inp.queue.shift()!); } else inp.queue.length = 0;
        if (inp.orb) {
          inp.orb = false;
          if (fighting && !orbUsed) {
            orbUsed = true; setOrbReady(false);
            const roll = rnd(); const S = toS({ x: me.x, y: -120 });
            if (roll < 0.34) { me.power = 5; setBanner('ORB: 2X DAMAGE!', '#ff9b5c', 1); }
            else if (roll < 0.67) { me.shield = 6; me.shieldHits = 3; setBanner('ORB: SHIELD UP!', '#8fe8ff', 1); }
            else { me.hp = Math.min(me.maxHp, me.hp + 25); setBanner('ORB: +25 HEALTH!', '#7cf0b0', 1); }
            parts.burst(S.x, S.y, '#8fe8ff', 30, 300, { gravity: 0 }); sfx.claim(); haptic([15, 20, 15]);
          }
        }
        const cpuCtl = cpuThink(dt);
        updateFighter(me, cpu, dt, myCtl); updateFighter(cpu, me, dt, cpuCtl);
        // body separation
        const gap = cpu.x - me.x; if (Math.abs(gap) < MIN_GAP && me.state !== 'ko' && cpu.state !== 'ko') { const push = (MIN_GAP - Math.abs(gap)) / 2 * (Math.sign(gap) || 1); me.x -= push; cpu.x += push; }
        me.x = clamp(me.x, -ARENA_HALF, ARENA_HALF); cpu.x = clamp(cpu.x, -ARENA_HALF, ARENA_HALF);
        updateProjs(dt);
        if (fighting) {
          roundT = Math.max(0, roundT - dt);
          const sec = Math.ceil(roundT); if (sec !== lastSec) { lastSec = sec; setHud({ round, me: me.wins, cpu: cpu.wins, time: sec }); if (sec <= 5 && sec > 0) sfx.tick(); }
          if (roundT <= 0) {
            stage = 'ko'; stageT = 0;
            const mine = me.hp / me.maxHp >= cpu.hp / cpu.maxHp;
            const winF = mine ? me : cpu; const loseF = mine ? cpu : me;
            setState(winF, 'win'); setState(loseF, 'hit'); loseF.stun = 99; setBanner('TIME!', '#ffd34d', 1.6); sfx.over();
          }
        }
        if (stage === 'ko' && stageT > 2.3) {
          const meWon = me.state === 'win';
          if (meWon) { me.wins++; if (me.hp >= me.maxHp) perfectRounds++; } else cpu.wins++;
          if (me.hp >= me.maxHp && meWon) setBanner('PERFECT!', '#7cf0b0', 1.2);
          if (me.wins >= 2 || cpu.wins >= 2) { stage = 'over'; setHud({ round, me: me.wins, cpu: cpu.wins, time: 0 }); window.setTimeout(finish, 400); }
          else { round++; resetRound(); }
        }
        const ur = me.meter >= 100 && fighting; if (ur !== lastUltra) { lastUltra = ur; setUltraReady(ur); if (ur) { sfx.claim(); haptic(20); } }
        if (me.finisher !== lastFin) { lastFin = me.finisher; setFinReady(me.finisher); }
      }
      parts.update(rawDt); pops.update(rawDt); shake.update(rawDt);

      // camera follows the midpoint
      const k = scaleK();
      const target = clamp((me.x + cpu.x) / 2, -ARENA_HALF + W / (2 * k) - 60, ARENA_HALF - W / (2 * k) + 60);
      camX += (target - camX) * Math.min(1, rawDt * 6);
      if (!playing) camX = Math.sin(time * 0.3) * 20;

      ctx.save(); shake.apply(ctx);
      drawArena(ctx, w, h, k);
      // fighters (attacker on top)
      const order = attacking(cpu.state) ? [me, cpu] : [cpu, me];
      if (playing || phase === 'over') {
        for (const F of order) {
          const sk = skeleton(poseOf(F, time), F.x, 0, F.state === 'special' && F.def.special.kind === 'spin' && Math.sin(F.t * 22) < -0.2 ? -F.f : F.f, F.scale);
          drawFighter(ctx, F.def, sk, toS, k * F.scale, { t: time, flash: F.flash, aura: F.state === 'ultra' ? 1 : F.boss ? 0.55 : F === me && me.finisher ? 0.6 : 0, shield: F.shield, power: F.power, holdOrb: !busy(F.state) });
          if (F.state === 'ko' || (F.state === 'down' && F.t < 1.0)) {
            const hd = toS(sk.head);
            for (let i = 0; i < 4; i++) { const a = time * 4 + (i * Math.PI) / 2; drawStar(ctx, hd.x + Math.cos(a) * 26 * k, hd.y - 16 * k + Math.sin(a) * 8 * k, 6 * k, '#ffd34d'); }
          }
        }
      } else {
        // attract: two idle fighters
        const a = skeleton({ ...P.idle, dy: Math.sin(time * 6) * 2 }, -110, 0, 1); const b = skeleton({ ...P.idle, dy: Math.sin(time * 6 + 1) * 2 }, 110, 0, -1);
        drawFighter(ctx, fighterById(cfg.pick), a, toS, k, { t: time, holdOrb: true }); drawFighter(ctx, bossOfTheDay(cfg.pick), b, toS, k, { t: time });
      }
      // projectiles
      for (const pr of projs) {
        const S = toS(pr);
        if (pr.kind === 'orb') { drawOrb(ctx, S.x, S.y, pr.r * k, time); parts.trail(S.x, S.y, '#62d8ff', 3); }
        else { ctx.save(); ctx.globalCompositeOperation = 'lighter'; const col = FF[pr.owner].def.look.aura; for (let i = 0; i < 3; i++) { ctx.strokeStyle = col; ctx.globalAlpha = 0.6 - i * 0.18; ctx.lineWidth = (5 - i) * k; ctx.beginPath(); ctx.ellipse(S.x - Math.sign(pr.vx) * i * 14 * k, S.y + 8 * k, (16 + i * 8) * k, (30 + i * 10) * k, 0, Math.PI * 0.5 + (pr.vx > 0 ? -Math.PI : 0), Math.PI * 1.5 + (pr.vx > 0 ? -Math.PI : 0)); ctx.stroke(); } ctx.restore(); }
      }
      drawCrowd(ctx, 1, k);
      parts.draw(ctx); pops.draw(ctx);
      if (darken > 0) { ctx.fillStyle = `rgba(0,0,0,${darken * 0.45})`; ctx.fillRect(0, 0, w, h); }
      if (playing || phase === 'over') drawHud(ctx, w);
      if (bannerT > 0 && banner) {
        const a = Math.min(1, bannerT / 0.25); const sc = 1 + Math.max(0, bannerT - 0.9) * 0.5;
        ctx.save(); ctx.globalAlpha = a; ctx.translate(w / 2, h * 0.42); ctx.scale(sc, sc);
        const fs = Math.round(Math.min(w * (banner.length > 14 ? 0.075 : 0.13), 54));
        ctx.font = `900 ${fs}px ${ROUNDED}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.lineWidth = 7; ctx.strokeStyle = 'rgba(10,5,20,.85)'; ctx.strokeText(banner, 0, 0); ctx.fillStyle = bannerColor; ctx.fillText(banner, 0, 0);
        ctx.restore();
      }
      ctx.restore();
      // results screen: draw a few frames, then pause the arena so phones stay snappy and the buttons respond
      if (phase === 'over' && time > 0.6) return false;
      return true;
    });
    return () => { stop(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, runId, picking]);

  // ---------------------------------------------------------------- touch: tap = punch, swipe up/forward = kick, hold = block
  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    const t = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId, moved: false, timer: null as number | null };
    t.timer = window.setTimeout(() => { if (touch.current === t && !t.moved) { input.current.holdBlock = true; haptic(6); } }, 230);
    touch.current = t;
  };
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const t = touch.current; if (!t || t.id !== e.pointerId) return;
    if (Math.hypot(e.clientX - t.x, e.clientY - t.y) > 14) t.moved = true;
  };
  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const t = touch.current; if (!t || t.id !== e.pointerId) return;
    if (t.timer) window.clearTimeout(t.timer);
    touch.current = null;
    if (input.current.holdBlock) { input.current.holdBlock = false; return; }
    const dx = e.clientX - t.x, dy = e.clientY - t.y;
    if (dy < -30 && Math.abs(dy) > Math.abs(dx) * 0.8) input.current.queue.push('kick');
    else if (Math.abs(dx) > 40) input.current.queue.push('kick');
    else input.current.queue.push('punch');
  };
  const onPointerCancel = () => { const t = touch.current; if (t?.timer) window.clearTimeout(t.timer); touch.current = null; input.current.holdBlock = false; };
  const hold = useCallback((k: 'left' | 'right' | 'padBlock', v: boolean) => { input.current[k] = v; }, []);
  const press = (a: Act) => (e: React.PointerEvent) => { e.preventDefault(); input.current.queue.push(a); };

  const beginPick = () => { setResult(null); setPicking(true); setPhase('playing'); };
  const fight = () => {
    matchCfg.current = { pick, arena, diff, boss };
    input.current = { left: false, right: false, block: false, padBlock: false, holdBlock: false, queue: [], orb: false };
    setMode(boss ? 'BOSS OF THE BLOCK' : 'FIGHT'); setHud({ round: 1, me: 0, cpu: 0, time: ROUND_T });
    setPicking(false); setRunId((r) => r + 1); setPhase('playing'); sfx.start(); haptic(20);
  };

  const pad = (label: string, icon: React.ReactNode, onDown: (e: React.PointerEvent) => void, onUp?: () => void, cls = '') => (
    <button className={`arcade-pad brawl-pad ${cls}`} onContextMenu={(e) => e.preventDefault()} onPointerDown={onDown} onPointerUp={onUp} onPointerLeave={onUp} onPointerCancel={onUp} aria-label={label}>{icon}</button>
  );

  return (
    <GameShell
      theme="brawl" eyebrow={`STREET FIGHT / ${character.name.toUpperCase()}`} title="Block Brawl" mode={phase === 'playing' && !picking ? mode : undefined}
      icon={<Swords size={20} />} phase={phase} best={best} result={result}
      howTo="Tap to punch (tap fast for a 3-hit combo), swipe up or forward to kick, hold to block. Land hits to charge your Ultra; walking today pre-charges it. Tap the orb once per fight for a power-up. Best of 3 rounds."
      onStart={beginPick} onRestart={beginPick} onClose={onClose} againLabel="Fight again" startLabel="Pick fighter"
      hud={<>
        <span className="hud-chip"><Trophy size={14} /> {hud.me}-{hud.cpu}</span>
        <span className="hud-chip"><Swords size={14} /> R{hud.round}</span>
        <span className="hud-chip"><Timer size={14} /> {hud.time}s</span>
      </>}
      controls={phase === 'playing' && !picking ? <div className="brawl-controls">
        <div className="brawl-move">
          {pad('Move left', <ChevronLeft size={22} />, (e) => { e.preventDefault(); hold('left', true); }, () => hold('left', false))}
          {pad('Move right', <ChevronRight size={22} />, (e) => { e.preventDefault(); hold('right', true); }, () => hold('right', false))}
        </div>
        <div className="brawl-atk">
          {pad('Block (hold)', <Shield size={19} />, (e) => { e.preventDefault(); hold('padBlock', true); }, () => hold('padBlock', false))}
          {pad('Punch', <Hand size={20} />, press('punch'), undefined, 'primary')}
          {pad('Kick', <Footprints size={20} />, press('kick'), undefined, 'primary')}
          {pad(finReady ? 'Finisher' : 'Special', finReady ? <Crown size={19} /> : <Star size={19} />, press('special'), undefined, finReady ? 'brawl-fin' : '')}
        </div>
      </div> : undefined}
      footnote="Tap = punch · swipe = kick · hold = block · keys: A/D move, J punch, K kick, L block, U special, I ultra, O orb · play sparks only"
    >
      <canvas ref={canvasRef} className="arcade-canvas" onContextMenu={(e) => e.preventDefault()} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel} />
      {phase === 'playing' && !picking && <>
        <button className={`brawl-orb ${orbReady ? '' : 'used'}`} disabled={!orbReady} onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); input.current.orb = true; }} aria-label="Use orb power-up"><span /></button>
        <button className={`brawl-ultra ${ultraReady ? 'ready' : ''}`} disabled={!ultraReady} onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); input.current.queue.push('ultra'); }} aria-label="Ultra"><Zap size={16} /> ULTRA</button>
      </>}
      {picking && (
        <div className="brawl-select">
          <h3>Pick your fighter</h3>
          <div className="brawl-roster">
            {ROSTER.map((f) => (
              <button key={f.id} className={`brawl-card ${pick === f.id ? 'on' : ''}`} style={{ ['--aura' as string]: f.look.aura }} onClick={() => { setPick(f.id); sfx.tap(); haptic(6); }}>
                <Portrait def={f} />
                <b>{f.name}</b><small>{f.style}</small>
                <em>★ {f.special.name}</em>
              </button>
            ))}
          </div>
          <p className="brawl-pick-blurb">{fighterById(pick).tag} Ultra: <b>{fighterById(pick).ultra}</b></p>
          <div className="brawl-row">
            <span>Arena</span>
            <button className={arena === 'strip' ? 'on' : ''} onClick={() => setArena('strip')}>Centerville Strip</button>
            <button className={arena === 'court' ? 'on' : ''} onClick={() => setArena('court')}>Park Court</button>
          </div>
          <div className="brawl-row">
            <span>CPU</span>
            {(['easy', 'normal', 'hard'] as Diff[]).map((d) => <button key={d} className={!boss && diff === d ? 'on' : ''} onClick={() => { setDiff(d); setBoss(false); }}>{DIFF[d].label}</button>)}
          </div>
          <button className={`brawl-boss ${boss ? 'on' : ''}`} onClick={() => setBoss((b) => !b)}>
            <Crown size={15} /> Boss of the Block today: <b>{bossDef.name}</b> {bossBeaten ? '· beaten ✓' : '· +30 bonus sparks'}
          </button>
          <p className="brawl-walk">{walk == null ? 'Checking today\'s walk…' : walk.charge > 0 ? `Walk charge: Ultra starts at ${walk.charge}% (${walk.steps.toLocaleString()} steps today)` : 'Tip: walk today to pre-charge your Ultra (200 steps = +1%)'}</p>
          <button className="arcade-cta brawl-go" onClick={fight}><Swords size={18} /> FIGHT</button>
        </div>
      )}
    </GameShell>
  );
}

function Portrait({ def }: { def: FighterDef }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const c = ref.current; if (!c) return;
    let t = 0; const reduced = prefersReducedMotion();
    drawPortrait(c, def, 0);
    if (reduced) return;
    return startLoop((dt) => { t += dt; drawPortrait(c, def, t); });
  }, [def]);
  return <canvas ref={ref} className="brawl-portrait" />;
}

const hudName = (n: string) => (n === 'OZiiON' ? n : n.toUpperCase());

function drawStar(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, c: string) {
  ctx.fillStyle = c; ctx.beginPath();
  for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5; const rr = i % 2 ? r * 0.45 : r; ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
  ctx.closePath(); ctx.fill();
}
