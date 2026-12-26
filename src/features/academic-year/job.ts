import { create } from 'zustand'
import { archive, type Backup } from './api'
import { copyOutside, makeBackup, newPassword, type Step } from './archive'

/** The running backup lives outside the page, so changing the tab or the module does not stop it. */
type Job = { schoolId: string; year: string; step: Step | null; password: string; done: Backup | null; error: string; copyError: string }
export const useJob = create<{ job: Job | null }>(() => ({ job: null }))
const patch = (p: Partial<Job>) => useJob.setState(s => ({ job: s.job && { ...s.job, ...p } }))
const stay = (e: BeforeUnloadEvent) => { e.preventDefault() }
export async function startBackup(schoolId: string, year: string, withFiles: boolean) {
  if (useJob.getState().job?.step) return
  const password = newPassword(); useJob.setState({ job: { schoolId, year, step: { label: 'Starting', at: 0, of: 1 }, password, done: null, error: '', copyError: '' } })
  window.addEventListener('beforeunload', stay)
  try {
    const b = await makeBackup(schoolId, year, withFiles, password, step => patch({ step }))
    if (b.status !== 'verified') { patch({ step: null, done: b, password: '', error: 'The backup did not pass the checks: ' + b.error }); return }
    let copyError = ''; try { if ((await archive<{ store: string | null }>(schoolId, 'status')).store) await copyOutside(schoolId, b, step => patch({ step })) } catch (e) { copyError = (e as Error).message }
    patch({ step: null, done: b, copyError })
  } catch (e) { patch({ step: null, error: (e as Error).message, password: '' }) }
  finally { if (!useJob.getState().job?.password) window.removeEventListener('beforeunload', stay) }
}
/** The password is forgotten here for good. */
export const endJob = () => { window.removeEventListener('beforeunload', stay); useJob.setState({ job: null }) }
