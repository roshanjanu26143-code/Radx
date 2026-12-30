import type { Person } from './types'

/** Roll numbers of one class: two digits of the year, two of the standard, then the place in A–Z order. LKG and UKG have none. */
export function rollNumbers(records: Person[], standard: string, section: string, year: string, currentYear: string): Map<string, string> {
  const number = standard.match(/\d+/)?.[0], prefix = number ? (String(year).match(/\d{4}/)?.[0]?.slice(-2) || String(new Date().getFullYear()).slice(-2)) + number.padStart(2, '0') : ''
  return new Map(records.filter(r => r.type === 'Student' && r.details.joining_standard === standard && (r.details.academic_year || currentYear) === year && r.details.section === section)
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base', numeric: true }) || a.id.localeCompare(b.id)).map((r, i) => [r.id, prefix && prefix + String(i + 1).padStart(2, '0')]))
}
