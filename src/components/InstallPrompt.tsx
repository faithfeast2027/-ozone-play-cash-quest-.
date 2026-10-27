// "Add to Home Screen" prompt: native prompt on Android/Chrome, short how-to on iPhone Safari.
import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { track } from '@/lib/growth';

const KEY = 'ozone_install_v1';
type BIP = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

export default function InstallPrompt() {
  const [evt, setEvt] = useState<BIP | null>(null);
  const [ios, setIos] = useState(false);
  const [show, setShow] = useState(false);
  useEffect(() => {
    const standalone = window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone;
    if (standalone) return;
    let st: { n?: number; until?: number } = {}; try { st = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { /* ignore */ }
    if (st.until && Date.now() < st.until) return;
    const visits = (st.n ?? 0) + 1; try { localStorage.setItem(KEY, JSON.stringify({ ...st, n: visits })); } catch { /* ignore */ }
    if (visits < 2) return; // ask on the second visit, not the first
    const onBip = (e: Event) => { e.preventDefault(); setEvt(e as BIP); setShow(true); };
    window.addEventListener('beforeinstallprompt', onBip);
    const ua = navigator.userAgent; const isIos = /iPhone|iPad|iPod/.test(ua) && /Safari/.test(ua) && !/CriOS|FxiOS/.test(ua);
    let t: number | undefined; if (isIos) { setIos(true); t = window.setTimeout(() => setShow(true), 4000); }
    return () => { window.removeEventListener('beforeinstallprompt', onBip); if (t) clearTimeout(t); };
  }, []);
  const dismiss = () => { setShow(false); try { const st = JSON.parse(localStorage.getItem(KEY) || '{}'); localStorage.setItem(KEY, JSON.stringify({ ...st, until: Date.now() + 7 * 86400000 })); } catch { /* ignore */ } track('install_dismiss'); };
  const install = async () => { if (!evt) return; track('install_prompt'); await evt.prompt(); const c = await evt.userChoice; track('install_' + c.outcome); setShow(false); };
  if (!show) return null;
  return (
    <div style={{ position: 'fixed', left: 12, right: 12, bottom: 'calc(78px + env(safe-area-inset-bottom))', zIndex: 60, padding: '12px 14px', borderRadius: 16, background: '#111a1f', border: '1px solid #b9f17b66', boxShadow: '0 12px 40px -12px #000', display: 'flex', alignItems: 'center', gap: 10, color: '#e6eee9' }}>
      <img src="/icon-192.png" alt="" style={{ width: 40, height: 40, borderRadius: 10 }} />
      <div style={{ flex: 1, fontSize: 13, lineHeight: 1.35 }}>
        <b>Get Ozone on your home screen</b><br />
        <small style={{ color: '#9fb0a8' }}>{ios ? 'Tap the Share button, then "Add to Home Screen".' : 'One tap to play anytime, full screen.'}</small>
      </div>
      {!ios && <button className="primary-button" onClick={install} style={{ padding: '8px 12px' }}>Install</button>}
      <button onClick={dismiss} aria-label="Close" style={{ background: 'transparent', border: 0, color: '#9fb0a8' }}><X size={18} /></button>
    </div>
  );
}
