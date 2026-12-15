// Meta Embedded Signup (Facebook JS SDK + Facebook Login for Business configuration).
// The browser only receives a short-lived authorization code and the selected asset ids; the code is exchanged
// for a token by the whatsapp-onboarding Edge Function. No token or secret ever reaches the browser.

declare global {
  interface Window { FB?: any; fbAsyncInit?: () => void }
}

let sdkPromise: Promise<void> | null = null

export function loadFacebookSdk(appId: string, version: string): Promise<void> {
  if (window.FB) { window.FB.init({ appId, autoLogAppEvents: true, xfbml: false, version }); return Promise.resolve() }
  if (sdkPromise) return sdkPromise
  sdkPromise = new Promise((resolve, reject) => {
    window.fbAsyncInit = () => { window.FB.init({ appId, autoLogAppEvents: true, xfbml: false, version }); resolve() }
    const s = document.createElement('script')
    s.src = 'https://connect.facebook.net/en_US/sdk.js'
    s.async = true; s.defer = true; s.crossOrigin = 'anonymous'
    s.onerror = () => { sdkPromise = null; reject(new Error('Could not load Meta sign-in. Check your internet connection or ad-blocker and try again.')) }
    document.body.appendChild(s)
  })
  return sdkPromise
}

export type SignupResult =
  | { kind: 'finish'; code: string; waba_id: string; phone_number_id: string; business_id: string | null }
  | { kind: 'cancel'; step: string | null; message: string }

/** Opens the Meta window. Resolves when both the session info (asset ids) and the authorization code arrive. */
export function launchEmbeddedSignup(configId: string): Promise<SignupResult> {
  return new Promise(resolve => {
    let info: { waba_id?: string; phone_number_id?: string; business_id?: string } | null = null
    let code: string | null = null
    let done = false
    const finish = (r: SignupResult) => { if (done) return; done = true; window.removeEventListener('message', onMessage); resolve(r) }
    const tryFinish = () => {
      if (code && info?.waba_id && info?.phone_number_id) finish({ kind: 'finish', code, waba_id: String(info.waba_id), phone_number_id: String(info.phone_number_id), business_id: info.business_id ? String(info.business_id) : null })
    }
    const onMessage = (event: MessageEvent) => {
      let host = ''
      try { host = new URL(event.origin).hostname } catch { return }
      if (host !== 'facebook.com' && !host.endsWith('.facebook.com')) return
      let data: any
      try { data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data } catch { return }
      if (data?.type !== 'WA_EMBEDDED_SIGNUP') return
      if (String(data.event).startsWith('FINISH')) { info = data.data || {}; tryFinish() }
      else if (data.event === 'CANCEL' || data.event === 'ERROR') {
        const d = data.data || {}
        finish({ kind: 'cancel', step: d.current_step || null, message: d.error_message ? `Meta reported: ${d.error_message}` : `Setup was closed${d.current_step ? ` at step "${d.current_step}"` : ''}.` })
      }
    }
    window.addEventListener('message', onMessage)
    window.FB.login((response: any) => {
      code = response?.authResponse?.code || null
      if (!code) { finish({ kind: 'cancel', step: null, message: 'Meta login was cancelled or permissions were not granted.' }); return }
      tryFinish()
      // Session info normally arrives first; allow a short grace period.
      window.setTimeout(() => { if (!done) finish({ kind: 'cancel', step: 'session_info', message: 'Meta did not report which WhatsApp account and number were selected. Please try again and finish every step.' }) }, 8000)
    }, {
      config_id: configId,
      response_type: 'code',
      override_default_response_type: true,
      extras: { setup: {}, sessionInfoVersion: '3' },
    })
  })
}
