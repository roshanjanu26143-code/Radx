import { lazy, Suspense, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { AuthProvider, useAuth } from './auth/AuthProvider'
import { ChangePasswordScreen, LoginScreen, MfaEnrollScreen, MfaVerifyScreen, ResetPasswordScreen, SetupScreen } from './auth/AuthScreens'
import { Layout, NAV } from './components/Layout'
import { Empty, Loading } from './components/ui'

const pages = {
  Overview: lazy(() => import('./pages/Overview')),
  Schools: lazy(() => import('./pages/Schools').then((m) => ({ default: m.SchoolsPage }))),
  SchoolDetail: lazy(() => import('./pages/Schools').then((m) => ({ default: m.SchoolDetailPage }))),
  Users: lazy(() => import('./pages/Insights').then((m) => ({ default: m.UsersPage }))),
  Analytics: lazy(() => import('./pages/Insights').then((m) => ({ default: m.AnalyticsPage }))),
  Usage: lazy(() => import('./pages/Insights').then((m) => ({ default: m.UsagePage }))),
  Database: lazy(() => import('./pages/Infrastructure').then((m) => ({ default: m.DatabasePage }))),
  Storage: lazy(() => import('./pages/Infrastructure').then((m) => ({ default: m.StoragePage }))),
  Ai: lazy(() => import('./pages/Infrastructure').then((m) => ({ default: m.AiPage }))),
  Billing: lazy(() => import('./pages/Business').then((m) => ({ default: m.BillingPage }))),
  Subscriptions: lazy(() => import('./pages/Subscriptions')),
  Safety: lazy(() => import('./pages/Safety')),
  Website: lazy(() => import('./pages/Website')),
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
  const first = NAV.find((n) => can(n.perm))
  if (can('overview.read')) return <Guard perm="overview.read"><pages.Overview /></Guard>
  return first ? <Navigate to={first.to} replace /> : <Navigate to="/settings?tab=account" replace />
}

function Shell() {
  const { stage } = useAuth()
  const loc = useLocation()
  if (loc.pathname === '/setup') return <SetupScreen />
  if (loc.pathname === '/reset-password') return <ResetPasswordScreen />
  if (stage === 'loading') return <div className="auth-wrap"><Loading label="Checking your session…" /></div>
  if (stage === 'signed_out') return <LoginScreen />
  if (stage === 'mfa_enroll') return <MfaEnrollScreen />
  if (stage === 'mfa_verify') return <MfaVerifyScreen />
  if (stage === 'change_password') return <ChangePasswordScreen />
  const r = (perm: string, el: ReactNode) => <Guard perm={perm}>{el}</Guard>
  return (
    <Layout>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/" element={<FirstAllowed />} />
          <Route path="/schools" element={r('schools.read', <pages.Schools />)} />
          <Route path="/schools/:id" element={r('schools.read', <pages.SchoolDetail />)} />
          <Route path="/users" element={r('users.read', <pages.Users />)} />
          <Route path="/analytics" element={r('analytics.read', <pages.Analytics />)} />
          <Route path="/database" element={r('database.read', <pages.Database />)} />
          <Route path="/storage" element={r('storage.read', <pages.Storage />)} />
          <Route path="/ai" element={r('ai.read', <pages.Ai />)} />
          <Route path="/billing" element={r('billing.read', <pages.Billing />)} />
          <Route path="/subscriptions/*" element={r('billing.read', <pages.Subscriptions />)} />
          <Route path="/campus-safety" element={r('safety.read', <pages.Safety />)} />
          <Route path="/website/*" element={r('website.read', <pages.Website />)} />
          <Route path="/emails" element={r('emails.read', <pages.Emails />)} />
          <Route path="/connectors" element={r('connectors.read', <pages.Connectors />)} />
          <Route path="/requests" element={r('requests.read', <pages.Requests />)} />
          <Route path="/requests/:id" element={r('requests.read', <pages.RequestDetail />)} />
          <Route path="/notifications" element={r('notifications.read', <pages.Notifications />)} />
          <Route path="/security" element={r('security.read', <pages.Security />)} />
          <Route path="/dependencies" element={r('health.read', <pages.Dependencies />)} />
          <Route path="/maps" element={r('maps.read', <pages.Maps />)} />
          <Route path="/usage" element={r('usage.read', <pages.Usage />)} />
          <Route path="/logs" element={r('logs.read', <pages.Logs />)} />
          <Route path="/settings" element={<pages.Settings />} />
          <Route path="*" element={<Empty title="Page not found">This address does not exist in RADX Control Center.</Empty>} />
        </Routes>
      </Suspense>
    </Layout>
  )
}

export default function App() {
  return <BrowserRouter><AuthProvider><Shell /></AuthProvider></BrowserRouter>
}
