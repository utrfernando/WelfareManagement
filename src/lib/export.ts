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
  wb.creator = 'WelfareHub'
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
  doc.setTextColor(255, 255, 255); doc.setFontSize(16); doc.text(opts.orgName ?? 'WelfareHub', 40, 30)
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

type DocItem = { name: string; qty: number; unit?: number; total: number }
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
    body: o.items.map((i) => [i.name, String(i.qty), i.unit != null ? cell(i.unit, true) : '', cell(i.total, true)]),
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

/** Invoice for an order (amount due, or settled if already paid). */
export async function invoicePdf(r: { orgName: string; invoiceNo: string; orderNo: string; date: string; customer: string; email?: string | null; department?: string | null
  seller?: string | null; items: DocItem[]; total: number; paid?: { receiptNo: string; date: string } | null }) {
  const { jsPDF } = await import('jspdf')
  const autoTable = (await import('jspdf-autotable')).default as unknown as (d: PdfDoc, o: object) => void
  const doc = new jsPDF({ unit: 'pt', format: 'a4' })
  drawSalesDoc(doc, autoTable, 36, {
    orgName: r.orgName, title: 'Invoice', copy: r.paid ? 'PAID' : 'AMOUNT DUE',
    fields: [['Invoice no', r.invoiceNo], ['Invoice date', r.date], ['Bill to', r.customer], ['Department', r.department], ['Email', r.email],
      ['Order no', r.orderNo], ['Seller', r.seller], ['Status', r.paid ? `Paid · receipt ${r.paid.receiptNo} · ${r.paid.date}` : 'Unpaid']],
    items: r.items, totalLabel: r.paid ? 'Total (paid)' : 'Total due', total: r.total,
    note: r.paid ? undefined : 'Please pay in cash at the office and quote the invoice number. A receipt is issued when payment is received.',
  })
  doc.save(`invoice-${r.invoiceNo}.pdf`)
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
