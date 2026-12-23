import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Camera, Check, ChevronRight, Eye, EyeOff, LogOut, QrCode, Search, ShieldCheck, Sun, Moon, Users, Wifi, WifiOff } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { extractQrToken, localDate, sessionLabel, SESSION_ORDER, suggestSession, type SessionCode } from './sessions'
import TeacherSafety, { endTeacherSafety, startTeacherSafety } from './TeacherSafety'
import './teacher-attendance.css'

type QrInfo = { school_id: string; school_name: string; standard_name: string; sections: string[]; sessions: SessionCode[]; academic_year: string }
type Teacher = { person_id: string; full_name: string }
type Submitted = { session_code: string; section_name: string; submitted_at: string }
type Student = { person_id: string; full_name: string; roll_number: string }
type Step = 'scan' | 'signin' | 'choose' | 'register' | 'done'
type Mark = 'PRESENT' | 'ABSENT'

const SESSION_HINT: Record<SessionCode, string> = {
  SPECIAL_MORNING: 'Before regular classes',
  MORNING: 'First half of the day',
  AFTERNOON: 'Second half of the day',
  SPECIAL_EVENING: 'After regular classes',
}

/** Call the qr-attendance function and surface its own error text, even on non-2xx replies. */
async function callAttendance<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('qr-attendance', { body })
  if (error) {
    let message = error.message
    const context = (error as { context?: Response }).context
    if (context && typeof context.json === 'function') {
      try { const parsed = await context.json(); if (parsed?.error) message = parsed.error } catch { /* keep default */ }
    }
    throw new Error(message || 'Attendance request failed.')
  }
  if (data?.error) throw new Error(data.error)
  return data as T
}

export default function TeacherAttendancePortal({ initialToken = '' }: { initialToken?: string }) {
  const [step, setStep] = useState<Step>(initialToken ? 'signin' : 'scan')
  const [token, setToken] = useState(extractQrToken(initialToken))
  const [tokenInput, setTokenInput] = useState('')
  const [info, setInfo] = useState<QrInfo | null>(null)
  const [resolving, setResolving] = useState(!!initialToken)
  const [teacherId, setTeacherId] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [teacher, setTeacher] = useState<Teacher | null>(null)
  const [sections, setSections] = useState<string[]>([])
  const [sessions, setSessions] = useState<SessionCode[]>(['MORNING', 'AFTERNOON'])
  const [submitted, setSubmitted] = useState<Submitted[]>([])
  const [section, setSection] = useState('')
  const [session, setSession] = useState<SessionCode>('MORNING')
  const [students, setStudents] = useState<Student[]>([])
  const [marks, setMarks] = useState<Record<string, Mark>>({})
  const [query, setQuery] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [online, setOnline] = useState(navigator.onLine)
  const [cameraOn, setCameraOn] = useState(false)
  const [cameraError, setCameraError] = useState('')
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light')
  const videoRef = useRef<HTMLVideoElement>(null)
  const date = localDate()

  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('radx-theme', theme) }, [theme])
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])

  // Resolve the classroom QR whenever we get a token.
  useEffect(() => {
    if (!token) return
    let live = true
    setResolving(true); setError('')
    callAttendance<QrInfo>({ action: 'resolve_qr', qr_token: token })
      .then(data => { if (!live) return; setInfo(data); setSessions(data.sessions?.length ? data.sessions : ['MORNING', 'AFTERNOON']); setStep('signin') })
      .catch(e => { if (!live) return; setInfo(null); setStep('scan'); setError(e instanceof Error ? e.message : 'This QR code could not be validated.') })
      .finally(() => { if (live) setResolving(false) })
    return () => { live = false }
  }, [token])

  // Camera QR scanning (BarcodeDetector where the browser has it).
  useEffect(() => {
    if (!cameraOn || !videoRef.current) return
    let active = true
    let stream: MediaStream | null = null
    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
        if (!active) { stream.getTracks().forEach(t => t.stop()); return }
        videoRef.current!.srcObject = stream
        await videoRef.current!.play()
        const Detector = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => { detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> } }).BarcodeDetector
        if (!Detector) { setCameraError('This browser cannot read QR codes in the page. Use your phone camera app to scan the classroom QR, or paste the link below.'); return }
        const detector = new Detector({ formats: ['qr_code'] })
        const scan = async () => {
          if (!active || !videoRef.current) return
          try {
            const codes = await detector.detect(videoRef.current)
            const found = codes[0]?.rawValue ? extractQrToken(codes[0].rawValue) : ''
            if (found) { setCameraOn(false); setToken(found); return }
          } catch { /* keep scanning */ }
          if (active) requestAnimationFrame(scan)
        }
        requestAnimationFrame(scan)
      } catch { setCameraError('Camera permission was not given. Paste the classroom link instead.') }
    }
    void start()
    return () => { active = false; stream?.getTracks().forEach(t => t.stop()) }
  }, [cameraOn])

  const doneKeys = useMemo(() => new Set(submitted.map(s => s.section_name + '|' + s.session_code)), [submitted])
  const isDone = (sec: string, code: string) => doneKeys.has(sec + '|' + code)
  const present = students.filter(s => (marks[s.person_id] || 'PRESENT') === 'PRESENT').length
  const absent = students.length - present
  const visibleStudents = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? students.filter(s => s.full_name.toLowerCase().includes(q) || s.roll_number.toLowerCase().includes(q) || s.person_id.toLowerCase().includes(q)) : students
  }, [students, query])

  const pickDefaults = (secs: string[], available: SessionCode[], done: Submitted[]) => {
    const doneSet = new Set(done.map(s => s.section_name + '|' + s.session_code))
    const firstSection = secs.length === 1 ? secs[0] : ''
    setSection(firstSection)
    const suggested = suggestSession(available)
    const open = available.find(code => !doneSet.has(firstSection + '|' + code) && code === suggested) || available.find(code => !doneSet.has(firstSection + '|' + code)) || suggested
    setSession(open)
  }

  const signIn = async () => {
    if (busy || !token) return
    setBusy(true); setError('')
    try {
      const data = await callAttendance<{ teacher: Teacher; assigned_sections: string[]; sessions?: SessionCode[]; submitted?: Submitted[]; safety_key?: string | null }>({ action: 'verify_teacher', qr_token: token, teacher_id: teacherId.trim(), password, attendance_date: date })
      const available = data.sessions?.length ? data.sessions : sessions
      startTeacherSafety(data.safety_key, data.teacher.full_name)
      setTeacher(data.teacher); setSections(data.assigned_sections || []); setSessions(available); setSubmitted(data.submitted || [])
      pickDefaults(data.assigned_sections || [], available, data.submitted || [])
      setStep('choose')
    } catch (e) { setError(e instanceof Error ? e.message : 'Sign-in failed.') }
    finally { setBusy(false) }
  }

  const startAttendance = async () => {
    if (busy || !teacher || !section || !online) return
    setBusy(true); setError('')
    try {
      const data = await callAttendance<{ students: Student[] }>({ action: 'check_in', qr_token: token, teacher_id: teacherId.trim(), password, section_name: section, attendance_date: date, session_code: session })
      setStudents(data.students || []); setMarks({}); setQuery(''); setConfirming(false); setStep('register')
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not open the register.') }
    finally { setBusy(false) }
  }

  const submit = async () => {
    if (busy || !teacher || !students.length || !online) return
    setBusy(true); setError('')
    try {
      await callAttendance({ action: 'submit_attendance', qr_token: token, teacher_id: teacherId.trim(), password, section_name: section, attendance_date: date, session_code: session, marks: students.map(s => ({ student_person_id: s.person_id, attendance_status: marks[s.person_id] || 'PRESENT' })) })
      setSubmitted(rows => [...rows, { section_name: section, session_code: session, submitted_at: new Date().toISOString() }])
      setConfirming(false); setStep('done')
    } catch (e) { setError(e instanceof Error ? e.message : 'Attendance could not be submitted.'); setConfirming(false) }
    finally { setBusy(false) }
  }

  const setAll = (mark: Mark) => setMarks(Object.fromEntries(students.map(s => [s.person_id, mark])))
  const toggle = (id: string) => setMarks(m => ({ ...m, [id]: (m[id] || 'PRESENT') === 'PRESENT' ? 'ABSENT' : 'PRESENT' }))
  const signOut = () => { if (teacher) endTeacherSafety(); setTeacher(null); setPassword(''); setTeacherId(''); setStudents([]); setMarks({}); setSubmitted([]); setError(''); setStep(info ? 'signin' : 'scan') }
  const anotherSession = () => { setStudents([]); setMarks({}); setError(''); pickDefaults(sections, sessions, submitted); setStep('choose') }
  const scanAnother = () => { signOut(); setInfo(null); setToken(''); setTokenInput(''); setStep('scan'); window.history.replaceState(null, '', '/teacher-attendance') }

  const stepIndex = { scan: 0, signin: 1, choose: 2, register: 3, done: 4 }[step]
  const steps = ['Scan', 'Sign in', 'Class', 'Register']

  return <div className="tap">
    <header className="tap-top">
      <div className="tap-brand"><span className="tap-logo"><QrCode size={20} /></span><div><b>Acadamix</b><small>Teacher Attendance Portal</small></div></div>
      <div className="tap-top-actions">
        <span className={'tap-net ' + (online ? 'on' : 'off')}>{online ? <Wifi size={14} /> : <WifiOff size={14} />}{online ? 'Online' : 'Offline'}</span>
        <button className="tap-icon-btn" aria-label="Switch theme" onClick={() => setTheme(t => t === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}</button>
        {teacher && <button className="tap-icon-btn" aria-label="Sign out" onClick={signOut}><LogOut size={16} /></button>}
      </div>
    </header>

    <main className="tap-main">
      <TeacherSafety/>
      <ol className="tap-steps" aria-label="Progress">{steps.map((name, i) => <li key={name} className={i < stepIndex ? 'done' : i === stepIndex ? 'current' : ''}><span>{i < stepIndex ? <Check size={12} /> : i + 1}</span>{name}</li>)}</ol>

      {info && step !== 'scan' && <div className="tap-class-banner">
        <div><small>{info.school_name}</small><b>{info.standard_name}</b></div>
        <div className="tap-banner-meta"><span>{new Date(date + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}</span><span>AY {info.academic_year}</span></div>
      </div>}

      {step === 'scan' && <section className="tap-card">
        <h1>Scan the classroom QR</h1>
        <p className="tap-lead">Each standard has its own QR code on the classroom wall. Scan it to start attendance.</p>
        <div className="tap-camera">{cameraOn ? <video ref={videoRef} muted playsInline /> : <div className="tap-camera-idle"><QrCode size={56} /><span>Camera is off</span></div>}<i className="tap-frame" /></div>
        <button className="tap-btn primary" onClick={() => { setCameraError(''); setCameraOn(v => !v) }} disabled={resolving}><Camera size={18} />{cameraOn ? 'Stop camera' : 'Open camera'}</button>
        {cameraError && <p className="tap-note">{cameraError}</p>}
        <div className="tap-divider"><span>or paste the classroom link</span></div>
        <label className="tap-field"><span>Classroom link or code</span><input value={tokenInput} onChange={e => setTokenInput(e.target.value)} placeholder="https://…/qr-attendance?token=…" /></label>
        <button className="tap-btn" onClick={() => setToken(extractQrToken(tokenInput))} disabled={!tokenInput.trim() || resolving}>{resolving ? 'Checking…' : 'Continue'}<ChevronRight size={18} /></button>
      </section>}

      {step === 'signin' && <section className="tap-card">
        {resolving ? <p className="tap-lead">Checking the classroom QR…</p> : <>
          <h1>Teacher sign in</h1>
          <p className="tap-lead">Use your Teacher ID and the password the school office set for your teacher login.</p>
          <form onSubmit={e => { e.preventDefault(); void signIn() }}>
            <label className="tap-field"><span>Teacher ID</span><input value={teacherId} onChange={e => setTeacherId(e.target.value)} placeholder="e.g. TCH-ABC-00012" autoCapitalize="characters" autoComplete="username" inputMode="text" /></label>
            <label className="tap-field"><span>Password</span><div className="tap-password"><input type={showPassword ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} placeholder="Your teacher password" autoComplete="current-password" /><button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword(v => !v)}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button></div></label>
            <button className="tap-btn primary" type="submit" disabled={busy || !teacherId.trim() || !password || !online}>{busy ? 'Signing in…' : 'Sign in'}<ChevronRight size={18} /></button>
          </form>
          <p className="tap-secure"><ShieldCheck size={14} />Only teachers allotted to {info?.standard_name || 'this class'} can take attendance here.</p>
          <button className="tap-link" onClick={scanAnother}>Scanned the wrong class? Scan again</button>
        </>}
      </section>}

      {step === 'choose' && teacher && <section className="tap-card">
        <div className="tap-teacher"><span className="tap-avatar">{teacher.full_name.slice(0, 1).toUpperCase()}</span><div><b>{teacher.full_name}</b><small>{teacher.person_id}</small></div><span className="tap-pill ok"><ShieldCheck size={13} />Verified</span></div>
        <h2>Section</h2>
        {sections.length === 0 ? <p className="tap-note">You have no section allotted in {info?.standard_name}. Ask the school office.</p> :
          <div className="tap-chips" role="radiogroup" aria-label="Section">{sections.map(sec => <button key={sec} role="radio" aria-checked={section === sec} className={'tap-chip' + (section === sec ? ' on' : '')} onClick={() => setSection(sec)}>Section {sec}</button>)}</div>}
        <h2>Session {sessions.length === 4 && <span className="tap-tag">Special classes</span>}</h2>
        <div className={'tap-sessions n' + sessions.length} role="radiogroup" aria-label="Session">
          {SESSION_ORDER.filter(code => sessions.includes(code)).map(code => {
            const done = section ? isDone(section, code) : false
            return <button key={code} role="radio" aria-checked={session === code} disabled={done} className={'tap-session' + (session === code && !done ? ' on' : '') + (done ? ' done' : '') + (code.startsWith('SPECIAL') ? ' special' : '')} onClick={() => setSession(code)}>
              <b>{sessionLabel(code)}</b><small>{done ? 'Submitted' : SESSION_HINT[code]}</small>{done && <Check size={16} className="tap-session-check" />}
            </button>
          })}
        </div>
        <button className="tap-btn primary" onClick={() => void startAttendance()} disabled={busy || !section || !online || isDone(section, session)}>{busy ? 'Opening register…' : 'Check in & take attendance'}<ChevronRight size={18} /></button>
        <p className="tap-secure"><Users size={14} />Checking in also marks you present for this session.</p>
      </section>}

      {step === 'register' && <section className="tap-card tap-register">
        <div className="tap-register-head">
          <button className="tap-icon-btn" aria-label="Back" onClick={() => setStep('choose')}><ArrowLeft size={18} /></button>
          <div><b>{info?.standard_name} · Section {section}</b><small>{sessionLabel(session)} session · {students.length} students</small></div>
        </div>
        <div className="tap-counts"><div><b>{students.length}</b><small>Total</small></div><div className="ok"><b>{present}</b><small>Present</small></div><div className="bad"><b>{absent}</b><small>Absent</small></div></div>
        <div className="tap-tools">
          <label className="tap-search"><Search size={16} /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search name or roll no." /></label>
          <div className="tap-bulk"><button onClick={() => setAll('PRESENT')}>All present</button><button onClick={() => setAll('ABSENT')}>All absent</button></div>
        </div>
        {students.length === 0 ? <p className="tap-note">No students are allocated to this section yet.</p> :
          <ul className="tap-list">{visibleStudents.map(s => {
            const on = (marks[s.person_id] || 'PRESENT') === 'PRESENT'
            return <li key={s.person_id} className={on ? '' : 'absent'}>
              <button className="tap-row" role="switch" aria-checked={on} onClick={() => toggle(s.person_id)}>
                <span className="tap-roll">{s.roll_number || '—'}</span>
                <span className="tap-name"><b>{s.full_name}</b><small>{s.person_id}</small></span>
                <span className="tap-state">{on ? 'Present' : 'Absent'}</span>
                <span className="tap-switch" aria-hidden="true"><i /></span>
              </button>
            </li>
          })}</ul>}
        <div className="tap-submit-bar">
          {confirming ? <>
            <p>Submit {present} present and {absent} absent for {sessionLabel(session)}? You cannot change it after submitting.</p>
            <div className="tap-confirm"><button className="tap-btn" onClick={() => setConfirming(false)} disabled={busy}>Review</button><button className="tap-btn primary" onClick={() => void submit()} disabled={busy || !online}>{busy ? 'Submitting…' : 'Confirm submit'}</button></div>
          </> : <button className="tap-btn primary" onClick={() => setConfirming(true)} disabled={!students.length || !online}>Submit attendance<Check size={18} /></button>}
        </div>
      </section>}

      {step === 'done' && <section className="tap-card tap-done">
        <span className="tap-done-icon"><Check size={40} /></span>
        <h1>Attendance submitted</h1>
        <p className="tap-lead">{info?.standard_name} · Section {section} · {sessionLabel(session)}</p>
        <div className="tap-counts"><div><b>{students.length}</b><small>Total</small></div><div className="ok"><b>{present}</b><small>Present</small></div><div className="bad"><b>{absent}</b><small>Absent</small></div></div>
        <button className="tap-btn primary" onClick={anotherSession}>Take another session</button>
        <button className="tap-btn" onClick={scanAnother}>Scan another class</button>
        <button className="tap-link" onClick={signOut}>Sign out</button>
      </section>}

      {error && <div className="tap-error" role="alert">{error}</div>}
      {!online && <div className="tap-error">You are offline. Reconnect to sign in and submit attendance.</div>}
    </main>
  </div>
}
