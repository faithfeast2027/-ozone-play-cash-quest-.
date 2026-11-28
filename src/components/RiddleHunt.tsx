import { useCallback, useEffect, useRef, useState } from 'react';
import { X, Loader2, Lightbulb, MapPin, Compass, Gift, Sparkles, Flag } from 'lucide-react';
import { huntsToday, startHunt, revealHint, checkWarmth, solveRiddle, abandonHunt, WARMTH_TEXT, type Hunt, type HuntsToday, type Warmth } from '@/lib/riddles';
import { Confetti } from '@/components/Celebrations';
import { locationHelp, type GeoErrCode } from '@/lib/geoHelp';
import { sfx, haptic, unlockAudio } from '@/lib/sfx';
import '@/hatchery.css';

// 🧩 AI Riddle Hunt: Ozone hides a riddle at a real place within ~800 m. Walk there, use the
// warmer/colder compass, and open the chest when you arrive (40 play sparks, -10 per hint, min 10).

type Fix = { lat: number; lng: number; acc: number; t: number };
type Props = { onClose: () => void; playerId?: string; onWalletUpdate?: () => void };
const AUTO_CHECK_MS = 12_000;

function ChestReveal({ reward, place, onClose }: { reward: number; place?: string | null; onClose: () => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { const t = window.setTimeout(() => { setOpen(true); sfx.win(); haptic([15, 40, 15, 40, 30]); }, 700); return () => window.clearTimeout(t); }, []);
  return (
    <div className="celebrate-backdrop">
      {open && <Confetti density={200} />}
      <div className="celebrate-card" onClick={(e) => e.stopPropagation()}>
        <div className="celebrate-burst" />
        <p className="celebrate-eyebrow">RIDDLE SOLVED</p>
        <button className={`quest-chest ${open ? 'open' : ''}`} onClick={() => setOpen(true)} aria-label="Open the riddle chest">
          <span className="chest-lid" /><span className="chest-body"><Gift size={30} /></span>
          {open && <span className="chest-rays" />}
        </button>
        <h2>{open ? `+${reward} sparks!` : 'You found it!'}</h2>
        <p className="celebrate-sub">{place ? <>The answer was <b>{place}</b>. </> : null}Play sparks for characters, boosts and gear.</p>
        <button className="arcade-cta" onClick={onClose}>Nice!</button>
      </div>
    </div>
  );
}

export default function RiddleHunt({ onClose, playerId, onWalletUpdate }: Props) {
  const [day, setDay] = useState<HuntsToday | null>(null);
  const [hunt, setHunt] = useState<Hunt | null>(null);
  const [fix, setFix] = useState<Fix | null>(null);
  const [geoErr, setGeoErr] = useState<GeoErrCode | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [warmth, setWarmth] = useState<Warmth | null>(null);
  const [won, setWon] = useState<{ reward: number; place?: string | null } | null>(null);
  const fixRef = useRef<Fix | null>(null); fixRef.current = fix;
  const lastAuto = useRef(0);

  const load = useCallback(() => huntsToday().then((d) => { setDay(d); setHunt(d.active); }).catch((e) => setErr(e.message)), []);
  useEffect(() => { load(); }, [load]);

  // Live GPS while the hunt screen is open.
  useEffect(() => {
    if (!navigator.geolocation) { setGeoErr(2); return; }
    const id = navigator.geolocation.watchPosition(
      (p) => { setGeoErr(null); setFix({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, t: Date.now() }); },
      (e) => setGeoErr((e.code as GeoErrCode) || 2),
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, []);

  const doCheck = useCallback(async (manual = false) => {
    const f = fixRef.current; if (!hunt || !f) return;
    lastAuto.current = Date.now();
    try {
      const r = await checkWarmth(hunt.id, f.lat, f.lng, f.acc);
      if (r.signal === 'wait') { if (manual) setNote(`Compass recharging… ${r.retry_in ?? 5}s`); return; }
      setWarmth(r.signal); setNote('');
      if (r.signal === 'warmer' || r.signal === 'hot') { sfx.coin(r.signal === 'hot' ? 6 : 2); haptic(12); }
      else if (r.signal === 'here') { sfx.levelUp(); haptic([20, 40, 20]); }
      else if (r.signal === 'colder') sfx.tap();
    } catch (e) { if (manual) setErr(e instanceof Error ? e.message : String(e)); }
  }, [hunt]);

  // Auto compass ping every ~12 s while hunting.
  useEffect(() => {
    if (!hunt || hunt.status !== 'active') return;
    const t = window.setInterval(() => { if (fixRef.current && Date.now() - lastAuto.current >= AUTO_CHECK_MS - 500) doCheck(); }, 2000);
    return () => window.clearInterval(t);
  }, [hunt, doCheck]);

  const start = async () => {
    unlockAudio(); setErr(''); setNote(''); setWarmth(null);
    const f = fixRef.current;
    if (!f) { setErr(geoErr ? locationHelp(geoErr) : 'Waiting for your location… make sure location is on.'); return; }
    setBusy('start');
    try {
      const r = await startHunt(f.lat, f.lng, f.acc);
      setHunt(r.hunt); sfx.start(); lastAuto.current = Date.now();
      load();
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); sfx.over(); } finally { setBusy(null); }
  };

  const hint = async () => {
    if (!hunt) return; unlockAudio(); setBusy('hint'); setErr('');
    try { setHunt(await revealHint(hunt.id)); sfx.pop(); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(null); }
  };

  const solve = async () => {
    const f = fixRef.current; if (!hunt) return;
    if (!f) { setErr('Waiting for your location…'); return; }
    unlockAudio(); setBusy('solve'); setErr(''); setNote('');
    try {
      const r = await solveRiddle(hunt.id, f.lat, f.lng, f.acc, playerId);
      if (r.solved) { setWon({ reward: r.reward ?? 0, place: r.hunt?.place }); onWalletUpdate?.(); setHunt(null); load(); }
      else { setNote(r.hot ? 'So close! It\'s within a short walk. Look around.' : 'Not here yet. Follow the compass!'); sfx.tap(); }
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); sfx.over(); } finally { setBusy(null); }
  };

  const skip = async () => {
    if (!hunt || !confirm('Skip this riddle? It still counts toward today\'s 3 hunts.')) return;
    setBusy('skip');
    try { const h = await abandonHunt(hunt.id); setNote(h.place ? `The answer was ${h.place}.` : ''); setHunt(null); setWarmth(null); load(); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(null); }
  };

  const left = day ? Math.max(0, day.max - day.used) : 0;
  const w = warmth ? WARMTH_TEXT[warmth] : null;

  return (
    <div className="modal-backdrop rx-backdrop" onClick={onClose}>
      <div className="store-modal rx-modal" onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose} aria-label="Close Riddle Hunt"><X size={17} /></button>
        <p className="eyebrow">🧩 RIDDLE HUNT / REAL PLACES NEAR YOU</p>
        <h2>Solve it with your feet.</h2>
        <p className="store-subtitle">Ozone hides a riddle at a real spot within a 10-minute walk. Figure it out, walk there, and open the chest: 40 play sparks, minus 10 per hint (min 10). 3 hunts a day.</p>

        {err && <div className="checkout-error">{err}</div>}
        {note && <div className="hx-toast" role="status">{note}</div>}

        <div className="rx-gps">
          <MapPin size={13} />
          {fix ? <span>GPS locked · ±{Math.round(fix.acc)} m</span> : geoErr ? <span>{locationHelp(geoErr)}</span> : <span>Finding you…</span>}
        </div>

        {!day ? <div className="hx-loading"><Loader2 className="spin" size={18} /> Loading riddles…</div> : !hunt ? (
          <div className="rx-start">
            <div className="rx-orb" aria-hidden>🧩</div>
            <strong>{left > 0 ? `${left} of ${day.max} hunts left today` : 'All riddles solved for today'}</strong>
            <small>{left > 0 ? 'Ozone picks a park, cafe, library, mural or landmark near you.' : 'New riddles at midnight ET.'}</small>
            <button className="primary-button full" onClick={start} disabled={left === 0 || busy === 'start' || !fix}>
              {busy === 'start' ? <><Loader2 className="spin" size={15} /> Ozone is writing your riddle…</> : <><Sparkles size={15} /> Start a riddle hunt</>}
            </button>
            <p className="hx-note">Stay on sidewalks and public paths, watch for traffic, and only visit places that are open to the public.</p>
          </div>
        ) : (
          <div className="rx-active">
            <div className="rx-riddle">
              <img src="/assets/ar/ozone.webp" alt="" className="rx-ozone" />
              <p>{hunt.riddle}</p>
            </div>
            <div className="rx-meta">
              <span>📍 Hidden within ~{hunt.hint_radius_m} m of where you started</span>
              <span className="rx-reward"><Gift size={12} /> Chest: {hunt.reward_now} sparks</span>
            </div>

            <div className={`rx-compass tone-${w?.tone ?? 'neutral'}`}>
              <span className="rx-needle" aria-hidden><Compass size={34} /></span>
              <div><strong>{w ? `${w.icon} ${w.label}` : '📡 Start walking. The compass pings every few seconds.'}</strong><small>Warmer or colder compared with your last ping. It never shows the spot.</small></div>
              <button className="boost-button rx-ping" onClick={() => doCheck(true)} disabled={!fix}>Ping</button>
            </div>

            {hunt.hints.length > 0 && (
              <ol className="rx-hints">{hunt.hints.map((h, i) => <li key={i}><Lightbulb size={12} /> {h}</li>)}</ol>
            )}
            <div className="rx-actions">
              <button className="boost-button" onClick={hint} disabled={busy === 'hint' || hunt.hints_used >= hunt.max_hints}>
                <Lightbulb size={14} /> {hunt.hints_used >= hunt.max_hints ? 'No hints left' : `Hint ${hunt.hints_used + 1}/${hunt.max_hints} (chest -10)`}
              </button>
              <button className="primary-button full rx-solve" onClick={solve} disabled={busy === 'solve' || !fix}>
                {busy === 'solve' ? <Loader2 className="spin" size={15} /> : <Gift size={15} />} I'm here! Open the chest
              </button>
              <button className="rx-skip" onClick={skip} disabled={busy === 'skip'}><Flag size={12} /> Skip this riddle</button>
            </div>
          </div>
        )}

        {day && day.history.length > 0 && !hunt && (
          <div className="rx-history">
            <strong>Recent hunts</strong>
            {day.history.slice(0, 6).map((h) => (
              <div key={h.id} className="rx-hist-row">
                <span>{h.status === 'solved' ? '✅' : h.status === 'expired' ? '⌛' : '🏳️'}</span>
                <span>{h.place ?? 'Mystery spot'}</span>
                <span>{h.status === 'solved' ? `+${h.reward ?? 0}` : h.status}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      {won && <ChestReveal reward={won.reward} place={won.place} onClose={() => setWon(null)} />}
    </div>
  );
}
