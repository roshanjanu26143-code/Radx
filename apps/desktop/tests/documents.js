// Runs inside the app during the Windows test: downloads a file and prints a PDF the way src/features/documents/index.ts does.
window.__radxTest = 'started'
;(async () => {
  const objects = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>>>', '<</Length 41>>stream\nBT /F 24 Tf 60 760 Td (RADX print) Tj ET\n\nendstream', '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>']
  let pdf = '%PDF-1.4\n'
  const at = objects.map((o, i) => { const start = pdf.length; pdf += `${i + 1} 0 obj${o}endobj\n`; return start })
  const xref = pdf.length
  pdf += `xref\n0 6\n0000000000 65535 f \n${at.map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`
  const url = URL.createObjectURL(new Blob([pdf], { type: 'application/pdf' }))
  document.addEventListener('securitypolicyviolation', e => { window.__radxTest += ` blocked:${e.violatedDirective}` })
  const a = document.createElement('a')
  a.href = url; a.download = 'radx-selftest.pdf'; document.body.appendChild(a); a.click(); a.remove()
  const frame = document.createElement('iframe')
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0'
  frame.src = url
  await new Promise(done => { frame.onload = done; document.body.appendChild(frame); setTimeout(done, 8000) })
  await new Promise(r => setTimeout(r, 250))
  window.__radxTest += ' printing'
  frame.contentWindow.focus(); frame.contentWindow.print()
  window.__radxTest += ' returned'
})().catch(e => { window.__radxTest += ` error:${e}` })
