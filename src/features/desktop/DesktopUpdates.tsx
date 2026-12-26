import { useCallback, useEffect, useRef, useState } from 'react'
import { CheckCircle2, Download, RefreshCw, ShieldAlert, X } from 'lucide-react'
import { checkForUpdate, desktopInfo, installUpdate, onMenu, reportVersion, updateSettings, versionType, type Channel, type DesktopInfo, type Step, type UpdateInfo } from './bridge'
import './desktop.css'

const CATEGORY: Record<string, string> = { breaking: 'Please note', security: 'Security', features: 'New', improvements: 'Improved', performance: 'Faster', fixes: 'Fixed' }
const TYPE = { Stable: 'The version for every school.', Beta: 'An early version for schools that agreed to test. It can contain faults.', Alpha: 'A very early version for testing inside RADX.' }
const CHECK_EVERY = 6 * 60 * 60 * 1000
const megabytes = (bytes: number) => (bytes / 1048576).toFixed(1) + ' MB'

/** Desktop app only: tells people about a new version, shows what changed and installs it. Opened from the Help menu too. */
export default function DesktopUpdates() {
  const [info, setInfo] = useState<DesktopInfo | null>(null)
  const [state, setState] = useState<UpdateInfo | null>(null)
  const [panel, setPanel] = useState<'closed' | 'card' | 'about'>('closed')
  const [checking, setChecking] = useState(false)
  const [problem, setProblem] = useState('')
  const [step, setStep] = useState<Step | null>(null)
  const installed = useRef<DesktopInfo | null>(null)

  const check = useCallback(async (asked: boolean) => {
    if (!installed.current) return
    setChecking(true); setProblem('')
    try {
      const next = await checkForUpdate(installed.current)
      setState(next)
      if (!asked && (next.update || next.installed_withdrawn)) setPanel(current => (current === 'about' ? current : 'card'))
    } catch { if (asked) setProblem('Could not check for updates. Check your internet connection and try again.') }
    finally { setChecking(false) }
  }, [])

  useEffect(() => {
    let stop = () => {}, alive = true
    void desktopInfo().then(value => { if (!alive) return; installed.current = value; setInfo(value); void check(false) })
    void onMenu(id => { setPanel('about'); if (id === 'check') void check(true) }).then(off => { if (alive) stop = off; else off() })
    const timer = window.setInterval(() => void check(false), CHECK_EVERY)
    return () => { alive = false; stop(); window.clearInterval(timer) }
  }, [check])

  const version = info?.version
  useEffect(() => {
    if (!version) return
    let told = '', stop = () => {}, alive = true
    void import('../../lib/supabase').then(({ supabase }) => {
      if (!alive) return
      const { data } = supabase.auth.onAuthStateChange((_, session) => {
        if (!session || told === session.user.id) return
        told = session.user.id
        // outside this callback, because the sign-in is still being finished here
        setTimeout(() => void reportVersion(version).catch(() => { told = '' }), 5000)
      })
      stop = () => data.subscription.unsubscribe()
    })
    return () => { alive = false; stop() }
  }, [version])

  const install = async () => {
    setProblem(''); setStep({ step: 'downloading', received: 0, total: state?.update?.file_size ?? null })
    try { await installUpdate(setStep) } catch (error) { setStep(null); setProblem((error as Error).message) }
  }

  if (!info || panel === 'closed') return null
  const kind = versionType(info.version)
  const update = state?.update ?? null, required = Boolean(update?.mandatory)
  const website = (path: string, label: string) => state?.site_url && <a className="desk-link" href={state.site_url + path} target="_blank" rel="noreferrer">{label}</a>
  const close = () => setPanel('closed')

  const body = <>
    {state?.installed_withdrawn && <div className="desk-warning" role="alert"><ShieldAlert size={18} /><p>RADX withdrew version {info.version}. {update ? 'Install the new version now.' : state.go_back_to ? <>Go back to version {state.go_back_to.version}: uninstall this version, then install the older one. Your school data is not removed. {website('/versions', 'Open version history')}</> : 'Contact RADX support before you continue.'}</p></div>}
    {update ? <>
      <h2 id="desk-title">Version {update.version} is ready</h2>
      <p className="desk-muted">You have {info.version}. The download is {megabytes(update.file_size)}.{update.channel !== 'stable' && ` This is ${update.channel === 'beta' ? 'a Beta' : 'an Alpha'} version for testers.`}</p>
      {required && <p className="desk-required">{update.mandatory_reason === 'security' ? 'This update fixes a security problem, so it is required to continue.' : 'Your version no longer works with the RADX server, so this update is required to continue.'}</p>}
      {update.summary && <p>{update.summary}</p>}
      <ul className="desk-notes">{update.notes.map((note, i) => <li key={i}><b>{CATEGORY[note.category] ?? 'Changed'}</b><span>{note.body}</span></li>)}</ul>
      {step ? <div className="desk-progress" aria-live="polite">
        <progress max={step.step === 'downloading' ? step.total || update.file_size : 1} value={step.step === 'downloading' ? step.received : 1} />
        <span>{step.step === 'downloading' ? `Downloading, ${megabytes(step.received)} of ${megabytes(step.total || update.file_size)}` : step.step === 'checking' ? 'Checking the RADX signature' : 'Installing. The app will close and open again.'}</span>
      </div> : <>
        <p className="desk-muted">Save your work first. The app closes to install the update and then opens again.</p>
        <div className="desk-actions">
          <button type="button" className="primary-action" onClick={() => void install()}><Download size={16} />{problem ? 'Try again' : 'Update now'}</button>
          {!required && <button type="button" className="secondary-action" onClick={close}>Later</button>}
          {problem && website('/download', 'Download from the website')}
        </div></>}
    </> : panel === 'about' && <>
      <h2 id="desk-title">RADX Acadamix {kind.number} <span className={`desk-type is-${kind.type.toLowerCase()}`}>{kind.type}{kind.build && ` ${kind.build}`}</span></h2>
      <p className="desk-muted">{TYPE[kind.type]}</p>
      {checking ? <p className="desk-muted">Checking for updates…</p> : state && !problem && !state.installed_withdrawn && <p className="desk-ok"><CheckCircle2 size={17} />You have the newest version.</p>}
      <div className="desk-actions"><button type="button" className="secondary-action" disabled={checking} onClick={() => void check(true)}><RefreshCw size={16} />Check again</button>{website('/release-notes', 'Release notes')}{website('/support', 'Support')}</div>
    </>}
    {problem && <p className="desk-problem" role="alert">{problem}</p>}
    {panel === 'about' && !step && <TesterSettings refused={state ? !state.channel_granted : false} onSaved={() => void check(true)} />}
  </>

  const modal = required || panel === 'about'
  return <div className={modal ? 'desk-layer' : 'desk-corner'}>
    <section className="desk-card" role="dialog" aria-modal={modal} aria-labelledby="desk-title">
      {!required && !step && <button type="button" className="desk-close" aria-label="Close" onClick={close}><X size={18} /></button>}
      {body}
    </section>
  </div>
}

function TesterSettings({ refused, onSaved }: { refused: boolean; onSaved: () => void }) {
  const saved = updateSettings.get()
  const [channel, setChannel] = useState<Channel>(saved.channel), [code, setCode] = useState(saved.tester)
  return <details className="desk-tester">
    <summary>Test versions</summary>
    <p className="desk-muted">For schools that agreed to test. You need a code from RADX.</p>
    <label>Versions<select value={channel} onChange={e => setChannel(e.target.value as Channel)}><option value="stable">Stable only</option><option value="beta">Beta</option><option value="alpha">Alpha</option></select></label>
    {channel !== 'stable' && <label>Tester code<input value={code} onChange={e => setCode(e.target.value)} autoComplete="off" spellCheck={false} /></label>}
    {refused && saved.channel !== 'stable' && <p className="desk-problem" role="alert">This tester code is not valid for {saved.channel} versions.</p>}
    <button type="button" className="secondary-action" onClick={() => { updateSettings.set(channel, channel === 'stable' ? '' : code); onSaved() }}>Save</button>
  </details>
}
