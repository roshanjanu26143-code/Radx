// Dev-only harness: mounts School Design for a made-up school, with an in-memory stand-in for the Supabase tables.
// Open with `npx vite` and /tests/harness/school-design.html.
import '../../src/theme.css'
import '../../src/styles.css'
import {createRoot} from 'react-dom/client'

const names = ['Aarav', 'Diya', 'Ishaan', 'Kavya', 'Rohan', 'Meera', 'Arjun', 'Saanvi', 'Vihaan', 'Ananya', 'Karthik', 'Nila', 'Pranav', 'Riya', 'Surya', 'Tara']
const sizes: [string, string, number][] = [['Grade 6', 'A', 38], ['Grade 6', 'B', 36], ['Grade 7', 'A', 40], ['Grade 7', 'B', 34], ['Grade 8', 'A', 42], ['Grade 9', 'A', 39], ['Grade 10', 'A', 46]]
const people = sizes.flatMap(([std, sec, n]) => Array.from({length: n}, (_, i) => ({person_id: std + sec + i, full_name: names[i % 16] + ' ' + 'KRSMPVN'[i % 7] + '.', record_type: 'Student', details: {joining_standard: std, section: sec, roll_number: String(i + 1), admission_number: 'ADM' + i}})))
const real = window.fetch.bind(window), json = (b: unknown, status = 200) => new Response(JSON.stringify(b), {status, headers: {'content-type': 'application/json'}})
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
  if (!url.pathname.startsWith('/rest/v1/')) return real(input, init)
  const table = url.pathname.slice(9)
  if (init?.method && init.method !== 'GET') return table === 'school_exam_rooms' && init.method === 'POST' ? json({id: crypto.randomUUID()}) : json([])
  if (table === 'school_people') return json(url.searchParams.get('record_type') === 'eq.Student' ? people : [])
  if (table.startsWith('school_design_projects')) return json([])
  return json([])
}
if (new URLSearchParams(location.search).get('theme') === 'dark') { document.documentElement.dataset.theme = 'dark'; document.documentElement.classList.add('dark') }
const {default: SchoolDesign} = await import('../../src/features/school-design/SchoolDesign')
const {useDesign} = await import('../../src/features/school-design/store')
;(window as unknown as {__design: typeof useDesign}).__design = useDesign
const standards = [...new Set(sizes.map(s => s[0]))].map(name => ({name, sections: sizes.filter(s => s[0] === name).map(s => s[1])}))
createRoot(document.getElementById('root')!).render(<div style={{padding: 16}}><SchoolDesign schoolId="DEMO" schoolName="Green Valley School" standards={standards}/></div>)
