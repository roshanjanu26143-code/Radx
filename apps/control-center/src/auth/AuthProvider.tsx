import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { api, ApiError } from '../lib/api'

export type Gate = {
  ok: boolean; role: string; email: string; full_name: string; must_change_password: boolean; mfa_enrolled: boolean
  session_idle_minutes: number; session_max_hours: number; permissions: string[]; aal: string; user_id: string; recovery?: boolean
}
export type Me = {
  user_id: string; email: string; full_name: string; role: string; role_name: string; permissions: string[]
  settings: { platform_name: string; organisation_name: string; brand_color: string; logo_url: string | null; maintenance_mode: boolean; session_idle_minutes: number }
  unread_notifications: number
}
type Stage = 'loading' | 'signed_out' | 'mfa_enroll' | 'mfa_verify' | 'change_password' | 'ready'

type Ctx = {
  stage: Stage; gate: Gate | null; me: Me | null; notice: string | null
  can: (perm: string) => boolean
  refresh: () => Promise<void>
  signOut: (reason?: string, everywhere?: boolean) => Promise<void>
  setNotice: (s: string | null) => void
}
const AuthCtx = createContext<Ctx>(null as never)
export const useAuth = () => useContext(AuthCtx)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [stage, setStage] = useState<Stage>('loading')
  const [gate, setGate] = useState<Gate | null>(null)
  const [me, setMe] = useState<Me | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const lastActivity = useRef(Date.now())

  const signOut = useCallback(async (reason?: string, everywhere = false) => {
    try { await api(everywhere ? 'auth.logout_all' : 'auth.logout') } catch { /* session may already be gone; the server clears the cookies */ }
    setGate(null); setMe(null); setStage('signed_out')
    if (reason) setNotice(reason)
  }, [])

  const refresh = useCallback(async () => {
    try {
      const g = await api<Gate>('session.info')
      setGate(g)
      if (!g.mfa_enrolled) { setStage('mfa_enroll'); return }
      if (g.aal !== 'aal2') { setStage('mfa_verify'); return }
      if (g.must_change_password) { setStage('change_password'); return }
      setMe(await api<Me>('me'))
      setStage('ready')
    } catch (e) {
      setGate(null); setMe(null); setStage('signed_out')
      if (e instanceof ApiError && !['not_signed_in', 'session_expired'].includes(e.code)) setNotice(e.message)
    }
  }, [])

  useEffect(() => {
    if (window.location.pathname !== '/reset-password') refresh()
    const ended = (e: Event) => signOut((e as CustomEvent<ApiError>).detail?.message ?? 'Your session ended.')
    window.addEventListener('radx:session-ended', ended)
    return () => window.removeEventListener('radx:session-ended', ended)
  }, [refresh, signOut])

  // Idle timeout (server also enforces a maximum session age).
  useEffect(() => {
    if (stage !== 'ready' || !gate) return
    const bump = () => { lastActivity.current = Date.now() }
    const evts = ['mousemove', 'keydown', 'click', 'scroll', 'touchstart']
    evts.forEach((e) => window.addEventListener(e, bump, { passive: true }))
    const t = window.setInterval(() => {
      if (Date.now() - lastActivity.current > gate.session_idle_minutes * 60000) signOut(`Signed out after ${gate.session_idle_minutes} minutes of inactivity.`)
    }, 30000)
    return () => { evts.forEach((e) => window.removeEventListener(e, bump)); window.clearInterval(t) }
  }, [stage, gate, signOut])

  const can = useCallback((perm: string) => Boolean(me?.permissions.includes(perm)), [me])
  return <AuthCtx.Provider value={{ stage, gate, me, notice, can, refresh, signOut, setNotice }}>{children}</AuthCtx.Provider>
}
