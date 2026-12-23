import { fileURLToPath } from 'node:url'

const api = new URL(process.env.RADX_SITE_API ?? 'https://rofbsjdsxqwbccnoyvyp.supabase.co/functions/v1/radx-site')
const dev = process.env.NODE_ENV === 'development'
// Next.js puts small inline scripts in static pages, so inline scripts stay allowed. No other origin may run code here.
const csp = ["default-src 'self'", `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`, "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "font-src 'self'", `connect-src 'self'${dev ? ' ws:' : ''}`, "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'", "object-src 'none'"].join('; ')

/** @type {import('next').NextConfig} */
export default {
  poweredByHeader: false,
  turbopack: { root: fileURLToPath(new URL('.', import.meta.url)) },
  // Only for a test server on this computer; Next.js otherwise refuses pictures from private addresses.
  images: { dangerouslyAllowLocalIP: api.hostname === '127.0.0.1', formats: ['image/avif', 'image/webp'], qualities: [75, 85], remotePatterns: [{ protocol: api.protocol.slice(0, -1), hostname: api.hostname, port: api.port, pathname: '/storage/v1/object/public/radx-website/**' }] },
  // Addresses from before every product had its own pages. The Windows app opens /release-notes.
  async redirects() {
    return ['versions', 'release-notes', 'release-notes/:version'].map((p) => ({ source: `/${p}`, destination: `/acadamix/${p}`, permanent: false }))
  },
  async headers() {
    return [{ source: '/:path*', headers: [
      { key: 'Content-Security-Policy', value: csp }, { key: 'X-Content-Type-Options', value: 'nosniff' }, { key: 'X-Frame-Options', value: 'DENY' }, { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' }, { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' }, { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' }] }]
  },
}
