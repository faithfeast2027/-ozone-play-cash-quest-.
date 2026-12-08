import { useEffect, useRef, useState } from 'react';
import { sfx, haptic, unlockAudio } from '@/lib/sfx';
import GhostRaces, { GhostRecorderStrip } from '@/components/GhostRaces';
import { EggMini } from '@/components/Hatchery';
import {
  X,
  Footprints,
  Sparkles,
  Play,
  Square,
  TrendingUp,
  Clock,
} from 'lucide-react';
import {
  fetchActiveWalkSession,
  fetchWalkHistory,
  supabase,
  fetchWallet,
  getOrCreatePlayerId,
  startWalkSession,
  updateWalkSession,
  type WalkSession,
} from '@/lib/supabase';

const STEPS_PER_METER = 1.35;
const STEPS_PER_SPARK = 100;
// Free for every signed-in player: walking earns PLAY sparks only (never cashable).
// Must match v_daycap in public.bank_walk (supabase free_walking.sql).
const DAILY_WALK_CAP = 200;
const MAX_SPEED_MS = 3.4;

type Props = {
  onClose: () => void;
  onWalletUpdate?: () => void;
};

export default function WalkEarn({ onClose, onWalletUpdate }: Props) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<WalkSession | null>(null);
  const [steps, setSteps] = useState(0);
  const [distanceM, setDistanceM] = useState(0);
  const [gpsStatus, setGpsStatus] = useState<'idle' | 'searching' | 'tracking' | 'denied'>('idle');
  const [history, setHistory] = useState<WalkSession[]>([]);
  const [ghostsOpen, setGhostsOpen] = useState(false);

  const watchIdRef = useRef<number | null>(null);
  const lastPosRef = useRef<{ lat: number; lon: number; t: number } | null>(null);
  const stepsRef = useRef(0);
  const distRef = useRef(0);
  const sessionIdRef = useRef<string | null>(null);
  const playerIdRef = useRef(getOrCreatePlayerId());
  // Keep the screen awake while a walk is tracking, so GPS keeps updating.
  // Coin "ching ching" every 444 steps.
  const COIN_EVERY_STEPS = 444;
  const lastCoinMilestoneRef = useRef(0);
  // Ching routes through the player's selected sound pack + volume (src/lib/sfx.ts).
  const playChing = () => { sfx.ching(); haptic([30, 60, 30]); };
  const [coinPop, setCoinPop] = useState(false);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const wantAwakeRef = useRef(false);
  const [screenAwake, setScreenAwake] = useState<'on' | 'unsupported' | 'off'>('off');
  const acquireWakeLock = async () => {
    wantAwakeRef.current = true;
    const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void>; addEventListener: (e: string, f: () => void) => void }> } };
    if (!nav.wakeLock) { setScreenAwake('unsupported'); return; }
    try {
      if (wakeLockRef.current) return;
      const lock = await nav.wakeLock.request('screen');
      wakeLockRef.current = lock;
      setScreenAwake('on');
      lock.addEventListener('release', () => { wakeLockRef.current = null; if (!wantAwakeRef.current) setScreenAwake('off'); });
    } catch { setScreenAwake('unsupported'); }
  };
  const releaseWakeLock = () => {
    wantAwakeRef.current = false;
    wakeLockRef.current?.release().catch(() => {});
    wakeLockRef.current = null;
    setScreenAwake('off');
  };
  useEffect(() => {
    // Browsers drop the wake lock when the tab is hidden; grab it again when the player comes back.
    const onVis = () => { if (document.visibilityState === 'visible' && wantAwakeRef.current) acquireWakeLock(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { document.removeEventListener('visibilitychange', onVis); releaseWakeLock(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const active = await fetchActiveWalkSession();
        if (active) {
          setSession(active);
          sessionIdRef.current = active.id;
          stepsRef.current = active.steps;
          lastCoinMilestoneRef.current = Math.floor(active.steps / 444);
          distRef.current = active.distance_m;
          setSteps(active.steps);
          setDistanceM(active.distance_m);
        }
      } catch (err) {
        setError('Could not load your walk.');
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const stopGps = () => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setGpsStatus('idle');
    releaseWakeLock();
  };

  useEffect(() => () => stopGps(), []);

  const beginWalk = async () => {
    setError(null);
    if (!navigator.geolocation) {
      setError('Location is not available on this device.');
      return;
    }
    setGpsStatus('searching');
    acquireWakeLock();
    unlockAudio();
    if (!session) {
      try {
        const newSession = await startWalkSession();
        setSession(newSession);
        sessionIdRef.current = newSession.id;
      } catch {
        setError('Could not start a walk session.');
        setGpsStatus('idle');
        return;
      }
    }
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        setGpsStatus('tracking');
        const { latitude, longitude } = pos.coords;
        const last = lastPosRef.current;
        if (last) {
          const d = haversine(last.lat, last.lon, latitude, longitude);
          const dt = Math.max((pos.timestamp - last.t) / 1000, 0.5);
          if (d > 1 && d < 200 && d / dt <= MAX_SPEED_MS) {
            distRef.current += d;
            stepsRef.current += Math.round(d * STEPS_PER_METER);
            setDistanceM(Math.round(distRef.current));
            setSteps(stepsRef.current);
            const milestone = Math.floor(stepsRef.current / COIN_EVERY_STEPS);
            if (milestone > lastCoinMilestoneRef.current) {
              lastCoinMilestoneRef.current = milestone;
              playChing();
              setCoinPop(true); setTimeout(() => setCoinPop(false), 1400);
            }
            if (sessionIdRef.current) {
              updateWalkSession(sessionIdRef.current, stepsRef.current, Math.round(distRef.current)).catch(() => {});
            }
          }
        }
        lastPosRef.current = { lat: latitude, lon: longitude, t: pos.timestamp };
      },
      () => {
        setGpsStatus('denied');
        setError('Location permission denied. Enable it to track your walk.');
      },
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 15000 },
    );
  };

  const finishWalk = async () => {
    stopGps();
    if (sessionIdRef.current) {
      try {
        const { data, error: bankErr } = await supabase.rpc('bank_walk', { p_session: sessionIdRef.current, p_player_id: playerIdRef.current });
        if (bankErr) throw bankErr;
        const r = data as { sparks: number; today: number; cap: number };
        if (r.sparks > 0) { await fetchWallet(playerIdRef.current); onWalletUpdate?.(); }
        else if (r.today >= r.cap) setError(`Daily walk limit reached (${r.cap} sparks). Come back tomorrow!`);
        fetchWalkHistory().then(setHistory).catch(() => {});
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not save your walk.');
      }
    }
    setSession(null);
    sessionIdRef.current = null;
    stepsRef.current = 0;
    lastCoinMilestoneRef.current = 0;
    distRef.current = 0;
    lastPosRef.current = null;
    setSteps(0);
    setDistanceM(0);
    fetchActiveWalkSession().then(() => {}).catch(() => {});
  };

  const distanceKm = (distanceM / 1000).toFixed(2);
  const sparksEarned = Math.min(Math.floor(steps / STEPS_PER_SPARK), DAILY_WALK_CAP);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="store-modal walk-modal" onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose}><X size={17} /></button>
        <p className="eyebrow">FREE / WALK FOR SPARKS</p>
        <h2>Walk to earn sparks.</h2>
        <p className="store-subtitle">Free for every player. Earn 1 spark per 100 steps at walking or jogging speed, up to {DAILY_WALK_CAP} a day. Sparks bank when you finish. Spend them on plots, boosts and games. Walking sparks are play sparks and can't be cashed out.</p>

        {error && <div className="checkout-error">{error}</div>}

        {loading ? (
          <div className="walk-loading">Getting your walk ready…</div>
        ) : (
          <div className="walk-active">
            <div className="walk-stat-grid">
              <div className="walk-stat">
                <Footprints size={18} />
                <strong>{steps.toLocaleString()}</strong>
                <small>steps</small>
              </div>
              <div className="walk-stat">
                <TrendingUp size={18} />
                <strong>{distanceKm} km</strong>
                <small>distance</small>
              </div>
              <div className="walk-stat accent">
                <Sparkles size={18} />
                <strong>{sparksEarned.toLocaleString()}</strong>
                <small>sparks earned</small>
              </div>
            </div>

            <div className={`gps-status gps-${gpsStatus}`}>
              <span className="gps-dot" />
              {gpsStatus === 'idle' && 'GPS ready'}
              {gpsStatus === 'searching' && 'Locking on to your position…'}
              {gpsStatus === 'tracking' && 'Live tracking active'}
              {gpsStatus === 'denied' && 'Location permission denied'}
            </div>
            <GhostRecorderStrip active={gpsStatus === 'tracking'} onOpen={() => setGhostsOpen(true)} />
            {coinPop && (
              <div className="walk-coin-pop" role="status" style={{ textAlign: 'center', fontWeight: 800, fontSize: 18, color: '#f5c542', margin: '4px 0', textShadow: '0 0 12px #f5c54288' }}>
                🪙 Ching ching! {Math.floor(steps / 444) * 444} steps
              </div>
            )}
            {gpsStatus !== 'idle' && gpsStatus !== 'denied' && (
              <p className="gps-awake-note" style={{ margin: '6px 2px 10px', fontSize: 11, opacity: .8 }}>
                {screenAwake === 'on'
                  ? '🔆 Screen stays on while you walk, so every step counts. Keep this screen open.'
                  : 'Keep this screen open and your phone unlocked while you walk. Tracking pauses if the screen turns off.'}
              </p>
            )}

            {session ? (
              <div className="walk-controls">
                <button className="primary-button full" onClick={finishWalk}>
                  <Square size={15} /> Finish walk · bank {sparksEarned} sparks
                </button>
                {gpsStatus !== 'tracking' && gpsStatus !== 'searching' && (
                  <button className="boost-button" onClick={beginWalk}><Play size={15} /> Resume tracking</button>
                )}
              </div>
            ) : (
              <div className="walk-controls">
                <button className="primary-button full" onClick={beginWalk}>
                  <Play size={15} /> Start a walk
                </button>
              </div>
            )}

            {session && (
              <p className="walk-tip">
                <Clock size={12} /> Started {new Date(session.started_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · keep this screen open while you move.
              </p>
            )}

            <EggMini key={history[0]?.id ?? 'none'} />
            <div className="walk-history">
              <strong>Recent walks</strong>
              {history.length === 0 ? (
                <p>No completed walks yet. Your first walk will appear here.</p>
              ) : (
                history.map((h) => (
                  <div key={h.id} className="walk-history-row">
                    <Footprints size={14} />
                    <span>{h.steps.toLocaleString()} steps</span>
                    <span>{(h.distance_m / 1000).toFixed(2)} km</span>
                    <span className="history-sparks"><Sparkles size={11} /> {h.sparks_earned}</span>
                  </div>
                ))
              )}
            </div>

            <button className="boost-button" onClick={() => setGhostsOpen(true)} style={{ marginBottom: 8 }}>👻 Friendly Ghost Buddies</button>
          </div>
        )}
      </div>
      {ghostsOpen && <div onClick={(e) => e.stopPropagation()}><GhostRaces playerId={playerIdRef.current} onClose={() => setGhostsOpen(false)} onWalletUpdate={onWalletUpdate} /></div>}
    </div>
  );
}

function haversine(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
