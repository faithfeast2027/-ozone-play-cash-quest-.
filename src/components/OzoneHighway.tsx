import { useCallback, useEffect, useRef, useState } from 'react';
import { CarFront, Sparkles, Route, Flame, ChevronLeft, ChevronRight, Gauge } from 'lucide-react';
import { creditSparks, fetchWallet, getOrCreatePlayerId } from '@/lib/supabase';
import type { Character } from '@/components/SparkRunGame';
import GameShell, { type Phase, type RunResult } from '@/components/GameShell';
import { Shake, startLoop, loadImage, drawAvatar, roundRect, clamp, lerp, prefersReducedMotion, ROUNDED } from '@/lib/juice';
import { sfx, haptic } from '@/lib/sfx';
import { reportGameResult } from '@/lib/progress';
import '@/highway.css';
const IOS_LITE = typeof navigator !== 'undefined' && (/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)); // iPhone/iPad: lighter drawing so Safari doesn't run out of memory

/**
 * Ozone Highway: an endless neon night-traffic racer on GA-124 / Centerville Hwy. Original art, all drawn in code, no assets.
 * Top-down view. Swipe or tap left/right to change lanes, weave past traffic, chain near misses for combos,
 * fill the nitro meter and hold NITRO to blast. Speed keeps climbing. One crash ends the run. Survive 60 s to make it home.
 *
 * PUBLIC FLAG: while false, only the admin sees the home card (play-test). Flip to true to open it to everyone.
 */
export const HIGHWAY_PUBLIC = true;

type Props = { character: Character; onClose: () => void; onWalletUpdate?: () => void };

type VKind = 'sedan' | 'hatch' | 'pickup' | 'truck' | 'bus';
type Veh = { k: VKind; lane: number; x: number; y: number; len: number; wid: number; color: string; passed: boolean; shift: number; shiftT: number; blink: number; target: number };
type Spark = { x: number; y: number; taken: boolean; t: number };

const BEST_KEY = 'ozone_highway_best';
const REASON = 'ozone_highway';
const REWARD_CAP = 150; // must match the server cap for 'ozone_highway'
const COOLDOWN_MS = 21000; // server allows one reward per reason every 20 s
const LANES = 4;
const LANE_W = 3.4;
const ROAD_W = LANES * LANE_W;
const CAR_W = 1.8; const CAR_LEN = 4.0;
const TRAFFIC_V = 9; // all traffic moves at the same speed, so gaps never close up into walls
const V0 = 16; const VMAX = 31; const RAMP_T = 50; // player cruise speed ramps over 50 s
const NITRO_V = 11;
const RUN_CAP = 60; // survive this long = made it home
const AHEAD = 70; // spawn distance ahead of the player
const CAR_COLORS = ['#ff3b5c', '#ffb02e', '#7cf06a', '#b46bff', '#f4f2ff', '#29d3ff', '#ff7ae0', '#ffe16b'];
const SIGNS = ['OZONE PLAY', 'WINGS', 'MARKET', 'BARBER', 'TACOS', 'LAUNDRY', 'GAS', 'PHONES'];
let lastCreditAt = 0; // module-level: survives closing/reopening the game in the same session

const laneX = (l: number) => -ROAD_W / 2 + LANE_W * (l + 0.5);
const DIMS: Record<VKind, [number, number]> = { sedan: [1.9, 4.3], hatch: [1.8, 3.7], pickup: [2.0, 5.0], truck: [2.3, 7.4], bus: [2.4, 9.2] };

export default function OzoneHighway({ character, onClose, onWalletUpdate }: Props) {
  const [phase, setPhase] = useState<Phase>('ready');
  const [hud, setHud] = useState({ dist: 0, sparks: 0, nitro: 30, mph: 48 });
  const [mode, setMode] = useState('CRUISE');
  const [result, setResult] = useState<RunResult | null>(null);
  const [runId, setRunId] = useState(0);
  const [best, setBest] = useState(() => parseInt(localStorage.getItem(BEST_KEY) || '0', 10) || 0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastCanvas = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => () => { const c = lastCanvas.current; if (c) { c.width = 0; c.height = 0; } }, []);
  const phaseRef = useRef<Phase>('ready'); phaseRef.current = phase;
  const playerIdRef = useRef(getOrCreatePlayerId());
  const input = useRef({ steer: 0, nitroKey: false, nitroPad: false });
  const touch = useRef<{ x: number; y: number; t: number; moved: boolean } | null>(null);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (phaseRef.current !== 'playing') return;
      if (['ArrowLeft', 'a', 'A'].includes(e.key)) { e.preventDefault(); if (!e.repeat) input.current.steer -= 1; }
      else if (['ArrowRight', 'd', 'D'].includes(e.key)) { e.preventDefault(); if (!e.repeat) input.current.steer += 1; }
      else if (['ArrowUp', 'w', 'W', ' ', 'n', 'N'].includes(e.key)) { e.preventDefault(); input.current.nitroKey = true; }
    };
    const up = (e: KeyboardEvent) => { if (['ArrowUp', 'w', 'W', ' ', 'n', 'N'].includes(e.key)) input.current.nitroKey = false; };
    window.addEventListener('keydown', down); window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current; if (!canvas) return;
    const img = loadImage(character.image);
    const reduced = prefersReducedMotion();
    const shake = new Shake();
    type WP = { x: number; y: number; vx: number; vy: number; life: number; max: number; c: string; r: number };
    const parts: WP[] = [];
    const pops: Array<{ x: number; y: number; text: string; color: string; size: number; life: number }> = [];
    const playing = phase === 'playing';
    const traffic: Veh[] = [];
    const sparks: Spark[] = [];

    const me = { lane: 1, x: laneX(1), y: 0, v: V0, tilt: 0 };
    let t = 0; let time = 0; let dist = 0; let nitro = 0.3; let nitroOn = false;
    let near = 0; let combo = 0; let comboT = 0; let maxCombo = 0; let bonus = 0; let got = 0;
    let nextRowAt = 26; let ended = false; let crashT = 0; let finishWhy = ''; let hudT = 0;

    const spawnVeh = (lane: number, y: number) => {
      const r = Math.random();
      const k: VKind = r < 0.42 ? 'sedan' : r < 0.64 ? 'hatch' : r < 0.8 ? 'pickup' : r < 0.93 ? 'truck' : 'bus';
      const [wid, len] = DIMS[k];
      traffic.push({ k, lane, x: laneX(lane), y, len, wid, color: CAR_COLORS[Math.floor(Math.random() * CAR_COLORS.length)], passed: false, shift: 0, shiftT: 0, blink: 0, target: lane });
    };
    const laneBusy = (lane: number, y: number, pad: number) => traffic.some((v) => (v.lane === lane || v.target === lane) && Math.abs(v.y - y) < v.len / 2 + pad);
    const freeLanesAt = (y: number, pad: number) => { const f: number[] = []; for (let l = 0; l < LANES; l++) if (!laneBusy(l, y, pad)) f.push(l); return f; };

    const spawnRow = () => {
      const y = me.y + AHEAD;
      const free = freeLanesAt(y, 7);
      if (free.length <= 1) return; // keep at least one lane open in every stretch
      const hard = clamp(t / RAMP_T, 0, 1);
      const want = Math.min(free.length - 1, 1 + (Math.random() < 0.35 + hard * 0.45 ? 1 : 0) + (hard > 0.6 && Math.random() < 0.3 ? 1 : 0));
      const pick = [...free].sort(() => Math.random() - 0.5).slice(0, want);
      for (const l of pick) spawnVeh(l, y + (Math.random() - 0.5) * 3);
      // sparks in an open lane
      const open = free.filter((l) => !pick.includes(l));
      if (open.length && Math.random() < 0.6) { const l = open[Math.floor(Math.random() * open.length)]; for (let i = 0; i < 3; i++) sparks.push({ x: laneX(l), y: y - 4 + i * 2.6, taken: false, t: Math.random() * 6 }); }
    };

    const finish = (why: string) => {
      if (ended) return; ended = true;
      const d = Math.round(dist);
      const madeIt = why === 'home';
      const score = d + bonus;
      const prevBest = parseInt(localStorage.getItem(BEST_KEY) || '0', 10) || 0;
      const isBest = score > prevBest;
      if (isBest) { localStorage.setItem(BEST_KEY, String(score)); setBest(score); }
      const want = Math.min(REWARD_CAP, got + near * 2 + Math.floor(d / 50) + (madeIt ? 20 : 0));
      const rep = reportGameResult('highway', score, madeIt || isBest);
      const headline = madeIt ? 'Made it home!' : isBest ? 'New highway record!' : 'Wrecked!';
      const base: RunResult = {
        score, best: Math.max(score, prevBest), isBest, xp: rep.xpGained, sparks: want, level: rep.level, leveledUp: rep.leveledUp, win: madeIt,
        headline, sub: `${d} m · ${near} near miss${near === 1 ? '' : 'es'} · best combo x${maxCombo} · ${got} sparks`,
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
        if (wait > 0) setTimeout(send, wait); else send(); // back-to-back short runs: wait out the server's 20 s cooldown instead of failing
      }
      if (madeIt || isBest) sfx.win(); else sfx.over();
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

    if (playing) { for (let i = 0; i < 3; i++) { me.y = -AHEAD + 30 + i * 16; spawnRow(); } me.y = 0; input.current.steer = 0; }

    const popAt = (x: number, y: number, text: string, color: string, size: number) => { pops.push({ x, y, text, color, size, life: 0.9 }); if (pops.length > 16) pops.shift(); };
    const burst = (x: number, y: number, n: number, colors: string[], spd: number) => {
      const c = reduced ? Math.ceil(n / 3) : IOS_LITE ? Math.ceil(n / 2) : n;
      for (let i = 0; i < c; i++) { const a = Math.random() * Math.PI * 2, s = spd * (0.4 + Math.random()); parts.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0.6, max: 0.6, c: colors[i % colors.length], r: 0.12 + Math.random() * 0.18 }); }
      if (parts.length > 200) parts.splice(0, parts.length - 200);
    };

    const stop = startLoop((rawDt) => {
      const { ctx, w, h } = fit();
      time += rawDt;
      const slow = crashT > 0 ? 0.25 : 1;
      const dt = rawDt * slow;

      // ---------- simulation ----------
      if (playing && !ended) {
        if (crashT > 0) { crashT -= rawDt; if (crashT <= 0) finish(finishWhy); }
        else {
          t += dt;
          // steering (queued taps / swipes / keys)
          const s = input.current.steer;
          if (s !== 0) { input.current.steer = 0; const nl = clamp(me.lane + Math.sign(s), 0, LANES - 1); if (nl !== me.lane) { me.lane = nl; sfx.whoosh(); haptic(8); } }
          const tx = laneX(me.lane);
          const dx = tx - me.x;
          me.x += clamp(dx, -24 * dt, 24 * dt);
          me.tilt = lerp(me.tilt, clamp(dx * 0.18, -0.35, 0.35), Math.min(1, dt * 14));
          // nitro
          const wantNitro = input.current.nitroKey || input.current.nitroPad;
          const was = nitroOn;
          nitroOn = wantNitro && nitro > 0.02;
          if (nitroOn) nitro = Math.max(0, nitro - 0.33 * dt);
          if (nitroOn && !was) { sfx.whoosh(); haptic(20); shake.add(3, 0.2); }
          const cruise = V0 + (VMAX - V0) * clamp(t / RAMP_T, 0, 1);
          me.v = lerp(me.v, cruise + (nitroOn ? NITRO_V : 0), Math.min(1, dt * (nitroOn ? 3 : 1.6)));
          me.y += me.v * dt; dist += me.v * dt * 1.0;
          // traffic
          for (const v of traffic) {
            v.y += TRAFFIC_V * dt;
            if (v.blink > 0) { v.blink -= dt; if (v.blink <= 0) { v.shiftT = 0.9; } }
            if (v.shiftT > 0) { v.shiftT = Math.max(0, v.shiftT - dt); const p = 1 - v.shiftT / 0.9; v.x = lerp(laneX(v.lane), laneX(v.target), p * p * (3 - 2 * p)); if (v.shiftT === 0) { v.lane = v.target; v.x = laneX(v.lane); } }
          }
          // some traffic changes lanes later in the run, always with a blinker first
          if (t > 18 && Math.random() < dt * (0.25 + clamp((t - 18) / 40, 0, 1) * 0.5)) {
            const cands = traffic.filter((v) => v.blink <= 0 && v.shiftT <= 0 && v.lane === v.target && v.y - me.y > 22 && v.y - me.y < 55 && v.k !== 'bus' && v.k !== 'truck');
            const v = cands[Math.floor(Math.random() * cands.length)];
            if (v) {
              const dir = v.lane === 0 ? 1 : v.lane === LANES - 1 ? -1 : (Math.random() < 0.5 ? -1 : 1);
              const tl = v.lane + dir;
              const others = traffic.filter((o) => o !== v);
              const busy = others.some((o) => (o.lane === tl || o.target === tl) && Math.abs(o.y - v.y) < (o.len + v.len) / 2 + 5);
              if (!busy) {
                // the stretch must still keep an open lane after the move
                const occ = new Set<number>([tl]);
                for (const o of others) if (Math.abs(o.y - v.y) < 9) { occ.add(o.lane); occ.add(o.target); }
                if (occ.size < LANES) { v.target = tl; v.blink = 0.9; }
              }
            }
          }
          // spawn rows by distance the player gains on traffic
          const rel = me.y - TRAFFIC_V * t;
          const hard = clamp(t / RAMP_T, 0, 1);
          if (rel >= nextRowAt) { spawnRow(); nextRowAt = rel + lerp(15, 9, hard) + Math.random() * 4; }
          // cull
          for (let i = traffic.length - 1; i >= 0; i--) if (traffic[i].y < me.y - 14) traffic.splice(i, 1);
          for (let i = sparks.length - 1; i >= 0; i--) if (sparks[i].taken || sparks[i].y < me.y - 10) sparks.splice(i, 1);
          // collisions + near misses
          for (const v of traffic) {
            const ox = Math.abs(v.x - me.x) < (v.wid + CAR_W) / 2 - 0.25; // a little forgiving on side scrapes
            const oy = Math.abs(v.y - me.y) < (v.len + CAR_LEN) / 2 - 0.15;
            if (ox && oy) {
              crashT = 0.9; finishWhy = 'crash';
              burst(me.x, me.y + CAR_LEN / 2, 34, ['#ff4d5e', '#ffb02e', '#ffe16b', '#ffffff'], 9);
              popAt(me.x, me.y + 3, 'WRECK!', '#ff4d5e', 26);
              shake.add(12, 0.6); sfx.hit(); haptic([40, 40, 80]);
              break;
            }
            if (!v.passed && v.y + v.len / 2 < me.y - CAR_LEN / 2) {
              v.passed = true;
              const gap = Math.abs(v.x - me.x) - (v.wid + CAR_W) / 2;
              if (gap < 1.9 && me.v > 18) {
                near++; combo = comboT > 0 ? combo + 1 : 1; comboT = 2.4; maxCombo = Math.max(maxCombo, combo);
                const pts = 10 * combo * (nitroOn ? 2 : 1); bonus += pts;
                nitro = Math.min(1, nitro + 0.16);
                popAt(me.x, me.y + 2.5, combo > 1 ? `NEAR MISS x${combo}` : 'NEAR MISS', combo > 2 ? '#ffd34d' : '#7cf0ff', combo > 2 ? 22 : 18);
                sfx.combo(Math.min(10, combo)); haptic(12);
              }
            }
          }
          if (comboT > 0) { comboT -= dt; if (comboT <= 0) combo = 0; }
          for (const sp of sparks) if (!sp.taken && Math.abs(sp.x - me.x) < 1.5 && Math.abs(sp.y - me.y) < 2.4) {
            sp.taken = true; got++; nitro = Math.min(1, nitro + 0.04); sfx.coin(got % 12); burst(sp.x, sp.y, 10, ['#ffe16b', '#ffffff'], 4);
          }
          if (crashT <= 0 && t >= RUN_CAP) { crashT = 0.01; finishWhy = 'home'; }
        }
      }
      for (const q of parts) { q.life -= rawDt; q.x += q.vx * rawDt; q.y += q.vy * rawDt; q.vx *= 0.96; q.vy *= 0.96; }
      for (let i = parts.length - 1; i >= 0; i--) if (parts[i].life <= 0) parts.splice(i, 1);
      for (const q of pops) q.life -= rawDt;
      while (pops.length && pops[0].life <= 0) pops.shift();
      shake.update(rawDt);

      hudT -= rawDt;
      if (playing && hudT <= 0 && !ended) {
        hudT = 0.12;
        setHud({ dist: Math.round(dist), sparks: got, nitro: Math.round(nitro * 100), mph: Math.round(me.v * 3) });
        setMode(crashT > 0 && finishWhy === 'crash' ? 'WRECK!' : nitroOn ? 'NITRO!' : combo > 1 ? `COMBO x${combo}` : `${Math.max(0, Math.ceil(RUN_CAP - t))} s TO HOME`);
      }

      // ---------- camera ----------
      const S = Math.min(w / 24, h / 30);
      const pY = h * 0.8;
      const X = (x: number) => w / 2 + x * S;
      const Y = (y: number) => pY - (y - me.y) * S;
      const topY = me.y + pY / S + 4, botY = me.y - (h - pY) / S - 4;

      // ---------- draw ----------
      ctx.save();
      shake.apply(ctx);
      // ground
      ctx.fillStyle = '#0c0820'; ctx.fillRect(-20, -20, w + 40, h + 40);
      // roadside blocks: sidewalks + storefront roofs scrolling past
      const edgeL = X(-ROAD_W / 2), edgeR = X(ROAD_W / 2);
      ctx.fillStyle = '#231a3e'; ctx.fillRect(edgeL - 1.6 * S, -20, 1.6 * S, h + 40); ctx.fillRect(edgeR, -20, 1.6 * S, h + 40);
      const BLOCK = 22;
      for (let b = Math.floor(botY / BLOCK) - 1; b * BLOCK < topY + BLOCK; b++) {
        for (const side of [-1, 1]) {
          const seed = Math.abs((b * 31 + (side > 0 ? 7 : 0)) % SIGNS.length);
          const y0 = b * BLOCK + 2, y1 = y0 + BLOCK - 4;
          const xIn = side < 0 ? edgeL - 2.2 * S : edgeR + 2.2 * S;
          const xOut = side < 0 ? -10 : w + 10;
          const left = Math.min(xIn, xOut), wid = Math.abs(xOut - xIn);
          ctx.fillStyle = b % 3 === 0 ? '#181232' : '#1d1540';
          ctx.fillRect(left, Y(y1), wid, (y1 - y0) * S);
          // neon sign on the roof edge facing the road
          const c = seed % 2 ? '#5fe0ff' : '#ff4fd8';
          ctx.fillStyle = c; ctx.globalAlpha = 0.85 + (IOS_LITE || reduced ? 0 : 0.15 * Math.sin(time * 6 + b));
          const sx = side < 0 ? xIn - 0.35 * S : xIn + 0.1 * S;
          ctx.fillRect(sx, Y(y1 - 2), 0.25 * S, (y1 - y0 - 4) * S);
          ctx.globalAlpha = 1;
          ctx.save(); ctx.translate(side < 0 ? xIn - 1.3 * S : xIn + 1.3 * S, Y((y0 + y1) / 2)); ctx.rotate(side < 0 ? -Math.PI / 2 : Math.PI / 2);
          ctx.font = `900 ${Math.max(9, S * 0.95)}px ${ROUNDED}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = c;
          ctx.fillText(SIGNS[seed], 0, 0); ctx.restore();
        }
        // streetlights both sides with soft light pools on the road
        const ly = b * BLOCK + BLOCK / 2;
        for (const side of [-1, 1]) {
          const lx = side < 0 ? edgeL - 0.8 * S : edgeR + 0.8 * S;
          ctx.fillStyle = 'rgba(255,220,140,.06)'; ctx.beginPath(); ctx.arc(lx + side * -2.5 * S, Y(ly), 4.5 * S, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#ffe9b0'; ctx.beginPath(); ctx.arc(lx, Y(ly), Math.max(2, 0.3 * S), 0, Math.PI * 2); ctx.fill();
        }
      }
      // road
      ctx.fillStyle = '#17132b'; ctx.fillRect(edgeL, -20, ROAD_W * S, h + 40);
      ctx.strokeStyle = '#ff4fd8'; ctx.lineWidth = Math.max(2, S * 0.16); ctx.shadowColor = '#ff4fd8'; ctx.shadowBlur = IOS_LITE ? 0 : 10;
      ctx.beginPath(); ctx.moveTo(edgeL, -20); ctx.lineTo(edgeL, h + 20); ctx.moveTo(edgeR, -20); ctx.lineTo(edgeR, h + 20); ctx.stroke(); ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(255,230,140,.6)';
      const DASH = 6;
      for (let l = 1; l < LANES; l++) {
        const lx = X(-ROAD_W / 2 + l * LANE_W) - Math.max(1, S * 0.07);
        for (let y = Math.floor(botY / DASH) * DASH; y < topY; y += DASH) ctx.fillRect(lx, Y(y + 3), Math.max(2, S * 0.14), 3 * S);
      }
      // overhead highway sign every 400 m
      const SIGN_GAP = 400;
      for (let k = Math.floor(botY / SIGN_GAP); k * SIGN_GAP < topY; k++) {
        if (k <= 0) continue;
        const sy = Y(k * SIGN_GAP);
        ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.fillRect(edgeL - 1.4 * S, sy + 0.5 * S, ROAD_W * S + 2.8 * S, 1.8 * S);
        ctx.fillStyle = '#0f6b3a'; roundRect(ctx, edgeL - 1.4 * S, sy - 1.6 * S, ROAD_W * S + 2.8 * S, 2.2 * S, S * 0.3); ctx.fill();
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.fillStyle = '#ffffff'; ctx.font = `900 ${Math.max(10, S * 0.95)}px ${ROUNDED}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        const labels = ['GA-124 · CENTERVILLE HWY', 'SNELLVILLE · NEXT EXIT', 'OZONE PLAY · KEEP RIGHT', 'GA-124 NORTH'];
        ctx.fillText(labels[k % labels.length], w / 2, sy - 0.5 * S);
      }
      // sparks
      for (const sp of sparks) { if (sp.taken || sp.y < botY || sp.y > topY) continue; drawSparkGem(ctx, X(sp.x), Y(sp.y), Math.max(5, S * 0.55), time + sp.t); }
      // speed streaks on nitro
      if (nitroOn && !reduced && !IOS_LITE) {
        ctx.strokeStyle = 'rgba(124,240,255,.35)'; ctx.lineWidth = 2;
        for (let i = 0; i < 14; i++) { const sx = edgeL + ((i * 53.3 + time * 7) % (ROAD_W * S)); const sy = ((i * 97 + time * 1400) % (h + 120)) - 60; ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx, sy + 50); ctx.stroke(); }
      }
      // traffic
      for (const v of traffic) { if (v.y - v.len > topY || v.y + v.len < botY) continue; drawVeh(ctx, v, X(v.x), Y(v.y), S, time); }
      // player
      const crashed = crashT > 0 && finishWhy === 'crash';
      drawPlayer(ctx, X(me.x), Y(me.y), S, me.tilt + (crashed ? time * 9 : 0), img, nitroOn, time, reduced);
      // particles + popups
      for (const q of parts) { ctx.globalAlpha = Math.max(0, q.life / q.max); ctx.fillStyle = q.c; ctx.beginPath(); ctx.arc(X(q.x), Y(q.y), Math.max(1.5, q.r * S), 0, Math.PI * 2); ctx.fill(); }
      ctx.globalAlpha = 1;
      for (const pp of pops) {
        const k = 1 - pp.life / 0.9; const px = X(pp.x), py = Y(pp.y) - k * 40;
        ctx.globalAlpha = Math.min(1, pp.life / 0.3); ctx.font = `900 ${pp.size}px ${ROUNDED}`; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
        ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.strokeText(pp.text, px, py); ctx.fillStyle = pp.color; ctx.fillText(pp.text, px, py);
      }
      ctx.globalAlpha = 1;
      // nitro meter bar on the right edge of the road
      const mh = h * 0.34, mx = w - 16, my = h * 0.5 - mh / 2;
      ctx.fillStyle = 'rgba(255,255,255,.12)'; roundRect(ctx, mx, my, 8, mh, 4); ctx.fill();
      const ng = ctx.createLinearGradient(0, my + mh, 0, my); ng.addColorStop(0, '#5fe0ff'); ng.addColorStop(1, '#ff4fd8');
      ctx.fillStyle = ng; roundRect(ctx, mx, my + mh * (1 - nitro), 8, Math.max(0.01, mh * nitro), 4); ctx.fill();
      // hints
      if (playing && !ended && t < 4) {
        ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.font = `900 ${Math.max(14, S * 1.0)}px ${ROUNDED}`; ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.fillStyle = '#ffffff';
        const msg = 'Swipe or tap left / right to switch lanes';
        ctx.strokeText(msg, w / 2, h * 0.14); ctx.fillText(msg, w / 2, h * 0.14);
        ctx.fillStyle = '#7cf0ff'; ctx.font = `800 ${Math.max(12, S * 0.8)}px ${ROUNDED}`;
        const m2 = 'Pass close for NEAR MISS · hold NITRO to blast';
        ctx.strokeText(m2, w / 2, h * 0.14 + 22); ctx.fillText(m2, w / 2, h * 0.14 + 22);
      }
      ctx.restore();
      return undefined;
    });

    return () => { stop(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, runId, character.id]);

  // ---------- input ----------
  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (phaseRef.current !== 'playing') return;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    touch.current = { x: e.clientX, y: e.clientY, t: performance.now(), moved: false };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const tc = touch.current; if (!tc || tc.moved) return;
    const dx = e.clientX - tc.x;
    if (Math.abs(dx) > 28) { tc.moved = true; input.current.steer += dx > 0 ? 1 : -1; } // swipe: switch lane as soon as the finger moves
  };
  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const tc = touch.current; touch.current = null;
    if (!tc || tc.moved || phaseRef.current !== 'playing') return;
    const r = e.currentTarget.getBoundingClientRect();
    input.current.steer += e.clientX < r.left + r.width / 2 ? -1 : 1; // tap a side
  };
  const steer = useCallback((d: number) => { if (phaseRef.current === 'playing') input.current.steer += d; }, []);
  const holdNitro = useCallback((v: boolean) => { input.current.nitroPad = v; }, []);
  const start = () => { setResult(null); setHud({ dist: 0, sparks: 0, nitro: 30, mph: 48 }); setMode('CRUISE'); input.current = { steer: 0, nitroKey: false, nitroPad: false }; setRunId((r) => r + 1); setPhase('playing'); };

  return (
    <GameShell
      theme="highway" eyebrow={`GA-124 NIGHT RUN / ${character.name.toUpperCase()}`} title="Ozone Highway" mode={phase === 'playing' ? mode : undefined}
      icon={<CarFront size={20} />} phase={phase} best={best} result={result}
      howTo="Race down Centerville Hwy at night. Swipe or tap left and right to switch lanes and weave through traffic. Pass cars close for near-miss combos, which fill your nitro. Hold NITRO to blast. One crash ends the run. Make it 60 seconds to get home."
      onStart={start} onRestart={start} onClose={onClose} againLabel="Drive again" startLabel="Hit the road"
      hud={<>
        <span className="hud-chip"><Route size={14} /> {hud.dist} m</span>
        <span className="hud-chip"><Gauge size={14} /> {hud.mph}</span>
        <span className="hud-chip"><Sparkles size={14} /> {hud.sparks}</span>
        <span className={`hud-chip ${hud.nitro >= 100 ? 'hwy-full' : ''}`}><Flame size={14} /> {hud.nitro}%</span>
      </>}
      controls={phase === 'playing' ? (
        <div className="hwy-controls">
          <button className="arcade-pad hwy-steer" onContextMenu={(e) => e.preventDefault()} onPointerDown={(e) => { e.preventDefault(); steer(-1); }} aria-label="Move left"><ChevronLeft size={24} /></button>
          <button className="arcade-pad hwy-nitro" onContextMenu={(e) => e.preventDefault()} onPointerDown={(e) => { e.preventDefault(); holdNitro(true); }} onPointerUp={() => holdNitro(false)} onPointerLeave={() => holdNitro(false)} onPointerCancel={() => holdNitro(false)} aria-label="Hold for nitro"><Flame size={20} /> NITRO</button>
          <button className="arcade-pad hwy-steer" onContextMenu={(e) => e.preventDefault()} onPointerDown={(e) => { e.preventDefault(); steer(1); }} aria-label="Move right"><ChevronRight size={24} /></button>
        </div>
      ) : undefined}
      footnote="Swipe / tap sides or ← → to switch lanes · hold NITRO or ↑ / Space · sparks, near misses and distance earn play sparks"
    >
      <canvas ref={canvasRef} className="arcade-canvas" onContextMenu={(e) => e.preventDefault()} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={() => { touch.current = null; }} />
    </GameShell>
  );
}

// ---------- art (all drawn in code) ----------
function drawVeh(ctx: CanvasRenderingContext2D, v: Veh, x: number, y: number, S: number, time: number) {
  const W = v.wid * S, L = v.len * S;
  ctx.save(); ctx.translate(x, y);
  // shadow
  ctx.fillStyle = 'rgba(0,0,0,.35)'; roundRect(ctx, -W / 2 + 2, -L / 2 + 3, W, L, W * 0.2); ctx.fill();
  // body (front of the car is up the screen, the rear faces the player)
  if (v.k === 'truck') {
    ctx.fillStyle = shadeC(v.color, -30); roundRect(ctx, -W / 2, -L / 2, W, L * 0.22, W * 0.18); ctx.fill(); // cab
    ctx.fillStyle = '#d9dcef'; roundRect(ctx, -W / 2, -L / 2 + L * 0.25, W, L * 0.75, W * 0.08); ctx.fill(); // box
    ctx.fillStyle = 'rgba(0,0,0,.12)'; for (let i = 1; i < 5; i++) ctx.fillRect(-W / 2, -L / 2 + L * 0.25 + i * L * 0.15, W, 1.5);
    ctx.fillStyle = v.color; ctx.font = `900 ${Math.max(7, W * 0.32)}px ${ROUNDED}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.save(); ctx.rotate(-Math.PI / 2); ctx.fillText('FRESH', -L * 0.12, 0); ctx.restore();
  } else if (v.k === 'bus') {
    ctx.fillStyle = '#ffd34d'; roundRect(ctx, -W / 2, -L / 2, W, L, W * 0.16); ctx.fill();
    ctx.fillStyle = 'rgba(20,20,40,.55)'; for (let i = 0; i < 6; i++) { ctx.fillRect(-W / 2 + 2, -L / 2 + L * 0.1 + i * L * 0.14, 3, L * 0.1); ctx.fillRect(W / 2 - 5, -L / 2 + L * 0.1 + i * L * 0.14, 3, L * 0.1); }
    ctx.fillStyle = '#20263a'; ctx.font = `900 ${Math.max(7, W * 0.3)}px ${ROUNDED}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.save(); ctx.rotate(-Math.PI / 2); ctx.fillText('OZ TRANSIT', 0, 0); ctx.restore();
  } else {
    const g = ctx.createLinearGradient(-W / 2, 0, W / 2, 0); g.addColorStop(0, shadeC(v.color, -50)); g.addColorStop(0.5, v.color); g.addColorStop(1, shadeC(v.color, -50));
    ctx.fillStyle = g; roundRect(ctx, -W / 2, -L / 2, W, L, W * 0.3); ctx.fill();
    // windshield + rear window + roof
    ctx.fillStyle = 'rgba(15,20,45,.85)';
    const ws = v.k === 'pickup' ? 0.22 : 0.26;
    roundRect(ctx, -W * 0.38, -L / 2 + L * ws * 0.6, W * 0.76, L * 0.16, W * 0.12); ctx.fill();
    if (v.k === 'pickup') { ctx.fillStyle = shadeC(v.color, -70); ctx.fillRect(-W * 0.4, -L / 2 + L * 0.5, W * 0.8, L * 0.44); }
    else { ctx.fillStyle = 'rgba(15,20,45,.85)'; roundRect(ctx, -W * 0.36, L / 2 - L * (v.k === 'hatch' ? 0.2 : 0.26), W * 0.72, L * 0.12, W * 0.1); ctx.fill(); }
    ctx.fillStyle = 'rgba(255,255,255,.12)'; roundRect(ctx, -W * 0.3, -L * 0.08, W * 0.6, L * 0.2, W * 0.1); ctx.fill();
  }
  // tail lights (facing the player) + blinker
  ctx.fillStyle = '#ff2448'; ctx.fillRect(-W / 2 + 1, L / 2 - 3, W * 0.26, 3); ctx.fillRect(W / 2 - 1 - W * 0.26, L / 2 - 3, W * 0.26, 3);
  if (!IOS_LITE) { const tg = ctx.createLinearGradient(0, L / 2, 0, L / 2 + S * 0.8); tg.addColorStop(0, 'rgba(255,36,72,.35)'); tg.addColorStop(1, 'rgba(255,36,72,0)'); ctx.fillStyle = tg; ctx.fillRect(-W / 2 + 1, L / 2, W - 2, S * 0.8); }
  if (v.blink > 0 || v.shiftT > 0) {
    const on = Math.sin(time * 18) > 0;
    if (on) { const right = v.target > v.lane; ctx.fillStyle = '#ffb02e'; ctx.beginPath(); ctx.arc(right ? W / 2 - 1 : -W / 2 + 1, L / 2 - 2, Math.max(2.5, S * 0.28), 0, Math.PI * 2); ctx.fill(); ctx.beginPath(); ctx.arc(right ? W / 2 - 1 : -W / 2 + 1, -L / 2 + 2, Math.max(2.5, S * 0.28), 0, Math.PI * 2); ctx.fill(); }
  }
  ctx.restore();
}

function drawPlayer(ctx: CanvasRenderingContext2D, x: number, y: number, S: number, tilt: number, img: HTMLImageElement, nitro: boolean, time: number, reduced: boolean) {
  const W = CAR_W * S, L = CAR_LEN * S;
  ctx.save(); ctx.translate(x, y); ctx.rotate(tilt);
  // headlight beams
  const beam = IOS_LITE ? null : ctx.createLinearGradient(0, -L / 2, 0, -L / 2 - 7 * S);
  if (beam) { beam.addColorStop(0, 'rgba(200,240,255,.32)'); beam.addColorStop(1, 'rgba(200,240,255,0)'); ctx.fillStyle = beam; }
  else ctx.fillStyle = 'rgba(200,240,255,.12)';
  ctx.beginPath(); ctx.moveTo(-W * 0.42, -L / 2); ctx.lineTo(-W * 1.3, -L / 2 - 7 * S); ctx.lineTo(W * 1.3, -L / 2 - 7 * S); ctx.lineTo(W * 0.42, -L / 2); ctx.closePath(); ctx.fill();
  // nitro flames out the back
  if (nitro) {
    const f = reduced ? 1 : 0.75 + 0.35 * Math.sin(time * 50);
    for (const fx of [-W * 0.25, W * 0.25]) {
      ctx.fillStyle = '#5fe0ff'; ctx.beginPath(); ctx.moveTo(fx - W * 0.12, L / 2); ctx.lineTo(fx, L / 2 + 2.2 * S * f); ctx.lineTo(fx + W * 0.12, L / 2); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.moveTo(fx - W * 0.06, L / 2); ctx.lineTo(fx, L / 2 + 1.1 * S * f); ctx.lineTo(fx + W * 0.06, L / 2); ctx.closePath(); ctx.fill();
    }
  }
  // body
  const g = ctx.createLinearGradient(-W / 2, 0, W / 2, 0); g.addColorStop(0, '#6a2dff'); g.addColorStop(0.5, '#7cf0ff'); g.addColorStop(1, '#6a2dff');
  ctx.fillStyle = g; ctx.shadowColor = '#5fe0ff'; ctx.shadowBlur = IOS_LITE ? 0 : 14;
  roundRect(ctx, -W / 2, -L / 2, W, L, W * 0.34); ctx.fill(); ctx.shadowBlur = 0;
  // racing stripes
  ctx.fillStyle = '#ff4fd8'; ctx.fillRect(-W * 0.12, -L / 2 + 2, W * 0.08, L - 4); ctx.fillRect(W * 0.04, -L / 2 + 2, W * 0.08, L - 4);
  // windshield
  ctx.fillStyle = 'rgba(10,12,35,.85)'; roundRect(ctx, -W * 0.38, -L * 0.24, W * 0.76, L * 0.16, W * 0.14); ctx.fill();
  // driver avatar through the open roof
  drawAvatar(ctx, img, 0, L * 0.05, Math.max(5, W * 0.3), '#ffd34d');
  // spoiler
  ctx.fillStyle = '#ff4fd8'; roundRect(ctx, -W * 0.55, L / 2 - L * 0.1, W * 1.1, L * 0.07, 2); ctx.fill();
  // headlights + tail lights
  ctx.fillStyle = '#e8fbff'; ctx.fillRect(-W * 0.42, -L / 2 + 1, W * 0.22, 3); ctx.fillRect(W * 0.2, -L / 2 + 1, W * 0.22, 3);
  ctx.fillStyle = '#ff2448'; ctx.fillRect(-W * 0.42, L / 2 - 3, W * 0.2, 2.5); ctx.fillRect(W * 0.22, L / 2 - 3, W * 0.2, 2.5);
  ctx.restore();
}

function drawSparkGem(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, t: number) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(t * 1.5);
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
