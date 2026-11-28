// Night Mode Hunts + raid markers for the Live Map and AR.
// - LiveMapExtras: raid markers + banner, night neon styling, "Night hunt" chip, neon gem markers.
// - NightRaidAR: bosses and neon gems (with Friendly Ghost Buddies) drawn in the AR camera view.
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import maplibregl from 'maplibre-gl';
import { Moon, Swords, Loader2 } from 'lucide-react';
import { getActivePlayerId } from '@/lib/supabase';
import { sfx, haptic } from '@/lib/sfx';
import { BOSSES, RAID_RANGE_M, isLive, useLiveRaids, type Raid } from '@/lib/raids';
import {
  NIGHT_COLLECT_M, NIGHT_MAX, collectNightGem, distM, fetchClaimedTonight, gemsAround, isNightLocal, nightDate, type NightGem,
} from '@/lib/nightHunt';
import { BossSprite, DamageFloats, HpBar, RaidBanner, RaidVictory, openRaidScreen, useRaidCombat, walletChanged, type Fix } from '@/components/BossRaid';
import '@/raids-night.css';

const fmtM = (m: number) => (m < 1000 ? `${Math.max(1, Math.round(m))} m` : `${(m / 1000).toFixed(1)} km`);
const toRad = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;
const norm360 = (d: number) => ((d % 360) + 360) % 360;
const wrap180 = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;
function bearing(aLat: number, aLng: number, bLat: number, bLng: number) {
  const y = Math.sin(toRad(bLng - aLng)) * Math.cos(toRad(bLat));
  const x = Math.cos(toRad(aLat)) * Math.sin(toRad(bLat)) - Math.sin(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.cos(toRad(bLng - aLng));
  return norm360(toDeg(Math.atan2(y, x)));
}

/** Re-checks the clock every minute so night mode switches on/off by itself. */
export function useNight() {
  const [night, setNight] = useState(isNightLocal());
  const [key, setKey] = useState(nightDate());
  useEffect(() => { const t = window.setInterval(() => { setNight(isNightLocal()); setKey(nightDate()); }, 60000); return () => window.clearInterval(t); }, []);
  return { night, nightKey: key };
}

/** Tonight's gems near the player (recomputed when they move ~60 m) + which ones they already claimed. */
function useNightGems(fix: Fix | null, enabled: boolean, nightKey: string) {
  const [anchor, setAnchor] = useState<Fix | null>(null);
  const [claimed, setClaimed] = useState<Set<string>>(new Set());
  useEffect(() => { if (fix && (!anchor || distM(anchor.lat, anchor.lng, fix.lat, fix.lng) > 60)) setAnchor(fix); }, [fix, anchor]);
  useEffect(() => { if (enabled) fetchClaimedTonight(nightKey).then(setClaimed).catch(() => {}); }, [enabled, nightKey]);
  const base = useMemo(() => (enabled && anchor ? gemsAround(anchor.lat, anchor.lng, 560, nightKey) : []), [enabled, anchor, nightKey]);
  const gems = useMemo(() => (fix ? base.map((g) => ({ ...g, dist: distM(fix.lat, fix.lng, g.lat, g.lng) })).filter((g) => g.dist <= 500).sort((a, b) => a.dist - b.dist) : []), [base, fix]);
  const markClaimed = (k: string) => setClaimed((s) => new Set(s).add(k));
  return { gems, claimed, markClaimed };
}

function useCollector(markClaimed: (k: string) => void, say: (ok: boolean, t: string) => void) {
  const [busy, setBusy] = useState<string | null>(null);
  const collect = useCallback(async (g: NightGem, fix: Fix | null, claimed: Set<string>) => {
    if (busy) return;
    if (claimed.has(g.key)) { say(true, 'Already collected tonight. A Friendly Ghost Buddy waves hi!'); return; }
    if (!fix) { say(false, 'Finding your location…'); return; }
    const d = distM(fix.lat, fix.lng, g.lat, g.lng);
    if (d > NIGHT_COLLECT_M) { sfx.tap(); say(false, `Walk closer · ${fmtM(d)} to this neon gem (need ${NIGHT_COLLECT_M} m)`); return; }
    setBusy(g.key);
    const r = await collectNightGem(g, fix, getActivePlayerId());
    setBusy(null);
    say(r.ok, r.text);
    if (r.ok || /already collected/i.test(r.text)) markClaimed(g.key);
    if (r.ok) { sfx.claim(); window.setTimeout(() => sfx.ching(), 160); haptic([20, 40, 30]); walletChanged(); }
    else { sfx.hit(); haptic(25); }
  }, [busy, markClaimed, say]);
  return { busy, collect };
}

// ---------------- Friendly Ghost Buddy (cute, smiling) ----------------
export function FriendlyGhostBuddy({ size = 54, hue = 'purple' }: { size?: number; hue?: 'purple' | 'cyan' }) {
  const c = hue === 'cyan' ? '#bff7ff' : '#ecdcff';
  return (
    <svg className="ghost-buddy" width={size} height={size * 1.15} viewBox="0 0 100 115" aria-label="Friendly Ghost Buddy" role="img">
      <path d="M50 6 C24 6 12 26 12 50 L12 100 Q20 92 28 100 Q36 108 44 100 Q50 94 56 100 Q64 108 72 100 Q80 92 88 100 L88 50 C88 26 76 6 50 6 Z" fill={c} fillOpacity=".78" stroke="#ffffff" strokeOpacity=".9" strokeWidth="2.5" />
      <ellipse cx="37" cy="48" rx="6" ry="8" fill="#2a1840" /><ellipse cx="63" cy="48" rx="6" ry="8" fill="#2a1840" />
      <circle cx="39" cy="45" r="2.2" fill="#fff" /><circle cx="65" cy="45" r="2.2" fill="#fff" />
      <ellipse cx="27" cy="62" rx="6" ry="3.5" fill="#ff8fbd" fillOpacity=".7" /><ellipse cx="73" cy="62" rx="6" ry="3.5" fill="#ff8fbd" fillOpacity=".7" />
      <path d="M38 64 Q50 76 62 64" stroke="#2a1840" strokeWidth="4" fill="none" strokeLinecap="round" />
      <path d="M14 66 Q2 60 6 50" stroke={c} strokeWidth="7" fill="none" strokeLinecap="round" className="ghost-wave" />
    </svg>
  );
}

function NeonGem({ hue, size }: { hue: 'purple' | 'cyan'; size: number }) {
  return <span className={`neon-gem ${hue}`} style={{ width: size, height: size }}><i /></span>;
}

// ---------------- Live Map extras ----------------
export function LiveMapExtras({ mapRef, fix }: { mapRef: MutableRefObject<maplibregl.Map | null>; fix: Fix | null }) {
  const raids = useLiveRaids(true);
  const { night, nightKey } = useNight();
  const { gems, claimed, markClaimed } = useNightGems(fix, night, nightKey);
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null);
  const say = useCallback((ok: boolean, text: string) => { setToast({ ok, text }); window.setTimeout(() => setToast(null), 3800); }, []);
  const { collect } = useCollector(markClaimed, say);
  const raidMarkers = useRef<Map<string, maplibregl.Marker>>(new Map());
  const gemMarkers = useRef<Map<string, maplibregl.Marker>>(new Map());
  const latest = useRef({ fix, claimed, collect }); latest.current = { fix, claimed, collect };
  const [mapReady, setMapReady] = useState(false);
  useEffect(() => { const t = window.setInterval(() => { if (mapRef.current) { setMapReady(true); window.clearInterval(t); } }, 300); return () => window.clearInterval(t); }, [mapRef]);

  // Night styling on the map container.
  useEffect(() => {
    const el = mapRef.current?.getContainer();
    if (!el) return;
    el.classList.toggle('ozn-night', night);
    return () => el.classList.remove('ozn-night');
  }, [night, mapReady, mapRef]);

  // Raid markers.
  useEffect(() => {
    const map = mapRef.current; if (!map) return;
    const live = new Set(raids.map((r) => r.id));
    raidMarkers.current.forEach((m, id) => { if (!live.has(id)) { m.remove(); raidMarkers.current.delete(id); } });
    raids.forEach((r) => {
      if (raidMarkers.current.has(r.id)) return;
      const b = BOSSES[r.boss_type];
      const el = document.createElement('button');
      el.className = 'raid-marker';
      el.style.setProperty('--boss-glow', b.glow);
      el.innerHTML = `<span class="raid-marker-ring"></span><span class="raid-marker-core">👹</span><span class="raid-marker-label">${b.name}</span>`;
      el.addEventListener('click', (e) => { e.stopPropagation(); openRaidScreen(r.id); });
      raidMarkers.current.set(r.id, new maplibregl.Marker({ element: el }).setLngLat([r.lng, r.lat]).addTo(map));
    });
  }, [raids, mapReady, mapRef]);

  // Night gem markers.
  useEffect(() => {
    const map = mapRef.current; if (!map) return;
    const want = new Set(night ? gems.map((g) => g.key) : []);
    gemMarkers.current.forEach((m, k) => { if (!want.has(k)) { m.remove(); gemMarkers.current.delete(k); } });
    if (!night) return;
    gems.forEach((g) => {
      let m = gemMarkers.current.get(g.key);
      if (!m) {
        const el = document.createElement('button');
        el.className = `night-marker ${g.hue}`;
        el.setAttribute('aria-label', 'Neon night gem');
        el.innerHTML = '<span class="night-marker-glow"></span><span class="night-marker-core"></span>';
        el.addEventListener('click', (e) => { e.stopPropagation(); const L = latest.current; L.collect(g, L.fix, L.claimed); });
        m = new maplibregl.Marker({ element: el }).setLngLat([g.lng, g.lat]).addTo(map);
        gemMarkers.current.set(g.key, m);
      }
      m.getElement().classList.toggle('claimed', claimed.has(g.key));
      m.getElement().classList.toggle('in-range', g.dist <= NIGHT_COLLECT_M);
    });
  }, [gems, claimed, night, mapReady, mapRef]);

  useEffect(() => () => { raidMarkers.current.forEach((m) => m.remove()); gemMarkers.current.forEach((m) => m.remove()); }, []);

  const left = gems.filter((g) => !claimed.has(g.key));
  const top = raids[0];
  return (
    <>
      <div className="lm-extras">
        {top && <RaidBanner raid={top} fix={fix} onOpen={() => openRaidScreen(top.id)} />}
        {night && (
          <span className="night-chip" title="Night hunt: neon gems from 9 pm to 5 am">
            <Moon size={13} /> Night hunt · {fix ? `${left.length} gem${left.length === 1 ? '' : 's'} near you` : 'turn on location'}{left[0] ? ` · nearest ${fmtM(left[0].dist)}` : ''} · {claimed.size}/{NIGHT_MAX}
          </span>
        )}
      </div>
      {toast && <div className={`night-toast ${toast.ok ? 'ok' : 'bad'}`} onClick={() => setToast(null)}>{toast.text}</div>}
    </>
  );
}

// ---------------- AR layer ----------------
const FOV = 60;
export function NightRaidAR({ fix, heading, compassOn, horizonPct = 50 }: { fix: Fix | null; heading: number; compassOn: boolean; horizonPct?: number }) {
  const raids = useLiveRaids(true);
  const { night, nightKey } = useNight();
  const { gems, claimed, markClaimed } = useNightGems(fix, night, nightKey);
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null);
  const say = useCallback((ok: boolean, text: string) => { setToast({ ok, text }); window.setTimeout(() => setToast(null), 3500); }, []);
  const { busy, collect } = useCollector(markClaimed, say);

  const nearRaids = useMemo(() => (fix ? raids.map((r) => ({ r, d: distM(fix.lat, fix.lng, r.lat, r.lng), brg: bearing(fix.lat, fix.lng, r.lat, r.lng) })).filter((x) => x.d <= 3000).sort((a, b) => a.d - b.d) : []), [raids, fix]);
  const target: Raid | null = nearRaids[0]?.r ?? null;
  const combat = useRaidCombat(target?.id ?? null, fix);
  const [winClosed, setWinClosed] = useState(false);

  if (!fix || (!nearRaids.length && !night)) return null;
  const inView = (brg: number) => { const rel = wrap180(brg - heading); return Math.abs(rel) <= FOV / 2 + 4 ? 50 + (rel / FOV) * 100 : null; };
  const open = gems.filter((g) => !claimed.has(g.key));

  return (
    <div className="nr-layer" style={{ ['--horizon' as string]: `${horizonPct}%` }}>
      {compassOn && nearRaids.map(({ r, d, brg }, i) => {
        const x = inView(brg); if (x == null) return null;
        const near = Math.max(0, Math.min(1, 1 - d / 600));
        const size = Math.round(110 + near * 150);
        const isTarget = i === 0;
        const b = BOSSES[r.boss_type];
        return (
          <button key={r.id} className={`nr-boss ${isTarget && combat.inRange ? 'in-range' : ''} ${combat.cooldown && isTarget ? 'cooldown' : ''}`} style={{ left: `${x}%`, top: `calc(var(--horizon) - ${size * 0.55}px)`, ['--boss-glow' as string]: b.glow }}
            onClick={(e) => { if (isTarget) combat.tap(e.clientX, e.clientY); else openRaidScreen(r.id); }} aria-label={`${b.name} raid`}>
            <BossSprite type={r.boss_type} size={size} hurt={isTarget ? combat.hurt : 0} defeated={isTarget && (!isLive(combat.raid) || combat.hp <= 0) && !!combat.raid} />
            <span className="nr-boss-label">
              <b>{b.name}</b>
              {isTarget && combat.raid ? <HpBar hp={combat.hp} max={combat.raid.max_hp} color={b.glow} /> : null}
              <small>{isTarget && combat.inRange ? `Tap to attack · ${combat.per} dmg` : `${fmtM(d)} · get within ${RAID_RANGE_M} m`}</small>
            </span>
          </button>
        );
      })}

      {compassOn && night && gems.map((g, i) => {
        const x = inView(bearing(fix.lat, fix.lng, g.lat, g.lng)); if (x == null) return null;
        const near = Math.max(0, Math.min(1, 1 - g.dist / 500));
        const size = Math.round(36 + near * 60 + (g.dist <= NIGHT_COLLECT_M ? 16 : 0));
        const done = claimed.has(g.key);
        return (
          <button key={g.key} className={`nr-gem ${done ? 'done' : ''} ${g.dist <= NIGHT_COLLECT_M ? 'in-range' : ''}`} style={{ left: `${x}%`, top: `calc(var(--horizon) + ${(1 - near) * 6 - 4}%)`, zIndex: 50 - i }}
            onClick={() => collect(g, fix, claimed)} aria-label={`Neon gem ${fmtM(g.dist)} away`}>
            <span className="nr-ghost" style={{ opacity: 0.35 + near * 0.4 }}><FriendlyGhostBuddy size={size * 0.7} hue={g.hue} /></span>
            <NeonGem hue={g.hue} size={size} />
            {busy === g.key && <Loader2 className="spin nr-spin" size={16} />}
            <small className="nr-gem-label">{done ? 'Collected ✓' : g.dist <= NIGHT_COLLECT_M ? 'Tap to collect!' : fmtM(g.dist)}</small>
          </button>
        );
      })}

      {night && <span className="night-chip nr-chip"><Moon size={13} /> Night hunt · {open.length} near · {claimed.size}/{NIGHT_MAX}</span>}

      {/* No compass (or as a quick list): raid button + nearest gems */}
      {(!compassOn || nearRaids.length > 0) && (
        <div className="nr-dock">
          {nearRaids[0] && (
            <button className="nr-dock-raid" onClick={() => openRaidScreen(nearRaids[0].r.id)} style={{ ['--boss-glow' as string]: BOSSES[nearRaids[0].r.boss_type].glow }}>
              <Swords size={14} /> {BOSSES[nearRaids[0].r.boss_type].name} · {fmtM(nearRaids[0].d)} · Raid screen
            </button>
          )}
          {!compassOn && night && open.slice(0, 3).map((g) => (
            <button key={g.key} className={`nr-dock-gem ${g.dist <= NIGHT_COLLECT_M ? 'in-range' : ''}`} onClick={() => collect(g, fix, claimed)}>
              <NeonGem hue={g.hue} size={18} /> {g.dist <= NIGHT_COLLECT_M ? 'Collect neon gem' : `Neon gem · ${fmtM(g.dist)}`}
              {busy === g.key && <Loader2 className="spin" size={13} />}
            </button>
          ))}
          {!compassOn && night && open.length > 0 && <small className="nr-dock-note">A Friendly Ghost Buddy is guarding each gem 👻</small>}
        </div>
      )}

      {combat.msg && <div className="night-toast bad">{combat.msg}</div>}
      {toast && <div className={`night-toast ${toast.ok ? 'ok' : 'bad'}`} onClick={() => setToast(null)}>{toast.text}</div>}
      <DamageFloats floats={combat.floats} />
      {combat.result && !winClosed && <RaidVictory result={combat.result} onClose={() => setWinClosed(true)} />}
    </div>
  );
}
