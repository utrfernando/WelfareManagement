/* A picture of who has paid and who still owes, sized for a WhatsApp message. Long lists go in two or three columns. */
import { fmtDate, money } from './utils'

export type PictureRow = { name: string; note?: string; owes: number }
const C = { ink: '#0d0f0e', green: '#0d613a', paper: '#f2f2ef', red: '#b91c1c', grey: '#6b6f6c', gold: '#f9c22e', line: '#e4e4df' }
const rs = (n: number) => money(n).replace(/\.00$/, '')


export async function listPicture(o: { title: string; collected: number; outstanding: number; progress: string; rows: PictureRow[] }): Promise<Blob> {
  const fam = '"Archivo Variable", "Segoe UI", Roboto, sans-serif'
  const font = (px: number, weight = 500) => `${weight} ${px}px ${fam}`
  await Promise.all([500, 800].map((w) => document.fonts.load(font(40, w)).catch(() => null)))
  const rows = [...o.rows.filter((r) => r.owes > 0), ...o.rows.filter((r) => r.owes <= 0)]
  const cols = rows.length <= 20 ? 1 : rows.length <= 50 ? 2 : 3, perCol = Math.ceil(rows.length / cols), notes = rows.some((r) => r.note)

  const W = cols === 3 ? 1600 : 1080, pad = 56, gap = 24, rowH = notes ? 84 : 74, colW = (W - pad * 2 - gap * (cols - 1)) / cols
  const px = cols === 1 ? 33 : 28, notePx = cols === 1 ? 23 : 21, inset = cols === 1 ? 30 : 22
  const cv = document.createElement('canvas'), x = cv.getContext('2d')!
  // the title goes over as many lines as it needs
  x.font = font(54, 800)
  const lines: string[] = []
  for (const word of o.title.split(/\s+/)) {
    const last = lines[lines.length - 1]
    if (last != null && x.measureText(`${last} ${word}`).width <= W - pad * 2) lines[lines.length - 1] = `${last} ${word}`
    else lines.push(word)
  }
  const head = 128 + lines.length * 62 + 34, stats = head + 36, list = stats + 232
  cv.width = W; cv.height = list + perCol * rowH + 96
  const text = (s: string, size: number, weight: number, color: string, tx: number, ty: number, align: CanvasTextAlign = 'left') => {
    x.font = font(size, weight); x.fillStyle = color; x.textAlign = align; x.textBaseline = 'alphabetic'; x.fillText(s, tx, ty)
  }
  const box = (bx: number, by: number, w: number, h: number, r: number, color: string) => { x.fillStyle = color; x.beginPath(); x.roundRect(bx, by, w, h, r); x.fill() }
  const fit = (s: string, size: number, max: number) => { x.font = font(size); let t = s; while (x.measureText(t).width > max && t.length > 2) t = t.slice(0, -2).trimEnd() + '…'; return t }

  box(0, 0, W, cv.height, 0, C.paper)
  box(0, 0, W, head, 0, C.green)
  text('Welfare Society of Uga Resorts', 30, 500, C.gold, pad, 76)
  lines.forEach((l, i) => text(l, 54, 800, '#fff', pad, 150 + i * 62))

  const bw = (W - pad * 2 - gap) / 2, due = o.collected + o.outstanding
  ;[['Collected', rs(o.collected), C.green], ['Still to pay', rs(o.outstanding), o.outstanding ? C.red : C.green]].forEach(([k, v, color], i) => {
    const bx = pad + i * (bw + gap)
    box(bx, stats, bw, 126, 24, '#fff')
    text(k!, 27, 500, C.grey, bx + 30, stats + 44); text(v!, 48, 800, color!, bx + 30, stats + 98)
  })
  const barY = stats + 150
  box(pad, barY, W - pad * 2, 18, 9, '#dcdcd6')
  if (o.collected > 0 && due > 0) box(pad, barY, Math.max(18, (W - pad * 2) * Math.min(1, o.collected / due)), 18, 9, C.green)
  text(o.progress, 26, 500, C.grey, pad, barY + 54)

  for (let c = 0; c < cols; c++) {
    const part = rows.slice(c * perCol, (c + 1) * perCol), left = pad + c * (colW + gap)
    if (part.length) box(left, list, colW, part.length * rowH, 24, '#fff')
    part.forEach((r, i) => {
      const y = list + i * rowH, owes = r.owes > 0, right = owes ? (cols === 1 ? `${rs(r.owes)} to pay` : rs(r.owes)) : 'Paid'
      if (i) { x.fillStyle = C.line; x.fillRect(left + inset, y, colW - inset * 2, 2) }
      x.fillStyle = owes ? C.red : C.green; x.beginPath(); x.arc(left + inset + 9, y + rowH / 2, 8, 0, Math.PI * 2); x.fill()
      text(right, px, 800, owes ? C.red : C.green, left + colW - inset, y + rowH / 2 + px * 0.35, 'right')
      const tx = left + inset + 34, max = colW - inset * 2 - 34 - x.measureText(right).width - 16
      // a long name is written smaller before it is cut short
      let np = px
      for (x.font = font(np); np > 19 && x.measureText(r.name).width > max; x.font = font(--np));
      text(fit(r.name, np, max), np, 500, C.ink, tx, r.note ? y + 38 : y + rowH / 2 + px * 0.35)
      if (r.note) text(fit(r.note, notePx, max), notePx, 500, C.grey, tx, y + 67)
    })
  }
  text(`As at ${fmtDate(new Date())}`, 25, 500, C.grey, pad, cv.height - 38)
  return new Promise((ok, no) => cv.toBlob((b) => b ? ok(b) : no(new Error('The picture could not be made')), 'image/png'))
}
