/** "13.42" or "2:15.30" → seconds; '' → null; anything else → undefined (not a time). */
export function parseTime(text: string): number | null | undefined {
  const t = text.trim()
  if (!t) return null
  const m = /^(?:(\d{1,2}):([0-5]?\d(?:\.\d{1,2})?)|(\d{1,4}(?:\.\d{1,2})?))$/.exec(t)
  if (!m) return undefined
  const s = m[3] != null ? Number(m[3]) : Number(m[1]) * 60 + Number(m[2])
  return s > 0 ? Math.round(s * 100) / 100 : undefined
}

export function showTime(seconds: number | string | null | undefined): string {
  if (seconds == null) return ''
  const hundredths = Math.round(Number(seconds) * 100)
  const min = Math.floor(hundredths / 6000), rest = ((hundredths % 6000) / 100).toFixed(2)
  return min ? `${min}:${rest.padStart(5, '0')}` : rest
}
