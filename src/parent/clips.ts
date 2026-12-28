// Tamil and Telugu announcements from ready-made clips, joined to a sentence on the phone. They sound the same on every phone and computer and
// come from public/transport/voice, so nothing is sent anywhere. The service worker keeps each clip that was used, also for when there is no internet.
const VOICE = 1     // raise it when the clips change
const BREAK = .06, DIGIT = .16     // seconds between two clips

export type Gender = 'female' | 'male'
type Result = 'said' | 'blocked' | 'failed'
let ctx: AudioContext | null = null, playing: AudioBufferSourceNode[] = [], turn = 0
const ready = new Map<string, Promise<AudioBuffer>>()
export const clipsWork = () => typeof AudioContext !== 'undefined'
const player = () => ctx ??= new AudioContext()

function clip(key: string) {
  const old = ready.get(key); if (old) return old
  const load = fetch(`/transport/voice/${key}.mp3?v=${VOICE}`, { signal: AbortSignal.timeout(8000) }).then(async r => { if (!r.ok) throw new Error(String(r.status)); return player().decodeAudioData(await r.arrayBuffer()) })
  ready.set(key, load); load.catch(() => ready.delete(key))
  return load
}
/** Must be called in a tap: browsers let a page make sound only after one. */
export const allowClips = () => { if (clipsWork()) void player().resume().catch(() => undefined) }
export const hushClips = () => { turn++; for (const s of playing) try { s.stop() } catch { /* already over */ } playing = [] }

/** A soft chime, then the clips. The voice is the one the school has chosen. */
export async function playClips(l: 'ta' | 'te', who: Gender, names: string[]): Promise<Result> {
  if (!clipsWork()) return 'failed'
  hushClips(); const mine = turn, c = player()
  // without a tap, resume() waits for one instead of failing
  if (c.state !== 'running') await Promise.race([c.resume().catch(() => undefined), new Promise(r => setTimeout(r, 400))])
  let all: AudioBuffer[]; try { all = await Promise.all(['chime', ...names.map(n => `${l}-${who}/${n}`)].map(clip)) } catch { return 'failed' }
  if (mine !== turn) return 'said'     // stopped, or something newer is being said
  if (c.state !== 'running') return 'blocked'
  let at = c.currentTime + .05
  playing = all.map((b, i) => { const s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); s.start(at); const name = names[i - 1] ?? ''; at += b.duration + (/^[dl].$/.test(name) || name === 'bus' ? DIGIT : BREAK); return s })
  const last = playing[playing.length - 1]
  return new Promise(yes => { const wait = setTimeout(() => yes('failed'), (at - c.currentTime) * 1000 + 3000); last.onended = () => { clearTimeout(wait); yes('said') } })
}
