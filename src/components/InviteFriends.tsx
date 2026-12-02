import { useEffect, useState } from 'react';
import { Check, Copy, Gift, Share2, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';

import { inviteLink as link0, inviteCode, track } from '@/lib/growth';

export function inviteLink(userId: string) { return link0(userId); }

export default function InviteFriends({ userId, onClose }: { userId: string; onClose: () => void }) {
  const link = inviteLink(userId);
  const [copied, setCopied] = useState(false);
  const [count, setCount] = useState<number | null>(null);
  const [leaders, setLeaders] = useState<{ name: string; count: number }[] | null>(null);
  useEffect(() => { fetch('/api/top-inviters').then((r) => r.json()).then((d) => setLeaders(d.leaders ?? [])).catch(() => setLeaders([])); }, []);

  useEffect(() => {
    supabase.rpc('my_referral_count').then(({ data }) => { if (typeof data === 'number') setCount(data); });
  }, []);

  const message = 'Come play Ozone Play: Cash Quest with me. Explore the city, earn sparks, and own plots on the Live Map.';

  const copy = async () => {
    try { await navigator.clipboard.writeText(link); }
    catch {
      const t = document.createElement('textarea'); t.value = link; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove();
    }
    setCopied(true); window.setTimeout(() => setCopied(false), 1800); track('invite_copy');
  };

  const share = async () => {
    track('invite_share');
    if (navigator.share) {
      try { await navigator.share({ title: 'Ozone Play: Cash Quest', text: message, url: link }); return; } catch { return; }
    }
    copy();
  };

  const sms = `sms:?&body=${encodeURIComponent(`${message} ${link}`)}`;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="store-modal" onClick={(e) => e.stopPropagation()} style={{ width: 'min(460px, 100%)' }}>
        <button className="modal-close" onClick={onClose} aria-label="Close"><X size={17} /></button>
        <p className="eyebrow">FIELD NETWORK / INVITE</p>
        <h2>Bring your crew.</h2>
        <p className="store-subtitle">Share your link. When a friend joins with it, you're auto-added as friends and they get <strong>+50 sparks</strong>. When they reach player level 2, you get <strong>$0.50 cash</strong> (50 cash sparks).</p>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '16px 0 12px', padding: '11px 13px', borderRadius: 13, border: '1px solid #34444a', background: '#0d1519' }}>
          <input readOnly value={link} onFocus={(e) => e.currentTarget.select()} style={{ flex: 1, minWidth: 0, background: 'transparent', border: 0, outline: 'none', color: '#e6eee9', fontSize: 12 }} />
          <button onClick={copy} aria-label="Copy link" style={{ padding: '7px 10px', borderRadius: 10, fontSize: 11, display: 'flex', alignItems: 'center', gap: 5 }}>{copied ? <><Check size={13} /> Copied</> : <><Copy size={13} /> Copy</>}</button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <button className="primary-button" onClick={share} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}><Share2 size={15} /> Share link</button>
          <a href={sms} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '10px 12px', borderRadius: 12, border: '1px solid #34444a', color: 'inherit', textDecoration: 'none', fontSize: 13 }}>Text it</a>
        </div>
        <p style={{ textAlign: 'center', margin: '12px 0 0', fontSize: 12, color: '#b9c6bf' }}>Your invite code: <b style={{ color: '#ffd23f', letterSpacing: '.08em' }}>{inviteCode(userId)}</b></p>
        <div style={{ marginTop: 14, padding: 12, borderRadius: 14, border: '1px solid #34444a', background: '#0d1519' }}>
          <p className="eyebrow" style={{ margin: 0 }}>🏆 TOP INVITERS THIS WEEK</p>
          <small style={{ color: '#84939a', fontSize: 11 }}>#1 each week wins the Rainbow Aura for their buddy.</small>
          {leaders === null ? <p style={{ fontSize: 12, color: '#84939a' }}>Loading…</p> : leaders.length === 0 ? <p style={{ fontSize: 12, color: '#84939a', margin: '8px 0 0' }}>No invites yet this week. Be the first!</p> : (
            <ol style={{ margin: '8px 0 0', paddingLeft: 20, fontSize: 13, display: 'grid', gap: 4 }}>{leaders.map((l, i) => <li key={i}><b>{l.name}</b> · {l.count} friend{l.count === 1 ? '' : 's'}</li>)}</ol>
          )}
        </div>
        <p style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#84939a', fontSize: 11, marginTop: 14 }}><Gift size={13} /> {count === null ? 'Invite cash counts toward your $10 cashout.' : `${count} friend${count === 1 ? '' : 's'} joined with your link. Invite cash counts toward your $10 cashout.`}</p>
      </div>
    </div>
  );
}
