import { useState } from 'react'
import { CalendarClock, X } from 'lucide-react'
import { longYear, type Current } from './api'
import type { Tab } from './parts'
import './academic-year.css'

/** Shown to the Admin on the dashboard when the year reaches its closing period. "Later" hides it until the next day. */
export default function YearNotice({ schoolId, year, open }: { schoolId: string; year: Current | null; open: (tab: Tab) => void }) {
  const key = 'radx-year-notice-' + schoolId, today = new Date().toDateString(), [hidden, setHidden] = useState(() => localStorage.getItem(key) === today)
  if (!year?.closing_due || !year.name || hidden) return null
  return <aside className="ay-notice" aria-label="Academic year closing"><CalendarClock size={24}/><p>Academic Year {longYear(year.name)} is approaching its closing period. Please prepare your school records for the next academic year.</p><div className="pg-actions"><button type="button" className="secondary-action" onClick={() => open('Overview')}>Review Academic Year Data</button><button type="button" className="secondary-action" onClick={() => open('Data Backup & Download')}>Download Complete School Records</button><button type="button" className="primary-action" onClick={() => open('Overview')}>Start Academic Year Closing</button></div><button type="button" className="fp-close" aria-label="Hide until tomorrow" title="Hide until tomorrow" onClick={() => { localStorage.setItem(key, today); setHidden(true) }}><X size={16}/></button></aside>
}
