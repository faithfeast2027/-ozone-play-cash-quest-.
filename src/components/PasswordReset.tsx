import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { supabase } from '../lib/supabase';

export function ForgotPassword({ initialEmail, onBack }: { initialEmail: string; onBack: () => void }) {
  const [email, setEmail] = useState(initialEmail);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr('');
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${window.location.origin}/?reset=1` });
    setBusy(false);
    if (error && /rate|seconds/i.test(error.message)) setErr('Too many tries. Wait a minute, then try again.');
    else setSent(true);
  };
  return (
    <>
      <h1>Reset your password</h1>
      {sent ? (
        <p className="auth-copy">If <b>{email}</b> has an Ozone Play account, a reset link is on its way. Open it on this phone. Check your spam folder too.</p>
      ) : (
        <>
          <p className="auth-copy">Enter the email you signed up with and we'll send you a link to make a new password.</p>
          <form onSubmit={submit}>
            <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" /></label>
            {err && <p className="auth-error">{err}</p>}
            <button className="primary-button full" type="submit" disabled={busy}>{busy ? <Loader2 className="spin" size={16} /> : 'Send reset link'}</button>
          </form>
        </>
      )}
      <button className="auth-switch" onClick={onBack}>← Back to sign in</button>
    </>
  );
}

export function NewPassword({ theme, onDone }: { theme: string; onDone: () => void }) {
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pw !== pw2) { setErr("Those passwords don't match."); return; }
    setBusy(true); setErr('');
    const { error } = await supabase.auth.updateUser({ password: pw });
    setBusy(false);
    if (error) setErr(/same|different/i.test(error.message) ? 'Pick a password different from your old one.' : 'That link may have expired. Request a new reset link.');
    else setOk(true);
  };
  return (
    <main className={`auth-shell theme-${theme}`}><div className="auth-card">
      <p className="eyebrow">OZONE PLAY / FIELD ACCESS</p>
      <h1>{ok ? 'Password updated!' : 'Make a new password'}</h1>
      {ok ? (
        <button className="primary-button full" onClick={onDone}>Enter Ozone Play</button>
      ) : (
        <form onSubmit={submit}>
          <label>New password<input type="password" value={pw} onChange={(e) => setPw(e.target.value)} required minLength={6} autoComplete="new-password" /></label>
          <label>Type it again<input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} required minLength={6} autoComplete="new-password" /></label>
          {err && <p className="auth-error">{err}</p>}
          <button className="primary-button full" type="submit" disabled={busy}>{busy ? <Loader2 className="spin" size={16} /> : 'Save password'}</button>
        </form>
      )}
    </div></main>
  );
}
