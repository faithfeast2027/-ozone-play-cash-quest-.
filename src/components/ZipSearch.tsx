import { useEffect, useRef, useState } from 'react';
import { Search, Loader2, X, Crosshair, Eye } from 'lucide-react';
import { isSearchable, lookupPlace, type MapPlace } from '@/lib/placeSearch';

// Flip to false to hide ZIP search on the Live Map instantly.
// Browsing only moves the camera: buying plots works anywhere (as before); anything that EARNS sparks still needs the real GPS fix.
export const ZIP_SEARCH_PUBLIC = true;

const panel: React.CSSProperties = { flexBasis: '100%', display: 'flex', alignItems: 'center', gap: 8, padding: 8, borderRadius: 14, background: '#10191ef2', border: '1px solid #34444a', boxSizing: 'border-box', maxWidth: 420 };
const mono = "600 11px 'DM Mono', monospace";

const MSG = {
  invalid: 'Type a 5-digit ZIP or a place name, like Kingston Jamaica.',
  notfound: 'We couldn’t find that place. Check the spelling or try a nearby city.',
  network: 'Couldn’t search right now. Check your connection and try again.',
  slowdown: 'One sec, then try again.',
} as const;

export function ZipSearchBox({ onFound, onClose }: { onFound: (p: MapPlace) => void; onClose: () => void }) {
  const [zip, setZip] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { inputRef.current?.focus(); }, []);

  const go = async () => {
    if (busy) return;
    if (!isSearchable(zip)) { setErr(MSG.invalid); return; }
    setBusy(true); setErr(null);
    const r = await lookupPlace(zip);
    setBusy(false);
    if (!r.ok) { setErr(MSG[r.reason]); return; }
    inputRef.current?.blur();
    try { const z = (r.place.zip || zip).trim(); if (/^\d{5}$/.test(z)) localStorage.setItem('ozone_last_zip', z); } catch { /* ignore */ }
    onFound(r.place);
  };

  return (
    <div style={{ flexBasis: '100%', display: 'grid', gap: 6 }}>
      <div style={panel} role="search">
        <Search size={15} color="#9badab" style={{ flexShrink: 0, marginLeft: 4 }} />
        <input
          ref={inputRef}
          value={zip}
          onChange={(e) => { setZip(e.target.value.slice(0, 80)); setErr(null); }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void go(); } if (e.key === 'Escape') onClose(); }}
          type="search"
          autoComplete="off"
          enterKeyHint="search"
          maxLength={80}
          placeholder="ZIP code or city"
          aria-label="ZIP code or city to explore"
          style={{ flex: 1, minWidth: 0, padding: '8px 6px', borderRadius: 10, background: '#0b1215', border: '1px solid #34444a', color: '#e8f3ea', fontSize: 16, letterSpacing: '.02em' }}
        />
        <button onClick={() => void go()} disabled={busy} aria-label="Go to place"
          style={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: 5, padding: '9px 12px', borderRadius: 10, background: '#b9f17b', color: '#132019', font: mono, border: 0 }}>
          {busy ? <Loader2 className="spin" size={14} /> : 'Go'}
        </button>
        <button onClick={onClose} aria-label="Close place search" style={{ flexShrink: 0, background: 'transparent', color: '#9badab', padding: 4, border: 0 }}><X size={16} /></button>
      </div>
      {err && <div role="alert" style={{ ...panel, padding: '8px 12px', color: '#efad93', fontSize: 12, background: '#2a1712f2', borderColor: '#efad9355' }}>{err}</div>}
    </div>
  );
}

export function ExploreBanner({ place, onBack }: { place: MapPlace; onBack: () => void }) {
  const where = place.detail;
  return (
    <div role="status" style={{ ...panel, padding: '8px 8px 8px 12px', borderColor: '#b07cff88', background: '#17122af2' }}>
      <Eye size={15} color="#d7b8ff" style={{ flexShrink: 0 }} />
      <div style={{ flex: 1, minWidth: 0, display: 'grid', gap: 1 }}>
        <b style={{ font: mono, letterSpacing: '.06em', color: '#d7b8ff', overflowWrap: 'anywhere', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>Exploring {place.label}{where ? ` · ${where}` : ''}</b>
        <small style={{ fontSize: 11, color: '#c9bfe6' }}>Buy plots anywhere · check-ins need you there</small>
        {!place.zip && <small style={{ fontSize: 9, color: '#8f86ad' }}>Search © OpenStreetMap · Photon</small>}
      </div>
      <button onClick={onBack} aria-label="Back to my location"
        style={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: 5, padding: '8px 10px', borderRadius: 10, background: '#b07cff', color: '#160b2b', font: mono, border: 0 }}>
        <Crosshair size={13} /> Back to me
      </button>
    </div>
  );
}
