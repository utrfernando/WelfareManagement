/**
 * An event's own sign-up form (events.rsvp_form, migration 0037): extra questions,
 * whether guests are asked, its heading and an optional closing time.
 * The database (rsvp_event) checks the answers; this is the shape both sides share.
 */
export type RsvpQuestion = {
  key: string
  label: string
  type: 'text' | 'date' | 'choice'
  options?: string[]
  required?: boolean
  hint?: string
}
export type RsvpForm = {
  title?: string
  intro?: string
  guests?: boolean
  closes_at?: string | null
  questions?: RsvpQuestion[]
}

/** A stable answer key from a question's label ("Date you joined Uga" -> "date_you_joined_uga"). */
export const questionKey = (label: string, taken: string[] = []) => {
  const base = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'question'
  let k = base, i = 2
  while (taken.includes(k)) k = `${base}_${i++}`
  return k
}

/** Shows an answer for people: dates as "4 Jan 2026", anything else as typed. */
export const showAnswer = (q: RsvpQuestion, v: unknown) => {
  if (v == null || v === '') return ''
  const s = String(v)
  if (q.type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(s)) return new Date(s + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  return s
}
