import { useEffect, useMemo, useRef, useState } from 'react';
import maplibregl, { type GeoJSONSource, type StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { X, ChevronLeft, Loader2, Play, Square, Trash2, Camera, CameraOff, Trophy, Footprints, Crosshair, Flag } from 'lucide-react';
import { sfx, haptic, unlockAudio } from '@/lib/sfx';
import { supabase } from '@/lib/supabase';
import type { PersonaId } from '@/lib/characters';
import { addXp } from '@/lib/buddyLevels';
import { BUDDY_IDS, buddyInfo, defaultBuddy } from '@/lib/buddyBattle';
import {
  GHOST_REWARD, MIN_GHOST_M, bearing, decodeTrack, deleteGhost, fetchGhosts, fetchRaces, finishRace, fmtDist, fmtTime, ghostAt, haversine,
  notifyGhostOwner, pace, saveGhost, startRace, useRouteRecorder, type GhostRace, type GhostRun, type RaceResult, type TrackPt,
} from '@/lib/ghostRuns';
import '@/ghost-races.css';

type Props = { playerId: string; onClose: () => void; onWalletUpdate?: () => void; startIn?: 'lobby' | 'record' };
type View = { kind: 'lobby' } | { kind: 'record' } | { kind: 'race'; ghost: GhostRun };

/** The cute see-through buddy ghost (used in lists, on the map, and in AR). */
export function FriendlyGhost({ buddy, size = 64, label }: { buddy: string; size?: number; label?: string }) {
  const info = buddyInfo(buddy);
  return (
    <span className="fg-ghost" style={{ ['--c' as string]: info.color, ['--s' as string]: `${size}px` }} aria-label={label ?? `${info.name} Friendly Ghost`}>
      <span className="fg-float">
        <span className="fg-sheet" /><i className="fg-spark a">✦</i><i className="fg-spark b">♥</i>
        <img src={info.img} alt="" draggable={false} />
      </span>
      {label && <em className="fg-tag">{label}</em>}
    </span>
  );
}

export default function GhostRaces({ playerId, onClose, onWalletUpdate, startIn = 'lobby' }: Props) {
  const [view, setView] = useState<View>(startIn === 'record' ? { kind: 'record' } : { kind: 'lobby' });
  const [userId, setUserId] = useState<string | null>(null);
  useEffect(() => { unlockAudio(); supabase.auth.getUser().then(({ data }) => setUserId(data.user?.id ?? null)); }, []);
  return (
    <div className="fg-root" role="dialog" aria-label="Friendly Ghost Buddies">
      {view.kind === 'lobby' && <Lobby userId={userId} onClose={onClose} onRecord={() => setView({ kind: 'record' })} onRace={(g) => setView({ kind: 'race', ghost: g })} />}
      {view.kind === 'record' && <Recorder onBack={() => setView({ kind: 'lobby' })} />}
      {view.kind === 'race' && <Race ghost={view.ghost} userId={userId} playerId={playerId} onBack={() => setView({ kind: 'lobby' })} onWalletUpdate={onWalletUpdate} />}
    </div>
  );
}

// ------------------------------------------------------------------ lobby
function Lobby({ userId, onClose, onRecord, onRace }: { userId: string | null; onClose: () => void; onRecord: () => void; onRace: (g: GhostRun) => void }) {
  const [ghosts, setGhosts] = useState<GhostRun[] | null>(null);
  const [races, setRaces] = useState<GhostRace[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const load = () => {
    fetchGhosts().then(setGhosts).catch((e) => { setGhosts([]); const c = (e as { code?: string })?.code; setErr(c === 'PGRST205' || c === '42P01' ? 'Friendly Ghost Buddies needs its one-time database update. Ask the admin to run the latest migration.' : 'Could not load ghosts.'); });
    if (userId) fetchRaces(userId).then(setRaces).catch(() => {});
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [userId]);
  const mine = (ghosts ?? []).filter((g) => g.user_id === userId);
  const friends = (ghosts ?? []).filter((g) => g.user_id !== userId);
  const best = mine.reduce<GhostRun | null>((b, g) => (!b || pace(g) > pace(b) ? g : b), null);
  const beatMine = races.filter((r) => r.ghost_owner === userId && r.racer !== userId && r.won);
  const myWins = races.filter((r) => r.racer === userId && r.won);
  const remove = async (g: GhostRun) => { if (!confirm('Delete this Friendly Ghost?')) return; try { await deleteGhost(g.id); load(); } catch (e) { setErr(e instanceof Error ? e.message : 'Delete failed.'); } };

  const row = (g: GhostRun, own: boolean) => (
    <div key={g.id} className="fg-row">
      <FriendlyGhost buddy={g.buddy} size={44} />
      <span className="fg-row-main">
        <b>{own ? (g.id === best?.id ? '⭐ Your best' : 'Your ghost') : (g.username ?? 'Friend')}</b>
        <small>{fmtDist(g.distance_m)} in {fmtTime(g.duration_s)} · {(pace(g) * 3.6).toFixed(1)} km/h · {new Date(g.created_at).toLocaleDateString()}</small>
      </span>
      {own && <button className="fg-icon-btn" onClick={() => remove(g)} aria-label="Delete ghost"><Trash2 size={14} /></button>}
      <button className="primary-button" onClick={() => { sfx.tap(); onRace(g); }}>Race</button>
    </div>
  );

  return (
    <div className="fg-lobby">
      <div className="fg-top">
        <button className="fg-icon" onClick={onClose} aria-label="Close"><X size={18} /></button>
        <div><p className="eyebrow">LIVE MAP / FRIENDLY GHOST BUDDIES</p><h2>👻 Friendly Ghost Buddies</h2></div>
      </div>
      <div className="fg-hero">
        <FriendlyGhost buddy={best?.buddy ?? defaultBuddy()} size={86} />
        <p>Record a walk and it becomes a Friendly Ghost: a see-through buddy that walks your exact route at your exact pace. Race your own best or a friend's ghost over {MIN_GHOST_M} m or more. Beat its time for <b>⚡ {GHOST_REWARD} sparks</b>.</p>
      </div>
      {err && <div className="checkout-error">{err}</div>}
      <button className="fg-big" onClick={() => { sfx.start(); onRecord(); }}><Footprints size={18} /> Record a new ghost walk <small>Walk With Me buddy joins</small></button>

      {beatMine.length > 0 && (
        <section className="fg-card hot">
          <h3>Friends who beat your ghosts</h3>
          {beatMine.slice(0, 5).map((r) => <p key={r.id} className="fg-feed">🏁 <b>{r.racer_name ?? 'A friend'}</b> beat your {fmtDist(r.distance_m)} ghost by {fmtTime(Math.max(1, r.ghost_time_s - (r.racer_time_s ?? 0)))}. Race back!</p>)}
        </section>
      )}

      <section className="fg-card">
        <h3>Friends' ghosts</h3>
        {ghosts === null ? <p className="fg-note"><Loader2 className="spin" size={13} /> Loading…</p>
          : friends.length === 0 ? <p className="fg-note">No friend ghosts yet. When friends or crew mates record walks, their ghosts show up here.</p>
          : friends.map((g) => row(g, false))}
      </section>
      <section className="fg-card">
        <h3>Your ghosts</h3>
        {ghosts !== null && mine.length === 0 ? <p className="fg-note">Record a walk of {MIN_GHOST_M} m or more to make your first ghost. You can also save one from Walk &amp; Earn.</p> : mine.map((g) => row(g, true))}
      </section>
      {myWins.length > 0 && <p className="fg-note center"><Trophy size={12} /> You've beaten {myWins.length} ghost{myWins.length > 1 ? 's' : ''}. Paid wins: up to 3 a day, once per ghost.</p>}
    </div>
  );
}

// ------------------------------------------------------------------ record
export function Recorder({ onBack }: { onBack: () => void }) {
  const [buddy, setBuddy] = useState<PersonaId>(defaultBuddy);
  const [on, setOn] = useState(false);
  const rec = useRouteRecorder(on);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => { if (!on) return; const t = window.setInterval(() => setTick((x) => x + 1), 1000); return () => window.clearInterval(t); }, [on]);
  useWakeLock(on);
  const start = () => { rec.reset(); setMsg(null); setOn(true); sfx.start(); haptic(15); };
  const stop = () => { setOn(false); sfx.tap(); };
  const save = async () => {
    setSaving(true);
    try { await saveGhost(rec.ptsRef.current, buddy, 'walkwithme'); sfx.win(); addXp(buddy, 15); setMsg({ ok: true, text: `Friendly Ghost saved! ${buddyInfo(buddy).name} will walk this route for your friends. 👻` }); rec.reset(); }
    catch (e) { sfx.hit(); setMsg({ ok: false, text: e instanceof Error ? e.message : 'Could not save.' }); }
    finally { setSaving(false); }
  };
  const live = on && rec.points.length > 0 ? (Date.now() - rec.points[0].t) / 1000 : rec.elapsed;
  void tick;
  const info = buddyInfo(buddy);
  return (
    <div className="fg-lobby">
      <div className="fg-top"><button className="fg-icon" onClick={() => { setOn(false); onBack(); }} aria-label="Back"><ChevronLeft size={18} /></button><div><p className="eyebrow">FRIENDLY GHOST BUDDIES / RECORD</p><h2>Record a ghost walk</h2></div></div>
      {!on && (
        <div className="fg-pick">
          {BUDDY_IDS.map((id) => <button key={id} className={buddy === id ? 'on' : ''} style={{ ['--c' as string]: buddyInfo(id).color }} onClick={() => setBuddy(id)}><img src={buddyInfo(id).img} alt="" /><b>{buddyInfo(id).name}</b></button>)}
        </div>
      )}
      <div className={`fg-walker ${on ? 'walking' : ''}`}><img src={info.img} alt="" style={{ filter: `drop-shadow(0 0 14px ${info.color})` }} /><span className="fg-ground" /></div>
      <div className="fg-stats">
        <div><b>{fmtDist(rec.distance)}</b><small>distance</small></div>
        <div><b>{fmtTime(live)}</b><small>time</small></div>
        <div><b>{rec.distance >= MIN_GHOST_M ? '✅' : `${Math.max(0, Math.ceil(MIN_GHOST_M - rec.distance))} m`}</b><small>{rec.distance >= MIN_GHOST_M ? 'ghost ready' : 'to a ghost'}</small></div>
      </div>
      <p className={`fg-gps gps-${rec.gps}`}>{rec.gps === 'idle' ? 'GPS ready' : rec.gps === 'searching' ? 'Locking on to your position…' : rec.gps === 'on' ? `Recording · ${rec.points.length} points` : 'Location is off. Turn it on to record.'}</p>
      {msg && <div className={`fg-toast ${msg.ok ? 'ok' : ''}`}>{msg.text}</div>}
      {!on ? (
        <div className="fg-actions">
          {rec.distance >= MIN_GHOST_M && rec.points.length >= 5 ? (
            <button className="primary-button full" onClick={save} disabled={saving}>{saving ? <Loader2 className="spin" size={15} /> : '👻'} Save as Friendly Ghost</button>
          ) : null}
          <button className={rec.points.length ? 'fg-ghost-btn full' : 'primary-button full'} onClick={start}><Play size={15} /> {rec.points.length ? 'Start over' : 'Start walking'}</button>
        </div>
      ) : (
        <div className="fg-actions"><button className="primary-button full" onClick={stop}><Square size={15} /> Stop</button></div>
      )}
      <p className="fg-note center">Keep this screen open while you walk. Walking or jogging pace only. Look up and stay safe. 🚶</p>
    </div>
  );
}

/** Small strip for Walk & Earn: records the walk's route alongside, offers to save it as a ghost when the walk stops. */
export function GhostRecorderStrip({ active, onOpen }: { active: boolean; onOpen?: () => void }) {
  const rec = useRouteRecorder(active);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [off, setOff] = useState(false);
  const can = !active && rec.distance >= MIN_GHOST_M && rec.points.length >= 5;
  const save = async () => {
    setSaving(true);
    try { const b = defaultBuddy(); await saveGhost(rec.ptsRef.current, b, 'walk'); sfx.win(); addXp(b, 15); setMsg('Saved as a Friendly Ghost! 👻'); rec.reset(); }
    catch (e) { setMsg(e instanceof Error ? e.message : 'Could not save.'); }
    finally { setSaving(false); }
  };
  if (off) return null;
  return (
    <div className="fg-strip">
      <FriendlyGhost buddy={defaultBuddy()} size={34} />
      <span>
        {msg ?? (active ? `Recording ghost route · ${fmtDist(rec.distance)}` : can ? `Route ready: ${fmtDist(rec.distance)} in ${fmtTime(rec.elapsed)}` : 'Walks of 300 m+ can become Friendly Ghosts')}
      </span>
      {can && !msg && <button className="primary-button" onClick={save} disabled={saving}>{saving ? <Loader2 className="spin" size={13} /> : 'Save ghost'}</button>}
      {!active && onOpen && <button className="fg-ghost-btn" onClick={onOpen}>👻 Friendly Ghost Buddies</button>}
      {can && !msg && <button className="fg-icon-btn" onClick={() => { rec.reset(); setOff(true); }} aria-label="Dismiss"><X size={13} /></button>}
    </div>
  );
}

function useWakeLock(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } };
    let lock: { release: () => Promise<void> } | null = null;
    const get = () => { nav.wakeLock?.request('screen').then((l) => { lock = l; }).catch(() => {}); };
    get();
    const vis = () => { if (document.visibilityState === 'visible') get(); };
    document.addEventListener('visibilitychange', vis);
    return () => { document.removeEventListener('visibilitychange', vis); lock?.release().catch(() => {}); };
  }, [on]);
}

// ------------------------------------------------------------------ race
const SATELLITE: StyleSpecification = {
  version: 8,
  sources: {
    sat: { type: 'raster', tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 19, attribution: 'Imagery © Esri, Maxar, Earthstar Geographics' },
    labels: { type: 'raster', tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 19 },
  },
  layers: [{ id: 'sat', type: 'raster', source: 'sat' }, { id: 'labels', type: 'raster', source: 'labels', paint: { 'raster-opacity': 0.85 } }],
};

type Phase = 'ready' | 'countdown' | 'racing' | 'finishing' | 'done';

function Race({ ghost, userId, playerId, onBack, onWalletUpdate }: { ghost: GhostRun; userId: string | null; playerId: string; onBack: () => void; onWalletUpdate?: () => void }) {
  const track = useMemo(() => decodeTrack(ghost.points), [ghost.points]);
  const [phase, setPhase] = useState<Phase>('ready');
  const [count, setCount] = useState(3);
  const [raceId, setRaceId] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<RaceResult | null>(null);
  const [ar, setAr] = useState(false);
  const [now, setNow] = useState(Date.now());
  const rec = useRouteRecorder(phase === 'racing' || phase === 'ready' || phase === 'countdown');
  const [offset, setOffset] = useState<[number, number] | null>(null); // [dlat, dlng] shift when racing far from the ghost's route
  const mapEl = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const ghostMk = useRef<maplibregl.Marker | null>(null);
  const meMk = useRef<maplibregl.Marker | null>(null);
  const finishing = useRef(false);
  const t0 = rec.points.length && phase === 'racing' ? rec.points[0].t : null;
  const own = ghost.user_id === userId;
  useWakeLock(phase === 'racing' || phase === 'countdown');

  // decide once (first fix) whether the ghost walks its real route or a "virtual" copy starting where you are
  useEffect(() => {
    if (offset || !rec.fix) return;
    const d = haversine(rec.fix.lat, rec.fix.lng, ghost.start_lat, ghost.start_lng);
    setOffset(d > 150 ? [rec.fix.lat - ghost.start_lat, rec.fix.lng - ghost.start_lng] : [0, 0]);
  }, [rec.fix, offset, ghost.start_lat, ghost.start_lng]);
  const shifted = (lat: number, lng: number): [number, number] => [lng + (offset?.[1] ?? 0), lat + (offset?.[0] ?? 0)];
  const virtual = !!offset && (offset[0] !== 0 || offset[1] !== 0);

  useEffect(() => { if (phase !== 'racing') return; const t = window.setInterval(() => setNow(Date.now()), 500); return () => window.clearInterval(t); }, [phase]);

  // map
  useEffect(() => {
    if (!mapEl.current) return;
    const map = new maplibregl.Map({ container: mapEl.current, style: SATELLITE, center: [ghost.start_lng, ghost.start_lat], zoom: 16.5, pitch: 45, attributionControl: { compact: true } });
    mapRef.current = map;
    map.on('load', () => {
      map.addSource('ghost-route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addSource('my-route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({ id: 'ghost-route-glow', type: 'line', source: 'ghost-route', paint: { 'line-color': buddyInfo(ghost.buddy).color, 'line-width': 9, 'line-opacity': 0.25, 'line-blur': 4 } });
      map.addLayer({ id: 'ghost-route', type: 'line', source: 'ghost-route', paint: { 'line-color': '#ffffff', 'line-width': 2.5, 'line-opacity': 0.8, 'line-dasharray': [2, 2] } });
      map.addLayer({ id: 'my-route', type: 'line', source: 'my-route', paint: { 'line-color': '#ff4f9a', 'line-width': 4 } });
      setNow(Date.now());
    });
    const el = document.createElement('div');
    el.className = 'fg-map-ghost';
    el.innerHTML = `<span class="fg-ghost" style="--c:${buddyInfo(ghost.buddy).color};--s:58px"><span class="fg-float"><span class="fg-sheet"></span><i class="fg-spark a">✦</i><i class="fg-spark b">♥</i><img src="${buddyInfo(ghost.buddy).img}" alt="" /></span></span>`;
    ghostMk.current = new maplibregl.Marker({ element: el }).setLngLat([ghost.start_lng, ghost.start_lat]).addTo(map);
    const me = document.createElement('div');
    me.style.cssText = 'width:18px;height:18px;border-radius:50%;background:#ff4f9a;border:3px solid #fff;box-shadow:0 0 0 7px #ff4f9a44,0 0 18px #ff4f9a';
    meMk.current = new maplibregl.Marker({ element: me });
    return () => { map.remove(); mapRef.current = null; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // draw the ghost route once we know where it goes
  useEffect(() => {
    const map = mapRef.current; if (!map || !offset) return;
    const draw = () => {
      (map.getSource('ghost-route') as GeoJSONSource | undefined)?.setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: track.map((p) => shifted(p.lat, p.lng)) } });
      map.flyTo({ center: shifted(ghost.start_lat, ghost.start_lng), zoom: 17, duration: 1200 });
    };
    if (map.isStyleLoaded()) draw(); else map.once('load', draw);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offset]);

  const elapsed = t0 ? Math.max(0, (now - t0) / 1000) : 0;
  const g = ghostAt(track, phase === 'racing' ? elapsed : 0);
  const myD = phase === 'racing' ? rec.distance : 0;
  const gap = myD - g.d; // + ahead, - behind

  // move markers + my trail
  useEffect(() => {
    const map = mapRef.current; if (!map) return;
    ghostMk.current?.setLngLat(shifted(g.lat, g.lng));
    if (rec.fix) { meMk.current?.setLngLat([rec.fix.lng, rec.fix.lat]); if (!meMk.current?.getElement().isConnected) meMk.current?.addTo(map); }
    if (phase === 'racing') (map.getSource('my-route') as GeoJSONSource | undefined)?.setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: rec.points.map((p) => [p.lng, p.lat]) } });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now, rec.fix, rec.points, phase]);

  // gap sound cues
  const lastLead = useRef<boolean | null>(null);
  useEffect(() => {
    if (phase !== 'racing' || rec.points.length < 2) return;
    const lead = gap >= 0;
    if (lastLead.current !== null && lead !== lastLead.current) { if (lead) { sfx.combo(4); haptic([10, 30, 10]); } else { sfx.whoosh(); haptic(20); } }
    lastLead.current = lead;
  }, [gap, phase, rec.points.length]);

  const begin = async () => {
    setErr(null);
    try {
      const id = await startRace(ghost.id);
      setRaceId(id); rec.reset(); setPhase('countdown'); setCount(3); sfx.tick();
      let c = 3;
      const t = window.setInterval(() => { c -= 1; setCount(c); if (c > 0) sfx.tick(); else { window.clearInterval(t); sfx.start(); haptic([30, 40, 30]); rec.reset(); setPhase('racing'); } }, 1000);
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not start the race.'); }
  };

  const finish = async (pts: TrackPt[]) => {
    if (!raceId || finishing.current) return;
    finishing.current = true; setPhase('finishing');
    try {
      const r = await finishRace(raceId, pts, playerId);
      setResult(r); setPhase('done');
      if (r.won) { sfx.win(); haptic([20, 40, 20, 40, 60]); addXp(defaultBuddy(), 20); if (r.reward) onWalletUpdate?.(); if (!own) notifyGhostOwner(raceId); }
      else sfx.over();
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not finish the race.'); setPhase('racing'); finishing.current = false; }
  };
  // auto finish once you've covered the ghost's distance
  useEffect(() => { if (phase === 'racing' && rec.distance >= ghost.distance_m) finish(rec.ptsRef.current); },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [rec.distance, phase]);

  const recenter = () => { if (rec.fix) mapRef.current?.flyTo({ center: [rec.fix.lng, rec.fix.lat], zoom: 17.5 }); };
  const info = buddyInfo(ghost.buddy);
  const pct = Math.min(100, (myD / ghost.distance_m) * 100);
  const gpct = Math.min(100, (g.d / ghost.distance_m) * 100);

  return (
    <div className="fg-race">
      <div ref={mapEl} className="fg-map" />
      {ar && <ARGhost ghostLat={shifted(g.lat, g.lng)[1]} ghostLng={shifted(g.lat, g.lng)[0]} me={rec.fix} gap={gap} buddy={ghost.buddy} racing={phase === 'racing'} />}
      <div className="fg-race-top">
        <button className="fg-icon" onClick={onBack} aria-label="Back"><ChevronLeft size={18} /></button>
        <b>{own ? 'Your ghost' : `${ghost.username ?? 'Friend'}'s ghost`} · {fmtDist(ghost.distance_m)} · {fmtTime(ghost.duration_s)}</b>
        <button className="fg-icon" onClick={recenter} aria-label="Center on me"><Crosshair size={16} /></button>
        <button className={`fg-icon ${ar ? 'on' : ''}`} onClick={() => { sfx.tap(); requestCompass(); setAr((v) => !v); }} aria-label="AR ghost">{ar ? <CameraOff size={16} /> : <Camera size={16} />}</button>
      </div>

      {phase === 'racing' && (
        <div className={`fg-meter ${gap >= 0 ? 'ahead' : 'behind'}`}>
          <strong>{rec.points.length < 2 ? 'GO! Start walking 🚶' : gap >= 0 ? `You're ${Math.round(gap)} m ahead!` : `Ghost is ${Math.round(-gap)} m ahead`}</strong>
          <div className="fg-track"><i className="me" style={{ left: `${pct}%` }} /><i className="gh" style={{ left: `${gpct}%`, ['--c' as string]: info.color }} /><span style={{ width: `${pct}%` }} /></div>
          <small>{fmtDist(myD)} / {fmtDist(ghost.distance_m)} · {fmtTime(elapsed)} {g.done ? '· ghost finished!' : ''}</small>
        </div>
      )}
      {virtual && phase !== 'done' && <div className="fg-chip">Far from this route, so the ghost walks a copy of it starting where you are. Walk any safe path. 👻</div>}

      <div className="fg-panel">
        {err && <div className="fg-toast">{err}</div>}
        {phase === 'ready' && (<>
          <div className="fg-panel-row"><FriendlyGhost buddy={ghost.buddy} size={54} /><p>Beat {fmtDist(ghost.distance_m)} in under <b>{fmtTime(ghost.duration_s)}</b>. Win ⚡ {GHOST_REWARD} sparks{own ? ' (your own ghost counts too)' : ''}. The ghost starts when you take your first steps.</p></div>
          <button className="primary-button full" onClick={begin} disabled={rec.gps !== 'on'}>{rec.gps === 'on' ? <><Play size={15} /> Start race</> : rec.gps === 'denied' ? 'Turn on location to race' : <><Loader2 className="spin" size={15} /> Finding GPS…</>}</button>
        </>)}
        {phase === 'countdown' && <div className="fg-count" key={count}>{count > 0 ? count : 'GO!'}</div>}
        {phase === 'racing' && <button className="fg-ghost-btn full" onClick={() => { if (confirm('End the race now? You only win by covering the full distance first.')) finish(rec.ptsRef.current); }}><Flag size={14} /> End race</button>}
        {phase === 'finishing' && <p className="fg-note center"><Loader2 className="spin" size={14} /> Checking your time…</p>}
        {phase === 'done' && result && (
          <div className="fg-result">
            <FriendlyGhost buddy={ghost.buddy} size={60} />
            <h3>{result.won ? '🏆 You beat the Friendly Ghost!' : result.reason === 'short' ? 'Race ended early' : '👻 The ghost wins this time'}</h3>
            <p>
              {result.reason === 'short' ? `You covered ${fmtDist(result.covered)} of ${fmtDist(result.distance)}.`
                : result.reason === 'speed' || result.reason === 'gps' || result.reason === 'clock' ? "That run didn't pass our walking-pace check, so it can't count."
                : `Your time ${fmtTime(result.racer_time)} vs ghost ${fmtTime(result.ghost_time)}.`}
              {result.won && (result.reward ? ` +${result.reward} sparks!` : ' No sparks this time (once per ghost, 3 paid wins a day).')}
            </p>
            <div className="fg-actions"><button className="primary-button full" onClick={onBack}>Back to ghosts</button></div>
          </div>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ AR overlay
async function requestCompass() {
  const D = (window as unknown as { DeviceOrientationEvent?: { requestPermission?: () => Promise<string> } }).DeviceOrientationEvent;
  if (D && typeof D.requestPermission === 'function') { try { await D.requestPermission(); } catch { /* ignore */ } }
}

function ARGhost({ ghostLat, ghostLng, me, gap, buddy, racing }: { ghostLat: number; ghostLng: number; me: { lat: number; lng: number } | null; gap: number; buddy: string; racing: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [cam, setCam] = useState<'starting' | 'on' | 'off'>('starting');
  const [heading, setHeading] = useState<number | null>(null);
  useEffect(() => {
    let stream: MediaStream | null = null; let cancelled = false;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) { setCam('off'); return; }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
        if (videoRef.current) { videoRef.current.srcObject = stream; videoRef.current.play().catch(() => {}); }
        setCam('on');
      } catch { setCam('off'); }
    })();
    return () => { cancelled = true; stream?.getTracks().forEach((t) => t.stop()); };
  }, []);
  useEffect(() => {
    const on = (e: DeviceOrientationEvent) => {
      const w = (e as DeviceOrientationEvent & { webkitCompassHeading?: number }).webkitCompassHeading;
      if (typeof w === 'number' && !Number.isNaN(w)) setHeading(w);
      else if (e.absolute && e.alpha != null) setHeading((360 - e.alpha) % 360);
    };
    const abs = 'ondeviceorientationabsolute' in window;
    window.addEventListener(abs ? 'deviceorientationabsolute' as 'deviceorientation' : 'deviceorientation', on);
    return () => window.removeEventListener(abs ? 'deviceorientationabsolute' as 'deviceorientation' : 'deviceorientation', on);
  }, []);
  const ahead = gap < 0; // ghost ahead of you
  const dist = me ? haversine(me.lat, me.lng, ghostLat, ghostLng) : null;
  const rel = me && heading != null ? ((bearing(me.lat, me.lng, ghostLat, ghostLng) - heading + 540) % 360) - 180 : 0;
  const inView = Math.abs(rel) < 35;
  return (
    <div className="fg-ar">
      <video ref={videoRef} muted playsInline autoPlay style={{ display: cam === 'on' ? 'block' : 'none' }} />
      {cam !== 'on' && <div className="fg-ar-fallback" />}
      {racing && ahead ? (
        <>
          <div className="fg-ar-ghost" style={{ left: `${50 + Math.max(-45, Math.min(45, rel * 1.3))}%`, transform: `translate(-50%, -50%) scale(${Math.max(0.5, Math.min(1.4, 30 / Math.max(8, dist ?? 30)))})`, opacity: inView || heading == null ? 1 : 0.45 }}>
            <FriendlyGhost buddy={buddy} size={120} label={`${Math.round(-gap)} m ahead`} />
          </div>
          {heading != null && !inView && <div className="fg-ar-arrow" style={{ transform: `translateX(-50%) rotate(${rel}deg)` }}>⬆️</div>}
          <p className="fg-ar-tip">{heading == null ? 'Catch up! The ghost is ahead on the route.' : inView ? 'There it is! Catch that ghost! 👻' : `Turn ${rel > 0 ? 'right' : 'left'} to spot the ghost`}</p>
        </>
      ) : (
        <p className="fg-ar-tip big">{racing ? `You're ahead by ${Math.round(gap)} m! The ghost is behind you. 😄` : 'Start the race to see your Friendly Ghost in AR.'}</p>
      )}
    </div>
  );
}
