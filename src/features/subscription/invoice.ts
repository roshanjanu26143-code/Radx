// Prints an issued invoice or credit note exactly as it was stored. Amounts are never recalculated here.
// The same file is used by the RADX Control Center (apps/control-center/src/lib/invoice.ts) so both print the same document.
/* eslint-disable @typescript-eslint/no-explicit-any */
export type Invoice = {
  doc_type: string; invoice_no: string; seller: any; buyer: any; lines: any[]; currency: string; subtotal_paise: number; discount_paise: number; taxable_paise: number
  cgst_paise: number; sgst_paise: number; igst_paise: number; tax_note: string; total_paise: number; period_start: string | null; period_end: string | null; reason: string | null; issued_at: string
}
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
const day = (s: string | null) => (s ? new Date(s).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '')
export function invoiceHtml(i: Invoice): string {
  const money = (p: number) => `${i.currency === 'INR' ? '₹' : `${esc(i.currency)} `}${(Number(p) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  const credit = i.doc_type === 'credit_note', taxed = i.cgst_paise + i.sgst_paise + i.igst_paise > 0
  const storage = (i.lines ?? []).some((l) => String(l.type).startsWith('storage')), due = storage && !credit ? i.lines[0]?.due_date : null
  const title = credit ? 'Credit note' : i.seller?.gstin ? 'Tax invoice' : 'Invoice'
  const party = (p: any) => `<b>${esc(p?.name)}</b><br>${esc(p?.address)}${p?.state ? `<br>${esc(p.state)}` : ''}${p?.gstin ? `<br>GSTIN ${esc(p.gstin)}` : ''}`
  const row = (a: string, b: string, strong = false) => `<tr class="${strong ? 'total' : ''}"><td colspan="2" class="r">${a}</td><td class="r">${b}</td></tr>`
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(i.invoice_no)}</title><style>
  @page{size:A4;margin:18mm}body{font:13px/1.5 system-ui,sans-serif;color:#1c1917;margin:0;padding:24px}h1{font-size:22px;margin:0}header{display:flex;justify-content:space-between;border-bottom:3px solid #CC5803;padding-bottom:14px;margin-bottom:18px}
  .p{display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-bottom:18px}small{color:#57534e;display:block}table{width:100%;border-collapse:collapse}th,td{padding:8px;border-bottom:1px solid #e7e5e4;text-align:left}.r{text-align:right}.total td{font-weight:700;font-size:15px;border-bottom:0}footer{margin-top:28px;color:#57534e}</style></head><body>
  <header><div><h1>${title}</h1><small>Acadamix, powered by RADX</small></div><div class="r"><b>${esc(i.invoice_no)}</b><br>${day(i.issued_at)}</div></header>
  <div class="p"><div><small>From</small>${party(i.seller)}</div><div><small>Billed to</small>${party(i.buyer)}${i.buyer?.school_id ? `<br>School ID ${esc(i.buyer.school_id)}` : ''}</div></div>
  ${i.period_start && !credit ? `<p>Service period: ${day(i.period_start)} to ${day(i.period_end)}</p>` : ''}${due ? `<p>Payment due by ${day(due)}</p>` : ''}${i.reason ? `<p>Reason: ${esc(i.reason)}</p>` : ''}
  <table><thead><tr><th>Description</th><th class="r">Quantity</th><th class="r">Amount</th></tr></thead><tbody>
  ${(i.lines ?? []).map((l) => `<tr><td>${esc(l.name)}${l.note ? `<small>${esc(l.note)}</small>` : ''}${l.months ? `<small>${esc(l.months)} month${l.months === 1 ? '' : 's'}${l.prorated ? ', part period' : ''}</small>` : ''}${i.seller?.sac ? `<small>SAC ${esc(i.seller.sac)}</small>` : ''}</td><td class="r">${esc(l.quantity ?? 1)}</td><td class="r">${money(l.amount_paise)}</td></tr>`).join('')}
  ${i.discount_paise ? row('Discount and credit', `-${money(i.discount_paise)}`) : ''}${row(taxed ? 'Taxable value' : 'Subtotal', money(i.taxable_paise))}
  ${i.cgst_paise ? row('CGST', money(i.cgst_paise)) : ''}${i.sgst_paise ? row('SGST', money(i.sgst_paise)) : ''}${i.igst_paise ? row('IGST', money(i.igst_paise)) : ''}${row(credit ? 'Total credited' : storage ? 'Total due' : 'Total paid', money(i.total_paise), true)}</tbody></table>
  <footer>${esc(i.tax_note)}${i.seller?.footer ? `<br>${esc(i.seller.footer)}` : ''}</footer></body></html>`
}
/** Opens the print dialog, where "Save as PDF" downloads the document. Returns false when it could not open. */
export function printInvoice(i: Invoice): boolean {
  const frame = document.createElement('iframe')
  frame.title = i.invoice_no; frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
  document.body.appendChild(frame)
  const w = frame.contentWindow
  if (!w) { frame.remove(); return false }
  w.document.open(); w.document.write(invoiceHtml(i)); w.document.close()
  w.onafterprint = () => frame.remove()
  const name = document.title; document.title = i.invoice_no; w.focus(); w.print(); document.title = name
  return true
}
