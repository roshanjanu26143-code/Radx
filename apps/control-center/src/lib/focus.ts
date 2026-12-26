import { useEffect, useRef, type RefObject } from 'react'

const FIELDS = 'input:not(:disabled),select:not(:disabled),textarea:not(:disabled)', ALL = `a[href],button:not(:disabled),${FIELDS},[tabindex="0"]`
const windows: symbol[] = []

/** Keeps the keyboard inside an open window, closes it with Escape and gives the focus back afterwards. Only the newest window listens. */
export function useWindowKeys(ref: RefObject<HTMLElement | null>, onClose: () => void) {
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const me = Symbol(), before = document.activeElement as HTMLElement | null
    windows.push(me)
    if (!ref.current?.contains(document.activeElement)) (ref.current?.querySelector<HTMLElement>(FIELDS) ?? ref.current)?.focus({ preventScroll: true })
    const key = (e: KeyboardEvent) => {
      if (windows[windows.length - 1] !== me || !ref.current) return
      if (e.key === 'Escape') { e.preventDefault(); close.current() }
      if (e.key !== 'Tab') return
      const all = [...ref.current.querySelectorAll<HTMLElement>(ALL)].filter((x) => x.offsetParent), first = all[0], last = all[all.length - 1], at = document.activeElement
      if (first && (e.shiftKey ? at === first || at === ref.current : at === last)) { e.preventDefault(); (e.shiftKey ? last : first).focus() }
    }
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('keydown', key); windows.splice(windows.indexOf(me), 1); before?.focus?.({ preventScroll: true }) }
  }, [ref])
}

/** Closes a small menu on Escape or a click outside of it. */
export function useDismiss(ref: RefObject<HTMLElement | null>, open: boolean, onClose: () => void) {
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    if (!open) return
    const click = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) close.current() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { close.current(); ref.current?.querySelector<HTMLElement>('button')?.focus() } }
    document.addEventListener('mousedown', click); document.addEventListener('keydown', key)
    return () => { document.removeEventListener('mousedown', click); document.removeEventListener('keydown', key) }
  }, [ref, open])
}
