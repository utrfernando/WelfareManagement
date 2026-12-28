/* Participation certificates: one landscape A4 page per person, in a single PDF. */
export type Certificate = { name: string; house?: string | null; colour?: string | null }

export async function certificatesPdf(o: { orgName: string; eventName: string; date: string; people: Certificate[]; fileName: string }) {
  const { jsPDF } = await import('jspdf')
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'landscape' })
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), mid = W / 2
  const text = (s: string, y: number, size: number, style: 'normal' | 'bold' | 'italic', rgb: [number, number, number], font = 'helvetica') => {
    doc.setFont(font, style); doc.setTextColor(...rgb)
    let z = size
    for (doc.setFontSize(z); z > 12 && doc.getTextWidth(s) > W - 160; doc.setFontSize(z)) z -= 1   // long names shrink to fit
    doc.text(s, mid, y, { align: 'center' })
  }
  const ink: [number, number, number] = [13, 15, 14], green: [number, number, number] = [15, 119, 69], grey: [number, number, number] = [95, 95, 95]
  o.people.forEach((p, i) => {
    if (i) doc.addPage()
    doc.setDrawColor(...green); doc.setLineWidth(3); doc.rect(24, 24, W - 48, H - 48)
    doc.setDrawColor(249, 194, 46); doc.setLineWidth(1); doc.rect(32, 32, W - 64, H - 64)
    text(o.orgName, 92, 15, 'bold', green)
    text('Certificate of Participation', 158, 36, 'bold', ink)
    text('This is awarded to', 208, 13, 'normal', grey)
    text(p.name, 268, 40, 'bold', ink, 'times')
    doc.setDrawColor(200, 200, 200); doc.setLineWidth(0.8); doc.line(mid - 200, 284, mid + 200, 284)
    text(p.house ? `for competing for ${p.house} at` : 'for taking part in', 318, 13, 'normal', grey)
    text(o.eventName, 352, 24, 'bold', green)
    text(o.date, 378, 13, 'normal', grey)
    doc.setDrawColor(120, 120, 120)
    for (const [x, label] of [[W * 0.28, 'Welfare President'], [W * 0.72, 'Sports Coordinator']] as [number, string][]) {
      doc.line(x - 90, H - 98, x + 90, H - 98)
      doc.setFont('helvetica', 'normal'); doc.setFontSize(11); doc.setTextColor(...grey); doc.text(label, x, H - 80, { align: 'center' })
    }
  })
  doc.save(o.fileName)
}
