import localFont from 'next/font/local'

export const anek = localFont({ src: './fonts/anek-latin.woff2', variable: '--anek', display: 'swap', weight: '100 800', declarations: [{ prop: 'font-stretch', value: '75% 125%' }], fallback: ['Segoe UI', 'system-ui', 'sans-serif'] })
/** Holds the rupee sign and accented letters; downloaded only when a page uses them. */
export const anekExt = localFont({ src: './fonts/anek-latin-ext.woff2', variable: '--anek-ext', display: 'swap', preload: false, weight: '100 800', declarations: [{ prop: 'font-stretch', value: '75% 125%' }, { prop: 'unicode-range', value: 'U+0100-02BA, U+1E00-1E9F, U+20A0-20C0' }], fallback: [] })
