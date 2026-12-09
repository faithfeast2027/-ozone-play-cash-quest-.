import { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, SkipForward, SkipBack, X, Lock, Footprints, ExternalLink, ChevronUp, Minimize2, Loader2, Sparkles, Radio } from 'lucide-react';
import { Confetti } from '@/components/Celebrations';
import { sfx, haptic } from '@/lib/sfx';
import {
  TRACKS, ALBUM, ARTIST, ALBUM_PLAYLIST, STEPS_PER_TRACK, thumb, watchUrl, fmtTime,
  fetchProgress, fetchParty, partySongStart, claimParty, startParty, endParty, pushParty,
  useRadioUi, setRadioUi, announceMusic, loadYouTubeApi, type Progress, type Party, type YTPlayer,
} from '@/lib/soundtrack';
import '@/nyco-radio.css';
import { supabase } from '@/lib/supabase';
import { SITE } from '@/lib/growth';
import { ORICHARDS, ORICHARDS_PROFILE } from '@/lib/orichards';
import FeaturedArtistsSection, { FeaturedPlayer } from '@/components/FeaturedArtists';
import type { PlayingFeatured } from '@/lib/featuredArtists';

type Props = { playerId: string; isAdmin?: boolean; signedIn: boolean; onWalletUpdate?: () => void };
type Toast = { text: string; confetti?: boolean; n: number };

const YT_PLAYING = 1, YT_PAUSED = 2, YT_ENDED = 0;

/**
 * 🎧 Nycodizzyyy Radio: the album "Otouchdown Pending" played through real YouTube embeds
 * (youtube-nocookie.com) so every play helps the artist's real YouTube plays. Tracks unlock with
 * banked walking steps (1 per 1,000 steps). During an admin Listen party, finishing a full song
 * pays play sparks once per party (validated server-side).
 * Render once at the app root; it shows a docked mini-player that persists across screens.
 */
export default function NycoRadio({ playerId, isAdmin = false, signedIn, onWalletUpdate }: Props) {
  const ui = useRadioUi();
  const [progress, setProgress] = useState<Progress | null>(null);
  const [party, setParty] = useState<Party | null>(null);
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [mode, setMode] = useState<'bar' | 'bubble'>('bar');
  const [toast, setToast] = useState<Toast | null>(null);
  const [err, setErr] = useState('');
  const [pos, setPos] = useState({ t: 0, d: 0 });
  const [adminMsg, setAdminMsg] = useState('');
  const [adminBusy, setAdminBusy] = useState(false);
  const [sendPush, setSendPush] = useState(true);

  const hostRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayer | null>(null);
  const idxRef = useRef(0);
  const unlockedRef = useRef(1);
  const partyRef = useRef<Party | null>(null);
  const watched = useRef({ id: '', last: -1, secs: 0, startedFor: '' });
  const claimingRef = useRef(false);

  const unlocked = TRACKS.length; // whole album open to everyone (Odane, Nov 28)
  unlockedRef.current = unlocked;
  partyRef.current = party;
  idxRef.current = idx;
  const track = TRACKS[idx];

  const showToast = useCallback((text: string, confetti = false) => {
    setToast({ text, confetti, n: Date.now() });
  }, []);
  const [inviteMsg, setInviteMsg] = useState('');
  const [suno, setSuno] = useState<string | null>(null);
  const [sunoAll, setSunoAll] = useState(false);
  const [sunoMin, setSunoMin] = useState(false);
  const [feat, setFeat] = useState<PlayingFeatured | null>(null); // Artist Radio (featured artists)
  const inviteFriends = useCallback(async () => {
    let uid = '';
    try { const { data } = await supabase.auth.getSession(); uid = data.session?.user.id ?? ''; } catch { /* ignore */ }
    const url = `${SITE}/?${uid ? `ref=${uid}&` : ''}radio=1`;
    const text = partyRef.current && !partyRef.current.claimed
      ? `Nycodizzyyy listen party is live on Ozone Play! Pull up, vibe out and earn sparks with me.`
      : `Come listen to Nycodizzyyy's album "${ALBUM}" with me on Ozone Play and earn sparks.`;
    try { if (navigator.share) { await navigator.share({ title: 'Ozone Play: Cash Quest', text, url }); return; } } catch { return; }
    try { await navigator.clipboard.writeText(`${text} ${url}`); setInviteMsg('Link copied ✓'); window.setTimeout(() => setInviteMsg(''), 1800); } catch { /* ignore */ }
  }, []);
  useEffect(() => { if (!toast) return; const t = window.setTimeout(() => setToast(null), toast.confetti ? 5200 : 3800); return () => window.clearTimeout(t); }, [toast]);

  // ---------------------------------------------------------------- progress + party polling
  const refreshProgress = useCallback(async () => {
    const p = await fetchProgress();
    if (!p) return;
    setProgress(p);
    if (p.newly > 0 && unlockedRef.current < TRACKS.length) {
      const t = TRACKS[Math.min(p.unlocked, TRACKS.length) - 1];
      sfx.levelUp(); haptic([20, 40, 20, 40, 60]);
      showToast(p.newly > 1 ? `🔓 ${p.newly} new tracks unlocked! Latest: “${t.title}”` : `🔓 New track unlocked: “${t.title}”`, true);
    }
  }, [showToast]);
  const refreshParty = useCallback(async () => { setParty(await fetchParty()); }, []);

  useEffect(() => {
    if (!signedIn) return;
    refreshProgress(); refreshParty();
    const a = window.setInterval(refreshParty, 60_000);
    const b = window.setInterval(refreshProgress, 180_000);
    const onFocus = () => { refreshProgress(); refreshParty(); };
    window.addEventListener('focus', onFocus);
    try { if (new URLSearchParams(window.location.search).get('radio') === '1') setRadioUi({ open: true }); } catch { /* ignore */ }
    return () => { window.clearInterval(a); window.clearInterval(b); window.removeEventListener('focus', onFocus); };
  }, [signedIn, refreshProgress, refreshParty]);

  useEffect(() => { if (ui.open && signedIn) { refreshProgress(); refreshParty(); } }, [ui.open, signedIn, refreshProgress, refreshParty]);

  // AR buddies ask for the current state when they mount
  useEffect(() => {
    const ping = () => announceMusic(playing, track?.title);
    window.addEventListener('ozone-music-ping', ping);
    return () => window.removeEventListener('ozone-music-ping', ping);
  }, [playing, track]);
  useEffect(() => { announceMusic(playing, track?.title); }, [playing, track]);
  useEffect(() => () => { announceMusic(false); try { playerRef.current?.destroy(); } catch { /* ignore */ } }, []);

  // ---------------------------------------------------------------- listen-party claim
  const tryClaim = useCallback(async (videoId: string) => {
    const p = partyRef.current;
    if (!p || p.claimed || claimingRef.current) return;
    claimingRef.current = true;
    try {
      const r = await claimParty(p.id, videoId, playerId);
      if (r.claimed) {
        setParty({ ...p, claimed: true });
        sfx.claim(); haptic([10, 40, 10]);
        showToast(`🎧 +${r.sparks ?? p.reward} sparks — thanks for vibing at the listen party!`, true);
        onWalletUpdate?.();
      } else if (r.reason === 'too_fast') {
        showToast('Play a full song start to finish to earn party sparks.');
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not claim party sparks.');
    } finally { claimingRef.current = false; }
  }, [playerId, onWalletUpdate, showToast]);
  const tryClaimRef = useRef(tryClaim);
  tryClaimRef.current = tryClaim;

  // ---------------------------------------------------------------- YouTube player
  const nextUnlocked = (from: number) => {
    const max = Math.min(unlockedRef.current, TRACKS.length);
    return (from + 1) % max;
  };

  const onState = useCallback((e: { data: number }) => {
    const p = playerRef.current; if (!p) return;
    const cur = TRACKS[idxRef.current];
    if (e.data === YT_PLAYING) {
      setPlaying(true); setLoading(false);
      if (watched.current.id !== cur.id) watched.current = { id: cur.id, last: p.getCurrentTime() || 0, secs: 0, startedFor: '' };
      const party = partyRef.current;
      if (party && !party.claimed && watched.current.startedFor !== party.id + cur.id && (p.getCurrentTime() || 0) < 5) {
        watched.current.startedFor = party.id + cur.id;
        partySongStart(party.id, cur.id).catch(() => {});
      }
    } else if (e.data === YT_PAUSED) {
      setPlaying(false);
    } else if (e.data === YT_ENDED) {
      setPlaying(false);
      const dur = p.getDuration() || cur.seconds;
      if (watched.current.id === cur.id && watched.current.secs >= dur * 0.9) tryClaimRef.current(cur.id);
      const n = nextUnlocked(idxRef.current);
      setIdx(n); idxRef.current = n;
      watched.current = { id: '', last: -1, secs: 0, startedFor: '' };
      try { p.loadVideoById(TRACKS[n].id); } catch { /* ignore */ }
    }
  }, []);

  // watched-seconds counter (ignores seeks: only small forward steps count)
  useEffect(() => {
    if (!playing) return;
    const t = window.setInterval(() => {
      const p = playerRef.current; if (!p) return;
      const now = p.getCurrentTime() || 0; const w = watched.current;
      if (w.last >= 0) { const dt = now - w.last; if (dt > 0 && dt < 2.5) w.secs += dt; }
      w.last = now;
      setPos({ t: now, d: p.getDuration() || TRACKS[idxRef.current].seconds });
    }, 1000);
    return () => window.clearInterval(t);
  }, [playing]);

  const playIndex = async (i: number) => {
    if (i >= unlocked) { showToast(`🔒 Walk ${((i) * STEPS_PER_TRACK - (progress?.steps ?? 0)).toLocaleString()} more steps to unlock`); return; }
    setErr(''); setIdx(i); idxRef.current = i;
    setFeat(null);
    setRadioUi({ started: true });
    watched.current = { id: '', last: -1, secs: 0, startedFor: '' };
    const p = playerRef.current;
    if (p) { try { p.loadVideoById(TRACKS[i].id); p.playVideo(); } catch { /* ignore */ } return; }
    setLoading(true);
    try {
      const YT = await loadYouTubeApi();
      const host = hostRef.current; if (!host) return;
      host.innerHTML = '';
      const el = document.createElement('div'); host.appendChild(el);
      playerRef.current = new YT.Player(el, {
        host: 'https://www.youtube-nocookie.com',
        videoId: TRACKS[i].id,
        width: '100%', height: '100%',
        playerVars: { autoplay: 1, playsinline: 1, rel: 0, modestbranding: 1, origin: window.location.origin },
        events: {
          onReady: (ev: { target: YTPlayer }) => { try { ev.target.playVideo(); } catch { /* ignore */ } setLoading(false); },
          onStateChange: onState,
          onError: () => { setLoading(false); setErr('YouTube could not play this track here. Try “Watch on YouTube”.'); },
        },
      });
    } catch (e) {
      setLoading(false); setErr(e instanceof Error ? e.message : 'Could not load YouTube.');
    }
  };

  const toggle = () => {
    const p = playerRef.current;
    if (!p) { playIndex(idx); return; }
    if (playing) p.pauseVideo(); else { setFeat(null); p.playVideo(); }
  };
  const next = () => playIndex(nextUnlocked(idx));
  const prev = () => playIndex((idx - 1 + TRACKS.length) % TRACKS.length);
  const sunoStep = (d: number) => { const i = ORICHARDS.findIndex((t) => t.id === suno); const n = ORICHARDS[(i + d + ORICHARDS.length) % ORICHARDS.length]; if (n) setSuno(n.id); };

  const close = () => {
    try { playerRef.current?.pauseVideo(); } catch { /* ignore */ }
    setPlaying(false); setRadioUi({ started: false, open: false });
    try { playerRef.current?.destroy(); } catch { /* ignore */ }
    playerRef.current = null; if (hostRef.current) hostRef.current.innerHTML = '';
  };

  // ---------------------------------------------------------------- admin
  const adminStart = async () => {
    setAdminBusy(true); setAdminMsg('');
    try {
      const r = await startParty(30);
      await refreshParty();
      let msg = r.already ? 'A party is already live.' : 'Listen party is live for 30 min.';
      if (!r.already && sendPush) {
        try { const out = await pushParty(r.id); msg += ` Push sent to ${out.sent ?? 0} device${out.sent === 1 ? '' : 's'}.`; }
        catch (e) { msg += ` Push failed: ${e instanceof Error ? e.message : 'error'}`; }
      }
      setAdminMsg(msg);
    } catch (e) { setAdminMsg(e instanceof Error ? e.message : 'Could not start the party.'); }
    finally { setAdminBusy(false); }
  };
  const adminEnd = async () => {
    if (!party) return;
    setAdminBusy(true);
    try { await endParty(party.id); setParty(null); setAdminMsg('Party ended.'); }
    catch (e) { setAdminMsg(e instanceof Error ? e.message : 'Could not end it.'); }
    finally { setAdminBusy(false); }
  };

  if (!signedIn) return null;

  const minsLeft = party ? Math.max(0, Math.ceil((new Date(party.ends_at).getTime() - Date.now()) / 60000)) : 0;
  const steps = progress?.steps ?? 0;
  const nextAt = progress?.next_at ?? null;
  const prevAt = (unlocked - 1) * STEPS_PER_TRACK;
  const pct = nextAt ? Math.min(100, ((steps - prevAt) / (nextAt - prevAt)) * 100) : 100;
  const partyLive = !!party && !party.claimed;
  const frameMode = ui.open ? 'big' : mode;

  return (
    <>
      {/* Single persistent YouTube frame; CSS moves it between the panel and the dock. */}
      <div className={`nr-frame nr-frame-${frameMode} ${ui.started ? '' : 'nr-hidden'}`} aria-label={`${track.title} by ${ARTIST} on YouTube`}>
        <div ref={hostRef} className="nr-host" />
        {frameMode === 'bubble' && <button className="nr-bubble-hit" aria-label="Expand Nycodizzyyy Radio" onClick={() => setMode('bar')} />}
      </div>

      {ui.started && !ui.open && mode === 'bar' && (
        <div className={`nr-mini ${playing ? 'is-playing' : ''}`} role="region" aria-label="Nycodizzyyy Radio mini-player">
          <span className="nr-mini-slot" aria-hidden />
          <button className="nr-mini-info" onClick={() => setRadioUi({ open: true })}>
            <strong>{track.title}</strong>
            <small>{partyLive ? <><span className="nr-live-dot" /> Listen party · +{party!.reward} for a full song</> : `${ARTIST} · ${ALBUM}`}</small>
            <i className="nr-mini-bar" style={{ width: `${pos.d ? (pos.t / pos.d) * 100 : 0}%` }} />
          </button>
          <button className="nr-ctl" aria-label="Previous track" onClick={prev}><SkipBack size={17} /></button><button className="nr-ctl" aria-label={playing ? 'Pause' : 'Play'} onClick={toggle}>{loading ? <Loader2 size={18} className="spin" /> : playing ? <Pause size={18} /> : <Play size={18} />}</button>
          <button className="nr-ctl" aria-label="Next track" onClick={next} disabled={unlocked < 2}><SkipForward size={17} /></button>
          <button className="nr-ctl nr-ctl-sm" aria-label="Minimize player" onClick={() => setMode('bubble')}><Minimize2 size={14} /></button>
        </div>
      )}

      {ui.started && !ui.open && mode === 'bubble' && playing && <span className="nr-bubble-eq" aria-hidden><i /><i /><i /></span>}

      {!ui.started && !ui.open && partyLive && (
        <button className="nr-party-pill" onClick={() => setRadioUi({ open: true })}><span className="nr-live-dot" /> 🎧 Listen party live · +{party!.reward}</button>
      )}

      {suno && (() => {
        const min = sunoMin && !ui.open;
        const title = ORICHARDS.find((t) => t.id === suno)?.title || 'ORICHARD$';
        return (
          <div style={{ position: 'fixed', zIndex: 1000, background: '#140a17', border: '1px solid rgba(255,60,172,.45)', boxShadow: '0 10px 40px #000a', ...(min
            ? { right: 10, bottom: 'calc(env(safe-area-inset-bottom, 0px) + 84px)', borderRadius: 999, padding: '2px 4px', display: 'flex', alignItems: 'center' }
            : { left: '50%', transform: 'translateX(-50%)', bottom: ui.open ? 'auto' : 'calc(env(safe-area-inset-bottom, 0px) + 84px)', top: ui.open ? 'calc(env(safe-area-inset-top, 0px) + 8px)' : 'auto', width: 'min(380px, 94vw)', borderRadius: 14, padding: 6 }) }}>
            {min ? (
              <>
                <button aria-label="Expand Suno player" onClick={() => setSunoMin(false)} style={{ background: 'transparent', border: 0, color: 'inherit', padding: 6, display: 'grid', placeItems: 'center' }}><span style={{ fontSize: 16 }}>🎵</span></button>
                <button aria-label="Previous Suno song" onClick={() => sunoStep(-1)} style={{ background: 'transparent', border: 0, color: 'inherit', padding: 6, display: 'grid', placeItems: 'center' }}><SkipBack size={16} /></button>
                <button aria-label="Next Suno song" onClick={() => sunoStep(1)} style={{ background: 'transparent', border: 0, color: 'inherit', padding: 6, display: 'grid', placeItems: 'center' }}><SkipForward size={16} /></button>
              </>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: 2, fontSize: 12, padding: '0 4px 4px' }}>
                <b style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>🎵 {title}</b>
                <button aria-label="Previous Suno song" onClick={() => sunoStep(-1)} style={{ background: 'transparent', border: 0, color: 'inherit', padding: 6, display: 'grid', placeItems: 'center' }}><SkipBack size={18} /></button>
                <button aria-label="Next Suno song" onClick={() => sunoStep(1)} style={{ background: 'transparent', border: 0, color: 'inherit', padding: 6, display: 'grid', placeItems: 'center' }}><SkipForward size={18} /></button>
                {<button aria-label="Minimize Suno player" onClick={() => { setSunoMin(true); setRadioUi({ open: false }); }} style={{ background: 'transparent', border: 0, color: 'inherit', padding: 6, display: 'grid', placeItems: 'center' }}><Minimize2 size={16} /></button>}
                <button aria-label="Stop Suno song" onClick={() => { setSuno(null); setSunoMin(false); }} style={{ background: 'transparent', border: 0, color: 'inherit', padding: 6, display: 'grid', placeItems: 'center' }}><X size={16} /></button>
              </div>
            )}
            <iframe title="ORICHARD$ on Suno" src={`https://suno.com/embed/${suno}`} allow="autoplay; encrypted-media"
              style={min ? { position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none', border: 0, left: 0, top: 0 } : { width: '100%', height: 150, border: 0, borderRadius: 10, background: '#0b0f14', display: 'block' }} />
          </div>
        );
      })()}
      {feat && <FeaturedPlayer now={feat} sheetOpen={ui.open} onChange={setFeat} onMinimize={() => setRadioUi({ open: false })} />}
      {ui.open && (
        <div className="nr-backdrop" onClick={() => setRadioUi({ open: false })}>
          <div className="nr-sheet" role="dialog" aria-label="Nycodizzyyy Radio" onClick={(e) => e.stopPropagation()}>
            <div className="nr-head">
              <span className="nr-head-icon"><Radio size={18} /></span>
              <div><p className="eyebrow">NYCODIZZYYY RADIO</p><strong>{ALBUM}</strong></div>
              <button className="nr-x" aria-label={ui.started ? 'Shrink to mini-player' : 'Close'} onClick={() => setRadioUi({ open: false })}>{ui.started ? <ChevronUp size={18} style={{ transform: 'rotate(180deg)' }} /> : <X size={18} />}</button>
            </div>

            <div className="nr-video-slot">
              {!ui.started && (
                <button className="nr-cover" onClick={() => playIndex(idx)} aria-label={`Play ${track.title}`}>
                  <img src={thumb(track.id)} alt="" loading="lazy" />
                  <span className="nr-cover-play">{loading ? <Loader2 size={26} className="spin" /> : <Play size={26} />}</span>
                </button>
              )}
            </div>

            <div className="nr-body">
              <div className="nr-now">
                <div><strong>{track.n}. {track.title}</strong><small>{ARTIST} · {fmtTime(track.seconds)}</small></div>
                <div className="nr-now-ctl">
                  <button className="nr-ctl" aria-label="Previous track" onClick={prev}><SkipBack size={17} /></button><button className="nr-ctl" aria-label={playing ? 'Pause' : 'Play'} onClick={toggle}>{loading ? <Loader2 size={18} className="spin" /> : playing ? <Pause size={18} /> : <Play size={18} />}</button>
                  <button className="nr-ctl" aria-label="Next track" onClick={next} disabled={unlocked < 2}><SkipForward size={17} /></button>
                </div>
              </div>
              <a className="nr-yt" href={watchUrl(track.id)} target="_blank" rel="noopener noreferrer"><ExternalLink size={13} /> Watch on YouTube</a>
              {err && <p className="nr-err">{err}</p>}

              {party && (
                <div className={`nr-party ${party.claimed ? 'done' : ''}`}>
                  <span className="nr-live-dot" />
                  <div><strong>{party.claimed ? 'Party sparks claimed ✓' : `Listen party live · +${party.reward} sparks`}</strong>
                    <small>{party.claimed ? 'Keep vibing — thanks for supporting the music.' : `Play one full song start to finish · ${minsLeft} min left`}</small></div>
                </div>
              )}

              <FeaturedArtistsSection isAdmin={isAdmin} now={feat} onPlay={(a, i) => { try { playerRef.current?.pauseVideo?.(); } catch { /* ignore */ } setSuno(null); setFeat({ artist: a, index: i }); }} />
              <div className="nr-progress nr-suno">
                <div className="nr-progress-top"><Radio size={14} /><span><b>ORICHARD$ on Suno</b> · {ORICHARDS.length} songs</span><a className="nr-steps" href={ORICHARDS_PROFILE} target="_blank" rel="noopener noreferrer">Profile <ExternalLink size={11} /></a></div>
                <ul style={{ listStyle: 'none', padding: 0, margin: '8px 0 0', display: 'grid', gap: 6 }}>
                  {(sunoAll ? ORICHARDS : ORICHARDS.slice(0, 12)).map((t) => (
                    <li key={t.id}><button onClick={() => { try { playerRef.current?.pauseVideo?.(); } catch { /* ignore */ } setFeat(null); setSuno(t.id); }} style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', background: suno === t.id ? 'rgba(255,60,172,.16)' : 'rgba(255,255,255,.04)', border: '1px solid rgba(255,60,172,.25)', borderRadius: 10, padding: 6, color: 'inherit', textAlign: 'left' }}>
                      {t.img && <img src={t.img} alt="" loading="lazy" style={{ width: 38, height: 38, borderRadius: 8, objectFit: 'cover' }} />}
                      <span style={{ flex: 1, minWidth: 0 }}><strong style={{ display: 'block', fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.title}</strong><small style={{ opacity: .7 }}>{fmtTime(t.sec)}</small></span>
                      <Play size={15} />
                    </button></li>
                  ))}
                </ul>
                {ORICHARDS.length > 12 && <button className="nr-yt" style={{ width: '100%', marginTop: 8 }} onClick={() => setSunoAll((v) => !v)}>{sunoAll ? 'Show fewer' : `Show all ${ORICHARDS.length} songs`}</button>}
              </div>
              <div className="nr-progress nr-invite">
                <div className="nr-progress-top"><Sparkles size={14} /><span><b>Whole album open</b> · {TRACKS.length} tracks</span></div>
                <button className="nr-yt" style={{ width: '100%', marginTop: 8 }} onClick={inviteFriends}>{inviteMsg || (partyLive ? '🎉 Invite friends to the party' : '🎧 Invite friends to listen')}</button>
              </div>

              {isAdmin && (
                <div className={`nr-admin ${ui.admin ? 'focus' : ''}`}>
                  <strong>🎧 Listen party (admin)</strong>
                  <small>30 min · players who finish one full song earn {party?.reward ?? 20} play sparks, once per party.</small>
                  {!party && <label className="nr-check"><input type="checkbox" checked={sendPush} onChange={(e) => setSendPush(e.target.checked)} /> Send push “🎧 Listen party is live — vibe out and earn sparks”</label>}
                  <div className="nr-admin-row">
                    {!party ? <button className="primary-button" disabled={adminBusy} onClick={adminStart}>{adminBusy ? <Loader2 size={15} className="spin" /> : 'Start 30-min party'}</button>
                      : <button disabled={adminBusy} onClick={adminEnd}>End party ({minsLeft} min left)</button>}
                  </div>
                  {adminMsg && <small className="nr-admin-msg">{adminMsg}</small>}
                </div>
              )}

              <ol className="nr-list">
                {TRACKS.map((t, i) => {
                  const locked = i >= unlocked;
                  const active = i === idx && ui.started;
                  return (
                    <li key={t.id} className={`${locked ? 'locked' : ''} ${active ? 'active' : ''}`}>
                      <button onClick={() => playIndex(i)} aria-label={locked ? `${t.title}, locked` : `Play ${t.title}`}>
                        <span className="nr-art"><img src={thumb(t.id)} alt="" loading="lazy" />{locked && <span className="nr-lock"><Lock size={14} /></span>}{active && playing && <span className="nr-eq"><i /><i /><i /></span>}</span>
                        <span className="nr-t"><strong>{t.title}</strong><small>{locked ? `Unlocks at ${(i * STEPS_PER_TRACK).toLocaleString()} steps` : `${t.n} · ${fmtTime(t.seconds)}`}</small></span>
                      </button>
                      {!locked && <a className="nr-t-yt" href={watchUrl(t.id)} target="_blank" rel="noopener noreferrer" aria-label={`Watch ${t.title} on YouTube`}><ExternalLink size={14} /></a>}
                    </li>
                  );
                })}
              </ol>
              <div className="nr-foot">
                <a href={ALBUM_PLAYLIST} target="_blank" rel="noopener noreferrer"><Sparkles size={12} /> Full album on YouTube</a>
                {ui.started && <button onClick={close}>Stop radio</button>}
              </div>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <>
          {toast.confetti && <div className="nr-confetti"><Confetti density={120} /></div>}
          <div key={toast.n} className="checkout-toast nr-toast" onClick={() => setToast(null)}><span>{toast.text}</span></div>
        </>
      )}
    </>
  );
}
