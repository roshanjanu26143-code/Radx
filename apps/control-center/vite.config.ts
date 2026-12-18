import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'

// Build-time dependency manifest for the Dependencies page (scanned against OSV.dev by the platform-admin function).
function manifest(app: string, dir: string) {
  const pkg = JSON.parse(readFileSync(resolve(dir, 'package.json'), 'utf8'))
  const lockPath = resolve(dir, 'package-lock.json')
  const lock = existsSync(lockPath) ? JSON.parse(readFileSync(lockPath, 'utf8')) : { packages: {} }
  const names = Object.keys({ ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) })
  return {
    app,
    packages: names.map((name) => ({
      name,
      declared: (pkg.dependencies ?? {})[name] ?? (pkg.devDependencies ?? {})[name],
      version: lock.packages?.[`node_modules/${name}`]?.version ?? String((pkg.dependencies ?? {})[name] ?? (pkg.devDependencies ?? {})[name]).replace(/^[^\d]*/, ''),
      dev: !(pkg.dependencies ?? {})[name],
    })),
  }
}

export default defineConfig({
  plugins: [react()],
  define: {
    __DEPENDENCY_MANIFEST__: JSON.stringify([manifest('acadamix', resolve(__dirname, '../..')), manifest('control-center', __dirname)]),
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  build: { chunkSizeWarningLimit: 900 },
})
