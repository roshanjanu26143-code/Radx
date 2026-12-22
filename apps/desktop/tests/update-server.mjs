// Local stand-in for the RADX release service, used by windows.ps1. It offers one real installer in several ways.
//   node update-server.mjs <installer.exe> <installer.exe.sig> <version>
// GET /mode/<good|tampered|badsum|claims-signed|none> chooses what the app is offered.
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
const [exe, sig, version] = process.argv.slice(2)
const file = readFileSync(exe), signature = readFileSync(sig, 'utf8').trim()
const changed = Buffer.from(file); changed[changed.length - 100] ^= 1
const sha = (b) => createHash('sha256').update(b).digest('hex')
let mode = 'none'
createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname
  console.log(mode, path)
  if (path.startsWith('/mode/')) { mode = path.slice(6); return res.end('ok') }
  if (path.startsWith('/manifest/acadamix/')) {
    if (mode === 'none') { res.writeHead(204); return res.end() }
    const body = mode === 'tampered' ? changed : file
    res.writeHead(200, { 'content-type': 'application/json' })
    return res.end(JSON.stringify({ version, url: 'http://127.0.0.1:8765/file', signature, sha256: mode === 'badsum' ? '0'.repeat(64) : sha(body), signed: mode === 'claims-signed' }))
  }
  if (path === '/file') { const body = mode === 'tampered' ? changed : file; res.writeHead(200, { 'content-length': body.length }); return res.end(body) }
  if (path.startsWith('/update/')) { res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }); return res.end(JSON.stringify({ ok: true, channel_granted: true, installed_withdrawn: false, update: null })) }
  res.writeHead(404); res.end()
}).listen(8765, '127.0.0.1', () => console.log('ready'))
