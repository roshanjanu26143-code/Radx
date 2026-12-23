export type PhotoMeta = { taken?: string; lat?: number; lng?: number }
/** Capture time and position written into a JPEG by the camera. This is what the file says; it is not proof. */
export async function readPhotoMeta(file: Blob): Promise<PhotoMeta> {
  try {
    const v = new DataView(await file.slice(0, 256 * 1024).arrayBuffer())
    if (v.getUint16(0) !== 0xffd8) return {}
    let p = 2
    while (p + 4 < v.byteLength && v.getUint8(p) === 0xff) {
      const size = v.getUint16(p + 2)
      if (v.getUint8(p + 1) === 0xe1 && v.getUint32(p + 4) === 0x45786966) return readTiff(v, p + 10)
      p += 2 + size
    }
  } catch { /* a damaged header simply has no details */ }
  return {}
}
function readTiff(v: DataView, base: number): PhotoMeta {
  const le = v.getUint16(base) === 0x4949, u16 = (o: number) => v.getUint16(base + o, le), u32 = (o: number) => v.getUint32(base + o, le)
  const ifd = (o: number) => { const tags = new Map<number, number>(); for (let i = 0, n = u16(o); i < n; i++) tags.set(u16(o + 2 + i * 12), o + 2 + i * 12); return tags }
  const text = (e?: number) => { if (e === undefined) return ''; const n = u32(e + 4), at = n > 4 ? u32(e + 8) : e + 8; let s = ''; for (let i = 0; i < Math.min(n, 40); i++) { const c = v.getUint8(base + at + i); if (!c) break; s += String.fromCharCode(c) } return s }
  const angle = (e?: number, ref?: number) => { if (e === undefined) return undefined; const at = u32(e + 8), part = (i: number) => u32(at + i * 8) / (u32(at + i * 8 + 4) || 1), d = part(0) + part(1) / 60 + part(2) / 3600; return /[SW]/.test(text(ref)) ? -d : d }
  const main = ifd(u32(4)), exif = main.has(0x8769) ? ifd(u32(main.get(0x8769)! + 8)) : new Map<number, number>(), gps = main.has(0x8825) ? ifd(u32(main.get(0x8825)! + 8)) : new Map<number, number>()
  const taken = /^(\d{4}):(\d\d):(\d\d) (\d\d:\d\d:\d\d)/.exec(text(exif.get(0x9003)) || text(main.get(0x0132)))
  const lat = angle(gps.get(2), gps.get(1)), lng = angle(gps.get(4), gps.get(3)), ok = lat !== undefined && lng !== undefined && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0)
  return { taken: taken ? `${taken[1]}-${taken[2]}-${taken[3]}T${taken[4]}` : undefined, ...(ok ? { lat, lng } : {}) }
}
