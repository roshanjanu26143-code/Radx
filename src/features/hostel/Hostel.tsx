import { useEffect } from 'react'
import { pageLabel } from '../navigation/labels'
import { useCall, type Context, type PageProps } from './api'
import { Waiting } from './ui'
import Overview from './Overview'
import Buildings from './Buildings'
import Rooms from './Rooms'
import Allocation from './Allocation'
import Attendance from './Attendance'
import Visitors from './Visitors'
import Mess from './Mess'
import Complaints from './Complaints'
import HostelFees from './HostelFees'
import Leaves from './Leaves'
import Staff from './Staff'
import Reports from './Reports'
import Settings from './Settings'
import './hostel.css'

const PAGES: Record<string, (p: PageProps) => React.JSX.Element> = {
  'Hostel Overview': Overview, 'Hostel Buildings': Buildings, 'Rooms & Beds': Rooms, 'Hostel Allocation': Allocation, 'Hostel Attendance': Attendance, 'Hostel Visitors': Visitors, 'Food & Mess': Mess,
  'Hostel Complaints': Complaints, 'Hostel Fees': HostelFees, 'Hostel Leave': Leaves, 'Hostel Staff': Staff, 'Hostel Reports': Reports, 'Hostel Settings': Settings,
}
/** Buildings, rooms, residents, settings and rights are read once and shared by the 13 pages. */
export default function Hostel({ page, ...p }: Omit<PageProps, 'ctx' | 'reload' | 'can'> & { page: string }) {
  const { data: ctx, error, reload } = useCall<Context>(p.schoolId, 'context'), Page = PAGES[page] || Overview
  useEffect(() => { void reload() }, [page, reload]) // others may have changed beds meanwhile
  if (!ctx) return <Waiting title={pageLabel('Hostel', page)} error={error} retry={() => void reload()}/>
  return <div className="hs"><Page key={page} {...p} ctx={ctx} reload={reload} can={right => ctx.me.rights.includes(right)}/></div>
}
