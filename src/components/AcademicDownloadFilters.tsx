import { allowFeature } from '../features/subscription/entitlements'
import { useMemo, useState } from 'react'
import { Download, Filter } from 'lucide-react'

type Column={key:string;label:string}
type Props={rows:Record<string,any>[];columns:Column[];filename:string;dateField?:string;yearField?:string;standards?:string[];sections?:string[];className?:string}

const yearNumber=(value:unknown)=>{const match=String(value??'').match(/(20\\d{2})/);return match?Number(match[1]):null}
const csvCell=(value:unknown)=>'"'+String(value??'').replace(/"/g,'""')+'"'

export default function AcademicDownloadFilters({rows,columns,filename,dateField='exam_date',yearField='academic_year',standards=[],sections=[],className=''}:Props){
 const [fromYear,setFromYear]=useState('')
 const [toYear,setToYear]=useState('')
 const [dateFrom,setDateFrom]=useState('')
 const [dateTo,setDateTo]=useState('')
 const [standard,setStandard]=useState('')
 const [section,setSection]=useState('')
 const [search,setSearch]=useState('')
 const years=useMemo(()=>[...new Set(rows.map(row=>String(row[yearField]||'')).filter(Boolean))].sort(),[rows,yearField])
 const hasDate=rows.some(row=>Boolean(row[dateField]))
 const standardOptions=standards.length?standards:[...new Set(rows.map(row=>String(row.standard_name||'')).filter(Boolean))].sort()
 const sectionOptions=sections.length?sections:[...new Set(rows.filter(row=>!standard||row.standard_name===standard).map(row=>String(row.section_name||'')).filter(Boolean))].sort()
 const filtered=useMemo(()=>rows.filter(row=>{
  const y=yearNumber(row[yearField]);const from=yearNumber(fromYear);const to=yearNumber(toYear)
  if(from!==null&&(y===null||y<from))return false
  if(to!==null&&(y===null||y>to))return false
  const date=String(row[dateField]||'')
  if(dateFrom&&(!date||date<dateFrom))return false
  if(dateTo&&(!date||date>dateTo))return false
  if(standard&&row.standard_name!==standard)return false
  if(section&&row.section_name!==section)return false
  if(search&&!columns.some(column=>String(row[column.key]??'').toLowerCase().includes(search.toLowerCase())))return false
  return true
 }),[rows,yearField,dateField,fromYear,toYear,dateFrom,dateTo,standard,section,search,columns])
 const download=()=>{
  if (!allowFeature('reports.exports')) return
  if(!filtered.length)return
  const csv=[columns.map(column=>csvCell(column.label)).join(','),...filtered.map(row=>columns.map(column=>csvCell(row[column.key])).join(','))].join('\\r\\n')
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8;'}));const anchor=document.createElement('a');anchor.href=url;anchor.download=filename.endsWith('.csv')?filename:filename+'.csv';anchor.click();URL.revokeObjectURL(url)
 }
 return <div className={'academic-download-filters '+className}>
  <div className="academic-download-heading"><b><Filter size={14}/> Custom report filters</b><span>{filtered.length} of {rows.length} records</span></div>
  <div className="academic-download-grid">
   <label>Academic year from<select value={fromYear} onChange={e=>setFromYear(e.target.value)}><option value="">Any year</option>{years.map(year=><option key={year}>{year}</option>)}</select></label>
   <label>Academic year to<select value={toYear} onChange={e=>setToYear(e.target.value)}><option value="">Any year</option>{years.map(year=><option key={year}>{year}</option>)}</select></label>
   {hasDate&&<><label>From date<input type="date" value={dateFrom} onChange={e=>setDateFrom(e.target.value)}/></label><label>To date<input type="date" value={dateTo} onChange={e=>setDateTo(e.target.value)}/></label></>}
   <label>Standard<select value={standard} onChange={e=>{setStandard(e.target.value);setSection('')}}><option value="">All standards</option>{standardOptions.map(value=><option key={value}>{value}</option>)}</select></label>
   <label>Section<select value={section} onChange={e=>setSection(e.target.value)}><option value="">All sections</option>{sectionOptions.map(value=><option key={value}>{value}</option>)}</select></label>
   <label className="academic-download-search">Custom search<input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search matching records"/></label>
   <button type="button" onClick={download} disabled={!filtered.length}><Download size={15}/> Download CSV</button>
  </div>
 </div>
}
