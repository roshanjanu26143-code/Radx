import { NavLink, Navigate, Route, Routes } from 'react-router-dom'
import { CustomPricing, Invoices, Payments, RevenueAnalytics, SubOverview } from './subscriptions/Money'
import { PackageEditor, PackageList } from './subscriptions/Packages'
import { SchoolSubscription, SchoolSubscriptions } from './subscriptions/Schools'
import { Addons, SubHistory, TrialRules } from './subscriptions/Rules'

const LINKS = [['', 'Overview'], ['packages', 'Packages'], ['addons', 'Add-ons'], ['rules', 'Trial and rules'], ['schools', 'Schools'], ['pricing', 'Custom pricing'], ['payments', 'Payments'], ['invoices', 'Invoices'], ['analytics', 'Revenue'], ['history', 'History'], ['audit', 'Audit log']]
export default function SubscriptionsPage() {
  return <div className="subs"><nav className="subnav" aria-label="Subscription management">{LINKS.map(([to, label]) => <NavLink key={to} to={`/p/acadamix/subscriptions${to && `/${to}`}`} end={!to} className={({ isActive }) => (isActive ? 'active' : '')}>{label}</NavLink>)}</nav>
    <Routes>
      <Route index element={<SubOverview />} /><Route path="packages" element={<PackageList />} /><Route path="packages/:code" element={<PackageEditor />} /><Route path="addons" element={<Addons />} /><Route path="rules" element={<TrialRules />} />
      <Route path="schools" element={<SchoolSubscriptions />} /><Route path="schools/:id" element={<SchoolSubscription />} /><Route path="pricing" element={<CustomPricing />} /><Route path="payments" element={<Payments />} /><Route path="invoices" element={<Invoices />} />
      <Route path="analytics" element={<RevenueAnalytics />} /><Route path="history" element={<SubHistory />} /><Route path="audit" element={<SubHistory audit key="audit" />} /><Route path="*" element={<Navigate to="/p/acadamix/subscriptions" replace />} />
    </Routes></div>
}
