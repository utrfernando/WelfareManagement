/* PDF (jsPDF + autotable) and Excel (ExcelJS) exports, generated in the browser
   from data the signed-in user is already allowed to read. Exports are logged
   server-side through record_export(), which also enforces module.export. */
import { rpc } from './supabase'

export type ExportColumn = { header: string; key: string; width?: number; money?: boolean }
export type ExportSection = { heading?: string; columns: ExportColumn[]; rows: Record<string, unknown>[] }

function fileStamp() { return new Date().toISOString().slice(0, 10) }
function cell(v: unknown, money?: boolean) {
  if (v == null) return ''
  if (money) return Number(v).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return String(v)
}

export async function exportExcel(opts: { module: string; title: string; sections: ExportSection[]; summary?: [string, string | number][] }) {
  await rpc('record_export', { p_module: opts.module, p_description: `Excel: ${opts.title}` })
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  wb.creator = 'UGA Arena'
  if (opts.summary?.length) {
    const ws = wb.addWorksheet('Summary')
    ws.addRow([opts.title]).font = { bold: true, size: 14 }
    ws.addRow([`Generated ${new Date().toLocaleString('en-GB')}`])
    ws.addRow([])
    for (const [k, v] of opts.summary) ws.addRow([k, v])
    ws.getColumn(1).width = 36; ws.getColumn(2).width = 22
  }
  opts.sections.forEach((s, i) => {
    const ws = wb.addWorksheet((s.heading ?? `Sheet ${i + 1}`).replace(/[\\/*?:[\]]/g, '').slice(0, 31))
    ws.columns = s.columns.map((c) => ({ header: c.header, key: c.key, width: c.width ?? 18 }))
    ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF18452D' } }
    for (const r of s.rows) {
      const row: Record<string, unknown> = {}
      for (const c of s.columns) row[c.key] = c.money ? Number(r[c.key] ?? 0) : r[c.key] ?? ''
      ws.addRow(row)
    }
    s.columns.forEach((c, idx) => { if (c.money) ws.getColumn(idx + 1).numFmt = '"Rs. "#,##0.00' })
    ws.views = [{ state: 'frozen', ySplit: 1 }]
  })
  const buf = await wb.xlsx.writeBuffer()
  download(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${slug(opts.title)}-${fileStamp()}.xlsx`)
}

export async function exportPdf(opts: { module: string; title: string; subtitle?: string; sections: ExportSection[]; summary?: [string, string | number][]; orgName?: string; landscape?: boolean }) {
  await rpc('record_export', { p_module: opts.module, p_description: `PDF: ${opts.title}` })
  const { jsPDF } = await import('jspdf')
  const autoTable = (await import('jspdf-autotable')).default
  const doc = new jsPDF({ orientation: opts.landscape ? 'landscape' : 'portrait', unit: 'pt', format: 'a4' })
  const w = doc.internal.pageSize.getWidth()
  doc.setFillColor(24, 69, 45); doc.rect(0, 0, w, 64, 'F')
  doc.setTextColor(255, 255, 255); doc.setFontSize(16); doc.text(opts.orgName ?? 'UGA Arena', 40, 30)
  doc.setFontSize(11); doc.text(opts.title, 40, 48)
  doc.setTextColor(60, 60, 60); doc.setFontSize(9)
  doc.text(`${opts.subtitle ?? ''}   Generated ${new Date().toLocaleString('en-GB')}`, 40, 82)
  let y = 96
  if (opts.summary?.length) {
    autoTable(doc, { startY: y, body: opts.summary.map(([k, v]) => [k, String(v)]), theme: 'plain',
      styles: { fontSize: 9, cellPadding: 3 }, columnStyles: { 0: { fontStyle: 'bold', cellWidth: 220 }, 1: { halign: 'right' } }, margin: { left: 40, right: 40 } })
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 16
  }
  for (const s of opts.sections) {
    if (s.heading) { doc.setFontSize(11); doc.setTextColor(24, 69, 45); doc.text(s.heading, 40, y); y += 8 }
    autoTable(doc, {
      startY: y, head: [s.columns.map((c) => c.header)],
      body: s.rows.map((r) => s.columns.map((c) => cell(r[c.key], c.money))),
      styles: { fontSize: 8, cellPadding: 4 }, headStyles: { fillColor: [24, 69, 45] }, alternateRowStyles: { fillColor: [245, 247, 245] },
      columnStyles: Object.fromEntries(s.columns.map((c, i) => [i, c.money ? { halign: 'right' } : {}])), margin: { left: 40, right: 40 },
    })
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 20
  }
  const pages = doc.getNumberOfPages()
  for (let i = 1; i <= pages; i++) { doc.setPage(i); doc.setFontSize(8); doc.setTextColor(150); doc.text(`Page ${i} of ${pages}`, w - 90, doc.internal.pageSize.getHeight() - 20) }
  doc.save(`${slug(opts.title)}-${fileStamp()}.pdf`)
}

type DocItem = { name: string; detail?: string; qty: number; unit?: number; total: number }
type PdfDoc = InstanceType<typeof import('jspdf').jsPDF>

/** Header + details + item table for one copy of a receipt/invoice, starting at y. Returns the y after it. */
function drawSalesDoc(doc: PdfDoc, autoTable: (d: PdfDoc, o: object) => void, y: number, o: {
  orgName: string; title: string; copy?: string; seller?: string | null; fields: [string, string | null | undefined][]
  items: DocItem[]; totalLabel: string; total: number; signatures?: string[]; note?: string
}) {
  const w = doc.internal.pageSize.getWidth()
  doc.setFillColor(13, 15, 14); doc.rect(36, y, w - 72, 46, 'F')
  doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.text(o.orgName.toUpperCase(), 50, y + 20)
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.text(o.title, 50, y + 35)
  if (o.copy) { doc.setFont('helvetica', 'bold'); doc.setTextColor(249, 194, 46); doc.text(o.copy, w - 50, y + 20, { align: 'right' }) }
  doc.setTextColor(30, 30, 30); doc.setFont('helvetica', 'normal'); doc.setFontSize(9)
  let fy = y + 66
  const fields = o.fields.filter(([, v]) => v)
  const half = Math.ceil(fields.length / 2)
  fields.forEach(([k, v], i) => {
    const x = i < half ? 50 : w / 2 + 10, yy = fy + (i % half) * 14
    doc.setTextColor(110, 110, 110); doc.text(`${k}`, x, yy)
    doc.setTextColor(20, 20, 20); doc.text(String(v), x + 84, yy)
  })
  fy += half * 14 + 4
  autoTable(doc, {
    startY: fy, margin: { left: 50, right: 50 },
    head: [['Item', 'Qty', 'Unit (Rs.)', 'Amount (Rs.)']],
    body: o.items.map((i) => [[i.name, i.detail].filter(Boolean).join(' · '), String(i.qty), i.unit != null ? cell(i.unit, true) : '', cell(i.total, true)]),
    foot: [[o.totalLabel, '', '', cell(o.total, true)]],
    styles: { fontSize: 9, cellPadding: 4 }, headStyles: { fillColor: [15, 119, 69] }, footStyles: { fillColor: [249, 194, 46], textColor: 13, fontStyle: 'bold' },
    columnStyles: { 1: { halign: 'center', cellWidth: 40 }, 2: { halign: 'right', cellWidth: 80 }, 3: { halign: 'right', cellWidth: 90 } },
  })
  let ey = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 18
  if (o.note) { doc.setFontSize(8.5); doc.setTextColor(90, 90, 90); doc.text(doc.splitTextToSize(o.note, w - 100), 50, ey); ey += 22 }
  if (o.signatures?.length) {
    doc.setTextColor(30, 30, 30); doc.setFontSize(9)
    o.signatures.forEach((s, i) => {
      const x = 50 + i * ((w - 100) / o.signatures!.length)
      doc.setDrawColor(150); doc.line(x, ey + 22, x + 150, ey + 22); doc.text(s, x, ey + 34)
    })
    ey += 40
  }
  return ey
}

/** Printable receipt: customer copy and office copy on one A4 page (no export permission needed). */
export async function receiptPdf(r: { orgName: string; receiptNo: string; orderNo: string; date: string; customer: string; method: string; amount: number
  items: DocItem[]; department?: string | null; email?: string | null; seller?: string | null; receivedBy?: string | null }) {
  const { jsPDF } = await import('jspdf')
  const autoTable = (await import('jspdf-autotable')).default as unknown as (d: PdfDoc, o: object) => void
  const doc = new jsPDF({ unit: 'pt', format: 'a4' })
  const h = doc.internal.pageSize.getHeight(), w = doc.internal.pageSize.getWidth()
  const copy = (y: number, label: string) => drawSalesDoc(doc, autoTable, y, {
    orgName: r.orgName, title: 'Official payment receipt', copy: label,
    fields: [['Receipt no', r.receiptNo], ['Date paid', r.date], ['Received from', r.customer], ['Department', r.department],
      ['Order no', r.orderNo], ['Payment', r.method], ['Seller', r.seller], ['Received by', r.receivedBy]],
    items: r.items, totalLabel: 'Amount received', total: r.amount, signatures: ['Received by (signature)', 'Customer signature'],
  })
  copy(36, 'CUSTOMER COPY')
  doc.setLineDashPattern([4, 4], 0); doc.setDrawColor(170); doc.line(20, h / 2, w - 20, h / 2); doc.setLineDashPattern([], 0)
  doc.setFontSize(7); doc.setTextColor(150); doc.text('cut here', w / 2, h / 2 - 4, { align: 'center' })
  copy(h / 2 + 20, 'OFFICE COPY')
  doc.save(`receipt-${r.receiptNo}.pdf`)
}

/** The round UGA mark (public/favicon.svg) as a PNG for jsPDF; null if it can't be drawn. */
async function logoPng(): Promise<string | null> {
  try {
    const img = new Image(); img.src = '/favicon.svg'; await img.decode()
    const c = document.createElement('canvas'); c.width = c.height = 240
    c.getContext('2d')!.drawImage(img, 0, 0, 240, 240)
    return c.toDataURL('image/png')
  } catch { return null }
}

export type InvoiceData = { orgName: string; invoiceNo: string; orderNo: string; date: string; customer: string; email?: string | null; department?: string | null
  seller?: string | null; items: DocItem[]; total: number; paid?: { receiptNo: string; date: string } | null }

/** Invoice for an order (amount due, or settled if already paid): downloads the PDF. */
export async function invoicePdf(r: InvoiceData) { (await buildInvoice(r)).save(`invoice-${r.invoiceNo}.pdf`) }

/** Draws the invoice and returns the jsPDF document. */
export async function buildInvoice(r: InvoiceData) {
  const { jsPDF } = await import('jspdf')
  const autoTable = (await import('jspdf-autotable')).default as unknown as (d: PdfDoc, o: object) => void
  const doc = new jsPDF({ unit: 'pt', format: 'a4' })
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), L = 48, R = W - 48
  const ink: [number, number, number] = [13, 15, 14], green: [number, number, number] = [15, 119, 69], gold: [number, number, number] = [249, 194, 46]
  const grey = (v: number) => doc.setTextColor(v, v, v)
  const font = (size: number, style: 'normal' | 'bold' = 'normal') => { doc.setFont('helvetica', style); doc.setFontSize(size) }

  // brand band
  doc.setFillColor(...ink); doc.rect(0, 0, W, 8, 'F'); doc.setFillColor(...gold); doc.rect(0, 8, W, 3, 'F')

  // header: logo + organisation, INVOICE on the right
  const logo = await logoPng()
  if (logo) doc.addImage(logo, 'PNG', L, 40, 46, 46)
  const tx = logo ? L + 58 : L
  font(16, 'bold'); doc.setTextColor(...ink); doc.text(r.orgName, tx, 60)
  font(9); grey(110); doc.text('Staff welfare association · Merchandise', tx, 76)
  font(30, 'bold'); doc.setTextColor(...green); doc.text('INVOICE', R, 66, { align: 'right' })
  font(10); grey(90); doc.text(`No. ${r.invoiceNo}`, R, 84, { align: 'right' })

  // panels: bill to | invoice details | amount
  const top = 116, ph = 92, gap = 12, pw = (R - L - gap * 2) / 3
  const panel = (i: number, title: string, rows: [string, string | null | undefined][], fill: [number, number, number] = [246, 247, 245]) => {
    const x = L + i * (pw + gap)
    doc.setFillColor(...fill); doc.roundedRect(x, top, pw, ph, 6, 6, 'F')
    font(7.5, 'bold'); grey(120); doc.text(title.toUpperCase(), x + 12, top + 18)
    let y = top + 34
    for (const [k, v] of rows) {
      if (!v) continue
      if (k === '~') {   // a plain line across the panel (email), shrunk a little if long
        let size = 8.5; font(size); while (size > 7 && doc.getTextWidth(v) > pw - 24) font(size -= 0.5)
        grey(70); doc.text(doc.splitTextToSize(v, pw - 24).slice(0, 2), x + 12, y)
      } else if (k) {
        font(8); grey(120); doc.text(k, x + 12, y)
        font(9, 'bold'); doc.setTextColor(...ink); doc.text(doc.splitTextToSize(v, pw - 60)[0], x + 48, y)
      }
      else { font(10, 'bold'); doc.setTextColor(...ink); doc.text(doc.splitTextToSize(v, pw - 24).slice(0, 1), x + 12, y) }
      y += k ? 14 : 15
    }
  }
  panel(0, 'Bill to', [['', r.customer], ['Dept', r.department], ['~', r.email]])
  panel(1, 'Invoice details', [['Date', r.date], ['Order', r.orderNo], ['Seller', r.seller]])
  {
    const x = L + 2 * (pw + gap)
    doc.setFillColor(...(r.paid ? green : ink)); doc.roundedRect(x, top, pw, ph, 6, 6, 'F')
    font(7.5, 'bold'); doc.setTextColor(...(r.paid ? [220, 240, 228] as [number, number, number] : gold)); doc.text(r.paid ? 'PAID IN FULL' : 'AMOUNT DUE', x + 12, top + 18)
    font(20, 'bold'); doc.setTextColor(255, 255, 255); doc.text(`Rs. ${cell(r.total, true)}`, x + 12, top + 50)
    font(8); doc.setTextColor(220, 225, 222)
    doc.text(r.paid ? `Receipt ${r.paid.receiptNo} · ${r.paid.date}` : 'Pay in cash at the office', x + 12, top + 72)
  }

  // items
  const details = r.items.map((i) => i.detail ?? '')
  autoTable(doc, {
    startY: top + ph + 24, margin: { left: L, right: W - R },
    head: [['#', 'Item', 'Qty', 'Unit price (Rs.)', 'Amount (Rs.)']],
    body: r.items.map((i, n) => [String(n + 1), i.name, String(i.qty), i.unit != null ? cell(i.unit, true) : '', cell(i.total, true)]),
    theme: 'plain',
    styles: { fontSize: 9.5, cellPadding: { top: 9, bottom: 9, left: 8, right: 8 }, textColor: ink, valign: 'top' },
    headStyles: { fillColor: ink, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8.5 },
    columnStyles: { 0: { cellWidth: 26, halign: 'center', textColor: [140, 140, 140] }, 1: { fontStyle: 'bold' }, 2: { halign: 'center', cellWidth: 44 }, 3: { halign: 'right', cellWidth: 100 }, 4: { halign: 'right', cellWidth: 100, fontStyle: 'bold' } },
    didParseCell: (d: { section: string; column: { index: number }; row: { index: number }; cell: { styles: { minCellHeight: number } } }) => {
      if (d.section === 'body' && details[d.row.index]) d.cell.styles.minCellHeight = 40
    },
    didDrawCell: (d: { section: string; column: { index: number }; row: { index: number }; cell: { x: number; y: number; width: number; height: number } }) => {
      if (d.section !== 'body') return
      if (d.column.index === 1 && details[d.row.index]) { font(8); grey(120); doc.text(details[d.row.index]!, d.cell.x + 8, d.cell.y + 30) }
      if (d.column.index === 0) { doc.setDrawColor(228, 230, 227); doc.setLineWidth(0.6); doc.line(L, d.cell.y + d.cell.height, R, d.cell.y + d.cell.height) }
    },
  })
  let y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 18
  if (y + 130 > H - 80) { doc.addPage(); y = 60 }   // keep totals and payment box off the footer

  // totals
  const sub = r.items.reduce((s, i) => s + i.total, 0)
  const totalsTop = y - 12
  const tw = 230, tx0 = R - tw
  const line = (k: string, v: string, bold = false) => { font(bold ? 10 : 9, bold ? 'bold' : 'normal'); grey(bold ? 20 : 100); doc.text(k, tx0 + 10, y); doc.setTextColor(...ink); doc.text(v, R - 10, y, { align: 'right' }); y += 16 }
  line('Subtotal', `Rs. ${cell(sub, true)}`)
  if (Math.abs(sub - r.total) > 0.004) line(sub > r.total ? 'Discount' : 'Adjustment', `Rs. ${cell(r.total - sub, true)}`)
  if (r.paid) line('Paid', `- Rs. ${cell(r.total, true)}`)
  y += 2
  doc.setFillColor(...(r.paid ? green : gold)); doc.roundedRect(tx0, y - 4, tw, 32, 5, 5, 'F')
  font(10.5, 'bold'); doc.setTextColor(...(r.paid ? [255, 255, 255] as [number, number, number] : ink))
  doc.text(r.paid ? 'Balance due' : 'Total due', tx0 + 10, y + 16); doc.text(`Rs. ${cell(r.paid ? 0 : r.total, true)}`, R - 10, y + 16, { align: 'right' })
  const totalsBottom = y + 28

  // left of totals: PAID stamp or how to pay
  const lw = tx0 - L - 24, ly = totalsTop
  void totalsBottom
  if (r.paid) {
    doc.setDrawColor(...green); doc.setLineWidth(2.2); doc.roundedRect(L + 6, ly + 4, 150, 64, 8, 8, 'S')
    font(26, 'bold'); doc.setTextColor(...green); doc.text('PAID', L + 81, ly + 40, { align: 'center' })
    font(8); doc.text(`${r.paid.date} · ${r.paid.receiptNo}`, L + 81, ly + 57, { align: 'center' })
  } else {
    doc.setFillColor(255, 249, 230); doc.roundedRect(L, ly, lw, 82, 6, 6, 'F'); doc.setFillColor(...gold); doc.rect(L, ly, 4, 82, 'F')
    font(9.5, 'bold'); doc.setTextColor(...ink); doc.text('How to pay', L + 16, ly + 20)
    font(8.5); grey(70)
    doc.text(doc.splitTextToSize(`Pay in cash at the welfare office and quote invoice ${r.invoiceNo}. You'll get an official receipt when payment is received.`, lw - 30), L + 16, ly + 36)
  }

  // footer
  const fy = H - 64
  doc.setDrawColor(228, 230, 227); doc.setLineWidth(0.8); doc.line(L, fy, R, fy)
  font(10, 'bold'); doc.setTextColor(...green); doc.text('Thank you for supporting staff welfare!', L, fy + 20)
  font(8); grey(130); doc.text('Every purchase goes to welfare activities for our team.', L, fy + 33)
  doc.text(`${r.orgName} · Issued ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`, R, fy + 20, { align: 'right' })
  doc.text('This is a computer-generated invoice.', R, fy + 33, { align: 'right' })
  doc.setFillColor(...gold); doc.rect(0, H - 6, W, 6, 'F')
  return doc
}
export function download(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob); a.download = name; a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}
function slug(s: string) { return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') }

/** Read the first worksheet of an .xlsx file into objects keyed by header row. */
export async function readExcel(file: File): Promise<Record<string, string>[]> {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await file.arrayBuffer())
  const ws = wb.worksheets[0]
  if (!ws) return []
  const headers: string[] = []
  ws.getRow(1).eachCell((c, i) => { headers[i] = String(c.value ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_') })
  const out: Record<string, string>[] = []
  ws.eachRow((row, n) => {
    if (n === 1) return
    const o: Record<string, string> = {}
    row.eachCell((c, i) => {
      const v = c.value
      o[headers[i]!] = v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === 'object' && v && 'text' in v ? String((v as { text: string }).text) : String(v ?? '')
    })
    if (Object.values(o).some((x) => x.trim())) out.push(o)
  })
  return out
}
