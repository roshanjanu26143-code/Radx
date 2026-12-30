import { Activity, Bell, Boxes, CloudDownload, Database, FileText, Globe, LayoutDashboard, Mail, Settings, ShieldAlert } from 'lucide-react'
import { INTEGRATION_PAGES, PRODUCT_CONSOLES, productBase, shortName, type NavItem, type Product } from './products'

/** Company-wide screens: they cover RADX as a whole, whatever the product. Product screens live in lib/products.tsx. */
export const NAV: NavItem[] = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, perm: 'overview.read', group: 'Company' },
  { to: '/products', label: 'Products', icon: Boxes, perm: '', group: 'Company' },
  { to: '/software-updates', label: 'Software Updates', icon: CloudDownload, perm: 'releases.read', group: 'Company' },
  { to: '/website', label: 'Website and releases', icon: Globe, perm: 'website.read', group: 'Company' },
  { to: '/emails', label: 'Emails', icon: Mail, perm: 'emails.read', group: 'Company' },
  { to: '/notifications', label: 'Notifications', icon: Bell, perm: 'notifications.read', group: 'Operations' },
  { to: '/dependencies', label: 'System health', icon: Activity, perm: 'health.read', group: 'Operations' },
  { to: '/security', label: 'Security Center', icon: ShieldAlert, perm: 'security.read', group: 'Operations' },
  { to: '/logs', label: 'System logs', icon: FileText, perm: 'logs.read', group: 'Operations' },
  { to: '/database', label: 'Database', icon: Database, perm: 'database.read', group: 'Operations' },
  { to: '/settings', label: 'Platform settings', icon: Settings, perm: 'settings.read', group: 'Operations' },
]

/** An area is one entry on the far left: the company, one product, or operations. Its pages are listed beside it. */
export type Area = { id: string; label: string; title: string; hint: string; product?: Product; items: NavItem[] }

export function areas(products: Product[] | null, can: (perm: string) => boolean): Area[] {
  const allowed = (n: NavItem) => !n.perm || can(n.perm), plain = (group: string) => NAV.filter((n) => n.group === group && allowed(n)).map((n) => ({ ...n, group: '' }))
  const consoles = (products ?? []).filter((p) => p.status !== 'retired').map((p): Area => ({
    id: p.slug, label: shortName(p), title: p.name, hint: p.tagline, product: p,
    items: [...(PRODUCT_CONSOLES[p.slug] ?? [{ to: '', label: 'Product home', icon: Boxes, perm: '', group: '' }]), ...INTEGRATION_PAGES].filter(allowed).map((n) => ({ ...n, to: productBase(p.slug) + n.to })),
  }))
  return [
    { id: 'company', label: 'Company', title: 'RADX', hint: 'Everything that covers all products', items: plain('Company') },
    ...consoles,
    { id: 'operations', label: 'Operations', title: 'Operations', hint: 'Health, safety and settings', items: plain('Operations') },
  ].filter((a) => a.items.length)
}

export const matches = (n: NavItem, path: string) => path === n.to || (n.to !== '/' && path.startsWith(`${n.to}/`))
/** The area and page an address belongs to. The longest match wins, so a school page belongs to Schools and not to Overview. */
export function locate(list: Area[], path: string): { area?: Area; page?: NavItem } {
  let area: Area | undefined, page: NavItem | undefined
  for (const a of list) for (const n of a.items) if (matches(n, path) && n.to.length >= (page?.to.length ?? 0)) { area = a; page = n }
  return { area: area ?? list.find((a) => path.startsWith(`/p/${a.id}`)), page }
}
