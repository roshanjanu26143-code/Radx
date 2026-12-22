import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { KeyRound, Lock, Mail, ShieldCheck, Smartphone, UserPlus } from 'lucide-react'
import { api, ApiError } from '../lib/api'
import { useAuth } from './AuthProvider'

const PASSWORD_RULE = 'At least 12 characters with upper and lower case letters, a number and a symbol.'
const strong = (p: string) => p.length >= 12 && p.length <= 72 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p) && /[^A-Za-z0-9]/.test(p)

function Shell({ title, subtitle, children, icon }: { title: string; subtitle: string; children: ReactNode; icon: ReactNode }) {
  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <div className="auth-brand"><img src="/radx.svg" alt="" width={28} height={28} /><div><strong>RADX Control Center</strong><span>Platform administration</span></div></div>
        <div className="auth-icon">{icon}</div>
        <h1>{title}</h1>
        <p className="muted">{subtitle}</p>
        {children}
      </div>
      <p className="auth-foot">Restricted system. Every sign-in and action is recorded.</p>
    </div>
  )
}

function Err({ msg }: { msg: string | null }) { return msg ? <div className="alert alert-error" role="alert">{msg}</div> : null }

export function LoginScreen() {
  const { notice, setNotice, refresh } = useAuth()
  const [mode, setMode] = useState<'login' | 'forgot'>('login')
  const [email, setEmail] = useState(''); const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null); const [ok, setOk] = useState<string | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null); setNotice(null); setOk(null)
    try {
      if (mode === 'forgot') {
        const r = await api<{ message: string }>('auth.reset_request', { email })
        setOk(r.message)
      } else {
        await api('auth.login', { email, password }) // the server stores the session in HttpOnly cookies
        setPassword('')
        await refresh()
      }
    } catch (e) { setErr(e instanceof ApiError ? e.message : 'Sign-in failed.') }
    finally { setBusy(false) }
  }
  return (
    <Shell title={mode === 'login' ? 'Administrator sign in' : 'Reset password'} icon={<Lock />}
      subtitle={mode === 'login' ? 'Use your RADX administrator account. School accounts cannot sign in here.' : 'A reset link is sent only to active administrator accounts. You will still need your authenticator app.'}>
      {notice && <div className="alert alert-info">{notice}</div>}
      <Err msg={err} />
      {ok && <div className="alert alert-success">{ok}</div>}
      <form onSubmit={submit} className="stack">
        <label className="field"><span>Email</span><div className="input-icon"><Mail size={16} /><input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></div></label>
        {mode === 'login' && <label className="field"><span>Password</span><div className="input-icon"><KeyRound size={16} /><input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></div></label>}
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Continue' : 'Send reset link'}</button>
      </form>
      <div className="auth-links">
        <button className="link" onClick={() => { setMode(mode === 'login' ? 'forgot' : 'login'); setErr(null); setOk(null) }}>{mode === 'login' ? 'Forgot password?' : 'Back to sign in'}</button>
        <a className="link" href="/setup">First-time setup</a>
      </div>
    </Shell>
  )
}

export function SetupScreen() {
  const [f, setF] = useState({ code: '', full_name: '', email: '', password: '', confirm: '' })
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null); const [done, setDone] = useState(false)
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr(null)
    if (!strong(f.password)) return setErr(PASSWORD_RULE)
    if (f.password !== f.confirm) return setErr('Passwords do not match.')
    setBusy(true)
    try { await api('auth.bootstrap', { code: f.code, full_name: f.full_name, email: f.email, password: f.password }); setDone(true) }
    catch (e) { setErr(e instanceof ApiError ? e.message : 'Setup failed.') }
    finally { setBusy(false) }
  }
  if (done) return <Shell title="Super Owner created" subtitle="Sign in now. You will set up your authenticator app on first sign-in." icon={<ShieldCheck />}><a className="btn btn-primary btn-block" href="/">Go to sign in</a></Shell>
  return (
    <Shell title="Create the Super Owner" subtitle="One-time setup with the code issued to the platform owner. Use a new email that is not an Acadamix school account." icon={<UserPlus />}>
      <Err msg={err} />
      <form onSubmit={submit} className="stack">
        <label className="field"><span>Setup code</span><input required value={f.code} onChange={set('code')} autoComplete="off" /></label>
        <label className="field"><span>Full name</span><input required value={f.full_name} onChange={set('full_name')} /></label>
        <label className="field"><span>Email</span><input type="email" required value={f.email} onChange={set('email')} autoComplete="username" /></label>
        <label className="field"><span>Password</span><input type="password" required value={f.password} onChange={set('password')} autoComplete="new-password" /><small>{PASSWORD_RULE}</small></label>
        <label className="field"><span>Confirm password</span><input type="password" required value={f.confirm} onChange={set('confirm')} autoComplete="new-password" /></label>
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Creating…' : 'Create Super Owner'}</button>
      </form>
      <div className="auth-links"><a className="link" href="/">Back to sign in</a></div>
    </Shell>
  )
}

export function MfaEnrollScreen() {
  const { refresh, signOut } = useAuth()
  const [enroll, setEnroll] = useState<{ factor_id: string; qr_code: string; secret: string } | null>(null)
  const [code, setCode] = useState(''); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  useEffect(() => {
    api<{ factor_id: string; qr_code: string; secret: string }>('auth.mfa_enroll')
      .then(setEnroll)
      .catch((e) => setErr(e instanceof ApiError ? e.message : 'Could not start MFA enrollment.'))
  }, [])
  const verify = async (e: FormEvent) => {
    e.preventDefault(); if (!enroll) return; setBusy(true); setErr(null)
    try { await api('auth.mfa_verify', { factor_id: enroll.factor_id, code: code.trim() }); await refresh() }
    catch (e) { setErr(e instanceof ApiError ? e.message : 'Verification failed.') }
    finally { setBusy(false) }
  }
  return (
    <Shell title="Set up two-factor authentication" subtitle="MFA is mandatory for platform administrators. Scan the QR code with Google Authenticator, Microsoft Authenticator, 1Password or a similar app." icon={<Smartphone />}>
      <Err msg={err} />
      {enroll && <div className="mfa-qr"><img src={enroll.qr_code} alt="Authenticator QR code" width={180} height={180} /><code title="Manual entry key">{enroll.secret}</code></div>}
      <form onSubmit={verify} className="stack">
        <label className="field"><span>6-digit code</span><input inputMode="numeric" pattern="\d{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" /></label>
        <button className="btn btn-primary btn-block" disabled={busy || !enroll}>{busy ? 'Verifying…' : 'Verify and continue'}</button>
      </form>
      <div className="auth-links"><button className="link" onClick={() => signOut()}>Sign out</button></div>
    </Shell>
  )
}

function MfaCodeForm({ onDone, label = 'Verify' }: { onDone: () => void | Promise<void>; label?: string }) {
  const [code, setCode] = useState(''); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  const verify = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null)
    try { await api('auth.mfa_verify', { code: code.trim() }); setCode(''); await onDone() }
    catch (e) { setErr(e instanceof ApiError ? e.message : 'Verification failed.') }
    finally { setBusy(false) }
  }
  return (
    <>
      <Err msg={err} />
      <form onSubmit={verify} className="stack">
        <label className="field"><span>Code</span><input autoFocus inputMode="numeric" pattern="\d{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" /></label>
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Verifying…' : label}</button>
      </form>
    </>
  )
}

export function MfaVerifyScreen() {
  const { refresh, signOut } = useAuth()
  return (
    <Shell title="Two-factor verification" subtitle="Enter the 6-digit code from your authenticator app." icon={<ShieldCheck />}>
      <MfaCodeForm onDone={refresh} />
      <div className="auth-links"><button className="link" onClick={() => signOut()}>Use a different account</button></div>
    </Shell>
  )
}

export function ChangePasswordScreen({ embedded = false, onDone }: { embedded?: boolean; onDone?: () => void }) {
  const { refresh, signOut } = useAuth()
  const [f, setF] = useState({ current: '', next: '', confirm: '' })
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [ok, setOk] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr(null)
    if (!strong(f.next)) return setErr(PASSWORD_RULE)
    if (f.next !== f.confirm) return setErr('Passwords do not match.')
    setBusy(true)
    try { await api('auth.change_password', { current_password: f.current, new_password: f.next }); setOk(true); setF({ current: '', next: '', confirm: '' }); onDone?.(); if (!embedded) await refresh() }
    catch (e) { setErr(e instanceof ApiError ? e.message : 'Could not change the password.') }
    finally { setBusy(false) }
  }
  const form = (
    <>
      <Err msg={err} />
      {ok && embedded && <div className="alert alert-success">Password changed.</div>}
      <form onSubmit={submit} className="stack">
        <label className="field"><span>Current password</span><input type="password" required value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} autoComplete="current-password" /></label>
        <label className="field"><span>New password</span><input type="password" required value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} autoComplete="new-password" /><small>{PASSWORD_RULE}</small></label>
        <label className="field"><span>Confirm new password</span><input type="password" required value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} autoComplete="new-password" /></label>
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</button>
      </form>
    </>
  )
  if (embedded) return form
  return <Shell title="Choose a new password" subtitle="Your account uses a temporary password. Replace it before continuing." icon={<KeyRound />}>{form}<div className="auth-links"><button className="link" onClick={() => signOut()}>Sign out</button></div></Shell>
}

// Recovery link from email: the person proves email ownership (link) AND the authenticator (TOTP) before setting a
// password. The one-time tokens in the link are handed straight to the server, which keeps them in HttpOnly cookies,
// and are wiped from the address bar.
export function ResetPasswordScreen() {
  const [stage, setStage] = useState<'checking' | 'mfa' | 'password' | 'done' | 'invalid'>('checking')
  const [pw, setPw] = useState(''); const [confirm, setConfirm] = useState('')
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  const check = async () => {
    const g = await api<{ aal: string; recovery?: boolean }>('session.info')
    if (!g.recovery) throw new Error('not a recovery session')
    setStage(g.aal === 'aal2' ? 'password' : 'mfa')
  }
  useEffect(() => {
    (async () => {
      const h = new URLSearchParams(window.location.hash.slice(1))
      window.history.replaceState(null, '', '/reset-password')
      try {
        if (h.get('access_token') && h.get('refresh_token')) {
          await api('auth.recovery_session', { access_token: h.get('access_token'), refresh_token: h.get('refresh_token') })
        }
        await check()
      } catch { setStage('invalid') }
    })()
  }, [])
  const save = async (e: FormEvent) => {
    e.preventDefault(); setErr(null)
    if (!strong(pw)) return setErr(PASSWORD_RULE)
    if (pw !== confirm) return setErr('Passwords do not match.')
    setBusy(true)
    try { await api('auth.reset_complete', { new_password: pw }); setStage('done') }
    catch (e) { setErr(e instanceof ApiError ? e.message : 'Could not save the password.') }
    finally { setBusy(false) }
  }
  if (stage === 'invalid') return <Shell title="Link expired" subtitle="This reset link is invalid or has expired. Request a new one from the sign-in page." icon={<Lock />}><a className="btn btn-primary btn-block" href="/">Back to sign in</a></Shell>
  if (stage === 'done') return <Shell title="Password updated" subtitle="All sessions were signed out. Sign in with your new password." icon={<ShieldCheck />}><a className="btn btn-primary btn-block" href="/">Sign in</a></Shell>
  if (stage === 'mfa') return (
    <Shell title="Verify your identity" subtitle="Enter the code from your authenticator app to continue the reset." icon={<ShieldCheck />}>
      <MfaCodeForm onDone={() => check().catch(() => setStage('invalid'))} />
    </Shell>)
  return (
    <Shell title="Set a new password" subtitle={stage === 'checking' ? 'Checking your link…' : PASSWORD_RULE} icon={<KeyRound />}>
      <Err msg={err} />
      {stage === 'password' && <form onSubmit={save} className="stack">
        <label className="field"><span>New password</span><input type="password" required value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" /></label>
        <label className="field"><span>Confirm</span><input type="password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" /></label>
        <button className="btn btn-primary btn-block" disabled={busy}>Save password</button></form>}
    </Shell>)
}
