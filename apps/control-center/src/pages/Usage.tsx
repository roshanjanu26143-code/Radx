import { NavLink, Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { UsagePage as Limits } from './Insights'
import { UsageOverview } from './usage/Overview'
import { SchoolCards, SchoolContacts } from './usage/Schools'
import { SchoolStorage } from './usage/School'
import { StorageInvoices } from './usage/Invoices'
import { PricingRules } from './usage/Pricing'
import { TransportSchool, TransportUsage } from './usage/Transport'

const BASE = '/p/acadamix/usage'
const LINKS: [string, string, string][] = [['', 'Overview', 'storage.read'], ['schools', 'Schools', 'storage.read'], ['invoices', 'Invoices and revenue', 'billing.read'], ['pricing', 'Pricing and alerts', 'billing.read'], ['transport', 'Transport', 'usage.read'], ['contacts', 'School contacts', 'users.read'], ['limits', 'Other limits', 'usage.read']]

/** Usage, Storage & Billing. RADX sees counts, sizes and money here, never a school's files or records. */
export default function UsageModule() {
  const { can } = useAuth()
  const links = LINKS.filter(([, , perm]) => can(perm)), on = (to: string) => links.some(([x]) => x === to)
  return <div className="subs"><nav className="subnav" aria-label="Usage, storage and billing">{links.map(([to, label]) => <NavLink key={to} to={`${BASE}${to && `/${to}`}`} end={!to} className={({ isActive }) => (isActive ? 'active' : '')}>{label}</NavLink>)}</nav>
    <Routes>
      <Route index element={<UsageOverview />} /><Route path="schools" element={<SchoolCards />} /><Route path="schools/:id" element={<SchoolStorage />} />
      {on('invoices') && <Route path="invoices" element={<StorageInvoices />} />}{on('pricing') && <Route path="pricing" element={<PricingRules />} />}{on('transport') && <><Route path="transport" element={<TransportUsage />} /><Route path="transport/:id" element={<TransportSchool />} /></>}{on('contacts') && <Route path="contacts" element={<SchoolContacts />} />}{on('limits') && <Route path="limits" element={<Limits />} />}
      <Route path="*" element={<Navigate to={BASE} replace />} />
    </Routes></div>
}
