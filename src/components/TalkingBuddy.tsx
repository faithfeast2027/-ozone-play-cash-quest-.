// Talking Buddies: a Talking-Ben-style toy starring Ozone, Volt, Ember and Nova.
// Pick a buddy and a scene. Poke the newspaper until they fold it, then talk (they repeat you),
// poke, slap, tickle, swing their graduation picture, call them on the phone, make them eat,
// drink or burp, give them a bubble shower, hear them sing, take a boat ride, or mix test tubes
// in the chem lab. Record a video of it all and share it.
// Everything runs on the device; the mic audio is never uploaded.
import { useEffect, useRef, useState } from 'react';
import { X, Mic, MicOff, Phone, PhoneOff, FlaskConical, Circle, Square, Share2, Download, ChevronLeft } from 'lucide-react';
import { AR_BUDDIES } from '@/components/ARCompanions';
import { audioCtx, snd, babble, playVoice, Listener, recordStream, recordInput, voiceAnalyser, sing as singSong } from '@/lib/talkAudio';
import { speakAs, stopSpeaking, BUDDY_GENDER } from '@/lib/voices';
import { wornBy, itemById, wornIcon } from '@/lib/buddyShop';
import { haptic } from '@/lib/sfx';
import { weeklyChallenge, HASHTAGS, inviteLink, inviteCode, myUserId, track } from '@/lib/growth';
import { loadCustom, saveCustom, photoToSticker, type Custom } from '@/lib/customBuddy';

type AtmoId = 'den' | 'park' | 'beach' | 'space' | 'city' | 'boat' | 'lab';
const ATMOS: { id: AtmoId; name: string; emoji: string; css: string }[] = [
  { id: 'den', name: 'Cozy Den', emoji: '🛋️', css: 'linear-gradient(#6b4a35,#3a2619)' },
  { id: 'park', name: 'Ozone Park', emoji: '🌳', css: 'linear-gradient(#7fd3ff,#9be77f)' },
  { id: 'beach', name: 'Beach Day', emoji: '🏖️', css: 'linear-gradient(#8fdcff,#3aa7d8 55%,#f4d58d 56%)' },
  { id: 'space', name: 'Space Station', emoji: '🚀', css: 'linear-gradient(#0b0820,#2b1a5a)' },
  { id: 'city', name: 'Neon City', emoji: '🌃', css: 'linear-gradient(#140a2e,#3d1460)' },
  { id: 'boat', name: 'Boat Ride', emoji: '⛵', css: 'linear-gradient(#8fdcff,#c9f0ff 55%,#2a9bd6 56%,#13679c)' },
  { id: 'lab', name: 'Chem Lab', emoji: '🧪', css: 'linear-gradient(#dfe9ee,#9fb6c1)' },
];
const SAVE_KEY = 'ozone_talk_v1';
const loadPick = (): { buddy: string; atmo: AtmoId } => { try { const s = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null'); if (s?.buddy) return s; } catch { /* ignore */ } return { buddy: 'ozone', atmo: 'den' }; };

const TUBES = [
  { c: '#ff3b5c', n: 'red' }, { c: '#ff9a2f', n: 'orange' }, { c: '#ffe14d', n: 'yellow' },
  { c: '#5cff9d', n: 'green' }, { c: '#4db8ff', n: 'blue' }, { c: '#b07bff', n: 'purple' },
];
type Reaction = 'smoke' | 'color' | 'boom' | 'shrink' | 'grow' | 'float' | 'freeze' | 'fire' | 'spin' | 'bubbles';
const REACTIONS: Reaction[] = ['smoke', 'color', 'boom', 'shrink', 'grow', 'float', 'freeze', 'fire', 'spin', 'bubbles'];

type FxKind = 'face' | 'slap' | 'belly' | 'tickle' | 'feet' | 'hands' | 'eat' | 'drink' | 'belch' | 'hop' | 'shake' | 'scrub' | Reaction;
type Bubble = { x: number; y: number; r: number; vx: number; vy: number; ph: number; born: number; max: number };
type Part = { x: number; y: number; vx: number; vy: number; g: number; life: number; max: number; txt?: string; color?: string; size: number };

const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
const LINES = {
  paper: ['Hmm?', "I'm reading!", 'Not now.', 'Ugh.', 'Can I help you?'],
  wake: ['What is it?', 'Okay okay, what?', 'Fine. I\'m listening.', 'Yes? What\'s up?'],
  face: ['Ow!', 'Hey!', 'Stop that!', 'My nose!'],
  slap: ['Ouch!', 'Hey, not cool!', 'Whoa!'],
  belly: ['Oof!', 'My belly!', 'Hey, easy!'],
  tickle: ['Ha ha ha! Stop! That tickles!', 'He he he! No tickles!', 'Ha ha! Okay okay!'],
  feet: ['Ow, my toes!', 'Watch the feet!', 'Ouch, my foot!'],
  hands: ['Hands off!', 'High five?', 'Hey, that\'s my hand!'],
  frame: ['Careful with my graduation picture!', 'Hey, that\'s my graduation!'],
  frameFall: ['My picture!', 'Noooo, my graduation picture!'],
  sleep: ['Hmph. Back to my paper.', 'Okay, I\'m reading again.'],
  phone: ['Yes.', 'No.', 'Ho ho ho!', 'Ugh.', 'Yes.', 'No.', 'Uh huh.', 'Really?', 'No way!'],
  shower: ['Bath time! Rub a dub dub!', 'Shower time! Rub a dub dub!', 'Splish splash, bubble bath!'],
  scrub: ['Scrub scrub scrub!', 'Bubbles everywhere!', 'Squeaky clean, here I come!', 'Pop the bubbles!'],
  clean: ['All clean! I smell like bubbles!', 'Squeaky clean and fresh!', 'Ahh, so fresh and so clean!'],
  boat: ["Ahoy! Let's go for a boat ride!", 'All aboard! Row row, here we go!', 'Ahoy there! The water looks great!'],
  splash: ['Splash!', 'Whoa, wet!', 'Hey, you splashed me!', 'Ha ha, cold water!'],
  sings: ['Thank you, thank you!', 'Did you like my song?', 'Encore! Ha ha!'],
};
// Original lyrics written for Ozone Play (no borrowed songs). {n} becomes the buddy's name.
const SONGS: string[][] = [
  ['Sunny skies and ozone bright', 'I can sing with all my might', 'La la la and la la lee', 'Come and sing along with me!'],
  ['Coins are jingling, hear them ring', 'Every quest is a happy thing', 'Hop and skip and spin around', 'Best friends make the sweetest sound!'],
  ['{n} is here to say hello', 'Wave your hands and off we go', 'Ooh ooh ooh and la la la', 'You are a superstar!'],
  ['Little clouds go floating by', 'Bubbles dancing in the sky', 'Tap your toes and clap with me', 'Happy as a buddy can be!'],
  ['Brush your teeth and wash your face', 'Then we race to outer space', 'Zoom zoom zoom past every star', 'Look how far we are!'],
  ['When I am happy I sing this song', 'Dee dee doo, the whole day long', 'Friends are fun and friends are kind', 'You are always on my mind!'],
];
const REACT_LINE: Record<Reaction, string> = {
  smoke: 'Cough cough! So smoky!', color: 'Why am I a different color?!', boom: 'Whoa! What happened?!', shrink: "Hey! I'm tiny!",
  grow: 'Whoa, I feel huge!', float: "I'm floating!", freeze: 'So c c cold!', fire: 'Hot hot hot!', spin: 'Whoa, so dizzy!', bubbles: 'Hic! Hic! Bubbles!',
};

export default function TalkingBuddy({ onClose }: { onClose: () => void }) {
  const saved = loadPick();
  const [custom, setCustom] = useState<Custom | null>(loadCustom);
  const [editing, setEditing] = useState(false);
  const [err, setErr] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  if (custom) BUDDY_GENDER.custom = custom.gender;
  const onPhoto = async (f?: File) => {
    if (!f) return; setErr('');
    try { const img = await photoToSticker(f); const c = { img, name: custom?.name || 'My Buddy', gender: custom?.gender || 'm' } as Custom; setCustom(c); saveCustom(c); setEditing(true); }
    catch { setErr("Couldn't use that picture. Try another one."); }
  };
  const updCustom = (p: Partial<Custom>) => { if (!custom) return; const c = { ...custom, ...p }; setCustom(c); saveCustom(c); };
  const [phase, setPhase] = useState<'pick' | 'atmo' | 'play'>('pick');
  const [buddy, setBuddy] = useState(saved.buddy);
  const [atmo, setAtmo] = useState<AtmoId>(saved.atmo);
  const roster = custom ? [...AR_BUDDIES, { id: 'custom', name: custom.name || 'My Buddy', img: custom.img }] : AR_BUDDIES;
  const b = roster.find((x) => x.id === buddy) ?? AR_BUDDIES[0];
  useEffect(() => { try { localStorage.setItem(SAVE_KEY, JSON.stringify({ buddy, atmo })); } catch { /* ignore */ } }, [buddy, atmo]);

  if (phase === 'play') return <Stage buddyId={b.id} img={b.img} name={b.name} atmo={atmo} setAtmo={setAtmo} onBack={() => setPhase('pick')} onClose={onClose} />;
  return (
    <div className="tb-root tb-menu">
      <div className="tb-menu-head">
        {phase === 'atmo' ? <button onClick={() => setPhase('pick')} aria-label="Back"><ChevronLeft size={18} /></button> : <span />}
        <b>{phase === 'pick' ? 'TALKING BUDDIES' : 'PICK A SCENE'}</b>
        <button onClick={onClose} aria-label="Close"><X size={18} /></button>
      </div>
      {phase === 'pick' ? (<>
        <div className="tb-challenge"><b>🏆 This week: {weeklyChallenge().title}</b><small>{weeklyChallenge().prompt} Post it with #{weeklyChallenge().tag}</small></div>
        <h2>Select character</h2>
        <div className="tb-grid">{AR_BUDDIES.map((x) => (
          <button key={x.id} className={`tb-card ${x.id === buddy ? 'on' : ''}`} onClick={() => { setBuddy(x.id); setPhase('atmo'); }}>
            <img src={x.img} alt="" /><b>{x.name}</b><small>{BUDDY_GENDER[x.id] === 'f' ? 'Her voice' : 'His voice'}</small>
          </button>))}
          {custom ? (
            <button className={`tb-card tb-custom ${buddy === 'custom' ? 'on' : ''}`} onClick={() => { setBuddy('custom'); setPhase('atmo'); }}>
              <img src={custom.img} alt="" /><b>{custom.name || 'My Buddy'}</b><small>{custom.gender === 'f' ? 'Her voice' : 'His voice'}</small>
              <span className="tb-custom-edit" role="button" onClick={(e) => { e.stopPropagation(); fileRef.current?.click(); }}>📷 Change</span>
              <span className="tb-custom-edit tb-custom-edit2" role="button" onClick={(e) => { e.stopPropagation(); setEditing(true); }}>✏️</span>
            </button>
          ) : (
            <button className="tb-card tb-custom tb-custom-new" onClick={() => fileRef.current?.click()}>
              <span className="tb-atmo-ic">📷</span><b>Your photo</b><small>Pick from camera roll</small>
            </button>
          )}
        </div>
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { void onPhoto(e.target.files?.[0]); e.target.value = ''; }} />
        {err && <p className="tb-custom-err">{err}</p>}
        {editing && custom && (
          <div className="tb-custom-panel">
            <img src={custom.img} alt="" />
            <label>Name<input value={custom.name} maxLength={14} onChange={(e) => updCustom({ name: e.target.value })} placeholder="My Buddy" /></label>
            <div className="tb-custom-voice">
              <button className={custom.gender === 'm' ? 'on' : ''} onClick={() => updCustom({ gender: 'm' })}>His voice</button>
              <button className={custom.gender === 'f' ? 'on' : ''} onClick={() => updCustom({ gender: 'f' })}>Her voice</button>
            </div>
            <div className="tb-custom-row">
              <button onClick={() => fileRef.current?.click()}>📷 New photo</button>
              <button onClick={() => { saveCustom(null); setCustom(null); setEditing(false); if (buddy === 'custom') setBuddy('ozone'); }}>🗑️ Remove</button>
            </div>
            <button className="primary-button" onClick={() => { setEditing(false); setBuddy('custom'); setPhase('atmo'); }}>Play with {custom.name || 'My Buddy'}! 🎉</button>
          </div>
        )}
      </>) : (<>
        <h2>Select atmosphere</h2>
        <div className="tb-grid">{ATMOS.map((a) => (
          <button key={a.id} className={`tb-card tb-atmo ${a.id === atmo ? 'on' : ''}`} style={{ background: a.css }} onClick={() => setAtmo(a.id)}>
            <span className="tb-atmo-ic">{a.emoji}</span><b>{a.name}</b>
          </button>))}</div>
        <button className="primary-button tb-go" onClick={() => { audioCtx(); setPhase('play'); }}>Have fun with {b.name}! 🎉</button>
      </>)}
    </div>
  );
}

function Stage({ buddyId, img: imgSrc, name, atmo, setAtmo, onBack, onClose }: { buddyId: string; img: string; name: string; atmo: AtmoId; setAtmo: (a: AtmoId) => void; onBack: () => void; onClose: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [awake, setAwake] = useState(false);
  const [phone, setPhone] = useState(false);
  const [mic, setMic] = useState<'off' | 'on' | 'denied'>('off');
  const [rec, setRec] = useState<{ start: number } | null>(null);
  const [recSec, setRecSec] = useState(0);
  const [video, setVideo] = useState<{ url: string; file: File } | null>(null);
  const [showAtmo, setShowAtmo] = useState(false);
  const prevAtmo = useRef<AtmoId>(atmo === 'lab' ? 'den' : atmo);
  const atmoRef = useRef(atmo); atmoRef.current = atmo;
  const male = BUDDY_GENDER[buddyId] !== 'f';

  const S = useRef({
    endCard: 0, code: '',
    awake: false, paper: 0, paperTarget: 0, pokes: 0, need: 3 + Math.floor(Math.random() * 3), paperShake: 0,
    last: performance.now(), fx: null as null | { k: FxKind; t0: number; dur: number },
    talk: 'idle' as 'idle' | 'listening' | 'speaking', tts: false, phone: false,
    picked: -1, mix: null as null | { a: number; b: number; t0: number },
    tint: null as null | { c: string; a: number; until: number },
    frame: { ang: 0, vel: 0, fallen: false, fy: 0, fvy: 0, back: 0 },
    caption: null as null | { text: string; t0: number; dur: number },
    parts: [] as Part[], food: null as null | { e: string; t0: number; drink: boolean },
    flash: 0, pageTurn: performance.now() + 7000,
    marks: [] as { rx: number; ry: number; e: string; t: number }[], hits: [] as number[], dizzy: 0, potty: null as null | { t0: number },
    shower: null as null | { t0: number }, bubbles: [] as Bubble[], nextBubble: 0,
    sing: null as null | { t0: number; dur: number }, nextNote: 0,
    nextGull: performance.now() + 4000, nextWave: performance.now() + 2500, fishDone: -1,
  }).current;
  const listener = useRef<Listener | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);

  const now = () => performance.now();
  const caption = (text: string, dur = 2200) => { S.caption = { text, t0: now(), dur }; };
  const fx = (k: FxKind, dur = 900) => { S.fx = { k, t0: now(), dur }; };
  const mute = () => { if (listener.current) listener.current.muted = true; };
  const unmuteSoon = () => setTimeout(() => { if (listener.current) listener.current.muted = !(S.awake && !S.tts && S.talk !== 'speaking' && !S.sing); }, 350);
  const say = (text: string, showCap = true) => {
    if (showCap) caption(text, Math.max(1800, text.length * 85));
    S.tts = true; mute();
    speakAs(buddyId, text, { onEnd: () => { S.tts = false; unmuteSoon(); } });
    setTimeout(() => { if (S.tts) { S.tts = false; unmuteSoon(); } }, 6000);
  };
  const touch = () => { S.last = now(); };
  const burst = (x: number, y: number, n: number, o: Partial<Part> & { txts?: string[]; colors?: string[]; speed?: number }) => {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2; const sp = (o.speed ?? 160) * (0.4 + Math.random() * 0.8);
      S.parts.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - (o.vy ?? 0), g: o.g ?? 300, life: 0, max: (o.max ?? 1.2) * (0.7 + Math.random() * 0.6), size: o.size ?? 22, txt: o.txts ? pick(o.txts) : o.txt, color: o.colors ? pick(o.colors) : o.color });
    }
  };

  const setAwakeBoth = (v: boolean) => { S.awake = v; setAwake(v); if (listener.current) listener.current.muted = !v; };

  // mic
  const startMic = async () => {
    if (listener.current) return;
    try {
      const l = new Listener();
      l.onStart = () => { S.talk = 'listening'; touch(); };
      l.onPhrase = async (samples, rate) => {
        touch();
        if (S.sing) { S.talk = 'idle'; return; }
        if (S.phone) { S.talk = 'idle'; setTimeout(() => say(pick(LINES.phone)), 250); return; }
        S.talk = 'speaking'; l.muted = true;
        await playVoice(samples, male ? 0.9 : 1.2, rate);
        S.talk = 'idle'; unmuteSoon();
      };
      setSession('play-and-record');
      await l.start(); l.muted = !S.awake; listener.current = l; setMic('on');
    } catch { setMic('denied'); }
  };

  const [soundOk, setSoundOk] = useState(false);
  const soundOkRef = useRef(false); soundOkRef.current = soundOk;
  const setSession = (t: string) => { try { const n = navigator as Navigator & { audioSession?: { type: string } }; if (n.audioSession) n.audioSession.type = t; } catch { /* ignore */ } };
  // iPhone needs a real tap to unlock sound and speech; this also makes audio ignore the silent switch where supported.
  const unlockSound = () => {
    setSession('playback');
    const c = audioCtx(); c.resume().catch(() => {});
    const b = c.createBuffer(1, 1, 22050); const src = c.createBufferSource(); src.buffer = b; src.connect(c.destination); src.start();
    snd.magic(); speakAs(buddyId, `Hi! I'm ${name}.`); setSoundOk(true);
  };
  useEffect(() => {
    return () => { listener.current?.stop(); listener.current = null; stopSpeaking(); try { recorder.current?.stop(); } catch { /* ignore */ } };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // geometry helpers shared by draw + hit tests
  const imgRef = useRef<HTMLImageElement | null>(null);
  const gradRef = useRef<HTMLImageElement | null>(null);
  useEffect(() => { const i = new Image(); i.src = imgSrc; imgRef.current = i; gradRef.current = i; }, [imgSrc]);
  useEffect(() => { void myUserId().then((id) => { S.code = inviteCode(id); }); }, []);
  const geo = (w: number, h: number) => {
    const im = imgRef.current; const a = im && im.naturalWidth ? im.naturalWidth / im.naturalHeight : 0.75;
    const lab = atmoRef.current === 'lab'; const boat = atmoRef.current === 'boat';
    const bh = Math.min(h * (lab || boat ? 0.5 : 0.56), (w * 0.72) / a); const bw = bh * a;
    const baseY = boat ? h * 0.79 + boatBob(now() / 1000) : h * (lab ? 0.72 : 0.84);
    return { bw, bh, cx: w / 2, baseY, top: baseY - bh, left: w / 2 - bw / 2 };
  };
  const frameGeo = (w: number, h: number) => { const fw = Math.min(78, w * 0.19); return { nx: w * 0.83, ny: h * 0.12, fw, fh: fw * 1.25 }; };
  const tubeGeo = (w: number, h: number) => { const n = TUBES.length; const sp = Math.min(54, (w - 40) / n); const x0 = w / 2 - (sp * (n - 1)) / 2; return TUBES.map((t, i) => ({ x: x0 + i * sp, y: h * 0.86, w: 22, h: 64, ...t })); };

  // ---------- actions ----------
  const pokePaper = () => {
    touch(); S.paperShake = 1; snd.rustle(); haptic(10); S.pokes++;
    if (S.pokes >= S.need) {
      S.pokes = 0; S.need = 3 + Math.floor(Math.random() * 3);
      S.paperTarget = 1; snd.fold(); setAwakeBoth(true);
      setTimeout(() => say(pick(LINES.wake)), 650);
    } else {
      if (Math.random() < 0.6) { caption(pick(LINES.paper), 1400); babble(2, male ? 120 : 210, 'down'); }
    }
  };
  const react = (k: FxKind, line?: string, dur = 900) => { touch(); fx(k, dur); if (line) say(line); };
  const zoneTap = (zone: string, x: number, y: number) => {
    if (zone === 'face') { hurt(x, y); snd.poke(); haptic(12); react('face', pick(LINES.face)); burst(x, y, 4, { txts: ['💢'], g: 0, max: 0.6, speed: 60 }); }
    else if (zone === 'belly') { hurt(x, y); snd.boing(); haptic([10, 20, 10]); react('belly', pick(LINES.belly), 1000); }
    else if (zone === 'feet') { hurt(x, y); snd.poke(); haptic(14); react('hop', pick(LINES.feet), 800); burst(x, y, 3, { txts: ['💥'], g: 0, max: 0.5, speed: 50 }); }
    else if (zone === 'hands') { snd.poke(); react('hands', pick(LINES.hands)); }
    else { snd.poke(); react('shake', pick(LINES.face)); }
  };
  const slap = (x: number, y: number) => { hurt(x, y); snd.slap(); haptic([20, 30, 20]); react('slap', pick(LINES.slap), 1100); burst(x, y, 6, { txts: ['⭐', '✨'], g: 0, max: 1, speed: 120 }); };
  const tickle = (x: number, y: number) => {
    touch(); fx('tickle', 1800); babble(6, male ? 170 : 300, 'laugh', 0.09); haptic([8, 15, 8, 15, 8]);
    setTimeout(() => say(pick(LINES.tickle)), 500); burst(x, y, 8, { txts: ['💖', '😂', '✨'], g: -40, max: 1.4, speed: 90 });
  };

  const eat = () => { wakeForAction(); const e = pick(['🍕', '🌮', '🍩', '🍔', '🥨', '🍪']); S.food = { e, t0: now(), drink: false }; touch(); setTimeout(() => { snd.crunch(); fx('eat', 1300); }, 600); setTimeout(() => say(pick(['Mmm, so good!', 'Yum!', 'Delicious!'])), 2000); };
  const drink = () => { wakeForAction(); S.food = { e: pick(['🥤', '🧃', '🥛']), t0: now(), drink: true }; touch(); setTimeout(() => { snd.gulp(); fx('drink', 1200); }, 600); setTimeout(() => say(pick(['Ahh, refreshing!', 'Ahhh.'])), 2000); };
  const belch = () => {
    wakeForAction(); touch(); snd.belch(); fx('belch', 1300); caption('BURRRP!', 1500); haptic([30, 20, 60]);
    const c = canvasRef.current; if (c) { const g = geo(c.clientWidth, c.clientHeight); for (let i = 0; i < 10; i++) setTimeout(() => burst(g.cx + 20, g.top + g.bh * 0.25, 1, { txt: '💨', g: -30, max: 1.6, speed: 90, size: 30 }), i * 60); }
    if (Math.random() < 0.5) setTimeout(() => say('Excuse me!'), 1500);
  };
  const wakeForAction = () => { if (!S.awake) { S.paperTarget = 1; snd.fold(); setAwakeBoth(true); } };

  const [dress, setDress] = useState<Record<string, string>>(() => { try { return JSON.parse(localStorage.getItem(`ozone_talk_dress_${buddyId}`) || '{}'); } catch { return {}; } });
  const dressRef = useRef(dress); dressRef.current = dress;
  const [showDress, setShowDress] = useState(false);
  const wearItem = (slot: string, e: string) => { const n = { ...dress }; if (n[slot] === e) delete n[slot]; else n[slot] = e; setDress(n); try { localStorage.setItem(`ozone_talk_dress_${buddyId}`, JSON.stringify(n)); } catch { /* ignore */ } snd.magic(); touch(); if (n[slot]) say(pick(['Looking good!', 'Ooh, I love it!', 'So fresh!'])); };
  const hurt = (x: number, y: number) => {
    const c = canvasRef.current; if (!c) return; const g = geo(c.clientWidth, c.clientHeight); const t = now();
    S.marks.push({ rx: (x - g.cx) / g.bw, ry: (y - g.baseY) / g.bh, e: pick(['🩹', '🟣', '💢']), t }); if (S.marks.length > 8) S.marks.shift();
    S.hits = [...S.hits.filter((h) => t - h < 6000), t];
    if (S.hits.length >= 4 && t > S.dizzy) { S.hits = []; S.dizzy = t + 3500; babble(5, male ? 110 : 190, 'down', 0.16); setTimeout(() => say(pick(['Whoa... so dizzy...', 'I see stars...', 'Everything is spinning...'])), 400); }
  };
  const potty = () => {
    wakeForAction(); if (S.potty) return; touch(); S.potty = { t0: now() }; say(pick(['Uh oh, gotta go!', 'Be right back, potty time!']));
    setTimeout(() => { snd.fizz(); caption('Tinkle tinkle... 💧', 2000); }, 1500);
    setTimeout(() => { snd.rustle(); caption('Wipe wipe! 🧻', 1500); fx('shake', 1200); }, 4000);
    setTimeout(() => { snd.pour(); snd.whoosh(); caption('FLUSH! 🌊', 1300); }, 5800);
    setTimeout(() => { snd.magic(); S.potty = null; say('All done! Now wash your hands!'); const c = canvasRef.current; if (c) { const g = geo(c.clientWidth, c.clientHeight); burst(g.cx, g.top + g.bh * 0.5, 14, { txt: '🫧', g: -60, max: 2, speed: 90, size: 22 }); } }, 7400);
  };
  // ---------- bubble shower ----------
  const SHOWER_MS = 9200;
  const shower = () => {
    wakeForAction(); if (S.shower || S.potty || S.sing) return; touch(); S.shower = { t0: now() }; S.bubbles = []; S.nextBubble = 0;
    snd.squeak(); haptic(10); say(pick(LINES.shower));
    setTimeout(() => { snd.shower(6); fx('scrub', 5800); }, 600);
    setTimeout(() => { say(pick(LINES.scrub)); touch(); }, 3200);
    setTimeout(() => { snd.squeak(); }, 6500);
    setTimeout(() => { snd.rustle(); caption('Towel time! Rub rub rub!', 1700); fx('shake', 1500); touch(); }, 7100);
    setTimeout(() => { snd.rustle(); }, 7700);
    setTimeout(() => {
      S.shower = null; snd.magic(); say(pick(LINES.clean)); touch();
      const c = canvasRef.current; if (c) { const g = geo(c.clientWidth, c.clientHeight); burst(g.cx, g.top + g.bh * 0.4, 12, { txts: ['✨', '🌟'], g: -30, max: 1.4, speed: 110, size: 22 }); }
    }, SHOWER_MS);
  };
  const popBubble = (i: number) => {
    const bb = S.bubbles[i]; S.bubbles.splice(i, 1); snd.pop(); haptic(6); touch();
    burst(bb.x, bb.y, 6, { color: 'rgba(220,245,255,.9)', g: 120, max: 0.45, speed: 120, size: 4 });
  };
  // ---------- singing ----------
  const singNow = () => {
    wakeForAction(); if (S.sing || S.shower) return; touch(); mute();
    const lyr = pick(SONGS).map((l) => l.replace('{n}', name));
    say(pick(['La la la! Here is my song!', 'Ahem! Here I go!', 'This one is for you!']));
    setTimeout(() => {
      try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
      S.tts = false;
      const song = singSong(male ? 147 : 262, !male, 4);
      S.sing = { t0: now(), dur: song.dur * 1000 };
      song.phrases.forEach((p, i) => setTimeout(() => { caption(`🎵 ${lyr[i] ?? 'La la la'} 🎵`, p.len * 1000 + 250); touch(); }, p.at * 1000));
      setTimeout(() => { S.sing = null; snd.clap(); say(pick(LINES.sings)); touch(); }, song.dur * 1000);
    }, 1500);
  };
  // ---------- boat ride ----------
  const splash = (x: number, y: number) => {
    touch(); snd.splash(); haptic(12);
    burst(x, y, 14, { colors: ['rgba(255,255,255,.95)', 'rgba(160,225,255,.95)', 'rgba(90,190,240,.9)'], g: 700, max: 0.9, speed: 230, vy: 220, size: 7 });
    burst(x, y - 8, 2, { txt: '💦', g: 300, max: 0.8, speed: 90, vy: 120, size: 24 });
    if (S.awake && !S.sing && Math.random() < 0.35) say(pick(LINES.splash));
  };
  useEffect(() => {
    if (atmo !== 'boat' || !soundOkRef.current) return;
    wakeForAction(); snd.splash(); snd.waves(); const id = setTimeout(() => say(pick(LINES.boat)), 450); return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [atmo]);
  const togglePhone = () => {
    if (!S.phone) {
      wakeForAction(); S.phone = true; setPhone(true); mute(); snd.ring(); touch();
      setTimeout(() => { snd.click(); say('Hello?'); }, 2500);
    } else { snd.click(); say('Bye!'); S.phone = false; setPhone(false); }
  };
  const toggleLab = () => {
    if (atmoRef.current === 'lab') { setAtmo(prevAtmo.current); S.picked = -1; }
    else { prevAtmo.current = atmoRef.current; setAtmo('lab'); wakeForAction(); snd.magic(); setTimeout(() => say('Welcome to my lab! Mix any two tubes.'), 400); }
    touch();
  };
  const tapTube = (i: number) => {
    touch(); if (S.mix) return;
    if (S.picked < 0) { S.picked = i; snd.click(); return; }
    const a = S.picked; S.picked = -1; S.mix = { a, b: i, t0: now() }; snd.pour();
    const r = REACTIONS[(a * 7 + i * 13 + (a === i ? 3 : 0)) % REACTIONS.length];
    setTimeout(() => runReaction(r, a, i), 1100);
  };
  const runReaction = (r: Reaction, a: number, bIdx: number) => {
    S.mix = null; const c = canvasRef.current; if (!c) return; const g = geo(c.clientWidth, c.clientHeight);
    const mid = { x: g.cx, y: g.top + g.bh * 0.4 }; const col = TUBES[a].c; const col2 = TUBES[bIdx].c;
    const t = now();
    if (r === 'smoke') { snd.fizz(); fx('shake', 1500); S.tint = { c: '#555', a: 0.45, until: t + 4000 }; for (let i = 0; i < 24; i++) setTimeout(() => burst(mid.x + (Math.random() - 0.5) * g.bw, g.baseY - Math.random() * g.bh, 1, { color: 'rgba(120,120,120,.55)', g: -40, max: 2, speed: 30, size: 40 }), i * 40); }
    if (r === 'color') { snd.magic(); S.tint = { c: col2, a: 0.55, until: t + 8000 }; burst(mid.x, mid.y, 18, { colors: [col, col2], g: 0, max: 1.2, speed: 200, size: 10 }); }
    if (r === 'boom') { snd.boom(); S.flash = 1; fx('boom', 1500); S.tint = { c: '#111', a: 0.6, until: t + 6000 }; burst(mid.x, mid.y, 22, { txts: ['💥', '🔥', '✨'], g: 200, max: 1.2, speed: 380, size: 30 }); haptic([60, 30, 80]); }
    if (r === 'shrink') { snd.whoosh(); fx('shrink', 6000); }
    if (r === 'grow') { snd.whoosh(); fx('grow', 6000); }
    if (r === 'float') { snd.magic(); fx('float', 5000); for (let i = 0; i < 14; i++) setTimeout(() => burst(mid.x + (Math.random() - 0.5) * g.bw, g.baseY, 1, { txt: '🫧', g: -80, max: 2.5, speed: 30, size: 24 }), i * 250); }
    if (r === 'freeze') { snd.freeze(); fx('freeze', 5000); S.tint = { c: '#7fdcff', a: 0.5, until: t + 5000 }; burst(mid.x, mid.y, 16, { txt: '❄️', g: 60, max: 2, speed: 160, size: 22 }); }
    if (r === 'fire') { snd.boom(); fx('fire', 3500); for (let i = 0; i < 26; i++) setTimeout(() => burst(g.cx + (Math.random() - 0.5) * g.bw, g.baseY, 1, { txt: '🔥', g: -120, max: 0.9, speed: 40, size: 28 }), i * 110); }
    if (r === 'spin') { snd.whoosh(); fx('spin', 1800); burst(mid.x, g.top, 6, { txts: ['💫', '⭐'], g: 0, max: 1.6, speed: 70 }); }
    if (r === 'bubbles') { snd.fizz(); fx('bubbles', 4000); for (let i = 0; i < 22; i++) setTimeout(() => burst(mid.x, g.top + g.bh * 0.25, 1, { colors: TUBES.map((x) => x.c), txt: '🫧', g: -60, max: 2.2, speed: 70, size: 20 }), i * 160); }
    setTimeout(() => say(REACT_LINE[r]), 600);
  };

  // ---------- pointer ----------
  const ptr = useRef<null | { x: number; y: number; t: number; lx: number; len: number; dirs: number; dir: number; on: string; tickled: boolean }>(null);
  const hitZone = (x: number, y: number, w: number, h: number) => {
    const fg = frameGeo(w, h);
    if (!S.frame.fallen && Math.abs(x - fg.nx) < fg.fw * 0.75 && y > fg.ny - 10 && y < fg.ny + fg.fh + 24) return 'frame';
    if (atmoRef.current === 'lab') { const tb = tubeGeo(w, h).findIndex((t) => Math.abs(x - t.x) < 22 && Math.abs(y - t.y) < 44); if (tb >= 0) return `tube${tb}`; }
    const g = geo(w, h); const rx = (x - g.left) / g.bw; const ry = (y - g.top) / g.bh;
    if (rx < -0.05 || rx > 1.05 || ry < -0.05 || ry > 1.03) return 'none';
    if (!S.awake) return 'paper';
    if (ry < 0.33) return 'face';
    if (ry > 0.8) return 'feet';
    if (ry < 0.68 && (rx < 0.28 || rx > 0.72)) return 'hands';
    if (ry < 0.72) return 'belly';
    return 'body';
  };
  const onDown = (e: React.PointerEvent) => {
    audioCtx(); const r = (e.target as HTMLElement).getBoundingClientRect(); const x = e.clientX - r.left; const y = e.clientY - r.top;
    const bi = S.bubbles.findIndex((bb) => Math.hypot(bb.x - x, bb.y - y) < bb.r + 14);
    if (bi >= 0) { popBubble(bi); ptr.current = null; return; }
    ptr.current = { x, y, t: now(), lx: x, len: 0, dirs: 0, dir: 0, on: hitZone(x, y, r.width, r.height), tickled: false };
  };
  const onMove = (e: React.PointerEvent) => {
    const p = ptr.current; if (!p) return; const r = (e.target as HTMLElement).getBoundingClientRect(); const x = e.clientX - r.left; const y = e.clientY - r.top;
    const dx = x - p.lx; p.len += Math.abs(dx); const d = Math.sign(dx); if (d && d !== p.dir) { p.dirs++; p.dir = d; } p.lx = x;
    if (S.awake && !p.tickled && (p.on === 'belly' || p.on === 'body') && p.len > 160 && p.dirs >= 4) { p.tickled = true; tickle(x, y); }
  };
  const onUp = (e: React.PointerEvent) => {
    const p = ptr.current; ptr.current = null; if (!p || p.tickled) return;
    const r = (e.target as HTMLElement).getBoundingClientRect(); const x = e.clientX - r.left; const y = e.clientY - r.top;
    const dx = x - p.x; const dy = y - p.y; const dist = Math.hypot(dx, dy); const dt = Math.max(16, now() - p.t);
    if (p.on === 'frame') {
      S.frame.vel += dist > 25 ? (dx / dt) * 3 : (x < frameGeo(r.width, r.height).nx ? 2.6 : -2.6) * -1;
      snd.creak(); touch(); if (S.awake && Math.random() < 0.5) say(pick(LINES.frame)); return;
    }
    if (p.on.startsWith('tube')) { tapTube(Number(p.on.slice(4))); return; }
    if (p.on === 'none') { if (atmoRef.current === 'boat' && y > r.height * 0.62 && dist < 40) splash(x, y); return; }
    if (p.on === 'paper') { pokePaper(); return; }
    if (dist > 40 && dt < 380) { slap(x, y); return; }
    zoneTap(p.on, x, y);
  };

  // ---------- recording ----------
  const recMic = useRef<{ stream: MediaStream; src: AudioNode } | null>(null);
  const recStarting = useRef(false);
  const recVideo = useRef<MediaStream | null>(null);
  useEffect(() => () => { recMic.current?.stream.getTracks().forEach((t) => t.stop()); recVideo.current?.getTracks().forEach((t) => t.stop()); }, []);
  const startRec = async () => {
    const c = canvasRef.current; if (!c || !('MediaRecorder' in window)) { caption('Recording is not supported on this browser.', 2500); return; }
    // Always capture the player's voice in recordings, even if the mic chip is off.
    if (recorder.current || recStarting.current) return;
    recStarting.current = true;
    const ac0 = audioCtx(); if (ac0.state !== 'running') { try { await ac0.resume(); } catch { /* ignore */ } }
    // Keep one recording mic open for the whole session (re-opening it on iPhone breaks later recordings).
    if (!listener.current?.stream && !(recMic.current && recMic.current.stream.getAudioTracks().some((t) => t.readyState === 'live'))) {
      try {
        const st = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
        const ac = audioCtx(); if (ac.state !== 'running') { try { await ac.resume(); } catch { /* ignore */ } }
        const src = ac.createMediaStreamSource(st); const boost = ac.createGain(); boost.gain.value = 1.6; src.connect(boost);
        recordInput(boost); recMic.current = { stream: st, src: boost };
      } catch { caption('Allow the microphone to hear your voice in videos.', 2500); }
    }
    try {
      recVideo.current?.getTracks().forEach((t) => t.stop());
      const vs = (c as HTMLCanvasElement & { captureStream: (fps?: number) => MediaStream }).captureStream(30);
      recVideo.current = vs;
      const tracks = [...vs.getVideoTracks(), ...(recordStream()?.getAudioTracks() ?? [])];
      const ms = new MediaStream(tracks);
      const types = ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
      const type = types.find((t) => MediaRecorder.isTypeSupported(t)) ?? '';
      const mr = new MediaRecorder(ms, type ? { mimeType: type, videoBitsPerSecond: 2_500_000 } : undefined);
      const chunks: Blob[] = [];
      mr.ondataavailable = (ev) => { if (ev.data.size) chunks.push(ev.data); };
      mr.onstop = () => {
        const mime = mr.mimeType || type || 'video/webm'; const blob = new Blob(chunks, { type: mime });
        const ext = mime.includes('mp4') ? 'mp4' : 'webm';
        vs.getTracks().forEach((t) => t.stop()); if (recVideo.current === vs) recVideo.current = null;
        setVideo((old) => { if (old?.url) URL.revokeObjectURL(old.url); return null; });
        setVideo({ url: URL.createObjectURL(blob), file: new File([blob], `talking-${buddyId}.${ext}`, { type: mime }) });
        setRec(null);
      };
      mr.onerror = () => { recorder.current = null; setRec(null); vs.getTracks().forEach((t) => t.stop()); };
      mr.start(500); recorder.current = mr; setRec({ start: now() }); setRecSec(0); haptic(20);
    } catch { recorder.current = null; setRec(null); caption('Could not start recording. Tap Record again.', 2000); }
    finally { recStarting.current = false; }
  };
  const ending = useRef<number | null>(null);
  // Tap Stop: show a 2-second "make your own" end card in the video, then stop.
  const stopRec = () => {
    if (ending.current !== null) return;
    if (recorder.current && recorder.current.state === 'recording') {
      S.endCard = now(); setRec(null); haptic(15); snd.magic();
      ending.current = window.setTimeout(() => { ending.current = null; S.endCard = 0; finishRec(); }, 2200);
      return;
    }
    finishRec();
  };
  const finishRec = () => {
    const mr = recorder.current; recorder.current = null; setRec(null);
    if (mr && mr.state !== 'inactive') { try { mr.requestData(); } catch { /* ignore */ } try { mr.stop(); } catch { /* ignore */ } }
  };
  useEffect(() => {
    if (!rec) return;
    const id = setInterval(() => { const s = Math.floor((now() - rec.start) / 1000); setRecSec(s); if (s >= 60) stopRec(); }, 250);
    return () => clearInterval(id);
  }, [rec]);
  const share = async () => {
    if (!video) return;
    const me = await myUserId();
    const data = { files: [video.file], title: `My Talking ${name}`, text: `Look what my talking buddy ${name} did 😂 Make your own 👉 ${inviteLink(me)} ${HASHTAGS()}` };
    track('video_share', { buddy: buddyId });
    try { if (navigator.canShare?.(data)) { await navigator.share(data); return; } } catch { return; }
    const a = document.createElement('a'); a.href = video.url; a.download = video.file.name; a.click();
  };

  // ---------- render loop ----------
  useEffect(() => {
    const c = canvasRef.current; if (!c) return;
    let raf = 0; let last = now();
    const tintCache = new Map<string, HTMLCanvasElement>();
    const tinted = (im: HTMLImageElement, col: string, a: number) => {
      const key = `${col}|${a.toFixed(1)}`; let cv = tintCache.get(key);
      if (!cv) { cv = document.createElement('canvas'); cv.width = im.naturalWidth; cv.height = im.naturalHeight; const x = cv.getContext('2d')!; x.drawImage(im, 0, 0); x.globalCompositeOperation = 'source-atop'; x.globalAlpha = a; x.fillStyle = col; x.fillRect(0, 0, cv.width, cv.height); tintCache.set(key, cv); }
      return cv;
    };
    const loop = () => {
      const t = now(); const dt = Math.min(0.05, (t - last) / 1000); last = t; const ts = t / 1000;
      const dpr = Math.min(window.devicePixelRatio || 1, 2); const w = c.clientWidth; const h = c.clientHeight;
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
      const x = c.getContext('2d')!; x.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawScene(x, w, h, ts, atmoRef.current);

      // auto back-to-newspaper after 35s of being ignored
      if (S.awake && !S.phone && S.talk === 'idle' && !S.tts && !S.sing && !S.shower && t - S.last > 35000) { setAwakeBoth(false); S.paperTarget = 0; snd.rustle(); caption(pick(LINES.sleep), 2000); }
      S.paper += (S.paperTarget - S.paper) * Math.min(1, dt * 6);
      if (!S.awake && t > S.pageTurn) { S.pageTurn = t + 6000 + Math.random() * 6000; S.paperShake = 0.5; snd.rustle(); }

      // frame physics
      const fg = frameGeo(w, h); const F = S.frame;
      if (!F.fallen) {
        F.vel += (-9 * Math.sin(F.ang) - 1.4 * F.vel) * dt; F.ang += F.vel * dt;
        if (Math.abs(F.ang) > 1.3) { F.fallen = true; F.fy = fg.ny; F.fvy = 0; }
      } else if (F.back === 0) {
        F.fvy += 1400 * dt; F.fy += F.fvy * dt;
        if (F.fy > h * 0.9 - fg.fh) { F.fy = h * 0.9 - fg.fh; F.back = t + 2600; snd.crash(); haptic(30); if (S.awake) { fx('shake', 900); say(pick(LINES.frameFall)); } }
      } else if (t > F.back) { F.fallen = false; F.back = 0; F.ang = 0; F.vel = 0; }
      drawFrame(x, fg, F, gradRef.current, t);

      // buddy
      const im = imgRef.current; const g = geo(w, h);
      let px = g.cx, py = g.baseY, rot = 0, sx = 1, sy = 1 + 0.012 * Math.sin(ts * 2.2), scale = 1;
      const f = S.fx; let k = 0;
      if (f) { k = (t - f.t0) / f.dur; if (k >= 1) S.fx = null; }
      if (S.fx) {
        const d = 1 - k;
        switch (S.fx.k) {
          case 'face': rot = 0.12 * Math.sin(k * 30) * d; break;
          case 'slap': rot = 0.45 * Math.sin(k * 18) * d; px += 18 * Math.sin(k * 18) * d; break;
          case 'belly': sx = 1 + 0.09 * Math.sin(k * 32) * d; sy = 1 - 0.07 * Math.sin(k * 32) * d; break;
          case 'tickle': px += 7 * Math.sin(k * 90); rot = 0.06 * Math.sin(k * 40); sy *= 1 + 0.03 * Math.sin(k * 60); break;
          case 'hop': py -= 50 * Math.sin(Math.PI * Math.min(1, k * 1.4)); break;
          case 'hands': rot = 0.08 * Math.sin(k * 24) * d; break;
          case 'shake': px += 10 * Math.sin(k * 50) * d; break;
          case 'eat': case 'drink': sy *= 1 + 0.05 * Math.abs(Math.sin(k * 22)); break;
          case 'belch': rot = -0.15 * Math.sin(Math.PI * k); sy *= 1 + 0.06 * Math.sin(k * 40) * d; break;
          case 'boom': px += 14 * Math.sin(k * 60) * d; break;
          case 'shrink': scale = k < 0.08 ? 1 - k / 0.08 * 0.5 : k > 0.92 ? 0.5 + (k - 0.92) / 0.08 * 0.5 : 0.5; break;
          case 'grow': scale = k < 0.08 ? 1 + k / 0.08 * 0.25 : k > 0.92 ? 1.25 - (k - 0.92) / 0.08 * 0.25 : 1.25; break;
          case 'float': py -= Math.min(1, k * 4, (1 - k) * 4) * h * 0.18 + 8 * Math.sin(ts * 3); rot = 0.08 * Math.sin(ts * 2); break;
          case 'freeze': px += 2.5 * Math.sin(ts * 70); break;
          case 'fire': py -= Math.abs(Math.sin(k * 18)) * 40; px += 30 * Math.sin(k * 9); break;
          case 'spin': sx = Math.cos(k * Math.PI * 6); break;
          case 'bubbles': py -= Math.abs(Math.sin(k * 14)) * 10; break;
          case 'scrub': px += 4 * Math.sin(k * 30); sy *= 1 + 0.03 * Math.sin(k * 44); rot += 0.04 * Math.sin(k * 18); break;
        }
      }
      // talking / listening
      let amp = 0;
      if ((S.talk === 'speaking' || S.sing) && voiceAnalyser) { const a = new Uint8Array(voiceAnalyser.fftSize); voiceAnalyser.getByteTimeDomainData(a); let s = 0; for (const v of a) s += Math.abs(v - 128); amp = Math.min(1, s / a.length / 22); }
      if (S.tts) amp = 0.4 + 0.4 * Math.abs(Math.sin(ts * 14));
      const chewing = S.fx && (S.fx.k === 'eat' || S.fx.k === 'drink');
      const mouth = chewing ? Math.abs(Math.sin(ts * 16)) : S.fx && (S.fx.k === 'belch' || S.fx.k === 'tickle') ? 0.9 : amp;
      const dizzy = t < S.dizzy;
      if (dizzy) { rot += 0.12 * Math.sin(ts * 5); px += 10 * Math.sin(ts * 5); }
      const onPotty = !!S.potty;
      sy *= 1 + amp * 0.07; rot += amp * 0.03 * Math.sin(ts * 9);
      if (S.talk === 'listening') rot += 0.07;
      const inBoat = atmoRef.current === 'boat';
      const boatRot = inBoat ? 0.035 * Math.sin(ts * 1.3) : 0; rot += boatRot;
      if (S.sing) { rot += 0.07 * Math.sin(ts * 2.6); py -= 6 * Math.abs(Math.sin(ts * 5.2)); px += 6 * Math.sin(ts * 2.6);
        if (t > S.nextNote) { S.nextNote = t + 380 + Math.random() * 260; burst(g.cx + (Math.random() < 0.5 ? -1 : 1) * g.bw * 0.15, g.top + g.bh * 0.3, 1, { txts: ['🎵', '🎶', '🎼'], g: -50, max: 2.2, speed: 45, size: 26 }); } }
      const sh = S.shower; const sk = sh ? (t - sh.t0) / 1000 : -1;
      if (sh && sk > 0.5 && sk < 7.2) { x.fillStyle = 'rgba(120,200,255,.35)'; x.beginPath(); x.ellipse(g.cx, g.baseY + 6, g.bw * 0.5 * Math.min(1, (sk - 0.5) / 2), 12, 0, 0, Math.PI * 2); x.fill(); }

      if (onPotty) { x.fillStyle = '#f4f7f9'; x.strokeStyle = '#9fb1bb'; x.lineWidth = 3; roundRect(x, g.cx - g.bw * 0.32, g.baseY - g.bh * 0.62, g.bw * 0.64, g.bh * 0.26, 14); x.fill(); x.stroke(); x.lineWidth = 1; py -= g.bh * 0.06; sy *= 0.9; }
      // shadow
      if (!inBoat) { x.fillStyle = 'rgba(0,0,0,.25)'; x.beginPath(); x.ellipse(g.cx, g.baseY + 4, g.bw * 0.38 * scale, 10 * scale, 0, 0, Math.PI * 2); x.fill(); }
      if (im && im.complete && im.naturalWidth) {
        x.save(); x.translate(px, py); x.rotate(rot); x.scale(sx * scale, sy * scale);
        const tint = S.tint && t < S.tint.until ? S.tint : null; if (S.tint && !tint) S.tint = null;
        x.drawImage(tint ? tinted(im, tint.c, tint.a) : im, -g.bw / 2, -g.bh, g.bw, g.bh);
        if (mouth > 0.12) { x.fillStyle = '#3a0d12'; x.beginPath(); x.ellipse(0, -g.bh * 0.735, g.bw * 0.055, g.bw * 0.05 * Math.min(1, mouth), 0, 0, Math.PI * 2); x.fill(); x.fillStyle = '#e0566b'; x.beginPath(); x.ellipse(0, -g.bh * 0.735 + g.bw * 0.025 * Math.min(1, mouth), g.bw * 0.03, g.bw * 0.018 * Math.min(1, mouth), 0, 0, Math.PI * 2); x.fill(); }
        S.marks = S.marks.filter((m) => t - m.t < 60000);
        x.textAlign = 'center'; for (const m of S.marks) { x.font = `${g.bw * 0.1}px serif`; x.fillText(m.e, m.rx * g.bw, m.ry * g.bh + g.bw * 0.03); }
        const dr = dressRef.current;
        if (dr.neck) { x.font = `${g.bw * 0.16}px serif`; x.fillText(dr.neck, 0, -g.bh * 0.6); }
        if (dr.eyes) { x.font = `${g.bw * 0.24}px serif`; x.fillText(dr.eyes, 0, -g.bh * 0.77); }
        if (dr.hat) { x.font = `${g.bw * 0.34}px serif`; x.fillText(dr.hat, 0, -g.bh * 0.92); }
        if (onPotty && t - S.potty!.t0 > 3800 && t - S.potty!.t0 < 5600) { x.font = `${g.bw * 0.2}px serif`; x.fillText('🧻', g.bw * 0.35 + 10 * Math.sin(ts * 20), -g.bh * 0.4); }
        if (dizzy) { for (let i = 0; i < 4; i++) { const a = ts * 4 + (i * Math.PI) / 2; x.font = `${g.bw * 0.11}px serif`; x.fillText(i % 2 ? '⭐' : '💫', Math.cos(a) * g.bw * 0.32, -g.bh * 0.97 + Math.sin(a) * 10); } }
        const worn = wornBy(buddyId); const hat = dr.hat ? null : itemById(worn.hat);
        if (hat) { x.font = `${g.bw * 0.32}px serif`; x.textAlign = 'center'; x.fillText(wornIcon(hat) ?? '', 0, -g.bh * 0.93); }
        if (S.phone) { x.font = `${g.bw * 0.22}px serif`; x.textAlign = 'center'; x.fillText('📱', g.bw * 0.3, -g.bh * 0.74); }
        // shampoo foam piling up on the head, then towel rub
        if (sh) {
          const n = Math.max(0, Math.min(16, Math.floor((sk - 1) * 3))); const fade = sk > 7.2 ? Math.max(0, 1 - (sk - 7.2) / 1.2) : 1;
          x.globalAlpha = fade;
          for (let i = 0; i < n; i++) { const a = (i / 16) * Math.PI; const fr = g.bw * (0.06 + ((i * 7) % 5) * 0.012); x.fillStyle = i % 3 ? '#ffffff' : '#e8f6ff'; x.beginPath(); x.arc(Math.cos(a) * g.bw * 0.3, -g.bh * 0.9 - Math.sin(a) * g.bh * 0.07 - (i % 4) * 4, fr, 0, Math.PI * 2); x.fill(); }
          x.globalAlpha = 1;
          if (sk > 7 && sk < 9) { const tx = Math.sin(ts * 14) * g.bw * 0.22; x.save(); x.translate(tx, -g.bh * 0.82); x.rotate(-0.15 + 0.1 * Math.sin(ts * 14)); x.fillStyle = '#ff8fb8'; roundRect(x, -g.bw * 0.32, -g.bh * 0.08, g.bw * 0.64, g.bh * 0.17, 10); x.fill(); x.fillStyle = '#ffffff'; x.fillRect(-g.bw * 0.32, -g.bh * 0.03, g.bw * 0.64, g.bh * 0.025); x.fillRect(-g.bw * 0.32, g.bh * 0.03, g.bw * 0.64, g.bh * 0.025); x.restore(); }
        }
        x.restore();
      }
      if (inBoat) drawBoat(x, g, boatRot, ts);
      // shower head, falling water, rubber duck
      if (sh) {
        const sy0 = Math.max(56, g.top - g.bh * 0.12); const slide = sk < 0.5 ? sk / 0.5 : sk > 6.6 ? Math.max(0, 1 - (sk - 6.6) / 0.5) : 1;
        const hy = -40 + (sy0 + 40) * slide; const hx = g.cx + g.bw * 0.05;
        x.strokeStyle = '#b8c4cc'; x.lineWidth = 8; x.beginPath(); x.moveTo(hx, -10); x.lineTo(hx, hy - 12); x.stroke(); x.lineWidth = 1;
        x.fillStyle = '#d9e2e8'; x.strokeStyle = '#8e9ba4'; x.lineWidth = 2; x.beginPath(); x.moveTo(hx - 12, hy - 14); x.lineTo(hx + 12, hy - 14); x.lineTo(hx + 34, hy + 8); x.lineTo(hx - 34, hy + 8); x.closePath(); x.fill(); x.stroke(); x.lineWidth = 1;
        x.fillStyle = '#6f7d86'; for (let i = -3; i <= 3; i++) { x.beginPath(); x.arc(hx + i * 8, hy + 4, 1.8, 0, Math.PI * 2); x.fill(); }
        if (sk > 0.5 && sk < 6.6) {
          const n = Math.ceil(dt * 90);
          for (let i = 0; i < n; i++) S.parts.push({ x: hx + (Math.random() - 0.5) * 60, y: hy + 8, vx: (Math.random() - 0.5) * 50, vy: 260 + Math.random() * 120, g: 900, life: 0, max: Math.max(0.25, Math.sqrt(2 * Math.max(40, g.baseY - hy) / 900) * 0.85), size: 3 + Math.random() * 2, color: 'rgba(150,215,255,.85)' });
          if (t > S.nextBubble && S.bubbles.length < 28) { S.nextBubble = t + 170 + Math.random() * 160; S.bubbles.push({ x: g.cx + (Math.random() - 0.5) * g.bw * 0.95, y: g.top + g.bh * (0.15 + Math.random() * 0.65), r: 9 + Math.random() * 15, vx: (Math.random() - 0.5) * 14, vy: -(10 + Math.random() * 30), ph: Math.random() * 6, born: t, max: 5000 + Math.random() * 4000 }); }
        }
        if (sk > 0.8 && sk < 8.8) { x.font = `${Math.max(22, g.bw * 0.15)}px serif`; x.textAlign = 'center'; x.fillText('🦆', g.cx - g.bw * 0.42, g.baseY + 2 + 3 * Math.sin(ts * 4)); }
      }
      // newspaper
      if (S.paper < 0.98) drawPaper(x, g, S.paper, S.paperShake, ts);
      S.paperShake = Math.max(0, S.paperShake - dt * 3);
      // food / drink travelling to the mouth
      if (S.food) {
        const fk = (t - S.food.t0) / 1900; if (fk >= 1) S.food = null; else {
          const m = Math.min(1, fk / 0.32); const fx0 = 40, fy0 = h * 0.8; const mx = g.cx + g.bw * 0.08, my = g.top + g.bh * 0.24;
          const ex = fx0 + (mx - fx0) * m, ey = fy0 + (my - fy0) * m - Math.sin(Math.PI * m) * 60;
          x.save(); x.translate(ex, ey); if (S.food.drink && m >= 1) x.rotate(-0.7); x.font = `${g.bw * 0.22 * (fk > 0.7 && !S.food.drink ? 1 - (fk - 0.7) / 0.3 * 0.8 : 1)}px serif`; x.textAlign = 'center'; x.fillText(S.food.e, 0, 0); x.restore();
          if (!S.food.drink && fk > 0.35 && Math.random() < 0.3) burst(mx, my + 10, 1, { color: '#c98b4a', g: 500, max: 0.6, speed: 80, size: 4 });
        }
      }
      // lab tubes + flask
      if (atmoRef.current === 'lab') drawLab(x, w, h, tubeGeo(w, h), S.picked, S.mix, t);
      // particles
      for (let i = S.parts.length - 1; i >= 0; i--) {
        const p = S.parts[i]; p.life += dt; if (p.life >= p.max) { S.parts.splice(i, 1); continue; }
        p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; const al = 1 - p.life / p.max; x.globalAlpha = al;
        if (p.txt) { x.font = `${p.size}px serif`; x.textAlign = 'center'; x.fillText(p.txt, p.x, p.y); }
        else { x.fillStyle = p.color ?? '#fff'; x.beginPath(); x.arc(p.x, p.y, p.size / 2, 0, Math.PI * 2); x.fill(); }
        x.globalAlpha = 1;
      }
      if (S.parts.length > 250) S.parts.splice(0, S.parts.length - 250);
      // soap bubbles: drift up, wobble, pop on tap or when they get old
      for (let i = S.bubbles.length - 1; i >= 0; i--) {
        const bb = S.bubbles[i]; const age = t - bb.born;
        if (age > bb.max || bb.y < -bb.r) { S.bubbles.splice(i, 1); if (age > bb.max && Math.random() < 0.5) { snd.pop(); burst(bb.x, bb.y, 4, { color: 'rgba(220,245,255,.9)', g: 120, max: 0.4, speed: 100, size: 3 }); } continue; }
        bb.x += (bb.vx + 12 * Math.sin(ts * 2 + bb.ph)) * dt; bb.y += bb.vy * dt;
        const rr = bb.r * Math.min(1, age / 300);
        x.fillStyle = `hsla(${(ts * 60 + bb.ph * 60) % 360},90%,85%,.22)`; x.beginPath(); x.arc(bb.x, bb.y, rr, 0, Math.PI * 2); x.fill();
        x.strokeStyle = 'rgba(255,255,255,.85)'; x.lineWidth = 1.5; x.stroke(); x.lineWidth = 1;
        x.fillStyle = 'rgba(255,255,255,.9)'; x.beginPath(); x.arc(bb.x - rr * 0.35, bb.y - rr * 0.35, rr * 0.22, 0, Math.PI * 2); x.fill();
      }
      // boat ride ambience: seagulls, waves, fish splashes
      if (inBoat && soundOkRef.current) {
        if (t > S.nextGull) { S.nextGull = t + 9000 + Math.random() * 9000; snd.gull(); }
        if (t > S.nextWave) { S.nextWave = t + 5000 + Math.random() * 4000; snd.waves(); }
      }
      if (inBoat) { const fc = Math.floor(ts / FISH_PERIOD); const fp = (ts % FISH_PERIOD) / FISH_JUMP; if (fp > 1 && S.fishDone !== fc) { S.fishDone = fc; const f = fishAt(w, h, fc, 1); burst(f.x, h * 0.66, 8, { colors: ['rgba(255,255,255,.9)', 'rgba(150,215,255,.9)'], g: 600, max: 0.6, speed: 120, vy: 140, size: 5 }); if (soundOkRef.current && Math.random() < 0.6) snd.splash(); } }
      // listening ear / speech bubble
      if (S.talk === 'listening') { x.font = '28px serif'; x.textAlign = 'center'; x.fillText('👂', g.cx - g.bw * 0.45, g.top + g.bh * 0.2 + 4 * Math.sin(ts * 8)); }
      if (S.caption) { const ck = (t - S.caption.t0) / S.caption.dur; if (ck >= 1) S.caption = null; else drawBubble(x, S.caption.text, g.cx, Math.max(70, g.top - 14), w, ck); }
      // hint
      const hint = !S.awake ? 'Poke the newspaper 👆' : S.phone ? 'On the phone 📞 talk to me!' : S.shower ? 'Tap the bubbles to pop them! 🫧' : S.sing ? '🎵 Singing for you! 🎵' : atmoRef.current === 'boat' ? 'Tap the water to splash! 🌊' : atmoRef.current === 'lab' ? (S.picked >= 0 ? 'Now pick a second tube 🧪' : 'Tap two test tubes to mix 🧪') : 'Talk, poke, swipe, or tickle me!';
      x.font = "600 13px ui-rounded, system-ui, sans-serif"; x.textAlign = 'center'; x.fillStyle = 'rgba(0,0,0,.35)'; const tw = x.measureText(hint).width + 22; roundRect(x, w / 2 - tw / 2, h * 0.12 - 15, tw, 26, 13); x.fill(); x.fillStyle = '#fff'; x.fillText(hint, w / 2, h * 0.12 + 3);
      if (S.endCard && recorder.current) {
        const k = Math.min(1, (t - S.endCard) / 350);
        x.fillStyle = `rgba(20,10,50,${0.82 * k})`; x.fillRect(0, 0, w, h);
        x.globalAlpha = k; x.textAlign = 'center'; x.fillStyle = '#fff';
        const im2 = imgRef.current; if (im2 && im2.naturalWidth) { const ih = h * 0.26, iw = ih * im2.naturalWidth / im2.naturalHeight; x.drawImage(im2, w / 2 - iw / 2, h * 0.18 + 6 * Math.sin(t / 160), iw, ih); }
        x.font = "800 24px ui-rounded, system-ui, sans-serif"; x.fillText('Make your own talking buddy!', w / 2, h * 0.54);
        x.font = "800 30px ui-rounded, system-ui, sans-serif"; x.fillStyle = '#ffd23f'; x.fillText('ozonecashquest.io', w / 2, h * 0.62);
        if (S.code) { x.font = "700 18px ui-rounded, system-ui, sans-serif"; x.fillStyle = '#fff'; x.fillText(`Invite code: ${S.code}`, w / 2, h * 0.69); }
        x.font = "600 14px ui-rounded, system-ui, sans-serif"; x.fillStyle = 'rgba(255,255,255,.8)'; x.fillText(`#TalkingOzone #${weeklyChallenge().tag}`, w / 2, h * 0.76);
        x.globalAlpha = 1;
      }
      if (recorder.current) { x.font = "700 12px ui-rounded, system-ui, sans-serif"; x.textAlign = 'right'; x.fillStyle = 'rgba(255,255,255,.85)'; x.fillText('ozonecashquest.io', w - 12, h - 12); }
      if (S.flash > 0) { x.fillStyle = `rgba(255,255,255,${S.flash})`; x.fillRect(0, 0, w, h); S.flash = Math.max(0, S.flash - dt * 2.5); }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buddyId]);

  const lab = atmo === 'lab';
  return (
    <div className="tb-root">
      <canvas ref={canvasRef} className="tb-canvas" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { ptr.current = null; }} />
      <div className="tb-top">
        <button onClick={onClose} aria-label="Close"><X size={18} /></button>
        <button className="tb-chip" onClick={onBack}><img src={imgSrc} alt="" /> {name}</button>
        <button className="tb-chip" onClick={() => setShowAtmo((v) => !v)}>{ATMOS.find((a) => a.id === atmo)?.emoji} Scene</button>
        <button className={`tb-chip ${mic === 'on' ? 'ok' : ''}`} onClick={startMic} aria-label="Microphone">{mic === 'on' ? <Mic size={15} /> : <MicOff size={15} />}{mic === 'denied' ? ' Allow mic' : mic === 'off' ? ' Talk' : ''}</button>
      </div>
      {rec && <div className="tb-rec">● REC {Math.floor(recSec / 60)}:{String(recSec % 60).padStart(2, '0')}</div>}
      {showDress && <div className="tb-dress">{([['hat', ['👑', '🎩', '🧢', '🤠', '🎓', '🎉', '⛑️']], ['eyes', ['🕶️', '👓', '🥽', '🤿']], ['neck', ['🎀', '👔', '🏅', '📿', '🧣']]] as [string, string[]][]).map(([slot, list]) => <div key={slot}>{list.map((e) => <button key={e} className={dress[slot] === e ? 'on' : ''} onClick={() => wearItem(slot, e)}>{e}</button>)}</div>)}<button className="tb-dress-done" onClick={() => setShowDress(false)}>Done</button></div>}
      {showAtmo && <div className="tb-atmo-pop">{ATMOS.map((a) => <button key={a.id} className={a.id === atmo ? 'on' : ''} style={{ background: a.css }} onClick={() => { if (a.id !== 'lab') prevAtmo.current = a.id; setAtmo(a.id); setShowAtmo(false); }}>{a.emoji}<small>{a.name}</small></button>)}</div>}
      <div className="tb-side left">
        <button onClick={eat} aria-label="Eat">🍕<small>Eat</small></button>
        <button onClick={drink} aria-label="Drink">🥤<small>Drink</small></button>
        <button onClick={belch} aria-label="Burp">💨<small>Burp</small></button>
        <button onClick={potty} aria-label="Potty">🚽<small>Potty</small></button>
        <button onClick={() => setShowDress((v) => !v)} aria-label="Dress up">👕<small>Dress</small></button>
      </div>
      <div className="tb-side right">
        <button onClick={shower} aria-label="Bubble shower">🚿<small>Shower</small></button>
        <button onClick={singNow} aria-label="Sing">🎤<small>Sing</small></button>
        <button className={phone ? 'on' : ''} onClick={togglePhone} aria-label="Phone">{phone ? <PhoneOff size={20} /> : <Phone size={20} />}<small>{phone ? 'Hang up' : 'Call'}</small></button>
        <button className={lab ? 'on' : ''} onClick={toggleLab} aria-label="Chemistry"><FlaskConical size={20} /><small>{lab ? 'Leave lab' : 'Lab'}</small></button>
        <button className={`tb-recbtn ${rec ? 'on' : ''}`} onClick={() => { if (recorder.current || rec) stopRec(); else void startRec(); }} aria-label="Record video">{rec ? <Square size={18} /> : <Circle size={20} />}<small>{rec ? 'Stop' : 'Record'}</small></button>
      </div>
      {!soundOk && <button className="tb-unlock" onClick={unlockSound}>🔊 Tap to turn on sound</button>}
      {soundOk && mic === 'off' && <p className="tb-note">Tap 🎤 at the top to talk to {name}.</p>}
      {!awake && mic === 'denied' && <p className="tb-note">Mic is blocked, so talking is off. Everything else still works.</p>}
      {video && <div className="tb-video">
        <div className="tb-video-card">
          <b>Your Talking {name} video 🎬</b>
          <video src={video.url} controls playsInline autoPlay />
          <div className="tb-video-row">
            <button className="primary-button" onClick={share}><Share2 size={15} /> Share</button>
            <a className="tb-dl" href={video.url} download={video.file.name}><Download size={15} /> Save</a>
            <button onClick={() => { URL.revokeObjectURL(video.url); setVideo(null); }}>Close</button>
          </div>
          <small>Share sends it to YouTube, TikTok, Messages, email, or anywhere your phone can.</small>
        </div>
      </div>}
    </div>
  );
}

// ---------- drawing ----------
const boatBob = (ts: number) => 7 * Math.sin(ts * 1.6) + 3 * Math.sin(ts * 2.7);
const FISH_PERIOD = 5.5, FISH_JUMP = 1.1;
function fishAt(w: number, h: number, cycle: number, p: number) {
  const left = cycle % 2 === 0; const x0 = w * (left ? 0.08 + ((cycle * 37) % 20) / 100 : 0.7 + ((cycle * 37) % 20) / 100);
  const dir = left ? 1 : -1; return { x: x0 + dir * p * w * 0.1, y: h * 0.66 - Math.sin(Math.PI * p) * h * 0.11, dir, ang: dir * (p - 0.5) * 2.2 };
}
function drawBoat(x: CanvasRenderingContext2D, g: { bw: number; bh: number; cx: number; baseY: number }, rot: number, t: number) {
  const hw = g.bw * 0.82; const top = g.baseY - g.bh * 0.3; const bot = g.baseY + g.bh * 0.06;
  x.save(); x.translate(g.cx, g.baseY); x.rotate(rot); x.translate(-g.cx, -g.baseY);
  x.fillStyle = '#c0392b'; x.beginPath(); x.moveTo(g.cx - hw, top); x.lineTo(g.cx + hw, top); x.quadraticCurveTo(g.cx + hw * 0.92, bot, g.cx + hw * 0.55, bot); x.lineTo(g.cx - hw * 0.55, bot); x.quadraticCurveTo(g.cx - hw * 0.92, bot, g.cx - hw, top); x.closePath(); x.fill();
  x.fillStyle = '#8e2a20'; x.fillRect(g.cx - hw, top - 4, hw * 2, 10);
  x.fillStyle = '#fff'; x.fillRect(g.cx - hw * 0.9, top + (bot - top) * 0.42, hw * 1.8, 6);
  x.font = `${Math.max(16, g.bw * 0.13)}px serif`; x.textAlign = 'center'; x.fillText('⚓', g.cx + hw * 0.55, top + (bot - top) * 0.36);
  x.fillStyle = '#fff'; x.font = `800 ${Math.max(10, g.bw * 0.07)}px ui-rounded, system-ui`; x.fillText('OZONE', g.cx - hw * 0.35, top + (bot - top) * 0.36);
  x.restore();
  // front waves lapping over the hull bottom
  const wy = g.baseY - 4;
  x.fillStyle = 'rgba(42,155,214,.92)'; x.beginPath(); x.moveTo(g.cx - hw * 1.4, wy + 40);
  for (let i = -hw * 1.4; i <= hw * 1.4; i += 8) x.lineTo(g.cx + i, wy + 6 * Math.sin(i / 22 + t * 2.4));
  x.lineTo(g.cx + hw * 1.4, wy + 40); x.closePath(); x.fill();
  x.strokeStyle = 'rgba(255,255,255,.8)'; x.lineWidth = 3; x.beginPath(); for (let i = -hw * 1.4; i <= hw * 1.4; i += 8) x.lineTo(g.cx + i, wy + 6 * Math.sin(i / 22 + t * 2.4)); x.stroke(); x.lineWidth = 1;
}

function roundRect(x: CanvasRenderingContext2D, X: number, Y: number, W: number, H: number, r: number) {
  x.beginPath(); x.moveTo(X + r, Y); x.arcTo(X + W, Y, X + W, Y + H, r); x.arcTo(X + W, Y + H, X, Y + H, r); x.arcTo(X, Y + H, X, Y, r); x.arcTo(X, Y, X + W, Y, r); x.closePath();
}
const lin = (x: CanvasRenderingContext2D, y0: number, y1: number, stops: [number, string][]) => { const g = x.createLinearGradient(0, y0, 0, y1); stops.forEach(([o, c]) => g.addColorStop(o, c)); return g; };

function drawScene(x: CanvasRenderingContext2D, w: number, h: number, t: number, id: AtmoId) {
  const floor = h * 0.8;
  if (id === 'den') {
    x.fillStyle = lin(x, 0, floor, [[0, '#7a5340'], [1, '#5a3a2a']]); x.fillRect(0, 0, w, floor);
    for (let i = 0; i < w; i += 34) { x.fillStyle = 'rgba(255,255,255,.035)'; x.fillRect(i, 0, 14, floor); }
    x.fillStyle = lin(x, floor, h, [[0, '#9b6b43'], [1, '#6b4429']]); x.fillRect(0, floor, w, h - floor);
    for (let i = 0; i < 6; i++) { x.strokeStyle = 'rgba(0,0,0,.12)'; x.beginPath(); x.moveTo(0, floor + i * 18); x.lineTo(w, floor + i * 18); x.stroke(); }
    x.fillStyle = '#9fd6ff'; roundRect(x, w * 0.06, h * 0.2, w * 0.24, h * 0.2, 6); x.fill(); x.strokeStyle = '#3a2619'; x.lineWidth = 6; x.stroke(); x.lineWidth = 1;
    x.fillStyle = '#a3312b'; roundRect(x, w * 0.18, floor - h * 0.32, w * 0.64, h * 0.34, 30); x.fill();
    x.fillStyle = '#8a2621'; roundRect(x, w * 0.12, floor - h * 0.2, w * 0.13, h * 0.22, 16); x.fill(); roundRect(x, w * 0.75, floor - h * 0.2, w * 0.13, h * 0.22, 16); x.fill();
    x.fillStyle = 'rgba(255,220,140,.25)'; x.beginPath(); x.arc(w * 0.08, h * 0.5, 60, 0, Math.PI * 2); x.fill();
  } else if (id === 'park') {
    x.fillStyle = lin(x, 0, floor, [[0, '#6cc8ff'], [1, '#c9efff']]); x.fillRect(0, 0, w, floor);
    x.fillStyle = '#ffe680'; x.beginPath(); x.arc(w * 0.18, h * 0.12, 30, 0, Math.PI * 2); x.fill();
    for (let i = 0; i < 3; i++) { const cx = ((t * 12 + i * w * 0.45) % (w + 160)) - 80; x.fillStyle = 'rgba(255,255,255,.9)'; [0, 22, 44].forEach((o) => { x.beginPath(); x.arc(cx + o, h * (0.08 + i * 0.07) + (o === 22 ? -8 : 0), 18, 0, Math.PI * 2); x.fill(); }); }
    [[0.1, 0.55], [0.88, 0.5], [0.7, 0.6]].forEach(([tx, ty]) => { x.fillStyle = '#7a4f2a'; x.fillRect(w * tx - 6, h * ty, 12, floor - h * ty); x.fillStyle = '#3fae4f'; x.beginPath(); x.arc(w * tx, h * ty, 44, 0, Math.PI * 2); x.fill(); });
    x.fillStyle = lin(x, floor, h, [[0, '#59c96a'], [1, '#2f9140']]); x.fillRect(0, floor, w, h - floor);
  } else if (id === 'beach') {
    x.fillStyle = lin(x, 0, h * 0.55, [[0, '#7fd6ff'], [1, '#d6f4ff']]); x.fillRect(0, 0, w, h * 0.55);
    x.fillStyle = '#ffd34d'; x.beginPath(); x.arc(w * 0.8, h * 0.13, 34, 0, Math.PI * 2); x.fill();
    x.fillStyle = '#2b9fd6'; x.fillRect(0, h * 0.55, w, h * 0.17);
    x.strokeStyle = 'rgba(255,255,255,.7)'; x.lineWidth = 3; for (let r = 0; r < 3; r++) { x.beginPath(); for (let i = 0; i <= w; i += 8) x.lineTo(i, h * (0.58 + r * 0.045) + 4 * Math.sin(i / 30 + t * 2 + r)); x.stroke(); } x.lineWidth = 1;
    x.fillStyle = lin(x, h * 0.72, h, [[0, '#f6dc9a'], [1, '#e2b968']]); x.fillRect(0, h * 0.72, w, h * 0.28);
    x.strokeStyle = '#fff'; x.lineWidth = 4; x.beginPath(); x.moveTo(w * 0.12, h * 0.88); x.lineTo(w * 0.17, h * 0.6); x.stroke(); x.lineWidth = 1;
    x.fillStyle = '#ff4f6d'; x.beginPath(); x.moveTo(w * 0.02, h * 0.62); x.quadraticCurveTo(w * 0.17, h * 0.48, w * 0.32, h * 0.62); x.fill();
  } else if (id === 'space') {
    x.fillStyle = lin(x, 0, h, [[0, '#07051a'], [1, '#26164f']]); x.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) { const sx = (i * 97.3) % w, sy = (i * 53.7) % (h * 0.8); x.globalAlpha = 0.4 + 0.6 * Math.abs(Math.sin(t * 1.5 + i)); x.fillStyle = '#fff'; x.fillRect(sx, sy, 2, 2); } x.globalAlpha = 1;
    x.fillStyle = '#ff8fd0'; x.beginPath(); x.arc(w * 0.15, h * 0.25, 40, 0, Math.PI * 2); x.fill(); x.strokeStyle = 'rgba(255,255,255,.6)'; x.lineWidth = 4; x.beginPath(); x.ellipse(w * 0.15, h * 0.25, 64, 14, -0.3, 0, Math.PI * 2); x.stroke(); x.lineWidth = 1;
    x.fillStyle = lin(x, floor, h, [[0, '#4a5170'], [1, '#262a3d']]); x.fillRect(0, floor, w, h - floor);
    for (let i = 0; i < w; i += 60) { x.fillStyle = (Math.floor(t * 2) + i / 60) % 3 === 0 ? '#5cff9d' : '#2c3350'; x.fillRect(i + 20, floor + 10, 8, 8); }
  } else if (id === 'boat') {
    const sea = h * 0.6;
    x.fillStyle = lin(x, 0, sea, [[0, '#5ec4ff'], [1, '#d8f3ff']]); x.fillRect(0, 0, w, sea);
    x.fillStyle = 'rgba(255,230,120,.35)'; x.beginPath(); x.arc(w * 0.78, h * 0.16, 50 + 4 * Math.sin(t * 2), 0, Math.PI * 2); x.fill();
    x.fillStyle = '#ffd34d'; x.beginPath(); x.arc(w * 0.78, h * 0.16, 32, 0, Math.PI * 2); x.fill();
    for (let i = 0; i < 3; i++) { const cx = ((t * 10 + i * w * 0.45) % (w + 160)) - 80; x.fillStyle = 'rgba(255,255,255,.92)'; [0, 22, 44].forEach((o) => { x.beginPath(); x.arc(cx + o, h * (0.07 + i * 0.07) + (o === 22 ? -8 : 0), 17, 0, Math.PI * 2); x.fill(); }); }
    x.fillStyle = '#5aa86a'; x.beginPath(); x.ellipse(w * 0.12, sea, w * 0.16, h * 0.05, 0, Math.PI, 0); x.fill();
    x.fillStyle = '#7a4f2a'; x.fillRect(w * 0.1, sea - h * 0.11, 4, h * 0.07); x.font = '26px serif'; x.textAlign = 'center'; x.fillText('🌴', w * 0.11, sea - h * 0.08);
    // seagulls
    x.strokeStyle = '#2b2b2b'; x.lineWidth = 2;
    for (let i = 0; i < 3; i++) { const gx = ((t * (22 + i * 7) + i * w * 0.4) % (w + 80)) - 40; const gy = h * (0.2 + i * 0.06) + 6 * Math.sin(t * 1.5 + i); const fl = 5 * Math.sin(t * 7 + i); x.beginPath(); x.moveTo(gx - 10, gy - fl); x.quadraticCurveTo(gx - 5, gy - 6, gx, gy); x.quadraticCurveTo(gx + 5, gy - 6, gx + 10, gy - fl); x.stroke(); }
    x.lineWidth = 1;
    x.fillStyle = lin(x, sea, h, [[0, '#3cb0e6'], [1, '#0f5f92']]); x.fillRect(0, sea, w, h - sea);
    x.strokeStyle = 'rgba(255,255,255,.55)'; x.lineWidth = 2.5;
    for (let r = 0; r < 6; r++) { x.beginPath(); const yy = sea + 10 + r * (h - sea) / 6; for (let i = 0; i <= w; i += 8) x.lineTo(i, yy + (3 + r) * Math.sin(i / (26 + r * 6) + t * (1.6 + r * 0.2) + r)); x.stroke(); }
    x.lineWidth = 1;
    // a fish leaps now and then
    const fc = Math.floor(t / FISH_PERIOD); const fp = (t % FISH_PERIOD) / FISH_JUMP;
    if (fp <= 1) { const f = fishAt(w, h, fc, fp); x.save(); x.translate(f.x, f.y); x.rotate(f.ang); x.scale(-f.dir, 1); x.font = '28px serif'; x.textAlign = 'center'; x.fillText('🐟', 0, 8); x.restore(); }
  } else if (id === 'city') {
    x.fillStyle = lin(x, 0, floor, [[0, '#120a2a'], [1, '#4a1670']]); x.fillRect(0, 0, w, floor);
    for (let i = 0, bx = 0; bx < w; i++) { const bw = 40 + (i * 37) % 50, bh = h * (0.25 + ((i * 53) % 30) / 100); x.fillStyle = '#1b1238'; x.fillRect(bx, floor - bh, bw - 4, bh);
      for (let wy = floor - bh + 10; wy < floor - 10; wy += 16) for (let wx = bx + 6; wx < bx + bw - 12; wx += 12) { if (((wx * 7 + wy * 3 + i) | 0) % 5 < 2) { x.fillStyle = (wx + wy) % 3 ? '#ffd86b' : '#6bf3ff'; x.fillRect(wx, wy, 5, 7); } }
      bx += bw; }
    x.fillStyle = '#ff3bd4'; x.shadowColor = '#ff3bd4'; x.shadowBlur = 16 + 6 * Math.sin(t * 4); x.font = "800 22px ui-rounded, system-ui"; x.textAlign = 'center'; x.fillText('OZONE', w * 0.24, h * 0.32); x.shadowBlur = 0;
    x.fillStyle = lin(x, floor, h, [[0, '#2a1e44'], [1, '#120c22']]); x.fillRect(0, floor, w, h - floor);
  } else {
    x.fillStyle = lin(x, 0, h * 0.7, [[0, '#e9f1f4'], [1, '#c4d6de']]); x.fillRect(0, 0, w, h * 0.7);
    x.strokeStyle = 'rgba(0,0,0,.05)'; for (let i = 0; i < w; i += 28) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i, h * 0.7); x.stroke(); } for (let j = 0; j < h * 0.7; j += 28) { x.beginPath(); x.moveTo(0, j); x.lineTo(w, j); x.stroke(); }
    x.fillStyle = '#8a6b4f'; x.fillRect(w * 0.04, h * 0.24, w * 0.3, 8);
    ['#ff3b5c', '#5cff9d', '#4db8ff'].forEach((c, i) => { x.fillStyle = c; x.globalAlpha = 0.8; x.fillRect(w * 0.07 + i * 26, h * 0.24 - 30, 14, 30); x.globalAlpha = 1; });
    x.fillStyle = lin(x, h * 0.74, h, [[0, '#56636b'], [1, '#2f383e']]); x.fillRect(0, h * 0.74, w, h * 0.26);
    x.fillStyle = '#7f8e96'; x.fillRect(0, h * 0.74, w, 8);
  }
}

function drawFrame(x: CanvasRenderingContext2D, fg: { nx: number; ny: number; fw: number; fh: number }, F: { ang: number; fallen: boolean; fy: number; back: number }, im: HTMLImageElement | null, t: number) {
  x.save();
  if (F.fallen) { x.translate(fg.nx, F.fy); x.rotate(F.back ? 1.4 : 0.6); if (F.back) x.globalAlpha = Math.max(0.2, Math.min(1, (F.back - t) / 600)); x.translate(-fg.fw / 2, 0); }
  else {
    x.fillStyle = '#333'; x.beginPath(); x.arc(fg.nx, fg.ny, 3, 0, Math.PI * 2); x.fill();
    x.translate(fg.nx, fg.ny); x.rotate(F.ang);
    x.strokeStyle = '#333'; x.beginPath(); x.moveTo(0, 0); x.lineTo(-fg.fw * 0.4, 18); x.moveTo(0, 0); x.lineTo(fg.fw * 0.4, 18); x.stroke();
    x.translate(-fg.fw / 2, 18);
  }
  x.fillStyle = '#c9962e'; roundRect(x, 0, 0, fg.fw, fg.fh, 5); x.fill();
  x.fillStyle = '#8fd3ff'; x.fillRect(6, 6, fg.fw - 12, fg.fh - 22);
  if (im && im.naturalWidth) { const ih = fg.fh - 24, iw = ih * (im.naturalWidth / im.naturalHeight); x.save(); x.beginPath(); x.rect(6, 6, fg.fw - 12, fg.fh - 22); x.clip(); x.drawImage(im, fg.fw / 2 - iw * 0.6, 12, iw * 1.2, ih * 1.2); x.restore(); }
  x.fillStyle = '#111'; x.beginPath(); x.moveTo(fg.fw / 2 - 16, 14); x.lineTo(fg.fw / 2, 7); x.lineTo(fg.fw / 2 + 16, 14); x.lineTo(fg.fw / 2, 20); x.closePath(); x.fill();
  x.strokeStyle = '#ffd34d'; x.beginPath(); x.moveTo(fg.fw / 2 + 4, 14); x.lineTo(fg.fw / 2 + 14, 26); x.stroke();
  x.fillStyle = '#3a2a10'; x.font = "700 8px ui-rounded, system-ui"; x.textAlign = 'center'; x.fillText("CLASS OF '26", fg.fw / 2, fg.fh - 6);
  x.restore();
}

function drawPaper(x: CanvasRenderingContext2D, g: { bw: number; bh: number; cx: number; top: number }, p: number, shake: number, t: number) {
  const pw = g.bw * 0.98, full = g.bh * 0.52; const ph = full * (1 - p); const y0 = g.top + g.bh * 0.14 + full * p * 0.9;
  x.save(); x.translate(g.cx + Math.sin(t * 40) * shake * 6, y0); x.rotate(Math.sin(t * 33) * shake * 0.04);
  x.fillStyle = '#f4f1e8'; x.strokeStyle = '#c9c3b2'; roundRect(x, -pw / 2, 0, pw, Math.max(4, ph), 4); x.fill(); x.stroke();
  if (ph > 30) {
    x.fillStyle = '#c9c3b2'; x.fillRect(-1, 0, 2, ph);
    x.fillStyle = '#222'; x.font = `800 ${Math.max(9, pw * 0.07)}px Georgia, serif`; x.textAlign = 'center'; x.fillText('THE OZONE TIMES', 0, Math.min(ph - 4, pw * 0.09));
    x.fillStyle = '#9a9384';
    for (let i = 0; i < 9; i++) { const ly = pw * 0.14 + i * 9; if (ly > ph - 6) break; x.fillRect(-pw / 2 + 10, ly, pw / 2 - 18, 3); x.fillRect(8, ly, pw / 2 - 18, 3); }
    if (ph > pw * 0.4) { x.fillStyle = '#b8c7cf'; x.fillRect(-pw / 2 + 10, pw * 0.14 + 4, pw * 0.2, pw * 0.16); }
  }
  x.restore();
}

function drawLab(x: CanvasRenderingContext2D, w: number, h: number, tubes: { x: number; y: number; w: number; h: number; c: string }[], picked: number, mix: { a: number; b: number; t0: number } | null, t: number) {
  tubes.forEach((tb, i) => {
    const lift = i === picked ? -18 : mix && (i === mix.a || i === mix.b) ? -26 : 0;
    const X = tb.x - tb.w / 2, Y = tb.y - tb.h / 2 + lift;
    x.fillStyle = 'rgba(255,255,255,.55)'; roundRect(x, X, Y, tb.w, tb.h, 10); x.fill();
    x.fillStyle = tb.c; roundRect(x, X + 3, Y + tb.h * 0.38, tb.w - 6, tb.h * 0.6, 8); x.fill();
    x.strokeStyle = i === picked ? '#fff' : 'rgba(0,0,0,.35)'; x.lineWidth = i === picked ? 3 : 1.5; roundRect(x, X, Y, tb.w, tb.h, 10); x.stroke(); x.lineWidth = 1;
  });
  if (mix) {
    const k = Math.min(1, (t - mix.t0) / 1000); const fx = w / 2, fy = h * 0.72 + 6;
    x.fillStyle = 'rgba(255,255,255,.6)'; x.beginPath(); x.moveTo(fx - 8, fy - 40); x.lineTo(fx + 8, fy - 40); x.lineTo(fx + 26, fy); x.lineTo(fx - 26, fy); x.closePath(); x.fill();
    const g = x.createLinearGradient(fx - 26, 0, fx + 26, 0); g.addColorStop(0, TUBES[mix.a].c); g.addColorStop(1, TUBES[mix.b].c);
    x.fillStyle = g; x.beginPath(); const lv = fy - 30 * k; x.moveTo(fx - 26 + (fy - lv) * 0.45, lv); x.lineTo(fx + 26 - (fy - lv) * 0.45, lv); x.lineTo(fx + 26, fy); x.lineTo(fx - 26, fy); x.closePath(); x.fill();
  }
}

function drawBubble(x: CanvasRenderingContext2D, text: string, cx: number, by: number, w: number, k: number) {
  x.font = "700 16px ui-rounded, system-ui, sans-serif"; x.textAlign = 'center';
  const maxW = Math.min(260, w - 40); const words = text.split(' '); const lines: string[] = []; let cur = '';
  for (const wd of words) { const tst = cur ? `${cur} ${wd}` : wd; if (x.measureText(tst).width > maxW && cur) { lines.push(cur); cur = wd; } else cur = tst; }
  if (cur) lines.push(cur);
  const bw = Math.max(...lines.map((l) => x.measureText(l).width)) + 26; const bh = lines.length * 20 + 16;
  const pop = k < 0.08 ? k / 0.08 : 1; const al = k > 0.85 ? (1 - k) / 0.15 : 1;
  const X = Math.max(10, Math.min(w - bw - 10, cx - bw / 2)); const Y = by - bh - 12;
  x.save(); x.globalAlpha = al; x.translate(cx, by); x.scale(pop, pop); x.translate(-cx, -by);
  x.fillStyle = '#fff'; x.shadowColor = 'rgba(0,0,0,.25)'; x.shadowBlur = 8; roundRect(x, X, Y, bw, bh, 14); x.fill(); x.shadowBlur = 0;
  x.beginPath(); x.moveTo(cx - 8, Y + bh - 1); x.lineTo(cx + 8, Y + bh - 1); x.lineTo(cx, by - 2); x.closePath(); x.fill();
  x.fillStyle = '#1a1a1a'; lines.forEach((l, i) => x.fillText(l, X + bw / 2, Y + 22 + i * 20));
  x.restore();
}
