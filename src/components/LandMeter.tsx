import { useEffect, useRef, useState } from 'react';
import { X, Home, TrendingUp, Target, Zap } from 'lucide-react';
import { fetchLandStats, setPersonalGoal, nyMonthStart, type LandStats } from '@/lib/landStats';
import { sfx, haptic } from '@/lib/sfx';
import { wantsLessMotion } from '@/lib/a11y';

const money = (sparks: number) => `$${(sparks / 100).toFixed(2)}`;
const HIT_KEY = 'ozone_land_goal_hit';

/** Animated number that counts up when it changes. */
function CountUp({ value, fmt = (n: number) => Math.round(n).toLocaleString() }: { value: number; fmt?: (n: number) => string }) {
  const [shown, setShown] = useState(wantsLessMotion() ? value : 0);
  const from = useRef(shown);
  useEffect(() => {
    if (wantsLessMotion()) { setShown(value); return; }
    const start = performance.now(), a = from.current, dur = 900;
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min((t - start) / dur, 1), e = 1 - Math.pow(1 - k, 3);
      setShown(a + (value - a) * e);
      if (k < 1) raf = requestAnimationFrame(step); else from.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{fmt(shown)}</>;
}

/** The fill bar: grows from 0 on open, glows and pulses as it nears the goal. */
function Meter({ pct, projectedPct, big = false }: { pct: number; projectedPct?: number; big?: boolean }) {
  const [w, setW] = useState(wantsLessMotion() ? pct : 0);
  useEffect(() => { const t = window.setTimeout(() => setW(pct), 60); return () => window.clearTimeout(t); }, [pct]);
  const done = pct >= 100;
  const color = done ? 'linear-gradient(90deg,#ffd23f,#ffef9a)' : pct >= 75 ? 'linear-gradient(90deg,#b9f17b,#ffd23f)' : 'linear-gradient(90deg,#4fd1a5,#b9f17b)';
  return (
    <div style={{ position: 'relative', height: big ? 16 : 6, borderRadius: 99, background: '#22323a', overflow: 'hidden' }}>
      {projectedPct != null && projectedPct > pct && (
        <div style={{ position: 'absolute', inset: 0, width: `${Math.min(projectedPct, 100)}%`, background: 'repeating-linear-gradient(45deg,#b9f17b22 0 6px,transparent 6px 12px)' }} />
      )}
      <div className={done && !wantsLessMotion() ? 'land-meter-done' : undefined}
        style={{ position: 'absolute', inset: 0, width: `${Math.min(w, 100)}%`, background: color, borderRadius: 99, transition: wantsLessMotion() ? 'none' : 'width 1s cubic-bezier(.2,.9,.3,1)', boxShadow: pct >= 75 ? '0 0 12px #ffd23f88' : 'none' }} />
    </div>
  );
}

export function LandChip({ stats, onOpen }: { stats: LandStats | null; onOpen: () => void }) {
  const pct = stats ? (stats.progress / stats.goal) * 100 : 0;
  return (
    <button onClick={onOpen} aria-label="My land and monthly goal"
      style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '7px 11px', minWidth: 112, borderRadius: 12, background: '#111a1eeb', border: '1px solid #ffd23f66', color: '#ffe48a', font: "600 11px 'DM Mono', monospace" }}>
      <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Home size={13} /> {stats ? `${stats.plots.length} plot${stats.plots.length === 1 ? '' : 's'}` : 'My land'} · {Math.min(Math.round(pct), 100)}%</span>
      <Meter pct={pct} />
    </button>
  );
}

export default function LandMeter({ stats, onClose, onRefresh }: { stats: LandStats | null; onClose: () => void; onRefresh: () => void }) {
  const [editing, setEditing] = useState(false);
  const [goalInput, setGoalInput] = useState('');
  const card: React.CSSProperties = { position: 'absolute', left: 12, right: 12, top: 70, zIndex: 5, padding: 16, borderRadius: 20, background: '#10191ef7', border: '1px solid #ffd23f55', color: '#e8f3ea', boxShadow: '0 12px 35px #0009', maxHeight: '70vh', overflowY: 'auto' };
  const label: React.CSSProperties = { font: "600 10px 'DM Mono', monospace", letterSpacing: '.1em', color: '#9badab' };

  const pct = stats ? (stats.progress / stats.goal) * 100 : 0;
  const projPct = stats ? (stats.projected / stats.goal) * 100 : 0;
  const left = stats ? Math.max(stats.goal - stats.progress, 0) : 0;
  const daysLeft = stats ? stats.daysInMonth - stats.dayOfMonth + 1 : 0;
  const needPerDay = daysLeft > 0 ? Math.ceil(left / daysLeft) : left;

  // Celebrate once per month when the goal is hit.
  useEffect(() => {
    if (!stats || pct < 100) return;
    const tag = nyMonthStart().iso;
    if (localStorage.getItem(HIT_KEY) === tag) return;
    localStorage.setItem(HIT_KEY, tag);
    sfx.levelUp(); haptic([20, 40, 20, 40, 60]);
  }, [stats, pct]);

  const fmtGoal = (n: number) => stats?.member ? money(n) : `${Math.round(n).toLocaleString()} sparks`;

  return (
    <div style={card}>
      <style>{`@keyframes landPulse{0%,100%{filter:brightness(1)}50%{filter:brightness(1.35)}}.land-meter-done{animation:landPulse 1.6s ease-in-out infinite}`}</style>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ ...label, color: '#ffd23f' }}>MY LAND · MONTHLY GOAL</span>
        <button onClick={onClose} aria-label="Close" style={{ background: 'transparent', color: '#9badab' }}><X size={16} /></button>
      </div>

      {!stats ? <p style={{ fontSize: 13, color: '#9badab' }}>Loading your land…</p> : (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 8, margin: '12px 0' }}>
            {[
              { k: 'PLOTS OWNED', v: <CountUp value={stats.plots.length} /> },
              { k: 'VISITS', v: <CountUp value={stats.totalVisits} /> },
              { k: 'RENT ALL-TIME', v: <><CountUp value={stats.lifetimeRent} /> ✨</> },
            ].map((s) => (
              <div key={s.k} style={{ padding: '10px 8px', borderRadius: 14, background: '#17242a', textAlign: 'center' }}>
                <div style={{ fontSize: 20, fontWeight: 800, color: '#ffe48a' }}>{s.v}</div>
                <div style={{ ...label, fontSize: 9, marginTop: 2 }}>{s.k}</div>
              </div>
            ))}
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6 }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 14, fontWeight: 700 }}><Target size={15} color="#ffd23f" />
              <CountUp value={stats.progress} fmt={fmtGoal} /> <span style={{ color: '#9badab', fontWeight: 500 }}>of {fmtGoal(stats.goal)}</span>
            </span>
            <span style={{ fontSize: 22, fontWeight: 800, color: pct >= 100 ? '#ffd23f' : '#b9f17b' }}><CountUp value={Math.min(pct, 100)} fmt={(n) => `${Math.round(n)}%`} /></span>
          </div>
          <Meter big pct={pct} projectedPct={projPct} />

          <p style={{ margin: '10px 0 4px', fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}>
            <TrendingUp size={14} color="#b9f17b" />
            {pct >= 100
              ? <span style={{ color: '#ffd23f', fontWeight: 700 }}>Goal hit this month! 🎉 {stats.member ? 'Your cash limit is maxed; extra rent still earns play sparks.' : 'Set a bigger goal to keep climbing.'}</span>
              : <span>Earning about <b>{stats.member ? money(stats.perDay) : `${stats.perDay.toFixed(1)} sparks`}</b> a day. {projPct >= 100 ? <b style={{ color: '#b9f17b' }}>On pace to hit it!</b> : <>Need <b>{stats.member ? money(needPerDay) : `${needPerDay} sparks`}</b> a day for {daysLeft} more day{daysLeft === 1 ? '' : 's'}.</>}</span>}
          </p>
          <small style={{ display: 'block', color: '#9badab', fontSize: 11 }}>
            {stats.member
              ? `Your ${stats.plan} plan's cash limit resets on the 1st. This month: ${money(stats.monthRentCash)} from rent + ${money(stats.monthWalkCash)} from walking.`
              : `${stats.monthRent.toLocaleString()} sparks of rent this month. Members can turn rent into cash.`}
          </small>

          {!stats.member && (
            editing ? (
              <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                <input inputMode="numeric" value={goalInput} onChange={(e) => setGoalInput(e.target.value.replace(/\D/g, ''))} placeholder="Goal in sparks"
                  style={{ flex: 1, padding: '9px 11px', borderRadius: 10, border: '1px solid #34444a', background: '#0b1215', color: '#e8f3ea' }} />
                <button className="primary-button" onClick={() => { if (Number(goalInput) > 0) { setPersonalGoal(Number(goalInput)); onRefresh(); } setEditing(false); }}>Save</button>
              </div>
            ) : <button onClick={() => { setGoalInput(String(stats.goal)); setEditing(true); }} style={{ marginTop: 10, background: 'transparent', color: '#ffd23f', font: "600 11px 'DM Mono', monospace", padding: 0 }}>Change my goal</button>
          )}

          {stats.plots.length > 0 ? (
            <div style={{ marginTop: 14 }}>
              <div style={{ ...label, marginBottom: 6 }}>TOP PLOTS</div>
              {stats.plots.slice(0, 5).map((p) => {
                const boosted = !!p.boost_until && new Date(p.boost_until) > new Date();
                const top = Math.max(stats.plots[0].earned, 1);
                return (
                  <div key={p.cell_key} style={{ marginBottom: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                      <span>{boosted && <Zap size={12} color="#ffd23f" />} {p.name ?? 'Plot'} <span style={{ color: '#9badab' }}>· {p.visits} visits</span></span>
                      <b style={{ color: '#ffe48a' }}>{p.earned} ✨</b>
                    </div>
                    <Meter pct={(p.earned / top) * 100} />
                  </div>
                );
              })}
            </div>
          ) : <p style={{ marginTop: 12, fontSize: 13, color: '#9badab' }}>You don't own any land yet. Tap an open square on the map and buy it to start collecting rent.</p>}
        </>
      )}
    </div>
  );
}

export { fetchLandStats };
