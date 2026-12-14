import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, ChevronRight, Printer, UserRound, Users } from 'lucide-react'
import { supabase } from '../lib/supabase'
import './StandardsRegister.css'

type Person={id:string;type:string;name:string;details:Record<string,unknown>}
type Standard={name:string;sections:string[];groups?:string[];groupSections?:Record<string,string[]>}
type Assignment={teacher_person_id:string;standard_name:string;section_name:string;subject_name:string|null;is_active:boolean}
type SectionItem={key:string;label:string;section:string;group:string}
type TeacherInfo={id:string;name:string}

const isHigher=(name:string)=>name==='Standard 11'||name==='Standard 12'
const byName=(a:{name:string},b:{name:string})=>a.name.localeCompare(b.name,undefined,{sensitivity:'base'})
const initials=(name:string)=>name.replace(/^(mr|mrs|ms|dr)\.?\s+/i,'').split(/\s+/).filter(Boolean).slice(0,2).map(w=>w[0]?.toUpperCase()).join('')||'?'
const headOf=(details:Record<string,unknown>)=>{const raw=details.head_of_standards;if(Array.isArray(raw))return raw.map(String);if(typeof raw==='string'&&raw.trim()){try{const parsed=JSON.parse(raw);if(Array.isArray(parsed))return parsed.map(String)}catch{/* plain text list */}return raw.split(',').map(s=>s.trim())}return []}

export function sectionsOf(row:Standard|undefined):SectionItem[]{
 if(!row)return []
 if(isHigher(row.name))return Object.entries(row.groupSections||{}).flatMap(([group,list])=>list.map(section=>({key:group+'|'+section,label:group+' – '+section,section,group})))
 return (row.sections||[]).map(section=>({key:section,label:section,section,group:''}))
}

function RegisterDocument({schoolName,standard,section,teacher,students}:{schoolName:string;standard:string;section:SectionItem;teacher:TeacherInfo|null;students:Person[]}){
 return <article className="sr-document">
  <header className="sr-doc-head">
   <h1>{schoolName||'School'}</h1>
   <h2>Student Section Register</h2>
  </header>
  <dl className="sr-doc-meta">
   <div><dt>Standard</dt><dd>{standard}</dd></div>
   <div><dt>Section</dt><dd>{section.label}</dd></div>
   <div><dt>Teacher Name</dt><dd>{teacher?.name||'Not assigned'}</dd></div>
   <div><dt>Teacher ID</dt><dd>{teacher?.id||'—'}</dd></div>
   <div><dt>Total No. of Students</dt><dd>{students.length}</dd></div>
  </dl>
  <table className="sr-table">
   <thead><tr><th className="sr-col-no">S.No</th><th>Student Name</th><th className="sr-col-adm">Admission Number</th></tr></thead>
   <tbody>{students.length?students.map((p,i)=><tr key={p.id}><td className="sr-col-no">{i+1}</td><td>{p.name}</td><td className="sr-col-adm">{p.id}</td></tr>):<tr><td colSpan={3} className="sr-table-empty">No students are allotted to this section yet.</td></tr>}</tbody>
  </table>
 </article>
}

export default function StandardsRegister({schoolId,schoolName,standards,records,selected,onSelect,header,children}:{schoolId:string;schoolName:string;standards:Standard[];records:Person[];selected:string;onSelect:(name:string)=>void;header?:ReactNode;children?:ReactNode}){
 const [opened,setOpened]=useState(false)
 const [sectionKey,setSectionKey]=useState('')
 const [assignments,setAssignments]=useState<Assignment[]>([])
 const [assignmentsLoaded,setAssignmentsLoaded]=useState(false)

 useEffect(()=>{let live=true;supabase.from('school_teacher_class_assignments').select('teacher_person_id,standard_name,section_name,subject_name,is_active').eq('school_id',schoolId).eq('is_active',true).then(({data,error})=>{if(!live)return;setAssignments(!error&&data?data as Assignment[]:[]);setAssignmentsLoaded(true)});return()=>{live=false}},[schoolId])

 const students=useMemo(()=>records.filter(p=>p.type==='Student'),[records])
 const teachers=useMemo(()=>records.filter(p=>p.type==='Teacher'),[records])
 const countFor=(name:string)=>students.filter(p=>p.details.joining_standard===name).length
 const row=standards.find(s=>s.name===selected)
 const sections=sectionsOf(row)
 const coordinator=teachers.find(t=>headOf(t.details).includes(selected))||null
 const studentsIn=(item:SectionItem)=>students.filter(p=>p.details.joining_standard===selected&&p.details.section===item.section&&(!item.group||p.details.academic_group===item.group)).sort(byName)
 const sectionTeacher=(item:SectionItem):TeacherInfo|null=>{
  const rows=assignments.filter(a=>a.standard_name===selected&&a.section_name===item.section)
  const pick=rows.find(a=>!a.subject_name)||rows[0]
  const person=pick&&teachers.find(t=>t.id===pick.teacher_person_id)
  if(person)return {id:person.id,name:person.name}
  return coordinator?{id:coordinator.id,name:coordinator.name}:null
 }
 const active=sections.find(s=>s.key===sectionKey)
 const unallotted=students.filter(p=>p.details.joining_standard===selected&&!p.details.section).length

 useEffect(()=>{setSectionKey('')},[selected])
 useEffect(()=>{if(!active)return;const after=()=>document.body.classList.remove('sr-printing');window.addEventListener('afterprint',after);return()=>{window.removeEventListener('afterprint',after);after()}},[active])

 useEffect(()=>{if(active)document.querySelector('.sr-shell')?.scrollIntoView({block:'start'})},[active?.key])

 const openStandard=(name:string)=>{onSelect(name);setOpened(true);setSectionKey('')}
 const print=()=>{document.body.classList.add('sr-printing');window.print()}

 if(opened&&active){
  const list=studentsIn(active)
  const teacher=sectionTeacher(active)
  return <section className="sr-shell">
   <div className="sr-toolbar">
    <button type="button" className="secondary-action sr-back" onClick={()=>setSectionKey('')}><ArrowLeft size={15}/> Back to {selected} sections</button>
    <nav className="sr-crumbs" aria-label="Breadcrumb"><button type="button" onClick={()=>{setOpened(false);setSectionKey('')}}>Standards</button><ChevronRight size={13}/><button type="button" onClick={()=>setSectionKey('')}>{selected}</button><ChevronRight size={13}/><span>Section {active.label}</span></nav>
    <button type="button" className="primary-action sr-print" onClick={print}><Printer size={15}/> Print register</button>
   </div>
   <div className="sr-paper"><RegisterDocument schoolName={schoolName} standard={selected} section={active} teacher={teacher} students={list}/></div>
   {createPortal(<div className="sr-print-root"><RegisterDocument schoolName={schoolName} standard={selected} section={active} teacher={teacher} students={list}/></div>,document.body)}
  </section>
 }

 return <>{header}<section className="sr-shell">
  <div className="sr-block">
   <div className="sr-block-head"><div><b>Standards</b><span>{opened?'Selected standard is highlighted. Pick another to switch.':'Select a standard to view its sections.'}</span></div></div>
   <div className="sr-standard-grid">{standards.map(s=>{const count=countFor(s.name);const isSel=opened&&s.name===selected;return <button type="button" key={s.name} className={'sr-standard-card'+(isSel?' selected':'')} aria-pressed={isSel} onClick={()=>openStandard(s.name)}><b>{s.name}</b><small>{count} {count===1?'student':'students'}</small></button>})}</div>
  </div>

  {opened&&<>
   <div className="sr-block">
    <div className="sr-block-head">
     <div><b>Sections in {selected}</b><span>{sections.length} {sections.length===1?'section':'sections'} · {countFor(selected)} students{unallotted?' · '+unallotted+' not yet allotted':''}</span></div>
     <button type="button" className="secondary-action sr-back" onClick={()=>setOpened(false)}><ArrowLeft size={15}/> All standards</button>
    </div>
    <div className="sr-coordinator-bar">{coordinator?<><span className="sr-avatar">{initials(coordinator.name)}</span><div><small>Standard Coordinator</small><b>{coordinator.name}</b><span>{coordinator.id}</span></div></>:<><span className="sr-avatar empty"><UserRound size={15}/></span><div><small>Standard Coordinator</small><b>Not assigned</b><span>Set a Head of Standard in the allotment wizard below.</span></div></>}</div>
    {sections.length?<div className="sr-section-grid">{sections.map(item=>{const count=studentsIn(item).length;const teacher=sectionTeacher(item);return <button type="button" key={item.key} className="sr-section-card" onClick={()=>setSectionKey(item.key)}>
     <div className="sr-section-top"><b>{selected} – {item.label}</b><ChevronRight size={16}/></div>
     <span className="sr-section-count"><Users size={13}/> {count} {count===1?'student':'students'}</span>
     <div className="sr-section-person">{coordinator?<span className="sr-avatar small">{initials(coordinator.name)}</span>:<span className="sr-avatar small empty"><UserRound size={12}/></span>}<div><small>Coordinator</small><b>{coordinator?.name||'Not assigned'}</b></div></div>
     {teacher&&coordinator&&teacher.id!==coordinator.id&&<div className="sr-section-teacher">Class teacher: {teacher.name}</div>}
     <span className="sr-open">Open register</span>
    </button>})}</div>:<div className="sr-empty">No sections created for {selected} yet. Add one below.</div>}
    {!assignmentsLoaded&&<p className="sr-note">Loading teacher assignments…</p>}
   </div>
   {children}
  </>}
 </section></>
}
