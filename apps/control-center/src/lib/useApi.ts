import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError } from './api'

export function useApi<T = any>(action: string | null, params: Record<string, unknown> = {}) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [loading, setLoading] = useState(Boolean(action))
  const key = JSON.stringify(params)
  const seq = useRef(0)
  const load = useCallback(async () => {
    if (!action) return
    const n = ++seq.current
    setLoading(true); setError(null)
    try { const d = await api<T>(action, JSON.parse(key)); if (n === seq.current) setData(d) }
    catch (e) { if (n === seq.current) setError(e instanceof ApiError ? e : new ApiError(0, 'error', String(e))) }
    finally { if (n === seq.current) setLoading(false) }
  }, [action, key])
  useEffect(() => { load() }, [load])
  return { data, error, loading, reload: load, setData }
}
