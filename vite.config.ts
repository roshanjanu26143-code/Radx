import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }
const page = (name: string) => fileURLToPath(new URL(name, import.meta.url))
// The bus device and the parent portal are pages of their own, so that a phone does not load the whole management portal. vercel.json does the same in production.
const transportPages = (req: { url?: string }, _: unknown, next: () => void) => { const m = /^\/(bus-device|parent-transport|parent|install)\/?(?=$|[?#])/.exec(req.url || ''); if (m) req.url = req.url!.replace(m[0], m[1] === 'bus-device' ? '/bus-device.html' : m[1] === 'install' ? '/install.html' : '/parent.html'); next() }
export default defineConfig({
  plugins: [react(), { name: 'transport-pages', configureServer(s) { s.middlewares.use(transportPages) }, configurePreviewServer(s) { s.middlewares.use(transportPages) } }],
  build: { rollupOptions: { input: [page('index.html'), page('bus-device.html'), page('parent.html'), page('install.html')] } },
  // shown in RADX Support → App version
  define: { __APP_VERSION__: JSON.stringify(version), __APP_BUILD__: JSON.stringify((process.env.VERCEL_GIT_COMMIT_SHA || 'local').slice(0, 7)) },
})
