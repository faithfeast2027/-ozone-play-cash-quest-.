import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, ExternalLink, Gamepad2, Loader2, Star, X } from 'lucide-react';
import {
  fetchFeaturedGames, adminListFeaturedGames, adminAddFeaturedGame, adminExtendFeaturedGame, adminEndFeaturedGame,
  normalizeHttps, hostOf, gameDaysLeft, type FeaturedGame, type AdminFeaturedGame,
} from '@/lib/featuredGames';

/**
 * ⭐ Featured Games: paid spots Odane sells to indie web-game makers. Renders extra cards inside the home
 * "What's calling you" row. Hidden for players when no spot is live; the admin always sees a "Manage" card.
 * Games open in a sandboxed full-screen frame with an "Open in new tab" fallback. No sparks.
 */
const GOLD = '#ffd36b';
const iconBtn: CSSProperties = { background: 'rgba(255,255,255,.08)', border: '1px solid rgba(255,255,255,.18)', color: '#fff', borderRadius: 10, padding: '8px 10px', display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, textDecoration: 'none' };
const input: CSSProperties = { width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: 10, border: '1px solid #34444a', background: '#10181d', color: '#e6eee9', fontSize: 14 };
// Tight sandbox: scripts + its own storage (needed by most web games), pointer lock, orientation lock.
// No top navigation, no popups, no forms, no downloads.
const SANDBOX = 'allow-scripts allow-same-origin allow-pointer-lock allow-orientation-lock';

export default function FeaturedGamesCards({ isAdmin }: { isAdmin: boolean }) {
  const [games, setGames] = useState<FeaturedGame[]>([]);
  const [playing, setPlaying] = useState<FeaturedGame | null>(null);
  const [manage, setManage] = useState(false);
  const refresh = useCallback(async () => { setGames(await fetchFeaturedGames()); }, []);
  useEffect(() => { refresh(); }, [refresh]);

  if (!games.length && !isAdmin) return null;
  return (
    <>
      {games.map((g) => (
        <button key={g.id} className="quest-card featured-game-card" style={{ ['--card-accent' as string]: 'rgba(255,211,107,.4)' }} onClick={() => setPlaying(g)} aria-label={`Play ${g.name} by ${g.maker}`}>
          <div className="quest-top">
            {g.thumb_url
              ? <img src={g.thumb_url} alt="" loading="lazy" referrerPolicy="no-referrer" style={{ width: 40, height: 40, borderRadius: 12, objectFit: 'cover' }} />
              : <span className="quest-icon gold"><Gamepad2 size={20} /></span>}
            <span className="quest-tag" style={{ color: GOLD }}>⭐ FEATURED GAME</span>
            <span className="card-arrow"><ArrowUpRight size={17} /></span>
          </div>
          <div className="quest-body">
            <h3>{g.name}</h3>
            <p>{g.description || `An indie game by ${g.maker}.`}</p>
            <div className="quest-meta"><span style={{ color: GOLD }}><Star size={14} /> by <b>{g.maker}</b></span><span>{hostOf(g.game_url)}</span></div>
          </div>
        </button>
      ))}
      {isAdmin && (
        <button className="quest-card featured-game-card" style={{ ['--card-accent' as string]: 'rgba(255,211,107,.3)', borderStyle: 'dashed' }} onClick={() => setManage(true)}>
          <div className="quest-top"><span className="quest-icon gold"><Star size={20} /></span><span className="quest-tag">ADMIN · FEATURED GAMES</span><span className="card-arrow"><ArrowUpRight size={17} /></span></div>
          <div className="quest-body"><h3>Manage featured games</h3><p>Add a paid game spot, renew it or end it. Only you see this card.</p><div className="quest-meta"><span style={{ color: GOLD }}>{games.length} live</span><span>admin</span></div></div>
        </button>
      )}
      {playing && createPortal(<GameFrame game={playing} onClose={() => setPlaying(null)} />, document.body)}
      {manage && isAdmin && createPortal(<FeaturedGamesAdmin onClose={() => setManage(false)} onChanged={refresh} />, document.body)}
    </>
  );
}

// ---------------------------------------------------------------- full-screen sandboxed player
function GameFrame({ game, onClose }: { game: FeaturedGame; onClose: () => void }) {
  const [loaded, setLoaded] = useState(false);
  const [slow, setSlow] = useState(false);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  useEffect(() => {
    const t = window.setTimeout(() => setSlow(true), 6000);
    const prev = document.body.style.overflow; document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { window.clearTimeout(t); document.body.style.overflow = prev; window.removeEventListener('keydown', onKey); };
  }, [onClose]);
  return (
    <div role="dialog" aria-label={`${game.name} by ${game.maker}`} style={{ position: 'fixed', inset: 0, zIndex: 2000, background: '#05080a', display: 'flex', flexDirection: 'column', paddingTop: 'env(safe-area-inset-top, 0px)', paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', borderBottom: '1px solid rgba(255,211,107,.25)', color: '#fff' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <strong style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: GOLD }}>⭐ {game.name}</strong>
          <small style={{ opacity: .75 }}>by {game.maker_link ? <a href={game.maker_link} target="_blank" rel="noopener noreferrer" style={{ color: 'inherit' }}>{game.maker}</a> : game.maker} · {hostOf(game.game_url)}</small>
        </div>
        <a href={game.game_url} target="_blank" rel="noopener noreferrer" style={iconBtn} aria-label="Open game in a new tab"><ExternalLink size={15} /> New tab</a>
        <button onClick={onClose} style={iconBtn} aria-label="Close game"><X size={16} /></button>
      </div>
      <div style={{ position: 'relative', flex: 1, minHeight: 0 }}>
        {!loaded && <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: '#cfd8d3' }}><Loader2 size={26} className="spin" /></div>}
        <iframe
          ref={frameRef}
          title={`${game.name} by ${game.maker}`}
          src={game.game_url}
          sandbox={SANDBOX}
          allow="fullscreen; autoplay; gamepad; accelerometer; gyroscope"
          referrerPolicy="strict-origin-when-cross-origin"
          onLoad={() => setLoaded(true)}
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 0, background: '#000' }}
        />
      </div>
      {(slow || loaded) && (
        <div style={{ padding: '6px 12px', fontSize: 12, color: '#cfd8d3', background: '#0b1114', textAlign: 'center' }}>
          Screen blank or stuck? Some games can't play inside Ozone. Tap <b>New tab</b> to play it on the maker's site.
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- admin sheet (phone-friendly)
function FeaturedGamesAdmin({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [name, setName] = useState('');
  const [maker, setMaker] = useState('');
  const [makerLink, setMakerLink] = useState('');
  const [gameUrl, setGameUrl] = useState('');
  const [thumbUrl, setThumbUrl] = useState('');
  const [description, setDescription] = useState('');
  const [days, setDays] = useState(30);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [spots, setSpots] = useState<AdminFeaturedGame[]>([]);
  const [preview, setPreview] = useState<string | null>(null);

  const loadSpots = useCallback(async () => { try { setSpots(await adminListFeaturedGames()); } catch (e) { setMsg(e instanceof Error ? e.message : 'Could not load spots.'); } }, []);
  useEffect(() => { loadSpots(); }, [loadSpots]);

  const checkUrls = () => {
    const g = normalizeHttps(gameUrl);
    if (!g) throw new Error('Game link must be a full https:// link (http:// is not allowed).');
    const l = makerLink.trim() ? normalizeHttps(makerLink) : '';
    if (l === null) throw new Error('Maker link must be an https:// link.');
    const t = thumbUrl.trim() ? normalizeHttps(thumbUrl) : '';
    if (t === null) throw new Error('Picture link must be an https:// link.');
    return { g, l, t };
  };

  const add = async () => {
    setMsg('');
    if (!name.trim()) { setMsg('Add the game name.'); return; }
    if (!maker.trim()) { setMsg('Add the maker name.'); return; }
    setBusy(true);
    try {
      const { g, l, t } = checkUrls();
      await adminAddFeaturedGame({ name: name.trim(), maker: maker.trim(), makerLink: l, gameUrl: g, thumbUrl: t, description: description.trim(), days });
      setMsg(`Added ${name.trim()} · live ${days} days ✓`);
      setName(''); setMaker(''); setMakerLink(''); setGameUrl(''); setThumbUrl(''); setDescription(''); setDays(30); setPreview(null);
      onChanged(); loadSpots();
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Could not add the game.'); }
    finally { setBusy(false); }
  };

  const act = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true); setMsg('');
    try { await fn(); setMsg(ok); onChanged(); loadSpots(); }
    catch (e) { setMsg(e instanceof Error ? e.message : 'Something went wrong.'); }
    finally { setBusy(false); }
  };

  const testIt = () => { setMsg(''); try { setPreview(checkUrls().g); } catch (e) { setMsg(e instanceof Error ? e.message : 'Bad link.'); } };

  return (
    <div role="dialog" aria-label="Manage featured games" style={{ position: 'fixed', inset: 0, zIndex: 2000, background: 'rgba(0,0,0,.7)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(520px, 100%)', maxHeight: '92vh', overflowY: 'auto', boxSizing: 'border-box', background: '#0d1418', color: '#e6eee9', borderRadius: '18px 18px 0 0', border: '1px solid rgba(255,211,107,.35)', padding: '14px 14px calc(env(safe-area-inset-bottom, 0px) + 14px)', display: 'grid', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <strong style={{ flex: 1, color: GOLD }}>⭐ Featured games (admin)</strong>
          <button onClick={onClose} style={iconBtn} aria-label="Close"><X size={16} /></button>
        </div>
        <small style={{ opacity: .8 }}>Makers pay you directly. Only add games you've played yourself and that are fine for everyone. Tap “Test it” to make sure it plays inside Ozone before you add it.</small>
        <input style={input} placeholder="Game name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
        <input style={input} placeholder="Maker / studio name" value={maker} onChange={(e) => setMaker(e.target.value)} maxLength={60} />
        <input style={input} placeholder="Game link (https://…)" value={gameUrl} onChange={(e) => setGameUrl(e.target.value)} inputMode="url" autoCapitalize="off" autoCorrect="off" />
        <input style={input} placeholder="Maker's link (optional, https://…)" value={makerLink} onChange={(e) => setMakerLink(e.target.value)} inputMode="url" autoCapitalize="off" autoCorrect="off" />
        <input style={input} placeholder="Picture link (optional, https://…)" value={thumbUrl} onChange={(e) => setThumbUrl(e.target.value)} inputMode="url" autoCapitalize="off" autoCorrect="off" />
        <textarea style={{ ...input, minHeight: 64, fontFamily: 'inherit' }} placeholder="Short description (optional, 140 max)" value={description} onChange={(e) => setDescription(e.target.value.slice(0, 140))} />
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>Days live
          <input style={{ ...input, width: 90 }} type="number" min={1} max={366} value={days} onChange={(e) => setDays(Math.max(1, Math.min(366, Number(e.target.value) || 30)))} />
        </label>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="primary-button" disabled={busy} onClick={add}>{busy ? <Loader2 size={15} className="spin" /> : 'Add game'}</button>
          <button disabled={busy || !gameUrl.trim()} onClick={testIt} style={iconBtn}>Test it</button>
        </div>
        {msg && <small style={{ color: msg.includes('✓') ? '#b9f17b' : '#efad93' }}>{msg}</small>}
        {spots.length > 0 && (
          <div style={{ display: 'grid', gap: 8, marginTop: 6 }}>
            <strong>Spots</strong>
            {spots.map((s) => (
              <div key={s.id} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, flexWrap: 'wrap' }}>
                <span style={{ flex: '1 1 160px', minWidth: 0 }}><b>{s.name}</b> · {s.maker} · {s.live ? `${gameDaysLeft(s.ends_at)} days left` : 'ended'}</span>
                <button disabled={busy} onClick={() => act(() => adminExtendFeaturedGame(s.id, 30), `${s.name}: +30 days ✓`)} style={{ ...iconBtn, padding: '6px 10px', fontSize: 11 }}>+30 days</button>
                {s.live && <button disabled={busy} onClick={() => { if (window.confirm(`End ${s.name}'s spot now?`)) act(() => adminEndFeaturedGame(s.id), `${s.name}: spot ended ✓`); }} style={{ ...iconBtn, padding: '6px 10px', fontSize: 11 }}>End</button>}
              </div>
            ))}
          </div>
        )}
      </div>
      {preview && (
        <div onClick={(e) => e.stopPropagation()}>
          <GameFrame game={{ id: 'preview', name: name.trim() || 'Test game', maker: maker.trim() || 'Maker', maker_link: null, game_url: preview, thumb_url: null, description: null, ends_at: new Date().toISOString() }} onClose={() => setPreview(null)} />
        </div>
      )}
    </div>
  );
}
