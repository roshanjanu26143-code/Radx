import './install.css'
import { detect, DEVICE_NAME, stepsFor, WHERE } from './device'
import { watchInstall } from './count'

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }
const at = detect(navigator), root = document.getElementById('install')!
let offer: InstallEvent | null = null, state: 'wait' | 'ready' | 'steps' | 'done' | 'installed' = 'wait', copied = false

const h = (tag: string, text = '', className = '') => { const e = document.createElement(tag); e.textContent = text; if (className) e.className = className; return e }
function draw() {
  const icon = document.createElement('img'); icon.src = '/app/acadamix-192.png'; icon.alt = ''; icon.width = icon.height = 88
  const parts: HTMLElement[] = [icon, h('h1', 'RADX Acadamix')], status = h('div', '', 'status'); status.setAttribute('role', 'status')
  const open = h('a', 'Open Acadamix in the browser', 'quiet') as HTMLAnchorElement; open.href = '/'
  if (state === 'installed') { status.append(h('p', 'You are using the installed app.')); open.textContent = 'Go to Acadamix' }
  else if (state === 'done') status.append(h('p', `Installed. You find Acadamix ${WHERE[at.device]}.`, 'good'))
  else if (state === 'ready' || state === 'wait') {
    const button = h('button', `Install on ${at.device === 'ios' ? 'this device' : DEVICE_NAME[at.device]}`) as HTMLButtonElement
    button.type = 'button'; button.disabled = state === 'wait'; button.onclick = install
    parts.push(h('p', 'One click, no file to open. The app stays up to date by itself.')); status.append(button)
  } else {
    const list = h('ol'); stepsFor(at).forEach(s => list.append(h('li', s)))
    status.append(h('p', `Install it on your ${DEVICE_NAME[at.device]}${at.device === 'ios' || at.device === 'chromeos' || at.device === 'mac' ? '' : ' device'} in two steps:`), list)
    if ('onbeforeinstallprompt' in window) status.append(h('p', `Installed it before? Then it is ${WHERE[at.device]}.`))
    const copy = h('button', copied ? 'Address copied' : 'Copy the address of this page', 'second') as HTMLButtonElement; copy.type = 'button'
    copy.onclick = () => void navigator.clipboard?.writeText(location.href).then(() => { copied = true; draw() }).catch(() => undefined)
    if (at.inApp || at.browser === 'firefox' || at.browser === 'other') status.append(copy)
  }
  parts.push(status, open); root.replaceChildren(...parts)
}
async function install() {
  const e = offer; if (!e) return
  offer = null
  await e.prompt()
  // Chrome sends a new offer after "Cancel". Until then the steps are shown.
  if ((await e.userChoice).outcome === 'dismissed' && state !== 'done') { state = offer ? 'ready' : 'steps'; draw() }
}
addEventListener('beforeinstallprompt', e => { e.preventDefault(); offer = e as InstallEvent; if (state !== 'done') { state = 'ready'; draw() } })
addEventListener('appinstalled', () => { state = 'done'; draw() })

if (matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone) state = 'installed'
else if (at.inApp || at.device === 'ios' || at.browser === 'firefox' || at.browser === 'safari' || !('onbeforeinstallprompt' in window)) state = 'steps'
// The browser gives no offer when the app is installed already, or when it does not allow it.
else setTimeout(() => { if (state === 'wait') { state = 'steps'; draw() } }, 4000)
draw()
watchInstall()
