/* PDF (jsPDF + autotable) and Excel (ExcelJS) exports, generated in the browser
   from data the signed-in user is already allowed to read. Exports are logged
   server-side through record_export(), which also enforces module.export. */
import { rpc } from './supabase'
import { buildInvoice, buildReceipt, type InvoiceData, type ReceiptData } from './receiptDoc.js'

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


/** Printable receipt: customer copy and office copy on one A4 page (no export permission needed). */
export async function receiptPdf(r: ReceiptData) { (await buildReceipt(r)).save(`receipt-${r.receiptNo}.pdf`) }

/** Invoice for an order (amount due, or settled if already paid): downloads the PDF. */
export async function invoicePdf(r: InvoiceData) { (await buildInvoice(r)).save(`${r.billFor ? 'bill' : 'invoice'}-${r.invoiceNo}.pdf`) }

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
