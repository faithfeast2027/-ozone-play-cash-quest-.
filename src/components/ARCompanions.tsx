import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Users, Music2, Sparkles, X, Volume2, VolumeX, ShoppingBag } from 'lucide-react';
import { SHOP, buy, wear, useShop, itemById, wornIcon, sparkBalance, type ShopItem } from '@/lib/buddyShop';
import { sfx, haptic, isSfxOn, getVoiceVolume, setVoiceVolume, useVoiceVolume, setSfxVolume, useSoundSettings, unlockAudio } from '@/lib/sfx';
import { useA11y } from '@/lib/a11y';
import type { PersonaId } from '@/lib/characters';
import { reportBuddyActivity } from '@/lib/progress';
import { addXp, allBuddies, has, nextUnlock, xpToNext, MAX_LEVEL, type BuddyProgress } from '@/lib/buddyLevels';
import '@/ar-companions.css';

// "Walk With Me" — the crew walks beside you in AR Drops.
// Pick one buddy or the whole crew. They bob along while you walk (step detection via DeviceMotion),
// break into dances when you stop, and each has a signature move you trigger by tapping them.

type Buddy = { id: PersonaId; name: string; img: string; move: string; moveLabel: string };
export const AR_BUDDIES: Buddy[] = [
  { id: 'ozone', name: 'Ozone', img: '/assets/ar/ozone.webp', move: 'orb', moveLabel: 'Signal orb toss' },
  { id: 'volt', name: 'Volt', img: '/assets/ar/volt.webp', move: 'zap', moveLabel: 'Lightning dash' },
  { id: 'ember', name: 'Ember', img: '/assets/ar/ember.webp', move: 'flame', moveLabel: 'Fire spin' },
  { id: 'nova', name: 'Nova', img: '/assets/ar/nova.webp', move: 'float', moveLabel: 'Star float' },
];
const BASE_DANCES = ['groove', 'bounce', 'spin', 'wiggle', 'shuffle', 'floss'] as const;
const UNLOCK_DANCES = ['moonwalk', 'robot', 'helicopter'] as const;
type Dance = (typeof BASE_DANCES)[number] | (typeof UNLOCK_DANCES)[number];
/** Dances a buddy at this level knows. */
const dancesFor = (level: number): Dance[] => [...BASE_DANCES, ...UNLOCK_DANCES.filter((d) => has(level, d))];
type Mode = 'off' | 'one' | 'all';
type Act = { kind: 'walk' | 'idle' | 'dance' | 'move'; dance?: Dance; n: number };

const MODE_KEY = 'ozone_ar_buddy_mode';
const PICK_KEY = 'ozone_ar_buddy_pick';
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };
const pick = <T,>(a: readonly T[]) => a[Math.floor(Math.random() * a.length)];

const LINES: Record<PersonaId, string[]> = {
  ozone: ['Signal locked!', 'Let\'s get these sparks!', 'We moving!'],
  volt: ['Too fast for ya!', 'Keep up!', 'Zoom zoom!'],
  ember: ['Streak stays lit!', 'Feel that heat!', 'On fire today!'],
  nova: ['Written in the stars.', 'Float with me!', 'Cosmic vibes.'],
};
// things they say on their own during a walk
const WALK_TALK: Record<PersonaId, string[]> = {
  ozone: ['Every step is a spark, fam.', 'I can feel a drop nearby. Keep going!', 'This is a good walk. Real talk.', 'Stay charged, we got this.', 'Look up, check your surroundings, then let\'s get it.'],
  volt: ['I could run this whole block in two seconds.', 'Pick up the pace, champ!', 'Lightning legs, activate!', 'Race you to the next corner!', 'Feeling electric today.'],
  ember: ['Don\'t you dare break that streak.', 'We\'re heating up now!', 'Hydrate, then dominate.', 'That\'s the energy I like to see!', 'Keep that fire going!'],
  nova: ['The stars say a bonus is close.', 'Breathe in, step out. Nice.', 'I mapped the route in my head. You\'re doing great.', 'Tiny steps, big galaxy.', 'Ooh, look at that sky.'],
};
const IDLE_TALK: Record<PersonaId, string[]> = {
  ozone: ['Taking a break? I\'ll dance till we move.', 'Yo, we walking or what?'],
  volt: ['Standing still? Not me!', 'Come on, let\'s go!'],
  ember: ['Rest up, then we go again.', 'I\'m keeping it warm for ya.'],
  nova: ['Peaceful here.', 'Take your time, star.'],
};
// each character's speaking voice (Web Speech API)
const VOICE: Record<PersonaId, { pitch: number; rate: number }> = {
  ozone: { pitch: 0.75, rate: 1.0 },
  volt: { pitch: 1.15, rate: 1.25 },
  ember: { pitch: 1.2, rate: 1.05 },
  nova: { pitch: 1.5, rate: 0.95 },
};
const VOICE_KEY = 'ozone_ar_buddy_voice';
function speak(id: PersonaId, text: string) {
  try {
    const synth = window.speechSynthesis; if (!synth) return;
    synth.cancel();
    const u = new SpeechSynthesisUtterance(text.replace(/[^\w\s.,!?']/g, ''));
    const v = VOICE[id]; u.pitch = v.pitch; u.rate = v.rate; u.volume = getVoiceVolume();
    const en = synth.getVoices().filter((x) => x.lang?.toLowerCase().startsWith('en'));
    if (en.length) u.voice = en[['ozone', 'volt', 'ember', 'nova'].indexOf(id) % en.length] ?? en[0];
    synth.speak(u);
  } catch { /* speech unsupported */ }
}

/** Detects walking from accelerometer swings (works without GPS speed). */
function useWalking(onStep?: () => void) {
  const [walking, setWalking] = useState(false);
  const stepRef = useRef(onStep); stepRef.current = onStep;
  useEffect(() => {
    let lastStep = 0; let prev = 0; let rising = false;
    const onMotion = (e: DeviceMotionEvent) => {
      const a = e.accelerationIncludingGravity; if (!a || a.x == null) return;
      const m = Math.hypot(a.x ?? 0, a.y ?? 0, a.z ?? 0);
      const now = performance.now();
      if (m > prev && m > 11.2) rising = true;
      if (rising && m < prev) { rising = false; if (now - lastStep > 280) { lastStep = now; stepRef.current?.(); } }
      prev = m;
    };
    window.addEventListener('devicemotion', onMotion);
    const t = window.setInterval(() => setWalking(performance.now() - lastStep < 1600), 500);
    return () => { window.removeEventListener('devicemotion', onMotion); window.clearInterval(t); };
  }, []);
  return walking;
}

/** Call from a tap (iOS needs a user gesture before DeviceMotion events flow). */
export async function requestMotionPermission() {
  const D = (window as unknown as { DeviceMotionEvent?: { requestPermission?: () => Promise<string> } }).DeviceMotionEvent;
  if (D && typeof D.requestPermission === 'function') { try { await D.requestPermission(); } catch { /* ignore */ } }
}

export default function ARCompanions({ celebrate = 0, bottomOffset = 96, weather }: { celebrate?: number; bottomOffset?: number; weather?: 'clear' | 'cloud' | 'fog' | 'rain' | 'snow' | 'storm' }) {
  // Buddies are the show: only the in-app Reduce motion switch stops them (not the phone's OS setting).
  const reduced = useA11y().reduceMotion;
  const [mode, setMode] = useState<Mode>(() => (read(MODE_KEY) as Mode) || 'one');
  const [sel, setSel] = useState<PersonaId>(() => (AR_BUDDIES.some((b) => b.id === read(PICK_KEY)) ? read(PICK_KEY) as PersonaId : 'ozone'));
  const [picker, setPicker] = useState(false);
  const shop = useShop();
  const [shopOpen, setShopOpen] = useState(false);
  const [shopFor, setShopFor] = useState<PersonaId | null>(null);
  const [sparks, setSparks] = useState<number | null>(null);
  const [shopMsg, setShopMsg] = useState('');
  const [buying, setBuying] = useState<string | null>(null);
  const [acts, setActs] = useState<Record<string, Act>>({});
  const [bubble, setBubble] = useState<{ id: PersonaId; text: string; n: number } | null>(null);
  const [levels, setLevels] = useState<Record<string, BuddyProgress>>(() => allBuddies(AR_BUDDIES.map((b) => b.id)));
  const [levelUp, setLevelUp] = useState<{ id: PersonaId; level: number; n: number } | null>(null);
  const shownRef = useRef<Buddy[]>([]);
  const sayRef = useRef<(id: PersonaId, text: string, voice?: boolean) => void>(() => {});
  const stepBuf = useRef(0);
  const gainXp = useCallback((ids: PersonaId[], amount: number, tap = false) => {
    const next: Record<string, BuddyProgress> = {};
    let announce: { id: PersonaId; level: number; unlock?: string } | null = null;
    for (const id of ids) {
      const r = addXp(id, amount, tap);
      next[id] = r.progress;
      if (r.leveled.length) announce = { id, level: r.progress.level, unlock: r.gained[r.gained.length - 1]?.label };
    }
    setLevels((s) => ({ ...s, ...next }));
    if (announce) {
      const a = announce;
      sfx.combo(5); haptic([20, 40, 20, 40, 60]);
      setLevelUp({ id: a.id, level: a.level, n: Date.now() });
      window.setTimeout(() => setLevelUp((l) => (l && l.id === a.id ? null : l)), 3200);
      const name = AR_BUDDIES.find((b) => b.id === a.id)?.name ?? '';
      sayRef.current(a.id, a.unlock ? `Level ${a.level}! Unlocked ${a.unlock}!` : `${name} hit level ${a.level}!`);
    }
  }, []);
  // 1 XP per 5 steps for each buddy walking with you
  const walking = useWalking(useCallback(() => {
    stepBuf.current += 1;
    if (stepBuf.current >= 5) { stepBuf.current = 0; const ids = shownRef.current.map((b) => b.id); if (ids.length) { gainXp(ids, 1); reportBuddyActivity('steps', 5); } }
  }, [gainXp]));
  const idleSince = useRef(performance.now());
  const bubbleTimer = useRef<number | null>(null);

  const shown = useMemo(() => (mode === 'off' ? [] : mode === 'all' ? AR_BUDDIES : AR_BUDDIES.filter((b) => b.id === sel)), [mode, sel]);
  shownRef.current = shown;
  const lv = (id: PersonaId) => levels[id]?.level ?? 1;

  const setAct = useCallback((id: string, a: Omit<Act, 'n'>, ms?: number) => {
    const n = Date.now() + Math.random();
    setActs((s) => ({ ...s, [id]: { ...a, n } }));
    if (ms) window.setTimeout(() => setActs((s) => (s[id]?.n === n ? { ...s, [id]: { kind: 'idle', n: Date.now() } } : s)), ms);
  }, []);

  const [voiceOn, setVoiceOn] = useState(() => read(VOICE_KEY) !== '0');
  const { volume: sfxVol, pack: sfxPack } = useSoundSettings();
  const voiceVol = useVoiceVolume();
  const voiceRef = useRef(voiceOn); voiceRef.current = voiceOn;
  useEffect(() => () => { try { window.speechSynthesis?.cancel(); } catch { /* ignore */ } }, []);
  const say = useCallback((id: PersonaId, text: string, voice = true) => {
    setBubble({ id, text, n: Date.now() });
    if (voice && voiceRef.current && isSfxOn()) { sfx.mascot('boop'); window.setTimeout(() => speak(id, text), 140); }
    if (bubbleTimer.current) window.clearTimeout(bubbleTimer.current);
    bubbleTimer.current = window.setTimeout(() => setBubble(null), 2400);
  }, []);
  sayRef.current = say;

  // walking vs idle: walk-cycle while moving, spontaneous dances after standing still
  useEffect(() => {
    if (walking) idleSince.current = performance.now();
    setActs((s) => {
      const next = { ...s };
      for (const b of AR_BUDDIES) {
        const cur = next[b.id];
        if (cur?.kind === 'move') continue;
        if (walking && cur?.kind !== 'walk') next[b.id] = { kind: 'walk', n: Date.now() };
        if (!walking && cur?.kind === 'walk') next[b.id] = { kind: 'idle', n: Date.now() };
      }
      return next;
    });
  }, [walking]);
  useEffect(() => {
    if (reduced) return;
    const t = window.setInterval(() => {
      if (walking || !shown.length) return;
      if (performance.now() - idleSince.current < 3500) return;
      const b = pick(shown);
      setAct(b.id, { kind: 'dance', dance: pick(dancesFor(lv(b.id))) }, 3200);
    }, 2600);
    return () => window.clearInterval(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [walking, shown, reduced, setAct, levels]);

  // ambient chatter: someone says something every ~25-50 s (more often while walking)
  useEffect(() => {
    if (!shown.length) return;
    let t = 0;
    const loop = () => {
      t = window.setTimeout(() => {
        const b = pick(shown);
        say(b.id, pick((walking ? WALK_TALK : IDLE_TALK)[b.id]));
        loop();
      }, (walking ? 22000 : 40000) + Math.random() * 20000);
    };
    loop();
    return () => window.clearTimeout(t);
  }, [shown, walking, say]);

  // buddies react to the real weather once when it loads
  const saidWeather = useRef(false);
  useEffect(() => {
    if (!weather || saidWeather.current || !shown.length) return;
    saidWeather.current = true;
    const lines: Record<string, string> = { clear: 'Sun\'s out! Perfect walking weather.', cloud: 'Little cloudy, still a vibe.', fog: 'Spooky fog... stay close!', rain: 'It\'s raining! Watch your step out there.', snow: 'Snow day! Bundle up!', storm: 'Storm out there. Safety first, okay?' };
    window.setTimeout(() => say(shown[0].id, lines[weather]), 2500);
  }, [weather, shown, say]);

  // a drop got collected: everyone celebrates
  useEffect(() => {
    if (!celebrate) return;
    shown.forEach((b, i) => window.setTimeout(() => setAct(b.id, { kind: 'dance', dance: pick(dancesFor(lv(b.id))) }, 3000), i * 120));
    if (shown[0]) say(shown[0].id, 'LET\'S GOOO! 🎉');
    if (shown.length) window.setTimeout(() => gainXp(shown.map((b) => b.id), 50), 900);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [celebrate]);

  const danceParty = () => {
    sfx.combo(3); haptic([10, 30, 10]);
    shown.forEach((b, i) => { const d = dancesFor(lv(b.id)); window.setTimeout(() => setAct(b.id, { kind: 'dance', dance: mode === 'all' ? d[(i + Math.floor(Date.now() / 1000)) % d.length] : pick(d) }, 4200), i * 140); });
    if (shown.length) say(pick(shown).id, 'Dance break! 🕺');
    if (shown.length) gainXp(shown.map((b) => b.id), 3, true);
    if (shown.length) reportBuddyActivity('dance');
  };

  const signature = (b: Buddy) => {
    sfx.whoosh(); sfx.mascot("happy"); haptic(14);
    setAct(b.id, { kind: 'move' }, 2000);
    say(b.id, pick(LINES[b.id]));
    gainXp([b.id], 2, true);
    reportBuddyActivity('tap');
  };

  const choose = (m: Mode, id?: PersonaId) => {
    sfx.tap(); setMode(m); write(MODE_KEY, m);
    if (id) { setSel(id); write(PICK_KEY, id); }
    setPicker(false);
    if (m !== 'off') {
      requestMotionPermission();
      const who = m === 'all' ? AR_BUDDIES[0].id : (id ?? sel);
      say(who, m === 'all' ? 'Whole crew\'s here! Let\'s walk!' : pick(LINES[who]));
    }
  };

  return (
    <>
      {shown.length > 0 && (
        <div className={`arc-lane ${mode === 'all' ? 'crew' : 'solo'}`} style={{ bottom: bottomOffset }}>
          {shown.map((b, i) => {
            const a = acts[b.id] ?? { kind: 'idle', n: 0 };
            const cls0 = a.kind === 'move' ? `move-${b.move}` : a.kind === 'dance' ? `dance-${a.dance}` : a.kind;
            const cls = cls0;
            return (
              <button key={b.id} className={`arc-buddy ${reduced ? 'reduced' : ''} ${has(lv(b.id), 'aura') ? 'aura' : ''} ${has(lv(b.id), 'evolved') ? 'evolved' : ''} ${has(lv(b.id), 'trail') && a.kind === 'walk' ? 'trail' : ''} ${levelUp?.id === b.id ? 'leveling' : ''}`} style={{ ['--i' as string]: i, animationDelay: `${i * -0.23}s` }}
                onClick={() => signature(b)} aria-label={`${b.name}: tap for ${b.moveLabel}`}>
                {bubble?.id === b.id && <span key={bubble.n} className="arc-bubble">{bubble.text}</span>}
                <span className="arc-drift" style={{ animationDelay: `${i * -1.7}s` }}>
                  <span key={a.n} className={`arc-body ${cls}`} style={{ animationDelay: a.kind === 'walk' || a.kind === 'idle' ? `${i * -0.19}s` : '0s' }}>
                    {(() => { const w = shop.worn[b.id] ?? {}; const glow = itemById(w.glow); const hat = itemById(w.hat); const face = itemById(w.face);
                      return <>
                        <img src={b.img} alt="" draggable={false} style={glow?.color ? { filter: `drop-shadow(0 0 10px ${glow.color}) drop-shadow(0 0 22px ${glow.color}) drop-shadow(0 6px 10px rgba(0,0,0,.45))` } : undefined} />
                        {hat && <span className={`arc-acc acc-hat ${hat.id}`} aria-hidden>{wornIcon(hat)}</span>}
                        {face && <span className={`arc-acc acc-face ${face.id}`} aria-hidden>{wornIcon(face)}</span>}
                      </>; })()}
                  </span>
                  {a.kind === 'move' && <span key={`fx${a.n}`} className={`arc-fx fx-${b.move}`}>{Array.from({ length: 8 }).map((_, k) => <i key={k} style={{ ['--k' as string]: k }} />)}</span>}
                </span>
                {has(lv(b.id), 'evolved') && <span className="arc-crown" aria-hidden>👑</span>}
                {levelUp?.id === b.id && <span key={`lu${levelUp.n}`} className="arc-levelup">LEVEL {levelUp.level}!</span>}
                <span className="arc-shadow" />
                <span className="arc-lv">Lv {lv(b.id)}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="arc-dock" style={{ bottom: bottomOffset + 6 }}>
        {shown.length > 0 && <button className="ar-btn arc-dock-btn" onClick={danceParty}><Music2 size={15} /> Dance</button>}
        <button className="ar-btn arc-dock-btn" onClick={() => { sfx.tap(); setPicker((p) => !p); setShopOpen(false); }}><Users size={15} /> Buddies</button>
        <button className="ar-btn arc-dock-btn" onClick={() => { sfx.tap(); setPicker(false); setShopOpen((o) => !o); setShopMsg(''); sparkBalance().then(setSparks); }}><ShoppingBag size={15} /> Shop</button>
      </div>

      {shopOpen && (() => {
        const target = (shopFor && AR_BUDDIES.find((b) => b.id === shopFor)) || shown[0] || AR_BUDDIES[0];
        const worn = shop.worn[target.id] ?? {};
        const act = async (it: ShopItem) => {
          if (shop.owned.includes(it.id)) { wear(target.id, it); sfx.tap(); return; }
          setBuying(it.id); setShopMsg('');
          try { await buy(it, target.id); sfx.coin(); haptic([12, 30, 12]); say(target.id, `Ooh, ${it.name}! I love it!`); sparkBalance().then(setSparks); }
          catch (e) { setShopMsg(e instanceof Error ? e.message : 'Purchase failed.'); }
          finally { setBuying(null); }
        };
        return (
          <div className="arc-picker arc-shop" style={{ bottom: bottomOffset + 58 }}>
            <div className="arc-picker-head"><b><ShoppingBag size={13} /> BUDDY SHOP</b><span className="arc-sparks">⚡ {sparks ?? '—'}</span><button onClick={() => setShopOpen(false)} aria-label="Close"><X size={14} /></button></div>
            <div className="arc-shop-who">
              {AR_BUDDIES.map((b) => <button key={b.id} className={target.id === b.id ? 'on' : ''} onClick={() => setShopFor(b.id)} aria-label={`Dress ${b.name}`}><img src={b.img} alt="" /></button>)}
            </div>
            <div className="arc-shop-grid">
              {SHOP.map((it) => { const own = shop.owned.includes(it.id); const on = worn[it.slot] === it.id;
                return <button key={it.id} className={`arc-item ${on ? 'on' : ''}`} disabled={buying === it.id} onClick={() => act(it)}>
                  <span className="arc-item-ic">{it.icon}</span><b>{it.name}</b><small>{on ? 'Wearing' : own ? 'Wear' : `⚡ ${it.cost}`}</small>
                </button>; })}
            </div>
            <p className="arc-tip">{shopMsg || `Dressing ${target.name}. Buy once, then any buddy can wear it. Tap again to take it off.`}</p>
          </div>
        );
      })()}

      {picker && (
        <div className="arc-picker" style={{ bottom: bottomOffset + 58 }}>
          <div className="arc-picker-head"><b><Sparkles size={13} /> WALK WITH ME</b><button onClick={() => setPicker(false)} aria-label="Close"><X size={14} /></button></div>
          <div className="arc-grid">
            {AR_BUDDIES.map((b) => (
              <button key={b.id} className={`arc-opt ${mode === 'one' && sel === b.id ? 'on' : ''}`} onClick={() => choose('one', b.id)}>
                <img src={b.img} alt="" /><b>{b.name} <span className="arc-lv-inline">Lv {lv(b.id)}</span></b>
                {(() => { const p = levels[b.id]; const L = p?.level ?? 1; const pct = L >= MAX_LEVEL ? 100 : Math.round(((p?.xp ?? 0) / xpToNext(L)) * 100); const nu = nextUnlock(L);
                  return <><span className="arc-xp"><i style={{ width: `${pct}%` }} /></span><small>{L >= MAX_LEVEL ? 'Max level · Evolved' : nu ? `Lv ${nu.level}: ${nu.label}` : b.moveLabel}</small></>; })()}
              </button>
            ))}
          </div>
          <div className="arc-row">
            <button className={`arc-wide ${mode === 'all' ? 'on' : ''}`} onClick={() => choose('all')}><Users size={14} /> Whole crew</button>
            <button className={`arc-wide ${mode === 'off' ? 'on' : ''}`} onClick={() => choose('off')}>Hide buddies</button>
          </div>
          <div className="arc-row">
            <button className={`arc-wide ${voiceOn ? 'on' : ''}`} onClick={() => { const v = !voiceOn; setVoiceOn(v); write(VOICE_KEY, v ? '1' : '0'); if (v && shown[0]) say(shown[0].id, 'Hey! I\'m here.'); else { try { window.speechSynthesis?.cancel(); } catch { /* ignore */ } } }}>
              {voiceOn ? <Volume2 size={14} /> : <VolumeX size={14} />} {voiceOn ? 'Voices on' : 'Voices off'}
            </button>
          </div>
          <div className="volume-row">
            <span>Sounds</span>
            <input type="range" min={0} max={100} step={5} value={Math.round(sfxVol * 100)} aria-label="Buddy and game sound volume" disabled={sfxPack === 'off'}
              onChange={(e) => { unlockAudio(); setSfxVolume(Number(e.target.value) / 100); }}
              onPointerUp={() => sfx.pop(true)} />
            <output>{sfxPack === 'off' ? 'Off' : `${Math.round(sfxVol * 100)}%`}</output>
          </div>
          <div className="volume-row">
            <span>Voice</span>
            <input type="range" min={0} max={100} step={5} value={Math.round(voiceVol * 100)} aria-label="Buddy voice volume" disabled={!voiceOn}
              onChange={(e) => setVoiceVolume(Number(e.target.value) / 100)}
              onPointerUp={() => { if (voiceOn && shown[0]) say(shown[0].id, 'How\'s this?'); }} />
            <output>{Math.round(voiceVol * 100)}%</output>
          </div>
          <p className="arc-tip">Still quiet? Flip the phone's ring/silent switch off silent and turn the side volume buttons up.</p>
          <p className="arc-tip">Walk and they walk with you (and earn XP). Collect drops for big XP. Level up to unlock new dances, a sparkle trail, an aura, and their evolved form at Lv 20.</p>
        </div>
      )}
    </>
  );
}
