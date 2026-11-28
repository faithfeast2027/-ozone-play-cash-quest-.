import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { createPortal } from 'react-dom';
import maplibregl from 'maplibre-gl';
import { Loader2 } from 'lucide-react';
import { sfx, haptic } from '@/lib/sfx';
import {
  BOUNTY_RANGE_M, bearingTo, claimGoldenBounty, createGoldenBounty, distM, endGoldenBounty, fmtDollars, fmtLeft, fmtMiles,
  isLive, pickBounty, refreshBounties, useGoldenBounties, useNow, type BountyClaim, type BountyFix, type GoldenBounty,
} from '@/lib/goldenBounty';
import '@/golden-bounty.css';

// ---------------- shared claim + celebration ----------------
function useBountyClaimer(onWin?: () => void) {
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<BountyClaim | null>(null);
  const [burst, setBurst] = useState<{ x: number; y: number; n: number; amount: number } | null>(null);
  const timer = useRef<number | null>(null);
  const say = useCallback((r: BountyClaim) => {
    setToast(r);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(null), r.ok ? 6500 : 4000);
  }, []);
  const claim = useCallback(async (b: GoldenBounty, fix: BountyFix | null, at?: { x: number; y: number }) => {
    if (busy) return;
    if (!fix) { say({ ok: false, text: 'Turn on location to claim the Golden Bounty.' }); return; }
    const d = distM(fix.lat, fix.lng, b.lat, b.lng);
    if (d > BOUNTY_RANGE_M + Math.min(fix.acc, 20)) { sfx.tap(); haptic(8); say({ ok: false, text: `Walk closer — ${fmtMiles(d)} to the Golden Bounty` }); return; }
    setBusy(true);
    const r = await claimGoldenBounty(b, fix);
    setBusy(false);
    say(r);
    if (r.ok) {
      sfx.claim(); window.setTimeout(() => sfx.coin(6), 110); window.setTimeout(() => sfx.ching(), 240); window.setTimeout(() => sfx.win(), 520);
      haptic([30, 40, 30, 40, 60]);
      setBurst({ x: at?.x ?? window.innerWidth / 2, y: at?.y ?? window.innerHeight / 2, n: Date.now(), amount: r.amount ?? b.amount });
      window.setTimeout(() => setBurst(null), 1700);
      onWin?.();
    } else { sfx.hit(); haptic(30); }
  }, [busy, onWin, say]);
  return { busy, toast, setToast, burst, claim };
}

function GoldBurst({ burst }: { burst: { x: number; y: number; n: number; amount: number } | null }) {
  if (!burst) return null;
  return (
    <div className="gb-burst" key={burst.n} style={{ left: burst.x, top: burst.y }}>
      {Array.from({ length: 18 }).map((_, i) => <i key={i} style={{ ['--a' as string]: `${i * 20}deg`, ['--d' as string]: `${70 + (i % 3) * 28}px` }} />)}
      {Array.from({ length: 6 }).map((_, i) => <b key={i} style={{ ['--a' as string]: `${i * 60 + 15}deg` }}>🪙</b>)}
      <strong>+{fmtDollars(burst.amount)}</strong>
    </div>
  );
}

function BountyToast({ toast, onClose, className = '' }: { toast: BountyClaim | null; onClose: () => void; className?: string }) {
  if (!toast) return null;
  return <div className={`gb-toast ${toast.ok ? 'ok' : 'bad'} ${className}`} onClick={onClose}>{toast.text}</div>;
}

// ---------------- Explore banner ----------------
export function GoldenBountyBanner({ pos, onOpen }: { pos: { latitude: number; longitude: number } | null; onOpen: () => void }) {
  const list = useGoldenBounties();
  const now = useNow();
  const p = pos ? { lat: pos.latitude, lng: pos.longitude } : null;
  const b = pickBounty(list, p, now, 20);
  if (!b) return null;
  const live = isLive(b, now);
  const dist = p ? fmtMiles(distM(p.lat, p.lng, b.lat, b.lng)) : null;
  return (
    <button type="button" className={`gb-banner ${live ? 'live' : 'claimed'}`} onClick={() => { sfx.tap(); onOpen(); }}>
      <span className="gb-banner-coin">💰</span>
      <span className="gb-banner-main">
        {live
          ? <><b>Golden Bounty live</b><small>{fmtDollars(b.amount)}{dist ? ` · ${dist}` : ''} · {fmtLeft(new Date(b.expires_at).getTime() - now)} left</small></>
          : <><b>Golden Bounty claimed</b><small>Claimed by {b.claimed_by_name || 'a player'} · watch for the next drop</small></>}
      </span>
      {live && <span className="gb-banner-go">Open map ›</span>}
    </button>
  );
}

// ---------------- Live Map marker + card ----------------
export function GoldenBountyMapLayer({ mapRef, fix, onWalletUpdate }: {
  mapRef: MutableRefObject<maplibregl.Map | null>;
  fix: BountyFix | null;
  onWalletUpdate: () => void;
}) {
  const list = useGoldenBounties();
  const now = useNow();
  const b = pickBounty(list, fix, now, 30);
  const [map, setMap] = useState<maplibregl.Map | null>(null);
  const [el] = useState(() => { const d = document.createElement('div'); d.className = 'gb-marker-host'; return d; });
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const tapRef = useRef<() => void>(() => {});
  const flewTo = useRef<string | null>(null);
  const { busy, toast, setToast, burst, claim } = useBountyClaimer(onWalletUpdate);

  // LiveMap builds its map in its own effect (after ours), so wait for it.
  useEffect(() => {
    if (map) return;
    const t = window.setInterval(() => { if (mapRef.current) { setMap(mapRef.current); window.clearInterval(t); } }, 300);
    return () => window.clearInterval(t);
  }, [map, mapRef]);

  useEffect(() => {
    // Native listeners: keep marker taps from also selecting the map cell underneath.
    const onTap = (e: Event) => { e.stopPropagation(); tapRef.current(); };
    const stop = (e: Event) => e.stopPropagation();
    el.addEventListener('click', onTap);
    (['mousedown', 'touchstart', 'touchend'] as const).forEach((t) => el.addEventListener(t, stop, { passive: true }));
    return () => { el.removeEventListener('click', onTap); (['mousedown', 'touchstart', 'touchend'] as const).forEach((t) => el.removeEventListener(t, stop)); };
  }, [el]);

  useEffect(() => {
    if (!map || !b) { markerRef.current?.remove(); markerRef.current = null; return; }
    if (!markerRef.current) markerRef.current = new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([b.lng, b.lat]).addTo(map);
    else markerRef.current.setLngLat([b.lng, b.lat]);
  }, [map, b, el]);
  useEffect(() => () => { markerRef.current?.remove(); markerRef.current = null; }, []);

  // Opened from the bounty push / banner without a GPS fix yet: show the bounty once.
  useEffect(() => {
    if (!map || !b || !isLive(b) || flewTo.current === b.id || fix) return;
    flewTo.current = b.id;
    map.flyTo({ center: [b.lng, b.lat], zoom: 16.5, duration: 1400 });
  }, [map, b, fix]);

  const flyTo = () => { if (b && map) map.flyTo({ center: [b.lng, b.lat], zoom: 18, pitch: 55, duration: 1200 }); };
  const live = !!b && isLive(b, now);
  const dist = b && fix ? distM(fix.lat, fix.lng, b.lat, b.lng) : null;
  const inRange = live && dist != null && dist <= BOUNTY_RANGE_M;
  tapRef.current = () => {
    if (!b) return;
    if (inRange) { const r = el.getBoundingClientRect(); void claim(b, fix, { x: r.left + r.width / 2, y: r.top + r.height / 3 }); }
    else { flyTo(); setToast({ ok: live, text: live ? (dist != null ? `💰 ${fmtDollars(b.amount)} Golden Bounty · ${fmtMiles(dist)} away. First one there wins it.` : '💰 Turn on location to race for the Golden Bounty.') : `Claimed by ${b.claimed_by_name || 'a player'}` }); }
  };

  if (!b) return null;
  return (
    <>
      {createPortal(
        <div className={`gb-marker ${live ? 'live' : 'claimed'} ${inRange ? 'in-range' : ''}`}>
          <span className="gb-marker-ring" /><span className="gb-marker-ring r2" />
          <span className="gb-marker-coin">{busy ? <Loader2 className="spin" size={22} /> : '💰'}</span>
          <span className="gb-marker-label">{live ? `${fmtDollars(b.amount)} · ${fmtLeft(new Date(b.expires_at).getTime() - now)}` : `Claimed by ${b.claimed_by_name || 'a player'}`}</span>
        </div>,
        el,
      )}
      <div className={`gb-card ${live ? 'live' : 'claimed'}`}>
        <span className="gb-card-coin">💰</span>
        <span className="gb-card-main">
          <b>{live ? `GOLDEN BOUNTY · ${fmtDollars(b.amount)}` : 'GOLDEN BOUNTY CLAIMED'}</b>
          <small>{live ? `${dist != null ? fmtMiles(dist) + ' · ' : ''}${fmtLeft(new Date(b.expires_at).getTime() - now)} left · first one there wins` : `Claimed by ${b.claimed_by_name || 'a player'}`}</small>
        </span>
        {live && (inRange
          ? <button className="gb-card-btn claim" disabled={busy} onClick={(e) => claim(b, fix, { x: e.clientX, y: e.clientY })}>{busy ? <Loader2 className="spin" size={14} /> : `Claim ${fmtDollars(b.amount)}`}</button>
          : <button className="gb-card-btn" onClick={flyTo}>Show</button>)}
      </div>
      <BountyToast toast={toast} onClose={() => setToast(null)} className="gb-toast-map" />
      <GoldBurst burst={burst} />
    </>
  );
}

// ---------------- AR: gold gem on the camera view ----------------
const FOV = 60;
const wrap180 = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;
const AR_NEAR_M = 1609;

export function ARBountyGem({ fix, heading, onWin }: { fix: BountyFix | null; heading: number; onWin?: () => void }) {
  const list = useGoldenBounties();
  const now = useNow();
  const b = fix ? pickBounty(list, fix, now, 30) : null;
  const { busy, toast, setToast, burst, claim } = useBountyClaimer(onWin);
  if (!b || !fix) return <><BountyToast toast={toast} onClose={() => setToast(null)} /><GoldBurst burst={burst} /></>;
  const live = isLive(b, now);
  const dist = distM(fix.lat, fix.lng, b.lat, b.lng);
  const rel = wrap180(bearingTo(fix.lat, fix.lng, b.lat, b.lng) - heading);
  const inView = Math.abs(rel) <= FOV / 2 + 4;
  const inRange = live && dist <= BOUNTY_RANGE_M;
  const near = Math.max(0, Math.min(1, 1 - Math.log10(Math.max(10, dist)) / Math.log10(AR_NEAR_M) + 0.32));
  const size = 70 + near * 80 + (inRange ? 24 : 0);
  return (
    <>
      {live && inView && (
        <button className={`gb-ar-gem ${inRange ? 'in-range' : ''}`}
          style={{ left: `${50 + (rel / FOV) * 100}%`, top: `calc(var(--horizon) - ${22 - (1 - near) * 9}%)`, width: size, height: size }}
          onClick={(e) => claim(b, fix, { x: e.clientX, y: e.clientY })}
          aria-label={`Golden Bounty, ${fmtMiles(dist)}, ${fmtDollars(b.amount)}`}>
          <span className="gb-ar-glow" />
          <span className="gb-ar-core">{busy ? <Loader2 className="spin" size={20} /> : <span>$</span>}</span>
          <span className="gb-ar-label">
            <b>💰 GOLDEN BOUNTY · {fmtDollars(b.amount)}</b>
            <small>{inRange ? 'Tap to claim it!' : `${fmtMiles(dist)} · ${fmtLeft(new Date(b.expires_at).getTime() - now)} left`}</small>
          </span>
        </button>
      )}
      <div className={`gb-ar-chip ${live ? '' : 'claimed'}`} onClick={() => setToast({ ok: live, text: live ? `Golden Bounty is ${fmtMiles(dist)} away${inView ? ' — straight ahead' : ` — turn ${rel < 0 ? 'left' : 'right'} ${Math.round(Math.abs(rel))}°`}` : `Claimed by ${b.claimed_by_name || 'a player'}` })}>
        💰 {live ? <>{fmtDollars(b.amount)} bounty · {fmtMiles(dist)}{!inView ? <> · {rel < 0 ? '◀' : '▶'}</> : null}</> : <>Claimed by {b.claimed_by_name || 'a player'}</>}
      </div>
      <BountyToast toast={toast} onClose={() => setToast(null)} />
      <GoldBurst burst={burst} />
    </>
  );
}

/** Gold row pinned at the top of the AR drop list. */
export function ARBountyRow({ fix, onWin }: { fix: BountyFix | null; onWin?: () => void }) {
  const list = useGoldenBounties();
  const now = useNow();
  const b = fix ? pickBounty(list, fix, now, 30) : null;
  const { busy, toast, setToast, burst, claim } = useBountyClaimer(onWin);
  if (!b || !fix) return null;
  const live = isLive(b, now);
  const dist = distM(fix.lat, fix.lng, b.lat, b.lng);
  const inRange = live && dist <= BOUNTY_RANGE_M;
  return (
    <>
      <button className={`ar-row gb-ar-row ${inRange ? 'in-range' : ''} ${live ? '' : 'claimed'}`} disabled={!live}
        onClick={(e) => claim(b, fix, { x: e.clientX, y: e.clientY })}>
        <span className="gb-ar-row-gem">$</span>
        <span className="ar-row-main"><b>💰 Golden Bounty · {fmtDollars(b.amount)}</b><small>{live ? `Cash-eligible · ${fmtLeft(new Date(b.expires_at).getTime() - now)} left · first one wins` : `Claimed by ${b.claimed_by_name || 'a player'}`}</small></span>
        <span className="ar-row-act">{busy ? <Loader2 className="spin" size={14} /> : !live ? 'Gone' : inRange ? 'Claim' : fmtMiles(dist)}</span>
      </button>
      <BountyToast toast={toast} onClose={() => setToast(null)} />
      <GoldBurst burst={burst} />
    </>
  );
}

// ---------------- Admin modal ----------------
const inputStyle = { width: '100%', boxSizing: 'border-box' as const, padding: '9px 11px', borderRadius: 10, border: '1px solid #34444a', background: '#10181d', color: '#e6eee9', fontSize: 13 };

export function GoldenBountyAdmin({ onClose }: { onClose: () => void }) {
  const list = useGoldenBounties();
  const now = useNow();
  const [form, setForm] = useState({ coords: '', amount: '200', minutes: '60' });
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  useEffect(() => { refreshBounties(); }, []);
  const here = () => navigator.geolocation.getCurrentPosition(
    (p) => setForm((f) => ({ ...f, coords: `${p.coords.latitude.toFixed(6)}, ${p.coords.longitude.toFixed(6)}` })),
    () => alert('Location unavailable'), { enableHighAccuracy: true },
  );
  const drop = async () => {
    const [la, ln] = form.coords.split(',').map((x) => parseFloat(x.trim()));
    const amount = parseInt(form.amount, 10), minutes = parseInt(form.minutes, 10) || 60;
    if (Number.isNaN(la) || Number.isNaN(ln)) { alert('Tap Here or paste lat, lng.'); return; }
    if (!(amount >= 1 && amount <= 500)) { alert('Amount must be 1-500 sparks.'); return; }
    if (!confirm(`Drop a ${fmtDollars(amount)} Golden Bounty (${amount} cash-eligible sparks) for ${minutes} min and push it to everyone?`)) return;
    setBusy(true); setStatus(null);
    try {
      const { push } = await createGoldenBounty(la, ln, amount, minutes);
      setStatus(`Bounty is live. ${push}`);
      setForm({ coords: '', amount: '200', minutes: '60' });
    } catch (e) { alert(e instanceof Error ? e.message : 'Could not drop bounty'); }
    setBusy(false);
  };
  const end = async (id: string) => { if (!confirm('End this Golden Bounty now?')) return; try { await endGoldenBounty(id); } catch (e) { alert(e instanceof Error ? e.message : 'Failed'); } };
  return (
    <div className="store-backdrop" style={{ position: 'fixed', inset: 0, zIndex: 60, background: '#000a', display: 'grid', placeItems: 'center', padding: 16 }} onClick={onClose}>
      <div className="store-modal" onClick={(e) => e.stopPropagation()}>
        <h2>💰 Golden Bounty</h2>
        <p className="store-subtitle">Drop a live cash-eligible prize. Every player with drop alerts gets a push; the first one to reach the spot (within 60 m) wins it. It comes out of your pocket: 100 sparks = $1.</p>
        <div style={{ display: 'grid', gap: 8 }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <input style={inputStyle} placeholder="lat, lng (paste from Google Maps)" value={form.coords} onChange={(e) => setForm({ ...form, coords: e.target.value })} />
            <button onClick={here}>Here</button>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <label style={{ fontSize: 11, flex: 1 }}>Sparks (max 500)<input style={inputStyle} type="number" min="1" max="500" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></label>
            <label style={{ fontSize: 11, flex: 1 }}>Expires in (min)<input style={inputStyle} type="number" min="5" max="1440" value={form.minutes} onChange={(e) => setForm({ ...form, minutes: e.target.value })} /></label>
          </div>
          <button className="primary-button" onClick={drop} disabled={busy}>{busy ? <Loader2 className="spin" size={15} /> : `Drop ${fmtDollars(parseInt(form.amount, 10) || 0)} bounty`}</button>
          {status && <span style={{ fontSize: 12, color: '#ffd23f' }}>{status}</span>}
        </div>
        <div style={{ display: 'grid', gap: 8, marginTop: 14 }}>
          {list.length === 0 && <span style={{ fontSize: 12, opacity: .7 }}>No bounties in the last 24 h.</span>}
          {list.map((b) => {
            const live = isLive(b, now);
            return (
              <div key={b.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, fontSize: 12, borderBottom: '1px solid #2b3a40', paddingBottom: 6 }}>
                <span>💰 <b>{fmtDollars(b.amount)}</b> · {live ? <span style={{ color: '#ffd23f' }}>live · {fmtLeft(new Date(b.expires_at).getTime() - now)} left</span> : b.claimed_by ? <>won by <b>{b.claimed_by_name || 'a player'}</b> {b.claimed_at ? new Date(b.claimed_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : ''}</> : <span style={{ opacity: .6 }}>expired</span>}
                  <br /><small style={{ opacity: .6 }}>{b.lat.toFixed(5)}, {b.lng.toFixed(5)} · {new Date(b.created_at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</small></span>
                {live && <button onClick={() => end(b.id)}>End</button>}
              </div>
            );
          })}
        </div>
        <button style={{ marginTop: 16 }} onClick={onClose}>Close</button>
      </div>
    </div>
  );
}
