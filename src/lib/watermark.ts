/**
 * Event photo watermarks. Each event has its own design (events.watermark),
 * burned into every gallery photo and banner before upload, so the mark stays
 * on any copy someone downloads. The clean original is kept (privately listed
 * in event_photo_originals) so a changed design can be re-applied.
 */
import { publicUrl, supabase } from '@/lib/supabase'

const MAX_SIDE = 2560
const LOTUS = 'M20 8.5c3.2 3.3 4.8 6.8 4.8 10.6 0 3.4-1.6 6.2-4.8 8.3-3.2-2.1-4.8-4.9-4.8-8.3 0-3.8 1.6-7.3 4.8-10.6Z'
const LEAVES = 'M8.8 18.2c4 .2 7.2 1.7 9.3 4.5 1.1 1.5 1.7 3.1 1.8 4.9-3.6.4-6.7-.6-8.9-3-1.5-1.7-2.1-3.8-2.2-6.4Zm22.4 0c-.1 2.6-.7 4.7-2.2 6.4-2.2 2.4-5.3 3.4-8.9 3 .1-1.8.7-3.4 1.8-4.9 2.1-2.8 5.3-4.3 9.3-4.5Z'

export const WATERMARK_FOLDER = 'wm'
export const ORIGINALS_FOLDER = 'orig'
export const isWatermarked = (url: string) => url.includes(`/${WATERMARK_FOLDER}/`)
export const DEFAULT_ORGANIZER = 'Organized by Uga Resorts Information Technology Department'

export type WatermarkDesign = {
  enabled: boolean
  /** badge: a small mark in a corner of the photo. bar: a full-width strip added under the photo, magazine style. */
  style: 'badge' | 'bar'
  /** Footer bar only: e.g. "Photography by: …" (empty for none). */
  photographer: string
  /** Footer bar only: website or contact shown on the right (empty for none). */
  website: string
  /** Footer bar only: words in the coloured box at the right end (empty for none). */
  box_text: string
  title: string
  line: string
  font: 'times' | 'archivo' | 'georgia'
  color: 'gold' | 'white'
  background: 'dark' | 'light' | 'none'
  position: 'br' | 'bl' | 'bc' | 'tr' | 'tl'
  size: 's' | 'm' | 'l'
  logo: boolean
  /** Optional picture used as the title instead of typed text (e.g. lettering cut from the event poster). */
  title_image?: string | null
  /** Storage path of the banner's clean original (event-banners bucket). */
  banner_original?: string
}

export const FONTS: Record<WatermarkDesign['font'], { label: string; family: string; weight: number }> = {
  times: { label: 'Times New Roman (as in the event poster)', family: '"Times New Roman", Times, "Noto Serif", "Noto Serif Sinhala", serif', weight: 400 },
  georgia: { label: 'Georgia (serif)', family: 'Georgia, "Times New Roman", "Noto Serif Sinhala", serif', weight: 400 },
  archivo: { label: 'Archivo (UGA Arena)', family: '"Archivo Variable", Archivo, "Segoe UI", "Noto Sans Sinhala", sans-serif', weight: 700 },
}
const GOLD = '#e8c46b' // the gold of the event poster text

/** The event's saved design, with defaults for anything not set. */
export function resolveDesign(raw: Partial<WatermarkDesign> | null | undefined, eventName: string): WatermarkDesign {
  return {
    enabled: raw?.enabled ?? true,
    // New events (no saved design) get the footer bar; designs saved before it existed keep their badge.
    style: raw?.style ?? (raw?.enabled === undefined ? 'bar' : 'badge'),
    photographer: raw?.photographer ?? '',
    website: raw?.website ?? 'www.ugaresorts.com',
    box_text: raw?.box_text ?? 'Welfare Society of Uga Resorts',
    title: raw?.title?.trim() || eventName,
    line: raw?.line ?? DEFAULT_ORGANIZER,
    font: raw?.font ?? 'times',
    color: raw?.color ?? 'gold',
    background: raw?.background ?? 'dark',
    position: raw?.position ?? 'br',
    size: raw?.size ?? 'm',
    logo: raw?.logo ?? true,
    title_image: raw?.title_image ?? null,
    banner_original: raw?.banner_original,
  }
}

const titleImages = new Map<string, Promise<ImageBitmap>>()
/** Loads (once) the design's title picture, if it has one. */
export async function loadTitleImage(d: WatermarkDesign): Promise<ImageBitmap | null> {
  if (!d.title_image) return null
  if (!titleImages.has(d.title_image)) titleImages.set(d.title_image, fetch(d.title_image).then((r) => { if (!r.ok) throw new Error('Title picture not found'); return r.blob() }).then((b) => createImageBitmap(b)))
  try { return await titleImages.get(d.title_image)! } catch (e) { titleImages.delete(d.title_image); throw e }
}

/** Draws the design onto a canvas already holding the photo. titleImg replaces the typed title when given. */
export function drawWatermark(ctx: CanvasRenderingContext2D, w: number, h: number, d: WatermarkDesign, titleImg?: ImageBitmap | null) {
  if (!d.enabled) return
  const f = FONTS[d.font]
  const unit = Math.max(20, Math.min(w, h) * { s: 0.04, m: 0.055, l: 0.075 }[d.size]) // logo diameter
  const pad = unit * 0.34
  const margin = unit * 0.45
  let titleSize = unit * 0.46
  let lineSize = unit * 0.31
  let imgH = unit * 1.5 // height of a title picture
  const logoW = d.logo ? unit + pad * 0.9 : 0
  const imgW = () => (titleImg ? (titleImg.width / titleImg.height) * imgH : 0)
  const measure = () => {
    ctx.font = `${f.weight} ${titleSize}px ${f.family}`
    const tw = titleImg ? imgW() : d.title ? ctx.measureText(d.title).width : 0
    ctx.font = `400 ${lineSize}px ${f.family}`
    const lw = d.line ? ctx.measureText(d.line).width : 0
    return Math.max(tw, lw)
  }
  // Shrink everything so the watermark never covers more than 75% of the photo's width.
  let textW = measure()
  const maxText = w * 0.75 - pad * 2 - logoW
  if (textW > maxText) { const k = maxText / textW; titleSize *= k; lineSize *= k; imgH *= k; textW = measure() }
  const titleH = titleImg ? imgH : d.title ? titleSize : 0
  const textH = titleH + (d.line ? lineSize * 1.35 : 0)
  const innerH = Math.max(d.logo ? unit : 0, textH)
  const bw = pad + logoW + textW + pad * 1.2
  const bh = innerH + pad * 2
  const x = d.position.endsWith('r') ? w - margin - bw : d.position.endsWith('l') ? margin : (w - bw) / 2
  const y = d.position.startsWith('t') ? margin : h - margin - bh

  ctx.save()
  if (d.background !== 'none') {
    ctx.globalAlpha = d.background === 'dark' ? 0.72 : 0.8
    ctx.fillStyle = d.background === 'dark' ? '#0d0f0e' : '#ffffff'
    ctx.beginPath(); ctx.roundRect(x, y, bw, bh, Math.min(bh / 2, unit * 0.5)); ctx.fill()
    ctx.globalAlpha = 1
    if (d.background === 'dark') { ctx.strokeStyle = 'rgba(232,196,107,0.7)'; ctx.lineWidth = Math.max(1, unit * 0.03); ctx.stroke() } // gold edge
  } else {
    ctx.shadowColor = 'rgba(0,0,0,0.65)'; ctx.shadowBlur = unit * 0.18; ctx.shadowOffsetY = unit * 0.03
  }
  if (d.logo) { ctx.save(); ctx.shadowColor = 'transparent'; drawLogo(ctx, x + pad, y + (bh - unit) / 2, unit); ctx.restore() }
  const tx = x + pad + logoW
  let ty = y + (bh - textH) / 2
  const onLight = d.background === 'light'
  const main = d.color === 'gold' ? (onLight ? '#8a6a12' : GOLD) : (onLight ? '#0d0f0e' : '#ffffff')
  const sub = onLight ? '#3d3a33' : d.color === 'gold' ? '#f3ead2' : 'rgba(255,255,255,0.88)'
  ctx.textBaseline = 'top'
  if (titleImg) {
    // Centre the picture over the line beneath it when the line is wider.
    const iw = imgW()
    ctx.drawImage(titleImg, tx + (d.line ? Math.max(0, (textW - iw) / 2) : 0), ty, iw, imgH); ty += imgH * 1.02
  } else if (d.title) { ctx.fillStyle = main; ctx.font = `${f.weight} ${titleSize}px ${f.family}`; ctx.fillText(d.title, tx, ty); ty += titleSize * 1.08 }
  if (d.line) { ctx.fillStyle = sub; ctx.font = `400 ${lineSize}px ${f.family}`; ctx.fillText(d.line, tx, ty + lineSize * 0.2) }
  ctx.restore()
}

const STRIPE = ['#7a1414', '#e8c46b', '#1f6b45', '#0d0f0e'] // maroon, poster gold, UGA green, ink

/** Fits text into maxW by shrinking the font; returns the size used. */
function fit(ctx: CanvasRenderingContext2D, text: string, size: number, weight: number, family: string, maxW: number) {
  ctx.font = `${weight} ${size}px ${family}`
  const tw = ctx.measureText(text).width
  if (tw > maxW && tw > 0) { size *= maxW / tw; ctx.font = `${weight} ${size}px ${family}` }
  return size
}

function drawLogo(ctx: CanvasRenderingContext2D, x: number, y: number, d: number) {
  const k = d / 40
  ctx.save()
  ctx.fillStyle = '#f9c22e'
  ctx.beginPath(); ctx.arc(x + d / 2, y + d / 2, d / 2, 0, Math.PI * 2); ctx.fill()
  ctx.translate(x, y); ctx.scale(k, k); ctx.fillStyle = '#0d0f0e'
  ctx.fill(new Path2D(LOTUS)); ctx.fill(new Path2D(LEAVES))
  ctx.beginPath(); ctx.roundRect(12, 29.5, 16, 2.4, 1.2); ctx.fill()
  ctx.restore()
}

const SANS = '"Archivo Variable", Archivo, "Segoe UI", "Noto Sans Sinhala", sans-serif'
const INK = '#14110f'
const CREAM = '#f6efe1'
const MUTED = 'rgba(246,239,225,0.62)'

/** Letter spacing where the browser supports it (Chrome, Edge, Safari 17+); a no-op elsewhere. */
function spacing(ctx: CanvasRenderingContext2D, px: number) {
  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${px}px`
}

/** A hairline that fades in and out at its ends, in gold. */
function goldRule(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, width: number) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1)
  g.addColorStop(0, 'rgba(232,196,107,0)'); g.addColorStop(0.18, 'rgba(232,196,107,0.95)')
  g.addColorStop(0.82, 'rgba(232,196,107,0.95)'); g.addColorStop(1, 'rgba(232,196,107,0)')
  ctx.strokeStyle = g; ctx.lineWidth = width
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke()
}

/** Splits words into two balanced lines when they are long. */
function twoLines(text: string) {
  const words = text.trim().split(/\s+/)
  if (words.length < 3 || text.length <= 14) return [text.trim()]
  let best = 1, diff = Infinity
  for (let i = 1; i < words.length; i++) { const a = words.slice(0, i).join(' ').length, b = words.slice(i).join(' ').length; if (Math.abs(a - b) < diff) { diff = Math.abs(a - b); best = i } }
  return [words.slice(0, best).join(' '), words.slice(best).join(' ')]
}

/**
 * The footer bar, added under the photo: a dark, quiet band with gold hairlines.
 * Left: logo and the event title (picture or gold serif). Middle: the photographer credit in italic serif over the
 * organiser line in spaced small capitals. Right: the website, then the society's name in a gold-outlined box.
 * A thin four-colour line (maroon, gold, green, ink) closes it at the bottom.
 */
function drawBar(ctx: CanvasRenderingContext2D, w: number, y0: number, B: number, d: WatermarkDesign, titleImg?: ImageBitmap | null) {
  const f = FONTS[d.font]
  const stripe = Math.max(2, Math.round(B * 0.045))
  const bh = B - stripe
  const pad = bh * 0.2
  const mid = y0 + bh / 2
  ctx.save()
  ctx.textBaseline = 'middle'

  // Band: near-black with a soft warm glow from the left.
  const bg = ctx.createLinearGradient(0, y0, w, y0)
  bg.addColorStop(0, '#2a1512'); bg.addColorStop(0.35, INK); bg.addColorStop(1, '#0f0e0c')
  ctx.fillStyle = bg; ctx.fillRect(0, y0, w, bh)
  goldRule(ctx, 0, y0 + 0.5, w, y0 + 0.5, Math.max(1, bh * 0.018))
  STRIPE.forEach((c, i) => { ctx.fillStyle = c; ctx.fillRect((w / STRIPE.length) * i, y0 + bh, w / STRIPE.length + 1, stripe) })

  // Left: logo, then the title.
  let x = pad
  if (d.logo) { const ld = bh * 0.5; drawLogo(ctx, x, mid - ld / 2, ld); x += ld + pad * 0.75 }
  const titleMax = w * 0.3
  if (titleImg) {
    const ih = bh * 0.68, iw = Math.min(titleMax, (titleImg.width / titleImg.height) * ih), h2 = (iw / titleImg.width) * titleImg.height
    ctx.drawImage(titleImg, x, mid - h2 / 2, iw, h2); x += iw
  } else if (d.title) {
    ctx.fillStyle = GOLD
    const s = fit(ctx, d.title, bh * 0.34, f.weight, f.family, titleMax)
    ctx.font = `${f.weight} ${s}px ${f.family}`; ctx.fillText(d.title, x, mid); x += ctx.measureText(d.title).width
  }
  x += pad * 1.1
  goldRule(ctx, x, y0 + bh * 0.2, x, y0 + bh * 0.8, Math.max(1, bh * 0.014))
  const midStart = x + pad * 1.1

  // Right: the box (gold outline, cream small capitals), then the website.
  let right = w - pad
  if (d.box_text) {
    const lines = twoLines(d.box_text).map((l) => l.toUpperCase())
    let s = lines.length > 1 ? bh * 0.15 : bh * 0.19
    ctx.font = `600 ${s}px ${SANS}`; spacing(ctx, s * 0.16)
    const textW = Math.max(...lines.map((l) => ctx.measureText(l).width))
    const boxW = Math.min(w * 0.24, textW + pad * 2.2)
    if (textW > boxW - pad * 2.2) { s *= (boxW - pad * 2.2) / textW; ctx.font = `600 ${s}px ${SANS}`; spacing(ctx, s * 0.16) }
    const bx = right - boxW, by = y0 + bh * 0.2, bH = bh * 0.6
    ctx.strokeStyle = 'rgba(232,196,107,0.9)'; ctx.lineWidth = Math.max(1, bh * 0.016)
    ctx.beginPath(); ctx.roundRect(bx, by, boxW, bH, bH * 0.18); ctx.stroke()
    ctx.fillStyle = CREAM; ctx.textAlign = 'center'
    lines.forEach((l, i) => ctx.fillText(l, bx + boxW / 2, mid + (lines.length > 1 ? (i === 0 ? -s * 0.68 : s * 0.68) : 0)))
    ctx.textAlign = 'left'; spacing(ctx, 0)
    right = bx - pad * 1.2
  }
  if (d.website) {
    let s = bh * 0.16
    ctx.font = `500 ${s}px ${SANS}`; spacing(ctx, s * 0.14)
    const label = d.website.toUpperCase()
    const maxW = (right - midStart) * 0.34
    const tw = ctx.measureText(label).width
    if (tw > maxW) { s *= maxW / tw; ctx.font = `500 ${s}px ${SANS}`; spacing(ctx, s * 0.14) }
    ctx.fillStyle = MUTED; ctx.textAlign = 'right'; ctx.fillText(label, right, mid)
    right -= ctx.measureText(label).width + pad * 1.4
    ctx.textAlign = 'left'; spacing(ctx, 0)
  }

  // Middle: the photographer credit (italic serif) over the organiser line (spaced small capitals).
  const midW = Math.max(10, right - midStart)
  const both = !!(d.photographer && d.line)
  if (d.photographer) {
    ctx.fillStyle = CREAM
    const s = fit(ctx, d.photographer, bh * 0.25, 400, f.family, midW)
    ctx.font = `italic 400 ${s}px ${f.family}`
    ctx.fillText(d.photographer, midStart, both ? mid - bh * 0.15 : mid)
  }
  if (d.line) {
    const text = d.line.toUpperCase()
    let s = bh * (both ? 0.135 : 0.16)
    ctx.font = `500 ${s}px ${SANS}`; spacing(ctx, s * 0.18)
    const tw = ctx.measureText(text).width
    if (tw > midW) { s *= midW / tw; ctx.font = `500 ${s}px ${SANS}`; spacing(ctx, s * 0.18) }
    ctx.fillStyle = both ? GOLD : MUTED
    ctx.fillText(text, midStart, both ? mid + bh * 0.17 : mid)
    spacing(ctx, 0)
  }
  ctx.restore()
}

/** The photo with its watermark: a corner badge drawn on it, or a footer bar added under it. */
export function renderWatermarked(photo: HTMLCanvasElement, d: WatermarkDesign, titleImg?: ImageBitmap | null): HTMLCanvasElement {
  const w = photo.width, h = photo.height
  if (!d.enabled || d.style !== 'bar') {
    const ctx = photo.getContext('2d')!
    drawWatermark(ctx, w, h, d, titleImg)
    return photo
  }
  const B = Math.round(Math.max(56, Math.min(w * 0.075, h * 0.16)))
  const out = document.createElement('canvas')
  out.width = w; out.height = h + B
  const ctx = out.getContext('2d')!
  ctx.drawImage(photo, 0, 0)
  drawBar(ctx, w, h, B, d, titleImg)
  return out
}

/** Loads an image (EXIF rotation applied) onto a canvas, scaled to maxSide. */
export async function toCanvas(file: Blob, maxSide = MAX_SIDE) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height))
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w; canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#ffffff' // a transparent PNG becomes white, not black, as a JPEG
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(bmp, 0, 0, w, h)
  bmp.close()
  return { canvas, ctx, w, h }
}

/** A watermarked JPEG of the image. Anything that is not an image comes back unchanged. */
export async function watermark(file: Blob, name: string, design: WatermarkDesign): Promise<File> {
  if (!file.type.startsWith('image/')) return file instanceof File ? file : new File([file], name, { type: file.type })
  const { canvas: photo } = await toCanvas(file)
  await document.fonts?.ready
  const canvas = renderWatermarked(photo, design, await loadTitleImage(design))
  const blob = await new Promise<Blob>((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error('Could not watermark this photo'))), 'image/jpeg', 0.9))
  return new File([blob], name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' })
}

const BUCKET = 'event-banners'
const stamp = () => `${Date.now()}-${crypto.randomUUID().slice(0, 6)}`
const ext = (name: string) => name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg'

async function put(path: string, file: Blob) {
  const { error } = await supabase.storage.from(BUCKET).upload(path, file, { upsert: false, contentType: file.type || 'image/jpeg' })
  if (error) throw new Error(error.message)
  return path
}

/** Uploads a gallery photo: the clean original (kept for re-designs) and the watermarked copy that is shown. */
export async function uploadGalleryPhoto(eventId: string, file: File, design: WatermarkDesign) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('Only JPG, PNG or WebP photos are allowed')
  if (file.size > 25 * 1024 * 1024) throw new Error('Photo must be smaller than 25 MB')
  const id = stamp()
  const original = await put(`gallery/${eventId}/${ORIGINALS_FOLDER}/${id}.${ext(file.name)}`, file)
  const shown = await put(`gallery/${eventId}/${WATERMARK_FOLDER}/${id}.jpg`, await watermark(file, file.name, design))
  return { url: publicUrl(BUCKET, shown), original }
}

/** Uploads a picture to use as the watermark title (kept as-is, transparency included). */
export async function uploadTitleImage(file: File) {
  if (!['image/png', 'image/webp'].includes(file.type)) throw new Error('Use a PNG or WebP with a transparent background')
  if (file.size > 5 * 1024 * 1024) throw new Error('Title picture must be smaller than 5 MB')
  return publicUrl(BUCKET, await put(`banners/titles/${stamp()}.${ext(file.name)}`, file))
}

/** Uploads a banner the same way; the original's path is kept in the event's design. */
export async function uploadBanner(file: File, design: WatermarkDesign) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('Only JPG, PNG or WebP images are allowed')
  if (file.size > 25 * 1024 * 1024) throw new Error('Image must be smaller than 25 MB')
  const id = stamp()
  const original = await put(`banners/${ORIGINALS_FOLDER}/${id}.${ext(file.name)}`, file)
  const shown = await put(`banners/${WATERMARK_FOLDER}/${id}.jpg`, await watermark(file, file.name, design))
  return { url: publicUrl(BUCKET, shown), original }
}

const pathOf = (url: string) => decodeURIComponent(url.split(`/object/public/${BUCKET}/`)[1]?.split('?')[0] ?? '')

/**
 * Deletes files from the photo bucket. Best effort: a file that cannot be deleted
 * (no permission yet, already gone) is left alone and never blocks the caller.
 */
export async function removeFiles(paths: (string | null | undefined)[]) {
  const list = [...new Set(paths.filter((p): p is string => !!p))]
  for (let i = 0; i < list.length; i += 100) await supabase.storage.from(BUCKET).remove(list.slice(i, i + 100)).catch(() => undefined)
}

/** The storage paths behind a shown image URL that are safe to delete (only our own watermarked copies). */
export const shownPath = (url: string | null | undefined) => (url && isWatermarked(url) ? pathOf(url) : null)

/** Deletes the watermarked copies in an event's gallery folder that no photo uses any more. */
async function sweepGallery(eventId: string) {
  const dir = `gallery/${eventId}/${WATERMARK_FOLDER}`
  const used = new Set(((await supabase.from('event_photos').select('url').eq('event_id', eventId)).data ?? []).map((p) => pathOf(p.url as string)))
  const stale: string[] = []
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabase.storage.from(BUCKET).list(dir, { limit: 1000, offset })
    if (error || !data?.length) break
    // Skip anything from the last 15 minutes: a photo being uploaded right now has its file before its row.
    const recent = Date.now() - 15 * 60 * 1000
    for (const f of data) if (f.id && !used.has(`${dir}/${f.name}`) && Date.parse(f.created_at ?? '') < recent) stale.push(`${dir}/${f.name}`)
    if (data.length < 1000) break
  }
  await removeFiles(stale)
  return stale.length
}

/** Finds the clean original of a shown image: its recorded path, or the older layout (same name, one folder up). */
export async function findOriginal(url: string, known?: string): Promise<{ path: string; blob: Blob }> {
  const tryPath = async (p: string) => { const r = await fetch(publicUrl(BUCKET, p), { cache: 'no-store' }); return r.ok ? { path: p, blob: await r.blob() } : null }
  if (known) { const hit = await tryPath(known); if (hit) return hit }
  const p = pathOf(url)
  if (!isWatermarked(url)) { const hit = await tryPath(p); if (hit) return hit; throw new Error('Original not found') }
  const dir = p.slice(0, p.indexOf(`/${WATERMARK_FOLDER}/`))
  const base = p.slice(p.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '').replace(/-n$/, '')
  for (const e of ['jpg', 'jpeg', 'JPG', 'JPEG', 'png', 'webp']) { const hit = await tryPath(`${dir}/${base}.${e}`); if (hit) return hit }
  throw new Error('Original not found')
}

/** Re-applies an event's design to its banner and every gallery photo, from the clean originals. */
export async function reapplyWatermark(ev: { id: string; banner_url: string | null }, design: WatermarkDesign, onProgress: (done: number, total: number) => void) {
  const photos = (await supabase.from('event_photos').select('id,url').eq('event_id', ev.id)).data ?? []
  const originals = new Map(((await supabase.from('event_photo_originals').select('photo_id,path').eq('event_id', ev.id)).data ?? []).map((o) => [o.photo_id as string, o.path as string]))
  const total = photos.length + (ev.banner_url ? 1 : 0)
  const failed: string[] = []
  let done = 0
  for (const p of photos) {
    try {
      const o = await findOriginal(p.url, originals.get(p.id))
      const shown = await put(`gallery/${ev.id}/${WATERMARK_FOLDER}/${stamp()}.jpg`, await watermark(o.blob, o.path, design))
      const r = await supabase.from('event_photos').update({ url: publicUrl(BUCKET, shown) }).eq('id', p.id).select('id')
      if (r.error || !r.data?.length) throw new Error(r.error?.message ?? 'Not saved')
      if (!originals.has(p.id)) await supabase.from('event_photo_originals').upsert({ photo_id: p.id, event_id: ev.id, path: o.path })
      const old = shownPath(p.url as string)
      if (old && old !== o.path) await removeFiles([old]) // the copy this one replaces
    } catch (e) { failed.push(e instanceof Error ? e.message : String(e)) }
    onProgress(++done, total)
  }
  if (!failed.length) await sweepGallery(ev.id).catch(() => 0) // copies left over from earlier runs
  if (ev.banner_url) {
    try {
      const o = await findOriginal(ev.banner_url, design.banner_original)
      const shown = await put(`banners/${WATERMARK_FOLDER}/${stamp()}.jpg`, await watermark(o.blob, o.path, design))
      const r = await supabase.from('events').update({ banner_url: publicUrl(BUCKET, shown), watermark: { ...design, banner_original: o.path } }).eq('id', ev.id).select('id')
      if (r.error || !r.data?.length) throw new Error(r.error?.message ?? 'Not saved')
      const old = shownPath(ev.banner_url)
      if (old && old !== o.path) await removeFiles([old])
    } catch (e) { failed.push(`Banner: ${e instanceof Error ? e.message : String(e)}`) }
    onProgress(++done, total)
  }
  return { total, failed }
}
