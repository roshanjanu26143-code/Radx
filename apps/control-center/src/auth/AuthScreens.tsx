import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Eye, EyeOff, KeyRound, Mail } from 'lucide-react'
import { api, ApiError } from '../lib/api'
import { useAuth } from './AuthProvider'

const PASSWORD_RULE = 'At least 12 characters with upper and lower case letters, a number and a symbol.'
const strong = (p: string) => p.length >= 12 && p.length <= 72 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p) && /[^A-Za-z0-9]/.test(p)

function Shell({ title, subtitle, children, step }: { title: string; subtitle: string; children: ReactNode; step?: 1 | 2 }) {
  return (
    <div className="auth">
      <aside className="auth-side">
        <div className="auth-brand"><img src="/radx.svg" alt="" width={40} height={40} />RADX Control Center</div>
        <div>
          <h2>One place to run every RADX product.</h2>
          <ul><li><strong>Schools and plans</strong>, from the first trial to the yearly renewal</li><li><strong>Updates</strong> for the apps that parents and buses use</li><li><strong>Health and security</strong> of everything they run on</li></ul>
        </div>
        <p className="auth-foot">For RADX administrators only. Every sign-in and action is recorded.</p>
      </aside>
      <main className="auth-main">
        <div className="auth-card">
          {step && <div className="auth-steps" role="img" aria-label={`Step ${step} of 2`}><i className="on" /><i className={step === 2 ? 'on' : ''} /></div>}
          <h1>{title}</h1>
          <p className="muted">{subtitle}</p>
          {children}
        </div>
      </main>
    </div>
  )
}

/** A password field with a button to look at what was typed. */
function Password({ value, onChange, autoComplete, icon }: { value: string; onChange: (v: string) => void; autoComplete: string; icon?: boolean }) {
  const [seen, setSeen] = useState(false)
  return <div className="input-icon">{icon && <KeyRound size={17} aria-hidden />}<input type={seen ? 'text' : 'password'} style={icon ? { paddingRight: 46 } : { paddingLeft: 12, paddingRight: 46 }} autoComplete={autoComplete} required value={value} onChange={(e) => onChange(e.target.value)} />
    <button type="button" className="icon-btn" onClick={() => setSeen(!seen)} aria-label={seen ? 'Hide the password' : 'Show the password'} aria-pressed={seen}>{seen ? <EyeOff size={17} /> : <Eye size={17} />}</button></div>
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
    <Shell step={mode === 'login' ? 1 : undefined} title={mode === 'login' ? 'Sign in' : 'Reset password'}
      subtitle={mode === 'login' ? 'Use your RADX administrator account. School accounts cannot sign in here.' : 'A reset link is sent only to active administrator accounts. You will still need your authenticator app.'}>
      {notice && <div className="alert alert-info">{notice}</div>}
      <Err msg={err} />
      {ok && <div className="alert alert-success">{ok}</div>}
      <form onSubmit={submit} className="stack">
        <label className="field"><span>Email</span><div className="input-icon"><Mail size={17} aria-hidden /><input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></div></label>
        {mode === 'login' && <label className="field"><span>Password</span><Password icon autoComplete="current-password" value={password} onChange={setPassword} /></label>}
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
  if (done) return <Shell title="Super Owner created" subtitle="Sign in now. You will set up your authenticator app on first sign-in."><a className="btn btn-primary btn-block" href="/">Go to sign in</a></Shell>
  return (
    <Shell title="Create the Super Owner" subtitle="One-time setup with the code issued to the platform owner. Use a new email that is not an Acadamix school account.">
      <Err msg={err} />
      <form onSubmit={submit} className="stack">
        <label className="field"><span>Setup code</span><input required value={f.code} onChange={set('code')} autoComplete="off" /></label>
        <label className="field"><span>Full name</span><input required value={f.full_name} onChange={set('full_name')} /></label>
        <label className="field"><span>Email</span><input type="email" required value={f.email} onChange={set('email')} autoComplete="username" /></label>
        <label className="field"><span>Password</span><Password value={f.password} onChange={(v) => setF({ ...f, password: v })} autoComplete="new-password" /><small>{PASSWORD_RULE}</small></label>
        <label className="field"><span>Confirm password</span><Password value={f.confirm} onChange={(v) => setF({ ...f, confirm: v })} autoComplete="new-password" /></label>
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
    <Shell title="Set up two-factor authentication" subtitle="MFA is mandatory for platform administrators. Scan the QR code with Google Authenticator, Microsoft Authenticator, 1Password or a similar app.">
      <Err msg={err} />
      {enroll && <div className="mfa-qr"><img src={enroll.qr_code} alt="Authenticator QR code" width={180} height={180} /><code title="Manual entry key">{enroll.secret}</code></div>}
      <form onSubmit={verify} className="stack">
        <label className="field code-in"><span>6-digit code</span><input inputMode="numeric" pattern="\d{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" /></label>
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
        <label className="field code-in"><span>6-digit code</span><input autoFocus inputMode="numeric" pattern="\d{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" /></label>
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Verifying…' : label}</button>
      </form>
    </>
  )
}

export function MfaVerifyScreen() {
  const { refresh, signOut } = useAuth()
  return (
    <Shell step={2} title="Enter your code" subtitle="The 6-digit code is in your authenticator app.">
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
        <label className="field"><span>Current password</span><Password value={f.current} onChange={(v) => setF({ ...f, current: v })} autoComplete="current-password" /></label>
        <label className="field"><span>New password</span><Password value={f.next} onChange={(v) => setF({ ...f, next: v })} autoComplete="new-password" /><small>{PASSWORD_RULE}</small></label>
        <label className="field"><span>Confirm new password</span><Password value={f.confirm} onChange={(v) => setF({ ...f, confirm: v })} autoComplete="new-password" /></label>
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</button>
      </form>
    </>
  )
  if (embedded) return form
  return <Shell title="Choose a new password" subtitle="Your account uses a temporary password. Replace it before continuing.">{form}<div className="auth-links"><button className="link" onClick={() => signOut()}>Sign out</button></div></Shell>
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
  if (stage === 'invalid') return <Shell title="Link expired" subtitle="This reset link is invalid or has expired. Request a new one from the sign-in page."><a className="btn btn-primary btn-block" href="/">Back to sign in</a></Shell>
  if (stage === 'done') return <Shell title="Password updated" subtitle="All sessions were signed out. Sign in with your new password."><a className="btn btn-primary btn-block" href="/">Sign in</a></Shell>
  if (stage === 'mfa') return (
    <Shell title="Verify your identity" subtitle="Enter the code from your authenticator app to continue the reset.">
      <MfaCodeForm onDone={() => check().catch(() => setStage('invalid'))} />
    </Shell>)
  return (
    <Shell title="Set a new password" subtitle={stage === 'checking' ? 'Checking your link…' : PASSWORD_RULE}>
      <Err msg={err} />
      {stage === 'password' && <form onSubmit={save} className="stack">
        <label className="field"><span>New password</span><Password value={pw} onChange={setPw} autoComplete="new-password" /></label>
        <label className="field"><span>Confirm</span><Password value={confirm} onChange={setConfirm} autoComplete="new-password" /></label>
        <button className="btn btn-primary btn-block" disabled={busy}>Save password</button></form>}
    </Shell>)
}
