// Grow Together + Friends' gardens screens. Preset emoji only, no free text (Ozone has no age gate).
import { useCallback, useEffect, useState } from 'react';
import { Users, Copy, LogIn, Plus, Droplets, RefreshCw, Pencil, Shuffle } from 'lucide-react';
import { nameIdea, cleanName } from '@/lib/grow';
import { RenameBox } from '@/components/GrowWithMe';
import { KINDS, dayNumber, growthDays, mood, stageLabel, streak, moodWord, type Kind, type Grow, type CareAction } from '@/lib/grow';
import { growSvg } from '@/lib/growArt';
import { localDateKey } from '@/lib/progress';
import { sfx, haptic } from '@/lib/sfx';
import { GrowStage } from '@/components/GrowPlay';
import {
  CHEERS, createShared, joinShared, listShared, sharedDetail, careShared, cheerShared, leaveShared, sharedAsGrow, caredToday, myDoneToday, myUserId,
  friendGardens, visitFriend, setShowcase, GROW_RENAME_DB, renameShared, setGardenName, type Shared, type CareRow, type Member, type FriendGarden, type Cheer,
} from '@/lib/growTogether';

const ACT_EMOJI: Record<string, string> = { water: '💧', play: '⚽', clean: '🧽', love: '💖' };

export function GrowTogether({ adult, onMsg }: { adult: boolean; onMsg: (m: string) => void }) {
  const [list, setList] = useState<Shared[] | null>(null);
  const [open, setOpen] = useState<Shared | null>(null);
  const [mode, setMode] = useState<'home' | 'new' | 'join'>('home');
  const [kind, setKind] = useState<Kind>('sunflower'); const [name, setName] = useState(''); const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { listShared().then(setList).catch((e) => { setList([]); onMsg(e.message); }); }, [onMsg]);
  useEffect(load, [load]);
  const go = async (f: () => Promise<void>) => { if (busy) return; setBusy(true); try { await f(); } catch (e) { onMsg(e instanceof Error ? e.message : 'Something went wrong.'); } finally { setBusy(false); } };

  if (open) return <SharedView s={open} onBack={() => { setOpen(null); load(); }} onMsg={onMsg} />;
  const kinds = (Object.keys(KINDS) as Kind[]).filter((k) => !KINDS[k].adult || adult);
  return (
    <section className="grow-body">
      <h2 className="grow-h2"><Users size={20} /> Grow Together</h2>
      <p className="grow-lead">Raise one plant, pet or family with friends. Everyone's care counts and you share the streak.</p>
      {list === null ? <p className="grow-note">Loading…</p> : list.map((s) => (
        <button key={s.id} className="grow-row" onClick={() => setOpen(s)}>
          <span className="grow-art" style={{ width: 74, height: 74 }} dangerouslySetInnerHTML={{ __html: growSvg(s.kind, 0, 70, 'none', 74) }} />
          <span className="grow-row-main"><b>{s.name}</b><small>{KINDS[s.kind]?.label} · code {s.invite_code}</small></span>
        </button>
      ))}
      {mode === 'home' && <div className="grow-social-row">
        <button className="grow-social" onClick={() => { setName(nameIdea(kind)); setMode('new'); }}><Plus size={18} /> Start one</button>
        <button className="grow-social" onClick={() => setMode('join')}><LogIn size={18} /> Join with code</button>
      </div>}
      {mode === 'new' && <div className="grow-start">
        <label>What to grow<select value={kind} onChange={(e) => { setKind(e.target.value as Kind); setName(nameIdea(e.target.value as Kind)); }}>{kinds.map((k) => <option key={k} value={k}>{KINDS[k].label}</option>)}</select></label>
        <label>Name your grow<span className="grow-name-row"><input value={name} maxLength={18} placeholder={KINDS[kind].label} onChange={(e) => setName(cleanName(e.target.value))} /><button type="button" className="grow-icon-btn" aria-label="Another name idea" onClick={() => setName(nameIdea(kind, name))}><Shuffle size={18} /></button></span><small className="grow-name-hint">{name.trim() ? `${name.trim().length}/18` : 'Type a name (1-18 letters)'}</small></label>
        <button className="grow-primary" disabled={busy || !name.trim()} onClick={() => go(async () => { const s = await createShared(kind, name, adult); sfx.coin(); haptic(20); setMode('home'); setOpen(s); })}>Create + get invite code</button>
        <button className="grow-ghost-wide" onClick={() => setMode('home')}>Cancel</button>
      </div>}
      {mode === 'join' && <div className="grow-start">
        <label>Invite code<input value={code} maxLength={6} placeholder="ABC123" autoCapitalize="characters" onChange={(e) => setCode(e.target.value.replace(/[^a-z0-9]/gi, '').toUpperCase())} /></label>
        <button className="grow-primary" disabled={busy || code.length < 6} onClick={() => go(async () => { await joinShared(code, adult); sfx.win(); haptic(20); setMode('home'); setCode(''); onMsg('You joined! Care for it together.'); load(); })}>Join</button>
        <button className="grow-ghost-wide" onClick={() => setMode('home')}>Cancel</button>
      </div>}
      <p className="grow-note">Weed grows need every player to tick 21+. Friends can send emoji cheers only, no chat.</p>
    </section>
  );
}

function SharedView({ s, onBack, onMsg }: { s: Shared; onBack: () => void; onMsg: (m: string) => void }) {
  const [d, setD] = useState<{ members: Member[]; care: CareRow[] } | null>(null);
  const [uid, setUid] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false); const [nm, setNm] = useState(s.name);
  const load = useCallback(() => { sharedDetail(s.id).then(setD).catch(() => onMsg('Could not load. Pull to refresh.')); }, [s.id, onMsg]);
  useEffect(() => { load(); myUserId().then(setUid); const t = setInterval(load, 20000); return () => clearInterval(t); }, [load]);
  if (!d) return <section className="grow-body"><p className="grow-note">Loading…</p></section>;
  const g: Grow = sharedAsGrow(s, d.care); const grp = KINDS[s.kind].group; const gd = growthDays(g); const m = mood(g);
  const who = caredToday(d.care, d.members); const mine = myDoneToday(d.care, uid);
  const cheers = d.care.filter((r) => r.action === 'cheer' && r.emoji).slice(0, 8);
  const names = Object.fromEntries(d.members.map((x) => [x.user_id, x.username]));
  const doCare = async (a: CareAction) => {
    const optimistic: CareRow = { user_id: uid ?? '', day: localDateKey(new Date()), action: a, emoji: null, created_at: new Date().toISOString() };
    setD((x) => (x ? { ...x, care: [optimistic, ...x.care] } : x));
    try { await careShared(s.id, a); load(); } catch (e) { onMsg(e instanceof Error ? e.message : 'Could not save.'); load(); }
  };
  return (
    <section className="grow-body grow-detail">
      <div className="grow-day"><b>Day {dayNumber(g)}</b>{renaming ? <RenameBox initial={nm} kind={s.kind} onSave={async (n) => { try { await renameShared(s.id, n); setNm(n); setRenaming(false); onMsg('Name saved for everyone!'); } catch (e) { onMsg(e instanceof Error ? e.message : 'Could not rename.'); } }} onCancel={() => setRenaming(false)} />
        : <span className="grow-name-line"><span>{nm} · {stageLabel(g)} · together</span>{GROW_RENAME_DB ? <button className="grow-rename-chip" onClick={() => setRenaming(true)}><Pencil size={13} /> Rename</button> : <button className="grow-rename-chip" disabled title="Coming soon"><Pencil size={13} /> Rename · soon</button>}</span>}</div>
      <div className="grow-stage-wrap"><GrowStage key={s.id} kind={s.kind} group={grp} gdays={gd} mood={m} decor="none" name={s.name} done={mine} onCare={doCare} /></div>
      <div className="grow-stats"><span>{moodWord(m, grp)}</span><span>🔥 {streak(g)}-day shared streak</span></div>
      <h3 className="grow-h3">Who cared today</h3>
      <div className="grow-who">{who.map((w) => <span key={w.user_id} className={w.actions.length ? 'on' : ''}><b>{w.user_id === uid ? 'You' : w.username}</b> {w.actions.length ? w.actions.map((a) => ACT_EMOJI[a] ?? '').join('') : 'not yet'}</span>)}</div>
      <h3 className="grow-h3">Send a cheer</h3>
      <div className="grow-cheers">{CHEERS.map((c) => <button key={c} onClick={async () => { try { await cheerShared(s.id, c as Cheer); sfx.pop(); haptic(10); load(); } catch (e) { onMsg(e instanceof Error ? e.message : 'Could not send.'); } }}>{c}</button>)}</div>
      {cheers.length > 0 && <p className="grow-visits">{cheers.map((c, i) => <span key={i}>{c.emoji} {c.user_id === uid ? 'You' : names[c.user_id] ?? 'Player'} </span>)}</p>}
      <div className="grow-invite"><span>Invite code <b>{s.invite_code}</b></span><button className="grow-chip" onClick={async () => { try { await navigator.clipboard.writeText(s.invite_code); onMsg('Code copied!'); } catch { onMsg(`Your code: ${s.invite_code}`); } }}><Copy size={13} /> Copy</button></div>
      <p className="grow-note">Up to 4 players. Share the code with friends in Ozone.</p>
      <div className="grow-foot"><button className="grow-ghost-wide" onClick={load}><RefreshCw size={14} /> Refresh</button><button className="grow-ghost-wide" onClick={async () => { if (confirm(`Leave ${s.name}?`)) { await leaveShared(s.id); onBack(); } }}>Leave</button></div>
    </section>
  );
}

export function FriendsGardens({ grows, adult, onMsg }: { grows: Grow[]; adult: boolean; onMsg: (m: string) => void }) {
  const [list, setList] = useState<FriendGarden[] | null>(null);
  const [gRen, setGRen] = useState(false);
  const [gName, setGName] = useState<string>(() => { try { return localStorage.getItem('ozone_grow_garden') ?? ''; } catch { return ''; } });
  const [show, setShow] = useState<boolean>(() => { try { return localStorage.getItem('ozone_grow_show') === '1'; } catch { return false; } });
  const load = useCallback(() => { friendGardens().then(setList).catch(() => { setList([]); onMsg("Friends' gardens aren't ready yet."); }); }, [onMsg]);
  useEffect(load, [load]);
  void adult;
  const toggle = async (v: boolean) => {
    try {
      await setShowcase(v, grows.map((g) => ({ kind: g.kind, name: g.name, gdays: growthDays(g), mood: mood(g), decor: g.decor ?? 'none', day: dayNumber(g) })));
      setShow(v); try { localStorage.setItem('ozone_grow_show', v ? '1' : '0'); } catch { /* ignore */ }
      onMsg(v ? 'Friends can now visit your garden.' : 'Your garden is private.');
    } catch (e) { onMsg(e instanceof Error ? e.message : 'Could not update.'); }
  };
  return (
    <section className="grow-body">
      <h2 className="grow-h2">Friends' gardens</h2>
      {GROW_RENAME_DB && (gRen ? <RenameBox label="Name your garden" max={24} initial={gName} onSave={async (n) => { try { await setGardenName(n); setGName(n); try { localStorage.setItem('ozone_grow_garden', n); } catch { /* ignore */ } setGRen(false); onMsg('Garden name saved!'); } catch (e) { onMsg(e instanceof Error ? e.message : 'Could not save.'); } }} onCancel={() => setGRen(false)} />
        : <span className="grow-name-line"><span>{gName ? `My garden: ${gName}` : 'Your garden has no name yet'}</span><button className="grow-rename-chip" onClick={() => setGRen(true)}><Pencil size={13} /> {gName ? 'Rename' : 'Name it'}</button></span>)}
      <label className="grow-check"><input type="checkbox" checked={show} onChange={(e) => toggle(e.target.checked)} /> <span>Show my garden to friends <small>(weed grows are never shown)</small></span></label>
      {list === null ? <p className="grow-note">Loading…</p> : !list.length ? <p className="grow-note">No friends' gardens yet. Add friends in Ozone, and ask them to switch on "Show my garden".</p> : list.map((f) => (
        <div key={f.user_id} className="grow-friend">
          <b>{f.gardenName ? `${f.gardenName} · ${f.username}` : `${f.username}'s garden`}</b>
          <div className="grow-friend-grows">{f.grows.map((g, i) => <span key={i}><span className="grow-art" style={{ width: 92, height: 92 }} dangerouslySetInnerHTML={{ __html: growSvg(g.kind, g.gdays, g.mood, g.decor, 92) }} /><small>{g.name} · Day {g.day}</small></span>)}</div>
          <div className="grow-friend-acts">
            <button className="grow-chip" disabled={f.wateredToday} onClick={async () => { try { await visitFriend(f.user_id, 'water'); sfx.pop(); haptic([12, 40, 12]); onMsg(`You watered ${f.username}'s garden!`); load(); } catch (e) { onMsg(e instanceof Error ? e.message : 'Could not visit.'); } }}><Droplets size={13} /> {f.wateredToday ? 'Watered today' : 'Water'}</button>
            {CHEERS.map((c) => <button key={c} className="grow-chip" onClick={async () => { try { await visitFriend(f.user_id, 'cheer', c as Cheer); sfx.pop(); haptic(10); onMsg('Cheer sent!'); } catch (e) { onMsg(e instanceof Error ? e.message : 'Could not send.'); } }}>{c}</button>)}
          </div>
        </div>
      ))}
    </section>
  );
}
