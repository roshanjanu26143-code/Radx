/** Sends a file straight to storage with a one-time link made by the server. The browser never holds a storage key. */
export function putFile(url: string, file: File, contentType: string, onProgress: (percent: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const x = new XMLHttpRequest(); x.open('PUT', url); x.setRequestHeader('Content-Type', contentType)
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)) }
    x.onload = () => (x.status >= 200 && x.status < 300 ? resolve() : reject(new Error(x.status === 413 ? 'The file is larger than storage allows (50 MB).' : 'Storage refused the file. Try again.')))
    x.onerror = () => reject(new Error('The upload was interrupted. Check your connection and try again.'))
    x.send(file)
  })
}
