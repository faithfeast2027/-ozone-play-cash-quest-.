// AR Boss Raids: boss sprites, the raid screen (tap-to-attack + top-10 board), the home banner,
// and the admin "👹 Boss raid" spawner. Server rules: hit_boss / spawn_boss_raid.
import { useCallback, useEffect, useRef, useState } from 'react';
import { X, Loader2, MapPin, Crosshair, Trophy, Swords, Bell } from 'lucide-react';
import { supabase, getActivePlayerId } from '@/lib/supabase';
import { sfx, haptic } from '@/lib/sfx';
import {
  BOSSES, RAID_RANGE_M, MAX_TAPS_PER_PLAYER, damagePerHit, fetchLeaderboard, fetchMyHit, fetchRaid, fmtLeft, hitBoss, isLive,
  sendRaidPush, spawnRaid, endRaid, useLiveRaids, fetchLiveRaids, type BossType, type Raid, type RaidHit, type HitResult,
} from '@/lib/raids';
import { distM } from '@/lib/nightHunt';
import '@/raids-night.css';

export type Fix = { lat: number; lng: number; acc: number };
/** Fired after raid loot or a night gem is credited; RaidHost refreshes the wallet. */
export const RAID_WALLET_EVENT = 'ozone-raid-wallet';
export const RAID_ADMIN_EVENT = 'ozone-raid-admin';
export const RAID_OPEN_EVENT = 'ozone-raid-open';
/** Admin menu item calls this; RaidHost opens the spawner. */
export const openRaidAdmin = () => window.dispatchEvent(new Event(RAID_ADMIN_EVENT));
export const openRaidScreen = (id: string) => window.dispatchEvent(new CustomEvent(RAID_OPEN_EVENT, { detail: id }));
export const walletChanged = () => window.dispatchEvent(new Event(RAID_WALLET_EVENT));

const fmtM = (m: number) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`);

// ---------------- Boss sprite (SVG + CSS animation) ----------------
export function BossSprite({ type, size = 220, hurt = 0, defeated = false }: { type: BossType; size?: number; hurt?: number; defeated?: boolean }) {
  const b = BOSSES[type];
  return (
    <div className={`boss-sprite boss-${type} ${defeated ? 'defeated' : ''}`} style={{ width: size, height: size, ['--boss-glow' as string]: b.glow }}>
      <span className="boss-aura" />
      <svg key={hurt} viewBox="0 0 200 200" className={hurt ? 'boss-svg hurt' : 'boss-svg'} aria-hidden>
        <defs>
          <radialGradient id={`bg-${type}`} cx="40%" cy="35%" r="70%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity=".35" />
            <stop offset="45%" stopColor={b.color} />
            <stop offset="100%" stopColor="#111" />
          </radialGradient>
        </defs>
        {type === 'smog_king' && (<g>
          <path d="M40 150 C10 150 10 105 42 102 C38 70 78 58 95 80 C105 52 152 56 152 92 C190 92 192 150 158 150 Z" fill={`url(#bg-${type})`} stroke={b.glow} strokeWidth="3" />
          <path d="M62 66 L72 34 L88 56 L100 26 L112 56 L128 34 L138 66 Z" fill="#ffd23f" stroke="#fff36b" strokeWidth="2" />
          <circle cx="100" cy="40" r="5" fill="#ff4f9a" />
          <circle className="boss-puff p1" cx="30" cy="80" r="10" fill={b.color} opacity=".6" />
          <circle className="boss-puff p2" cx="172" cy="74" r="8" fill={b.color} opacity=".6" />
        </g>)}
        {type === 'static_titan' && (<g>
          <path d="M100 22 L160 62 L150 160 L50 160 L40 62 Z" fill={`url(#bg-${type})`} stroke={b.glow} strokeWidth="3" />
          <path className="boss-bolt" d="M30 70 L48 92 L36 96 L54 124" stroke={b.glow} strokeWidth="5" fill="none" strokeLinecap="round" />
          <path className="boss-bolt b2" d="M170 70 L152 92 L164 96 L146 124" stroke={b.glow} strokeWidth="5" fill="none" strokeLinecap="round" />
          <rect x="88" y="10" width="24" height="16" rx="4" fill={b.glow} />
        </g>)}
        {type === 'gloom_golem' && (<g>
          <path d="M48 60 L80 34 L130 38 L158 66 L162 150 L130 168 L70 168 L40 148 Z" fill={`url(#bg-${type})`} stroke={b.glow} strokeWidth="3" />
          <path d="M70 60 L84 84 L76 104 M140 70 L124 96" stroke="#00000066" strokeWidth="4" fill="none" />
          <path className="boss-drip" d="M60 150 q4 14 0 22" stroke={b.glow} strokeWidth="5" strokeLinecap="round" fill="none" />
          <path className="boss-drip d2" d="M140 154 q4 12 0 18" stroke={b.glow} strokeWidth="5" strokeLinecap="round" fill="none" />
        </g>)}
        {/* face */}
        <g className="boss-face">
          <path d="M66 96 L92 104" stroke="#111" strokeWidth="6" strokeLinecap="round" />
          <path d="M134 96 L108 104" stroke="#111" strokeWidth="6" strokeLinecap="round" />
          <circle cx="80" cy="114" r="10" fill={defeated ? '#555' : b.eye} />
          <circle cx="120" cy="114" r="10" fill={defeated ? '#555' : b.eye} />
          <circle cx="82" cy="116" r="4" fill="#111" /><circle cx="122" cy="116" r="4" fill="#111" />
          {defeated
            ? <path d="M80 142 Q100 130 120 142" stroke="#111" strokeWidth="5" fill="none" strokeLinecap="round" />
            : <path d="M78 136 L88 144 L96 136 L104 144 L112 136 L122 144" stroke="#fff" strokeWidth="4" fill="none" strokeLinejoin="round" />}
        </g>
      </svg>
    </div>
  );
}

export function HpBar({ hp, max, color }: { hp: number; max: number; color: string }) {
  const pct = Math.max(0, Math.min(100, (hp / Math.max(1, max)) * 100));
  return (
    <div className="raid-hp" role="progressbar" aria-valuemin={0} aria-valuemax={max} aria-valuenow={hp}>
      <i style={{ width: `${pct}%`, background: `linear-gradient(90deg, ${color}, #ff4f9a)` }} />
      <span>{Math.max(0, hp).toLocaleString()} / {max.toLocaleString()} HP</span>
    </div>
  );
}

// ---------------- Combat hook (shared by raid screen and AR) ----------------
type Float = { id: number; x: number; y: number; text: string };
export function useRaidCombat(raidId: string | null, fix: Fix | null) {
  const [raid, setRaid] = useState<Raid | null>(null);
  const [shownHp, setShownHp] = useState<number | null>(null);
  const [myDamage, setMyDamage] = useState(0);
  const [myTaps, setMyTaps] = useState(0);
  const [result, setResult] = useState<HitResult | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [floats, setFloats] = useState<Float[]>([]);
  const [hurt, setHurt] = useState(0);
  const [cooldown, setCooldown] = useState(false);
  const pending = useRef(0);
  const inflight = useRef(false);
  const lastHit = useRef(0);
  const fixRef = useRef(fix); fixRef.current = fix;
  const userRef = useRef<string | null>(null);
  const per = damagePerHit();

  useEffect(() => { supabase.auth.getUser().then(({ data }) => { userRef.current = data.user?.id ?? null; if (raidId && data.user) fetchMyHit(raidId, data.user.id).then((h) => { if (h) { setMyDamage(h.damage); setMyTaps(h.taps); } }); }); }, [raidId]);

  // Poll HP every 3 s.
  useEffect(() => {
    if (!raidId) return;
    let on = true;
    const load = () => fetchRaid(raidId).then((r) => { if (on && r) { setRaid(r); if (!inflight.current && pending.current === 0) setShownHp(r.hp); } });
    load();
    const t = window.setInterval(load, 3000);
    return () => { on = false; window.clearInterval(t); };
  }, [raidId]);

  const dist = raid && fix ? distM(fix.lat, fix.lng, raid.lat, raid.lng) : null;
  const inRange = dist != null && dist <= RAID_RANGE_M;

  const flush = useCallback(async () => {
    if (!raidId || inflight.current || pending.current === 0) return;
    const f = fixRef.current; if (!f) return;
    const n = Math.min(10, pending.current);
    pending.current -= n; inflight.current = true;
    try {
      const r = await hitBoss(raidId, f, n, getActivePlayerId());
      setShownHp(r.hp); setMyDamage(r.my_damage); setMyTaps(r.my_taps);
      setRaid((old) => (old ? { ...old, hp: r.hp, status: r.status === 'defeated' ? 'defeated' : old.status } : old));
      if (r.taps_used < n) setMsg('Easy, hero: the boss takes 1 hit per second.');
      if (r.status === 'defeated') { pending.current = 0; setResult(r); sfx.claim(); window.setTimeout(() => sfx.ching(), 200); haptic([30, 40, 60]); walletChanged(); }
    } catch (e) {
      pending.current = 0;
      setMsg(e instanceof Error ? e.message : 'Attack failed.');
      fetchRaid(raidId).then((r) => { if (r) { setRaid(r); setShownHp(r.hp); } });
    } finally { inflight.current = false; }
  }, [raidId]);

  useEffect(() => { const t = window.setInterval(flush, 1600); return () => window.clearInterval(t); }, [flush]);
  useEffect(() => { if (!msg) return; const t = window.setTimeout(() => setMsg(null), 3200); return () => window.clearTimeout(t); }, [msg]);

  const tap = (x?: number, y?: number) => {
    if (!raid || !isLive(raid) || result) return;
    if (!fixRef.current) { setMsg('Finding your location…'); return; }
    if (!inRange) { sfx.tap(); setMsg(`Get within ${RAID_RANGE_M} m to attack · ${dist != null ? fmtM(dist) : '?'} away`); return; }
    if (fixRef.current.acc > 80) { setMsg('GPS signal too weak. Step outside.'); return; }
    if (myTaps + pending.current >= MAX_TAPS_PER_PLAYER) { setMsg(`You've hit the ${MAX_TAPS_PER_PLAYER}-hit limit. Cheer on your crew!`); return; }
    const now = Date.now();
    if (now - lastHit.current < 1000) { setCooldown(true); window.setTimeout(() => setCooldown(false), 250); return; }
    lastHit.current = now;
    pending.current += 1;
    setShownHp((h) => Math.max(0, (h ?? raid.hp) - per));
    setHurt((h) => h + 1);
    sfx.hit(); haptic(15);
    const id = now + Math.random();
    setFloats((f) => [...f.slice(-6), { id, x: x ?? window.innerWidth / 2, y: y ?? window.innerHeight / 2, text: `-${per}` }]);
    window.setTimeout(() => setFloats((f) => f.filter((q) => q.id !== id)), 900);
    if (pending.current >= 10) flush();
  };

  return { raid, hp: shownHp ?? raid?.hp ?? 0, myDamage, myTaps, result, msg, floats, hurt, cooldown, dist, inRange, tap, per };
}

export function DamageFloats({ floats }: { floats: Float[] }) {
  return <>{floats.map((f) => <span key={f.id} className="raid-float" style={{ left: f.x, top: f.y }}>{f.text}</span>)}</>;
}

export function RaidVictory({ result, onClose }: { result: HitResult; onClose: () => void }) {
  return (
    <div className="raid-victory" onClick={onClose}>
      <div className="raid-victory-card" onClick={(e) => e.stopPropagation()}>
        <p className="raid-eyebrow">BOSS DEFEATED</p>
        <h2>{result.is_mvp ? '🏆 You are Raid MVP!' : 'Raid cleared!'}</h2>
        <p>You dealt <b>{result.my_damage.toLocaleString()}</b> damage{result.reward ? <> and earned <b>+{result.reward} sparks</b></> : null}.</p>
        {result.mvp_name && !result.is_mvp && <p className="raid-muted">Raid MVP: {result.mvp_name}</p>}
        <button className="primary-button" onClick={onClose}>Nice!</button>
      </div>
    </div>
  );
}

// ---------------- Raid screen ----------------
export function RaidScreen({ raidId, onClose, initialFix }: { raidId: string; onClose: () => void; initialFix?: Fix | null }) {
  const [fix, setFix] = useState<Fix | null>(initialFix ?? null);
  const [geoErr, setGeoErr] = useState<string | null>(null);
  const [board, setBoard] = useState<RaidHit[]>([]);
  const [, tick] = useState(0);
  const c = useRaidCombat(raidId, fix);
  const [showWin, setShowWin] = useState(true);

  useEffect(() => {
    if (!navigator.geolocation) { setGeoErr('Location is not available on this device.'); return; }
    const id = navigator.geolocation.watchPosition(({ coords }) => { setFix({ lat: coords.latitude, lng: coords.longitude, acc: coords.accuracy }); setGeoErr(null); },
      () => setGeoErr('Turn on location to join the raid.'), { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 });
    return () => navigator.geolocation.clearWatch(id);
  }, []);
  useEffect(() => {
    let on = true;
    const load = () => fetchLeaderboard(raidId).then((b) => { if (on) setBoard(b); });
    load(); const t = window.setInterval(() => { load(); tick((n) => n + 1); }, 3000);
    return () => { on = false; window.clearInterval(t); };
  }, [raidId]);

  const raid = c.raid;
  const boss = raid ? BOSSES[raid.boss_type] : null;
  const live = isLive(raid) && !c.result;
  const over = raid && !live;

  return (
    <div className="raid-screen" style={{ ['--boss-glow' as string]: boss?.glow ?? '#ff4f9a' }}>
      <div className="raid-top">
        <button className="ar-btn" onClick={onClose}><X size={15} /> Close</button>
        <span className="raid-chip"><Swords size={13} /> BOSS RAID</span>
        {raid && live && <span className="raid-chip">⏱ {fmtLeft(raid.ends_at)}</span>}
      </div>
      {!raid ? <div className="raid-center"><Loader2 className="spin" size={22} /></div> : (
        <>
          <div className="raid-head">
            <h2>{boss!.name}</h2>
            <p><MapPin size={12} /> {raid.place_name} · {boss!.tagline}</p>
            <HpBar hp={c.hp} max={raid.max_hp} color={boss!.glow} />
          </div>
          <button className={`raid-boss-btn ${c.cooldown ? 'cooldown' : ''} ${c.inRange ? 'in-range' : ''}`} onClick={(e) => c.tap(e.clientX, e.clientY)} disabled={!live} aria-label={`Attack ${boss!.name}`}>
            <BossSprite type={raid.boss_type} size={Math.min(260, window.innerWidth * 0.66)} hurt={c.hurt} defeated={raid.status === 'defeated' || c.hp <= 0} />
          </button>
          <div className="raid-status">
            {over ? <b>{raid.status === 'defeated' ? `Defeated! MVP: ${raid.mvp_name ?? '—'}` : 'The boss got away.'}</b>
              : geoErr ? <span>{geoErr}</span>
              : !fix ? <span><Loader2 className="spin" size={12} /> Finding you…</span>
              : c.inRange ? <span className="ok"><Crosshair size={12} /> In range! Tap the boss · {c.per} dmg per hit · 1 hit/sec</span>
              : <span>Walk to the raid · {c.dist != null ? fmtM(c.dist) : '?'} away (need {RAID_RANGE_M} m)</span>}
            <small>Your damage: <b>{c.myDamage.toLocaleString()}</b> · hits {c.myTaps}/{MAX_TAPS_PER_PLAYER} · loot pool {raid.loot} sparks split by damage (min 10)</small>
          </div>
          <div className="raid-board">
            <p className="raid-eyebrow"><Trophy size={12} /> TOP DAMAGE</p>
            {board.length === 0 && <p className="raid-muted">No hits yet. Be the first!</p>}
            {board.map((h, i) => (
              <div key={h.user_id} className="raid-row">
                <span>{i + 1}</span><b>{h.username ?? 'Player'}{(h.is_mvp || (i === 0 && raid.status === 'defeated')) ? ' · 🏆 Raid MVP' : ''}</b>
                <span>{h.damage.toLocaleString()}{h.reward ? ` · +${h.reward}` : ''}</span>
              </div>
            ))}
          </div>
        </>
      )}
      {c.msg && <div className="raid-toast">{c.msg}</div>}
      <DamageFloats floats={c.floats} />
      {c.result && showWin && <RaidVictory result={c.result} onClose={() => setShowWin(false)} />}
    </div>
  );
}

// ---------------- Banner ----------------
export function RaidBanner({ raid, onOpen, fix, style }: { raid: Raid; onOpen: () => void; fix?: Fix | null; style?: React.CSSProperties }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = window.setInterval(() => tick((n) => n + 1), 1000); return () => window.clearInterval(t); }, []);
  const b = BOSSES[raid.boss_type];
  const d = fix ? distM(fix.lat, fix.lng, raid.lat, raid.lng) : null;
  return (
    <button className="raid-banner" onClick={onOpen} style={{ ['--boss-glow' as string]: b.glow, ...style }}>
      <span className="raid-banner-icon">👹</span>
      <span className="raid-banner-main"><b>{b.name} raid live!</b><small>{raid.place_name}{d != null ? ` · ${fmtM(d)}` : ''} · {fmtLeft(raid.ends_at)} left · {Math.round((raid.hp / raid.max_hp) * 100)}% HP</small></span>
      <span className="raid-banner-go">Crew up</span>
    </button>
  );
}

// ---------------- Admin spawner ----------------
export function AdminRaidSpawn({ onClose }: { onClose: () => void }) {
  const [boss, setBoss] = useState<BossType>('smog_king');
  const [coords, setCoords] = useState('');
  const [place, setPlace] = useState('');
  const [push, setPush] = useState(true);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [live, setLive] = useState<Raid[]>([]);
  const loadLive = () => fetchLiveRaids().then(setLive).catch(() => {});
  useEffect(() => { loadLive(); }, []);
  const here = () => navigator.geolocation.getCurrentPosition((p) => setCoords(`${p.coords.latitude.toFixed(6)}, ${p.coords.longitude.toFixed(6)}`), () => setStatus('Location unavailable'), { enableHighAccuracy: true });
  const go = async () => {
    const [la, ln] = coords.split(',').map((x) => parseFloat(x.trim()));
    if (Number.isNaN(la) || Number.isNaN(ln)) { setStatus('Tap Here or paste "lat, lng".'); return; }
    if (!confirm(`Spawn ${BOSSES[boss].name} at ${place || 'this spot'} for 60 minutes${push ? ' and push everyone' : ''}?`)) return;
    setBusy(true); setStatus(null);
    try {
      const id = await spawnRaid(boss, la, ln, place);
      let pushed = '';
      if (push) { try { const r = await sendRaidPush(id); pushed = ` · push sent to ${r.sent ?? 0}/${r.total ?? 0}`; } catch (e) { pushed = ` · push failed: ${e instanceof Error ? e.message : ''}`; } }
      setStatus(`Raid is live${pushed}.`); loadLive();
    } catch (e) { setStatus(e instanceof Error ? e.message : 'Could not spawn'); }
    finally { setBusy(false); }
  };
  const field: React.CSSProperties = { width: '100%', boxSizing: 'border-box', padding: '9px 11px', borderRadius: 10, border: '1px solid #34444a', background: '#10181d', color: '#e6eee9', fontSize: 13 };
  return (
    <div className="store-backdrop" style={{ position: 'fixed', inset: 0, zIndex: 70, background: '#000a', display: 'grid', placeItems: 'center', padding: 16 }} onClick={onClose}>
      <div className="store-modal" onClick={(e) => e.stopPropagation()} style={{ display: 'grid', gap: 10 }}>
        <h2>👹 Boss raid</h2>
        <p className="store-subtitle">Spawns for 60 minutes. Players within {RAID_RANGE_M} m tap to attack; 600 play sparks split by damage, top damager earns Raid MVP.</p>
        <div className="raid-pick">
          {(Object.keys(BOSSES) as BossType[]).map((t) => (
            <button key={t} className={boss === t ? 'on' : ''} onClick={() => setBoss(t)} style={{ ['--boss-glow' as string]: BOSSES[t].glow }}>
              <BossSprite type={t} size={64} /><small>{BOSSES[t].name}</small>
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8 }}><input style={field} placeholder="lat, lng" value={coords} onChange={(e) => setCoords(e.target.value)} /><button onClick={here}>Here</button></div>
        <input style={field} placeholder="Place name (e.g. Town Center Park)" value={place} maxLength={60} onChange={(e) => setPlace(e.target.value)} />
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12 }}><input type="checkbox" checked={push} onChange={(e) => setPush(e.target.checked)} /> <Bell size={13} /> Push “👹 Boss raid at {place || '<place>'}! Crew up.”</label>
        {status && <span style={{ fontSize: 12, opacity: .85 }}>{status}</span>}
        <div style={{ display: 'flex', gap: 8 }}><button className="primary-button" onClick={go} disabled={busy}>{busy ? <Loader2 className="spin" size={15} /> : 'Spawn raid'}</button><button onClick={onClose}>Close</button></div>
        {live.length > 0 && <div style={{ display: 'grid', gap: 6, marginTop: 6 }}>{live.map((r) => (
          <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12, borderBottom: '1px solid #2b3a40', paddingBottom: 6 }}>
            <span>👹 <b>{BOSSES[r.boss_type].name}</b> · {r.place_name} · {r.hp}/{r.max_hp} · {fmtLeft(r.ends_at)}</span>
            <span style={{ display: 'flex', gap: 6 }}><button onClick={() => sendRaidPush(r.id).then((x) => setStatus(`Push sent to ${x.sent ?? 0}`)).catch((e) => setStatus(e.message))}>Push</button><button onClick={() => { if (confirm('End this raid now (no loot)?')) endRaid(r.id).then(loadLive).catch((e) => setStatus(e.message)); }}>End</button></span>
          </div>))}</div>}
      </div>
    </div>
  );
}

// ---------------- App-level host: banner + raid screen + admin modal + ?raid= deep link ----------------
export default function RaidHost({ isAdmin, hidden, onWalletUpdate }: { isAdmin: boolean; hidden?: boolean; onWalletUpdate?: () => void }) {
  const raids = useLiveRaids(true);
  const walletCb = useRef(onWalletUpdate); walletCb.current = onWalletUpdate;
  useEffect(() => { const w = () => walletCb.current?.(); window.addEventListener(RAID_WALLET_EVENT, w); return () => window.removeEventListener(RAID_WALLET_EVENT, w); }, []);
  const [open, setOpen] = useState<string | null>(() => { try { const r = new URLSearchParams(window.location.search).get('raid'); return r && /^[0-9a-f-]{36}$/i.test(r) ? r : null; } catch { return null; } });
  const [admin, setAdmin] = useState(false);
  useEffect(() => {
    const a = () => setAdmin(true);
    const o = (e: Event) => setOpen((e as CustomEvent<string>).detail);
    window.addEventListener(RAID_ADMIN_EVENT, a); window.addEventListener(RAID_OPEN_EVENT, o);
    return () => { window.removeEventListener(RAID_ADMIN_EVENT, a); window.removeEventListener(RAID_OPEN_EVENT, o); };
  }, []);
  useEffect(() => { if (open && window.location.search.includes('raid=')) window.history.replaceState({}, '', window.location.pathname); }, [open]);
  const top = raids[0];
  return (
    <>
      {top && !hidden && !open && <RaidBanner raid={top} onOpen={() => setOpen(top.id)} style={{ position: 'fixed', left: 12, right: 12, bottom: 'calc(84px + env(safe-area-inset-bottom))', zIndex: 45 }} />}
      {open && <RaidScreen raidId={open} onClose={() => setOpen(null)} />}
      {admin && isAdmin && <AdminRaidSpawn onClose={() => setAdmin(false)} />}
    </>
  );
}
