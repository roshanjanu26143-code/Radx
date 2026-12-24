import { Suspense, lazy, useEffect, useRef, useState, type FormEvent } from 'react'
import { supabase } from './lib/supabase'
import OverviewDashboard from './components/OverviewDashboard'
import StandardStudentAllocation from './components/StandardStudentAllocation'
import Standards from './features/academic/Standards'
import ParentNotifications from './components/ParentNotifications'
import OtpVerification from './features/sign-in-code/OtpVerification'
import { checkCode, codeNeeded, codesReady, sendCode, type Purpose, type Sent } from './features/sign-in-code/api'
import { AppStepper, TermsDialog, useAppToast, LoadingButton, } from './components/AppUI'
import {
  Activity, ArrowRight, BookOpen,
  Bus, 
  FileText, GraduationCap,
  LayoutDashboard, Settings, 
  ShieldCheck, Users, Wallet, X, Mail, LockKeyhole, Building2,
  Eye, EyeOff, BadgeCheck, CircleAlert, Armchair, LifeBuoy,
} from 'lucide-react'
import { SAFETY_PAGES, safetyPages, useSafety, useSafetyFeed } from './features/campus-safety/store'
import { LockedDialog, LockedFeature, SubscriptionNotice } from './features/subscription/FeatureGate'
import { CONNECTOR_FEATURE, featureForPage, isLocked, useEntitlements } from './features/subscription/entitlements'
import PlanChooser from './features/subscription/PlanChooser'
import DepthHero from './features/depth3d/DepthHero'
import AppShell, { type NavGroup, type NavPerson } from './features/navigation/AppShell'
import { directoryPage } from './features/navigation/WorkspaceSearch'
import { pageLabel } from './features/navigation/labels'
import { SETTINGS_SECTIONS } from './features/admin-settings/sections'
import type { PushNotice } from './features/admin-settings/AdminSettings'
import { CONNECTORS, type ConnectorKey } from './features/connectors/registry'
import { PhotoPicker, savePhoto } from './features/peoples/photos'
import { readDetails, type Person } from './features/peoples/types'

const QrAttendance = lazy(() => import('./features/academic/QrAttendance'))
const TeacherAttendancePortal = lazy(() => import('./features/teacher-attendance/TeacherAttendancePortal'))
const TeacherAllotment = lazy(() => import('./features/academic/TeacherAllotment'))
const SchoolDesign = lazy(() => import('./features/school-design/SchoolDesign'))
const AttendanceReports = lazy(() => import('./features/academic/AttendanceReports'))
const Fees = lazy(() => import('./features/fees/Fees'))
const ExamSchedule = lazy(() => import('./features/exams/ExamSchedule'))
const MarkEntry = lazy(() => import('./features/exams/MarkEntry'))
const Performance = lazy(() => import('./features/exams/Performance'))
const SeatAllotment = lazy(() => import('./features/exam-seating/SeatAllotment'))
const AcademicPlanning = lazy(() => import('./components/AcademicPlanning'))
const GpsTrackers = lazy(() => import('./features/transport/GpsTrackers'))
const Transport = lazy(() => import('./features/transport/Transport'))
const Announcements = lazy(() => import('./features/academic/Announcements'))
const WhatsAppBusiness = lazy(() => import('./features/whatsapp/WhatsAppBusiness'))
const SmsConnector = lazy(() => import('./features/sms/SmsConnector'))
const AiSettings = lazy(() => import('./features/ai-assistant/AiSettings'))
const ConnectorsHub = lazy(() => import('./features/connectors/ConnectorsHub'))
const PeopleDirectory = lazy(() => import('./features/peoples/PeopleDirectory'))
const ParentBook = lazy(() => import('./features/peoples/ParentBook'))
const RadxSupport = lazy(() => import('./features/support/RadxSupport'))
const AiLauncher = lazy(() => import('./features/ai-assistant/AiLauncher'))
const AdminSettings = lazy(() => import('./features/admin-settings/AdminSettings'))
const AdmissionDocuments = lazy(() => import('./features/admission-documents/AdmissionDocuments'))
const CampusSafety = lazy(() => import('./features/campus-safety/CampusSafety'))
const AlertCenter = lazy(() => import('./features/campus-safety/AlertCenter'))
const PlatformNotice = lazy(() => import('./features/admin-settings/PlatformNotice'))

const schoolNavigation: NavGroup[] = [
 {label:'Overview',icon:LayoutDashboard,children:['Dashboard']},
 {label:'Admission',icon:GraduationCap,children:['Create Student','Create Teacher','Create Staff','Create Driver & Cleaner','Documentation']},
 {label:'Academic',icon:BookOpen,children:['Standards','Subjects','Teacher Allotment','Timetable','Attendance','Attendance Reports','Exam Schedule','Seat Allotment','Marks Entry','Student Performance','Announcements']},
 {label:'Transport',icon:Bus,children:['Routes','Buses','Students','Live tracking']},
 {label:'Peoples',icon:Users,children:['Students','Teachers','Staff','Driver & Cleaner','Parent Book']},
 {label:'Finance',icon:Wallet,children:['Finance','Fees','Pending Fees','Fees Structure']},
 {label:'Campus Safety',icon:ShieldCheck,children:SAFETY_PAGES},
 {label:'School Plan',icon:Armchair,children:['School Design','3D Exam Seating']},
 {label:'Settings',icon:Settings,children:[...SETTINGS_SECTIONS]},
 {label:'RADX Support',icon:LifeBuoy,children:['RADX Support']},
]
/** Pages that moved. Saved links, bookmarks and links inside the app keep working. */
const MOVED_PAGES:Record<string,[string,string,string?]> = {
 'Peoples/Teacher Allotment':['Academic','Teacher Allotment'],'Peoples/Announcements':['Academic','Announcements'],'Peoples/Attendance':['Academic','Attendance'],
 'Connectors/WhatsApp':['Settings','Connectors','whatsapp'],'Connectors/SMS':['Settings','Connectors','sms'],'Connectors/OpenCV':['Settings','Connectors','camera'],'Connectors/GPS - Bus':['Settings','Connectors','gps'],
 'AI/AI Assistant':['Overview','Dashboard'],'Settings/AI Assistant Settings':['Settings','Connectors','ai'],'Settings/School Profile':['Settings','School Information'],'Settings/Common Setup':['Settings','School Information'],
 'Settings/Roles & Permissions':['Settings','Users & Passwords'],'Settings/QR Attendance Passwords':['Settings','Users & Passwords'],'Settings/Notifications':['Settings','School Information'],
 'Settings/RADX Support':['RADX Support','RADX Support'],'Settings/Current Plan & Subscription':['Settings','Subscription & Billing'],
}
/** The server returns at most 1,000 rows at a time, so a large school is read in parts. */
async function loadPeople(schoolId:string):Promise<Person[]>{
 const people:Person[]=[]
 for(let from=0;;from+=1000){
  const {data,error}=await supabase.from('school_people').select('person_id,record_type,full_name,details,photo_path').eq('school_id',schoolId).order('created_at',{ascending:false}).order('person_id').range(from,from+999)
  if(error)throw error
  people.push(...(data||[]).map(row=>({id:row.person_id,type:row.record_type,name:row.full_name,details:readDetails(row.details as Record<string,string>|null),photo:row.photo_path as string|null})))
  if((data||[]).length<1000)return people
 }
}
const DEFAULT_HIGHER_SECONDARY_GROUPS=['BIO-MAT','COMPUTER SCIENCE','COMMERCE','PURE SCIENCE','BUSINESS MATHS']
type StandardRow={name:string;sections:string[];groups?:string[];groupSections?:Record<string,string[]>;sectionRooms?:Record<string,string>}
type RouteRow={name:string;start:string;stops:string[];end:string}
type PeopleRecord=Person
type PeopleIdSettings={studentPrefix:string;teacherPrefix:string;staffPrefix:string;driverPrefix:string;cleanerPrefix:string;studentNext:number;teacherNext:number;staffNext:number;driverNext:number;cleanerNext:number}
const rolePageDefaults:Record<string,string[]> = {
 'Cashier-Staff':['Finance','Fees','Fees Structure','Students','Pending Fees'],
 'Academic Director':['Standards','Subjects','Timetable','Exam Schedule','Attendance Reports','Seat Allotment','Student Performance','Marks Entry'],
 'Teacher':[],
}
const pageDisplayName=(page:string)=>({'Timetable':'Timetable','Exam Schedules':'Exam Schedule','Attendance Reports':'Attendance Reports','Performance':'Student Performance','Standards':'Standards','AI Assistant Settings':'AI Assistant'} as Record<string,string>)[page]||page
/** Groups only the school Admin sees; they are never offered as role pages. */
const ADMIN_ONLY_GROUPS=['Settings','School Plan']
/** The name of a page in the role permissions. Students exists under Peoples and Transport, so the bus list has its own name. */
const pagePermission=(group:string,page:string)=>group==='Transport'&&page==='Students'?'Bus Students':page
// Campus Safety rights are set in Safety Settings and checked by the database; RADX Support is open to everyone
const rolePageOptions = schoolNavigation.filter(group=>![...ADMIN_ONLY_GROUPS,'Campus Safety','RADX Support'].includes(group.label)).flatMap(group=>group.children
 .map(child=>({parent:group.label,child:pagePermission(group.label,child),label:pageLabel(group.label,child)})))
/** These pages draw their own title with the filter button beside it. */
const hasOwnHeading=(group:string,page:string)=>group==='Admission'&&page.startsWith('Create ')||['Campus Safety','Peoples','RADX Support','Finance','Transport'].includes(group)||['Connectors','Standards','Timetable','Teacher Allotment','Attendance','Attendance Reports','Announcements','Exam Schedule','Marks Entry','Student Performance','Seat Allotment'].includes(page)
const readNavigationFromUrl=()=>{const params=new URLSearchParams(window.location.search);const tab=params.get('tab')||'Overview',page=params.get('page')||'',moved=MOVED_PAGES[tab+'/'+page];const group=schoolNavigation.find(item=>item.label===(moved?.[0]||tab))||schoolNavigation[0];const child=moved?.[1]||page;const connector=moved?.[2]||params.get('connector');const requestedView=params.get('view')||'Academic';const views=['Academic','Finance','Transportation','Attendance report'];return {parent:group.label,child:group.children.includes(child)?child:group.children[0],view:views.includes(requestedView)?requestedView:'Academic',connector:CONNECTORS.some(c=>c.key===connector)?connector as ConnectorKey:null}}
export function Dashboard({onSignOut,schoolName,schoolId,userRole,allowedPages,teacherPersonId}:{onSignOut:()=>void;schoolName:string;schoolId:string;userRole:string;allowedPages:string[];teacherPersonId:string|null}) {
 const [activeParent,setActiveParent]=useState(()=>readNavigationFromUrl().parent),[activeChild,setActiveChild]=useState(()=>readNavigationFromUrl().child)
 const [dashboardView,setDashboardView]=useState(()=>readNavigationFromUrl().view)
 const [openPersonId,setOpenPersonId]=useState<string|null>(null)
 const [connector,setConnector]=useState<ConnectorKey|null>(()=>readNavigationFromUrl().connector)
 const [photo,setPhoto]=useState<Blob|null>(null)
 const [theme,setTheme]=useState<'light'|'dark'>(()=>{const saved=localStorage.getItem('radx-theme');return saved==='dark'?'dark':'light'})
 useEffect(()=>{document.documentElement.dataset.theme=theme;localStorage.setItem('radx-theme',theme)},[theme])
 const { notify: showToast } = useAppToast()
 const [standards,setStandards]=useState<StandardRow[]>([{name:'LKG',sections:[]},{name:'UKG',sections:[]},...Array.from({length:12},(_,i)=>{const higher=i===10||i===11;return {name:'Standard '+(i+1),sections:[],...(higher?{groups:[...DEFAULT_HIGHER_SECONDARY_GROUPS],groupSections:Object.fromEntries(DEFAULT_HIGHER_SECONDARY_GROUPS.map(group=>[group,[]]))}:{})}})])
 const [selectedStandard,setSelectedStandard]=useState('Standard 1'),[newSection,setNewSection]=useState('')
 const [newGroup,setNewGroup]=useState(''),[newGroupSection,setNewGroupSection]=useState(''),[sectionGroupSelection,setSectionGroupSelection]=useState(''),[studentStandardSelection,setStudentStandardSelection]=useState(''),[studentGroupSelection,setStudentGroupSelection]=useState('')
 const [routes,setRoutes]=useState<RouteRow[]>([])
 const [buses,setBuses]=useState<{number:string;driver:string;cleaner:string;route:string}[]>([])
 const [adminAutoLogout,setAdminAutoLogout]=useState('8 hours'),[roleAutoLogout,setRoleAutoLogout]=useState('8 hours'),[adminKeepSignedIn,setAdminKeepSignedIn]=useState(true)
 const [peopleRecords,setPeopleRecords]=useState<PeopleRecord[]>([])
 const [staffAccessPages,setStaffAccessPages]=useState<string[]>(['Dashboard'])
 const [createdStaffCredentials,setCreatedStaffCredentials]=useState<{email:string;password:string;name:string;personId:string}|null>(null)
 const [workspaceLoaded,setWorkspaceLoaded]=useState(false),[workspaceLoadError,setWorkspaceLoadError]=useState('')
 const [peopleIdSettings,setPeopleIdSettings]=useState<PeopleIdSettings>({studentPrefix:'ADM',teacherPrefix:'TCH',staffPrefix:'STF',driverPrefix:'DRV',cleanerPrefix:'CLN',studentNext:1,teacherNext:1,staffNext:1,driverNext:1,cleanerNext:1})
 const [studentManualAdmission,setStudentManualAdmission]=useState(false)
 const [manualAdmissionNumber,setManualAdmissionNumber]=useState('')
 const [driverCleanerRole,setDriverCleanerRole]=useState('Driver')
 const academicYear=(()=>{const now=new Date();const start=now.getMonth()>=3?now.getFullYear():now.getFullYear()-1;return start+'-'+String(start+1).slice(-2)})()

 useEffect(()=>{
  let cancelled=false
  const loadWorkspace=async()=>{
   setWorkspaceLoadError('')
   const [peopleResult,workspaceResult]=await Promise.all([
    loadPeople(schoolId),
    supabase.from('school_workspace_state').select('standards,routes,buses,people_id_settings,session_settings').eq('school_id',schoolId).maybeSingle()
   ])
   if(workspaceResult.error)throw workspaceResult.error
   if(cancelled)return
   setPeopleRecords(peopleResult)
   if(workspaceResult.data){
    const saved=workspaceResult.data
    if(Array.isArray(saved.standards)&&saved.standards.length){const savedStandards=(saved.standards as StandardRow[]).map(row=>{const higher=row.name==='Standard 11'||row.name==='Standard 12';const groups=higher&&!(row.groups||[]).length?[...DEFAULT_HIGHER_SECONDARY_GROUPS]:(row.groups||[]);const groupSections=higher?Object.fromEntries(groups.map(group=>[group,row.groupSections?.[group]||[]])):row.groupSections||{};return {...row,...(higher?{groups,groupSections}:{}),sections:higher?Array.from(new Set(Object.values(groupSections).flat())):(row.sections||[])}});const early=[{name:'LKG',sections:[]},{name:'UKG',sections:[]}].filter(row=>!savedStandards.some(item=>item.name===row.name));setStandards([...early,...savedStandards])}
    if(Array.isArray(saved.routes))setRoutes(saved.routes as RouteRow[])
    if(Array.isArray(saved.buses))setBuses(saved.buses as {number:string;driver:string;cleaner:string;route:string}[])
    if(saved.people_id_settings&&typeof saved.people_id_settings==='object')setPeopleIdSettings(current=>({...current,...saved.people_id_settings}));if(saved.session_settings&&typeof saved.session_settings==='object'){if(typeof saved.session_settings.adminAutoLogout==='string')setAdminAutoLogout(saved.session_settings.adminAutoLogout);if(typeof saved.session_settings.roleAutoLogout==='string')setRoleAutoLogout(saved.session_settings.roleAutoLogout);if(typeof saved.session_settings.adminKeepSignedIn==='boolean')setAdminKeepSignedIn(saved.session_settings.adminKeepSignedIn)}
   }
   setWorkspaceLoaded(true)
  }
  loadWorkspace().catch(error=>{if(!cancelled){setWorkspaceLoadError(error instanceof Error?error.message:'Could not load school data.');setWorkspaceLoaded(false)}})
  return ()=>{cancelled=true}
 },[schoolId])
 useEffect(()=>{
  if(!workspaceLoaded||userRole!=='Admin')return
  const timer=window.setTimeout(async()=>{
   const {error}=await supabase.from('school_workspace_state').upsert({school_id:schoolId,standards,routes,buses,people_id_settings:peopleIdSettings,session_settings:{adminAutoLogout,roleAutoLogout,adminKeepSignedIn},updated_at:new Date().toISOString()},{onConflict:'school_id'})
   if(error)setWorkspaceLoadError('Workspace settings could not be saved: '+error.message)
   else setWorkspaceLoadError('')
  },650)
  return ()=>window.clearTimeout(timer)
 },[schoolId,workspaceLoaded,standards,routes,buses,peopleIdSettings,adminAutoLogout,roleAutoLogout,adminKeepSignedIn])
 useEffect(()=>{
  const onPopState=()=>{const next=readNavigationFromUrl();setActiveParent(next.parent);setActiveChild(next.child);setDashboardView(next.view);setConnector(next.connector);setOpenPersonId(null)}
  window.addEventListener('popstate',onPopState)
  return ()=>window.removeEventListener('popstate',onPopState)
 },[])
 useEffect(()=>{
  const url=new URL(window.location.href)
  if(url.searchParams.get('tab')===activeParent&&url.searchParams.get('page')===activeChild&&url.searchParams.get('view')===dashboardView&&(url.searchParams.get('connector')||null)===connector)return
  url.searchParams.set('tab',activeParent);url.searchParams.set('page',activeChild);url.searchParams.set('view',dashboardView)
  if(connector)url.searchParams.set('connector',connector);else url.searchParams.delete('connector')
  window.history.replaceState(window.history.state,'',url)
 },[activeParent,activeChild,dashboardView,connector])

 const nextPersonId=(type:'Student'|'Teacher'|'Staff'|'Driver & Cleaner',workRole?:string)=>{const key=type==='Student'?'student':type==='Teacher'?'teacher':type==='Staff'?'staff':workRole==='Cleaner'?'cleaner':'driver';const prefix=peopleIdSettings[(key+'Prefix') as keyof PeopleIdSettings] as string;const used=peopleRecords.reduce((max,person)=>person.id.startsWith(prefix+'-')&&/^\d+$/.test(person.id.slice(prefix.length+1))?Math.max(max,Number(person.id.slice(prefix.length+1))):max,0);const seq=Math.max(peopleIdSettings[(key+'Next') as keyof PeopleIdSettings] as number,used+1);return prefix+'-'+String(seq).padStart(5,'0')}
 const addPerson=async(event:FormEvent<HTMLFormElement>,type:'Student'|'Teacher'|'Staff'|'Driver & Cleaner')=>{
  event.preventDefault()
  const form=event.currentTarget
  if(!workspaceLoaded){notify('School data is still loading. Please wait and retry.');return}
  const formData=new FormData(form)
  const documentFiles=formData.getAll('documents').filter((item):item is File=>item instanceof File&&item.size>0)
  formData.delete('documents')
  const data=Object.fromEntries(formData.entries()) as Record<string,string>
  const name=(data.name||'').trim()
  const staffEmail=String(data.staff_email||'').trim().toLowerCase()
  const staffPassword=String(data.staff_password||'')
  if(type==='Staff'&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(staffEmail)){notify('Enter a valid staff email address.');return}
  if(type==='Staff'&&(staffPassword.length<8||staffPassword.length>72)){notify('Set a staff login password between 8 and 72 characters.');return}
  const hasMobile=(value?:string)=>!!value?.trim()&&value.trim()!=='-'
  if(!name){notify('Enter the name to continue.');return}
  if(type==='Student'&&!hasMobile(data.mother_phone)&&!hasMobile(data.father_phone)&&!hasMobile(data.guardian_phone)){notify('Enter a mobile number for the mother, father or guardian.');return}
  if(type==='Student'&&data.guardian_name?.trim()&&data.guardian_name.trim()!=='-'&&!data.guardian_relationship?.trim()){notify('Enter the guardian relationship.');return}
  if((type==='Student'&&data.primary_contact==='Father'&&!hasMobile(data.father_phone))||(type==='Student'&&data.primary_contact==='Mother'&&!hasMobile(data.mother_phone))||(type==='Student'&&data.primary_contact==='Guardian'&&!hasMobile(data.guardian_phone))){notify('Enter the mobile number for the selected primary contact.');return}
  const manualId=type==='Student'&&studentManualAdmission
  if(manualId&&!manualAdmissionNumber.trim()){notify('Enter the manual admission number.');return}
  if(manualId&&peopleRecords.some(person=>person.id.toLowerCase()===manualAdmissionNumber.trim().toLowerCase())){notify('This ID / admission number already exists.');return}
  // IDs come from the server-side per-category sequence (atomic, skips numbers already in use).
  let generated=manualId?manualAdmissionNumber.trim():''
  if(!manualId){
   const {data:allocated,error:allocateError}=await supabase.rpc('allocate_school_person_id',{p_school_id:schoolId,p_category:type==='Student'?'student':type==='Teacher'?'teacher':type==='Staff'?'staff':'driver_cleaner'})
   if(allocateError||typeof allocated!=='string'){
    if(allocateError&&/does not exist|schema cache|Could not find the function/i.test(allocateError.message))generated=nextPersonId(type,data.work_role)
    else{notify('Could not generate the ID: '+(allocateError?.message||'no ID returned'));return}
   }else generated=allocated
  }
  const details={...data}
  if(type==='Staff'){delete details.staff_password;delete details.staff_email;details.email=staffEmail}
  const attendancePassword=type==='Teacher'?String(details.attendance_password||''):''
  delete details.attendance_password
  if(type==='Teacher'&&attendancePassword.length<8){notify('Set a teacher attendance password with at least 8 characters.');return}
  for(const [key,value] of Object.entries(details)){
    if(key==='phone'||key.endsWith('_phone')){
      const digits=value.replace(/\D/g,'')
      if(value.trim()&&value.trim()!=='-'&&!/^[6-9]\d{9}$/.test(digits)){notify('Enter a valid 10-digit Indian mobile number.');return}
      details[key]=value.trim()&&value.trim()!=='-'?'+91'+digits:''
    }
  }
  if(type==='Student')details.academic_year=academicYear
  if(type==='Teacher')details.joining_year=String(new Date().getFullYear())
  if(type==='Student'){details.section='';details.primary_contact=details.primary_contact||(details.father_phone?'Father':details.mother_phone?'Mother':'Guardian')}
  const uploadedDocuments:{name:string;path:string;mime_type:string;size:number}[]=[]
  try{
    for(const file of (type==='Student'?documentFiles:[])){
      const safeName=file.name.replace(/[^a-zA-Z0-9._-]/g,'_')
      const path=schoolId+'/'+generated+'/'+crypto.randomUUID()+'-'+safeName
      const {error:uploadError}=await supabase.storage.from('school-person-documents').upload(path,file,{contentType:file.type,upsert:false})
      if(uploadError)throw new Error('Document upload failed: '+uploadError.message)
      uploadedDocuments.push({name:file.name,path,mime_type:file.type,size:file.size})
    }
    if(uploadedDocuments.length)details.document_files=JSON.stringify(uploadedDocuments)
    const {data:saved,error}=await supabase.from('school_people').insert({school_id:schoolId,person_id:generated,record_type:type,full_name:name,details}).select('person_id,record_type,full_name,details').single()
    if(error)throw error
    if(!saved)throw new Error('The saved person record was not returned.')
    if(type==='Teacher'){
      const {data:credential,error:credentialError}=await supabase.functions.invoke('qr-attendance',{body:{action:'set_password',school_id:schoolId,teacher_person_id:generated,password:attendancePassword}})
      if(credentialError||!credential?.success){
        await supabase.from('school_people').delete().eq('school_id',schoolId).eq('person_id',generated)
        throw new Error(credential?.error||credentialError?.message||'Teacher attendance password could not be saved.')
      }
    }
    if(type==='Staff'){
      const {data:account,error:accountError}=await supabase.functions.invoke('invite-school-user',{body:{school_id:schoolId,email:staffEmail,role:'Staff',allowed_pages:staffAccessPages,initial_password:staffPassword,person_id:generated}})
      if(accountError||!account?.success){
        await supabase.from('school_people').delete().eq('school_id',schoolId).eq('person_id',generated)
        throw new Error(account?.error||accountError?.message||'Staff login account could not be created.')
      }
      setCreatedStaffCredentials({email:staffEmail,password:staffPassword,name,personId:generated})
    }
    let photoPath:string|null=null,photoProblem=''
    if(photo)try{photoPath=await savePhoto(schoolId,generated,photo)}catch(problem){photoProblem=problem instanceof Error?problem.message:'The photo could not be saved.'}
    setPhoto(null)
    setPeopleRecords(items=>[{id:saved.person_id,type:saved.record_type,name:saved.full_name,details:(saved.details||{}) as Record<string,string>,photo:photoPath},...items])
    setPeopleIdSettings(current=>{
      const key=type==='Student'?'student':type==='Teacher'?'teacher':type==='Staff'?'staff':details.work_role==='Cleaner'?'cleaner':'driver'
      const counter=(key+'Next') as keyof PeopleIdSettings
      return type==='Student'&&studentManualAdmission?current:{...current,[counter]:(current[counter] as number)+1}
    })
    setManualAdmissionNumber('')
    form.reset();if(type==='Student'){setStudentStandardSelection('');setStudentGroupSelection('')}
    notify(type==='Staff'?'Staff profile and direct login account created. Share the displayed credentials with the staff member.':type+' saved to the school database. ID: '+generated)
    if(photoProblem)notify('The record is saved without a photo. '+photoProblem+' Add the photo from the person\'s page.')
  }catch(error){
    if(uploadedDocuments.length)await supabase.storage.from('school-person-documents').remove(uploadedDocuments.map(item=>item.path))
    const message=error instanceof Error?error.message:'Could not save this record.'
    notify(message.includes('duplicate key')?'This ID / admission number already exists in the school database.':message)
  }
}
const notify=(message:string)=>showToast(message,/could not|failed|error|invalid|not saved|cannot/i.test(message)?'danger':'success')
 useSafetyFeed(schoolId)
 const safetyAccess=useSafety(state=>state.access),safetyLoaded=useSafety(state=>state.loaded),hasSafetyAlert=useSafety(state=>state.alerts.length>0),safetyMenu=safetyLoaded&&!safetyAccess?.available&&userRole==='Admin'?['Safety Overview']:safetyPages(safetyAccess)
 const visibleNavigation=schoolNavigation.filter(group=>userRole==='Admin'||!ADMIN_ONLY_GROUPS.includes(group.label)).map(group=>({...group,children:group.label==='Campus Safety'?safetyMenu:userRole==='Admin'||group.label==='RADX Support'?group.children:group.children.filter(child=>allowedPages.includes(pagePermission(group.label,child)))})).filter(group=>group.children.length>0)
 useEffect(()=>{if(activeParent==='Campus Safety'&&!safetyLoaded)return;if((userRole!=='Admin'||activeParent==='Campus Safety')&&!visibleNavigation.some(group=>group.label===activeParent&&group.children.includes(activeChild))){const first=visibleNavigation[0];if(first)navigateTo(first.label,first.children[0])}},[userRole,allowedPages.join('|'),activeParent,activeChild,safetyLoaded,safetyMenu.join('|')])
 // a safety notification was opened: /?safety=<incident>
 useEffect(()=>{const incident=new URLSearchParams(window.location.search).get('safety');if(!incident)return;const url=new URL(window.location.href);url.searchParams.delete('safety');window.history.replaceState(window.history.state,'',url);useSafety.setState({openIncident:incident});navigateTo('Campus Safety','Incident Centre')},[])
 const navigateTo=(toGroup:string,toPage:string,toConnector?:ConnectorKey)=>{const moved=MOVED_PAGES[toGroup+'/'+toPage],parent=moved?.[0]||toGroup,page=moved?.[1]||toPage,nextConnector=toConnector||(moved?.[2] as ConnectorKey|undefined)||null;const pages=schoolNavigation.find(group=>group.label===parent)?.children||[];const child=pages.includes(page)||!pages.length?page:pages[0];const url=new URL(window.location.href);url.searchParams.set('tab',parent);url.searchParams.set('page',child);if(nextConnector)url.searchParams.set('connector',nextConnector);else url.searchParams.delete('connector');window.history.pushState({acadamixNavigation:true},'',url);setActiveParent(parent);setActiveChild(child);setConnector(nextConnector);setOpenPersonId(null)}
 const openPerson=(person:NavPerson)=>{navigateTo('Peoples',directoryPage(person.type));setOpenPersonId(person.id)}
 const assignStudentSection=async(id:string,section:string,academicGroup?:string)=>{
  if(!workspaceLoaded){notify('School data is still loading. Please wait and retry.');return}
  const person=peopleRecords.find(item=>item.id===id)
  if(!person)return
  const standard=person.details.joining_standard||''
  const year=person.details.academic_year||academicYear
  const standardNumber=standard.match(/\d+/)?.[0]
  const yearPrefix=String(year).match(/\d{4}/)?.[0]?.slice(-2)||String(new Date().getFullYear()).slice(-2)
  const rollPrefix=standardNumber?yearPrefix+String(Number(standardNumber)).padStart(2,'0'):''
  const oldSection=person.details.section||''
  const nextRecords:PeopleRecord[]=peopleRecords.map(item=>{
    if(item.id!==id)return item
    const details:Record<string,string>={...item.details,section}
    if(academicGroup)details.academic_group=academicGroup
    else if(!section)delete details.academic_group
    return {...item,details}
  })
  const affectedSections=new Set([oldSection,section].filter(Boolean))
  const updates=new Map<string,Record<string,string>>()
  for(const record of nextRecords){
    if(record.type!=='Student'||record.details.joining_standard!==standard||(record.details.academic_year||academicYear)!==year)continue
    const recordSection=record.details.section||''
    if(!affectedSections.has(recordSection))continue
    const details={...record.details}
    updates.set(record.id,details)
  }
  for(const affectedSection of affectedSections){
    const cohort=nextRecords.filter(record=>record.type==='Student'&&record.details.joining_standard===standard&&(record.details.academic_year||academicYear)===year&&record.details.section===affectedSection)
      .sort((a,b)=>a.name.localeCompare(b.name,'en',{sensitivity:'base',numeric:true})||a.id.localeCompare(b.id))
    cohort.forEach((record,index)=>{
      const details={...(updates.get(record.id)||record.details)}
      if(rollPrefix)details.roll_number=rollPrefix+String(index+1).padStart(2,'0')
      else delete details.roll_number
      updates.set(record.id,details)
    })
  }
  if(!section){
    const details:Record<string,string>={...person.details,section:''}
    delete details.roll_number
    delete details.academic_group
    updates.set(id,details)
  }
  for(const [personId,details] of updates){
    const {error}=await supabase.from('school_people').update({details,updated_at:new Date().toISOString()}).eq('school_id',schoolId).eq('person_id',personId)
    if(error)throw new Error('Section / roll number update stopped at '+personId+': '+error.message+' Please retry the section assignment.')
  }
  setPeopleRecords(items=>items.map(item=>{const details=updates.get(item.id);return details?{...item,details}:item}))
  notify(rollPrefix&&section?'Section and group saved. Roll numbers regenerated in A–Z order.':'Section assignment saved.')
}
 const addSection=(event:FormEvent<HTMLFormElement>)=>{event.preventDefault();if(!workspaceLoaded){notify('School data is still loading. Please wait and retry.');return}const row=standards.find(item=>item.name===selectedStandard);if(!row)return;const isHigher=selectedStandard==='Standard 11'||selectedStandard==='Standard 12';if(isHigher){const group=sectionGroupSelection;if(!group){notify('Select an academic group first.');return}const suffix=newGroupSection.trim().toUpperCase().replace(/\s+/g,'-');if(!suffix)return;const clean=suffix.startsWith(group.toUpperCase()+'-')?suffix:group.toUpperCase()+'-'+suffix;const existing=row.groupSections?.[group]||[];if(existing.includes(clean)){notify('This section already exists in '+group+'.');return}if(existing.length>=10){notify('A group can have a maximum of 10 sections.');return}setStandards(items=>items.map(item=>item.name===selectedStandard?{...item,groupSections:{...(item.groupSections||{}),[group]:[...(item.groupSections?.[group]||[]),clean]},sections:Array.from(new Set([...Object.values({...item.groupSections,[group]:[...(item.groupSections?.[group]||[]),clean]}).flat()]))}:item));setNewGroupSection('');notify(clean+' added under '+group+'.');return}const clean=newSection.trim().toUpperCase();if(!clean)return;if(row.sections.includes(clean)){notify('This section already exists.');return}if(row.sections.length>=10){notify('A standard can have a maximum of 10 sections.');return}setStandards(items=>items.map(item=>item.name===selectedStandard?{...item,sections:[...item.sections,clean]}:item));setNewSection('');notify('Section '+clean+' added.')}
 const addAcademicGroup=(event:FormEvent<HTMLFormElement>)=>{event.preventDefault();const clean=newGroup.trim().toUpperCase();if(!clean)return;if((standards.find(item=>item.name==='Standard 11')?.groups||[]).some(group=>group.toLowerCase()===clean.toLowerCase())){notify('This academic group already exists.');return}setStandards(items=>items.map(item=>item.name==='Standard 11'||item.name==='Standard 12'?{...item,groups:[...(item.groups||[]),clean],groupSections:{...(item.groupSections||{}),[clean]:item.groupSections?.[clean]||[]},sections:Array.from(new Set(Object.values({...item.groupSections,[clean]:item.groupSections?.[clean]||[]}).flat()))}:item));setSectionGroupSelection(clean);setNewGroup('');notify(clean+' group added for Standards 11 and 12. Create its sections separately in each standard.')}
 useEffect(()=>setPhoto(null),[activeParent,activeChild])
 const entitlements=useEntitlements(schoolId)
 const openPlans=()=>navigateTo('Settings','Subscription & Billing')
 const pageFeature=featureForPage(activeParent,activeChild)
 const pageLocked=!!pageFeature&&isLocked(entitlements,pageFeature)
 const dashboard=()=> <OverviewDashboard schoolId={schoolId} schoolName={schoolName} academicYear={academicYear} onNavigate={(parent,child)=>navigateTo(parent,child)}/>
 const connectorPage=(key:ConnectorKey,pushNotice:PushNotice)=>{
  const feature=CONNECTOR_FEATURE[key]
  if(feature&&isLocked(entitlements,feature))return <LockedFeature feature={feature} planName={entitlements?.plan_name||'current'} isAdmin onPlans={openPlans}/>
  if(key==='whatsapp')return <WhatsAppBusiness schoolId={schoolId} schoolName={schoolName} isAdmin/>
  if(key==='sms')return <SmsConnector schoolId={schoolId} schoolName={schoolName} userRole={userRole} standards={standards}/>
  if(key==='gps')return <GpsTrackers schoolId={schoolId} notify={notify}/>
  if(key==='ai')return <AiSettings schoolId={schoolId} schoolName={schoolName} pushNotice={pushNotice} onOpenAssistant={()=>window.dispatchEvent(new Event('radx-open-ai'))}/>
  return safetyAccess?.available?<div><p className="pg-note">Cameras, detection settings and camera errors are managed in Campus Safety.</p><button type="button" className="primary-action" onClick={()=>navigateTo('Campus Safety',safetyMenu.includes('Camera Management')?'Camera Management':safetyMenu[0]||'Safety Overview')}>Open camera management</button></div>:<p className="pg-note is-warn">RADX has not switched on Campus Safety for this school yet. Ask through RADX Support.</p>
 }
 const photoField=<PhotoPicker value={photo} onChange={setPhoto} name="" onError={notify}/>
 const content=()=>{
  if(activeParent==='Overview')return dashboard()
  if(activeParent==='Academic'&&activeChild==='Standards')return <Standards schoolId={schoolId} academicYear={academicYear} standards={standards} records={peopleRecords} selected={selectedStandard} onSelect={setSelectedStandard}
   manage={<div className="standards-page">
    <div className="standards-detail"><div className="standards-detail-head"><div><span className="section-eyebrow">MANAGE SECTIONS</span><h3>{selectedStandard}</h3><p>{selectedStandard==='Standard 11'||selectedStandard==='Standard 12'?'Manage academic streams and create sections separately for this standard.':'Create and organise sections for this standard.'}</p></div><span className="standards-capacity">Maximum 10 sections</span></div>
     {(selectedStandard==='Standard 11'||selectedStandard==='Standard 12')?<><div className="standards-form-card"><div className="standards-card-title"><div><b>Create a group section</b><span>Choose a stream and add a section suffix, such as A or B.</span></div></div><form className="standards-create-form" onSubmit={addSection}><label>Academic group<select value={sectionGroupSelection} onChange={e=>setSectionGroupSelection(e.target.value)} required><option value="">Select group</option>{(standards.find(row=>row.name==='Standard 11')?.groups||[]).map(group=><option key={group}>{group}</option>)}</select></label><label>Section suffix<input value={newGroupSection} onChange={e=>setNewGroupSection(e.target.value)} placeholder="e.g. A" required/></label><button type="submit" disabled={!sectionGroupSelection||((standards.find(row=>row.name===selectedStandard)?.groupSections?.[sectionGroupSelection]||[]).length>=10)}>+ Add section</button></form></div>
      <div className="standards-groups-list">{(standards.find(row=>row.name==='Standard 11')?.groups||[]).map(group=>{const sections=standards.find(row=>row.name===selectedStandard)?.groupSections?.[group]||[];return <div className="standards-group-card" key={group}><div><b>{group}</b><span>{sections.length}/10 sections</span></div><div className="standards-section-chips">{sections.length?sections.map(section=><span className="section-chip" key={section}>{section}</span>):<small>No sections yet</small>}</div></div>})}</div>
      <div className="standards-form-card standards-groups-admin"><div className="standards-card-title"><div><b>Academic groups</b><span>Shared group list for Standards 11 and 12; sections remain independent.</span></div></div>{selectedStandard==='Standard 11'&&<form className="standards-create-form" onSubmit={addAcademicGroup}><label>New group name<input value={newGroup} onChange={e=>setNewGroup(e.target.value)} placeholder="e.g. COMPUTER SCIENCE" required/></label><button type="submit">+ Add group</button></form>}<div className="standards-section-chips">{(standards.find(row=>row.name==='Standard 11')?.groups||[]).map(group=><span className="section-chip" key={group}>{group}</span>)}</div></div>
     </>:<><div className="standards-form-card"><div className="standards-card-title"><div><b>Sections in {selectedStandard}</b><span>Add up to 10 sections. Use simple labels such as A, B or C.</span></div><span className="standards-capacity">{standards.find(row=>row.name===selectedStandard)?.sections.length||0}/10 used</span></div><form className="standards-create-form standards-create-single" onSubmit={addSection}><label>New section name<input value={newSection} onChange={e=>setNewSection(e.target.value)} placeholder="e.g. A" required/></label><button type="submit" disabled={(standards.find(row=>row.name===selectedStandard)?.sections.length||0)>=10}>+ Add section</button></form></div><div className="standards-section-overview"><div className="standards-card-title"><div><b>Available sections</b><span>Sections currently configured for this standard.</span></div></div><div className="standards-section-chips">{(standards.find(row=>row.name===selectedStandard)?.sections||[]).length?standards.find(row=>row.name===selectedStandard)?.sections.map(section=><span className="section-chip" key={section}>{section}</span>):<div className="standards-empty"><BookOpen size={22}/><b>No sections created yet</b><span>Add the first section above to start allotting students.</span></div>}</div></div></>}
    </div></div>}
   allot={<StandardStudentAllocation schoolId={schoolId} standard={selectedStandard} standards={standards} records={peopleRecords} onAssign={assignStudentSection} onSectionRoomChange={(section,roomId)=>setStandards(items=>items.map(item=>item.name===selectedStandard?{...item,sectionRooms:{...(item.sectionRooms||{}),[section]:roomId}}:item))}/>}/>
  if(activeParent==='Academic'&&activeChild==='Teacher Allotment')return <TeacherAllotment schoolId={schoolId} academicYear={academicYear} records={peopleRecords} standards={standards} notify={notify}/>
  if(activeParent==='School Plan'&&activeChild==='School Design')return userRole==='Admin'?<SchoolDesign key="school-plan" schoolId={schoolId} onSeatingPage={seating=>navigateTo('School Plan',seating?'3D Exam Seating':'School Design')} schoolName={schoolName} standards={standards.map(row=>({name:row.name,sections:row.sections||[]}))}/>:<section className="workspace-panel"><h2>Access restricted</h2><p>Only the school Admin can design the school.</p></section>
  if(activeParent==='School Plan'&&activeChild==='3D Exam Seating')return userRole==='Admin'?<SchoolDesign key="school-plan" seatingPage schoolId={schoolId} schoolName={schoolName} onSeatingPage={seating=>navigateTo('School Plan',seating?'3D Exam Seating':'School Design')} standards={standards.map(row=>({name:row.name,sections:row.sections||[]}))}/>:<section className="workspace-panel"><h2>Access restricted</h2><p>Only the school Admin can set up exam seating.</p></section>
  if(activeParent==='Academic'&&['Subjects','Timetable'].includes(activeChild))return <AcademicPlanning schoolId={schoolId} schoolName={schoolName} academicYear={academicYear} standards={standards} teachers={peopleRecords.filter(p=>p.type==='Teacher').map(p=>({id:p.id,name:p.name,range:p.details.teaching_range||'',subject:p.details.experience_subject||''}))} page={activeChild} userRole={userRole} allowedPages={allowedPages} notify={notify}/>
  if(activeParent==='Academic'&&activeChild==='Attendance')return <QrAttendance schoolId={schoolId} academicYear={academicYear} standards={standards} userRole={userRole} notify={notify} openReports={visibleNavigation.some(g=>g.label==='Academic'&&g.children.includes('Attendance Reports'))?()=>navigateTo('Academic','Attendance Reports'):undefined}/>
   if(activeParent==='Academic'&&activeChild==='Attendance Reports')return <AttendanceReports schoolId={schoolId} userRole={userRole} records={peopleRecords} notify={notify}/>
  if(activeParent==='Academic'&&activeChild==='Exam Schedule')return <ExamSchedule schoolId={schoolId} academicYear={academicYear} standards={standards} notify={notify} openSeating={visibleNavigation.some(g=>g.label==='Academic'&&g.children.includes('Seat Allotment'))?()=>navigateTo('Academic','Seat Allotment'):undefined}/>
  if(activeParent==='Academic'&&activeChild==='Marks Entry')return <MarkEntry schoolId={schoolId} academicYear={academicYear} records={peopleRecords} canCorrect={userRole==='Admin'||allowedPages.includes('Exam Schedules')} notify={notify}/>
  if(activeParent==='Academic'&&activeChild==='Student Performance')return <Performance schoolId={schoolId} academicYear={academicYear} records={peopleRecords}/>
  if(activeParent==='Academic'&&activeChild==='Seat Allotment')return <SeatAllotment schoolId={schoolId} academicYear={academicYear} records={peopleRecords} notify={notify}/>
  
  if(activeParent==='Admission'&&activeChild==='Create Student')return <section className="workspace-panel admission-workspace"><div className="workspace-heading"><div><h2>Create Student</h2><p>Enter student, parent or guardian and joining details.</p></div></div><form className="people-form" onSubmit={event=>addPerson(event,'Student')}>{photoField}<div className="people-form-grid"><label>Admission number<div className="id-entry-row"><input name="admission_number" value={studentManualAdmission?manualAdmissionNumber:nextPersonId('Student')} onChange={e=>setManualAdmissionNumber(e.target.value)} readOnly={!studentManualAdmission} placeholder="Generated admission number"/><label className="inline-check"><input type="checkbox" checked={studentManualAdmission} onChange={e=>{setStudentManualAdmission(e.target.checked);setManualAdmissionNumber('')}}/> Enter manually</label></div></label><label>Student name<input name="name" placeholder="Full name" required/></label><label>Date of birth<input name="dob" type="date" required/></label><label>Gender<select name="gender" required><option value="">Select gender</option><option>Male</option><option>Female</option><option>Other</option></select></label><label>Mother name<input name="mother_name" placeholder="Mother's full name"/></label><label>Father name<input name="father_name" placeholder="Father's full name"/></label><label>Mother mobile number<IndianPhoneInput name="mother_phone"/></label><label>Father mobile number<IndianPhoneInput name="father_phone"/></label><label>Guardian name <span className="field-hint">(optional)</span><input name="guardian_name" defaultValue="-" placeholder="Enter - if no guardian"/></label><label>Guardian relationship<input name="guardian_relationship" defaultValue="-" placeholder="e.g. Uncle, Grandmother; - if none"/></label><label>Guardian mobile number<IndianPhoneInput name="guardian_phone" allowDash defaultValue="-"/></label><fieldset className="primary-contact-field"><legend>Primary contact for bus & SMS</legend><label><input type="radio" name="primary_contact" value="Father" defaultChecked/> Father</label><label><input type="radio" name="primary_contact" value="Mother"/> Mother</label><label><input type="radio" name="primary_contact" value="Guardian"/> Guardian</label></fieldset><label>Address line 1<input name="address_line_1" placeholder="Door no., street and area" required/></label><label>Address line 2<input name="address_line_2" placeholder="Landmark / locality"/></label><label>Town / City<input name="town_city" placeholder="Town or city" required/></label><label>Sub-town / Village<input name="sub_town" placeholder="Sub-town or village"/></label><label>Current academic year of joining<input name="academic_year" value={academicYear} readOnly/></label><label>Previous schooling<input name="previous_schooling" placeholder="Previous school name"/></label><label>Joining standard<select name="joining_standard" value={studentStandardSelection} onChange={e=>{setStudentStandardSelection(e.target.value);setStudentGroupSelection('')}} required><option value="">Select standard</option>{standards.map(row=><option key={row.name} value={row.name}>{row.name}</option>)}</select></label>{(studentStandardSelection==='Standard 11'||studentStandardSelection==='Standard 12')&&<label>Academic group<select name="academic_group" value={studentGroupSelection} onChange={e=>setStudentGroupSelection(e.target.value)} required><option value="">Select group</option>{(standards.find(row=>row.name==='Standard 11')?.groups||[]).map(group=><option key={group}>{group}</option>)}</select></label>}</div><p className="people-form-note">After saving, upload the TC and other certificates in Admission → Documentation.</p>
  <button className="primary-action" type="submit">+ Create student</button><p className="people-form-note">Admission number uses the prefix and sequence configured in Settings. You can switch on manual entry if needed.</p></form></section>
  if(activeParent==='Admission'&&activeChild==='Create Teacher')return <section className="workspace-panel admission-workspace"><div className="workspace-heading"><div><h2>Create Teacher</h2><p>Enter teacher profile, subject and experience details.</p></div></div><form className="people-form" onSubmit={event=>addPerson(event,'Teacher')}>{photoField}<div className="people-form-grid"><label>Teacher ID<input value={nextPersonId('Teacher')} readOnly/></label><label>Teacher name<input name="name" placeholder="Full name" required/></label><label>Date of birth<input name="dob" type="date" required/></label><label>Gender<select name="gender" required><option value="">Select gender</option><option>Male</option><option>Female</option><option>Other</option></select></label><label>Experience subject<input name="experience_subject" placeholder="e.g. Mathematics" required/></label><label>Experience years<input name="experience_years" type="number" min="0" step="1" placeholder="Years" required/></label><label>Teaching range<select name="teaching_range" required><option value="">Select teaching range</option><option>KG - UKG</option><option>1 - 5</option><option>6 - 8</option><option>9 - 10</option><option>11 - 12</option></select></label><label>Previous teaching academic name<input name="previous_teaching_school" placeholder="Previous school / institution"/></label><label>Joining year<input name="joining_year" value={new Date().getFullYear()} readOnly/></label><label>Phone number<IndianPhoneInput name="phone" required/></label><label>Address<input name="address" placeholder="Door no., street and area" required/></label><label>Town / City<input name="town_city" placeholder="Town or city" required/></label><label>Salary per month<input name="salary_per_month" type="number" min="0" step="0.01" placeholder="Monthly salary" required/></label><label>QR attendance password<input name="attendance_password" type="password" minLength={8} autoComplete="new-password" placeholder="Set a private attendance password" required/><small>Teacher uses this only after scanning the classroom QR. No RADX app account is created.</small></label></div><button className="primary-action" type="submit">+ Create teacher</button></form></section>
  if(activeParent==='Admission'&&activeChild==='Create Staff')return <section className="workspace-panel admission-workspace"><div className="workspace-heading"><div><h2>Create Staff</h2><p>Create the staff profile and RADX login directly. No invitation or acceptance step.</p></div></div><form className="people-form" onSubmit={event=>addPerson(event,'Staff')}>{photoField}<div className="people-form-grid"><label>Staff ID<input value={nextPersonId('Staff')} readOnly/></label><label>Staff name<input name="name" placeholder="Full name" required/></label><label>Phone number<IndianPhoneInput name="phone" required/></label><label>Address<input name="address" placeholder="Door no., street and area" required/></label><label>Town / City<input name="town_city" placeholder="Town or city" required/></label><label>Role of work<input name="work_role" placeholder="e.g. Office assistant, Lab assistant" required/></label><label>Email ID<input name="staff_email" type="email" autoComplete="email" placeholder="staff@school.com" required/></label><label>Login password<input name="staff_password" type="password" minLength={8} maxLength={72} autoComplete="new-password" placeholder="Set initial password" required/></label><label>Salary per month<input name="salary_per_month" type="number" min="0" step="0.01" placeholder="Monthly salary" required/></label></div><div className="permission-heading"><div><b>Staff app access</b><span>Select the pages this staff member can open after login.</span></div><span>{staffAccessPages.length} selected</span></div><div className="permission-grid">{rolePageOptions.map(option=>{const checked=staffAccessPages.includes(option.child);return <label className={'permission-option '+(checked?'permission-enabled':'')} key={option.parent+':'+option.child}><input type="checkbox" checked={checked} onChange={()=>setStaffAccessPages(items=>items.includes(option.child)?items.filter(item=>item!==option.child):[...items,option.child])}/><span><b>{option.label}</b><small>{option.parent}</small></span><i>{checked?'Enabled':'Disabled'}</i></label>})}</div><p className="people-form-note">The Admin creates the login immediately. Share the Email ID and password with the staff member directly. Password is never saved in the staff profile.</p><button className="primary-action" type="submit">+ Create staff & login</button></form>{createdStaffCredentials&&<div className="role-user-form" style={{marginTop:18}}><div className="permission-heading"><div><b>Staff login created</b><span>Share these credentials with the staff member. This password is shown only in this confirmation.</span></div></div><div className="settings-info-grid"><div><span>Staff</span><b>{createdStaffCredentials.name} · {createdStaffCredentials.personId}</b></div><div><span>Email ID</span><b>{createdStaffCredentials.email}</b></div><div><span>Temporary password</span><b>{createdStaffCredentials.password}</b></div></div><button className="primary-action" type="button" onClick={()=>{void navigator.clipboard.writeText('RADX Staff Login\nEmail: '+createdStaffCredentials.email+'\nPassword: '+createdStaffCredentials.password);notify('Staff login credentials copied.')}}>Copy login credentials</button><button className="session-force-button" type="button" onClick={()=>setCreatedStaffCredentials(null)}>Close credentials</button></div>}</section>
  if(activeParent==='Admission'&&activeChild==='Create Driver & Cleaner')return <section className="workspace-panel admission-workspace"><div className="workspace-heading"><div><h2>Create Driver & Cleaner</h2><p>Register a driver or cleaner with their contact details.</p></div></div><form className="people-form" onSubmit={event=>addPerson(event,'Driver & Cleaner')}>{photoField}<div className="people-form-grid"><label>Person ID<input value={nextPersonId('Driver & Cleaner',driverCleanerRole)} readOnly/></label><label>Name<input name="name" placeholder="Full name" required/></label><label>Phone number<IndianPhoneInput name="phone" required/></label><label>Role of work<select name="work_role" value={driverCleanerRole} onChange={e=>setDriverCleanerRole(e.target.value)} required><option value="Driver">Driver</option><option value="Cleaner">Cleaner</option></select></label><label>Address<input name="address" placeholder="Door no., street and area" required/></label><label>Town / City<input name="town_city" placeholder="Town or city" required/></label><label>Salary per month<input name="salary_per_month" type="number" min="0" step="0.01" placeholder="Monthly salary" required/></label></div><p className="people-form-note">After saving, upload the license and other proofs in Admission → Documentation.</p><button className="primary-action" type="submit">+ Create driver / cleaner</button></form></section>
  if(activeParent==='Admission'&&activeChild==='Documentation')return <AdmissionDocuments schoolId={schoolId} notify={notify}/>
  if(activeParent==='Admission')return <ModulePlaceholder title={activeChild} subtitle="School admission and people registration." icon={<Users/>} details={['Select a creation tab to register a person']}/>
  if(activeParent==='Finance')return <Fees key={activeChild} schoolId={schoolId} academicYear={academicYear} page={activeChild} canRevoke={userRole==='Admin'} notify={notify} openCollect={visibleNavigation.some(g=>g.label==='Finance'&&g.children.includes('Fees'))?()=>navigateTo('Finance','Fees'):undefined}/>
  if(activeParent==='Academic'&&activeChild==='Announcements')return <Announcements schoolId={schoolId} academicYear={academicYear} standards={standards} notify={notify}/>
  if(activeParent==='Peoples'&&activeChild==='Parent Book')return <ParentBook schoolId={schoolId} academicYear={academicYear} records={peopleRecords} notify={notify} onOpenStudent={userRole==='Admin'||allowedPages.includes('Students')?id=>{navigateTo('Peoples','Students');setOpenPersonId(id)}:undefined} onChanged={(ids,changes)=>setPeopleRecords(items=>items.map(item=>ids.includes(item.id)?{...item,details:{...item.details,...changes}}:item))}/>
  if(activeParent==='Peoples'){const kind=activeChild as 'Students'|'Teachers'|'Staff'|'Driver & Cleaner';return <PeopleDirectory key={kind} schoolId={schoolId} academicYear={academicYear} kind={kind} openId={openPersonId} onOpen={setOpenPersonId} notify={notify} canEditPhoto={userRole==='Admin'||allowedPages.includes(kind)}
   onPhoto={(id,path)=>setPeopleRecords(items=>items.map(item=>item.id===id?{...item,photo:path}:item))} records={peopleRecords.filter(record=>record.type===({Students:'Student',Teachers:'Teacher',Staff:'Staff'} as Record<string,string>)[kind]||(kind==='Driver & Cleaner'&&record.type===kind))}/>}
  if(activeParent==='Transport')return <Transport key={activeChild} schoolId={schoolId} academicYear={academicYear} records={peopleRecords} page={activeChild} notify={notify} openSetup={userRole==='Admin'?()=>navigateTo('Settings','Connectors','gps'):undefined}/>;
  if(activeParent==='Campus Safety')return <CampusSafety schoolId={schoolId} schoolName={schoolName} academicYear={academicYear} page={activeChild} isAdmin={userRole==='Admin'} planName={entitlements?.plan_name||'current'} onPage={page=>navigateTo('Campus Safety',page)} onDesign={()=>navigateTo('School Plan','School Design')} onPlans={openPlans} onSupport={()=>navigateTo('RADX Support','RADX Support')}/>
  if(activeParent==='RADX Support')return <RadxSupport schoolId={schoolId} isAdmin={userRole==='Admin'} notify={notify} pages={visibleNavigation.flatMap(group=>group.children.map(child=>group.label+'/'+child))}/>
  if(activeParent==='Settings')return <AdminSettings schoolId={schoolId} schoolName={schoolName} section={activeChild} userRole={userRole} notify={notify} onNavigate={section=>navigateTo('Settings',section)}
   people={peopleRecords} pageOptions={rolePageOptions} roleDefaults={rolePageDefaults} session={{adminKeepSignedIn,setAdminKeepSignedIn,adminAutoLogout,setAdminAutoLogout,roleAutoLogout,setRoleAutoLogout}}
   connectors={pushNotice=><ConnectorsHub schoolId={schoolId} open={connector} onOpen={key=>navigateTo('Settings','Connectors',key||undefined)} render={key=>connectorPage(key,pushNotice)}/>}/>
  return <ModulePlaceholder title={activeChild} subtitle="School workspace module." icon={<FileText/>} details={['This section is ready for its implementation step']}/>
 }
 const pageTitle=activeParent==='Admission'?pageDisplayName(activeChild):pageLabel(activeParent,activeChild)
 return <><AppShell groups={visibleNavigation} activeGroup={activeParent} activePage={activeChild} onNavigate={navigateTo} people={peopleRecords} onOpenPerson={openPerson} schoolName={schoolName} schoolId={schoolId} academicYear={academicYear} userRole={userRole} theme={theme} onToggleTheme={()=>setTheme(current=>current==='light'?'dark':'light')} onSignOut={onSignOut}>
 {hasSafetyAlert&&<Suspense fallback={null}><AlertCenter schoolId={schoolId} isAdmin={userRole==='Admin'} onPage={page=>navigateTo('Campus Safety',page)} onDesign={()=>navigateTo('School Plan','School Design')}/></Suspense>}{!hasOwnHeading(activeParent,activeChild)&&<div className="workspace-page-heading"><div><h1>{pageTitle}</h1><p>{activeParent==='Overview'?'Your school workspace at a glance.':'Manage '+pageTitle.toLowerCase().replace(/\bai\b/g,'AI').replace('whatsapp business','WhatsApp Business').replace(/\b(sms|gps|qr|radx|3d)\b/g,word=>word.toUpperCase())+' for '+(schoolName||'your school')+'.'}</p></div></div>}<Suspense fallback={null}><PlatformNotice schoolId={schoolId}/></Suspense>{activeChild!=='Subscription & Billing'&&<SubscriptionNotice e={entitlements} isAdmin={userRole==='Admin'} onOpen={openPlans}/>}<LockedDialog planName={entitlements?.plan_name||'current'} isAdmin={userRole==='Admin'} onPlans={openPlans}/>{!workspaceLoaded&&!workspaceLoadError&&<div className="inline-notice notice-neutral" role="status"><Activity size={16}/><div><b>Loading school data</b><p>Fetching your saved records and settings.</p></div></div>}{workspaceLoadError&&<div className="inline-notice notice-warning" role="alert"><CircleAlert size={16}/><div><b>School data sync issue</b><p>{workspaceLoadError}</p></div></div>}<Suspense fallback={<section className="workspace-panel page-loading" aria-busy="true"><p>Loading…</p></section>}>{pageLocked&&pageFeature?<LockedFeature feature={pageFeature} planName={entitlements?.plan_name||'current'} isAdmin={userRole==='Admin'} onPlans={openPlans}/>:content()}</Suspense><footer className="footer"><span>© 2026 AI ACADAMIX</span><span>Powered by RADX</span><span className="footer-status"><i/> School workspace</span></footer></AppShell>{schoolId&&userRole!=='Teacher'&&<Suspense fallback={null}><AiLauncher schoolId={schoolId} schoolName={schoolName} onOpenSettings={userRole==='Admin'?()=>navigateTo('Settings','Connectors','ai'):undefined}/></Suspense>}</>
}

// Role accounts given a temporary / Admin-set password must choose their own before using the app.
function PasswordChangeGate({schoolId,role,children}:{schoolId:string;role:string;children:React.ReactNode}){
 const [state,setState]=useState<'checking'|'required'|'ok'>(role==='Admin'?'ok':'checking')
 const [password,setPassword]=useState(''),[confirm,setConfirm]=useState(''),[error,setError]=useState(''),[saving,setSaving]=useState(false)
 useEffect(()=>{if(role==='Admin'){setState('ok');return}let cancelled=false;supabase.auth.getUser().then(({data})=>{if(!cancelled)setState(data.user?.app_metadata?.must_change_password===true?'required':'ok')});return()=>{cancelled=true}},[role,schoolId])
 if(state==='ok')return <>{children}</>
 if(state==='checking')return <div className="splash-screen"><div className="splash-loader"><i/></div></div>
 const submit=async(event:FormEvent)=>{event.preventDefault();setError('')
  if(password.length<8||password.length>72||!/[A-Za-z]/.test(password)||!/\d/.test(password)){setError('Use 8-72 characters with letters and numbers.');return}
  if(password!==confirm){setError('Passwords do not match.');return}
  setSaving(true)
  const {error:updateError}=await supabase.auth.updateUser({password})
  if(updateError){setSaving(false);setError(updateError.message);return}
  const {error:markError}=await supabase.rpc('mark_my_password_changed',{p_school_id:schoolId})
  setSaving(false)
  if(markError){setError('Password changed, but the reset flag could not be cleared: '+markError.message);return}
  setPassword('');setConfirm('');setState('ok')}
 return <div className="auth-page"><form className="auth-card" onSubmit={submit} style={{maxWidth:420,margin:'10vh auto',padding:28,display:'flex',flexDirection:'column',gap:12}}>
  <LockKeyhole size={28}/><h2 style={{margin:0}}>Set your new password</h2><p style={{margin:0,color:'var(--ax-muted)'}}>Your administrator issued a temporary password. Choose your own password to continue.</p>
  <label style={{display:'flex',flexDirection:'column',gap:4}}>New password<input type="password" value={password} onChange={e=>setPassword(e.target.value)} autoComplete="new-password" required/></label>
  <label style={{display:'flex',flexDirection:'column',gap:4}}>Confirm password<input type="password" value={confirm} onChange={e=>setConfirm(e.target.value)} autoComplete="new-password" required/></label>
  {error&&<p style={{color:'var(--ax-danger)',margin:0}}>{error}</p>}
  <button className="auth-submit" type="submit" disabled={saving}>{saving?'Saving…':'Save password and continue'}</button>
  <button type="button" className="plan-back-button" onClick={async()=>{await supabase.auth.signOut();window.location.reload()}}>Sign out</button>
 </form></div>
}

function ModulePlaceholder({title,subtitle,icon,details}:{title:string;subtitle:string;icon:React.ReactNode;details:string[]}){return <section className="workspace-panel"><div className="module-placeholder"><div className="module-placeholder-icon">{icon}</div><h2>{title}</h2><p>{subtitle}</p><ul>{details.map(item=><li key={item}>{item}</li>)}</ul></div></section>}

function IndianPhoneInput({name,required=false,allowDash=false,defaultValue}:{name:string;required?:boolean;allowDash?:boolean;defaultValue?:string}) {
 return <div className="indian-phone-input"><span>+91</span><input name={name} type="tel" inputMode="numeric" autoComplete="tel-national" maxLength={allowDash?10:10} minLength={allowDash?0:10} pattern={allowDash?'(?:[6-9][0-9]{9}|-)':'[6-9][0-9]{9}'} defaultValue={defaultValue} onInput={event=>{const value=event.currentTarget.value;if(allowDash&&value.trim()==='-')return;event.currentTarget.value=value.replace(/\D/g,'').slice(0,10)}} placeholder={allowDash?'10-digit mobile or -':'10-digit mobile number'} required={required} title="Enter a valid 10-digit Indian mobile number"/></div>
}


export default App


const accessRoles = [
  'Admin',
  'Cashier-Staff',
  'Accountant-Staff',
  'Principal',
  'Assistant Principal',
  'Correspondent',
  'Academic Director',
  'Staff',
]

const ACTIVE_SCHOOL_STORAGE_KEY = 'radx_active_school_id'

function AuthScreen() {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [schoolId, setSchoolId] = useState('')
  const [role, setRole] = useState('Admin')
  const [sessionRole,setSessionRole]=useState('Admin')
  const [sessionPages,setSessionPages]=useState<string[]>([])
  const [sessionTeacherPersonId,setSessionTeacherPersonId]=useState<string|null>(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [schoolStatus, setSchoolStatus] = useState<'idle' | 'checking' | 'verified' | 'unavailable'>('idle')
  const [authenticated, setAuthenticated] = useState(false)
  const [authLoading,setAuthLoading]=useState(true)
  const [isLoggingIn, setIsLoggingIn] = useState(false)
  const [showResendConfirmation, setShowResendConfirmation] = useState(false)
  const [isResendingConfirmation, setIsResendingConfirmation] = useState(false)
  const [notice, setNotice] = useState('')
  const [schoolName, setSchoolName] = useState('')
  const [schoolLogoUrl, setSchoolLogoUrl] = useState('')
  const [adminEmail, setAdminEmail] = useState('')
  const [adminPassword, setAdminPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [isRegistering, setIsRegistering] = useState(false)
  const [registrationPending, setRegistrationPending] = useState<{
    userId: string
    email: string
    schoolName: string
    token: string
    needsEmailConfirmation: boolean
  } | null>(null)
  const [registrationResult, setRegistrationResult] = useState<{
    schoolId: string
    schoolName: string
    adminEmail: string
    needsEmailConfirmation: boolean
    userId: string
    registrationToken: string
  } | null>(null)
  const [setupStep, setSetupStep] = useState<'details' | 'plans'>('details')
  const [termsAccepted, setTermsAccepted] = useState(false)
  const [termsOpen, setTermsOpen] = useState(false)
  const [setupComplete, setSetupComplete] = useState<{ plan: string; trialEndsAt: string | null; status: string } | null>(null)
  const [setupSaving, setSetupSaving] = useState(false)
  const [trialDays, setTrialDays] = useState<number | null>(null)
  // A code screen in progress: who it is for, what the server sent, and what to do once the server accepts the code.
  const [codeStep, setCodeStep] = useState<{ who: Purpose; sent: Sent; next: () => void; cancel: () => void; cancelLabel?: string; note?: string } | null>(null)
  const emailProof = useRef('')
  const restoreRef = useRef<() => Promise<void>>(async () => undefined)
  const [schoolDetails, setSchoolDetails] = useState({ address_line_1: '', address_line_2: '', pincode: '', city_town: '', state: '', school_started_year: '', student_strength: '', bus_count: '', staff_count: '', teacher_count: '' })

  useEffect(() => {
    const timer = window.setTimeout(() => setNotice(''), 4200)
    return () => window.clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') {
        window.localStorage.removeItem(ACTIVE_SCHOOL_STORAGE_KEY)
        setAuthenticated(false)
        setSessionRole('Admin')
        setSessionPages([])
        setSessionTeacherPersonId(null)
        setSchoolStatus('idle')
        setPassword('')
      }
    })
    return () => subscription.unsubscribe()
  }, [])

  const leaveCodeStep = async () => {
    setCodeStep(null)
    setPassword('')
    await supabase.auth.signOut().catch(() => undefined)
  }

  /** The password was right; now the code. `next` runs only after the server has accepted the code. */
  const askSignInCode = async (next: () => void) => {
    const who: Purpose = { purpose: 'sign_in', ...(emailProof.current ? { proof: emailProof.current } : {}) }
    emailProof.current = ''
    const sent = await sendCode(who)
    if (!sent.ok) {
      await supabase.auth.signOut().catch(() => undefined)
      throw new Error(sent.message)
    }
    if ('alreadyVerified' in sent) { next(); return }
    setCodeStep({ who: { purpose: 'sign_in' }, sent, next: () => { setCodeStep(null); next() }, cancel: () => void leaveCodeStep() })
  }

  useEffect(() => {
    let mounted = true
    const activateSchool = async (userId: string, selectedSchoolId: string) => {
      const normalizedSchoolId = selectedSchoolId.trim().toUpperCase()
      const { data: adminSchool, error: adminError } = await supabase
        .from('school_tenants')
        .select('school_id,school_name')
        .eq('school_id', normalizedSchoolId)
        .eq('admin_user_id', userId)
        .maybeSingle()
      if (adminError) throw adminError
      if (adminSchool) {
        window.localStorage.setItem(ACTIVE_SCHOOL_STORAGE_KEY, normalizedSchoolId)
        if (mounted) {
          setSessionRole('Admin')
          setSessionPages([])
          setSessionTeacherPersonId(null)
          setSchoolId(adminSchool.school_id)
          setSchoolName(adminSchool.school_name)
          setSchoolStatus('verified')
          setAuthenticated(true)
        }
        return true
      }

      const { data: membership, error: membershipError } = await supabase
        .from('school_user_roles')
        .select('school_id,role,allowed_pages,status,person_id')
        .eq('school_id', normalizedSchoolId)
        .eq('user_id', userId)
        .maybeSingle()
      if (membershipError) throw membershipError
      if (!membership || membership.status !== 'active') return false
      // Teacher logins have no app access; they only use the Teacher Attendance Portal.
      if (membership.role === 'Teacher') { await supabase.auth.signOut().catch(() => undefined); return false }

      const { data: memberSchool, error: memberSchoolError } = await supabase
        .from('school_tenants')
        .select('school_id,school_name')
        .eq('school_id', membership.school_id)
        .maybeSingle()
      if (memberSchoolError) throw memberSchoolError
      if (!memberSchool) return false
      window.localStorage.setItem(ACTIVE_SCHOOL_STORAGE_KEY, normalizedSchoolId)
      if (mounted) {
        setSessionRole(membership.role)
        setSessionPages(membership.allowed_pages || [])
        setSessionTeacherPersonId(membership.person_id || null)
        setSchoolId(memberSchool.school_id)
        setSchoolName(memberSchool.school_name)
        setSchoolStatus('verified')
        setAuthenticated(true)
      }
      return true
    }

    const restoreSession = async () => {
      try {
        const { data: { user }, error: userError } = await supabase.auth.getUser()
        if (userError) throw userError
        if (!user) return
        if (await codeNeeded()) {
          await askSignInCode(() => { setAuthLoading(true); void restoreRef.current() })
          return
        }

        const savedSchoolId = window.localStorage.getItem(ACTIVE_SCHOOL_STORAGE_KEY)
        if (savedSchoolId) {
          const restored = await activateSchool(user.id, savedSchoolId)
          if (!restored) {
            window.localStorage.removeItem(ACTIVE_SCHOOL_STORAGE_KEY)
            await supabase.auth.signOut()
            if (mounted) setNotice('Your saved school access is no longer active. Verify your School ID and sign in again.')
          }
          return
        }

        const { data: adminSchool, error: adminError } = await supabase
          .from('school_tenants')
          .select('school_id')
          .eq('admin_user_id', user.id)
          .maybeSingle()
        if (adminError) throw adminError
        if (adminSchool) {
          await activateSchool(user.id, adminSchool.school_id)
          return
        }

        const { data: memberships, error: membershipsError } = await supabase
          .from('school_user_roles')
          .select('school_id')
          .eq('user_id', user.id)
          .eq('status', 'active')
        if (membershipsError) throw membershipsError
        if (memberships?.length === 1) {
          await activateSchool(user.id, memberships[0].school_id)
        } else {
          await supabase.auth.signOut()
          if (mounted && (memberships?.length || 0) > 1) {
            setNotice('This account belongs to more than one school. Enter the School ID for the school you want to access, then log in.')
          }
        }
      } catch (error) {
        if (mounted) setNotice(error instanceof Error ? 'Could not restore your session: ' + error.message : 'Could not restore your session.')
      } finally {
        if (mounted) setAuthLoading(false)
      }
    }

    restoreRef.current = restoreSession
    void restoreSession()
    return () => { mounted = false }
  }, [])


  const verifySchool = async () => {
    if (!schoolId.trim()) {
      setSchoolStatus('idle')
      setNotice('Enter your School ID to continue.')
      return
    }
    setSchoolStatus('checking')
    setNotice('')
    try {
      const { data, error } = await supabase.functions.invoke('verify-school', {
        body: { school_id: schoolId.trim().toUpperCase() },
      })
      if (error || !data?.school) {
        setSchoolStatus('unavailable')
        setNotice(data?.error || error?.message || 'No registered school was found for this School ID.')
        return
      }
      setSchoolName(data.school.school_name)
      setSchoolLogoUrl(data.school.school_logo_url || '')
      setSchoolStatus('verified')
    } catch {
      setSchoolStatus('unavailable')
      setNotice('School ID verification failed. Check your connection and retry.')
    }
  }

  /** Opens the school workspace for a session that has passed every sign-in step. */
  const openSchool = async (userId: string) => {
    const cleanEmail = email.trim().toLowerCase()
    const cleanSchoolId = schoolId.trim().toUpperCase()
    setIsLoggingIn(true)
    try {
      const { data: school, error: schoolError } = await supabase
        .from('school_tenants')
        .select('admin_user_id,admin_email,school_id,school_name')
        .eq('school_id', cleanSchoolId)
        .maybeSingle()
      if (schoolError) throw schoolError
      if (!school) throw new Error('The verified school could not be found.')

      if (role === 'Admin') {
        if (school.admin_user_id !== userId || school.admin_email?.toLowerCase() !== cleanEmail) {
          throw new Error('This email is not the Admin account registered for the verified School ID.')
        }
        setSessionRole('Admin')
        setSessionPages([])
        setSessionTeacherPersonId(null)
      } else {
        const { data: membership, error: membershipError } = await supabase
          .from('school_user_roles')
          .select('role,allowed_pages,status,person_id')
          .eq('school_id', cleanSchoolId)
          .eq('user_id', userId)
          .maybeSingle()
        if (membershipError) throw membershipError
        if (!membership || membership.status !== 'active' || membership.role !== role) {
          throw new Error('This account does not have an active ' + role + ' assignment for this School ID.')
        }
        setSessionRole(membership.role)
        setSessionPages(membership.allowed_pages || [])
        setSessionTeacherPersonId(membership.person_id || null)
      }

      window.localStorage.setItem(ACTIVE_SCHOOL_STORAGE_KEY, cleanSchoolId)
      setSchoolName(school.school_name)
      setSchoolId(school.school_id)
      setAuthenticated(true)
    } catch (error) {
      try { await supabase.auth.signOut() } catch { /* Keep the original login error visible. */ }
      setAuthenticated(false)
      setNotice(error instanceof Error ? error.message : 'Login failed. Please try again.')
    } finally {
      setIsLoggingIn(false)
    }
  }

  const signIn = async () => {
    setIsLoggingIn(true)
    setNotice('')
    const cleanEmail = email.trim().toLowerCase()
    try {
      const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      })
      if (authError || !authData.user) {
        if (authError?.message.toLowerCase().includes('email not confirmed')) {
          if (await askEmailCode({ purpose: 'confirm_email', email: cleanEmail, password }, () => void signIn())) return
          setShowResendConfirmation(true)
        }
        throw new Error(authError?.message || 'Login failed. Check your email and password.')
      }
      setShowResendConfirmation(false)
      const userId = authData.user.id
      let needed: boolean
      try { needed = await codeNeeded() } catch (error) { await supabase.auth.signOut().catch(() => undefined); throw error }
      if (needed) await askSignInCode(() => void openSchool(userId))
      else await openSchool(userId)
    } catch (error) {
      setAuthenticated(false)
      setNotice(error instanceof Error ? error.message : 'Login failed. Please try again.')
    } finally {
      setIsLoggingIn(false)
    }
  }

  const submitLogin = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void signIn()
  }

  /** Confirms a new account's email with a code. False when the server cannot send codes, so the emailed link is used instead. */
  const askEmailCode = async (who: Purpose, next: () => void, note?: string, cancelLabel?: string) => {
    if (!(await codesReady())) return false
    const sent = await sendCode(who)
    if (!sent.ok || 'alreadyVerified' in sent) return false
    setCodeStep({
      who, sent, note, cancelLabel, cancel: () => setCodeStep(null),
      next: () => { setCodeStep(null); next() },
    })
    return true
  }

  const resendConfirmationEmail = async () => {
    const cleanEmail = email.trim().toLowerCase()
    if (!cleanEmail) {
      setNotice('Enter your registered email ID first.')
      return
    }
    setIsResendingConfirmation(true)
    setNotice('')
    try {
      const { error } = await supabase.auth.resend({ type: 'signup', email: cleanEmail })
      if (error) throw error
      setNotice('If this account is waiting for confirmation, a new email is on its way. Open the latest one and click Confirm your email.')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not resend the confirmation email. Please try again.')
    } finally {
      setIsResendingConfirmation(false)
    }
  }

  const finishSchoolRegistration = async (pending: NonNullable<typeof registrationPending>) => {
    setIsRegistering(true)
    setNotice('')
    try {
      const { data, error } = await supabase.functions.invoke('register-school', {
        body: {
          user_id: pending.userId,
          email: pending.email,
          school_name: pending.schoolName,
          registration_token: pending.token,
        },
      })
      if (error) throw error
      if (!data?.school?.school_id) throw new Error('The School ID was not returned. Please retry.')
      if (pending.needsEmailConfirmation) {
        await askEmailCode({ purpose: 'confirm_email', email: pending.email, user_id: pending.userId, registration_token: pending.token },
          () => setRegistrationResult(v => v && { ...v, needsEmailConfirmation: false }), 'Your email is confirmed. Next, your school details.', 'Confirm later')
      }
      setRegistrationResult({
        schoolId: data.school.school_id,
        schoolName: data.school.school_name,
        adminEmail: data.school.admin_email,
        needsEmailConfirmation: pending.needsEmailConfirmation,
        userId: pending.userId,
        registrationToken: pending.token,
      })
      setRegistrationPending(null)
      setAdminPassword('')
      setConfirmPassword('')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'School registration could not be completed. Please retry.')
    } finally {
      setIsRegistering(false)
    }
  }

  const saveSchoolSetup = async () => {
    if (!registrationResult) return
    setSetupSaving(true)
    setNotice('')
    try {
      const { data, error } = await supabase.functions.invoke('complete-school-setup', {
        body: {
          user_id: registrationResult.userId,
          email: registrationResult.adminEmail,
          registration_token: registrationResult.registrationToken,
          school_id: registrationResult.schoolId,
          details: {
            address_line_1: schoolDetails.address_line_1.trim(),
            address_line_2: schoolDetails.address_line_2.trim() || null,
            pincode: schoolDetails.pincode.trim(),
            city_town: schoolDetails.city_town.trim(),
            state: schoolDetails.state.trim(),
            school_started_year: Number(schoolDetails.school_started_year),
            student_strength: Number(schoolDetails.student_strength),
            bus_count: Number(schoolDetails.bus_count),
            staff_count: Number(schoolDetails.staff_count),
            teacher_count: Number(schoolDetails.teacher_count),
          },
        },
      })
      if (error) throw error
      if (!data?.success) throw new Error(data?.error || 'School setup could not be saved.')
      setSetupComplete({ plan: data.plan_code || '', trialEndsAt: data.trial_ends_at || null, status: data.plan_status })
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'School setup could not be saved. Please retry.')
    } finally {
      setSetupSaving(false)
    }
  }

  const submitRegister = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!termsAccepted) { setTermsOpen(true); setNotice('Please review and accept the RADX platform terms to register.'); return }
    if (adminPassword !== confirmPassword) {
      setNotice('Passwords do not match.')
      return
    }
    if (!schoolName.trim() || !adminEmail.trim()) {
      setNotice('Enter the school name and Admin email ID.')
      return
    }

    setIsRegistering(true)
    setNotice('')
    const registrationToken = crypto.randomUUID()
    const cleanSchoolName = schoolName.trim()
    const cleanEmail = adminEmail.trim().toLowerCase()
    try {
      const { data, error } = await supabase.auth.signUp({
        email: cleanEmail,
        password: adminPassword,
        options: {
          data: {
            school_name: cleanSchoolName,
            registration_token: registrationToken,
            radx_terms_accepted_at: new Date().toISOString(),
            radx_terms_version: '2026-11-25',
          },
        },
      })
      if (error) {
        setNotice(error.message)
        return
      }
      if (!data.user) {
        setNotice('Admin account could not be created. Please try again.')
        return
      }

      let adminUser = data.user
      let needsEmailConfirmation = !data.session

      // Supabase deliberately returns a placeholder user ID when this email
      // already has an account. Sign in to obtain the real authenticated user.
      if (Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        const { data: signInData, error: signInError } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password: adminPassword,
        })
        if (signInError || !signInData.user) {
          setNotice('Registration could not be completed with these details. If you have used this email with Acadamix before, enter the password you used then, or log in.')
          return
        }
        adminUser = signInData.user
        needsEmailConfirmation = false

        const { error: metadataError } = await supabase.auth.updateUser({
          data: {
            school_name: cleanSchoolName,
            registration_token: registrationToken,
          },
        })
        if (metadataError) {
          setNotice('Your account was verified, but school registration could not be prepared. Please retry.')
          return
        }
      }

      const pending = {
        userId: adminUser.id,
        email: cleanEmail,
        schoolName: cleanSchoolName,
        token: registrationToken,
        needsEmailConfirmation,
      }
      setRegistrationPending(pending)
      await finishSchoolRegistration(pending)
    } catch {
      setNotice('Registration could not be completed. Check your connection and retry.')
    } finally {
      setIsRegistering(false)
    }
  }

  // The current request id lives in a ref: a resend must not remount the code screen.
  const challenge = useRef('')
  useEffect(() => { challenge.current = codeStep?.sent.challengeId || '' }, [codeStep])
  const verifyCode = async (code: string) => {
    if (!codeStep) return { ok: false as const, reason: 'expired' as const, message: '' }
    const result = await checkCode(codeStep.who.purpose, challenge.current, code)
    if (result.ok && codeStep.who.purpose === 'confirm_email') emailProof.current = challenge.current
    return result
  }
  const resendCode = async () => {
    if (!codeStep) return { ok: false as const, message: '' }
    const sent = await sendCode(codeStep.who, true)
    if (!sent.ok) return sent
    if ('alreadyVerified' in sent) return { ok: false as const, message: 'This sign-in is already verified. Reload the page.' }
    challenge.current = sent.challengeId
    return sent
  }

  if(authLoading)return <div className="splash-screen"><div className="splash-mark"><GraduationCap size={42}/></div><div className="splash-title">AI <span>ACADAMIX</span></div><div className="splash-powered">RESTORING SECURE SESSION</div><div className="splash-loader"><i/></div></div>

  if (authenticated) {
    return <PasswordChangeGate schoolId={schoolId} role={sessionRole}><Dashboard schoolName={schoolName} schoolId={schoolId} userRole={sessionRole} allowedPages={sessionPages} teacherPersonId={sessionTeacherPersonId} onSignOut={async () => {
      await supabase.auth.signOut()
      window.localStorage.removeItem(ACTIVE_SCHOOL_STORAGE_KEY)
      setAuthenticated(false)
      setSessionRole('Admin');setSessionPages([]);setSessionTeacherPersonId(null)
      setPassword('')
      setSchoolStatus('idle')
      setNotice('You have been signed out.')
    }} /></PasswordChangeGate>
  }

  return <main className="auth-page">
    <div className="auth-topline">
      <div className="auth-brand">
        <div className="auth-brand-mark"><GraduationCap size={25} strokeWidth={2.1}/></div>
        <div><div className="auth-brand-name">AI <span>ACADAMIX</span></div><div className="auth-brand-powered">POWERED BY <b>RADX</b></div></div>
      </div>
      <div className="auth-top-note"><span className="auth-secure-dot"/> SCHOOL MANAGEMENT SYSTEM</div>
    </div>

    <div className="auth-layout">
      <section className="auth-intro">
        <div className="auth-intro-kicker"><span/> ONE CONNECTED SCHOOL WORKSPACE</div>
        <h1>Every school day,<br/>made <em>smarter.</em></h1>
        <p>One secure place for your school's people, academics and everyday operations.</p>
        <div className="auth-illustration" aria-hidden="true">
          <div className="auth-orbit auth-orbit-a"/><div className="auth-orbit auth-orbit-b"/>
          <DepthHero fallback={<div className="auth-illustration-core"><GraduationCap size={88} strokeWidth={1.25}/></div>}/>
          <div className="auth-float auth-float-one"><span><BadgeCheck size={16}/></span><div><b>One School ID</b><small>Your school's identity</small></div></div>
          <div className="auth-float auth-float-two"><span><ShieldCheck size={16}/></span><div><b>Role-based access</b><small>Right access for every role</small></div></div>
        </div>
        <div className="auth-intro-foot"><span>AI ACADAMIX</span><i/> POWERED BY RADX</div>
      </section>

      <section className="auth-card-wrap">
        <div className="auth-card">
          {codeStep ? <OtpVerification key={codeStep.sent.challengeId} destination={codeStep.sent.destination} resendIn={codeStep.sent.resendIn} expiresIn={codeStep.sent.expiresIn}
            successNote={codeStep.note} cancelLabel={codeStep.cancelLabel} onVerify={verifyCode} onResend={resendCode} onDone={codeStep.next} onCancel={codeStep.cancel}/> : <>
          <div className="auth-card-heading">
            <div className="auth-card-icon">{mode === 'login' ? <LockKeyhole size={20}/> : <Building2 size={20}/>}</div>
            <div className="auth-mode-switch"><button className={mode === 'login' ? 'selected' : ''} onClick={() => {setMode('login');setNotice('')}} type="button">Log in</button><button className={mode === 'register' ? 'selected' : ''} onClick={() => {setMode('register');setNotice('')}} type="button">Register</button></div>
          </div>
          {mode === 'login' ? <>
            {schoolStatus !== 'verified' ? <>
              <h2>Enter your School ID</h2>
              <p className="auth-subtitle">Verify your registered school before opening the login form.</p>
              <form onSubmit={event => { event.preventDefault(); verifySchool() }}>
                <label className="auth-label" htmlFor="school-id">School ID</label>
                <div className="auth-input-with-action">
                  <div className="auth-input-icon"><Building2 size={17}/></div>
                  <input id="school-id" value={schoolId} onChange={e => {setSchoolId(e.target.value);setSchoolStatus('idle')}} placeholder="Enter your School ID" autoComplete="organization" required/>
                  <button type="submit" className="verify-button" disabled={schoolStatus === 'checking'}>{schoolStatus === 'checking' ? 'Checking…' : 'Verify ID'}</button>
                </div>
                <div className={`school-identity ${schoolStatus === 'unavailable' ? 'school-identity-pending' : ''}`}>
                  <div className="school-identity-logo">{schoolLogoUrl ? <img src={schoolLogoUrl} alt="" /> : <Building2 size={19}/>}</div>
                  <div>
                    <b>{schoolStatus === 'unavailable' ? 'School ID not verified' : schoolStatus === 'checking' ? 'Checking School ID…' : 'School details will appear here'}</b>
                    <span>{schoolStatus === 'unavailable' ? 'Check the ID and try again.' : schoolStatus === 'checking' ? 'Looking up your registered school.' : 'Enter your School ID and select Verify ID to continue.'}</span>
                  </div>
                  {schoolStatus === 'unavailable' && <CircleAlert size={17}/>}
                </div>
              </form>
            </> : <>
              <h2>Welcome back</h2>
              <p className="auth-subtitle">Log in to {schoolName || 'your school'}'s management workspace.</p>
              <div className="school-identity">
                <div className="school-identity-logo">{schoolLogoUrl ? <img src={schoolLogoUrl} alt="" /> : <Building2 size={19}/>}</div>
                <div><b>{schoolName || schoolId}</b><span>Verified School ID · {schoolId}</span></div>
                <BadgeCheck size={17}/>
              </div>
              <button type="button" className="verify-button" onClick={() => {setSchoolStatus('idle');setEmail('');setPassword('')}}>Change School ID</button>
              <form onSubmit={submitLogin}>
                <label className="auth-label" htmlFor="access-role">Choose your role</label>
                <div className="auth-select-wrap"><select id="access-role" value={role} onChange={e => setRole(e.target.value)}>{accessRoles.map(item => <option key={item} value={item}>{item}</option>)}</select><span>⌄</span></div>
                <p className="auth-teacher-hint">Teacher? Take attendance on the <a href="/teacher-attendance">Teacher Attendance Portal</a>.</p>
                <label className="auth-label" htmlFor="login-email">Email ID</label>
                <div className="auth-input"><Mail size={17}/><input id="login-email" type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="Enter your registered email" autoComplete="username" required/></div>
                <div className="auth-password-label"><label className="auth-label" htmlFor="login-password">Password</label><span>{role === 'Admin' ? 'Admin account' : 'Account created by your Admin'}</span></div>
                <div className="auth-input"><LockKeyhole size={17}/><input id="login-password" type={showPassword ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} placeholder="Enter your password" autoComplete="current-password" required/><button type="button" className="password-toggle" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? <EyeOff size={17}/> : <Eye size={17}/>}</button></div>
                {role === 'Admin' ? <p className="role-hint">Admin can log in using the email ID and password registered for the school.</p> : <p className="role-hint">Use the email ID given to you by your Admin. Your Admin created your password. If you don't know it, ask your Admin.</p>}
                {showResendConfirmation && role === 'Admin' && <button type="button" className="verify-button" onClick={resendConfirmationEmail} disabled={isResendingConfirmation}>{isResendingConfirmation ? 'Sending confirmation email…' : 'Resend confirmation email'}</button>}
                <button className="auth-submit" type="submit" disabled={isLoggingIn}>{isLoggingIn ? 'Signing in…' : 'Log in to ACADAMIX'} <ArrowRight size={17}/></button>
              </form>
            </>}
            <div className="auth-register-prompt">New to ACADAMIX? <button type="button" onClick={() => {setMode('register');setNotice('')}}>Register a school account <ArrowRight size={14}/></button></div>
          </> : <>
            {registrationResult ? <>
              {setupComplete ? <>
                <h2>School setup completed</h2>
                <p className="auth-subtitle">Your school details have been saved.</p>
                <div className="school-id-info school-id-success"><BadgeCheck size={19}/><div><b>{registrationResult.schoolName}</b><span>School ID · {registrationResult.schoolId}</span>{setupComplete.status === 'trial' && setupComplete.trialEndsAt ? <span>Your free trial is active until {new Date(setupComplete.trialEndsAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'long', year: 'numeric' })}.</span> : <span>Choose a plan in Settings, Subscription &amp; Billing after you log in.</span>}</div></div>
                {registrationResult.needsEmailConfirmation && <p className="role-hint">Check your Admin email and confirm your account before logging in.</p>}
                <button className="auth-submit" type="button" onClick={() => { setSchoolId(registrationResult.schoolId); setSchoolName(registrationResult.schoolName); setEmail(registrationResult.adminEmail); setRegistrationResult(null); setSetupComplete(null); setSetupStep('details'); setMode('login'); setSchoolStatus('idle') }}>Continue to log in <ArrowRight size={17}/></button>
              </> : setupStep === 'details' ? <>
                <h2>Complete school details</h2>
                <p className="auth-subtitle">School ID <b>{registrationResult.schoolId}</b> is ready. Add your school information to view the plans.</p>
                <AppStepper steps={[{title:'Admin account',description:'User information'},{title:'School details',description:'Address and strength'},{title:'Plan',description:'Trial or subscription'}]} current={1}/>
                <form className="school-setup-form" onSubmit={event => { event.preventDefault(); setSetupStep('plans') }}>
                  <label className="auth-label" htmlFor="setup-address1">Address line 1</label><div className="auth-input"><Building2 size={17}/><input id="setup-address1" value={schoolDetails.address_line_1} onChange={e => setSchoolDetails(v => ({...v,address_line_1:e.target.value}))} placeholder="Door no., street and area" required /></div>
                  <label className="auth-label" htmlFor="setup-address2">Address line 2 <span className="optional-label">(optional)</span></label><div className="auth-input"><Building2 size={17}/><input id="setup-address2" value={schoolDetails.address_line_2} onChange={e => setSchoolDetails(v => ({...v,address_line_2:e.target.value}))} placeholder="Landmark or locality" /></div>
                  <div className="school-form-grid"><div><label className="auth-label" htmlFor="setup-pincode">Pincode</label><input className="school-plain-input" id="setup-pincode" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={schoolDetails.pincode} onChange={e => setSchoolDetails(v => ({...v,pincode:e.target.value.replace(/\D/g,'').slice(0,6)}))} placeholder="6-digit pincode" required /></div><div><label className="auth-label" htmlFor="setup-city">City / Town</label><input className="school-plain-input" id="setup-city" value={schoolDetails.city_town} onChange={e => setSchoolDetails(v => ({...v,city_town:e.target.value}))} placeholder="City or town" required /></div></div>
                  <label className="auth-label" htmlFor="setup-state">State</label><div className="auth-input"><input id="setup-state" value={schoolDetails.state} onChange={e => setSchoolDetails(v => ({...v,state:e.target.value}))} placeholder="State" required /></div>
                  <div className="school-form-grid"><div><label className="auth-label" htmlFor="setup-started">School started year</label><input className="school-plain-input" id="setup-started" type="number" min="1800" max={new Date().getFullYear()} value={schoolDetails.school_started_year} onChange={e => setSchoolDetails(v => ({...v,school_started_year:e.target.value}))} placeholder="e.g. 2005" required /></div><div><label className="auth-label" htmlFor="setup-students">Current students</label><input className="school-plain-input" id="setup-students" type="number" min="0" value={schoolDetails.student_strength} onChange={e => setSchoolDetails(v => ({...v,student_strength:e.target.value}))} placeholder="Student count" required /></div></div>
                  <div className="school-form-grid school-count-grid"><div><label className="auth-label" htmlFor="setup-buses">Buses</label><input className="school-plain-input" id="setup-buses" type="number" min="0" value={schoolDetails.bus_count} onChange={e => setSchoolDetails(v => ({...v,bus_count:e.target.value}))} placeholder="0" required /></div><div><label className="auth-label" htmlFor="setup-staff">Staff</label><input className="school-plain-input" id="setup-staff" type="number" min="0" value={schoolDetails.staff_count} onChange={e => setSchoolDetails(v => ({...v,staff_count:e.target.value}))} placeholder="0" required /></div><div><label className="auth-label" htmlFor="setup-teachers">Teachers</label><input className="school-plain-input" id="setup-teachers" type="number" min="0" value={schoolDetails.teacher_count} onChange={e => setSchoolDetails(v => ({...v,teacher_count:e.target.value}))} placeholder="0" required /></div></div>
                  <button className="auth-submit" type="submit">Continue to plans <ArrowRight size={17}/></button>
                </form>
              </> : <>
                <h2>Start your free trial</h2>
                <AppStepper steps={[{title:'Admin account',description:'User information'},{title:'School details',description:'Address and strength'},{title:'Plan',description:'Trial or subscription'}]} current={2}/><p className="auth-subtitle">Try Acadamix with your own school data first. Payment is not required now.</p>
                <PlanChooser onTrial={setTrialDays}/>
                <div className="plan-actions"><button type="button" className="plan-back-button" onClick={() => setSetupStep('details')}>Back to details</button><LoadingButton className="auth-submit" onClick={saveSchoolSetup} disabled={setupSaving}>{trialDays ? `Start ${trialDays}-day free trial` : 'Finish setup'} <ArrowRight size={17}/></LoadingButton></div>
              </>}
            </> : registrationPending ? <>
              <h2>Finishing registration</h2>
              <p className="auth-subtitle">Your Admin account exists. Generate your School ID to complete registration.</p>
              <div className="school-id-info">
                <CircleAlert size={18}/>
                <div><b>School ID generation is pending</b><span>Your registration details are saved. Retry to finish this step.</span></div>
              </div>
              <button className="auth-submit" type="button" onClick={() => finishSchoolRegistration(registrationPending)} disabled={isRegistering}>
                {isRegistering ? 'Generating School ID…' : 'Retry School ID generation'} <ArrowRight size={17}/>
              </button>
            </> : <>
              <h2>Register your school</h2>
              <p className="auth-subtitle">Create your school account to get started with ACADAMIX.</p>
              <AppStepper steps={[{title:'Admin account',description:'User information'},{title:'School details',description:'Address and strength'},{title:'Plan',description:'Trial or subscription'}]} current={0}/>
              <form onSubmit={submitRegister}>
                <label className="auth-label" htmlFor="school-name">School name</label>
                <div className="auth-input"><Building2 size={17}/><input id="school-name" value={schoolName} onChange={e => setSchoolName(e.target.value)} placeholder="Enter your school's name" required/></div>
                <label className="auth-label" htmlFor="admin-email">Admin email ID</label>
                <div className="auth-input"><Mail size={17}/><input id="admin-email" type="email" value={adminEmail} onChange={e => setAdminEmail(e.target.value)} placeholder="Enter admin email ID" autoComplete="email" required/></div>
                <label className="auth-label" htmlFor="admin-password">Create password</label>
                <div className="auth-input"><LockKeyhole size={17}/><input id="admin-password" type="password" value={adminPassword} onChange={e => setAdminPassword(e.target.value)} placeholder="Create a password" autoComplete="new-password" required/></div>
                <label className="auth-label" htmlFor="confirm-password">Confirm password</label>
                <div className="auth-input"><LockKeyhole size={17}/><input id="confirm-password" type="password" value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} placeholder="Re-enter your password" autoComplete="new-password" required/></div>
                <label className="radx-terms-check"><input type="checkbox" checked={termsAccepted} onChange={e=>setTermsAccepted(e.target.checked)}/> <span>I accept the <button type="button" onClick={()=>setTermsOpen(true)}>RADX platform terms</button>.</span></label>
                <div className="school-id-info"><BadgeCheck size={17}/><div><b>School ID generated after successful registration</b><span>RADX assigns the next queue number automatically and displays the ID to the Admin.</span></div></div>
                <button className="auth-submit" type="submit" disabled={isRegistering}>
                  {isRegistering ? 'Registering school…' : 'Register school account'} <ArrowRight size={17}/>
                </button>
              </form>
              <div className="auth-register-prompt">Already registered? <button type="button" onClick={() => {setMode('login');setNotice('')}}>Back to log in <ArrowRight size={14}/></button></div>
            </>}
          </>}
          </>}
        </div>
        <div className="auth-card-footer"><span><ShieldCheck size={14}/> Secure school access</span><span>© 2026 RADX</span></div>
      </section>
    </div>
    <TermsDialog open={termsOpen} accepted={termsAccepted} onAccept={()=>{setTermsAccepted(true);setTermsOpen(false);setNotice('Terms accepted for this registration.')}} onDecline={()=>setTermsOpen(false)}/>
    {notice && <div className="auth-notice" role="status"><CircleAlert size={16}/>{notice}<button onClick={() => setNotice('')} aria-label="Dismiss message"><X size={15}/></button></div>}
  </main>
}

function App() {
  const [showWelcome, setShowWelcome] = useState(true)
  useEffect(() => {
    const timer = window.setTimeout(() => setShowWelcome(false), 1000)
    return () => window.clearTimeout(timer)
  }, [])
  if (window.location.pathname === '/parent-notifications') return <ParentNotifications/>
  // Teacher Attendance Portal: separate page, no app login. Printed classroom QRs open /qr-attendance?token=…
  if (window.location.pathname === '/qr-attendance' || window.location.pathname === '/teacher-attendance') return <Suspense fallback={<div className="splash-screen"/>}><TeacherAttendancePortal initialToken={new URLSearchParams(window.location.search).get('token') || ''}/></Suspense>
  if (showWelcome) return <div className="splash-screen"><div className="splash-mark"><GraduationCap size={42}/></div><div className="splash-title">AI <span>ACADAMIX</span></div><div className="splash-powered">POWERED BY RADX</div><div className="splash-loader"><i/></div></div>
  return <AuthScreen/>
}


