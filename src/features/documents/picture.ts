/** Any picture as PNG, so Word, Excel and PDF all accept it (WebP logos included). */
export async function pictureAsPng(source: string | Blob, max = 700): Promise<{ data: string; ratio: number } | null> {
  const url = typeof source === 'string' ? source : URL.createObjectURL(source)
  try {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.src = url
    await img.decode()
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight, 1))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale)); canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
    return { data: canvas.toDataURL('image/png'), ratio: canvas.width / canvas.height }
  } catch { return null } finally { if (typeof source !== 'string') URL.revokeObjectURL(url) }
}
