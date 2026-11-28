import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Users, Music2, Sparkles, X, Volume2, VolumeX, ShoppingBag, MessageCircle, Mic, Send, Heart } from 'lucide-react';
import { think, chime, clean, type BuddyAction } from '@/lib/buddyBrain';
import { speakAs } from '@/lib/voices';
import { SHOP, VAULT, buyWithTreasure, buy, wear, useShop, itemById, wornIcon, sparkBalance, type ShopItem } from '@/lib/buddyShop';
import { sfx, haptic, isSfxOn, getVoiceVolume, setVoiceVolume, useVoiceVolume, setSfxVolume, useSoundSettings, unlockAudio } from '@/lib/sfx';
import { useA11y, setA11y, getA11y } from '@/lib/a11y';
import type { PersonaId } from '@/lib/characters';
import { reportBuddyActivity } from '@/lib/progress';
import { addXp, allBuddies, has, nextUnlock, xpToNext, MAX_LEVEL, type BuddyProgress } from '@/lib/buddyLevels';
import { rollTreasure, useTreasure, TREASURES, STEPS_PER_FIND, treasureCapReached, treasureById, type TreasureDef, type TreasureId } from '@/lib/treasure';
import { useBuddyLooks, withLook } from '@/lib/hatchery';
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
// One-time repair (Oct 24, 2026): cloud sync used to carry "Hide buddies" and Reduce motion
// between accounts and phones, which kept switching the buddies off. Wake them back up once.
(() => {
  try {
    if (localStorage.getItem('ozone_buddy_fix_v3')) return;
    localStorage.setItem('ozone_buddy_fix_v3', '1');
    if (localStorage.getItem(MODE_KEY) === 'off') localStorage.setItem(MODE_KEY, 'one');
    if (getA11y().reduceMotion) setA11y({ reduceMotion: false });
  } catch { /* ignore */ }
})();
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
const VOICE_KEY = 'ozone_ar_buddy_voice';
// Clear, gendered voices live in voices.ts (guys get guy voices, gyals get girl voices).
function speak(id: PersonaId, text: string) { speakAs(id, text); }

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

type ChatMsg = { k: number; who: 'me' | PersonaId; text: string };
const SR = () => (window as unknown as { SpeechRecognition?: new () => any; webkitSpeechRecognition?: new () => any }).SpeechRecognition || (window as unknown as { webkitSpeechRecognition?: new () => any }).webkitSpeechRecognition;

export default function ARCompanions({ celebrate = 0, bottomOffset = 96, weather }: { celebrate?: number; bottomOffset?: number; weather?: 'clear' | 'cloud' | 'fog' | 'rain' | 'snow' | 'storm' }) {
  // Buddies are the show: only the in-app Reduce motion switch stops them (not the phone's OS setting).
  const reduced = useA11y().reduceMotion;
  const [mode, setMode] = useState<Mode>(() => (read(MODE_KEY) as Mode) || 'one');
  const [sel, setSel] = useState<PersonaId>(() => (AR_BUDDIES.some((b) => b.id === read(PICK_KEY)) ? read(PICK_KEY) as PersonaId : 'ozone'));
  const [picker, setPicker] = useState(false);
  const shop = useShop();
  const looks = useBuddyLooks();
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
  const lootBuf = useRef(0);
  const findRef = useRef<() => void>(() => {});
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
    lootBuf.current += 1;
    if (lootBuf.current >= STEPS_PER_FIND) { lootBuf.current = 0; findRef.current(); }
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
    bubbleTimer.current = window.setTimeout(() => setBubble(null), Math.max(2400, text.length * 75));
  }, []);
  sayRef.current = say;

  // --- walk treasure: buddies scoop up coins and rare gems as you walk ---
  const treasure = useTreasure();
  const [loot, setLoot] = useState<{ t: TreasureDef; x: number; n: number }[]>([]);
  const [lootOpen, setLootOpen] = useState(false);
  const [lootPing, setLootPing] = useState(0);
  findRef.current = () => {
    const list = shownRef.current;
    if (!list.length) return;
    const t = rollTreasure();
    if (!t) return;
    const i = Math.floor(Math.random() * list.length);
    const b = list[i];
    const n = Date.now() + Math.random();
    const x = ((i + 0.5) / list.length) * 100;
    setLoot((l) => [...l.slice(-5), { t, x, n }]);
    window.setTimeout(() => setLoot((l) => l.filter((k) => k.n !== n)), 1700);
    setLootPing(n);
    gainXp([b.id], t.xp);
    if (t.id === 'coin') { sfx.coin(Math.floor(Math.random() * 6)); haptic(8); }
    else if (t.id === 'ruby') { sfx.claim(); haptic([12, 30, 12]); say(b.id, `A ruby! ${t.icon}`, false); }
    else if (t.id === 'diamond') { sfx.win(); haptic([20, 40, 20]); setAct(b.id, { kind: 'dance', dance: 'spin' }, 1800); say(b.id, `DIAMOND! ${t.icon} Rare find!`); }
    else { sfx.levelUp(); haptic([30, 50, 30, 50, 80]); list.forEach((x2, k) => window.setTimeout(() => setAct(x2.id, { kind: 'dance', dance: 'floss' }, 2600), k * 120)); say(b.id, `LEGENDARY! A rainbow star gem! ${t.icon}`); }
  };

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

  // Nycodizzyyy Radio: dance while music plays (event from NycoRadio; ping asks for current state)
  const levelsRef = useRef(levels); levelsRef.current = levels;
  useEffect(() => {
    let t = 0;
    const onMusic = (e: Event) => {
      window.clearInterval(t);
      if (!(e as CustomEvent<{ playing?: boolean }>).detail?.playing) return;
      const go = () => shownRef.current.forEach((b, i) => window.setTimeout(() => setAct(b.id, { kind: 'dance', dance: pick(dancesFor(levelsRef.current[b.id]?.level ?? 1)) }, 3600), i * 140));
      go(); t = window.setInterval(go, 8000);
    };
    window.addEventListener('ozone-music', onMusic);
    window.dispatchEvent(new Event('ozone-music-ping'));
    return () => { window.removeEventListener('ozone-music', onMusic); window.clearInterval(t); };
  }, [setAct]);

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

  // --- live chat: talk to the crew like a live stream ---
  const [chatOpen, setChatOpen] = useState(false);
  const [feed, setFeed] = useState<ChatMsg[]>([]);
  const [draft, setDraft] = useState('');
  const [typing, setTyping] = useState<PersonaId | null>(null);
  const [listening, setListening] = useState(false);
  const [hearts, setHearts] = useState<number[]>([]);
  const topicRef = useRef<string | undefined>(undefined);
  const turnRef = useRef(0);
  const feedEnd = useRef<HTMLDivElement | null>(null);
  const recRef = useRef<any>(null);
  useEffect(() => { feedEnd.current?.scrollIntoView({ block: 'end' }); }, [feed, typing]);
  const push = (who: ChatMsg['who'], text: string) => setFeed((f) => [...f.slice(-30), { k: Date.now() + Math.random(), who, text }]);
  const floatHearts = (n = 6) => { const base = Date.now(); setHearts((h) => [...h, ...Array.from({ length: n }, (_, i) => base + i)]); window.setTimeout(() => setHearts((h) => h.filter((x) => x < base)), 2200); };
  const doAction = (id: PersonaId, a: BuddyAction) => {
    if (a === 'dance') setAct(id, { kind: 'dance', dance: pick(dancesFor(lv(id))) }, 3600);
    else if (a === 'party') danceParty();
    else if (a === 'move') { sfx.whoosh(); setAct(id, { kind: 'move' }, 2000); }
    else if (a === 'hearts') floatHearts();
  };
  const send = (raw: string) => {
    const text = raw.trim().slice(0, 160);
    if (!text) return;
    setDraft('');
    push('me', clean(text));
    sfx.tap();
    const crew = shown.length ? shown : AR_BUDDIES.filter((b) => b.id === sel);
    const named = crew.find((b) => new RegExp(`\\b${b.name}\\b`, 'i').test(text));
    const who = named ?? crew[turnRef.current++ % crew.length];
    setTyping(who.id);
    window.setTimeout(() => {
      const rep = think(who.id, text, { name: who.name, level: lv(who.id), walking, weather, crew: crew.map((b) => b.name), lastTopic: topicRef.current });
      topicRef.current = rep.topic;
      setTyping(null);
      push(who.id, rep.text);
      say(who.id, rep.text);
      doAction(who.id, rep.action);
      gainXp([who.id], 1, true);
      const other = crew.find((b) => b.id !== who.id);
      const extra = other && chime(other.id, rep.topic);
      if (other && extra) window.setTimeout(() => push(other.id, extra), 1400);
    }, 550 + Math.min(1100, text.length * 25));
  };
  const toggleMic = () => {
    const Rec = SR();
    if (!Rec) { push(shown[0]?.id ?? sel, 'Voice chat isn\'t supported in this browser. Type to me instead! ⌨️'); return; }
    if (listening) { try { recRef.current?.stop(); } catch { /* ignore */ } return; }
    try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
    const rec = new Rec();
    rec.lang = 'en-US'; rec.interimResults = true; rec.maxAlternatives = 1;
    let finalText = '';
    rec.onresult = (e: any) => { let s2 = ''; for (let i = 0; i < e.results.length; i++) { s2 += e.results[i][0].transcript; if (e.results[i].isFinal) finalText = s2; } setDraft(s2); };
    rec.onerror = (e: any) => { setListening(false); if (e?.error === 'not-allowed') push(shown[0]?.id ?? sel, 'I need mic permission to hear you. You can turn it on in your browser settings, or just type!'); };
    rec.onend = () => { setListening(false); const said = finalText || ''; if (said.trim()) send(said); };
    recRef.current = rec;
    setListening(true);
    sfx.tap();
    try { rec.start(); } catch { setListening(false); }
  };
  const openChat = () => {
    sfx.tap(); setPicker(false); setShopOpen(false);
    setChatOpen((o) => {
      if (!o && feed.length === 0) { const b = shown[0] ?? AR_BUDDIES.find((x) => x.id === sel)!; window.setTimeout(() => push(b.id, 'Hey! Type or tap the mic and talk to me. Ask me to dance, tell a joke, anything! 💬'), 200); }
      return !o;
    });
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
                        <img src={b.img} alt="" draggable={false} {...withLook(looks, b.id, glow?.rainbow ? 'arc-rainbow' : undefined, glow?.color ? { filter: `drop-shadow(0 0 10px ${glow.color}) drop-shadow(0 0 22px ${glow.color}) drop-shadow(0 6px 10px rgba(0,0,0,.45))` } : undefined)} />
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

      {(reduced || mode === 'off') && (
        <button className="ar-btn arc-dock-btn arc-wake" style={{ position: 'fixed', left: '50%', transform: 'translateX(-50%)', bottom: bottomOffset + 52, zIndex: 6, background: '#ffd23f', color: '#132019', fontWeight: 800 }}
          onClick={() => { sfx.tap(); if (reduced) setA11y({ reduceMotion: false }); if (mode === 'off') choose('one', sel); }}>
          <Sparkles size={15} /> {mode === 'off' ? 'Buddies are hidden · Bring them back' : 'Buddies are resting (Reduce motion) · Wake them up'}
        </button>
      )}
      {loot.length > 0 && (
        <div className="arc-loot" style={{ bottom: bottomOffset + 70 }} aria-hidden>
          {loot.map((k) => <span key={k.n} className={`arc-loot-item r-${k.t.id}`} style={{ left: `${k.x}%`, ['--c' as string]: k.t.color }}>{k.t.icon}{k.t.id !== 'coin' && <em>{k.t.rarity}</em>}</span>)}
        </div>
      )}
      {lootOpen && (
        <div className="arc-picker arc-fit" style={{ ['--b' as string]: `${bottomOffset + 58}px` }}>
          <div className="arc-picker-head"><b><Sparkles size={13} /> WALK TREASURE</b><button onClick={() => setLootOpen(false)} aria-label="Close"><X size={14} /></button></div>
          <div className="arc-loot-grid">
            {TREASURES.map((t) => (
              <div key={t.id} className={`arc-loot-tile r-${t.id}`} style={{ ['--c' as string]: t.color }}>
                <span className="arc-loot-ic">{t.icon}</span><b>{treasure.counts[t.id].toLocaleString()}</b><small>{t.name}</small><em>{t.rarity} · +{t.xp} XP</em>
              </div>
            ))}
          </div>
          <p className="arc-tip">Walk and your buddies scoop up treasure about every {STEPS_PER_FIND} steps. The rarer the gem, the more buddy XP. {treasureCapReached() ? 'Bag is full for today. New finds tomorrow!' : `Found today: ${treasure.today}`}</p>
        </div>
      )}
      <div className="arc-dock" style={{ bottom: bottomOffset + 6 }}>
        <button key={lootPing} className={`ar-btn arc-dock-btn arc-loot-btn ${lootPing ? 'ping' : ''} ${lootOpen ? 'on' : ''}`} onClick={() => { sfx.tap(); setPicker(false); setShopOpen(false); setChatOpen(false); setLootOpen((o) => !o); }} aria-label="Walk treasure">
          🪙 {treasure.counts.coin}{treasure.counts.ruby + treasure.counts.diamond + treasure.counts.rainbow > 0 && <> · 💎 {treasure.counts.ruby + treasure.counts.diamond + treasure.counts.rainbow}</>}
        </button>
        {shown.length > 0 && <button className="ar-btn arc-dock-btn" onClick={danceParty}><Music2 size={15} /> Dance</button>}
        <button className={`ar-btn arc-dock-btn ${chatOpen ? 'on' : ''}`} onClick={openChat}><MessageCircle size={15} /> Chat</button>
        <button className="ar-btn arc-dock-btn" onClick={() => { sfx.tap(); setPicker((p) => !p); setShopOpen(false); setChatOpen(false); }}><Users size={15} /> Buddies</button>
        <button className="ar-btn arc-dock-btn" onClick={() => { sfx.tap(); setPicker(false); setChatOpen(false); setShopOpen((o) => !o); setShopMsg(''); sparkBalance().then(setSparks); }}><ShoppingBag size={15} /> Shop</button>
      </div>

      {chatOpen && (
        <div className="arc-chat arc-fit" style={{ ['--b' as string]: `${bottomOffset + 56}px` }}>
          <div className="arc-chat-feed" aria-live="polite">
            {feed.map((m) => { const b = m.who === 'me' ? null : AR_BUDDIES.find((x) => x.id === m.who);
              return <div key={m.k} className={`arc-msg ${m.who === 'me' ? 'me' : ''}`}>
                {b ? <img src={b.img} alt="" /> : <span className="arc-me-dot">You</span>}
                <p><b>{b ? b.name : 'You'}</b> {m.text}</p>
              </div>; })}
            {typing && <div className="arc-msg typing"><img src={AR_BUDDIES.find((x) => x.id === typing)?.img} alt="" /><p><b>{AR_BUDDIES.find((x) => x.id === typing)?.name}</b> <span className="arc-dots"><i /><i /><i /></span></p></div>}
            <div ref={feedEnd} />
          </div>
          <div className="arc-chips">
            {['Dance! 🕺', 'Tell me a joke', 'How are you?', 'Riddle me', 'Fun fact', 'Special move'].map((c) => <button key={c} onClick={() => send(c)}>{c}</button>)}
          </div>
          <form className="arc-chat-bar" onSubmit={(e) => { e.preventDefault(); send(draft); }}>
            <button type="button" className={`arc-mic ${listening ? 'live' : ''}`} onClick={toggleMic} aria-label={listening ? 'Stop listening' : 'Talk with your voice'}><Mic size={16} /></button>
            <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={listening ? 'Listening…' : `Say something to ${shown.length > 1 ? 'the crew' : (shown[0]?.name ?? 'your buddy')}…`} maxLength={160} enterKeyHint="send" aria-label="Chat message" />
            <button type="button" className="arc-heart" onClick={() => { floatHearts(8); haptic(10); send('❤️'); }} aria-label="Send hearts"><Heart size={16} /></button>
            <button type="submit" className="arc-send" disabled={!draft.trim()} aria-label="Send"><Send size={16} /></button>
          </form>
          <p className="arc-chat-note">Chat stays on your phone. Never share your address or phone number. 🔒</p>
        </div>
      )}
      {hearts.length > 0 && <div className="arc-hearts" aria-hidden style={{ bottom: bottomOffset + 70 }}>{hearts.map((h, i) => <span key={h} style={{ ['--x' as string]: `${(i % 5) * 9 - 18}px`, animationDelay: `${(i % 8) * 0.08}s` }}>{pick(['❤️', '💖', '💜', '💙', '✨'])}</span>)}</div>}

      {shopOpen && (() => {
        const target = (shopFor && AR_BUDDIES.find((b) => b.id === shopFor)) || shown[0] || AR_BUDDIES[0];
        const worn = shop.worn[target.id] ?? {};
        const act = async (it: ShopItem) => {
          if (shop.owned.includes(it.id)) { wear(target.id, it); sfx.tap(); return; }
          if (it.treasure) {
            try { buyWithTreasure(it, target.id); sfx.win(); haptic([20, 40, 20]); say(target.id, `${it.name}! Straight from the vault! ${it.icon}`); setShopMsg(''); }
            catch (e) { setShopMsg(e instanceof Error ? e.message : 'Not enough treasure yet.'); }
            return;
          }
          setBuying(it.id); setShopMsg('');
          try { await buy(it, target.id); sfx.coin(); haptic([12, 30, 12]); say(target.id, `Ooh, ${it.name}! I love it!`); sparkBalance().then(setSparks); }
          catch (e) { setShopMsg(e instanceof Error ? e.message : 'Purchase failed.'); }
          finally { setBuying(null); }
        };
        return (
          <div className="arc-picker arc-shop arc-fit" style={{ ['--b' as string]: `${bottomOffset + 58}px` }}>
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
            <div className="arc-vault-head"><b>💎 TREASURE VAULT</b><span>🪙 {treasure.counts.coin} · ♦️ {treasure.counts.ruby} · 💎 {treasure.counts.diamond} · 🌈 {treasure.counts.rainbow}</span></div>
            <div className="arc-shop-grid">
              {VAULT.map((it) => { const own = shop.owned.includes(it.id); const on = worn[it.slot] === it.id;
                const price = (Object.entries(it.treasure ?? {}) as [TreasureId, number][]).map(([id, n]) => `${treasureById(id).icon} ${n}`).join(' ');
                const afford = (Object.entries(it.treasure ?? {}) as [TreasureId, number][]).every(([id, n]) => treasure.counts[id] >= n);
                return <button key={it.id} className={`arc-item vault ${on ? 'on' : ''} ${!own && !afford ? 'locked' : ''}`} onClick={() => act(it)}>
                  <span className="arc-item-ic">{it.icon}</span><b>{it.name}</b><small>{on ? 'Wearing' : own ? 'Wear' : price}</small>
                </button>; })}
            </div>
            <p className="arc-tip">{shopMsg || `Dressing ${target.name}. Buy once, then any buddy can wear it. Tap again to take it off.`}</p>
          </div>
        );
      })()}

      {picker && (
        <div className="arc-picker arc-fit" style={{ ['--b' as string]: `${bottomOffset + 58}px` }}>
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
