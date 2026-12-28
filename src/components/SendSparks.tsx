import { useEffect, useMemo, useState } from 'react';
import { Gift, Loader2, Sparkles, X } from 'lucide-react';
import {
  GIFT_AMOUNTS, GIFT_EMOJIS, adminGifts, adminReview, giftHistory, loadTargets, sendGift, statusLabel,
  type AdminGift, type GiftRow, type GiftTarget, type GiftTargets,
} from '@/lib/sparkGifts';

type Props = { playerId?: string | null; isAdmin: boolean; sparkBalance: number; onClose: () => void; onSent: () => void };
type Tab = 'send' | 'history' | 'review';

const box: React.CSSProperties = { boxSizing: 'border-box', width: '100%' };
const chip = (on: boolean): React.CSSProperties => ({
  padding: '10px 0', borderRadius: 12, border: `1px solid ${on ? '#b9f17b' : '#34444a'}`, background: on ? '#1d2b14' : '#10181d',
  color: on ? '#b9f17b' : '#e6eee9', fontWeight: 700, fontSize: 15, cursor: 'pointer', minWidth: 0,
});
const row: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', borderRadius: 12, border: '1px solid #26343a', background: '#0d1519', minWidth: 0 };

export default function SendSparks({ playerId, isAdmin, sparkBalance, onClose, onSent }: Props) {
  const [tab, setTab] = useState<Tab>('send');
  const [data, setData] = useState<GiftTargets | null>(null);
  const [notReady, setNotReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [to, setTo] = useState<GiftTarget | null>(null);
  const [amount, setAmount] = useState<number>(25);
  const [emoji, setEmoji] = useState<string>('🎁');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [clientId, setClientId] = useState(() => crypto.randomUUID());
  const [history, setHistory] = useState<GiftRow[] | null>(null);
  const [review, setReview] = useState<AdminGift[] | null>(null);
  const [search, setSearch] = useState('');

  const refreshTargets = () => loadTargets().then((d) => { if (d === 'not_ready') setNotReady(true); else setData(d); }).catch((e) => setError(e.message));
  useEffect(() => { refreshTargets(); }, []);
  useEffect(() => {
    if (tab === 'history') giftHistory().then(setHistory).catch((e) => setError(e.message));
    if (tab === 'review' && isAdmin) adminGifts(true).then(setReview).catch((e) => setError(e.message));
  }, [tab, isAdmin]);

  const left = data ? Math.max(0, data.send_cap - data.sent_today) : 0;
  const list = useMemo(() => (data?.targets ?? []).filter((t) => t.username.toLowerCase().includes(search.trim().toLowerCase())), [data, search]);

  const doSend = async () => {
    if (!to) return;
    setBusy(true); setError(null);
    try {
      const r = await sendGift(to.id, amount, emoji, clientId, playerId);
      const cash = r.cash_part > 0
        ? (r.status === 'flagged' ? ` ${r.cash_part} of them can be cashed out after a quick review and a 7-day hold.` : ` ${r.cash_part} of them become cash-eligible for ${to.username} in 7 days.`)
        : ' They arrive as play sparks.';
      setDone(`${emoji} Sent ${r.amount} sparks to ${to.username}.${cash}`);
      setClientId(crypto.randomUUID());
      setConfirming(false);
      onSent();
      refreshTargets();
    } catch (e) {
      setError((e as Error).message);
      setConfirming(false);
    } finally { setBusy(false); }
  };

  const decide = async (id: string, approve: boolean) => {
    try { await adminReview(id, approve); setReview((v) => (v ?? []).filter((g) => g.id !== id)); } catch (e) { setError((e as Error).message); }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="store-modal send-sparks" onClick={(e) => e.stopPropagation()} style={{ width: 'min(460px, 100%)', boxSizing: 'border-box', maxHeight: '92vh', overflowY: 'auto', overflowX: 'hidden' }}>
        <button className="modal-close" onClick={onClose} aria-label="Close"><X size={17} /></button>
        <p className="eyebrow">FRIENDS / SEND SPARKS</p>
        <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Gift size={22} color="#b9f17b" /> Send sparks</h2>
        <div style={{ display: 'grid', gridTemplateColumns: isAdmin ? '1fr 1fr 1fr' : '1fr 1fr', gap: 6, margin: '10px 0 14px' }}>
          {(['send', 'history', ...(isAdmin ? ['review'] : [])] as Tab[]).map((t) => (
            <button key={t} onClick={() => { setTab(t); setError(null); }} style={chip(tab === t)}>{t === 'send' ? 'Send' : t === 'history' ? 'History' : 'Review'}</button>
          ))}
        </div>
        {error && <div className="checkout-error" style={{ marginBottom: 10 }}>{error}</div>}

        {tab === 'send' && (notReady ? <p className="store-subtitle">Send Sparks is almost ready. Check back soon.</p> : !data ? <Loader2 className="spin" /> : done ? (
          <div style={{ display: 'grid', gap: 12 }}>
            <div className="withdraw-success" style={{ fontSize: 15 }}>{done}</div>
            <button className="primary-button" onClick={() => { setDone(null); setTo(null); }}>Send another</button>
          </div>
        ) : !to ? (
          <div style={{ display: 'grid', gap: 8 }}>
            <p className="store-subtitle" style={{ margin: 0 }}>Pick a friend. You can send {left} more sparks today.</p>
            {data.targets.length > 6 && <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search friends" style={{ ...box, padding: '10px 12px', borderRadius: 12, border: '1px solid #34444a', background: '#10181d', color: '#e6eee9' }} />}
            {list.length === 0 && <p className="store-subtitle">No one to send to yet. Friends who add you back, crew mates and people you grow with show up here.</p>}
            {list.map((t) => (
              <button key={t.id} onClick={() => { setTo(t); setError(null); }} style={{ ...row, color: '#e6eee9', cursor: 'pointer', textAlign: 'left' }}>
                <span style={{ width: 34, height: 34, borderRadius: 17, background: '#1d2b14', display: 'grid', placeItems: 'center', fontWeight: 800, color: '#b9f17b', flexShrink: 0 }}>{t.username.slice(0, 1).toUpperCase()}</span>
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 700 }}>{t.username}</span>
                <span style={{ color: '#b9f17b', fontSize: 13, flexShrink: 0 }}>🎁 Send</span>
              </button>
            ))}
          </div>
        ) : !confirming ? (
          <div style={{ display: 'grid', gap: 12 }}>
            <div style={row}><span style={{ fontWeight: 700, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>To {to.username}</span><button onClick={() => setTo(null)} style={{ background: 'none', border: 0, color: '#9fb3ad', fontSize: 13 }}>Change</button></div>
            <strong>How many?</strong>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 6 }}>
              {GIFT_AMOUNTS.map((a) => <button key={a} disabled={a > left || a > sparkBalance} onClick={() => setAmount(a)} style={{ ...chip(amount === a), opacity: a > left || a > sparkBalance ? 0.35 : 1 }}>{a}</button>)}
            </div>
            <strong>Add a note</strong>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: 6 }}>
              {GIFT_EMOJIS.map((e) => <button key={e} onClick={() => setEmoji(e)} style={{ ...chip(emoji === e), fontSize: 20, padding: '6px 0' }} aria-label={`note ${e}`}>{e}</button>)}
            </div>
            <button className="primary-button" disabled={amount > left || amount > sparkBalance} onClick={() => setConfirming(true)}>Next</button>
            <small style={{ color: '#9fb3ad', lineHeight: 1.4 }}>Limits: 10–100 per gift, 100 a day. Earned (cash-eligible) sparks you send can be cashed out by your friend after 7 days. Bought and game sparks always arrive as play sparks.</small>
          </div>
        ) : (
          <div style={{ display: 'grid', gap: 12 }}>
            <div style={{ ...row, flexDirection: 'column', alignItems: 'center', padding: 18 }}>
              <span style={{ fontSize: 40 }}>{emoji}</span>
              <strong style={{ fontSize: 20, display: 'flex', alignItems: 'center', gap: 6 }}><Sparkles size={18} color="#b9f17b" /> {amount} sparks</strong>
              <span style={{ color: '#9fb3ad', textAlign: 'center', overflowWrap: 'anywhere' }}>to {to.username}. This comes out of your wallet and can’t be undone.</span>
            </div>
            <button className="primary-button" onClick={doSend} disabled={busy}>{busy ? <Loader2 className="spin" size={15} /> : `Send ${amount} sparks`}</button>
            <button onClick={() => setConfirming(false)} disabled={busy} style={{ background: 'none', border: '1px solid #34444a', borderRadius: 12, padding: 10, color: '#e6eee9' }}>Back</button>
          </div>
        ))}

        {tab === 'history' && (!history ? <Loader2 className="spin" /> : history.length === 0 ? <p className="store-subtitle">No gifts yet.</p> : (
          <div style={{ display: 'grid', gap: 6 }}>
            {history.map((h) => (
              <div key={h.id} style={row}>
                <span style={{ fontSize: 20 }}>{h.emoji ?? '🎁'}</span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <strong style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{h.direction === 'sent' ? `To ${h.other}` : `From ${h.other}`}</strong>
                  <small style={{ color: '#9fb3ad' }}>{new Date(h.created_at).toLocaleDateString()} · {statusLabel(h)}</small>
                </span>
                <strong style={{ color: h.direction === 'sent' ? '#efad93' : '#b9f17b', flexShrink: 0 }}>{h.direction === 'sent' ? '−' : '+'}{h.amount}</strong>
              </div>
            ))}
          </div>
        ))}

        {tab === 'review' && isAdmin && (!review ? <Loader2 className="spin" /> : review.length === 0 ? <p className="store-subtitle">No flagged gifts. Flagged = cash part waits for you (same phone or network, new accounts, many senders to one player).</p> : (
          <div style={{ display: 'grid', gap: 8 }}>
            {review.map((g) => (
              <div key={g.id} style={{ ...row, flexDirection: 'column', alignItems: 'stretch' }}>
                <strong style={{ overflowWrap: 'anywhere' }}>{g.sender_name} → {g.receiver_name}: {g.amount} ({g.cash_part} cash)</strong>
                <small style={{ color: '#efad93' }}>{g.flag_reasons.join(', ').replace(/_/g, ' ')}</small>
                <small style={{ color: '#9fb3ad' }}>{new Date(g.created_at).toLocaleString()} · joined {new Date(g.sender_joined).toLocaleDateString()} / {new Date(g.receiver_joined).toLocaleDateString()}</small>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                  <button className="primary-button" onClick={() => decide(g.id, true)}>Approve cash</button>
                  <button onClick={() => decide(g.id, false)} style={{ border: '1px solid #34444a', borderRadius: 12, background: '#10181d', color: '#e6eee9' }}>Keep as play</button>
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
