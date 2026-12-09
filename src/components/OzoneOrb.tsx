// "Ask the Ozone Orb" — a just-for-fun yes/no fortune orb. Tap the glowing orb in
// Ozone's hand on the home hero card, ask a question, shake, get an answer.
// 100% client-side: no AI, no network, no sparks, no wallet, no database.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { sfx, haptic } from '@/lib/sfx';
import { prefersReducedMotion } from '@/lib/juice';
import '../ozone-orb.css';

type Kind = 'yes' | 'maybe' | 'no';
const ANSWERS: { text: string; kind: Kind }[] = [
  { text: 'Bet. 💯', kind: 'yes' },
  { text: 'Signs point to yes', kind: 'yes' },
  { text: 'Ozone says: absolutely', kind: 'yes' },
  { text: 'No doubt about it', kind: 'yes' },
  { text: 'You already know it', kind: 'yes' },
  { text: 'Yes. Stack it up', kind: 'yes' },
  { text: 'Lock it in 🔒', kind: 'yes' },
  { text: 'The block says yes', kind: 'yes' },
  { text: 'Most def', kind: 'yes' },
  { text: 'Looking real good', kind: 'yes' },
  { text: 'Ask again after a walk', kind: 'maybe' },
  { text: 'Cloudy… try again', kind: 'maybe' },
  { text: 'Can’t call it yet', kind: 'maybe' },
  { text: 'Focus up, ask again', kind: 'maybe' },
  { text: 'Not telling yet 👀', kind: 'maybe' },
  { text: 'Nah, not today', kind: 'no' },
  { text: 'Don’t count on it', kind: 'no' },
  { text: 'Ozone says: nope', kind: 'no' },
  { text: 'Hard pass', kind: 'no' },
  { text: 'Outlook kinda shaky', kind: 'no' },
];

const toAppRoot = (node: ReactNode) => createPortal(node, document.querySelector('main.app-shell') ?? document.body);

/** Tappable hotspot laid over the mascot image + the orb sheet it opens. */
export default function OzoneOrb() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="orb-hotspot" aria-label="Ask the Ozone Orb a yes or no question" onClick={() => { sfx.mascot('boop'); haptic(10); setOpen(true); }}>
        <span className="orb-hotspot-ring" aria-hidden="true" />
        <span className="orb-hotspot-hint" aria-hidden="true">Ask me ✨</span>
      </button>
      {open && toAppRoot(<OrbSheet onClose={() => setOpen(false)} />)}
    </>
  );
}

function OrbSheet({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('');
  const [phase, setPhase] = useState<'idle' | 'shaking' | 'answer'>('idle');
  const [answer, setAnswer] = useState<{ text: string; kind: Kind } | null>(null);
  const [nudge, setNudge] = useState('');
  const lastIdx = useRef(-1);
  const timer = useRef<number | undefined>(undefined);
  const phaseRef = useRef(phase); phaseRef.current = phase;
  const qRef = useRef(q); qRef.current = q;
  const [motionOk, setMotionOk] = useState(false);
  const calm = prefersReducedMotion();

  const ask = () => {
    if (phaseRef.current === 'shaking') return;
    const question = qRef.current.trim();
    setNudge(question ? '' : 'Tip: think of a yes or no question first… the orb answers anyway 😏');
    setPhase('shaking'); setAnswer(null);
    sfx.whoosh(); haptic([20, 40, 20, 40, 30]);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      let i = Math.floor(Math.random() * ANSWERS.length);
      if (i === lastIdx.current) i = (i + 1) % ANSWERS.length;
      lastIdx.current = i;
      const a = ANSWERS[i];
      setAnswer(a); setPhase('answer');
      if (a.kind === 'yes') sfx.claim(); else if (a.kind === 'no') sfx.mascot('squish'); else sfx.mascot('boop');
      haptic(15);
    }, calm ? 600 : 1500);
  };
  const askRef = useRef(ask); askRef.current = ask;

  // Close on Escape; clear timers.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); window.clearTimeout(timer.current); };
  }, [onClose]);

  // Shake-the-phone support (only while the sheet is open). iOS needs a permission tap.
  const needsPermission = typeof window !== 'undefined' && typeof (window as unknown as { DeviceMotionEvent?: { requestPermission?: unknown } }).DeviceMotionEvent?.requestPermission === 'function';
  useEffect(() => {
    if (typeof window === 'undefined' || !('DeviceMotionEvent' in window)) return;
    if (needsPermission && !motionOk) return;
    let last = 0;
    const onMotion = (e: DeviceMotionEvent) => {
      const a = e.accelerationIncludingGravity; if (!a) return;
      const mag = Math.abs(a.x ?? 0) + Math.abs(a.y ?? 0) + Math.abs(a.z ?? 0);
      const now = Date.now();
      if (mag > 38 && now - last > 2200) { last = now; askRef.current(); }
    };
    window.addEventListener('devicemotion', onMotion);
    return () => window.removeEventListener('devicemotion', onMotion);
  }, [needsPermission, motionOk]);
  const enableShake = async () => {
    try {
      const r = await (window as unknown as { DeviceMotionEvent: { requestPermission: () => Promise<string> } }).DeviceMotionEvent.requestPermission();
      setMotionOk(r === 'granted');
    } catch { /* user said no or unsupported — buttons still work */ }
  };

  return (
    <div className="orb-backdrop" role="dialog" aria-modal="true" aria-label="Ask the Ozone Orb" onClick={onClose}>
      <div className="orb-sheet" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="orb-close" aria-label="Close" onClick={onClose}>✕</button>
        <p className="eyebrow orb-eyebrow">OZONE ORB</p>
        <h2 className="orb-title">Ask the Ozone Orb</h2>
        <p className="orb-sub">Ask a yes or no question, then shake.</p>

        <button type="button" className={`orb-ball ${phase === 'shaking' ? (calm ? 'is-thinking-calm' : 'is-shaking') : ''} ${phase === 'answer' ? 'is-answer' : ''}`} aria-label="Shake the orb" onClick={ask}>
          <span className="orb-core" aria-hidden="true"><span className="orb-swirl" /></span>
          <span className="orb-shine" aria-hidden="true" />
          <span className="orb-window" aria-hidden={phase !== 'answer'}>
            <span className={`orb-tri ${answer ? `kind-${answer.kind}` : ''}`}>
              <span className="orb-answer" aria-live="polite">{phase === 'answer' && answer ? answer.text : phase === 'shaking' ? '' : '?'}</span>
            </span>
          </span>
        </button>

        <div className="orb-ask">
          <input className="orb-input" value={q} maxLength={120} placeholder="Ask a yes or no question…" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') ask(); }} aria-label="Your question" />
          <button type="button" className="primary-button orb-go" onClick={ask} disabled={phase === 'shaking'}>{phase === 'shaking' ? 'Shaking…' : phase === 'answer' ? 'Ask again' : 'Shake'}</button>
        </div>
        {nudge && phase !== 'idle' && <p className="orb-nudge">{nudge}</p>}
        {needsPermission && !motionOk && <button type="button" className="orb-motion" onClick={enableShake}>📳 Turn on shake-to-ask</button>}
        <p className="orb-foot">Just for fun — not real advice.</p>
      </div>
    </div>
  );
}
