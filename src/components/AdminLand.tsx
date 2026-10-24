import { useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';

type Row = { user_id: string; name: string; plots: number; visits: number; lifetimeRent: number; boosted: number; monthRent: number; monthRentCash: number; monthWalkCash: number; member: boolean; plan: string | null; goal: number; progress: number; pct: number; perDay: number; projectedPct: number };
type Data = { day: number; daysInMonth: number; totals: { players: number; landowners: number; plots: number; members: number; goalHit: number; onPace: number; monthRent: number; monthCashOwed: number }; rows: Row[] };
type Sort = 'pct' | 'plots' | 'rent' | 'pace';
const money = (s: number) => `$${(s / 100).toFixed(2)}`;

function Bar({ pct, proj }: { pct: number; proj: number }) {
  const done = pct >= 100;
  return (
    <div style={{ position: 'relative', height: 8, borderRadius: 99, background: '#22323a', overflow: 'hidden' }}>
      {proj > pct && <div style={{ position: 'absolute', inset: 0, width: `${Math.min(proj, 100)}%`, background: 'repeating-linear-gradient(45deg,#b9f17b2a 0 5px,transparent 5px 10px)' }} />}
      <div style={{ position: 'absolute', inset: 0, width: `${Math.min(pct, 100)}%`, borderRadius: 99, transition: 'width .9s cubic-bezier(.2,.9,.3,1)', background: done ? 'linear-gradient(90deg,#ffd23f,#ffef9a)' : pct >= 75 ? 'linear-gradient(90deg,#b9f17b,#ffd23f)' : 'linear-gradient(90deg,#4fd1a5,#b9f17b)' }} />
    </div>
  );
}

export default function AdminLand({ onClose }: { onClose: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sort, setSort] = useState<Sort>('pct');
  const [q, setQ] = useState('');
  const [anim, setAnim] = useState(false);

  useEffect(() => {
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      const r = await fetch('/api/admin-land', { headers: { Authorization: `Bearer ${session?.access_token ?? ''}` } });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) { setErr(body.error ?? `Error ${r.status}`); return; }
      setData(body as Data);
      window.setTimeout(() => setAnim(true), 60);
    })();
  }, []);

  const rows = useMemo(() => {
    if (!data) return [];
    const f = data.rows.filter((r) => !q || r.name.toLowerCase().includes(q.toLowerCase()));
    const key: Record<Sort, (r: Row) => number> = { pct: (r) => r.pct, plots: (r) => r.plots, rent: (r) => r.monthRent, pace: (r) => r.projectedPct };
    return [...f].sort((a, b) => key[sort](b) - key[sort](a));
  }, [data, sort, q]);

  const chip = (s: Sort, label: string) => (
    <button key={s} onClick={() => setSort(s)} style={{ padding: '5px 10px', borderRadius: 99, fontSize: 11, border: '1px solid #34444a', background: sort === s ? '#ffd23f' : 'transparent', color: sort === s ? '#132019' : '#cfe0d6' }}>{label}</button>
  );

  return (
    <div className="store-backdrop" style={{ position: 'fixed', inset: 0, zIndex: 60, background: '#000a', display: 'grid', placeItems: 'center', padding: 16 }} onClick={onClose}>
      <div className="store-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 620, width: '100%', maxHeight: '88vh', overflowY: 'auto' }}>
        <h2>🏡 Land &amp; monthly goals</h2>
        {err && <p style={{ color: '#efad93' }}>{err}</p>}
        {!data && !err && <p className="store-subtitle">Loading every player's land…</p>}
        {data && (
          <>
            <p className="store-subtitle">Day {data.day} of {data.daysInMonth}. Members' goal is their plan's cash limit; others use a 300-spark rent goal.</p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 8, margin: '10px 0 14px' }}>
              {[
                ['Plots owned', data.totals.plots.toLocaleString()],
                ['Landowners', data.totals.landowners.toLocaleString()],
                ['Hit goal', `${data.totals.goalHit}`],
                ['On pace', `${data.totals.onPace}`],
                ['Members', `${data.totals.members}`],
                ['Rent this month', `${data.totals.monthRent.toLocaleString()} ✨`],
                ['Member cash earned', money(data.totals.monthCashOwed)],
                ['Players listed', `${data.totals.players}`],
              ].map(([k, v]) => (
                <div key={k} style={{ padding: '9px 6px', borderRadius: 12, background: '#17242a', textAlign: 'center' }}>
                  <div style={{ fontSize: 16, fontWeight: 800, color: '#ffe48a' }}>{v}</div>
                  <div style={{ fontSize: 9, letterSpacing: '.08em', textTransform: 'uppercase', opacity: .7 }}>{k}</div>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
              {chip('pct', 'Goal %')}{chip('pace', 'Pace')}{chip('plots', 'Plots')}{chip('rent', 'Rent')}
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search player" style={{ flex: 1, minWidth: 120, padding: '6px 10px', borderRadius: 9, border: '1px solid #34444a', background: '#10181d', color: '#e6eee9', fontSize: 12 }} />
            </div>
            <div style={{ display: 'grid', gap: 10 }}>
              {rows.length === 0 && <p className="store-subtitle">No players with land or memberships yet.</p>}
              {rows.map((r) => (
                <div key={r.user_id} style={{ borderBottom: '1px solid #2b3a40', paddingBottom: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 13 }}>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      <b>{r.name}</b> <span style={{ opacity: .7 }}>· {r.plots} plot{r.plots === 1 ? '' : 's'}{r.boosted ? ` · ⚡${r.boosted}` : ''} · {r.member ? r.plan : 'free'}</span>
                    </span>
                    <b style={{ color: r.pct >= 100 ? '#ffd23f' : '#b9f17b', whiteSpace: 'nowrap' }}>{Math.min(r.pct, 100).toFixed(0)}%</b>
                  </div>
                  <div style={{ margin: '5px 0' }}><Bar pct={anim ? r.pct : 0} proj={anim ? r.projectedPct : 0} /></div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, opacity: .75 }}>
                    <span>{r.member ? `${money(r.progress)} of ${money(r.goal)}` : `${r.progress} of ${r.goal} sparks`} · {r.monthRent} rent this month</span>
                    <span>{r.pct >= 100 ? 'Goal hit 🎉' : r.projectedPct >= 100 ? 'On pace ↑' : `${r.perDay}/day`}</span>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
        <button style={{ marginTop: 16 }} onClick={onClose}>Close</button>
      </div>
    </div>
  );
}
