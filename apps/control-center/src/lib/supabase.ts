import { createClient } from '@supabase/supabase-js'

export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string
const KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string
export const configured = Boolean(SUPABASE_URL && KEY)

// Sessions live in sessionStorage (per tab, gone when the tab closes) under a key separate from the Acadamix app.
export const supabase = createClient(SUPABASE_URL || 'http://invalid.local', KEY || 'missing', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'radx-control-auth', storage: window.sessionStorage, flowType: 'implicit' },
})
