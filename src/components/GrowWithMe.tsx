import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { ArrowLeft, X, Plus, Share2, Sprout, PawPrint, Home, Footprints, Flame, Lock, Trash2, Sparkles, Users, Flower2, Gift, Pencil, Palette, Shuffle, Check } from 'lucide-react';
import {
  KINDS, STAGES, DECOR, MAX_SLOTS, SLOT_COST, STEPS_PER_TREAT, MAX_TREATS, SIMULATING,
  getGrowState, subscribeGrow, setAdult, startGrow, removeGrow, care, giveTreat, setDecor, buySlot, buyDecor,
  dayNumber, growthDays, stageLabel, nextStage, streak, mood, moodWord, todayCare, decorUnlocked, stepsToday,
  addBonus, didToday, renameGrow, nameIdea, needsName, cleanName, surpriseFor, setFriendWaters, SURPRISE_TEXT,
  type Kind, type Grow, type CareAction, type Group,
} from '@/lib/grow';
import { GrowStage, SurpriseGame, CareGame, CARE_GAMES, type CareGameId } from '@/components/GrowPlay';
import { GrowTogether, FriendsGardens } from '@/components/GrowSocial';
import { GROW_TOGETHER_PUBLIC, GROW_FRIENDS_PUBLIC, myVisitsToday } from '@/lib/growTogether';
import { flowerOrderLink, FLOWER_KINDS } from '@/lib/flowerOrder';
import { growSvg } from '@/lib/growArt';
import { sfx, haptic } from '@/lib/sfx';
import { GROW_THEMES, getGrowTheme, saveGrowTheme, type GrowThemeId } from '@/lib/growTheme';
import '@/grow.css';

/**
 * Grow With Me: raise a plant, pet or family in real calendar time (about a year to full grown).
 * PUBLIC FLAG: set to false to hide the home card from everyone except the admin (fast off switch).
 */
export const GROW_PUBLIC = true;

type Props = { onClose: () => void; onWalletUpdate?: () => void; isAdmin?: boolean };
type View = { v: 'list' } | { v: 'pick' } | { v: 'grow'; id: string } | { v: 'together' } | { v: 'friends' };

const GROUP_ICON: Record<Group, typeof Sprout> = { plant: Sprout, pet: PawPrint, family: Home };

function Art({ g, size = 260 }: { g: Grow; size?: number }) {
  const html = useMemo(() => growSvg(g.kind, growthDays(g), mood(g), g.decor ?? 'none', size), [g, size]);
  return <div className="grow-art" style={{ width: size, height: size }} dangerouslySetInnerHTML={{ __html: html }} />;
}

async function shareCard(g: Grow) {
  const W = 1080; const H = 1350;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d'); if (!x) return;
  const grd = x.createLinearGradient(0, 0, 0, H); grd.addColorStop(0, '#120a2e'); grd.addColorStop(1, '#3a1560'); x.fillStyle = grd; x.fillRect(0, 0, W, H);
  const img = new Image();
  await new Promise<void>((res) => { img.onload = () => res(); img.onerror = () => res(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(growSvg(g.kind, growthDays(g), mood(g), g.decor ?? 'none', 840)); });
  x.drawImage(img, 120, 230, 840, 840);
  x.textAlign = 'center'; x.fillStyle = '#ffd84d'; x.font = '900 120px system-ui, sans-serif'; x.fillText(`Day ${dayNumber(g)}`, W / 2, 175);
  x.fillStyle = '#fff'; x.font = '800 64px system-ui, sans-serif'; x.fillText(g.name, W / 2, 1150);
  x.fillStyle = 'rgba(255,255,255,.75)'; x.font = '600 44px system-ui, sans-serif'; x.fillText(`${stageLabel(g)} · ${streak(g)}-day streak`, W / 2, 1215);
  x.fillStyle = '#5fe0ff'; x.font = '800 40px system-ui, sans-serif'; x.fillText('Grow With Me on Ozone Play · ozonecashquest.io', W / 2, 1300);
  const blob: Blob | null = await new Promise((r) => c.toBlob(r, 'image/png'));
  if (!blob) return;
  const file = new File([blob], `grow-day-${dayNumber(g)}.png`, { type: 'image/png' });
  const nav = navigator as Navigator & { canShare?: (d: unknown) => boolean };
  try {
    if (nav.canShare && nav.canShare({ files: [file] })) { await nav.share({ files: [file], title: 'Grow With Me', text: `Day ${dayNumber(g)} with ${g.name} on Ozone Play` }); return; }
  } catch { return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export default function GrowWithMe({ onClose, onWalletUpdate, isAdmin = false }: Props) {
  const showTogether = GROW_TOGETHER_PUBLIC || isAdmin; const showFriends = GROW_FRIENDS_PUBLIC || isAdmin;
  const [visits, setVisits] = useState<{ waters: number; cheers: { username: string; emoji: string }[] } | null>(null);
  const st = useSyncExternalStore(subscribeGrow, getGrowState);
  const [view, setView] = useState<View>(() => (getGrowState().grows.length ? { v: 'list' } : { v: 'pick' }));
  const [steps, setSteps] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [theme, setTheme] = useState<GrowThemeId>(getGrowTheme);
  const [themeOpen, setThemeOpen] = useState(false);
  const [listRename, setListRename] = useState<string | null>(null);
  const pickTheme = (id: GrowThemeId) => { setTheme(id); saveGrowTheme(id); setThemeOpen(false); haptic(10); };
  useEffect(() => { stepsToday().then(setSteps); }, []);
  useEffect(() => { if (!showFriends) return; myVisitsToday().then((v) => { setVisits(v); if (v.waters) getGrowState().grows.forEach((g) => setFriendWaters(g.id, v.waters)); }).catch(() => {}); }, [showFriends]);
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(null), 3200); return () => clearTimeout(t); }, [msg]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);

  const visible = st.grows.filter((g) => !KINDS[g.kind].adult || st.adult);
  const current = view.v === 'grow' ? st.grows.find((g) => g.id === view.id) : undefined;
  const back = () => setView(view.v === 'list' || (view.v === 'pick' && !st.grows.length) ? (onClose(), view) : { v: 'list' });
  const [game, setGame] = useState<{ type: 'surprise' } | { type: 'care'; id: CareGameId } | null>(null);

  const run = async (f: () => Promise<void>, ok: string) => { if (busy) return; setBusy(true); try { await f(); setMsg(ok); onWalletUpdate?.(); } catch (e) { setMsg(e instanceof Error ? e.message : 'Something went wrong.'); } finally { setBusy(false); } };

  return (
    <div className="grow-shell" role="dialog" aria-label="Grow With Me" data-gtheme={theme}>
      <header className="grow-top">
        <button className="grow-icon-btn" onClick={back} aria-label="Back"><ArrowLeft size={20} /></button>
        <div className="grow-title"><small>OZONE PLAY</small><b>Grow With Me</b></div>
        <button className={`grow-icon-btn${themeOpen ? ' on' : ''}`} onClick={() => setThemeOpen((o) => !o)} aria-label="Color theme" aria-expanded={themeOpen}><Palette size={20} /></button>
        <button className="grow-icon-btn" onClick={onClose} aria-label="Close"><X size={20} /></button>
      </header>
      {themeOpen && <div className="grow-themes" role="radiogroup" aria-label="Color theme">
        {GROW_THEMES.map((t) => <button key={t.id} role="radio" aria-checked={theme === t.id} className={`grow-theme${theme === t.id ? ' on' : ''}`} onClick={() => pickTheme(t.id)}><i style={{ background: t.swatch }} /><small>{t.label}</small></button>)}
      </div>}
      {SIMULATING && <p className="grow-sim">Test build: time fast-forwarded. On the real app, growing takes real days.</p>}

      {view.v === 'list' && (
        <section className="grow-body">
          <p className="grow-lead">Check in every day. Real days, real growth. About a year to full grown.</p>
          {visible.map((g) => {
            const m = mood(g); const G = GROUP_ICON[KINDS[g.kind].group];
            return (
              <div key={g.id} className="grow-row-wrap">
              {listRename === g.id ? <RenameBox initial={g.name} kind={g.kind} onSave={(n) => { renameGrow(g.id, n); setListRename(null); setMsg('Name saved!'); }} onCancel={() => setListRename(null)} /> : <>
              <button className="grow-row" onClick={() => setView({ v: 'grow', id: g.id })}>
                <Art g={g} size={74} />
                <span className="grow-row-main"><b>{g.name}</b><small><G size={13} /> Day {dayNumber(g)} · {stageLabel(g)}</small><small className={m < 45 ? 'grow-sad' : ''}>{moodWord(m, KINDS[g.kind].group)} · <Flame size={12} /> {streak(g)}</small></span>
              </button>
              <button className="grow-rename-chip" onClick={() => setListRename(g.id)} aria-label={`Rename ${g.name}`}><Pencil size={13} /> Rename</button></>}
              </div>
            );
          })}
          {st.grows.length < st.slots ? (
            <button className="grow-add" onClick={() => setView({ v: 'pick' })}><Plus size={18} /> Start a new grow</button>
          ) : st.slots < MAX_SLOTS ? (
            <button className="grow-add" disabled={busy} onClick={() => run(buySlot, 'New spot unlocked!')}><Lock size={16} /> Unlock another spot · {SLOT_COST} sparks</button>
          ) : <p className="grow-note">All {MAX_SLOTS} spots in use.</p>}
          {(showTogether || showFriends) && <div className="grow-social-row">
            {showTogether && <button className="grow-social" onClick={() => setView({ v: 'together' })}><Users size={18} /> Grow Together{!GROW_TOGETHER_PUBLIC && <small>admin test</small>}</button>}
            {showFriends && <button className="grow-social" onClick={() => setView({ v: 'friends' })}><Flower2 size={18} /> Friends' gardens{!GROW_FRIENDS_PUBLIC && <small>admin test</small>}</button>}
          </div>}
          {visits && (visits.waters > 0 || visits.cheers.length > 0) && <p className="grow-visits">{visits.waters > 0 && `💧 ${visits.waters} friend${visits.waters > 1 ? 's' : ''} watered your garden today. `}{visits.cheers.slice(0, 6).map((c, i) => <span key={i}>{c.emoji} {c.username} </span>)}</p>}
          <p className="grow-note">Your grows are saved on this phone. Sparks here are only spent, never cashed out.</p>
        </section>
      )}

      {view.v === 'pick' && <Picker adult={st.adult} onAdult={setAdult} full={st.grows.length >= st.slots} onPick={(k, name) => { try { const g = startGrow(k, name); sfx.coin(); haptic(20); setView({ v: 'grow', id: g.id }); } catch (e) { setMsg(e instanceof Error ? e.message : 'Could not start.'); } }} />}

      {view.v === 'grow' && current && (KINDS[current.kind].adult && !st.adult ? <p className="grow-note">This grow is hidden. Check the 21+ box to see it.</p> : (
        <GrowView g={current} steps={steps} busy={busy} onGame={(gm) => setGame(gm)}
          onCare={(a) => { care(current.id, a); }}
          onTreat={() => { giveTreat(current.id, Math.floor(steps / STEPS_PER_TREAT)); sfx.coin(); haptic(15); }}
          onDecor={(id) => { if (decorUnlocked(id, current)) setDecor(current.id, id); else { const d = DECOR.find((x) => x.id === id); if (d?.cost) run(async () => { await buyDecor(id); setDecor(current.id, id); }, `${d.label} unlocked!`); else setMsg(`Keep a ${d?.streak}-day streak to unlock ${d?.label}.`); } }}
          onShare={() => shareCard(current)}
          onRemove={() => { if (confirm(`Let ${current.name} go? This can't be undone.`)) { removeGrow(current.id); setView({ v: 'list' }); } }}
        />
      ))}

      {view.v === 'together' && <GrowTogether adult={st.adult} onMsg={setMsg} />}
      {view.v === 'friends' && <FriendsGardens grows={st.grows} adult={st.adult} onMsg={setMsg} />}

      {game && current && (game.type === 'surprise' ? (
        <SurpriseGame type={surpriseFor(current)!} onEnd={(won) => { addBonus(current.id, 'surprise', won ? 0.25 : 0); setGame(null); setMsg(won ? 'Surprise caught! Bonus growth.' : 'New surprise tomorrow.'); }} />
      ) : (
        <CareGame id={game.id} group={KINDS[current.kind].group} kind={current.kind} onEnd={(_s, won) => {
          const id = game.id; const grp = KINDS[current.kind].group;
          if (won) { const act: CareAction = id === 'rain' ? 'water' : id === 'rhythm' ? (grp === 'plant' ? 'play' : 'water') : grp === 'plant' ? 'love' : 'play'; care(current.id, act); const add = addBonus(current.id, `game:${id}`, 0.15); setMsg(add > 0 ? 'Bonus growth earned!' : 'Nice! Bonus already earned today.'); }
          setGame(null);
        }} />
      ))}

      {msg && <div className="grow-toast" role="status">{msg}</div>}
    </div>
  );
}

function Picker({ adult, onAdult, full, onPick }: { adult: boolean; onAdult: (v: boolean) => void; full: boolean; onPick: (k: Kind, name: string) => void }) {
  const [sel, setSel] = useState<Kind | null>(null);
  const [name, setName] = useState('');
  const groups: { g: Group; title: string }[] = [{ g: 'plant', title: 'Plants' }, { g: 'pet', title: 'Pets' }, { g: 'family', title: 'Family' }];
  return (
    <section className="grow-body">
      <h2 className="grow-h2">What do you want to grow?</h2>
      {groups.map(({ g, title }) => (
        <div key={g} className="grow-group">
          <h3>{title}</h3>
          <div className="grow-grid">
            {(Object.keys(KINDS) as Kind[]).filter((k) => KINDS[k].group === g && (!KINDS[k].adult || adult)).map((k) => (
              <button key={k} className={`grow-kind${sel === k ? ' on' : ''}`} onClick={() => { setSel(k); setName(nameIdea(k)); }} aria-pressed={sel === k}>
                <span className="grow-kind-art" dangerouslySetInnerHTML={{ __html: growSvg(k, 200, 90, 'none', 72) }} />
                <b>{KINDS[k].label}</b><small>{KINDS[k].blurb}</small>
              </button>
            ))}
          </div>
          {g === 'plant' && (
            <label className="grow-check"><input type="checkbox" checked={adult} onChange={(e) => { onAdult(e.target.checked); if (!e.target.checked && sel && KINDS[sel].adult) setSel(null); }} /> <span>I'm 21 or older <small>(shows the weed plant)</small></span></label>
          )}
        </div>
      ))}
      {sel && (
        <div className="grow-start">
          <label>Name your grow<span className="grow-name-row"><input value={name} maxLength={18} placeholder={KINDS[sel].label} onChange={(e) => setName(cleanName(e.target.value))} /><button type="button" className="grow-icon-btn" aria-label="Another name idea" onClick={() => setName(nameIdea(sel, name))}><Shuffle size={18} /></button></span><small className="grow-name-hint">{name.trim() ? `${name.trim().length}/18 · you can rename it any time` : 'Type a name (1-18 letters)'}</small></label>
          <button className="grow-primary" disabled={full || !name.trim()} onClick={() => onPick(sel, name)}><Sparkles size={16} /> {full ? 'All spots full' : 'Start growing · free'}</button>
        </div>
      )}
    </section>
  );
}

function GrowView({ g, steps, busy, onCare, onTreat, onDecor, onShare, onRemove, onGame }: { g: Grow; steps: number; busy: boolean; onCare: (a: CareAction) => void; onTreat: () => void; onDecor: (id: string) => void; onShare: () => void; onRemove: () => void; onGame: (gm: { type: 'surprise' } | { type: 'care'; id: CareGameId }) => void }) {
  const [renaming, setRenaming] = useState(false);
  const sur = surpriseFor(g); const surDone = didToday(g, 'surprise');
  const flower = flowerOrderLink(g.kind, growthDays(g));
  const group = KINDS[g.kind].group;
  const today = todayCare(g); const m = mood(g); const gd = growthDays(g); const nx = nextStage(g); const sk = streak(g);
  const treatsEarned = Math.min(MAX_TREATS, Math.floor(steps / STEPS_PER_TREAT)); const treatsUsed = today.treats ?? 0;
  const pct = Math.round((gd / 365) * 100);
  return (
    <section className="grow-body grow-detail">
      <div className="grow-day"><b>Day {dayNumber(g)}</b>{renaming ? (
        <RenameBox initial={g.name} kind={g.kind} onSave={(n) => { renameGrow(g.id, n); setRenaming(false); }} onCancel={() => setRenaming(false)} />
      ) : <span className="grow-name-line"><span>{g.name} · {stageLabel(g)}</span><button className="grow-rename-chip" onClick={() => setRenaming(true)}><Pencil size={13} /> Rename</button></span>}</div>
      {!renaming && needsName(g.kind, g.name) && <button className="grow-name-prompt" onClick={() => setRenaming(true)}><Pencil size={16} /><span><b>Name your plot</b><small>Give your {KINDS[g.kind].label.toLowerCase()} a name. You can change it any time.</small></span></button>}
      {sur && !surDone && <button className="grow-surprise" onClick={() => onGame({ type: 'surprise' })}><Gift size={18} /><span><b>Surprise! {SURPRISE_TEXT[sur].title}</b><small>Catch it in time for bonus growth</small></span></button>}
      <div className="grow-stage-wrap"><GrowStage key={g.id} kind={g.kind} group={group} gdays={gd} mood={m} decor={g.decor ?? 'none'} name={g.name}
        done={{ water: (today.water ?? 0) > 0, play: (today.play ?? 0) > 0, clean: (today.clean ?? 0) > 0, love: (today.love ?? 0) > 0 }} onCare={onCare} /></div>
      <div className="grow-stats">
        <span className={m < 45 ? 'grow-sad' : ''}>{moodWord(m, group)}</span>
        <span><Flame size={14} /> {sk}-day streak</span>
      </div>
      <div className="grow-bar" aria-label={`${pct}% grown`}><i style={{ width: `${Math.max(2, pct)}%` }} /></div>
      <p className="grow-note">{pct}% grown{nx ? ` · next: ${nx[group]} around growth day ${nx.at}` : ' · fully grown!'}</p>
      {!flower && FLOWER_KINDS.includes(g.kind) && <div className="grow-flower"><button className="grow-primary" disabled style={{ opacity: 0.6, cursor: 'default' }}>Order real flowers 💐 · coming soon</button><small>Grow it to full bloom and send real flowers to someone you love.</small></div>}
      {flower && <div className="grow-flower"><a className="grow-primary" href={flower.url} target="_blank" rel="noopener noreferrer">Send the real one 💐</a><small>Opens {flower.label}'s site. Ozone may earn a commission.</small></div>}
      <h3 className="grow-h3">Care games · 20 seconds</h3>
      <div className="grow-games">
        {CARE_GAMES.map((cg) => { const got = didToday(g, `game:${cg.id}`); return <button key={cg.id} className="grow-game-card" onClick={() => onGame({ type: 'care', id: cg.id })}>{cg.icon}<b>{cg.title(group, g.kind)}</b><small>{got ? '✓ Bonus earned today · play again' : 'Bonus growth once a day'}</small></button>; })}
      </div>
      <button className="grow-treat" disabled={busy || treatsUsed >= treatsEarned} onClick={onTreat}>
        <Footprints size={16} /> {group === 'plant' ? 'Extra water' : 'Treat'} from walking · {Math.max(0, treatsEarned - treatsUsed)} left
      </button>
      <p className="grow-note">Every {STEPS_PER_TREAT} steps on Walk for Sparks today = 1 {group === 'plant' ? 'extra water' : 'treat'} (up to {MAX_TREATS}). Steps today: {steps.toLocaleString()}.</p>
      <h3 className="grow-h3">Backgrounds</h3>
      <div className="grow-decor">
        {DECOR.map((d) => { const un = decorUnlocked(d.id, g); return <button key={d.id} className={`grow-chip${(g.decor ?? 'none') === d.id ? ' on' : ''}`} onClick={() => onDecor(d.id)}>{!un && <Lock size={12} />} {d.label}{!un && (d.cost ? ` · ${d.cost}` : ` · ${d.streak}-day`)}</button>; })}
      </div>
      <div className="grow-foot">
        <button className="grow-primary" onClick={onShare}><Share2 size={16} /> Share Day {dayNumber(g)}</button>
        <button className="grow-ghost" onClick={onRemove} aria-label="Let it go"><Trash2 size={16} /></button>
      </div>
      <p className="grow-note">Miss a day and it gets {group === 'plant' ? 'droopy' : 'sad'}, but it never dies. Come back and it bounces back.</p>
      <p className="grow-note grow-roadmap">{STAGES.map((s) => `${s.at === 0 ? 'Day 1' : `Day ${s.at}`}: ${s[group]}`).join(' · ')}</p>
    </section>
  );
}

export function RenameBox({ initial, kind, onSave, onCancel, max = 18, label = 'Name your grow' }: { initial: string; kind?: Kind; onSave: (n: string) => void; onCancel: () => void; max?: number; label?: string }) {
  const [v, setV] = useState(initial);
  const ok = v.trim().length > 0;
  return (
    <div className="grow-rename-box">
      <label>{label}<span className="grow-name-row">
        <input value={v} maxLength={max} autoFocus onChange={(e) => setV(e.target.value.replace(/[<>]/g, '').slice(0, max))} onKeyDown={(e) => { if (e.key === 'Enter' && ok) onSave(v.trim()); }} />
        {kind && <button type="button" className="grow-icon-btn" aria-label="Another name idea" onClick={() => setV(nameIdea(kind, v))}><Shuffle size={18} /></button>}
      </span></label>
      <div className="grow-rename-acts"><button className="grow-chip on" disabled={!ok} onClick={() => onSave(v.trim())}><Check size={13} /> Save</button><button className="grow-chip" onClick={onCancel}>Cancel</button><small>{v.trim().length}/{max}</small></div>
    </div>
  );
}
