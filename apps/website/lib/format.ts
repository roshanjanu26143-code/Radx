export const fileSize = (n: number) => `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)} MB`
export const day = (s: string) => new Date(s).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' })
export const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
export const CATEGORIES: [string, string][] = [['breaking', 'Breaking Changes'], ['security', 'Security Updates'], ['features', 'New Features'], ['improvements', 'Improvements'], ['performance', 'Performance Improvements'], ['fixes', 'Bug Fixes']]
