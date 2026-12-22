import { useEffect, useId, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { groupLabel, pageLabel } from './labels'
import type { NavGroup, NavPerson } from './AppShell'

const MAX_PEOPLE = 6
const MAX_PAGES = 5

/** People directory page for each record type; the Peoples group uses the same names. */
export const directoryPage = (type: string) => ({ Student: 'Students', Teacher: 'Teachers', Staff: 'Staff' } as Record<string, string>)[type] || 'Driver & Cleaner'

type Result = { key: string; title: string; detail: string; group?: NavGroup; open: () => void }

/** Finds pages and people the signed-in user is already allowed to open. */
export default function WorkspaceSearch({ groups, people, onNavigate, onOpenPerson, shortcut }: {
  groups: NavGroup[]
  people: NavPerson[]
  onNavigate: (group: string, page: string) => void
  onOpenPerson: (person: NavPerson) => void
  /** Focus this field when "/" is pressed outside a form field. */
  shortcut?: boolean
}) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listId = useId()

  useEffect(() => {
    if (!shortcut) return
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return
      if (target?.closest('input,textarea,select,[contenteditable="true"],[role="dialog"]')) return
      if (!inputRef.current?.offsetParent) return
      event.preventDefault()
      inputRef.current.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [shortcut])

  const term = query.trim().toLowerCase()
  const directoryPages = groups.find(group => group.label === 'Peoples')?.children || []
  const results: Result[] = !term ? [] : [
    ...(term.length < 2 ? [] : people
      .filter(person => directoryPages.includes(directoryPage(person.type)))
      .filter(person => [person.name, person.id, person.details.roll_number].some(value => value?.toLowerCase().includes(term)))
      .slice(0, MAX_PEOPLE)
      .map(person => ({
        key: person.type + person.id,
        title: person.name,
        detail: [person.type === 'Student' ? [person.details.joining_standard, person.details.section].filter(Boolean).join(' ') : person.type, person.id].filter(Boolean).join(' · '),
        open: () => onOpenPerson(person),
      }))),
    ...groups.flatMap(group => group.children.map(page => ({ group, page, label: pageLabel(group.label, page) })))
      .filter(({ group, page, label }) => [label, page, groupLabel(group.label)].join(' ').toLowerCase().includes(term))
      .slice(0, MAX_PAGES)
      .map(({ group, page, label }) => ({ key: group.label + '/' + page, title: label, detail: groupLabel(group.label), group, open: () => onNavigate(group.label, page) })),
  ]
  const choose = (result?: Result) => {
    if (!result) return
    setQuery(''); setOpen(false); inputRef.current?.blur()
    result.open()
  }
  const showList = open && !!term

  return <div className="nx-search" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) }}>
    <Search size={18} aria-hidden="true"/>
    <input ref={inputRef} type="search" autoComplete="off" placeholder="Find a person or page" aria-label="Find a person or page"
      role="combobox" aria-expanded={showList} aria-controls={listId} aria-autocomplete="list" aria-activedescendant={showList && results[active] ? `${listId}-${active}` : undefined}
      value={query} onFocus={() => setOpen(true)} onChange={event => { setQuery(event.target.value); setActive(0); setOpen(true) }}
      onKeyDown={event => {
        if (event.key === 'Escape' && query) { event.preventDefault(); setQuery('') }
        else if (event.key === 'Enter') { event.preventDefault(); choose(results[active]) }
        else if (results.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
          event.preventDefault()
          setActive(index => (index + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length)
        }
      }}/>
    {shortcut && !query && <kbd aria-hidden="true">/</kbd>}
    {showList && <div className="nx-results">
      <ul id={listId} role="listbox" aria-label="Search results">{results.map((result, index) => {
        const Icon = result.group?.icon
        return <li key={result.key} id={`${listId}-${index}`} role="option" aria-selected={index === active} className={index === active ? 'on' : ''}
          onMouseEnter={() => setActive(index)} onMouseDown={event => event.preventDefault()} onClick={() => choose(result)}>
          <span className="nx-avatar">{Icon ? <Icon size={16}/> : result.title.slice(0, 1).toUpperCase()}</span>
          <span><b>{result.title}</b><small>{result.detail}</small></span>
        </li>
      })}</ul>
      {!results.length && <p role="status">Nothing matches “{query.trim()}”. Try a name, admission number or page.</p>}
    </div>}
  </div>
}
