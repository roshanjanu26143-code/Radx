// The Windows desktop app (apps/desktop) shows the same pages as the web app. This file is the only place that talks to it.
// On the web nothing here runs: isDesktop is false and the Tauri package is never loaded.
export const isDesktop = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
/** Address for links that are opened outside this window (emails, printed codes). The desktop pages have no public address. */
export const publicOrigin = () => (isDesktop ? 'https://radx-os.vercel.app' : window.location.origin)

export type DesktopInfo = { version: string; can_update: boolean; release_api: string }
export type ReleaseNote = { category: string; body: string }
export type UpdateInfo = {
  ok: boolean; channel_granted: boolean; installed_withdrawn: boolean; site_url: string | null; go_back_to: { id: string; version: string } | null
  update: { id: string; version: string; channel: string; summary: string; file_size: number; published_at: string; notes: ReleaseNote[]; mandatory: boolean; mandatory_reason: 'security' | 'compatibility' | null } | null
}
export type Step = { step: 'downloading'; received: number; total: number | null } | { step: 'checking' } | { step: 'installing' }
export type Channel = 'stable' | 'beta' | 'alpha'

/** What kind of version this is: 1.0.0 is Stable, 1.0.0-beta.1 is a Beta, 1.0.0-alpha.1 is an Alpha. */
export function versionType(version: string): { number: string; type: 'Stable' | 'Beta' | 'Alpha'; build: string } {
  const [number, test = ''] = version.split('-'), [kind, build = ''] = test.split('.')
  return { number, type: kind === 'beta' ? 'Beta' : kind === 'alpha' ? 'Alpha' : 'Stable', build }
}

const read = (key: string) => { try { return localStorage.getItem(key) ?? '' } catch { return '' } }
const write = (key: string, value: string) => { try { localStorage.setItem(key, value) } catch { /* storage is optional */ } }
export const updateSettings = {
  get: () => ({ channel: (['beta', 'alpha'].includes(read('radx-update-channel')) ? read('radx-update-channel') : 'stable') as Channel, tester: read('radx-update-tester') }),
  set: (channel: Channel, tester: string) => { write('radx-update-channel', channel); write('radx-update-tester', tester.trim()) },
}

export const desktopInfo = async () => (await import('@tauri-apps/api/core')).invoke<DesktopInfo>('desktop_info')
export const onMenu = async (run: (id: string) => void) => (await import('@tauri-apps/api/event')).listen<string>('radx-menu', event => run(event.payload))

/** Asks RADX which version this copy may install. Sends the installed version, and once a day a "first check today" marker. No identifier. */
export async function checkForUpdate(info: DesktopInfo): Promise<UpdateInfo> {
  const { channel, tester } = updateSettings.get()
  const today = new Date().toISOString().slice(0, 10), first = read('radx-update-day') !== today
  const response = await fetch(`${info.release_api}/update/acadamix/${encodeURIComponent(info.version)}?channel=${channel}${first ? '&first=1' : ''}`, { cache: 'no-store', headers: tester ? { 'x-radx-tester': tester } : {} })
  if (!response.ok) throw new Error('check_failed')
  const body = await response.json() as UpdateInfo
  if (first) write('radx-update-day', today)
  return body
}

/** After a sign-in: tells RADX which version this computer runs, so that RADX can see which schools still use an old one.
 *  The computer is known only by a random number made here; the database adds the school of the signed-in account. */
export async function reportVersion(version: string) {
  let id = read('radx-install-id')
  if (!id) { id = crypto.randomUUID(); write('radx-install-id', id); if (!read('radx-install-id')) return }
  const { supabase } = await import('../../lib/supabase')
  await supabase.rpc('report_desktop_version', { p_install: id, p_version: version })
}

const FAILURES: Record<string, string> = {
  development_build: 'This is a development build, so it cannot update itself. Install a release from the RADX website.',
  no_connection: 'The RADX server could not be reached. Check your internet connection and try again.',
  download_failed: 'The download stopped before it was complete. Try again.',
  bad_signature: 'The downloaded file is not signed by RADX, so it was not installed. Try again later and tell RADX support if it happens twice.',
  bad_checksum: 'The downloaded file does not match the published release, so it was not installed. Try again later and tell RADX support if it happens twice.',
  bad_publisher: 'Windows does not trust the signature of the downloaded file, so it was not installed. Tell RADX support.',
  install_failed: 'Windows could not start the installer. Try again, or install the new version from the RADX website.',
  up_to_date: 'You already have the newest version.',
}
/** Downloads, verifies and installs. The app closes and opens again when it works. Throws a sentence that can be shown when it does not. */
export async function installUpdate(onStep: (step: Step) => void): Promise<void> {
  const { invoke, Channel } = await import('@tauri-apps/api/core')
  const channel = new Channel<Step>(); channel.onmessage = onStep
  const settings = updateSettings.get()
  try { await invoke('install_update', { channel: settings.channel, tester: settings.tester || null, onStep: channel }) }
  catch (error) { throw new Error(FAILURES[(error as { code?: string })?.code ?? ''] ?? 'The update could not be installed. Your current version keeps working.') }
}
