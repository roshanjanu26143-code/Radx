import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'
import { Footer, Header } from '@/components/Shell'
import { getSite, siteUrl } from '@/lib/content'
import { anek, anekExt } from './fonts'
import './globals.css'

export const revalidate = 60
export const viewport: Viewport = { colorScheme: 'only light', themeColor: '#ffb627' }
export async function generateMetadata(): Promise<Metadata> {
  const s = await getSite()
  return { metadataBase: new URL(siteUrl(s)), applicationName: s.settings.company_name, robots: s.settings.indexing_enabled ? { index: true, follow: true } : { index: false, follow: false } }
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const s = await getSite()
  return (
    <html lang="en-IN" className={`${anek.variable} ${anekExt.variable}`} data-scroll-behavior="smooth">
      <body>
        <a className="skip" href="#main">Skip to the content</a>
        {s.settings.notice && <p className="site-notice">{s.settings.notice}</p>}
        <Header site={s} />
        <main id="main">{children}</main>
        <Footer site={s} />
      </body>
    </html>
  )
}
