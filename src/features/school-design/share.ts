/**
 * Copies and comparisons for the plain data of a school design.
 * An edit works on a full copy, and `shareUnchanged` then puts back the old object for everything that stayed the same.
 * So after moving one bench only that bench is a new object, and the views redraw only that bench.
 */

/** Deep copy of plain data. Much faster than structuredClone for a design of several hundred objects. */
export function copyPlain<T>(v: T): T {
  if (typeof v !== 'object' || v === null) return v
  if (Array.isArray(v)) return v.map(copyPlain) as T
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(v)) out[k] = copyPlain((v as Record<string, unknown>)[k])
  return out as T
}

const idOf = (v: unknown) => typeof v === 'object' && v !== null ? (v as {id?: unknown}).id : undefined

/** `next` with every part that equals `prev` replaced by the part from `prev`; `prev` itself when nothing changed. Neither is modified. */
export function shareUnchanged<T>(prev: T, next: T): T {
  if (Object.is(prev, next)) return prev
  if (typeof prev !== 'object' || typeof next !== 'object' || prev === null || next === null) return next
  if (Array.isArray(prev) !== Array.isArray(next)) return next
  if (Array.isArray(prev) && Array.isArray(next)) {
    // after a deletion or insertion the same item sits at another index, so items with an id are found by it
    let byId: Map<unknown, unknown> | null = null
    const find = (item: unknown, i: number) => {
      const id = idOf(item)
      if (id === undefined || idOf(prev[i]) === id) return prev[i]
      byId ??= new Map(prev.map(p => [idOf(p), p]))
      return byId.get(id)
    }
    const out = next.map((item, i) => shareUnchanged(find(item, i), item))
    return (out.length === prev.length && out.every((item, i) => Object.is(item, prev[i])) ? prev : out) as T
  }
  const a = prev as Record<string, unknown>, b = next as Record<string, unknown>, keys = Object.keys(b)
  let same = keys.length === Object.keys(a).length
  const out: Record<string, unknown> = {}
  for (const k of keys) { out[k] = shareUnchanged(a[k], b[k]); if (same && !(k in a && Object.is(out[k], a[k]))) same = false }
  return (same ? prev : out) as T
}

/** True when two lists hold the same items in the same order. */
export const sameItems = <T>(a: readonly T[], b: readonly T[]) => a === b || (a.length === b.length && a.every((v, i) => Object.is(v, b[i])))
