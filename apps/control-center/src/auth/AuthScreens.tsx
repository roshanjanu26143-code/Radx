import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { KeyRound, Lock, Mail, ShieldCheck, Smartphone, UserPlus } from 'lucide-react'
import { supabase, configured } from '../lib/supabase'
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

  if (!configured) return <Shell title="Not configured" subtitle="Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY for this deployment." icon={<Lock />}><span /></Shell>

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null); setNotice(null); setOk(null)
    try {
      if (mode === 'forgot') {
        const r = await api<{ message: string }>('auth.reset_request', { email }, { anonymous: true })
        setOk(r.message)
      } else {
        const r = await api<{ session: any }>('auth.login', { email, password }, { anonymous: true })
        const { error } = await supabase.auth.setSession({ access_token: r.session.access_token, refresh_token: r.session.refresh_token })
        if (error) throw new ApiError(401, 'session', error.message)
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
    try { await api('auth.bootstrap', { code: f.code, full_name: f.full_name, email: f.email, password: f.password }, { anonymous: true }); setDone(true) }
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

async function totpFactor() {
  const { data, error } = await supabase.auth.mfa.listFactors()
  if (error) throw error
  return data
}

export function MfaEnrollScreen() {
  const { refresh, signOut } = useAuth()
  const [enroll, setEnroll] = useState<{ id: string; qr: string; secret: string } | null>(null)
  const [code, setCode] = useState(''); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  useEffect(() => {
    (async () => {
      try {
        const f = await totpFactor()
        for (const x of f.all.filter((x) => x.status === 'unverified')) await supabase.auth.mfa.unenroll({ factorId: x.id })
        const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: `RADX Control Center ${new Date().toISOString().slice(0, 10)}` })
        if (error) throw error
        setEnroll({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret })
      } catch (e) { setErr(e instanceof Error ? e.message : 'Could not start MFA enrollment. Check that TOTP MFA is enabled for the Supabase project.') }
    })()
  }, [])
  const verify = async (e: FormEvent) => {
    e.preventDefault(); if (!enroll) return; setBusy(true); setErr(null)
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: enroll.id, code: code.trim() })
    setBusy(false)
    if (error) { setErr('That code did not match. Check the time on your phone and try again.'); return }
    await refresh()
  }
  return (
    <Shell title="Set up two-factor authentication" subtitle="MFA is mandatory for platform administrators. Scan the QR code with Google Authenticator, Microsoft Authenticator, 1Password or a similar app." icon={<Smartphone />}>
      <Err msg={err} />
      {enroll && <div className="mfa-qr"><img src={enroll.qr} alt="Authenticator QR code" width={180} height={180} /><code title="Manual entry key">{enroll.secret}</code></div>}
      <form onSubmit={verify} className="stack">
        <label className="field"><span>6-digit code</span><input inputMode="numeric" pattern="\d{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" /></label>
        <button className="btn btn-primary btn-block" disabled={busy || !enroll}>{busy ? 'Verifying…' : 'Verify and continue'}</button>
      </form>
      <div className="auth-links"><button className="link" onClick={() => signOut()}>Sign out</button></div>
    </Shell>
  )
}

export function MfaVerifyScreen() {
  const { refresh, signOut } = useAuth()
  const [code, setCode] = useState(''); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  const verify = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null)
    try {
      const f = await totpFactor()
      const factor = f.totp.find((x) => x.status === 'verified')
      if (!factor) throw new Error('No authenticator is enrolled.')
      const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code: code.trim() })
      if (error) throw new Error('That code did not match.')
      await refresh()
    } catch (e) { setErr(e instanceof Error ? e.message : 'Verification failed.') }
    finally { setBusy(false) }
  }
  return (
    <Shell title="Two-factor verification" subtitle="Enter the 6-digit code from your authenticator app." icon={<ShieldCheck />}>
      <Err msg={err} />
      <form onSubmit={verify} className="stack">
        <label className="field"><span>Code</span><input autoFocus inputMode="numeric" pattern="\d{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" /></label>
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Verifying…' : 'Verify'}</button>
      </form>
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

// Recovery link from email: the person proves email ownership (link) AND the authenticator (TOTP) before setting a password.
export function ResetPasswordScreen() {
  const [stage, setStage] = useState<'checking' | 'mfa' | 'password' | 'done' | 'invalid'>('checking')
  const [code, setCode] = useState(''); const [pw, setPw] = useState(''); const [confirm, setConfirm] = useState('')
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  useEffect(() => {
    (async () => {
      await new Promise((r) => setTimeout(r, 400))
      const { data } = await supabase.auth.getSession()
      if (!data.session) return setStage('invalid')
      const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
      setStage(aal?.nextLevel === 'aal2' && aal.currentLevel !== 'aal2' ? 'mfa' : 'password')
    })()
  }, [])
  const verify = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null)
    const f = await totpFactor().catch(() => null)
    const factor = f?.totp.find((x) => x.status === 'verified')
    const { error } = factor ? await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code: code.trim() }) : { error: new Error('No authenticator') }
    setBusy(false)
    if (error) return setErr('That code did not match.')
    setStage('password')
  }
  const save = async (e: FormEvent) => {
    e.preventDefault(); setErr(null)
    if (!strong(pw)) return setErr(PASSWORD_RULE)
    if (pw !== confirm) return setErr('Passwords do not match.')
    setBusy(true)
    const { error } = await supabase.auth.updateUser({ password: pw })
    setBusy(false)
    if (error) return setErr(error.message)
    await supabase.auth.signOut({ scope: 'global' })
    setStage('done')
  }
  if (stage === 'invalid') return <Shell title="Link expired" subtitle="This reset link is invalid or has expired. Request a new one from the sign-in page." icon={<Lock />}><a className="btn btn-primary btn-block" href="/">Back to sign in</a></Shell>
  if (stage === 'done') return <Shell title="Password updated" subtitle="All sessions were signed out. Sign in with your new password." icon={<ShieldCheck />}><a className="btn btn-primary btn-block" href="/">Sign in</a></Shell>
  if (stage === 'mfa') return (
    <Shell title="Verify your identity" subtitle="Enter the code from your authenticator app to continue the reset." icon={<ShieldCheck />}>
      <Err msg={err} />
      <form onSubmit={verify} className="stack"><label className="field"><span>Code</span><input inputMode="numeric" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value)} /></label>
        <button className="btn btn-primary btn-block" disabled={busy}>Verify</button></form>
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
