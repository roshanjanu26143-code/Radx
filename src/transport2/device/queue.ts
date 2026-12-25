/** Positions that still have to reach the school. They survive a restart and hours without internet. */
export type Point = { lat: number; lng: number; speed: number | null; heading: number | null; accuracy: number | null; t: number }
const LIMIT = 40_000 // about four days of driving

let opened: Promise<IDBDatabase> | null = null
const open = () => opened ??= new Promise((ok, no) => { const r = indexedDB.open('radx-bus-device', 1); r.onupgradeneeded = () => r.result.createObjectStore('points', { autoIncrement: true }); r.onsuccess = () => ok(r.result); r.onerror = () => { opened = null; no(r.error) } })
async function run<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  return new Promise((ok, no) => { const t = db.transaction('points', mode), r = work(t.objectStore('points')); t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error) })
}
export const count = () => run('readonly', s => s.count())
export const clear = () => run('readwrite', s => s.clear())
export async function add(p: Point) {
  await run('readwrite', s => s.add(p))
  if (await count() > LIMIT) { const [first] = await run('readonly', s => s.getAllKeys(null, 1)); await run('readwrite', s => s.delete(first)) }
}
export async function take(n: number): Promise<{ keys: IDBValidKey[]; points: Point[] }> {
  const [keys, points] = await Promise.all([run('readonly', s => s.getAllKeys(null, n)), run('readonly', s => s.getAll(null, n) as IDBRequest<Point[]>)])
  return { keys, points: points.slice(0, keys.length) }
}
/** Removes what the school has confirmed. The keys count upwards, so everything up to the last one was in that batch. */
export const drop = (keys: IDBValidKey[]) => run('readwrite', s => s.delete(IDBKeyRange.bound(keys[0], keys[keys.length - 1])))
