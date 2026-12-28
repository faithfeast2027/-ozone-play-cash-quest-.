// Grow With Me round 2: hands-on care stage, reactions, daily surprises and 20-second care games.
// Everything here only changes growth on this phone. Nothing earns sparks or touches cash-outs.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as RPointerEvent } from 'react';
import { Droplets, Sun, CircleDot, Heart, Leaf, Sparkles, Timer } from 'lucide-react';
import { growSvg } from '@/lib/growArt';
import { sfx, haptic } from '@/lib/sfx';
import type { CareAction, Group, Kind, Surprise } from '@/lib/grow';
import { SURPRISE_TEXT } from '@/lib/grow';

const buzz = (p: number | number[] = 15) => haptic(p);
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
type Done = Partial<Record<CareAction, boolean>>;

const TOOL: Record<Group, Record<CareAction, { label: string; how: string }>> = {
  plant: { water: { label: 'Water', how: 'Drag the can onto your plant' }, play: { label: 'Sunlight', how: 'Tap the sun to shine on it' }, clean: { label: 'Pull weeds', how: 'Flick the weeds away' }, love: { label: 'Talk to it', how: 'Swipe gently over it' } },
  pet: { water: { label: 'Feed', how: 'Drag the bowl over to it' }, play: { label: 'Toss ball', how: 'Tap the ball to throw it' }, clean: { label: 'Bath', how: 'Pop the soap bubbles' }, love: { label: 'Pet it', how: 'Swipe over it to pet' } },
  family: { water: { label: 'Cook dinner', how: 'Drag the plate to the family' }, play: { label: 'Family ball', how: 'Tap the ball to play catch' }, clean: { label: 'Clean house', how: 'Flick the mess away' }, love: { label: 'Hug it out', how: 'Swipe over them for a group hug' } },
};
const WATER_ICON: Record<Group, string> = { plant: '🚿', pet: '🥣', family: '🍲' };
const MESS: Record<Group, string> = { plant: '🌿', pet: '🫧', family: '🧦' };

type Fx = { id: number; kind: 'drop' | 'heart' | 'ray' | 'star' | 'ball' | 'poof'; x: number; y: number; d?: number };

/** The big interactive picture: drag tools, swipe to pet, flick weeds, toss a ball. */
export function GrowStage({ kind, group, gdays, mood, decor, done, name, onCare, size = 260 }: {
  kind: Kind; group: Group; gdays: number; mood: number; decor: string; done: Done; name: string; onCare: (a: CareAction) => void; size?: number;
}) {
  const html = useMemo(() => growSvg(kind, gdays, mood, decor, size), [kind, gdays, mood, decor, size]);
  const box = useRef<HTMLDivElement>(null);
  const [react, setReact] = useState('react');
  const [fx, setFx] = useState<Fx[]>([]);
  const [mess, setMess] = useState<{ id: number; x: number; y: number }[]>([]);
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const rub = useRef({ on: false, dist: 0, lx: 0, ly: 0 });
  const nid = useRef(1);

  useEffect(() => { const t = setTimeout(() => setReact(''), 1700); return () => clearTimeout(t); }, []);
  useEffect(() => { if (!hint) return; const t = setTimeout(() => setHint(null), 2600); return () => clearTimeout(t); }, [hint]);

  const addFx = (k: Fx['kind'], n: number, spread = 1) => {
    const items: Fx[] = Array.from({ length: n }, () => ({ id: nid.current++, kind: k, x: 50 + rnd(-22, 22) * spread, y: k === 'drop' ? rnd(18, 34) : rnd(35, 60), d: rnd(0, 0.35) }));
    setFx((f) => [...f, ...items]);
    setTimeout(() => setFx((f) => f.filter((x) => !items.includes(x))), 1500);
  };
  const flash = (cls: string) => { setReact(cls); setTimeout(() => setReact(''), 1300); };
  const finish = (a: CareAction) => { if (done[a]) return; onCare(a); };

  // water: drag a tool onto the stage (a quick tap pours automatically)
  const toolDown = (e: RPointerEvent<HTMLButtonElement>) => {
    if (done.water) { setHint('Already done today'); return; }
    e.preventDefault(); (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    const sx = e.clientX; const sy = e.clientY; let moved = false;
    setDrag({ x: e.clientX, y: e.clientY });
    const move = (ev: PointerEvent) => { if (Math.hypot(ev.clientX - sx, ev.clientY - sy) > 10) moved = true; setDrag({ x: ev.clientX, y: ev.clientY }); };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
      setDrag(null);
      const r = box.current?.getBoundingClientRect();
      const over = r && ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
      if (over || !moved) { addFx(group === 'plant' ? 'drop' : 'star', group === 'plant' ? 14 : 8); sfx.pop(); buzz([12, 40, 12]); flash('happy'); finish('water'); }
      else setHint(TOOL[group].water.how);
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  };

  const play = () => {
    if (done.play) { setHint('Already done today'); return; }
    if (group === 'plant') { addFx('ray', 7, 1.4); sfx.claim(); flash('lean'); }
    else { addFx('ball', 1); sfx.jump(); setTimeout(() => { sfx.pop(); addFx('star', 6); }, 650); flash('hop'); }
    buzz(20); finish('play');
  };

  const startClean = () => {
    if (done.clean) { setHint('Already done today'); return; }
    if (mess.length) return;
    setMess(Array.from({ length: 4 }, () => ({ id: nid.current++, x: rnd(14, 86), y: rnd(group === 'plant' ? 70 : 30, 84) })));
    setHint(TOOL[group].clean.how);
  };
  const clearMess = (id: number) => {
    sfx.pop(); buzz(10);
    setMess((m) => { const next = m.filter((x) => x.id !== id); if (!next.length) { addFx('poof', 5); flash('happy'); sfx.win(); finish('clean'); } return next; });
  };

  // love: rub / swipe over the stage
  const sDown = (e: RPointerEvent<HTMLDivElement>) => { if ((e.target as HTMLElement).closest('.grow-mess')) return; rub.current = { on: true, dist: 0, lx: e.clientX, ly: e.clientY }; };
  const sMove = (e: RPointerEvent<HTMLDivElement>) => {
    const r = rub.current; if (!r.on) return;
    r.dist += Math.hypot(e.clientX - r.lx, e.clientY - r.ly); r.lx = e.clientX; r.ly = e.clientY;
    if (r.dist > 60 && Math.random() < 0.25) addFx('heart', 1, 0.8);
    if (r.dist > 240) { r.on = false; if (!done.love) { addFx('heart', 8); sfx.mascot('happy'); buzz([10, 30, 10, 30, 10]); flash('happy'); finish('love'); } }
  };
  const sUp = () => { rub.current.on = false; };

  const actions: { a: CareAction; icon: JSX.Element; props: Record<string, unknown> }[] = [
    { a: 'water', icon: <span className="grow-tool-emoji">{WATER_ICON[group]}</span>, props: { onPointerDown: toolDown, style: { touchAction: 'none' } as CSSProperties } },
    { a: 'play', icon: group === 'plant' ? <Sun size={20} /> : <CircleDot size={20} />, props: { onClick: play } },
    { a: 'clean', icon: group === 'plant' ? <Leaf size={20} /> : <Sparkles size={20} />, props: { onClick: startClean } },
    { a: 'love', icon: <Heart size={20} />, props: { onClick: () => setHint(done.love ? 'Already done today' : TOOL[group].love.how) } },
  ];
  const moodEmoji = mood >= 85 ? '😍' : mood >= 60 ? '😊' : mood >= 40 ? (group === 'plant' ? '🥵' : '🥺') : '😢';

  return (
    <div className="grow-play">
      <div ref={box} className={`grow-stage g-${group} ${react}`} style={{ width: size, height: size }}
        onPointerDown={sDown} onPointerMove={sMove} onPointerUp={sUp} onPointerLeave={sUp} onPointerCancel={sUp}>
        <div className="grow-art" dangerouslySetInnerHTML={{ __html: html }} />
        <span className="grow-mood-bubble" aria-label={`Mood ${mood}`}>{moodEmoji}</span>
        {react === 'react' && <span className="grow-hello">{group === 'pet' ? `${name} runs up!` : group === 'family' ? 'The family waves hi!' : `${name} leans toward the sun`}</span>}
        {mess.map((m) => <button key={m.id} className="grow-mess" style={{ left: `${m.x}%`, top: `${m.y}%` }} aria-label="Clear"
          onPointerDown={(e) => { e.stopPropagation(); const sx = e.clientX; const el = e.currentTarget; el.style.transition = 'transform .25s, opacity .25s'; el.style.transform = `translate(-50%,-50%) translate(${(sx % 2 ? 1 : -1) * 60}px,-70px) rotate(40deg)`; el.style.opacity = '0'; setTimeout(() => clearMess(m.id), 200); }}>{MESS[group]}</button>)}
        {fx.map((f) => <i key={f.id} className={`grow-fx fx-${f.kind}`} style={{ left: `${f.x}%`, top: `${f.y}%`, animationDelay: `${f.d}s` }}>{f.kind === 'drop' ? '💧' : f.kind === 'heart' ? '💖' : f.kind === 'ray' ? '✨' : f.kind === 'ball' ? '⚽' : f.kind === 'poof' ? '💨' : '⭐'}</i>)}
        {hint && <span className="grow-hint">{hint}</span>}
      </div>
      <div className="grow-tools" role="group" aria-label="Care">
        {actions.map(({ a, icon, props }) => (
          <button key={a} className={`grow-tool${done[a] ? ' done' : ''}`} aria-label={TOOL[group][a].label} {...props}>
            {icon}<small>{done[a] ? '✓ Done' : TOOL[group][a].label}</small>
          </button>
        ))}
      </div>
      <p className="grow-note">{Object.values(done).filter(Boolean).length < 4 ? 'Try it: drag, tap, flick or swipe on your grow.' : 'All care done today. See you tomorrow!'}</p>
      {drag && <span className="grow-drag" style={{ left: drag.x, top: drag.y }}>{WATER_ICON[group]}</span>}
    </div>
  );
}

// ---------------- daily surprise ----------------
export function SurpriseGame({ type, onEnd }: { type: Surprise; onEnd: (won: boolean) => void }) {
  const LIMIT = type === 'walk' || type === 'thirsty' ? 10 : 12;
  const [left, setLeft] = useState(LIMIT);
  const [state, setState] = useState<'play' | 'won' | 'lost'>('play');
  const [bugs, setBugs] = useState(() => Array.from({ length: 6 }, (_, i) => ({ id: i, x: rnd(10, 85), y: rnd(15, 80) })));
  const [walk, setWalk] = useState(0);
  const holding = useRef(false);
  const [treats, setTreats] = useState<{ id: number; x: number; born: number }[]>([]);
  const [caught, setCaught] = useState(0);
  const [step, setStep] = useState(0);
  const [steps, setSteps] = useState(0);
  const nid = useRef(1);
  const end = (won: boolean) => { if (state !== 'play') return; setState(won ? 'won' : 'lost'); if (won) { sfx.win(); buzz([20, 60, 20, 60, 40]); } else sfx.over(); };

  useEffect(() => { if (state !== 'play') return; const t = setInterval(() => setLeft((l) => { if (l <= 1) { clearInterval(t); setTimeout(() => end(false), 0); return 0; } return l - 1; }), 1000); return () => clearInterval(t); }, [state]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (type !== 'walk' || state !== 'play') return; const t = setInterval(() => { if (holding.current) setWalk((w) => { const n = Math.min(100, w + 4); if (n >= 100) setTimeout(() => end(true), 0); if (n % 20 === 0) sfx.tick(); return n; }); }, 100); return () => clearInterval(t); }, [type, state]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (type !== 'hungry' || state !== 'play') return; const t = setInterval(() => { const now = Date.now(); setTreats((tr) => [...tr.filter((x) => now - x.born < 2200), { id: nid.current++, x: rnd(10, 85), born: now }]); }, 700); return () => clearInterval(t); }, [type, state]);
  useEffect(() => { if (type !== 'firststeps' || state !== 'play') return; const t = setInterval(() => setStep((s) => { if (s >= 6) { clearInterval(t); setTimeout(() => end(false), 0); return s; } return s + 1; }), 1500); return () => clearInterval(t); }, [type, state]); // eslint-disable-line react-hooks/exhaustive-deps

  const t = SURPRISE_TEXT[type];
  return (
    <div className="grow-overlay" role="dialog" aria-label={t.title}>
      <div className="grow-game">
        <div className="grow-game-top"><b>{t.title}</b><span><Timer size={14} /> {left}s</span></div>
        <p className="grow-note">{t.hint}</p>
        <div className="grow-arena">
          {type === 'bugs' && bugs.map((b) => <button key={b.id} className="grow-bug" style={{ left: `${b.x}%`, top: `${b.y}%`, animationDelay: `${b.id * 0.2}s` }} aria-label="Squish bug" onPointerDown={() => { sfx.pop(); buzz(25); setBugs((all) => { const n = all.filter((x) => x.id !== b.id); if (!n.length) setTimeout(() => end(true), 0); return n; }); }}>🐛</button>)}
          {type === 'thirsty' && <button className="grow-big-tool" onClick={() => { sfx.pop(); buzz([12, 40, 12]); end(true); }}>🚿<small>Tap or drag here to water</small></button>}
          {type === 'walk' && <><div className="grow-path"><i style={{ width: `${walk}%` }} /><span style={{ left: `${walk}%` }}>🐾</span></div>
            <button className="grow-big-tool" onPointerDown={(e) => { e.preventDefault(); holding.current = true; buzz(10); }} onPointerUp={() => { holding.current = false; }} onPointerLeave={() => { holding.current = false; }} onPointerCancel={() => { holding.current = false; }} onContextMenu={(e) => e.preventDefault()} style={{ touchAction: 'none' }}>🦮<small>Hold to walk</small></button></>}
          {type === 'hungry' && <>{treats.map((tr) => <button key={tr.id} className="grow-treat-fall" style={{ left: `${tr.x}%` }} onPointerDown={() => { sfx.coin(caught); buzz(12); setTreats((all) => all.filter((x) => x.id !== tr.id)); setCaught((c) => { const n = c + 1; if (n >= 5) setTimeout(() => end(true), 0); return n; }); }}>🦴</button>)}<span className="grow-score">{caught} / 5</span></>}
          {type === 'firststeps' && <>{step < 6 && <button className="grow-step" style={{ left: `${10 + step * 15}%` }} onPointerDown={() => { sfx.combo(steps); buzz(15); setSteps((s) => { const n = s + 1; if (n >= 4) setTimeout(() => end(true), 0); return n; }); setStep((s) => s + 1); }}>👣</button>}<span className="grow-baby" style={{ left: `${10 + Math.min(step, 5) * 15}%` }}>👶</span><span className="grow-score">{steps} / 4 cheers</span></>}
        </div>
        {state !== 'play' && <div className="grow-result"><b>{state === 'won' ? 'You caught it! Bonus growth 🌱' : 'So close. New surprise tomorrow!'}</b><button className="grow-primary" onClick={() => onEnd(state === 'won')}>Done</button></div>}
      </div>
    </div>
  );
}

// ---------------- 20-second care games ----------------
export type CareGameId = 'rain' | 'rhythm' | 'seek';
export const CARE_GAMES: { id: CareGameId; title: (g: Group, k: Kind) => string; blurb: string; icon: JSX.Element; goal: number }[] = [
  { id: 'rain', title: () => 'Catch the rain', blurb: 'Slide the bucket, catch 12 drops.', icon: <Droplets size={18} />, goal: 12 },
  { id: 'rhythm', title: (g) => (g === 'plant' ? 'Sunshine rhythm' : 'Feeding rhythm'), blurb: 'Tap when the ring hits the circle. 10 good taps.', icon: <CircleDot size={18} />, goal: 10 },
  { id: 'seek', title: (g, k) => (g === 'plant' ? 'Find the ladybug' : k === 'kitten' ? 'Hide and seek with the kitten' : g === 'family' ? 'Hide and seek with the kids' : 'Hide and seek'), blurb: 'Watch where it peeks, then tap that spot. Find it 5 times.', icon: <Sparkles size={18} />, goal: 5 },
];
const SEEK_EMOJI = (g: Group, k: Kind) => (g === 'plant' ? '🐞' : g === 'family' ? '🧒' : k === 'puppy' ? '🐶' : k === 'bunny' ? '🐰' : '🐱');

export function CareGame({ id, group, kind, onEnd }: { id: CareGameId; group: Group; kind: Kind; onEnd: (score: number, won: boolean) => void }) {
  const meta = CARE_GAMES.find((g) => g.id === id)!;
  const [left, setLeft] = useState(20);
  const [score, setScore] = useState(0);
  const [over, setOver] = useState(false);
  const arena = useRef<HTMLDivElement>(null);
  // rain
  const [bucket, setBucket] = useState(50);
  const bucketRef = useRef(50);
  const [drops, setDrops] = useState<{ id: number; x: number; y: number; v: number }[]>([]);
  // rhythm
  const [ring, setRing] = useState(2.2);
  const [judge, setJudge] = useState<string | null>(null);
  const ringRef = useRef(2.2);
  // seek
  const [peek, setPeek] = useState<number | null>(null);
  const [hide, setHide] = useState(0);
  const [found, setFound] = useState<number | null>(null);
  const nid = useRef(1);
  const scoreRef = useRef(0);
  const bump = (n = 1) => { scoreRef.current += n; setScore(scoreRef.current); };

  useEffect(() => { if (over) return; const t = setInterval(() => setLeft((l) => { if (l <= 1) { clearInterval(t); setOver(true); return 0; } return l - 1; }), 1000); return () => clearInterval(t); }, [over]);
  useEffect(() => { if (!over) return; const won = scoreRef.current >= meta.goal; if (won) { sfx.win(); buzz([20, 60, 20, 60, 40]); } else sfx.over(); }, [over, meta.goal]);

  useEffect(() => {
    if (id !== 'rain' || over) return;
    let raf = 0; let last = performance.now(); let spawn = 0;
    const tick = (t: number) => {
      const dt = Math.min(0.05, (t - last) / 1000); last = t; spawn -= dt;
      setDrops((ds) => {
        let next = ds.map((d) => ({ ...d, y: d.y + d.v * dt }));
        if (spawn <= 0) { spawn = rnd(0.35, 0.6); next.push({ id: nid.current++, x: rnd(8, 92), y: -5, v: rnd(38, 60) }); }
        next = next.filter((d) => { if (d.y >= 84 && d.y < 92 && Math.abs(d.x - bucketRef.current) < 12) { bump(); sfx.coin(scoreRef.current % 12); buzz(8); return false; } return d.y < 102; });
        return next;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick); return () => cancelAnimationFrame(raf);
  }, [id, over]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (id !== 'rhythm' || over) return;
    let raf = 0; let last = performance.now();
    const tick = (t: number) => { const dt = (t - last) / 1000; last = t; ringRef.current -= dt * 1.6; if (ringRef.current < 0.55) { ringRef.current = 2.2; setJudge('Miss'); } setRing(ringRef.current); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick); return () => cancelAnimationFrame(raf);
  }, [id, over]);
  const rhythmTap = () => {
    if (over) return; const d = Math.abs(ringRef.current - 1);
    if (d < 0.12) { setJudge('Perfect!'); bump(); sfx.combo(scoreRef.current); buzz(18); } else if (d < 0.28) { setJudge('Good'); bump(); sfx.tap(); buzz(10); } else { setJudge('Too early'); sfx.tick(); }
    ringRef.current = 2.2;
  };

  useEffect(() => {
    if (id !== 'seek' || over) return;
    const spot = Math.floor(Math.random() * 9); setHide(spot); setFound(null);
    setPeek(spot); const speed = Math.max(380, 900 - scoreRef.current * 110);
    const t = setTimeout(() => setPeek(null), speed); return () => clearTimeout(t);
  }, [id, over, score]); // new round after each find
  const seekTap = (i: number) => {
    if (over || peek !== null) return;
    if (i === hide) { setFound(i); sfx.claim(); buzz(20); setTimeout(() => bump(), 350); } else { sfx.tick(); buzz(6); }
  };

  const moveBucket = (e: RPointerEvent<HTMLDivElement>) => { const r = arena.current?.getBoundingClientRect(); if (!r) return; const x = Math.max(8, Math.min(92, ((e.clientX - r.left) / r.width) * 100)); bucketRef.current = x; setBucket(x); };
  const won = score >= meta.goal;

  return (
    <div className="grow-overlay" role="dialog" aria-label={meta.title(group, kind)}>
      <div className="grow-game">
        <div className="grow-game-top"><b>{meta.title(group, kind)}</b><span><Timer size={14} /> {left}s · {score}/{meta.goal}</span></div>
        <p className="grow-note">{meta.blurb}</p>
        <div ref={arena} className={`grow-arena arena-${id}`} style={{ touchAction: 'none' }} onPointerMove={id === 'rain' ? moveBucket : undefined} onPointerDown={id === 'rain' ? moveBucket : id === 'rhythm' ? rhythmTap : undefined}>
          {id === 'rain' && <>{drops.map((d) => <i key={d.id} className="grow-drop" style={{ left: `${d.x}%`, top: `${d.y}%` }}>💧</i>)}<span className="grow-bucket" style={{ left: `${bucket}%` }}>🪣</span></>}
          {id === 'rhythm' && <><span className="grow-ring-target" /><span className="grow-ring" style={{ transform: `translate(-50%,-50%) scale(${ring})` }} /><span className="grow-ring-food">{group === 'plant' ? '☀️' : group === 'family' ? '🍽️' : '🦴'}</span>{judge && <span className="grow-judge">{judge}</span>}</>}
          {id === 'seek' && <div className="grow-seek">{Array.from({ length: 9 }, (_, i) => <button key={i} onPointerDown={() => seekTap(i)} className={found === i ? 'hit' : ''} aria-label={`Spot ${i + 1}`}>{peek === i || found === i ? SEEK_EMOJI(group, kind) : group === 'plant' ? '🍃' : '📦'}</button>)}</div>}
        </div>
        {over && <div className="grow-result"><b>{won ? `Nice! ${score} points, bonus growth 🌱` : `${score} points. Need ${meta.goal} for the bonus. Try again!`}</b><button className="grow-primary" onClick={() => onEnd(score, won)}>Done</button></div>}
        {!over && <button className="grow-ghost-wide" onClick={() => setOver(true)}>Stop</button>}
      </div>
    </div>
  );
}
