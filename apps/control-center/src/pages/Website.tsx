import { NavLink, Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { Content, PageEditor, Product, WebsiteSettings } from './website/Content'
import { Analytics, Channels, Downloads, History, Notes, ReleaseDetail, Versions } from './website/Releases'

/** Website & Application Releases: the public RADX website and the official Windows versions of RADX products. */
const LINKS: [string, string, string][] = [
  ['content', 'Website Content', 'website.read'], ['products', 'Product Management', 'website.read'], ['downloads', 'Download Management', 'releases.read'], ['versions', 'Version Management', 'releases.read'],
  ['notes', 'Release Notes', 'releases.read'], ['channels', 'Release Channels', 'releases.read'], ['analytics', 'Download Analytics', 'releases.read'], ['history', 'Release History', 'releases.read'], ['settings', 'Website Settings', 'website.read'],
]
export default function WebsitePage() {
  const { can } = useAuth(); const links = LINKS.filter(([, , perm]) => can(perm)); const releases = can('releases.read')
  return <div className="subs"><nav className="subnav wrap" aria-label="Website and application releases">{links.map(([to, label]) => <NavLink key={to} to={`/website/${to}`} className={({ isActive }) => (isActive ? 'active' : '')}>{label}</NavLink>)}</nav>
    <Routes>
      <Route path="content" element={<Content />} /><Route path="content/:key" element={<PageEditor />} /><Route path="products" element={<Product />} /><Route path="settings" element={<WebsiteSettings />} />
      {releases && <><Route path="downloads" element={<Downloads />} /><Route path="versions" element={<Versions />} /><Route path="versions/:id" element={<ReleaseDetail />} /><Route path="notes" element={<Notes />} /><Route path="channels" element={<Channels />} />
        <Route path="analytics" element={<Analytics />} /><Route path="history" element={<History />} /></>}
      <Route path="*" element={<Navigate to="/website/content" replace />} />
    </Routes></div>
}
