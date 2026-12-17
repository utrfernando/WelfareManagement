// "Add to calendar" for public events. Times are Sri Lanka time (UTC+05:30, no daylight saving).

export type CalEvent = { name: string; slug: string; description?: string | null; venue?: string | null
  start_date: string; end_date: string; start_time?: string | null; end_time?: string | null }

const pad = (n: number) => String(n).padStart(2, '0')

/** yyyy-mm-dd + hh:mm(:ss) in Colombo → UTC as yyyymmddThhmmssZ */
function utcStamp(date: string, time: string) {
  const [y, m, d] = date.split('-').map(Number)
  const [hh, mm] = time.split(':').map(Number)
  const t = new Date(Date.UTC(y!, m! - 1, d!, hh!, mm!) - 330 * 60_000)
  return `${t.getUTCFullYear()}${pad(t.getUTCMonth() + 1)}${pad(t.getUTCDate())}T${pad(t.getUTCHours())}${pad(t.getUTCMinutes())}00Z`
}
const dayStamp = (date: string, addDays = 0) => {
  const t = new Date(date + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + addDays)
  return `${t.getUTCFullYear()}${pad(t.getUTCMonth() + 1)}${pad(t.getUTCDate())}`
}

function range(e: CalEvent): [string, string, boolean] {
  if (e.start_time) {
    const end = e.end_time ? utcStamp(e.end_date, e.end_time) : utcStamp(e.start_date, e.start_time.replace(/^(\d+)/, (h) => pad(Math.min(23, Number(h) + 2))))
    return [utcStamp(e.start_date, e.start_time), end, false]
  }
  return [dayStamp(e.start_date), dayStamp(e.end_date, 1), true] // all-day: end is exclusive
}

export function eventUrl(e: Pick<CalEvent, 'slug'>) {
  return `${window.location.origin}/events/${e.slug}`
}

export function googleCalendarUrl(e: CalEvent) {
  const [s, en] = range(e)
  const p = new URLSearchParams({ action: 'TEMPLATE', text: e.name, dates: `${s}/${en}`, details: `${e.description ?? ''}\n\n${eventUrl(e)}`.trim(), location: e.venue ?? '', ctz: 'Asia/Colombo' })
  return `https://calendar.google.com/calendar/render?${p}`
}

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')

/** Downloads an .ics file that opens in Outlook, Apple Calendar and most phones. */
export function downloadIcs(e: CalEvent) {
  const [s, en, allDay] = range(e)
  const now = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//UGA Arena//Events//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT', `UID:${e.slug}@uga-arena`, `DTSTAMP:${now}`,
    allDay ? `DTSTART;VALUE=DATE:${s}` : `DTSTART:${s}`, allDay ? `DTEND;VALUE=DATE:${en}` : `DTEND:${en}`,
    `SUMMARY:${esc(e.name)}`, e.venue ? `LOCATION:${esc(e.venue)}` : '', `DESCRIPTION:${esc(`${e.description ?? ''}\n\n${eventUrl(e)}`.trim())}`, `URL:${eventUrl(e)}`,
    'BEGIN:VALARM', 'TRIGGER:-P1D', 'ACTION:DISPLAY', `DESCRIPTION:${esc(e.name)} is tomorrow`, 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ].filter(Boolean)
  const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `${e.slug}.ics`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

export function whatsappShareUrl(e: CalEvent & { start_time?: string | null }) {
  return `https://wa.me/?text=${encodeURIComponent(`${e.name}: ${eventUrl(e)}`)}`
}
