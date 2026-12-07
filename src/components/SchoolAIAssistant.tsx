import { useMemo, useRef, useState, type FormEvent } from 'react'
import { Bot, Maximize2, Minimize2, RotateCcw, Send, Sparkles } from 'lucide-react'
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

const suggestions = ['School overview', 'Attendance status', 'Academic readiness', 'Exam planning']

export default function SchoolAIAssistant({ schoolName, academicYear, people, standards, routes, buses }: Props) {
  const [messages, setMessages] = useState<Message[]>([
    { role: 'assistant', text: `Hello! I’m Acadamix AI for ${schoolName || 'your school'}. Ask me a question about your school records.` },
  ])
  const [prompt, setPrompt] = useState('')
  const [expanded, setExpanded] = useState(false)
  const endRef = useRef<HTMLDivElement>(null)

  const students = useMemo(() => people.filter(person => person.type === 'Student'), [people])
  const teachers = useMemo(() => people.filter(person => person.type === 'Teacher'), [people])
  const staff = useMemo(() => people.filter(person => person.type === 'Staff' || person.type === 'Driver & Cleaner'), [people])
  const assignedStudents = students.filter(person => person.details.section && person.details.joining_standard)
  const teacherRanges = teachers.filter(person => person.details.teaching_range)
  const standardsWithSections = standards.filter(row => row.name === 'Standard 11' || row.name === 'Standard 12'
    ? Object.values(row.groupSections || {}).some(items => items.length > 0)
    : row.sections.length > 0)
  const attendanceRecords = students.filter(person => person.details.attendance_status)

  const answerFor = (question: string) => {
    const q = question.toLowerCase()
    if (q.includes('overview') || q.includes('summary') || q.includes('school')) {
      return `School overview for ${schoolName}: ${students.length} student records, ${teachers.length} teacher records, ${staff.length} staff / driver records, ${standards.length} standards, ${routes.length} routes and ${buses.length} buses. ${assignedStudents.length} students have both a standard and section recorded. These figures are from records loaded in this workspace.`
    }
    if (q.includes('teacher') || q.includes('availability') || q.includes('workload')) {
      return `${teachers.length} teacher profiles are loaded; ${teacherRanges.length} have a teaching range configured. Free-period and clash analysis requires the saved teacher timetable.`
    }
    if (q.includes('timetable') && (q.includes('generate') || q.includes('simulate') || q.includes('draft'))) {
      return `Timetable readiness for ${academicYear}: ${standards.length} standards, ${teachers.length} teacher profiles and ${standardsWithSections.length} standards with sections. Subject period quotas, teacher-subject allotments, room availability and the weekly time grid must be checked before generation. This chat preview does not create or save a timetable.`
    }
    if (q.includes('academic') || q.includes('subject') || q.includes('timetable') || q.includes('standard')) {
      const noSections = standards.filter(row => !standardsWithSections.includes(row)).map(row => row.name)
      return `${standards.length} standards are configured; ${standardsWithSections.length} have at least one section. ${noSections.length ? 'Standards without sections: ' + noSections.join(', ') + '.' : 'Every standard has at least one section.'} Subject coverage and timetable clashes need saved subject and timetable records.`
    }
    if (q.includes('attendance') || q.includes('performance')) {
      return attendanceRecords.length
        ? `${attendanceRecords.length} student profiles contain an attendance status. A complete attendance history and marks dataset are not available in this chat preview, so I will not invent percentages or rankings.`
        : 'No attendance status fields were found in the loaded student profiles. Open Academic → Attendance Reports to review attendance data.'
    }
    if (q.includes('transport') || q.includes('bus') || q.includes('route')) {
      return `Transport setup contains ${routes.length} routes and ${buses.length} buses. ${buses.filter(bus => bus.route).length} buses have a route selected. Live GPS locations are not available in this preview.`
    }
    if (q.includes('exam') || q.includes('invigilator') || q.includes('supervisor')) {
      return `Exam planning can use configured standards, sections, subjects, rooms and teacher timetables. This preview can explain the workflow, but cannot allocate or save invigilators.`
    }
    if (q.includes('fee') || q.includes('finance') || q.includes('collection')) {
      return 'The Finance module contains fee and collection workflows. Transaction-level fee ledgers are not loaded into this chat preview, so I will not estimate collections or outstanding balances.'
    }
    return 'I can answer questions about school overview, academic setup, teachers, timetable readiness, exams, attendance, finance and transport using the records available in this workspace.'
  }

  const sendMessage = (event?: FormEvent, text = prompt) => {
    event?.preventDefault()
    const clean = text.trim()
    if (!clean) return
    setMessages(current => [...current, { role: 'user', text: clean }, { role: 'assistant', text: answerFor(clean) }])
    setPrompt('')
    requestAnimationFrame(() => endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }))
  }

  return <main className={`school-ai-chat-page ${expanded ? 'is-expanded' : ''}`}>
    <section className="school-ai-chat-card">
      <header className="school-ai-chat-head">
        <div className="school-ai-chat-avatar"><Bot size={20}/></div>
        <div className="school-ai-chat-identity"><b>Acadamix AI Chat</b><span><i/> School assistant · ${academicYear}</span></div>
        <span className="school-ai-chat-preview">PREVIEW</span>
        <button type="button" className="school-ai-resize-toggle" onClick={() => setExpanded(value => !value)} title={expanded ? 'Restore chat size' : 'Expand chat'} aria-label={expanded ? 'Restore chat size' : 'Expand chat'}>{expanded ? <Minimize2 size={16}/> : <Maximize2 size={16}/>}</button>
        <button type="button" className="school-ai-resize-toggle" onClick={() => setMessages([{ role: 'assistant', text: `Hello! I’m Acadamix AI for ${schoolName || 'your school'}. Ask me a question about your school records.` }])} title="Clear chat" aria-label="Clear chat"><RotateCcw size={15}/></button>
      </header>
      <div className="school-ai-chat-context"><Sparkles size={13}/> Ask questions in natural language. Drag the bottom-right corner to resize this chat window.</div>
      <div className="school-ai-messages" aria-live="polite">
        {messages.map((message, index) => <div className={`school-ai-message ${message.role}`} key={index}>
          {message.role === 'assistant' && <span className="message-bot"><Bot size={14}/></span>}
          <p>{message.text}</p>
        </div>)}
        <div ref={endRef}/>
      </div>
      <div className="school-ai-quick-prompts">{suggestions.map(item => <button type="button" key={item} onClick={() => sendMessage(undefined, item)}>{item}</button>)}</div>
      <form className="school-ai-composer" onSubmit={event => sendMessage(event)}>
        <input value={prompt} onChange={event => setPrompt(event.target.value)} placeholder="Message Acadamix AI..." aria-label="Message Acadamix AI"/>
        <button type="submit" disabled={!prompt.trim()} aria-label="Send message"><Send size={17}/></button>
      </form>
      <p className="school-ai-disclaimer">Preview responses use local school records and rules. A live AI model is not connected yet.</p>
    </section>
  </main>
}
