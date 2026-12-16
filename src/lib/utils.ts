import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

const lkr = new Intl.NumberFormat('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export function money(v: number | string | null | undefined) {
  const n = Number(v ?? 0)
  return `Rs. ${lkr.format(Number.isFinite(n) ? n : 0)}`
}
export function moneyShort(v: number) {
  const a = Math.abs(v)
  if (a >= 1_000_000) return `Rs. ${(v / 1_000_000).toFixed(1)}M`
  if (a >= 1_000) return `Rs. ${(v / 1_000).toFixed(0)}k`
  return `Rs. ${v.toFixed(0)}`
}

export function fmtDate(v: string | Date | null | undefined) {
  if (!v) return '—'
  const d = typeof v === 'string' ? new Date(v.length === 10 ? v + 'T00:00:00' : v) : v
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
}
/** "15:00:00" → "3:00 PM"; two times → "3:00 PM – 5:00 PM". Empty when no time is set. */
export function fmtTime(t: string | null | undefined) {
  if (!t) return ''
  const [h = 0, m = 0] = t.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}
export function fmtTimeRange(start: string | null | undefined, end: string | null | undefined) {
  return start && end ? `${fmtTime(start)} – ${fmtTime(end)}` : fmtTime(start)
}

export function fmtDateTime(v: string | null | undefined) {
  if (!v) return '—'
  return new Date(v).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}
export function isoDate(d: Date) {
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000)
  return z.toISOString().slice(0, 10)
}
export function today() { return isoDate(new Date()) }

/** Sri Lankan financial year runs April–March by default. */
export function financialYear(date = new Date(), startMonth = 4) {
  const y = date.getMonth() + 1 >= startMonth ? date.getFullYear() : date.getFullYear() - 1
  const from = new Date(y, startMonth - 1, 1)
  const to = new Date(y + 1, startMonth - 1, 0)
  return { label: `FY ${y}/${String(y + 1).slice(2)}`, from: isoDate(from), to: isoDate(to) }
}

export function initials(name?: string | null) {
  return (name ?? '?').split(/\s+/).filter(Boolean).slice(0, 2).map((s) => s[0]!.toUpperCase()).join('')
}

export function titleCase(s?: string | null) {
  return (s ?? '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

export function errMsg(e: unknown) {
  return e instanceof Error ? e.message : String(e)
}
