import { useMemo, useState, type FormEvent } from 'react'
import {
  Activity, ArrowRight, BookOpen, Bot, Bus, CalendarDays, CheckCircle2,
  ClipboardCheck, GraduationCap, RefreshCw, Send, ShieldAlert,
  Sparkles, Users, Wallet,
} from 'lucide-react'
import './SchoolAIAssistant.css'

type SchoolPerson = { id: string; type: string; name: string; details: Record<string, string> }
type Standard = { name: string; sections: string[]; groups?: string[]; groupSections?: Record<string, string[]> }
type Route = { name: string; start: string; stops: string[]; end: string }
type BusRecord = { number: string; driver: string; cleaner: string; route: string }
type Message = { role: 'assistant' | 'user'; text: string }

type Props = {
  schoolName: string
  schoolId: string
  academicYear: string
  people: SchoolPerson[]
  standards: Standard[]
  routes: Route[]
  buses: BusRecord[]
  onNavigate: (parent: string, child: string) => void
}

const quickPrompts = [
  'Give me a school overview',
  'Simulate timetable generation',
  'Simulate exam planning and invigilators',
  'Analyse teacher availability',
  'Show attendance and performance insights',
]

export default function SchoolAIAssistant({ schoolName, schoolId, academicYear, people, standards, routes, buses, onNavigate }: Props) {
  const [messages, setMessages] = useState<Message[]>([
    { role: 'assistant', text: `Hello! I’m the ${schoolName || 'school'} AI assistant. I can review the school records currently available in this workspace, explain readiness, and suggest next steps. What would you like to analyse?` },
  ])
  const [prompt, setPrompt] = useState('')
  const [activeModule, setActiveModule] = useState('Overview')
  const [analysed, setAnalysed] = useState(false)

  const students = useMemo(() => people.filter(person => person.type === 'Student'), [people])
  const teachers = useMemo(() => people.filter(person => person.type === 'Teacher'), [people])
  const staff = useMemo(() => people.filter(person => person.type === 'Staff' || person.type === 'Driver & Cleaner'), [people])
  const assignedStudents = students.filter(person => person.details.section && person.details.joining_standard)
  const teacherRanges = teachers.filter(person => person.details.teaching_range)
  const standardsWithSections = standards.filter(row => row.name === 'Standard 11' || row.name === 'Standard 12'
    ? Object.values(row.groupSections || {}).some(items => items.length > 0)
    : row.sections.length > 0)
  const attendanceRecords = people.filter(person => person.type === 'Student' && person.details.attendance_status)
  const modules = [
    { name: 'Academic', icon: BookOpen, status: standardsWithSections.length ? 'Records found' : 'Needs setup', detail: `${standardsWithSections.length} standards have sections configured`, action: () => onNavigate('Academic', 'Standards') },
    { name: 'People', icon: Users, status: teachers.length ? 'Records found' : 'Needs setup', detail: `${teachers.length} teachers · ${students.length} students`, action: () => onNavigate('Peoples', 'Teachers') },
    { name: 'Examinations', icon: CalendarDays, status: 'Review available', detail: 'Exam schedule and invigilation planning', action: () => onNavigate('Academic', 'Exam Schedule') },
    { name: 'Attendance', icon: ClipboardCheck, status: attendanceRecords.length ? 'Records found' : 'Awaiting records', detail: attendanceRecords.length ? `${attendanceRecords.length} student attendance statuses found` : 'No live attendance statuses in the loaded records', action: () => onNavigate('Academic', 'Attendance Reports') },
    { name: 'Finance', icon: Wallet, status: 'Review available', detail: 'Fees and collection review', action: () => onNavigate('Finance', 'Finance') },
    { name: 'Transport', icon: Bus, status: routes.length || buses.length ? 'Records found' : 'Needs setup', detail: `${routes.length} routes · ${buses.length} buses`, action: () => onNavigate('Transport', 'Routes') },
  ]

  const answerFor = (question: string) => {
    const q = question.toLowerCase()
    if (q.includes('overview') || q.includes('summary') || q.includes('school')) {
      return `Here is the current workspace snapshot for ${schoolName}: ${students.length} student records, ${teachers.length} teacher records, ${staff.length} staff / driver records, ${standards.length} standards, ${routes.length} routes and ${buses.length} buses. ${assignedStudents.length} students currently have both a standard and section recorded. These figures come from the records loaded in this session.`
    }
    if (q.includes('teacher') || q.includes('availability') || q.includes('workload')) {
      const ranges = teacherRanges.reduce<Record<string, number>>((acc, teacher) => { const key = teacher.details.teaching_range || 'Not configured'; acc[key] = (acc[key] || 0) + 1; return acc }, {})
      const rangeText = Object.entries(ranges).map(([range, count]) => `${range}: ${count}`).join('; ')
      return `${teachers.length} teacher profiles are loaded. ${teacherRanges.length} have a teaching range configured. ${rangeText || 'No teaching ranges are configured yet.'} A real free-period and clash analysis needs the saved teacher timetable; this frontend preview does not claim to know live availability.`
    }
    if (q.includes('timetable') && (q.includes('generate') || q.includes('simulate') || q.includes('draft'))) {
      return `Timetable simulation prepared for ${academicYear}. Inputs currently visible: ${standards.length} standards, ${teachers.length} teacher profiles and ${standardsWithSections.length} standards with sections. Before a valid timetable can be generated, subject period quotas, teacher-subject allotments, room availability and the weekly time grid must be checked. No timetable has been created or saved; the real constraint solver will be connected in a later phase.`
    }
    if (q.includes('academic') || q.includes('subject') || q.includes('timetable') || q.includes('standard')) {
      const noSections = standards.filter(row => !standardsWithSections.includes(row)).map(row => row.name)
      return `${standards.length} standards are configured; ${standardsWithSections.length} have at least one section. ${noSections.length ? 'Standards without sections: ' + noSections.join(', ') + '.' : 'Every standard has at least one section.'} Subject coverage and timetable clashes can be checked once the timetable and subject allocation records are available to this assistant.`
    }
    if (q.includes('attendance') || q.includes('performance')) {
      return attendanceRecords.length
        ? `I found ${attendanceRecords.length} student records with an attendance status field. The current workspace does not expose a complete attendance history or marks dataset to this preview, so I will not invent attendance percentages or performance rankings.`
        : 'No attendance status fields were found in the loaded student profiles. Open Academic → Attendance Reports to review actual attendance data. Performance analysis will need saved exam marks.'
    }
    if (q.includes('transport') || q.includes('bus') || q.includes('route')) {
      return `Transport setup currently contains ${routes.length} routes and ${buses.length} buses. ${buses.filter(bus => bus.route).length} buses have a route selected. Driver assignments and live GPS positions need to be verified in the Transport module; this assistant preview does not fabricate live locations.`
    }
    if (q.includes('exam') && (q.includes('simulate') || q.includes('plan') || q.includes('generate'))) {
      return `Exam planning simulation reviewed ${standards.length} configured standards and ${teachers.length} teacher profiles. A real draft needs examination dates, subject schedules, room capacity, student section lists and teacher timetable availability. Head of Standard supervisors must be selected only from the eligible leadership list. This preview does not allocate or save invigilators.`
    }
    if (q.includes('exam') || q.includes('invigilator') || q.includes('supervisor')) {
      return 'Exam planning can use the configured standards, sections, subjects, rooms and teacher timetable. In this frontend preview I can outline the workflow, but I cannot confirm invigilator availability until the saved teacher schedule is available.'
    }
    if (q.includes('fee') || q.includes('finance') || q.includes('collection')) {
      return 'The Finance module is available in the school workspace. This AI preview has not loaded fee ledgers or payment transactions, so I will not estimate collections or outstanding balances.'
    }
    return 'I can help review academic setup, teacher records, timetable readiness, examination planning, attendance, student performance, finance and transport. Try one of the suggested questions, or open a module to inspect its saved records.'
  }

  const sendMessage = (event?: FormEvent, text = prompt) => {
    event?.preventDefault()
    const clean = text.trim()
    if (!clean) return
    setMessages(current => [...current, { role: 'user', text: clean }, { role: 'assistant', text: answerFor(clean) }])
    setPrompt('')
  }

  const runAnalysis = () => {
    setAnalysed(true)
    setMessages(current => [...current, { role: 'assistant', text: `School readiness scan completed for ${academicYear}. I reviewed the records currently loaded: ${students.length} students, ${teachers.length} teachers, ${standardsWithSections.length}/${standards.length} standards with sections, and ${routes.length} transport routes. Next priority: complete missing class sections and teacher teaching-range details, then verify subject allocations and the timetable. This is a local rules-based preview, not a live AI model or database audit.` }])
  }

  return <div className="school-ai">
    <section className="school-ai-hero">
      <div className="school-ai-hero-copy">
        <span className="school-ai-eyebrow"><Sparkles size={14}/> RADX INTELLIGENCE</span>
        <h2>Meet your School AI</h2>
        <p>A school-wide assistant to explore records, spot setup gaps and guide everyday decisions across ACADAMIX.</p>
        <div className="school-ai-hero-actions">
          <button type="button" className="school-ai-primary" onClick={runAnalysis}><Sparkles size={16}/> Run school analysis</button>
          <span className="school-ai-status"><i/> Frontend simulation</span>
        </div>
      </div>
      <div className="school-ai-orb"><div className="school-ai-orb-core"><Bot size={38}/></div><span className="orb-dot dot-one"/><span className="orb-dot dot-two"/><span className="orb-dot dot-three"/></div>
      <div className="school-ai-school-meta"><span>{schoolName || 'School workspace'}</span><b>{schoolId}</b><small>Academic year {academicYear}</small></div>
    </section>

    <div className="school-ai-metrics">
      <article><span><GraduationCap size={17}/></span><small>Students</small><b>{students.length}</b><em>Loaded records</em></article>
      <article><span><Users size={17}/></span><small>Teachers</small><b>{teachers.length}</b><em>{teacherRanges.length} with teaching range</em></article>
      <article><span><BookOpen size={17}/></span><small>Standards ready</small><b>{standardsWithSections.length}<i>/{standards.length}</i></b><em>With sections</em></article>
      <article><span><Bus size={17}/></span><small>Transport</small><b>{routes.length + buses.length}</b><em>{routes.length} routes · {buses.length} buses</em></article>
    </div>

    <div className="school-ai-layout">
      <section className="school-ai-main">
        <div className="school-ai-section-heading"><div><span>INTELLIGENCE CENTRE</span><h3>Explore school modules</h3></div><button type="button" onClick={() => { setActiveModule('Overview'); setAnalysed(false) }}><RefreshCw size={14}/> Reset view</button></div>
        <div className="school-ai-module-grid">
          {modules.map(module => { const Icon = module.icon; return <button type="button" className={'school-ai-module ' + (activeModule === module.name ? 'selected' : '')} key={module.name} onClick={() => { setActiveModule(module.name); module.action() }}>
            <span className="school-ai-module-icon"><Icon size={19}/></span><span className="school-ai-module-title">{module.name}</span><span className="school-ai-module-detail">{module.detail}</span><span className="school-ai-module-status">{module.status}<ArrowRight size={13}/></span>
          </button> })}
        </div>
        <div className="school-ai-insight-card">
          <div className="school-ai-section-heading"><div><span>AI RECOMMENDATIONS</span><h3>{analysed ? 'Latest school scan' : 'Suggested next steps'}</h3></div><span className="school-ai-tag">Rule-based preview</span></div>
          <div className="school-ai-recommendations">
            <article><span className="recommendation-icon warning"><ShieldAlert size={17}/></span><div><b>Complete class setup</b><p>{standards.length - standardsWithSections.length} standards currently have no sections configured.</p><button type="button" onClick={() => onNavigate('Academic', 'Standards')}>Review standards <ArrowRight size={13}/></button></div></article>
            <article><span className="recommendation-icon info"><Users size={17}/></span><div><b>Verify teacher teaching ranges</b><p>{teachers.length - teacherRanges.length} teacher profiles are missing a teaching-range value.</p><button type="button" onClick={() => onNavigate('Peoples', 'Teachers')}>Review teachers <ArrowRight size={13}/></button></div></article>
            <article><span className="recommendation-icon success"><CheckCircle2 size={17}/></span><div><b>Student section allocation</b><p>{assignedStudents.length} of {students.length} loaded students have a standard and section recorded.</p><button type="button" onClick={() => onNavigate('Academic', 'Standards')}>Review allotment <ArrowRight size={13}/></button></div></article>
          </div>
        </div>
      </section>

      <aside className="school-ai-chat-card">
        <div className="school-ai-chat-head"><div className="school-ai-chat-avatar"><Bot size={19}/></div><div><b>Ask School AI</b><span><i/> Ready to assist</span></div><span className="school-ai-chat-spark"><Sparkles size={16}/></span></div>
        <div className="school-ai-chat-context">Answers use the school records currently loaded in this session.</div>
        <div className="school-ai-messages" aria-live="polite">
          {messages.map((message, index) => <div className={'school-ai-message ' + message.role} key={index}>{message.role === 'assistant' && <span className="message-bot"><Bot size={14}/></span>}<p>{message.text}</p></div>)}
        </div>
        <div className="school-ai-quick-prompts">{quickPrompts.map(item => <button type="button" key={item} onClick={() => sendMessage(undefined, item)}>{item}</button>)}</div>
        <form className="school-ai-composer" onSubmit={event => sendMessage(event)}><input value={prompt} onChange={event => setPrompt(event.target.value)} placeholder="Ask about your school..." aria-label="Ask School AI"/><button type="submit" disabled={!prompt.trim()} aria-label="Send message"><Send size={16}/></button></form>
        <p className="school-ai-disclaimer"><Activity size={12}/> Simulated answers only. Live AI requires a connected model and approved data access.</p>
      </aside>
    </div>
  </div>
}
