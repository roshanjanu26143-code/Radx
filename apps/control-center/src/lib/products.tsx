import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import {
  BarChart3, Building2, Cctv, Cpu, CreditCard, Database, Gauge, HardDrive, Inbox, LayoutDashboard, Map as MapIcon, Package, Plug, Server, Users,
} from 'lucide-react'
import { api } from './api'

/**
 * RADX is the parent company; every app it sells is a "product". The list of products lives in the database
 * (public.release_products, shared with releases and the public website). This file only says which Control Center
 * screens exist for each product. A product added in Control Center but not built yet has no screens here and gets
 * an honest "no console yet" page; once its app exists, add its screens below and nothing else needs to change.
 */
export type Product = {
  id: string; slug: string; name: string; tagline: string; status: 'live' | 'in_development' | 'planned' | 'retired'
  app_url: string | null; customer_label: string; accent_color: string | null; launched_at: string | null; is_public: boolean
  sort_order: number; created_at: string; updated_at: string
  customers: { total: number; active: number; suspended: number } | null
  latest_release: string | null; releases_published: number; downloads_30d: number
}

export type NavItem = { to: string; label: string; icon: typeof Gauge; perm: string; group: string }  // group: the heading it stands under in the menu

export const productBase = (slug: string) => `/p/${slug}`

/** Screens per product. Paths are relative to /p/<slug>. */
export const PRODUCT_CONSOLES: Record<string, NavItem[]> = {
  acadamix: [
    { to: '', label: 'Overview', icon: LayoutDashboard, perm: 'overview.read', group: '' },
    { to: '/analytics', label: 'Analytics', icon: BarChart3, perm: 'analytics.read', group: '' },
    { to: '/schools', label: 'Schools', icon: Building2, perm: 'schools.read', group: 'Customers' },
    { to: '/users', label: 'Users', icon: Users, perm: 'users.read', group: 'Customers' },
    { to: '/requests', label: 'Requests', icon: Inbox, perm: 'requests.read', group: 'Customers' },
    { to: '/maps', label: 'Map', icon: MapIcon, perm: 'maps.read', group: 'Customers' },
    { to: '/subscriptions', label: 'Subscriptions', icon: Package, perm: 'billing.read', group: 'Money' },
    { to: '/billing', label: 'Payments', icon: CreditCard, perm: 'billing.read', group: 'Money' },
    { to: '/usage', label: 'Usage and storage', icon: Gauge, perm: 'storage.read', group: 'Money' },
    { to: '/ai', label: 'AI and agents', icon: Cpu, perm: 'ai.read', group: 'Services' },
    { to: '/campus-safety', label: 'Campus Safety', icon: Cctv, perm: 'safety.read', group: 'Services' },
    { to: '/connectors', label: 'Connectors', icon: Plug, perm: 'connectors.read', group: 'Services' },
  ],
}

/** Every product has these: the database, storage and hosting project that belongs to it. */
export const INTEGRATION_PAGES: NavItem[] = [
  { to: '/integrations/database', label: 'Database', icon: Database, perm: 'connectors.read', group: 'Integrations' },
  { to: '/integrations/storage', label: 'Storage', icon: HardDrive, perm: 'connectors.read', group: 'Integrations' },
  { to: '/integrations/hosting', label: 'Hosting', icon: Server, perm: 'connectors.read', group: 'Integrations' },
]

/** Acadamix paths used before the Control Center became multi-product. Old links (notifications, bookmarks) are redirected. */
export const LEGACY_ACADAMIX = ['schools', 'users', 'analytics', 'subscriptions', 'billing', 'requests', 'ai', 'campus-safety', 'connectors', 'maps', 'usage']

/** Link to an Acadamix screen, for pages that belong to Acadamix. */
export const ax = (path: string) => `${productBase('acadamix')}${path}`

export const STATUS_LABEL: Record<Product['status'], string> = { live: 'Live', in_development: 'In development', planned: 'Planned', retired: 'Retired' }

type Ctx = { products: Product[] | null; canManage: boolean; error: string | null; reload: () => Promise<void> }
const ProductsContext = createContext<Ctx>({ products: null, canManage: false, error: null, reload: async () => {} })

export function ProductsProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<Omit<Ctx, 'reload'>>({ products: null, canManage: false, error: null })
  const reload = useCallback(async () => {
    try {
      const r = await api<{ can_manage: boolean; products: Product[] }>('products.list')
      setState({ products: r.products, canManage: r.can_manage, error: null })
    } catch (e) {
      setState((s) => ({ ...s, products: s.products ?? [], error: e instanceof Error ? e.message : 'Could not load products' }))
    }
  }, [])
  useEffect(() => { reload() }, [reload])
  return <ProductsContext.Provider value={{ ...state, reload }}>{children}</ProductsContext.Provider>
}

export const useProducts = () => useContext(ProductsContext)

/** The product name without the company in front, for tight places. */
export const shortName = (p: Product) => p.name.replace(/^RADX\s+/i, '')

