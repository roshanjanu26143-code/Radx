// Dev-only harness: mounts the signed-in app shell (or registration's plan step with ?plans) without a login.
// The backend is supplied by whoever opens it, for example a browser test that answers /rest/v1 and /functions/v1.
// Open with `npx vite` and /tests/harness/billing.html?school=SA&role=Admin&tab=Settings&page=Subscription%20%26%20Billing
import '../../src/styles.css'
import '../../src/theme.css'
import '../../src/theme-3d.css'
import '../../src/auth-bright.css'
import { createRoot } from 'react-dom/client'
import { AppUIProvider } from '../../src/components/AppUI'
import { Dashboard } from '../../src/App'
import PlanChooser from '../../src/features/subscription/PlanChooser'

const q = new URLSearchParams(window.location.search), role = q.get('role') ?? 'Admin'
document.documentElement.dataset.theme = localStorage.getItem('radx-theme') === 'dark' ? 'dark' : 'light'
createRoot(document.getElementById('root')!).render(<AppUIProvider>{q.has('plans')
  ? <div className="auth-page"><div className="auth-card" style={{ maxWidth: 900, margin: "20px auto" }}><PlanChooser onTrial={() => {}}/></div></div>
  : <Dashboard onSignOut={() => {}} schoolName="Green Valley School" schoolId={q.get('school') ?? 'SA'} userRole={role} allowedPages={['Dashboard', 'Create Student', 'Timetable', 'Marks Entry']} teacherPersonId={null}/>}</AppUIProvider>)
