import { lazy, Suspense } from 'react'
const TimetableScheduler = lazy(() => import('./TimetableScheduler'))
const SubjectManagement = lazy(() => import('./SubjectManagement'))

type Standard = { name: string; sections: string[]; groups?: string[]; groupSections?: Record<string, string[]> }
type Teacher = { id: string; name: string; range?: string; subject?: string }
type Props = { schoolId: string; schoolName?: string; academicYear: string; standards: Standard[]; teachers: Teacher[]; page: string; userRole: string; allowedPages: string[]; notify: (message: string) => void }

// Academic → Subjects and Academic → Timetable. The old combined subject/timetable editor was removed;
// each page now has one implementation.
export default function AcademicPlanning({ schoolId, schoolName = '', academicYear, standards, teachers, page, userRole, allowedPages }: Props) {
  const canManage = userRole === 'Admin' || (userRole !== 'Teacher' && allowedPages.includes(page))
  if (page === 'Subjects') return <Suspense fallback={<section className="workspace-panel"><p>Loading subjects…</p></section>}><SubjectManagement schoolId={schoolId} schoolName={schoolName} academicYear={academicYear} standards={standards} canManage={canManage}/></Suspense>
  return <Suspense fallback={<section className="workspace-panel"><p>Loading timetable…</p></section>}><TimetableScheduler schoolId={schoolId} schoolName={schoolName} academicYear={academicYear} standards={standards} teachers={teachers} canManage={canManage} isAdmin={userRole === 'Admin'}/></Suspense>
}
