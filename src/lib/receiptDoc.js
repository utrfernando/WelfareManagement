/* The payment receipt and the invoice, drawn with jsPDF. Plain JavaScript with no browser features, because two
   places use it: the website (print / download) and api/send-receipt.js (the emailed copy). */

const INK = [13, 15, 14], GREEN = [15, 119, 69], GOLD = [249, 194, 46]
const money = (v) => Number(v).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** Writes text so none of it is lost: shrinks it a little first, then continues on more lines. Returns the number of lines. */
export function fitText(doc, text, x, y, width, size, style = 'normal', min = size - 1.5) {
  const lines = measure(doc, text, width, size, style, min)
  lines.forEach((l, i) => doc.text(l, x, y + i * 9))
  return lines.length
}
function measure(doc, text, width, size, style, min = size - 1.5) {
  doc.setFont('helvetica', style); doc.setFontSize(size)
  while (size > min && doc.getTextWidth(text) > width) doc.setFontSize(size -= 0.5)
  return doc.splitTextToSize(text, width)
}

/** The people copied on every receipt (setting receipt_cc): each once, and never the buyer a second time. */
export const copyTo = (list, buyer) => [...new Set(String(list ?? '').toLowerCase().split(/[,;\s]+/))].filter((a) => /^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/.test(a) && a !== buyer.toLowerCase())

/** The wording of the payment email (setting receipt_email); an empty part falls back to the standard text. */
export const emailText = (v) => ({
  intro: v?.intro || 'Thank you for your purchase. We have received your payment, and your paid invoice is attached.',
  closing: v?.closing || 'Please keep this invoice for your records.\n\nThank you for supporting staff welfare.',
  sign_off: v?.sign_off || 'Welfare Society of Uga Resorts',
})

/** Draws both copies of the receipt and returns the jsPDF document. */
export async function buildReceipt(r) {
  const { jsPDF } = await import('jspdf')
  const autoTable = (await import('jspdf-autotable')).autoTable
  const doc = new jsPDF({ unit: 'pt', format: 'a4' })
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), L = 44, R = W - 44
  const logo = LOGO
  const grey = (v) => doc.setTextColor(v, v, v)
  const font = (size, style = 'normal') => { doc.setFont('helvetica', style); doc.setFontSize(size) }

  /** One copy starting at y0; returns where it ends. */
  const copy = (y0, label) => {
    // header
    if (logo) doc.addImage(logo, 'PNG', L, y0, 36, 36, undefined, 'FAST')
    const tx = logo ? L + 46 : L
    font(13, 'bold'); doc.setTextColor(...INK); doc.text(r.orgName, tx, y0 + 16)
    font(8.5); grey(110); doc.text('Official payment receipt', tx, y0 + 30)
    font(20, 'bold'); doc.setTextColor(...GREEN); doc.text('RECEIPT', R, y0 + 18, { align: 'right' })
    font(8.5); grey(90); doc.text(`No. ${r.receiptNo}`, R, y0 + 31, { align: 'right' })
    // copy label pill
    font(7, 'bold'); const lw = doc.getTextWidth(label) + 16
    doc.setFillColor(...GOLD); doc.roundedRect(W / 2 - lw / 2, y0 + 6, lw, 15, 7.5, 7.5, 'F'); doc.setTextColor(...INK); doc.text(label, W / 2, y0 + 16.5, { align: 'center' })

    // panels: received from | payment details | amount
    // (the panels grow together when a long name or department needs another line)
    const top = y0 + 50, gap = 10, pw = (R - L - gap * 2) / 3
    const spec = (k) => k === '' ? [10, pw - 20, 9.5, 'bold', 8] : k === '~' ? [10, pw - 20, 8, 'normal', 6.5] : [56, pw - 64, 8.5, 'bold', 7]
    const panels = [
      ['Received from', [['', r.customer], ['Dept', r.department], ['~', r.email]]],
      ['Payment details', [['Date', r.date], ['Method', r.method], ['Order', r.orderNo], ['Seller', r.seller]]],
    ].map(([title, rows]) => [title, rows.filter(([, v]) => v)])
    const height = (rows) => rows.reduce((h, [k, v]) => { const [, w, size, style, min] = spec(k); return h + 12.5 + (measure(doc, v, w, size, style, min).length - 1) * 9 }, 24)
    const ph = Math.max(74, ...panels.map(([, rows]) => height(rows)))
    panels.forEach(([title, rows], i) => {
      const x = L + i * (pw + gap)
      doc.setFillColor(246, 247, 245); doc.roundedRect(x, top, pw, ph, 6, 6, 'F')
      font(7, 'bold'); grey(120); doc.text(title.toUpperCase(), x + 10, top + 15)
      let y = top + 29
      for (const [k, v] of rows) {
        const [dx, w, size, style, min] = spec(k)
        if (dx > 10) { font(7.5); grey(120); doc.text(k, x + 10, y) }
        if (k === '~') grey(70); else doc.setTextColor(...INK)
        y += 12.5 + (fitText(doc, v, x + dx, y, w, size, style, min) - 1) * 9
      }
    })
    {
      const x = L + 2 * (pw + gap)
      doc.setFillColor(...GREEN); doc.roundedRect(x, top, pw, ph, 6, 6, 'F')
      font(7, 'bold'); doc.setTextColor(220, 240, 228); doc.text('AMOUNT RECEIVED', x + 10, top + 15)
      font(18, 'bold'); doc.setTextColor(255, 255, 255); doc.text(`Rs. ${money(r.amount)}`, x + 10, top + 42)
      doc.setTextColor(220, 225, 222); fitText(doc, r.receivedBy ? `Received by ${r.receivedBy}` : 'Thank you!', x + 10, top + 58, pw - 20, 7.5, 'normal', 6.5)
    }

    // items
    autoTable(doc, {
      startY: top + ph + 14, margin: { left: L, right: W - R },
      head: [['#', 'Item', 'Qty', 'Unit price (Rs.)', 'Amount (Rs.)']],
      body: r.items.map((i, n) => [String(n + 1), [i.name, i.detail].filter(Boolean).join('  ·  '), String(i.qty), i.unit != null ? money(i.unit) : '', money(i.total)]),
      theme: 'plain',
      styles: { fontSize: 8.5, cellPadding: { top: 5.5, bottom: 5.5, left: 7, right: 7 }, textColor: INK },
      headStyles: { fillColor: INK, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 7.5 },
      columnStyles: { 0: { cellWidth: 24, halign: 'center', textColor: [140, 140, 140] }, 2: { halign: 'center', cellWidth: 38 }, 3: { halign: 'right', cellWidth: 92 }, 4: { halign: 'right', cellWidth: 92, fontStyle: 'bold' } },
      didDrawCell: (d) => {
        if (d.section === 'body' && d.column.index === 0) { doc.setDrawColor(228, 230, 227); doc.setLineWidth(0.6); doc.line(L, d.cell.y + d.cell.height, R, d.cell.y + d.cell.height) }
      },
    })
    let y = doc.lastAutoTable.finalY + 10

    // total bar on the right, signatures on the left
    const tw = 210
    doc.setFillColor(...GREEN); doc.roundedRect(R - tw, y, tw, 26, 5, 5, 'F')
    font(9.5, 'bold'); doc.setTextColor(255, 255, 255); doc.text('Amount received', R - tw + 10, y + 17); doc.text(`Rs. ${money(r.amount)}`, R - 10, y + 17, { align: 'right' })
    const sw = (R - tw - L - 30) / 2
    font(7.5); grey(110); doc.setDrawColor(170); doc.setLineWidth(0.6)
    ;['Received by (signature)', 'Customer signature'].forEach((s, i) => { const x = L + i * (sw + 15); doc.line(x, y + 24, x + sw, y + 24); doc.text(s, x, y + 35) })
    y += 46
    font(7.5); grey(140); doc.text('Thank you for supporting staff welfare! Please keep this receipt for your records.', L, y)
    return y
  }

  doc.setFillColor(...INK); doc.rect(0, 0, W, 6, 'F'); doc.setFillColor(...GOLD); doc.rect(0, 6, W, 2.5, 'F')
  const end = copy(30, 'CUSTOMER COPY')
  if (end < H / 2 - 12) {
    doc.setLineDashPattern([4, 4], 0); doc.setDrawColor(170); doc.setLineWidth(0.6); doc.line(16, H / 2, W - 16, H / 2); doc.setLineDashPattern([], 0)
    font(7); grey(150); doc.text('cut here', W / 2, H / 2 - 4, { align: 'center' })
    copy(H / 2 + 24, 'OFFICE COPY')
  } else { doc.addPage(); doc.setFillColor(...INK); doc.rect(0, 0, W, 6, 'F'); doc.setFillColor(...GOLD); doc.rect(0, 6, W, 2.5, 'F'); copy(30, 'OFFICE COPY') }   // long orders: one copy per page
  doc.setFillColor(...GOLD); doc.rect(0, H - 5, W, 5, 'F')
  return doc
}

/** Draws the invoice and returns the jsPDF document. */
export async function buildInvoice(r) {
  const { jsPDF } = await import('jspdf')
  const autoTable = (await import('jspdf-autotable')).autoTable
  const doc = new jsPDF({ unit: 'pt', format: 'a4' })
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), L = 48, R = W - 48
  const ink = INK, green = GREEN, gold = GOLD
  const grey = (v) => doc.setTextColor(v, v, v)
  const font = (size, style = 'normal') => { doc.setFont('helvetica', style); doc.setFontSize(size) }

  // brand band
  doc.setFillColor(...ink); doc.rect(0, 0, W, 8, 'F'); doc.setFillColor(...gold); doc.rect(0, 8, W, 3, 'F')

  // header: logo + organisation, INVOICE on the right
  const logo = LOGO
  if (logo) doc.addImage(logo, 'PNG', L, 40, 46, 46, undefined, 'FAST')
  const tx = logo ? L + 58 : L
  font(16, 'bold'); doc.setTextColor(...ink); doc.text(r.orgName, tx, 60)
  font(9); grey(110); doc.text('Staff welfare association · Merchandise', tx, 76)
  font(30, 'bold'); doc.setTextColor(...green); doc.text(r.billFor ? 'BILL' : 'INVOICE', R, 66, { align: 'right' })
  font(10); grey(90); doc.text(`${r.billFor ? 'Ref.' : 'No.'} ${r.invoiceNo}`, R, 84, { align: 'right' })

  // panels: bill to | invoice details | amount
  const top = 116, ph = 92, gap = 12, pw = (R - L - gap * 2) / 3
  const panel = (i, title, rows, fill = [246, 247, 245]) => {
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
        doc.setTextColor(...ink); y += (fitText(doc, v, x + 48, y, pw - 58, 9, 'bold') - 1) * 9
      }
      else { doc.setTextColor(...ink); y += (fitText(doc, v, x + 12, y, pw - 24, 10, 'bold') - 1) * 9.5 }
      y += k ? 14 : 15
    }
  }
  panel(0, 'Bill to', [['', r.customer], ['Dept', r.department], ['~', r.email]])
  panel(1, r.billFor ? 'Bill details' : 'Invoice details', [['Date', r.date], ['Order', r.orderNo], r.billFor ? ['For', r.billFor] : ['Seller', r.seller]])
  {
    const x = L + 2 * (pw + gap)
    doc.setFillColor(...(r.paid ? green : ink)); doc.roundedRect(x, top, pw, ph, 6, 6, 'F')
    font(7.5, 'bold'); doc.setTextColor(...(r.paid ? [220, 240, 228] : gold)); doc.text(r.paid ? 'PAID IN FULL' : 'AMOUNT DUE', x + 12, top + 18)
    font(20, 'bold'); doc.setTextColor(255, 255, 255); doc.text(`Rs. ${money(r.total)}`, x + 12, top + 50)
    font(8); doc.setTextColor(220, 225, 222)
    doc.text(r.paid ? `${r.billFor ? '' : 'Receipt '}${r.paid.receiptNo} · ${r.paid.date}` : r.billFor ? 'Sponsored share of this order' : 'Pay in cash at the office', x + 12, top + 72)
  }

  // items
  const details = r.items.map((i) => i.detail ?? '')
  autoTable(doc, {
    startY: top + ph + 24, margin: { left: L, right: W - R },
    head: [['#', 'Item', 'Qty', 'Unit price (Rs.)', 'Amount (Rs.)']],
    body: r.items.map((i, n) => [String(n + 1), i.name, String(i.qty), i.unit != null ? money(i.unit) : '', money(i.total)]),
    theme: 'plain',
    styles: { fontSize: 9.5, cellPadding: { top: 9, bottom: 9, left: 8, right: 8 }, textColor: ink, valign: 'top' },
    headStyles: { fillColor: ink, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8.5 },
    columnStyles: { 0: { cellWidth: 26, halign: 'center', textColor: [140, 140, 140] }, 1: { fontStyle: 'bold' }, 2: { halign: 'center', cellWidth: 44 }, 3: { halign: 'right', cellWidth: 100 }, 4: { halign: 'right', cellWidth: 100, fontStyle: 'bold' } },
    didParseCell: (d) => {
      if (d.section === 'body' && details[d.row.index]) d.cell.styles.minCellHeight = 40
    },
    didDrawCell: (d) => {
      if (d.section !== 'body') return
      if (d.column.index === 1 && details[d.row.index]) { font(8); grey(120); doc.text(details[d.row.index], d.cell.x + 8, d.cell.y + 30) }
      if (d.column.index === 0) { doc.setDrawColor(228, 230, 227); doc.setLineWidth(0.6); doc.line(L, d.cell.y + d.cell.height, R, d.cell.y + d.cell.height) }
    },
  })
  let y = doc.lastAutoTable.finalY + 18
  if (y + 130 > H - 80) { doc.addPage(); y = 60 }   // keep totals and payment box off the footer

  // totals
  const sub = r.items.reduce((s, i) => s + i.total, 0)
  const totalsTop = y - 12
  const tw = 230, tx0 = R - tw
  const line = (k, v, bold = false) => { font(bold ? 10 : 9, bold ? 'bold' : 'normal'); grey(bold ? 20 : 100); doc.text(k, tx0 + 10, y); doc.setTextColor(...ink); doc.text(v, R - 10, y, { align: 'right' }); y += 16 }
  line('Subtotal', `Rs. ${money(sub)}`)
  const off = sub - r.total - (r.sponsor?.amount ?? 0)
  if (Math.abs(off) > 0.004) line(off > 0 ? 'Discount' : 'Adjustment', `Rs. ${money(-off)}`)
  if (r.billFor) line('Payable by the buyer', `- Rs. ${money(r.sponsor.amount)}`)
  else if (r.sponsor) line(r.sponsor.name.length <= 20 ? `Sponsored by ${r.sponsor.name}` : 'Sponsored part', `- Rs. ${money(r.sponsor.amount)}`)
  if (r.paid) line('Paid', `- Rs. ${money(r.total)}`)
  y += 2
  doc.setFillColor(...(r.paid ? green : gold)); doc.roundedRect(tx0, y - 4, tw, 32, 5, 5, 'F')
  font(10.5, 'bold'); doc.setTextColor(...(r.paid ? [255, 255, 255] : ink))
  doc.text(r.paid ? 'Balance due' : 'Total due', tx0 + 10, y + 16); doc.text(`Rs. ${money(r.paid ? 0 : r.total)}`, R - 10, y + 16, { align: 'right' })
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
    doc.text(doc.splitTextToSize(r.billFor ? `Please pay the Uga Resorts welfare fund and quote ${r.invoiceNo}. Bank transfer, cheque or cash is accepted.` : `Pay in cash at the welfare office and quote invoice ${r.invoiceNo}. You'll get an official receipt when payment is received.`, lw - 30), L + 16, ly + 36)
  }

  // footer
  const fy = H - 64
  doc.setDrawColor(228, 230, 227); doc.setLineWidth(0.8); doc.line(L, fy, R, fy)
  font(10, 'bold'); doc.setTextColor(...green); doc.text('Thank you for supporting staff welfare!', L, fy + 20)
  font(8); grey(130); doc.text('Every purchase goes to welfare activities for our team.', L, fy + 33)
  doc.text(`${r.orgName} · Issued ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Colombo' })}`, R, fy + 20, { align: 'right' })
  doc.text(`This is a computer-generated ${r.billFor ? 'bill' : 'invoice'}.`, R, fy + 33, { align: 'right' })
  doc.setFillColor(...gold); doc.rect(0, H - 6, W, 6, 'F')
  return doc
}

// public/favicon.svg as a 160 px PNG
const LOGO = 'data:image/png;base64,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'
