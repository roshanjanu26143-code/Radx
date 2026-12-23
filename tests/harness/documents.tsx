// Makes every document block in PDF, Word and Excel with sample data. Open with `vite`, then call window.make(name, format).
import { buildPdf } from '../../src/features/documents/pdf'
import { buildWord } from '../../src/features/documents/word'
import { buildExcel } from '../../src/features/documents/excel'
import { qrImage, type SchoolDoc, type SchoolIdentity } from '../../src/features/documents'

const canvas = document.createElement('canvas'); canvas.width = canvas.height = 240
const c = canvas.getContext('2d')!; c.fillStyle = '#b45309'; c.beginPath(); c.arc(120, 120, 118, 0, 7); c.fill(); c.fillStyle = '#fff'; c.font = '700 120px sans-serif'; c.textAlign = 'center'; c.fillText('G', 120, 162)
const school: SchoolIdentity = { schoolId: 'T', name: 'Green Valley Higher Secondary School', address: '12 Temple Road, Near Bus Stand, Salem, Tamil Nadu - 636001', contact: 'Phone: 0427 2456789   Email: office@example.com', logo: canvas.toDataURL(), logoRatio: 1 }
const payload = 'https://radx-os.vercel.app/qr-attendance?token=3f0b4b1e-8a55-4d47-9c13-0a2f7a1f9d10'
const docs = async (): Promise<Record<string, SchoolDoc>> => {
  const qr = await qrImage(payload)
  const sign = document.createElement('canvas'); sign.width = 420; sign.height = 140; const s = sign.getContext('2d')!; s.lineWidth = 4; s.beginPath(); s.moveTo(10, 90); s.bezierCurveTo(100, 0, 140, 160, 220, 60); s.bezierCurveTo(260, 20, 300, 130, 400, 50); s.stroke()
  const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
  return {
    timetable: { title: 'Class timetable', academicYear: '2026-27', fileName: 'timetable', sections: ['A', 'B'].map(sec => ({ name: 'Standard 5 ' + sec, corner: { image: qr, caption: 'Standard 5 attendance QR' }, blocks: [{ kind: 'facts', items: [['Standard', 'Standard 5'], ['Section', sec], ['Class teacher', 'Priya Raman']], columns: 4 }, { kind: 'table', grid: true, head: ['Day', 'Period 1\n09:00 - 09:45', 'Period 2\n09:45 - 10:30', 'Break\n10:30 - 10:45', 'Period 3\n10:45 - 11:30', 'Period 4\n11:30 - 12:15', 'Lunch\n12:15 - 13:00', 'Period 5\n13:00 - 13:45', 'Period 6\n13:45 - 14:30'], rows: days.map((d, i) => [d, 'Mathematics\nPriya Raman', 'தமிழ்\nகவிதா', 'Break', 'Social Science\nMohammed Farook', i % 2 ? 'English\nS. Lakshmi Narayanan' : '', 'Lunch', 'Science\nJ. Joseph', 'Physical Education\nK. Arun']) }] })) },
    qr: { title: 'Standard QR code', academicYear: '2026-27', fileName: 'qr', sections: [{ name: 'Standard 10', blocks: [{ kind: 'banner', text: 'Standard 10', sub: 'Sections A, B, C' }, { kind: 'image', image: qr, width: 110, height: 110, caption: 'Scan to open QR attendance for this standard' }, { kind: 'text', text: 'This code is permanent. It stays the same when students or teachers change, and in every academic year.', tone: 'note' }] }] },
    list: { title: 'Student list', academicYear: '2026-27', filters: 'Standard: Standard 5', fileName: 'students', sections: [{ name: 'Students', blocks: [{ kind: 'table', head: ['No.', 'Admission no.', 'Student name', 'Standard', 'Section', 'Father mobile', 'Fees due'], rows: Array.from({ length: 95 }, (_, i) => [i + 1, 'ADM-' + String(i + 1).padStart(5, '0'), i % 7 ? 'Student Name ' + (i + 1) : 'கவிதா முருகன்', 'Standard 5', 'A', '+91 98400 000' + String(i).padStart(2, '0'), 1200 + i * 10]) }] }] },
    seats: { title: 'Invigilator seating sheet', academicYear: '2026-27', fileName: 'seats', sections: [{ name: 'Room 101', blocks: [{ kind: 'facts', items: [['Room', '101'], ['Examination', 'Quarterly Examination'], ['Date', '24 Dec 2026, 10:00 to 12:30'], ['Total students', 60]] }, { kind: 'benches', rows: 5, cols: 5, front: 'Board / front of the room', benches: Array.from({ length: 23 }, (_, i) => ({ row: Math.floor(i / 5), col: i % 5, label: 'Bench ' + (i + 1), lines: ['Lakshmi Narayanan S', 'Mohammed Farook', 'Priya R'].slice(0, 1 + i % 3).map((n, k) => `${k + 1}. ${n} · 2605${i}${k} · 5-A`) })), notes: [{ row: 4, col: 4, text: 'Door' }] }, { kind: 'signatures', items: [{ role: 'Invigilator', name: 'Name:' }, { role: 'Chief superintendent' }] }] }] },
    receipt: { title: 'Fee receipt', academicYear: '2026-27', fileName: 'receipt', paper: 'a5', sections: [{ name: 'Receipt', blocks: [{ kind: 'facts', columns: 3, items: [['Receipt no.', 'RCT-2627-000123'], ['Date', '23 Dec 2026'], ['Student', 'Kavin Kumar'], ['Admission no.', 'ADM-00012'], ['Standard', 'Standard 5 · A'], ['Parent', 'Murugan'], ['Mobile', '+91 98400 00012']] }, { kind: 'table', head: ['Details', 'Amount (₹)'], rows: [['Tuition fee', 12000], ['Discount', -1000], ['Payable', 11000], ['Paid now', 5000], ['Remaining balance', 6000]], strong: [2, 4], widths: [3, 1] }, { kind: 'signatures', items: [{ role: 'Cashier', name: 'R. Meena', image: sign.toDataURL(), date: '23 Dec 2026' }, { role: 'Discount recommended by', name: 'S. Ramesh', image: sign.toDataURL(), note: 'Approved discount Rs. 1,000' }] }] }] },
  }
}
const make = async (name: string, format: string) => {
  const doc = (await docs())[name], blob = format === 'pdf' ? await buildPdf(doc, school) : format === 'docx' ? await buildWord(doc, school) : buildExcel(doc, school)
  const buf = new Uint8Array(await blob.arrayBuffer()); let out = ''; for (let i = 0; i < buf.length; i += 32768) out += String.fromCharCode(...buf.subarray(i, i + 32768))
  return btoa(out)
}
Object.assign(window, { make, ready: true })
