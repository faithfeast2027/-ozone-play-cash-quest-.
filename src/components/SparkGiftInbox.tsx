import { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { claimGifts, type NewGift } from '@/lib/sparkGifts';

// Checks for new gifts when the app opens (and every few minutes), releases matured
// cash parts, and shows "🎁 Name sent you 25 sparks".
export default function SparkGiftInbox({ playerId, onWalletUpdate }: { playerId?: string | null; onWalletUpdate: () => void }) {
  const [queue, setQueue] = useState<NewGift[]>([]);
  const [released, setReleased] = useState(0);

  useEffect(() => {
    let alive = true;
    const run = () => claimGifts(playerId).then((r) => {
      if (!alive || !r) return;
      if (r.new_gifts.length) setQueue((q) => [...q, ...r.new_gifts]);
      if (r.released > 0) setReleased((x) => x + r.released);
      if (r.new_gifts.length || r.released > 0) onWalletUpdate();
    });
    const t0 = window.setTimeout(run, 1500);
    const iv = window.setInterval(() => { if (document.visibilityState === 'visible') run(); }, 180000);
    return () => { alive = false; window.clearTimeout(t0); window.clearInterval(iv); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playerId]);

  const g = queue[0];
  if (!g && released === 0) return null;
  const close = () => { if (g) setQueue((q) => q.slice(1)); else setReleased(0); };
  return (
    <div className="modal-backdrop" onClick={close} style={{ zIndex: 60 }}>
      <div className="store-modal gift-popup" onClick={(e) => e.stopPropagation()} style={{ width: 'min(360px, 100%)', boxSizing: 'border-box', textAlign: 'center' }}>
        {g ? (
          <>
            <div style={{ fontSize: 54, lineHeight: 1, margin: '6px 0 10px' }}>{g.emoji ?? '🎁'}</div>
            <h2 style={{ overflowWrap: 'anywhere' }}>{g.from} sent you {g.amount} sparks</h2>
            <p className="store-subtitle">
              {g.cash_part > 0
                ? (g.status === 'flagged'
                  ? `Play with them now. ${g.cash_part} of them can become cash-eligible after a quick check and 7 days.`
                  : `Play with them now. Keep ${g.cash_part} of them 7 days and they become cash-eligible.`)
                : 'They’re in your wallet. Go play!'}
            </p>
          </>
        ) : (
          <>
            <div style={{ fontSize: 46, margin: '6px 0 10px' }}>💸</div>
            <h2>{released} gifted sparks are now cash-eligible</h2>
            <p className="store-subtitle">They count toward your $10 cash out.</p>
          </>
        )}
        <button className="primary-button" onClick={close} style={{ width: '100%', justifyContent: 'center', display: 'flex', alignItems: 'center', gap: 6 }}><Sparkles size={16} /> {g && queue.length > 1 ? 'Next' : 'Nice!'}</button>
      </div>
    </div>
  );
}
