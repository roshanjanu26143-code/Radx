import { lazy, Suspense, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom'
import { AuthProvider, useAuth } from './auth/AuthProvider'
import { ChangePasswordScreen, LoginScreen, MfaEnrollScreen, MfaVerifyScreen, ResetPasswordScreen, SetupScreen } from './auth/AuthScreens'
import { Layout } from './components/Layout'
import { Empty, Loading, PageLoading } from './components/ui'
import { NAV } from './lib/nav'
import { isKind } from './lib/integrations'
import { LEGACY_ACADAMIX, ProductsProvider, useProducts } from './lib/products'

const pages = {
  Company: lazy(() => import('./pages/Company').then((m) => ({ default: m.CompanyOverview }))),
  Products: lazy(() => import('./pages/Products').then((m) => ({ default: m.ProductsPage }))),
  ProductHome: lazy(() => import('./pages/Products').then((m) => ({ default: m.ProductHome }))),
  Integrations: lazy(() => import('./pages/Integrations')),
  Overview: lazy(() => import('./pages/Overview')),
  Schools: lazy(() => import('./pages/Schools').then((m) => ({ default: m.SchoolsPage }))),
  SchoolDetail: lazy(() => import('./pages/Schools').then((m) => ({ default: m.SchoolDetailPage }))),
  Users: lazy(() => import('./pages/Insights').then((m) => ({ default: m.UsersPage }))),
  Analytics: lazy(() => import('./pages/Insights').then((m) => ({ default: m.AnalyticsPage }))),
  Usage: lazy(() => import('./pages/Usage')),
  Database: lazy(() => import('./pages/Infrastructure').then((m) => ({ default: m.DatabasePage }))),
  Ai: lazy(() => import('./pages/Infrastructure').then((m) => ({ default: m.AiPage }))),
  Billing: lazy(() => import('./pages/Business').then((m) => ({ default: m.BillingPage }))),
  Subscriptions: lazy(() => import('./pages/Subscriptions')),
  Safety: lazy(() => import('./pages/Safety')),
  Website: lazy(() => import('./pages/Website')),
  Software: lazy(() => import('./pages/Software')),
  Emails: lazy(() => import('./pages/Business').then((m) => ({ default: m.EmailsPage }))),
  Connectors: lazy(() => import('./pages/Business').then((m) => ({ default: m.ConnectorsPage }))),
  Requests: lazy(() => import('./pages/Operations').then((m) => ({ default: m.RequestsPage }))),
  RequestDetail: lazy(() => import('./pages/Operations').then((m) => ({ default: m.RequestDetailPage }))),
  Notifications: lazy(() => import('./pages/Operations').then((m) => ({ default: m.NotificationsPage }))),
  Security: lazy(() => import('./pages/Operations').then((m) => ({ default: m.SecurityPage }))),
  Dependencies: lazy(() => import('./pages/Operations').then((m) => ({ default: m.DependenciesPage }))),
  Maps: lazy(() => import('./pages/Admin').then((m) => ({ default: m.MapsPage }))),
  Logs: lazy(() => import('./pages/Admin').then((m) => ({ default: m.LogsPage }))),
  Settings: lazy(() => import('./pages/Admin').then((m) => ({ default: m.SettingsPage }))),
}

function Guard({ perm, children }: { perm: string; children: ReactNode }) {
  const { can } = useAuth()
  if (!can(perm)) return <Empty title="Not available for your role">Your administrator role does not include access to this area. Ask the Super Owner if you need it.</Empty>
  return <>{children}</>
}

function FirstAllowed() {
  const { can } = useAuth()
  if (can('overview.read')) return <pages.Company />
  const first = NAV.find((n) => n.to !== '/' && (!n.perm || can(n.perm)))
  return first ? <Navigate to={first.to} replace /> : <Navigate to="/settings?tab=account" replace />
}

/** Old single-product addresses (for example /schools/X in a notification) now live under /p/acadamix. */
function Legacy() {
  const loc = useLocation()
  return <Navigate to={`/p/acadamix${loc.pathname}${loc.search}${loc.hash}`} replace />
}

/** A product that exists in the registry but has no Control Center screens yet. */
function ProductRoute() {
  const { slug = '' } = useParams()
  const { products } = useProducts()
  if (!products) return <PageLoading />
  const p = products.find((x) => x.slug === slug)
  if (!p) return <Empty title="Product not found">There is no RADX product with this address. See Products for the full list.</Empty>
  return <pages.ProductHome product={p} />
}

/** The database, storage or hosting project of any product. */
function IntegrationRoute() {
  const { slug = '', kind = '' } = useParams()
  const { products } = useProducts()
  if (!products) return <PageLoading />
  const p = products.find((x) => x.slug === slug)
  if (!p || !isKind(kind)) return <Empty title="Page not found">This address does not exist in RADX Control Center.</Empty>
  return <pages.Integrations key={`${slug}/${kind}`} product={p} kind={kind} />
}

function Shell() {
  const { stage } = useAuth()
  const loc = useLocation()
  if (loc.pathname === '/setup') return <SetupScreen />
  if (loc.pathname === '/reset-password') return <ResetPasswordScreen />
  if (stage === 'loading') return <div className="auth-wait"><Loading label="Checking your session…" /></div>
  if (stage === 'signed_out') return <LoginScreen />
  if (stage === 'mfa_enroll') return <MfaEnrollScreen />
  if (stage === 'mfa_verify') return <MfaVerifyScreen />
  if (stage === 'change_password') return <ChangePasswordScreen />
  const r = (perm: string, el: ReactNode) => <Guard perm={perm}>{el}</Guard>
  return (
    <ProductsProvider><Layout>
      <Suspense fallback={<PageLoading />}>
        <Routes>
          <Route path="/" element={<FirstAllowed />} />
          <Route path="/products" element={<pages.Products />} />
          {/* Acadamix: the first RADX product. Its screens are listed in lib/products.tsx. */}
          <Route path="/p/acadamix" element={r('overview.read', <pages.Overview />)} />
          <Route path="/p/acadamix/schools" element={r('schools.read', <pages.Schools />)} />
          <Route path="/p/acadamix/schools/:id" element={r('schools.read', <pages.SchoolDetail />)} />
          <Route path="/p/acadamix/users" element={r('users.read', <pages.Users />)} />
          <Route path="/p/acadamix/analytics" element={r('analytics.read', <pages.Analytics />)} />
          <Route path="/p/acadamix/ai" element={r('ai.read', <pages.Ai />)} />
          <Route path="/p/acadamix/billing" element={r('billing.read', <pages.Billing />)} />
          <Route path="/p/acadamix/subscriptions/*" element={r('billing.read', <pages.Subscriptions />)} />
          <Route path="/p/acadamix/campus-safety" element={r('safety.read', <pages.Safety />)} />
          <Route path="/p/acadamix/connectors" element={r('connectors.read', <pages.Connectors />)} />
          <Route path="/p/acadamix/requests" element={r('requests.read', <pages.Requests />)} />
          <Route path="/p/acadamix/requests/:id" element={r('requests.read', <pages.RequestDetail />)} />
          <Route path="/p/acadamix/maps" element={r('maps.read', <pages.Maps />)} />
          <Route path="/p/acadamix/usage/*" element={r('storage.read', <pages.Usage />)} />
          <Route path="/p/:slug/integrations/:kind" element={r('connectors.read', <IntegrationRoute />)} />
          {/* Any other product: its home page until it gets its own screens. */}
          <Route path="/p/:slug" element={<ProductRoute />} />
          {LEGACY_ACADAMIX.map((l) => <Route key={l} path={`/${l}/*`} element={<Legacy />} />)}
          <Route path="/website/*" element={r('website.read', <pages.Website />)} />
          <Route path="/software-updates" element={r('releases.read', <pages.Software />)} />
          <Route path="/emails" element={r('emails.read', <pages.Emails />)} />
          <Route path="/notifications" element={r('notifications.read', <pages.Notifications />)} />
          <Route path="/security" element={r('security.read', <pages.Security />)} />
          <Route path="/dependencies" element={r('health.read', <pages.Dependencies />)} />
          <Route path="/database" element={r('database.read', <pages.Database />)} />
          <Route path="/storage" element={<Navigate to="/p/acadamix/usage" replace />} />
          <Route path="/logs" element={r('logs.read', <pages.Logs />)} />
          <Route path="/settings" element={<pages.Settings />} />
          <Route path="*" element={<Empty title="Page not found">This address does not exist in RADX Control Center.</Empty>} />
        </Routes>
      </Suspense>
    </Layout></ProductsProvider>
  )
}

export default function App() {
  return <BrowserRouter><AuthProvider><Shell /></AuthProvider></BrowserRouter>
}
