/* A picture of a member collection (who paid, who still owes), sized for a WhatsApp message. */
import { fmtDate, money } from './utils'

type Person = { name: string; due: number; paid: number }
const C = { ink: '#0d0f0e', green: '#0d613a', paper: '#f2f2ef', red: '#b91c1c', grey: '#6b6f6c', gold: '#f9c22e', line: '#e4e4df' }
const rs = (n: number) => money(n).replace(/\.00$/, '')

export async function fundPicture(title: string, people: Person[]): Promise<Blob> {
  const fam = '"Archivo Variable", "Segoe UI", Roboto, sans-serif'
  const font = (px: number, weight = 500) => `${weight} ${px}px ${fam}`
  await Promise.all([500, 800].map((w) => document.fonts.load(font(40, w)).catch(() => null)))
  const owed = (p: Person) => Math.max(0, p.due - p.paid)
  const rows = [...people.filter(owed), ...people.filter((p) => !owed(p))]
  const due = people.reduce((n, p) => n + p.due, 0), paid = people.reduce((n, p) => n + p.paid, 0), left = people.reduce((n, p) => n + owed(p), 0)

  const W = 1080, pad = 56, rowH = 74
  const cv = document.createElement('canvas'), x = cv.getContext('2d')!
  // the title goes over as many lines as it needs
  x.font = font(54, 800)
  const lines: string[] = []
  for (const word of title.split(/\s+/)) {
    const last = lines[lines.length - 1]
    if (last != null && x.measureText(`${last} ${word}`).width <= W - pad * 2) lines[lines.length - 1] = `${last} ${word}`
    else lines.push(word)
  }
  const head = 128 + lines.length * 62 + 34, stats = head + 36, list = stats + 232
  cv.width = W; cv.height = list + rows.length * rowH + 96
  const text = (s: string, px: number, weight: number, color: string, tx: number, ty: number, align: CanvasTextAlign = 'left') => {
    x.font = font(px, weight); x.fillStyle = color; x.textAlign = align; x.textBaseline = 'alphabetic'; x.fillText(s, tx, ty)
  }
  const box = (bx: number, by: number, w: number, h: number, r: number, color: string) => { x.fillStyle = color; x.beginPath(); x.roundRect(bx, by, w, h, r); x.fill() }
  const fit = (s: string, max: number) => { let t = s; while (x.measureText(t).width > max && t.length > 1) t = t.slice(0, -2).trimEnd() + '…'; return t }

  box(0, 0, W, cv.height, 0, C.paper)
  box(0, 0, W, head, 0, C.green)
  text('Welfare Society of Uga Resorts', 30, 500, C.gold, pad, 76)
  lines.forEach((l, i) => text(l, 54, 800, '#fff', pad, 150 + i * 62))

  const bw = (W - pad * 2 - 24) / 2
  ;[['Collected', rs(paid), C.green], ['Still to pay', rs(left), left ? C.red : C.green]].forEach(([k, v, color], i) => {
    const bx = pad + i * (bw + 24)
    box(bx, stats, bw, 126, 24, '#fff')
    text(k!, 27, 500, C.grey, bx + 30, stats + 44); text(v!, 48, 800, color!, bx + 30, stats + 98)
  })
  const barY = stats + 150
  box(pad, barY, W - pad * 2, 18, 9, '#dcdcd6')
  if (paid > 0 && due > 0) box(pad, barY, Math.max(18, (W - pad * 2) * Math.min(1, paid / due)), 18, 9, C.green)
  text(`${rows.filter((p) => !owed(p)).length} of ${rows.length} have paid`, 26, 500, C.grey, pad, barY + 54)

  box(pad, list, W - pad * 2, rows.length * rowH, 24, '#fff')
  rows.forEach((p, i) => {
    const y = list + i * rowH, o = owed(p)
    if (i) { x.fillStyle = C.line; x.fillRect(pad + 30, y, W - pad * 2 - 60, 2) }
    x.fillStyle = o ? C.red : C.green; x.beginPath(); x.arc(pad + 42, y + rowH / 2, 9, 0, Math.PI * 2); x.fill()
    x.font = font(33, 500); text(fit(p.name, 560), 33, 500, C.ink, pad + 72, y + 49)
    text(o ? `${rs(o)} to pay` : 'Paid', 33, 800, o ? C.red : C.green, W - pad - 30, y + 49, 'right')
  })
  text(`As at ${fmtDate(new Date())}`, 25, 500, C.grey, pad, cv.height - 38)
  return new Promise((ok, no) => cv.toBlob((b) => b ? ok(b) : no(new Error('The picture could not be made')), 'image/png'))
}
