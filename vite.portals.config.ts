import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

// One phone app on its own, for Software Updates in the RADX Control Center (docs/software-updates.md).
// The normal build (vite.config.ts) still contains both apps: that is the "original version", used until a version is published.
const product = process.env.PRODUCT || '', build = process.env.BUILD || ''
const pages: Record<string, string> = { parent_portal: 'parent.html', bus_portal: 'bus-device.html' }
if (!pages[product] || !/^[0-9a-f]{7}-\d{1,12}$/.test(build)) throw new Error('Set PRODUCT to parent_portal or bus_portal, and BUILD to <commit>-<run>.')

export default defineConfig({
  plugins: [react()],
  base: `/assets/apps/${product}/${build}/`,
  // icons and manifests stay at /transport/, because installed apps know them there
  experimental: { renderBuiltUrl: (file, { type }) => type === 'public' ? '/' + file : undefined },
  build: { outDir: `dist-portals/${product}`, emptyOutDir: true, copyPublicDir: false, assetsDir: '', rollupOptions: { input: fileURLToPath(new URL(pages[product], import.meta.url)) } },
})
