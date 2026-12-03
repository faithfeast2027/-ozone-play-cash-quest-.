import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X, Loader2, Egg as EggIcon, MapPin, Moon, CloudRain, Sparkles, Check } from 'lucide-react';
import {
  fetchHatchery, claimDailyEgg, startIncubation, hatchEgg, setBuddyLook, walkedPct, checkinsDone, checkinsNeeded, checkinLabel, variantFilter, variantName, isBuddy,
  TIER_INFO, CREATURE_INFO, AURA_INFO, EGG_EVENT, type Egg, type EggTier, type HatcheryState, type Creature, type VariantColor, type Aura,
} from '@/lib/hatchery';
import { useWeather } from '@/components/ARWeather';
import { getPositionWithFallback } from '@/lib/geoHelp';
import { Confetti } from '@/components/Celebrations';
import { sfx, haptic, unlockAudio } from '@/lib/sfx';
import { useA11y } from '@/lib/a11y';
import '@/hatchery.css';

// 🥚 Hatchery: claim a free egg a day, find more on Live Map check-ins, incubate up to 3,
// and check in on the Live Map (each check-in = 0.5 km of egg credit) to hatch buddy variants and two hatch-only creatures.

/** Render a full-screen modal at the app root (keeps the theme class, escapes blurred/clipped panels). */
export const toAppRoot = (node: ReactNode) => createPortal(node, document.querySelector('main.app-shell') ?? document.body);

// ---------- art ----------
export function EggArt({ tier, condition, size = 64, wobble = false, cracks = 0 }: { tier: EggTier; condition?: 'night' | 'rain' | null; size?: number; wobble?: boolean; cracks?: number }) {
  const t = TIER_INFO[tier];
  const id = `eg-${tier}-${condition ?? 'n'}`;
  return (
    <span className={`hx-egg ${wobble ? 'wobble' : ''} tier-${tier}`} style={{ width: size, height: size * 1.25, ['--egg-glow' as string]: t.color }}>
      <svg viewBox="0 0 80 100" width={size} height={size * 1.25} aria-hidden>
        <defs>
          <radialGradient id={id} cx="35%" cy="30%" r="75%">
            <stop offset="0" stopColor="#ffffff" />
            <stop offset=".45" stopColor={condition === 'night' ? '#cbbcff' : condition === 'rain' ? '#bfe4ff' : '#fff6ea'} />
            <stop offset="1" stopColor={t.color} />
          </radialGradient>
        </defs>
        <path d="M40 4 C62 4 76 40 76 62 C76 84 60 96 40 96 C20 96 4 84 4 62 C4 40 18 4 40 4 Z" fill={`url(#${id})`} stroke="rgba(0,0,0,.25)" strokeWidth="1.5" />
        <circle cx="26" cy="40" r="6" fill={t.spot} opacity=".75" />
        <circle cx="54" cy="58" r="8" fill={t.spot} opacity=".7" />
        <circle cx="34" cy="74" r="4.5" fill={t.spot} opacity=".65" />
        {tier === 'legendary' && <path d="M40 22 l4 9 10 1 -8 6 3 10 -9 -6 -9 6 3 -10 -8 -6 10 -1 z" fill="#fff" opacity=".85" />}
        {cracks >= 1 && <path d="M18 52 L28 46 L34 55 L42 47 L50 56 L58 48 L64 54" stroke="#3a2a16" strokeWidth="2.5" fill="none" strokeLinejoin="round" />}
        {cracks >= 2 && <path d="M30 30 L36 36 L32 42 M52 70 L46 76 L52 82" stroke="#3a2a16" strokeWidth="2" fill="none" />}
      </svg>
      {condition === 'night' && <i className="hx-egg-badge" title="Hatches at night">🌙</i>}
      {condition === 'rain' && <i className="hx-egg-badge" title="Loves the rain">🌧️</i>}
    </span>
  );
}

function ZephySvg() {
  return (
    <svg viewBox="0 0 100 100" aria-hidden className="hx-svg-creature">
      <defs><radialGradient id="zg" cx="40%" cy="35%" r="70%"><stop offset="0" stopColor="#ffffff" /><stop offset=".6" stopColor="#bdf5ff" /><stop offset="1" stopColor="#57c7e8" /></radialGradient></defs>
      <g className="hx-bob">
        <path d="M22 62 C10 62 8 44 22 42 C22 26 42 20 50 32 C58 18 82 24 80 42 C94 44 92 64 78 64 Z" fill="url(#zg)" stroke="#2b8fb0" strokeWidth="2" />
        <circle cx="40" cy="48" r="5" fill="#123" /><circle cx="60" cy="48" r="5" fill="#123" />
        <circle cx="41.5" cy="46.5" r="1.6" fill="#fff" /><circle cx="61.5" cy="46.5" r="1.6" fill="#fff" />
        <path d="M45 56 Q50 61 55 56" stroke="#123" strokeWidth="2.4" fill="none" strokeLinecap="round" />
        <circle cx="32" cy="55" r="4" fill="#ff9fc8" opacity=".7" /><circle cx="68" cy="55" r="4" fill="#ff9fc8" opacity=".7" />
        <path d="M30 70 q4 8 0 14 M50 70 q4 8 0 16 M70 70 q4 8 0 14" stroke="#7fdcf5" strokeWidth="3" fill="none" strokeLinecap="round" className="hx-wisp" />
      </g>
    </svg>
  );
}
function LumoSvg() {
  return (
    <svg viewBox="0 0 100 100" aria-hidden className="hx-svg-creature">
      <defs><radialGradient id="lg" cx="45%" cy="30%" r="70%"><stop offset="0" stopColor="#fff3ff" /><stop offset=".55" stopColor="#ff9ff0" /><stop offset="1" stopColor="#b44dff" /></radialGradient></defs>
      <g className="hx-bob">
        <path d="M18 52 C18 26 34 14 50 14 C66 14 82 26 82 52 Q74 48 66 54 Q58 48 50 54 Q42 48 34 54 Q26 48 18 52 Z" fill="url(#lg)" stroke="#8a2fc4" strokeWidth="2" />
        <circle cx="40" cy="36" r="4.5" fill="#2a0b3a" /><circle cx="60" cy="36" r="4.5" fill="#2a0b3a" />
        <circle cx="41.4" cy="34.6" r="1.5" fill="#fff" /><circle cx="61.4" cy="34.6" r="1.5" fill="#fff" />
        <path d="M46 43 Q50 47 54 43" stroke="#2a0b3a" strokeWidth="2.2" fill="none" strokeLinecap="round" />
        {[26, 38, 50, 62, 74].map((x, i) => <path key={x} className="hx-tentacle" style={{ animationDelay: `${i * 0.15}s` }} d={`M${x} 54 q-5 10 0 18 q5 8 0 16`} stroke="#e27bff" strokeWidth="3" fill="none" strokeLinecap="round" />)}
        <circle cx="50" cy="24" r="3" fill="#fff" className="hx-glowdot" />
      </g>
    </svg>
  );
}

export function CreatureArt({ creature, color, aura, shiny, size = 96 }: { creature: Creature; color?: VariantColor | null; aura?: Aura | null; shiny?: boolean; size?: number }) {
  const info = CREATURE_INFO[creature];
  const filter = variantFilter({ color: color ?? 'classic', aura: aura ?? null, shiny: !!shiny }, 'drop-shadow(0 4px 8px rgba(0,0,0,.4))');
  return (
    <span className={`hx-creature ${shiny ? 'shiny' : ''}`} style={{ width: size, height: size, ['--aura' as string]: aura ? AURA_INFO[aura].color : 'transparent' }}>
      {aura && <i className="hx-aura-ring" aria-hidden />}
      <span className="hx-creature-inner" style={{ filter }}>
        {info.img ? <img src={info.img} alt={info.name} draggable={false} /> : creature === 'zephy' ? <ZephySvg /> : <LumoSvg />}
      </span>
      {shiny && <i className="hx-shine" aria-hidden>✦</i>}
    </span>
  );
}

// ---------- hatch animation ----------
function HatchOverlay({ egg, result, onDone }: { egg: Egg; result: Egg | null; onDone: () => void }) {
  const reduced = useA11y().reduceMotion;
  const [phase, setPhase] = useState<'wobble' | 'crack' | 'burst' | 'reveal'>(reduced ? 'reveal' : 'wobble');
  useEffect(() => {
    if (reduced) return;
    const ts: number[] = [];
    [0, 350, 700, 1050].forEach((d) => ts.push(window.setTimeout(() => { sfx.tick(); haptic(8); }, d)));
    ts.push(window.setTimeout(() => { setPhase('crack'); sfx.pop(); haptic([10, 30, 10]); }, 1400));
    ts.push(window.setTimeout(() => { sfx.pop(true); haptic(20); }, 2000));
    return () => ts.forEach((t) => window.clearTimeout(t));
  }, [reduced]);
  // reveal waits for the server result
  useEffect(() => {
    if (!result || phase === 'reveal') return;
    if (phase === 'crack' || reduced) {
      const t = window.setTimeout(() => { setPhase('burst'); sfx.whoosh(); }, 900);
      const t2 = window.setTimeout(() => { setPhase('reveal'); sfx.levelUp(); haptic([20, 50, 20, 50, 40]); }, 1500);
      return () => { window.clearTimeout(t); window.clearTimeout(t2); };
    }
  }, [result, phase, reduced]);
  const r = result;
  return (
    <div className="celebrate-backdrop hx-hatch-backdrop" onClick={phase === 'reveal' ? onDone : undefined}>
      {phase === 'reveal' && <Confetti density={r?.shiny ? 260 : 170} />}
      <div className="celebrate-card hx-hatch-card" onClick={(e) => e.stopPropagation()}>
        <p className="celebrate-eyebrow">{phase === 'reveal' ? 'IT HATCHED!' : `${TIER_INFO[egg.tier].name.toUpperCase()} EGG`}</p>
        <div className={`hx-stage ${phase}`}>
          {(phase === 'burst' || phase === 'reveal') && <span className="hx-burst" aria-hidden />}
          {phase !== 'reveal' && <EggArt tier={egg.tier} condition={egg.condition} size={120} wobble={phase === 'wobble' || phase === 'crack'} cracks={phase === 'wobble' ? 0 : 2} />}
          {phase === 'reveal' && r?.creature && <span className="hx-pop"><CreatureArt creature={r.creature} color={r.color} aura={r.aura} shiny={r.shiny} size={150} /></span>}
        </div>
        {phase === 'reveal' && r?.creature ? (
          <>
            <h2>{variantName(r)} {CREATURE_INFO[r.creature].name}!</h2>
            <p className="celebrate-sub">{r.shiny ? '✨ A shiny! Super rare. ' : ''}{isBuddy(r.creature) ? 'Added to your Hatchery. Wear this look on your AR buddy!' : `${CREATURE_INFO[r.creature].blurb}. Added to your Hatchery.`}</p>
            <button className="arcade-cta" onClick={onDone}>Awesome</button>
          </>
        ) : (
          <><h2>Something is hatching…</h2><p className="celebrate-sub">{phase === 'wobble' ? 'The egg is wiggling!' : 'Crack… crack…'}</p></>
        )}
      </div>
    </div>
  );
}

// ---------- main ----------
type Props = { onClose: () => void };

export default function Hatchery({ onClose }: Props) {
  const [s, setS] = useState<HatcheryState | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState('');
  const [hatching, setHatching] = useState<{ egg: Egg; result: Egg | null } | null>(null);
  const [tab, setTab] = useState<'eggs' | 'collection'>('eggs');
  const [pos, setPos] = useState<{ lat: number; lng: number } | null>(null);

  const load = useCallback(() => fetchHatchery().then((x) => { setS(x); setErr(''); }).catch((e) => setErr(e.message)), []);
  useEffect(() => { load(); const f = () => load(); window.addEventListener(EGG_EVENT, f); return () => window.removeEventListener(EGG_EVENT, f); }, [load]);

  const incubating = useMemo(() => (s?.eggs ?? []).filter((e) => e.status === 'incubating'), [s]);
  const stored = useMemo(() => (s?.eggs ?? []).filter((e) => e.status === 'stored'), [s]);
  // Rain eggs: read the real local weather (Open-Meteo, same helper as the AR view). Cosmetic only.
  const needsWeather = incubating.some((e) => e.condition === 'rain');
  useEffect(() => { if (needsWeather && !pos) getPositionWithFallback((c) => setPos({ lat: c.latitude, lng: c.longitude }), () => {}); }, [needsWeather, pos]);
  const weather = useWeather(pos?.lat, pos?.lng);
  const raining = weather?.kind === 'rain' || weather?.kind === 'storm';

  const flash = (t: string) => { setToast(t); window.setTimeout(() => setToast(''), 3200); };
  const act = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    unlockAudio(); setBusy(key); setErr('');
    try { await fn(); if (ok) { flash(ok); sfx.claim(); } await load(); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); sfx.over(); } finally { setBusy(null); }
  };

  const claim = () => act('daily', async () => {
    const r = await claimDailyEgg();
    if (!r.claimed) throw new Error('You already grabbed today\'s free egg. Come back tomorrow!');
    if (r.egg) flash(`🥚 You got a ${TIER_INFO[r.egg.tier].name} egg (${checkinLabel(r.egg.km)})!`);
  });

  const hatch = async (egg: Egg) => {
    unlockAudio(); setErr(''); setBusy(egg.id);
    setHatching({ egg, result: null });
    try {
      const result = await hatchEgg(egg.id, weather?.kind ?? null);
      setHatching({ egg, result });
    } catch (e) {
      setHatching(null); setErr(e instanceof Error ? e.message : String(e)); sfx.over();
    } finally { setBusy(null); }
  };

  const wear = (e: Egg) => act(`wear-${e.id}`, () => setBuddyLook(e.creature as string, e), `${CREATURE_INFO[e.creature as Creature].name} is wearing the ${variantName(e)} look in AR!`);
  const unwear = (buddy: string) => act(`wear-${buddy}`, () => setBuddyLook(buddy, null), 'Back to the classic look.');

  const empty = Math.max(0, (s?.max_incubating ?? 3) - incubating.length);

  return (
    <div className="modal-backdrop hx-backdrop" onClick={onClose}>
      <div className="store-modal hx-modal" onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose} aria-label="Close Hatchery"><X size={17} /></button>
        <p className="eyebrow">🥚 HATCHERY / CHECK IN TO HATCH</p>
        <h2>Hatch your crew.</h2>
        <p className="store-subtitle">Grab a free egg every day and find more at Live Map check-ins. Incubate up to 3 at a time, then keep checking in on the Live Map: every check-in warms your eggs until they hatch into rare buddy looks and hatch-only creatures.</p>

        {err && <div className="checkout-error">{err}</div>}
        {toast && <div className="hx-toast" role="status">{toast}</div>}

        <div className="hx-tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'eggs'} className={tab === 'eggs' ? 'on' : ''} onClick={() => setTab('eggs')}><EggIcon size={14} /> Eggs</button>
          <button role="tab" aria-selected={tab === 'collection'} className={tab === 'collection' ? 'on' : ''} onClick={() => setTab('collection')}><Sparkles size={14} /> Collection {s ? `(${s.collection.length})` : ''}</button>
        </div>

        {!s ? <div className="hx-loading"><Loader2 className="spin" size={18} /> Warming up the incubators…</div> : tab === 'eggs' ? (
          <>
            <button className={`hx-daily ${s.daily_claimed ? 'claimed' : 'ready'}`} onClick={claim} disabled={s.daily_claimed || busy === 'daily'}>
              <EggArt tier="common" size={34} wobble={!s.daily_claimed} />
              <span><strong>{s.daily_claimed ? 'Daily egg claimed' : 'Free daily egg'}</strong><small>{s.daily_claimed ? 'A new free egg drops at midnight ET.' : 'Tap to grab today\'s egg. Could be rare!'}</small></span>
              {busy === 'daily' ? <Loader2 className="spin" size={16} /> : s.daily_claimed ? <Check size={16} /> : <b className="hx-pill">CLAIM</b>}
            </button>
            <p className="hx-note">🗺️ Live Map check-ins can drop eggs too ({s.checkin_eggs_today}/{s.checkin_cap} found today).</p>

            <h3 className="hx-h3">Incubators <span>{incubating.length}/{s.max_incubating}</span></h3>
            <div className="hx-incubators">
              {incubating.map((e) => {
                const pct = walkedPct(e); const ready = pct >= 1;
                const nightLock = e.condition === 'night' && !s.night_now;
                return (
                  <div key={e.id} className={`hx-inc ${ready ? 'ready' : ''}`}>
                    <EggArt tier={e.tier} condition={e.condition} size={52} wobble={ready} />
                    <div className="hx-inc-copy">
                      <strong>{TIER_INFO[e.tier].name} · {checkinLabel(e.km)}</strong>
                      <span className="hx-bar"><i style={{ width: `${pct * 100}%`, background: TIER_INFO[e.tier].color }} /></span>
                      <small>{Math.min(checkinsDone(e), checkinsNeeded(e.km))} / {checkinsNeeded(e.km)} check-ins</small>
                      {e.condition === 'night' && <small className="hx-cond"><Moon size={11} /> Hatches 9pm–5am ET {s.night_now ? '· it\'s night now!' : ''}</small>}
                      {e.condition === 'rain' && <small className="hx-cond"><CloudRain size={11} /> Hatch in the rain for a Rain aura {weather ? (raining ? '· it\'s raining!' : '· no rain right now') : ''}</small>}
                    </div>
                    {ready
                      ? <button className="primary-button hx-hatch-btn" onClick={() => hatch(e)} disabled={!!busy || nightLock}>{nightLock ? '🌙 Night only' : busy === e.id ? <Loader2 className="spin" size={14} /> : 'Hatch!'}</button>
                      : <span className="hx-walk"><MapPin size={14} /></span>}
                  </div>
                );
              })}
              {Array.from({ length: empty }).map((_, i) => <div key={`empty${i}`} className="hx-inc empty"><span className="hx-slot" /><small>Empty incubator · pick an egg below</small></div>)}
            </div>
            <p className="hx-note">📍 Only Live Map check-ins made after an egg starts incubating count toward it. Every incubating egg gets credit for each check-in.</p>

            <h3 className="hx-h3">Egg bag <span>{stored.length}/{s.max_stored}</span></h3>
            {stored.length === 0 ? <p className="hx-empty">No eggs waiting. Claim your daily egg or check in on the Live Map.</p> : (
              <div className="hx-bag">
                {stored.map((e) => (
                  <button key={e.id} className="hx-bag-egg" onClick={() => act(e.id, () => startIncubation(e.id), `${TIER_INFO[e.tier].name} egg is incubating. Check in ${checkinsNeeded(e.km)} times on the Live Map to hatch it!`)} disabled={!!busy || empty === 0} title={empty === 0 ? 'All incubators are busy' : 'Incubate'}>
                    <EggArt tier={e.tier} condition={e.condition} size={42} />
                    <strong>{checkinsNeeded(e.km)} 📍</strong>
                    <small>{busy === e.id ? '…' : empty === 0 ? 'Full' : 'Incubate'}</small>
                  </button>
                ))}
              </div>
            )}
            <div className="hx-legend">
              {(['common', 'rare', 'legendary'] as EggTier[]).map((t) => <span key={t}><i style={{ background: TIER_INFO[t].color }} /> {TIER_INFO[t].name} · {checkinLabel(TIER_INFO[t].km)}</span>)}
            </div>
          </>
        ) : (
          <>
            {s.collection.length === 0 ? <p className="hx-empty">Nothing hatched yet. Your first hatch shows up here.</p> : (
              <div className="hx-collection">
                {s.collection.map((e) => {
                  if (!e.creature) return null;
                  const worn = isBuddy(e.creature) && s.looks[e.creature]?.id === e.id;
                  return (
                    <div key={e.id} className={`hx-card ${e.shiny ? 'shiny' : ''}`}>
                      <CreatureArt creature={e.creature} color={e.color} aura={e.aura} shiny={e.shiny} size={74} />
                      <strong>{CREATURE_INFO[e.creature].name}</strong>
                      <small>{variantName(e)} · {TIER_INFO[e.tier].name}</small>
                      {isBuddy(e.creature)
                        ? (worn
                          ? <button className="hx-wear on" onClick={() => unwear(e.creature as string)} disabled={!!busy}>Wearing ✓</button>
                          : <button className="hx-wear" onClick={() => wear(e)} disabled={!!busy}>Wear in AR</button>)
                        : <em className="hx-only">Hatch-only</em>}
                    </div>
                  );
                })}
              </div>
            )}
            <p className="hx-note">Wear a hatched look and it shows on that buddy in Walk With Me (AR). Zephy and Lumo are hatch-only collectibles.</p>
          </>
        )}
      </div>
      {hatching && <HatchOverlay egg={hatching.egg} result={hatching.result} onDone={() => { setHatching(null); setTab('collection'); }} />}
    </div>
  );
}

/** Small egg progress card. Opens the Hatchery. */
export function EggMini() {
  const [s, setS] = useState<HatcheryState | null>(null);
  const [open, setOpen] = useState(false);
  const load = useCallback(() => fetchHatchery().then(setS).catch(() => {}), []);
  useEffect(() => { load(); }, [load, open]);
  if (!s) return null;
  const inc = s.eggs.filter((e) => e.status === 'incubating');
  const waiting = s.eggs.filter((e) => e.status === 'stored').length;
  return (
    <>
      <button className="hx-mini" onClick={() => setOpen(true)}>
        <span className="hx-mini-head"><strong>🥚 Egg incubators</strong><small>{inc.length ? 'Live Map check-ins hatch eggs' : waiting ? `${waiting} egg${waiting > 1 ? 's' : ''} waiting · tap to incubate` : s.daily_claimed ? 'Find eggs on the Live Map' : 'Free daily egg ready!'}</small></span>
        {inc.map((e) => (
          <span key={e.id} className="hx-mini-row">
            <EggArt tier={e.tier} condition={e.condition} size={18} />
            <span className="hx-bar"><i style={{ width: `${walkedPct(e) * 100}%`, background: TIER_INFO[e.tier].color }} /></span>
            <small>{walkedPct(e) >= 1 ? 'Ready!' : `${Math.min(checkinsDone(e), checkinsNeeded(e.km))}/${checkinsNeeded(e.km)} check-ins`}</small>
          </span>
        ))}
      </button>
      {open && toAppRoot(<Hatchery onClose={() => setOpen(false)} />)}
    </>
  );
}
