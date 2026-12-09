import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { ExternalLink, Loader2, Minimize2, Play, SkipBack, SkipForward, Star, X } from 'lucide-react';
import { loadYouTubeApi, thumb, fmtTime, type YTPlayer } from '@/lib/soundtrack';
import {
  fetchFeaturedArtists, adminListFeatured, adminAddFeatured, adminExtendFeatured, adminEndFeatured,
  parseVideoId, lookupTitle, featuredWatchUrl, daysLeft,
  type FeaturedArtist, type AdminFeatured, type NewTrack, type PlayingFeatured,
} from '@/lib/featuredArtists';

const GOLD = '#ffd36b';
const rowBtn: CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, width: '100%', background: 'rgba(255,255,255,.04)', border: '1px solid rgba(255,211,107,.25)', borderRadius: 10, padding: 6, color: 'inherit', textAlign: 'left' };
const iconBtn: CSSProperties = { background: 'transparent', border: 0, color: 'inherit', padding: 6, display: 'grid', placeItems: 'center' };
const input: CSSProperties = { width: '100%', boxSizing: 'border-box', padding: '8px 10px', borderRadius: 8, border: '1px solid #3a2233', background: '#140a17', color: 'inherit', fontSize: 13 };

type SectionProps = { isAdmin: boolean; now: PlayingFeatured | null; onPlay: (artist: FeaturedArtist, index: number) => void };

/**
 * ⭐ Featured Artists (Artist Radio): paid spots Odane sells to indie artists. Hidden when no spot is live
 * (except for the admin, who always sees the "Add artist" tools). No spark rewards.
 */
export default function FeaturedArtistsSection({ isAdmin, now, onPlay }: SectionProps) {
  const [artists, setArtists] = useState<FeaturedArtist[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const refresh = useCallback(async () => { setArtists(await fetchFeaturedArtists()); }, []);
  useEffect(() => { refresh(); }, [refresh]);

  if (!artists.length && !isAdmin) return null;
  return (
    <div className="nr-progress nr-featured" style={{ borderColor: 'rgba(255,211,107,.35)' }}>
      <div className="nr-progress-top"><Star size={14} color={GOLD} /><span><b>Featured Artists</b>{artists.length ? ` · ${artists.length}` : ''}</span></div>
      {!artists.length && <small style={{ display: 'block', marginTop: 6 }}>No featured artists live right now.</small>}
      <div style={{ display: 'grid', gap: 10, marginTop: 8 }}>
        {artists.map((a) => {
          const expanded = openId === a.id || artists.length === 1;
          const list = expanded ? a.tracks : a.tracks.slice(0, 3);
          return (
            <div key={a.id}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, marginBottom: 6 }}>
                <strong style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: GOLD }}>{a.name}</strong>
                {a.link && <a className="nr-steps" href={a.link} target="_blank" rel="noopener noreferrer">Stream <ExternalLink size={11} /></a>}
              </div>
              <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 6 }}>
                {list.map((t, i) => {
                  const active = now?.artist.id === a.id && now.index === i;
                  return (
                    <li key={t.video_id}><button onClick={() => onPlay(a, i)} style={{ ...rowBtn, background: active ? 'rgba(255,211,107,.16)' : rowBtn.background }} aria-label={`Play ${t.title} by ${a.name}`}>
                      <img src={thumb(t.video_id)} alt="" loading="lazy" style={{ width: 38, height: 38, borderRadius: 8, objectFit: 'cover' }} />
                      <span style={{ flex: 1, minWidth: 0 }}><strong style={{ display: 'block', fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.title}</strong><small style={{ opacity: .7 }}>{a.name}{t.seconds ? ` · ${fmtTime(t.seconds)}` : ''}</small></span>
                      <Play size={15} />
                    </button></li>
                  );
                })}
              </ul>
              {artists.length > 1 && a.tracks.length > 3 && <button className="nr-yt" style={{ width: '100%', marginTop: 6 }} onClick={() => setOpenId(expanded ? null : a.id)}>{expanded ? 'Show fewer' : `Show all ${a.tracks.length} songs`}</button>}
            </div>
          );
        })}
      </div>
      {isAdmin && <FeaturedAdmin onChanged={refresh} />}
    </div>
  );
}

// ---------------------------------------------------------------- admin tools (phone-friendly)
function FeaturedAdmin({ onChanged }: { onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [link, setLink] = useState('');
  const [days, setDays] = useState(30);
  const [lines, setLines] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [spots, setSpots] = useState<AdminFeatured[]>([]);

  const loadSpots = useCallback(async () => { try { setSpots(await adminListFeatured()); } catch (e) { setMsg(e instanceof Error ? e.message : 'Could not load spots.'); } }, []);
  useEffect(() => { if (open) loadSpots(); }, [open, loadSpots]);

  const add = async () => {
    setMsg('');
    const raw = lines.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!name.trim()) { setMsg('Add the artist name.'); return; }
    if (!raw.length) { setMsg('Paste at least one YouTube link.'); return; }
    setBusy(true);
    try {
      const tracks: NewTrack[] = [];
      for (const l of raw) {
        const [urlPart, ...titleParts] = l.split('|');
        const id = parseVideoId(urlPart);
        if (!id) throw new Error(`Not a YouTube link: ${urlPart.trim().slice(0, 60)}`);
        let title = titleParts.join('|').trim();
        if (!title) { const o = await lookupTitle(id); if (!o) throw new Error(`YouTube can't find: ${urlPart.trim().slice(0, 60)}`); title = o.title; }
        tracks.push({ video_id: id, title });
      }
      const r = await adminAddFeatured(name.trim(), link.trim(), days, tracks);
      setMsg(`Added ${name.trim()} · ${r.tracks} track${r.tracks === 1 ? '' : 's'} · live ${days} days ✓`);
      setName(''); setLink(''); setLines(''); setDays(30);
      onChanged(); loadSpots();
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Could not add the artist.'); }
    finally { setBusy(false); }
  };

  const act = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true); setMsg('');
    try { await fn(); setMsg(ok); onChanged(); loadSpots(); }
    catch (e) { setMsg(e instanceof Error ? e.message : 'Something went wrong.'); }
    finally { setBusy(false); }
  };

  if (!open) return <button className="nr-yt" style={{ width: '100%', marginTop: 10 }} onClick={() => setOpen(true)}>⭐ Manage featured artists (admin)</button>;
  return (
    <div className="nr-admin" style={{ marginTop: 10 }}>
      <strong>⭐ Add a featured artist (admin)</strong>
      <small>They pay you directly. Paste one YouTube link per line. Add “| Title” after a link to set the title, or leave it off and we grab it from YouTube.</small>
      <input style={input} placeholder="Artist name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
      <input style={input} placeholder="Their link (optional, https://…)" value={link} onChange={(e) => setLink(e.target.value)} inputMode="url" />
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>Days live
        <input style={{ ...input, width: 80 }} type="number" min={1} max={366} value={days} onChange={(e) => setDays(Math.max(1, Math.min(366, Number(e.target.value) || 30)))} />
      </label>
      <textarea style={{ ...input, minHeight: 90, fontFamily: 'inherit' }} placeholder={'https://youtu.be/abc123XYZ_0\nhttps://music.youtube.com/watch?v=… | Song title'} value={lines} onChange={(e) => setLines(e.target.value)} />
      <div className="nr-admin-row">
        <button className="primary-button" disabled={busy} onClick={add}>{busy ? <Loader2 size={15} className="spin" /> : 'Add artist'}</button>
        <button disabled={busy} onClick={() => setOpen(false)}>Close</button>
      </div>
      {msg && <small className="nr-admin-msg">{msg}</small>}
      {spots.length > 0 && (
        <div style={{ display: 'grid', gap: 6, marginTop: 6 }}>
          <strong>Spots</strong>
          {spots.map((s) => (
            <div key={s.id} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, flexWrap: 'wrap' }}>
              <span style={{ flex: '1 1 140px', minWidth: 0 }}><b>{s.name}</b> · {s.tracks} tracks · {s.live ? `${daysLeft(s.ends_at)} days left` : 'ended'}</span>
              <button disabled={busy} onClick={() => act(() => adminExtendFeatured(s.id, 30), `${s.name}: +30 days ✓`)} style={{ padding: '6px 10px', borderRadius: 8, fontSize: 11 }}>+30 days</button>
              {s.live && <button disabled={busy} onClick={() => { if (window.confirm(`End ${s.name}'s spot now?`)) act(() => adminEndFeatured(s.id), `${s.name}: spot ended`); }} style={{ padding: '6px 10px', borderRadius: 8, fontSize: 11 }}>End</button>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- player (own YouTube frame, like the Suno player)
type PlayerProps = { now: PlayingFeatured; sheetOpen: boolean; onChange: (next: PlayingFeatured | null) => void; onMinimize?: () => void };

export function FeaturedPlayer({ now, sheetOpen, onChange, onMinimize }: PlayerProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayer | null>(null);
  const nowRef = useRef(now); nowRef.current = now;
  const [min, setMin] = useState(false);
  const [err, setErr] = useState('');
  const track = now.artist.tracks[now.index];
  const step = useCallback((d: number) => {
    const n = nowRef.current; const len = n.artist.tracks.length;
    onChange({ artist: n.artist, index: (n.index + d + len) % len });
  }, [onChange]);
  const stepRef = useRef(step); stepRef.current = step;

  useEffect(() => {
    let cancelled = false;
    setErr('');
    const p = playerRef.current;
    if (p) { try { p.loadVideoById(track.video_id); } catch { /* ignore */ } return; }
    loadYouTubeApi().then((YT) => {
      if (cancelled || !hostRef.current) return;
      hostRef.current.innerHTML = '';
      const el = document.createElement('div'); hostRef.current.appendChild(el);
      playerRef.current = new YT.Player(el, {
        host: 'https://www.youtube-nocookie.com',
        videoId: track.video_id, width: '100%', height: '100%',
        playerVars: { autoplay: 1, playsinline: 1, rel: 0, modestbranding: 1, origin: window.location.origin },
        events: {
          onReady: (ev: { target: YTPlayer }) => { try { ev.target.playVideo(); } catch { /* ignore */ } },
          onStateChange: (e: { data: number }) => { if (e.data === 0) stepRef.current(1); },
          onError: () => setErr('YouTube could not play this here. Try “YouTube”.'),
        },
      });
    }).catch((e) => setErr(e instanceof Error ? e.message : 'Could not load YouTube.'));
    return () => { cancelled = true; };
  }, [track.video_id]);
  useEffect(() => () => { try { playerRef.current?.destroy(); } catch { /* ignore */ } playerRef.current = null; }, []);

  const small = min && !sheetOpen;
  return (
    <div style={{ position: 'fixed', zIndex: 1000, background: '#17120a', border: '1px solid rgba(255,211,107,.45)', boxShadow: '0 10px 40px #000a', ...(small
      ? { right: 10, bottom: 'calc(env(safe-area-inset-bottom, 0px) + 84px)', borderRadius: 999, padding: '2px 4px', display: 'flex', alignItems: 'center' }
      : { left: '50%', transform: 'translateX(-50%)', bottom: sheetOpen ? 'auto' : 'calc(env(safe-area-inset-bottom, 0px) + 84px)', top: sheetOpen ? 'calc(env(safe-area-inset-top, 0px) + 8px)' : 'auto', width: 'min(380px, 94vw)', borderRadius: 14, padding: 6 }) }}>
      {small ? (
        <>
          <button aria-label="Expand featured artist player" onClick={() => setMin(false)} style={iconBtn}><Star size={16} color={GOLD} /></button>
          <button aria-label="Previous song" onClick={() => step(-1)} style={iconBtn}><SkipBack size={16} /></button>
          <button aria-label="Next song" onClick={() => step(1)} style={iconBtn}><SkipForward size={16} /></button>
        </>
      ) : (
        <div style={{ display: 'flex', alignItems: 'center', gap: 2, fontSize: 12, padding: '0 4px 4px' }}>
          <b style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>⭐ {track.title} · {now.artist.name}</b>
          <a href={featuredWatchUrl(track.video_id)} target="_blank" rel="noopener noreferrer" aria-label="Watch on YouTube" style={iconBtn}><ExternalLink size={15} /></a>
          <button aria-label="Previous song" onClick={() => step(-1)} style={iconBtn}><SkipBack size={18} /></button>
          <button aria-label="Next song" onClick={() => step(1)} style={iconBtn}><SkipForward size={18} /></button>
          <button aria-label="Minimize featured artist player" onClick={() => { setMin(true); onMinimize?.(); }} style={iconBtn}><Minimize2 size={16} /></button>
          <button aria-label="Stop featured artist" onClick={() => onChange(null)} style={iconBtn}><X size={16} /></button>
        </div>
      )}
      <div ref={hostRef} style={small ? { position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none', left: 0, top: 0, overflow: 'hidden' } : { width: '100%', aspectRatio: '16 / 9', borderRadius: 10, overflow: 'hidden', background: '#0b0f14' }} />
      {err && !small && <small style={{ display: 'block', color: '#ffb4b4', padding: '4px 4px 0' }}>{err}</small>}
    </div>
  );
}
