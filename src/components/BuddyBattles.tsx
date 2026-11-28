import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X, Swords, Loader2, Camera, CameraOff, Bot, Check, Clock, Flag, ChevronLeft, Sparkles, Users } from 'lucide-react';
import { sfx, haptic, unlockAudio } from '@/lib/sfx';
import { supabase } from '@/lib/supabase';
import { addXp } from '@/lib/buddyLevels';
import { itemById, wornIcon } from '@/lib/buddyShop';
import type { PersonaId } from '@/lib/characters';
import {
  BUDDY_IDS, MAX_TURNS, MAX_WAGER, MOVES, MOVE_INFO, aiMove, buddyInfo, cancelBattle, claimTimeout, createBattle, defaultBuddy,
  fetchBattle, fetchGameFriends, fetchMyBattles, fetchTurns, forfeitBattle, makeFighter, mySnapshot, notifyBattle, resolveTurn,
  respondBattle, submitMove, usernamesFor, type Battle, type Fighter, type Move, type Side,
} from '@/lib/buddyBattle';
import '@/buddy-battles.css';

type Props = { userId?: string; playerId: string; onClose: () => void; onWalletUpdate?: () => void };

type View = { kind: 'lobby' } | { kind: 'practice' } | { kind: 'online'; id: string };

const xpOnce = (key: string, buddy: PersonaId, amount: number) => {
  try { if (localStorage.getItem(key)) return; localStorage.setItem(key, '1'); } catch { /* ignore */ }
  addXp(buddy, amount);
};

export default function BuddyBattles({ userId, playerId, onClose, onWalletUpdate }: Props) {
  const [view, setView] = useState<View>({ kind: 'lobby' });
  const [buddy, setBuddy] = useState<PersonaId>(defaultBuddy);
  useEffect(() => { unlockAudio(); }, []);
  return (
    <div className="bb-root" role="dialog" aria-label="Buddy Battles">
      {view.kind === 'lobby' && <Lobby userId={userId} playerId={playerId} buddy={buddy} setBuddy={setBuddy} onClose={onClose} onOpen={(v) => setView(v)} onWalletUpdate={onWalletUpdate} />}
      {view.kind === 'practice' && <PracticeBattle buddy={buddy} onBack={() => setView({ kind: 'lobby' })} />}
      {view.kind === 'online' && userId && <OnlineBattle id={view.id} userId={userId} onBack={() => setView({ kind: 'lobby' })} onWalletUpdate={onWalletUpdate} />}
    </div>
  );
}

// ------------------------------------------------------------------ lobby
function Lobby({ userId, playerId, buddy, setBuddy, onClose, onOpen, onWalletUpdate }: { userId?: string; playerId: string; buddy: PersonaId; setBuddy: (b: PersonaId) => void; onClose: () => void; onOpen: (v: View) => void; onWalletUpdate?: () => void }) {
  const [battles, setBattles] = useState<Battle[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [friends, setFriends] = useState<{ id: string; username: string }[] | null>(null);
  const [wager, setWager] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [needsSetup, setNeedsSetup] = useState(false);
  const snap = useMemo(() => mySnapshot(buddy), [buddy]);

  const load = useCallback(async () => {
    if (!userId) return;
    try {
      const list = await fetchMyBattles(userId);
      setBattles(list);
      const n = await usernamesFor(list.flatMap((b) => [b.challenger, b.opponent]));
      setNames((s) => ({ ...s, ...n }));
    } catch (e) {
      const code = (e as { code?: string })?.code;
      if (code === 'PGRST205' || code === '42P01') setNeedsSetup(true);
    }
  }, [userId]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (userId) fetchGameFriends(userId).then(setFriends).catch(() => setFriends([])); }, [userId]);
  useEffect(() => {
    if (!userId) return;
    const ch = supabase.channel(`bb-lobby-${userId}`).on('postgres_changes', { event: '*', schema: 'public', table: 'buddy_battles' }, () => { load(); }).subscribe();
    const t = window.setInterval(load, 20000);
    return () => { supabase.removeChannel(ch); window.clearInterval(t); };
  }, [userId, load]);

  const flash = (ok: boolean, text: string) => { setMsg({ ok, text }); window.setTimeout(() => setMsg(null), 4500); };
  const run = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try { await fn(); if (ok) flash(true, ok); sfx.claim(); onWalletUpdate?.(); load(); }
    catch (e) { sfx.hit(); flash(false, e instanceof Error ? e.message : 'Something went wrong.'); }
    finally { setBusy(null); }
  };

  const challenge = (f: { id: string; username: string }) => run(`c-${f.id}`, async () => {
    const id = await createBattle(f.id, wager, buddy, playerId);
    notifyBattle(id);
  }, `Challenge sent to ${f.username}! ⚔️`);
  const accept = (b: Battle) => run(`a-${b.id}`, async () => {
    const r = await respondBattle(b.id, true, buddy, playerId);
    if (r === 'active') { notifyBattle(b.id); onOpen({ kind: 'online', id: b.id }); }
    else if (r === 'expired') throw new Error('That challenge expired (48 h). Any wager went back to your friend.');
  });
  const decline = (b: Battle) => run(`d-${b.id}`, () => respondBattle(b.id, false, buddy, playerId), 'Challenge declined.');
  const cancel = (b: Battle) => run(`x-${b.id}`, () => cancelBattle(b.id), 'Challenge cancelled. Wager refunded.');

  const me = (b: Battle) => (b.challenger === userId ? 'c' : 'o');
  const other = (b: Battle) => names[b.challenger === userId ? b.opponent : b.challenger] ?? 'Friend';
  const incoming = battles.filter((b) => b.status === 'pending' && b.opponent === userId);
  const sent = battles.filter((b) => b.status === 'pending' && b.challenger === userId);
  const active = battles.filter((b) => b.status === 'active');
  const done = battles.filter((b) => ['done', 'declined', 'cancelled', 'expired'].includes(b.status)).slice(0, 8);
  const f = snap.fighter;

  return (
    <div className="bb-lobby">
      <div className="bb-top">
        <button className="bb-icon" onClick={onClose} aria-label="Close"><X size={18} /></button>
        <div><p className="eyebrow">ARENA / BUDDY BATTLES</p><h2>⚔️ Buddy Battles</h2></div>
      </div>
      <p className="bb-sub">Your Walk With Me buddy fights with its real level and gear. Pick Strike, Charge, Guard or its Signature move each turn. Strike beats Charge, Guard beats Strike, Charge beats Guard.</p>
      {msg && <div className={`bb-toast ${msg.ok ? 'ok' : ''}`}>{msg.text}</div>}
      {needsSetup && <div className="checkout-error">Buddy Battles needs its one-time database update. Ask the admin to run the latest migration.</div>}

      <section className="bb-card">
        <h3>Your fighter</h3>
        <div className="bb-pick">
          {BUDDY_IDS.map((id) => { const s = mySnapshot(id); const info = buddyInfo(id); return (
            <button key={id} className={buddy === id ? 'on' : ''} onClick={() => { sfx.tap(); setBuddy(id); }} style={{ ['--c' as string]: info.color }}>
              <img src={info.img} alt="" /><b>{info.name}</b><small>Lv {s.level}{s.gear.length ? ` · ${s.gear.map((g) => { const it = itemById(g); return it ? wornIcon(it) : ''; }).join('')}` : ''}</small>
            </button>); })}
        </div>
        <div className="bb-stats"><span>❤️ {f.hp} HP</span><span>👊 {f.atk} ATK</span><span>🛡️ {f.def} DEF</span><span>🌟 {buddyInfo(buddy).sig}</span></div>
        <small className="bb-note">Level up on walks and wear shop or vault gear to get stronger.</small>
      </section>

      <button className="bb-big" onClick={() => { sfx.start(); onOpen({ kind: 'practice' }); }}><Bot size={18} /> Practice vs Ozone AI <small>No wager · earn buddy XP</small></button>

      {!userId ? (
        <div className="bb-card"><p className="bb-note">Sign in to challenge your friends.</p></div>
      ) : (
        <>
          {incoming.length > 0 && (
            <section className="bb-card hot">
              <h3>Challenges for you</h3>
              {incoming.map((b) => (
                <div key={b.id} className="bb-row">
                  <img src={buddyInfo(b.c_buddy.buddy).img} alt="" />
                  <span><b>{other(b)}</b><small>{buddyInfo(b.c_buddy.buddy).name} Lv {b.c_buddy.level} · {b.wager ? `⚡ ${b.wager} wager` : 'friendly'}</small></span>
                  <button className="primary-button" disabled={!!busy} onClick={() => accept(b)}>{busy === `a-${b.id}` ? <Loader2 className="spin" size={14} /> : <Check size={14} />} Fight</button>
                  <button className="bb-ghost-btn" disabled={!!busy} onClick={() => decline(b)}>No</button>
                </div>
              ))}
              {incoming.some((b) => b.wager > 0) && <small className="bb-note">Accepting a wager holds the same sparks from your wallet. Winner takes the pot.</small>}
            </section>
          )}

          {active.length > 0 && (
            <section className="bb-card">
              <h3>Battles in progress</h3>
              {active.map((b) => { const mine = me(b) === 'c' ? b.c_ready : b.o_ready; const foeB = me(b) === 'c' ? b.o_buddy : b.c_buddy; return (
                <button key={b.id} className="bb-row as-btn" onClick={() => onOpen({ kind: 'online', id: b.id })}>
                  <img src={buddyInfo(foeB?.buddy).img} alt="" />
                  <span><b>vs {other(b)}</b><small>Turn {b.turn} · {b.wager ? `⚡ ${b.wager * 2} pot` : 'friendly'}</small></span>
                  <em className={mine ? '' : 'go'}>{mine ? 'Waiting…' : 'Your move!'}</em>
                </button>); })}
            </section>
          )}

          <section className="bb-card">
            <h3><Users size={14} /> Challenge a friend</h3>
            <div className="bb-wager">
              <label>Spark wager <b>{wager ? `⚡ ${wager}` : 'None'}</b></label>
              <input type="range" min={0} max={MAX_WAGER} step={5} value={wager} onChange={(e) => setWager(Number(e.target.value))} aria-label="Spark wager" />
              <small className="bb-note">Optional, 0 to {MAX_WAGER} sparks. Held from both of you when they accept, winner gets the pot, draws refund.</small>
            </div>
            {friends === null ? <p className="bb-note"><Loader2 className="spin" size={13} /> Loading friends…</p>
              : friends.length === 0 ? <p className="bb-note">No friends yet. Add friends with Find Friends or join a crew, then come back to battle.</p>
              : friends.map((fr) => (
                <div key={fr.id} className="bb-row">
                  <span className="avatar">{fr.username.charAt(0).toUpperCase()}</span>
                  <span><b>{fr.username}</b></span>
                  <button className="primary-button" disabled={!!busy} onClick={() => challenge(fr)}>{busy === `c-${fr.id}` ? <Loader2 className="spin" size={14} /> : <Swords size={14} />} Challenge</button>
                </div>
              ))}
          </section>

          {sent.length > 0 && (
            <section className="bb-card">
              <h3>Waiting on them</h3>
              {sent.map((b) => (
                <div key={b.id} className="bb-row">
                  <Clock size={16} />
                  <span><b>{other(b)}</b><small>{b.wager ? `⚡ ${b.wager} held` : 'friendly'} · sent {new Date(b.created_at).toLocaleDateString()}</small></span>
                  <button className="bb-ghost-btn" disabled={!!busy} onClick={() => cancel(b)}>Cancel</button>
                </div>
              ))}
            </section>
          )}

          {done.length > 0 && (
            <section className="bb-card">
              <h3>Recent</h3>
              {done.map((b) => { const won = b.winner === userId; const label = b.status === 'done' ? (b.winner ? (won ? 'Won' : 'Lost') : 'Draw') : b.status; return (
                <button key={b.id} className="bb-row as-btn" onClick={() => b.status === 'done' && onOpen({ kind: 'online', id: b.id })}>
                  <span className={`bb-res ${b.status === 'done' ? (b.winner ? (won ? 'w' : 'l') : 'd') : ''}`}>{label}</span>
                  <span><b>vs {other(b)}</b><small>{b.result === 'forfeit' ? 'forfeit · ' : b.result === 'timeout' ? 'timeout · ' : ''}{b.wager ? `⚡ ${b.wager}` : 'friendly'}</small></span>
                </button>); })}
            </section>
          )}
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ arena (shared)
type Anim = { n: number; myMove: Move; foeMove: Move; myDmg: number; foeDmg: number };
type ArenaSide = { f: Fighter; name: string; hp: number; max: number; charge: number };

function Arena({ me, foe, anim, locked, waitingText, onMove, onBack, title, footer, ended }: {
  me: ArenaSide; foe: ArenaSide; anim: Anim | null; locked: boolean; waitingText?: string; onMove: (m: Move) => void; onBack: () => void; title: string; footer?: React.ReactNode; ended?: React.ReactNode;
}) {
  const [ar, setAr] = useState(false);
  const [cam, setCam] = useState<'off' | 'on' | 'fail'>('off');
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (!ar) { setCam('off'); return; }
    let stream: MediaStream | null = null; let cancelled = false;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) { setCam('fail'); return; }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
        if (videoRef.current) { videoRef.current.srcObject = stream; videoRef.current.play().catch(() => {}); }
        setCam('on');
      } catch { setCam('fail'); }
    })();
    return () => { cancelled = true; stream?.getTracks().forEach((t) => t.stop()); };
  }, [ar]);

  const mi = buddyInfo(me.f.buddy), fi = buddyInfo(foe.f.buddy);
  const gearOf = (f: Fighter) => {
    const hat = f.gear.map(itemById).find((i) => i?.slot === 'hat');
    const face = f.gear.map(itemById).find((i) => i?.slot === 'face');
    const glow = f.gear.map(itemById).find((i) => i?.slot === 'glow');
    return { hat, face, glow };
  };
  const fighterEl = (s: ArenaSide, side: 'me' | 'foe') => {
    const info = side === 'me' ? mi : fi; const g = gearOf(s.f);
    const act = anim ? (side === 'me' ? anim.myMove : anim.foeMove) : null;
    const took = anim ? (side === 'me' ? anim.foeDmg : anim.myDmg) : 0;
    return (
      <div className={`bb-fighter ${side}`} style={{ ['--c' as string]: info.color }}>
        <div key={anim?.n ?? 0} className={`bb-body ${act ? `act-${act}` : ''} ${took > 0 ? 'took' : ''} ${s.hp <= 0 ? 'ko' : ''}`}>
          <img src={info.img} alt={info.name} className={g.glow?.rainbow ? 'bb-rainbow' : undefined}
            style={g.glow?.color ? { filter: `drop-shadow(0 0 10px ${g.glow.color}) drop-shadow(0 0 20px ${g.glow.color})` } : undefined} />
          {g.hat && <span className="bb-acc hat">{wornIcon(g.hat)}</span>}
          {g.face && <span className="bb-acc face">{wornIcon(g.face)}</span>}
          {act === 'guard' && <span className="bb-shield" />}
          {act === 'charge' && <span className="bb-aura" />}
          {act === 'signature' && <span className={`bb-sig fx-${info.fx}`}>{Array.from({ length: 10 }).map((_, k) => <i key={k} style={{ ['--k' as string]: k }} />)}</span>}
          {took > 0 && <span className="bb-dmg">-{took}</span>}
          {anim && took === 0 && act === 'guard' && <span className="bb-dmg block">BLOCK</span>}
        </div>
        <span className="bb-floor" />
      </div>
    );
  };
  const bar = (s: ArenaSide, side: 'me' | 'foe') => (
    <div className={`bb-hud ${side}`}>
      <div className="bb-hud-name"><b>{s.name}</b><span>{buddyInfo(s.f.buddy).name} · Lv {s.f.level}</span></div>
      <div className="bb-hp"><i style={{ width: `${Math.max(0, (s.hp / s.max) * 100)}%` }} className={s.hp / s.max < 0.3 ? 'low' : ''} /><em>{s.hp}/{s.max}</em></div>
      <div className="bb-pips" aria-label={`${s.charge} charge`}>{[0, 1, 2].map((k) => <i key={k} className={k < s.charge ? 'on' : ''} />)}</div>
    </div>
  );

  return (
    <div className={`bb-arena ${ar && cam === 'on' ? 'ar' : ''}`}>
      <video ref={videoRef} className="bb-cam" muted playsInline autoPlay style={{ display: ar && cam === 'on' ? 'block' : 'none' }} />
      <div className="bb-arena-top">
        <button className="bb-icon" onClick={onBack} aria-label="Back"><ChevronLeft size={18} /></button>
        <b>{title}</b>
        <button className={`bb-icon ${ar ? 'on' : ''}`} onClick={() => { sfx.tap(); setAr((v) => !v); }} aria-label="AR arena">{ar ? <CameraOff size={17} /> : <Camera size={17} />}</button>
      </div>
      {ar && cam === 'fail' && <div className="bb-toast">Camera not available. Using the neon arena instead.</div>}
      {bar(foe, 'foe')}
      <div className="bb-stage">
        {fighterEl(me, 'me')}
        <span className="bb-vs">VS</span>
        {fighterEl(foe, 'foe')}
      </div>
      {bar(me, 'me')}
      {ended ?? (
        <div className="bb-moves">
          {MOVES.map((m) => {
            const dis = locked || (m === 'signature' && me.charge < 1);
            return (
              <button key={m} className={`bb-move m-${m}`} disabled={dis} onClick={() => { haptic(10); sfx.tap(); onMove(m); }}>
                <span>{MOVE_INFO[m].icon}</span><b>{m === 'signature' ? buddyInfo(me.f.buddy).sig : MOVE_INFO[m].label}</b><small>{MOVE_INFO[m].tip}</small>
              </button>
            );
          })}
          {locked && <div className="bb-waiting"><Loader2 className="spin" size={14} /> {waitingText ?? 'Waiting…'}</div>}
        </div>
      )}
      {footer}
    </div>
  );
}

const playAnim = (a: Anim) => {
  const sig = a.myMove === 'signature' || a.foeMove === 'signature';
  sfx.whoosh();
  window.setTimeout(() => { if (sig) sfx.pop(true); if (a.myDmg || a.foeDmg) { sfx.hit(); haptic([20, 30, 20]); } else sfx.tick(); }, 320);
};

// ------------------------------------------------------------------ practice
function PracticeBattle({ buddy, onBack }: { buddy: PersonaId; onBack: () => void }) {
  const init = useMemo(() => {
    const mine = mySnapshot(buddy).fighter;
    const aiBuddy = BUDDY_IDS.filter((b) => b !== buddy)[Math.floor(Math.random() * 3)];
    const lvl = Math.max(1, Math.min(20, mine.level + Math.floor(Math.random() * 3) - 1));
    const aiGear = mine.power > 0 ? ['hat_cap', 'face_shades'].slice(0, Math.min(2, mine.power)) : [];
    return { mine, ai: makeFighter(aiBuddy, lvl, aiGear) };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buddy]);
  const [a, setA] = useState<Side>({ f: init.mine, hp: init.mine.hp, charge: 0 });
  const [b, setB] = useState<Side>({ f: init.ai, hp: init.ai.hp, charge: 0 });
  const [turn, setTurn] = useState(1);
  const [anim, setAnim] = useState<Anim | null>(null);
  const [locked, setLocked] = useState(false);
  const [hist, setHist] = useState<Move[]>([]);
  const [end, setEnd] = useState<'win' | 'lose' | 'draw' | null>(null);
  const [log, setLog] = useState('Ozone AI is ready. Pick your move!');

  const reset = () => { setA({ f: init.mine, hp: init.mine.hp, charge: 0 }); setB({ f: init.ai, hp: init.ai.hp, charge: 0 }); setTurn(1); setAnim(null); setHist([]); setEnd(null); setLog('Rematch! Pick your move.'); };

  const move = (m: Move) => {
    if (locked || end) return;
    setLocked(true);
    const bm = aiMove(b, a, hist);
    window.setTimeout(() => {
      const r = resolveTurn(a, b, m, bm);
      const an = { n: Date.now(), myMove: r.aMove, foeMove: r.bMove, myDmg: r.aDmg, foeDmg: r.bDmg };
      setAnim(an); playAnim(an);
      setA(r.a); setB(r.b); setHist((h) => [...h, m]);
      setLog(describe(r.aMove, r.bMove, r.aDmg, r.bDmg, 'Ozone AI'));
      const over = r.a.hp <= 0 || r.b.hp <= 0 || turn >= MAX_TURNS;
      if (over) {
        const sa = r.a.hp / r.a.f.hp, sb = r.b.hp / r.b.f.hp;
        const res = sa > sb ? 'win' : sb > sa ? 'lose' : 'draw';
        window.setTimeout(() => {
          setEnd(res);
          if (res === 'win') { sfx.win(); addXp(buddy, 10); } else sfx.over();
        }, 900);
      }
      setTurn((t) => t + 1);
      window.setTimeout(() => setLocked(false), 650);
    }, 450);
  };

  return (
    <Arena title={`Practice · Turn ${Math.min(turn, MAX_TURNS)}`} onBack={onBack} anim={anim} locked={locked} waitingText="Ozone AI is thinking…" onMove={move}
      me={{ f: a.f, name: 'You', hp: a.hp, max: a.f.hp, charge: a.charge }}
      foe={{ f: b.f, name: 'Ozone AI', hp: b.hp, max: b.f.hp, charge: b.charge }}
      footer={<p className="bb-log">{log}</p>}
      ended={end ? (
        <div className="bb-end">
          <h3>{end === 'win' ? '🏆 You win!' : end === 'lose' ? '💥 Ozone AI wins' : '🤝 Draw'}</h3>
          <p>{end === 'win' ? `${buddyInfo(buddy).name} earned 10 XP. Ready to battle a friend?` : 'Practice makes perfect. Mix up your moves!'}</p>
          <div className="bb-end-row"><button className="primary-button" onClick={reset}>Rematch</button><button className="bb-ghost-btn" onClick={onBack}>Lobby</button></div>
        </div>
      ) : undefined}
    />
  );
}

function describe(my: Move, foe: Move, myDmg: number, foeDmg: number, foeName: string) {
  const L = (m: Move) => MOVE_INFO[m].label;
  if (my === 'guard' && foe === 'strike') return `You guarded ${foeName}'s Strike and countered for ${myDmg}!`;
  if (foe === 'guard' && my === 'strike') return `${foeName} guarded your Strike and countered for ${foeDmg}.`;
  if (my === 'strike' && foe === 'charge') return `You interrupted the Charge for ${myDmg}!`;
  if (foe === 'strike' && my === 'charge') return `${foeName} interrupted your Charge for ${foeDmg}.`;
  return `You used ${L(my)}${myDmg ? ` (${myDmg})` : ''} · ${foeName} used ${L(foe)}${foeDmg ? ` (${foeDmg})` : ''}`;
}

// ------------------------------------------------------------------ online
function OnlineBattle({ id, userId, onBack, onWalletUpdate }: { id: string; userId: string; onBack: () => void; onWalletUpdate?: () => void }) {
  const [b, setB] = useState<Battle | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [anim, setAnim] = useState<Anim | null>(null);
  const [log, setLog] = useState('');
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const lastTurn = useRef<number | null>(null);
  const isC = b ? b.challenger === userId : true;

  const refresh = useCallback(async () => {
    const nb = await fetchBattle(id);
    if (!nb) return;
    setB(nb);
    const played = nb.turn - 1;
    if (lastTurn.current === null) { lastTurn.current = played; }
    else if (played > lastTurn.current) {
      lastTurn.current = played;
      const turns = await fetchTurns(id);
      const t = turns[turns.length - 1];
      if (t) {
        const c = nb.challenger === userId;
        const an: Anim = { n: Date.now(), myMove: c ? t.c_move : t.o_move, foeMove: c ? t.o_move : t.c_move, myDmg: c ? t.c_dmg : t.o_dmg, foeDmg: c ? t.o_dmg : t.c_dmg };
        setAnim(an); playAnim(an);
        setLog(describe(an.myMove, an.foeMove, an.myDmg, an.foeDmg, 'They'));
      }
    }
  }, [id, userId]);

  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => {
    if (!b) return;
    usernamesFor([b.challenger, b.opponent]).then(setNames);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [b?.challenger, b?.opponent]);
  useEffect(() => {
    const ch = supabase.channel(`bb-${id}`).on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'buddy_battles', filter: `id=eq.${id}` }, () => { refresh(); }).subscribe();
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 4000);
    return () => { supabase.removeChannel(ch); window.clearInterval(t); };
  }, [id, refresh]);

  // result: sound + one-time buddy XP
  const doneRef = useRef(false);
  useEffect(() => {
    if (!b || b.status !== 'done' || doneRef.current) return;
    doneRef.current = true;
    const mine = isC ? b.c_buddy : b.o_buddy;
    if (b.winner === userId) { window.setTimeout(() => sfx.win(), 900); if (mine) xpOnce(`ozone_battle_xp_${b.id}`, mine.buddy, 25); }
    else if (b.winner) window.setTimeout(() => sfx.over(), 900);
    onWalletUpdate?.();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [b?.status]);

  if (!b || !b.o_buddy || b.o_max == null || b.o_hp == null) {
    return <div className="bb-arena"><div className="bb-arena-top"><button className="bb-icon" onClick={onBack}><ChevronLeft size={18} /></button><b>Loading battle…</b><span /></div><Loader2 className="spin" size={28} style={{ margin: '40vh auto' }} /></div>;
  }
  const me: ArenaSide = isC ? { f: b.c_buddy, name: 'You', hp: b.c_hp, max: b.c_max, charge: b.c_charge } : { f: b.o_buddy, name: 'You', hp: b.o_hp, max: b.o_max, charge: b.o_charge };
  const foeId = isC ? b.opponent : b.challenger;
  const foe: ArenaSide = isC ? { f: b.o_buddy, name: names[foeId] ?? 'Friend', hp: b.o_hp, max: b.o_max, charge: b.o_charge } : { f: b.c_buddy, name: names[foeId] ?? 'Friend', hp: b.c_hp, max: b.c_max, charge: b.c_charge };
  const myReady = isC ? b.c_ready : b.o_ready;
  const foeReady = isC ? b.o_ready : b.c_ready;
  const canTimeout = myReady && !foeReady && b.turn_started_at && Date.now() - Date.parse(b.turn_started_at) > 24 * 3600 * 1000;

  const move = async (m: Move) => {
    setSending(true); setErr(null);
    try { const r = await submitMove(b.id, m); notifyBattle(b.id); if (!r.resolved) setLog(`${MOVE_INFO[m].label} locked in. Waiting for ${foe.name}…`); await refresh(); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Could not send your move.'); }
    finally { setSending(false); }
  };
  const act = async (fn: () => Promise<void>) => { try { await fn(); notifyBattle(b.id); await refresh(); onWalletUpdate?.(); } catch (e) { setErr(e instanceof Error ? e.message : 'Failed.'); } };

  const ended = b.status === 'done' ? (
    <div className="bb-end">
      <h3>{b.winner === userId ? '🏆 Victory!' : b.winner ? '💥 Defeat' : '🤝 Draw'}</h3>
      <p>
        {b.result === 'forfeit' ? 'Battle ended by forfeit. ' : b.result === 'timeout' ? 'Battle ended on time out. ' : b.result === 'time' ? `Turn ${MAX_TURNS} reached, highest HP wins. ` : ''}
        {b.wager ? (b.winner === userId ? `You won ⚡ ${b.wager * 2} sparks!` : b.winner ? `${foe.name} took the ⚡ ${b.wager * 2} pot.` : 'Wagers refunded.') : ''}
        {b.winner === userId ? ' +25 buddy XP.' : ''}
      </p>
      <div className="bb-end-row"><button className="primary-button" onClick={onBack}>Back to lobby</button></div>
    </div>
  ) : undefined;

  return (
    <Arena title={`vs ${foe.name} · Turn ${Math.min(b.turn, MAX_TURNS)}${b.wager ? ` · ⚡${b.wager * 2}` : ''}`} onBack={onBack} anim={anim}
      locked={sending || myReady || b.status !== 'active'} waitingText={myReady ? `Move locked in. Waiting for ${foe.name}…` : 'Sending…'} onMove={move}
      me={me} foe={foe} ended={ended}
      footer={<>
        {err && <div className="bb-toast">{err}</div>}
        <p className="bb-log">{log || (foeReady && !myReady ? `${foe.name} has locked in a move. Your turn!` : 'Pick your move. Moves stay hidden until both of you lock in.')}</p>
        {b.status === 'active' && (
          <div className="bb-end-row small">
            {canTimeout && <button className="bb-ghost-btn" onClick={() => act(() => claimTimeout(b.id))}><Clock size={13} /> Claim win (24 h no move)</button>}
            <button className="bb-ghost-btn" onClick={() => { if (confirm('Forfeit this battle? Your friend wins the pot.')) act(() => forfeitBattle(b.id)); }}><Flag size={13} /> Forfeit</button>
          </div>
        )}
        {b.status === 'active' && <small className="bb-note center"><Sparkles size={11} /> You can close this and come back. We'll notify your friend.</small>}
      </>}
    />
  );
}
