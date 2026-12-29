import {CanvasTexture, RepeatWrapping, SRGBColorSpace, type Texture} from 'three'

// Small procedural textures drawn once on a canvas, so the scene needs no image downloads.
const cache = new Map<string, Texture>()

function make(key: string, size: number, draw: (g: CanvasRenderingContext2D, s: number) => void): Texture {
  const hit = cache.get(key)
  if (hit) return hit
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d')!
  draw(g, size)
  const tex = new CanvasTexture(canvas)
  tex.wrapS = tex.wrapT = RepeatWrapping
  tex.colorSpace = SRGBColorSpace
  tex.anisotropy = 4
  cache.set(key, tex)
  return tex
}

const noise = (g: CanvasRenderingContext2D, s: number, count: number, colors: string[], r = 1.5) => {
  for (let i = 0; i < count; i++) {
    g.fillStyle = colors[i % colors.length]
    g.globalAlpha = 0.25 + Math.random() * 0.35
    g.fillRect(Math.random() * s, Math.random() * s, r, r)
  }
  g.globalAlpha = 1
}

export type TextureKind = 'woodgrain' | 'weave' | 'tiles' | 'wood' | 'concrete' | 'grass' | 'asphalt' | 'paving' | 'court' | 'track' | 'soil' | 'plaster' | 'brick' | 'roof' | 'marble' | 'stone' | 'cladding'

export function texture(kind: TextureKind): Texture {
  switch (kind) {
    // light, neutral patterns that take the object's colour: furniture wood and upholstery
    case 'woodgrain': return make(kind, 512, (g, s) => {
      g.fillStyle = '#F3ECE2'; g.fillRect(0, 0, s, s)
      for (let i = 0; i < 90; i++) {
        const y0 = Math.random() * s, amp = 2 + Math.random() * 6, freq = 0.004 + Math.random() * 0.01, ph = Math.random() * 6
        g.strokeStyle = Math.random() < 0.5 ? 'rgba(150,118,84,0.22)' : 'rgba(255,255,255,0.25)'
        g.lineWidth = 0.6 + Math.random() * 2.4
        g.beginPath()
        for (let x = 0; x <= s; x += 8) { const y = y0 + Math.sin(x * freq + ph) * amp; if (x) g.lineTo(x, y); else g.moveTo(x, y) }
        g.stroke()
      }
      noise(g, s, 2500, ['#E4D8C8', '#FFFFFF'], 1.2)
    })
    case 'weave': return make(kind, 128, (g, s) => {
      g.fillStyle = '#EEEEEE'; g.fillRect(0, 0, s, s)
      for (let y = 0; y < s; y += 2) for (let x = 0; x < s; x += 2) { g.fillStyle = (x + y) % 4 ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.08)'; g.fillRect(x, y, 2, 2) }
      noise(g, s, 900, ['#DADADA', '#FFFFFF'], 1)
    })
    case 'tiles': return make(kind, 256, (g, s) => {
      g.fillStyle = '#EDE6D8'; g.fillRect(0, 0, s, s)
      const t = s / 4
      for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) { g.fillStyle = (x + y) % 2 ? '#E7DFCF' : '#F1EBDF'; g.fillRect(x * t + 1, y * t + 1, t - 2, t - 2) }
      noise(g, s, 900, ['#D8CFBD', '#FFFFFF'])
    })
    case 'wood': return make(kind, 256, (g, s) => {
      g.fillStyle = '#B98A5E'; g.fillRect(0, 0, s, s)
      for (let y = 0; y < s; y += 32) { g.fillStyle = y % 64 ? '#B3835A' : '#BF9165'; g.fillRect(0, y, s, 31); g.fillStyle = '#8E6440'; g.fillRect(0, y + 31, s, 1) }
      noise(g, s, 1400, ['#9C7048', '#CFA57A'], 2)
    })
    case 'concrete': return make(kind, 256, (g, s) => { g.fillStyle = '#C9C6BE'; g.fillRect(0, 0, s, s); noise(g, s, 3000, ['#B6B2A9', '#DAD7D0']) })
    case 'grass': return make(kind, 256, (g, s) => { g.fillStyle = '#6FA556'; g.fillRect(0, 0, s, s); noise(g, s, 6000, ['#5E9447', '#83B866', '#4F8A3C'], 2) })
    case 'asphalt': return make(kind, 256, (g, s) => { g.fillStyle = '#545B5F'; g.fillRect(0, 0, s, s); noise(g, s, 5000, ['#454B4F', '#6A7175', '#3C4144']) })
    case 'paving': return make(kind, 256, (g, s) => {
      g.fillStyle = '#C8BFAC'; g.fillRect(0, 0, s, s)
      const t = s / 8
      for (let y = 0; y < 8; y++) for (let x = 0; x < 4; x++) { g.fillStyle = (x + y) % 3 ? '#D3CAB8' : '#C2B8A4'; g.fillRect(x * 2 * t + (y % 2) * t + 1, y * t + 1, 2 * t - 2, t - 2) }
      noise(g, s, 800, ['#B2A892', '#E0D8C8'])
    })
    case 'court': return make(kind, 512, (g, s) => {
      g.fillStyle = '#B5673E'; g.fillRect(0, 0, s, s); g.strokeStyle = '#F4F1E8'; g.lineWidth = 4
      g.strokeRect(12, 12, s - 24, s - 24); g.beginPath(); g.moveTo(s / 2, 12); g.lineTo(s / 2, s - 12); g.stroke()
      g.beginPath(); g.arc(s / 2, s / 2, s * 0.12, 0, Math.PI * 2); g.stroke()
      g.beginPath(); g.arc(12, s / 2, s * 0.3, -Math.PI / 2, Math.PI / 2); g.stroke(); g.beginPath(); g.arc(s - 12, s / 2, s * 0.3, Math.PI / 2, Math.PI * 1.5); g.stroke()
    })
    case 'track': return make(kind, 512, (g, s) => {
      g.fillStyle = '#B85C45'; g.fillRect(0, 0, s, s); g.fillStyle = '#6FA556'; g.beginPath(); g.roundRect(s * 0.18, s * 0.22, s * 0.64, s * 0.56, s * 0.25); g.fill()
      g.strokeStyle = '#F4F1E8'; g.lineWidth = 2
      for (let i = 0; i < 4; i++) { g.beginPath(); g.roundRect(s * (0.04 + i * 0.035), s * (0.06 + i * 0.04), s * (0.92 - i * 0.07), s * (0.88 - i * 0.08), s * 0.3); g.stroke() }
    })
    case 'soil': return make(kind, 256, (g, s) => { g.fillStyle = '#8A6A4A'; g.fillRect(0, 0, s, s); noise(g, s, 4000, ['#76583B', '#9C7C5A']) })
    case 'plaster': return make(kind, 256, (g, s) => { g.fillStyle = '#FFFFFF'; g.fillRect(0, 0, s, s); noise(g, s, 2500, ['#EDEDED', '#F7F7F7']) })
    case 'brick': return make(kind, 256, (g, s) => {
      g.fillStyle = '#C9C1B4'; g.fillRect(0, 0, s, s)
      const h = s / 8, w = s / 4
      for (let y = 0; y < 8; y++) for (let x = -1; x < 4; x++) { g.fillStyle = ['#FFFFFF', '#F4F0EA', '#ECE6DC'][(x + y + 3) % 3]; g.fillRect(x * w + (y % 2) * w / 2 + 2, y * h + 2, w - 4, h - 4) }
    })
    case 'marble': return make(kind, 512, (g, s) => {
      g.fillStyle = '#F4F1EC'; g.fillRect(0, 0, s, s)
      for (let i = 0; i < 26; i++) {
        let x = Math.random() * s, y = Math.random() * s; const a = Math.random() * 6
        g.strokeStyle = i % 3 ? 'rgba(150,145,138,.22)' : 'rgba(120,112,104,.35)'; g.lineWidth = 0.6 + Math.random() * 2; g.beginPath(); g.moveTo(x, y)
        for (let k = 0; k < 14; k++) { x += Math.cos(a) * 22 + (Math.random() - 0.5) * 26; y += Math.sin(a) * 22 + (Math.random() - 0.5) * 26; g.lineTo(x, y) }
        g.stroke()
      }
      g.strokeStyle = 'rgba(140,132,122,.55)'; g.lineWidth = 2; g.strokeRect(0, 0, s, s)
    })
    case 'stone': return make(kind, 512, (g, s) => {
      g.fillStyle = '#B9B2A6'; g.fillRect(0, 0, s, s)
      const rows = 6, h = s / rows
      for (let y = 0; y < rows; y++) { let x = -(y % 2) * s / 8; while (x < s) { const w = s / 5 + ((y * 7 + Math.round(x)) % 5) * s / 40; g.fillStyle = ['#FFFFFF', '#EFEAE2', '#E2DCD1', '#F6F2EC'][(y + Math.round(x / 40)) % 4]; g.beginPath(); g.roundRect(x + 3, y * h + 3, w - 6, h - 6, 9); g.fill(); x += w } }
      noise(g, s, 3500, ['#CFC8BC', '#FFFFFF'], 2)
    })
    // large outside wall tiles; light, so the wall colour shows
    case 'cladding': return make(kind, 256, (g, s) => {
      g.fillStyle = '#BDB7AD'; g.fillRect(0, 0, s, s)
      for (let y = 0; y < 4; y++) for (let x = 0; x < 2; x++) { g.fillStyle = (x + y) % 2 ? '#FFFFFF' : '#F3F0EA'; g.fillRect(x * s / 2 + 1.5, y * s / 4 + 1.5, s / 2 - 3, s / 4 - 3) }
    })
    case 'roof': return make(kind, 256, (g, s) => { g.fillStyle = '#B3AA9C'; g.fillRect(0, 0, s, s); noise(g, s, 3000, ['#A19888', '#C4BCAF'], 2) })
  }
}

/** A texture clone with its repeat set for a surface of w x d metres (tile size in metres). */
export function repeated(kind: TextureKind, w: number, d: number, tile: number): Texture {
  const key = kind + ':' + w.toFixed(2) + 'x' + d.toFixed(2) + '@' + tile
  const hit = cache.get(key)
  if (hit) return hit
  const t = texture(kind).clone()
  t.needsUpdate = true
  t.repeat.set(Math.max(1, w / tile), Math.max(1, d / tile))
  cache.set(key, t)
  return t
}
