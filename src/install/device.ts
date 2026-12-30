export type Device = 'windows' | 'mac' | 'linux' | 'chromeos' | 'android' | 'ios'
export type Browser = 'chrome' | 'edge' | 'safari' | 'firefox' | 'samsung' | 'other'
type Nav = { userAgent: string; maxTouchPoints?: number }

/** Which device and browser opens the page. An iPad says that it is a Mac, but it has a touch screen. */
export function detect({ userAgent: ua, maxTouchPoints = 0 }: Nav): { device: Device; browser: Browser; inApp: boolean } {
  const mac = /Macintosh/.test(ua)
  const device: Device = /iPhone|iPad|iPod/.test(ua) || (mac && maxTouchPoints > 1) ? 'ios' : /Android/.test(ua) ? 'android' : /CrOS/.test(ua) ? 'chromeos' : mac ? 'mac' : /Windows/.test(ua) ? 'windows' : 'linux'
  const browser: Browser = /Edg(A|iOS)?\//.test(ua) ? 'edge' : /SamsungBrowser/.test(ua) ? 'samsung' : /Firefox|FxiOS/.test(ua) ? 'firefox' : /OPR\/|Opera/.test(ua) ? 'other' : /Chrome|CriOS|Chromium/.test(ua) ? 'chrome' : /Safari/.test(ua) && (mac || device === 'ios') ? 'safari' : 'other'
  // Pages opened inside WhatsApp, Instagram and similar apps cannot install anything.
  const inApp = /; wv\)|FBAN|FBAV|Instagram|WhatsApp|Line\//.test(ua)
  return { device, browser, inApp }
}
export const DEVICE_NAME: Record<Device, string> = { windows: 'Windows', mac: 'Mac', linux: 'Linux', chromeos: 'Chromebook', android: 'Android', ios: 'iPhone or iPad' }
export const WHERE: Record<Device, string> = { windows: 'in the Start menu', mac: 'in the Dock and in Applications', linux: 'in your list of apps', chromeos: 'in the Launcher', android: 'on your home screen', ios: 'on your home screen' }

/** The steps where the browser gives a page no install button. */
export function stepsFor({ device, browser, inApp }: ReturnType<typeof detect>): string[] {
  if (inApp) return ['Open the menu of this app and choose Open in browser.', 'Then choose Install on the page that opens.']
  if (device === 'ios') return ['Tap the Share button of the browser.', 'Choose Add to Home Screen, then Add.']
  if (device === 'mac' && browser === 'safari') return ['Open the File menu at the top of the screen, or the Share button.', 'Choose Add to Dock, then Add.']
  if (device === 'android') return browser === 'firefox' || browser === 'samsung' ? ['Open the menu of the browser.', 'Choose Install or Add to Home screen.'] : ['Open the menu of the browser (three dots).', 'Choose Install app or Add to Home screen.']
  if (browser === 'chrome') return ['Open the menu of Chrome (three dots, top right).', 'Choose Cast, save, and share, then Install page as app.']
  if (browser === 'edge') return ['Open the menu of Edge (three dots, top right).', 'Choose More tools, then Apps, then Install this site as an app.']
  return [`Open this page in ${device === 'windows' ? 'Microsoft Edge, which every Windows computer has' : device === 'mac' ? 'Safari, which every Mac has' : 'Chrome or Chromium'}.`, 'Then choose Install.']
}
