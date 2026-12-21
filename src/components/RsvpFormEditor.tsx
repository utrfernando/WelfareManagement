import { Plus, Trash2 } from 'lucide-react'
import { Button, Checkbox, Field, Input, Select } from '@/components/ui'
import { questionKey, type RsvpForm, type RsvpQuestion } from '@/lib/rsvpForm'

/** "2027-01-03T17:00:00+05:30" <-> the value of a datetime-local box (the viewer's own time). */
const toLocalInput = (iso?: string | null) => {
  if (!iso) return ''
  const d = new Date(iso)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : null)

/** Sets up an event's website sign-up form: heading, guests, closing time and its own questions. */
export function RsvpFormEditor({ value, onChange }: { value: RsvpForm; onChange: (f: RsvpForm) => void }) {
  const qs = value.questions ?? []
  const set = (patch: Partial<RsvpForm>) => onChange({ ...value, ...patch })
  const setQ = (i: number, patch: Partial<RsvpQuestion>) => set({ questions: qs.map((q, j) => (j === i ? { ...q, ...patch } : q)) })
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Form heading" hint="Default: I'm coming"><Input value={value.title ?? ''} maxLength={60} onChange={(e) => set({ title: e.target.value || undefined })} /></Field>
        <Field label="Close sign-ups at" hint="Optional. Sign-ups stop by themselves."><Input type="datetime-local" value={toLocalInput(value.closes_at)} onChange={(e) => set({ closes_at: fromLocalInput(e.target.value) })} /></Field>
      </div>
      <Field label="Short note under the heading" hint="Optional"><Input value={value.intro ?? ''} maxLength={200} onChange={(e) => set({ intro: e.target.value || undefined })} /></Field>
      <Checkbox label="Ask how many guests they bring" checked={value.guests !== false} onChange={(e) => set({ guests: e.currentTarget.checked ? undefined : false })} />
      <div className="space-y-2">
        <p className="text-sm font-semibold text-stone-700">Extra questions</p>
        {qs.map((q, i) => (
          <div key={q.key} className="grid gap-2 rounded-xl border border-stone-200 p-3 sm:grid-cols-[1fr_120px_auto]">
            <Input value={q.label} placeholder="Question, e.g. Date you joined Uga" maxLength={60} onChange={(e) => setQ(i, { label: e.target.value })} />
            <Select value={q.type} onChange={(e) => setQ(i, { type: e.target.value as RsvpQuestion['type'] })}>
              <option value="text">Text</option><option value="date">Date</option><option value="choice">Choice</option>
            </Select>
            <div className="flex items-center gap-3">
              <Checkbox label="Required" checked={!!q.required} onChange={(e) => setQ(i, { required: e.currentTarget.checked || undefined })} />
              <Button type="button" size="icon" variant="ghost" aria-label={`Remove ${q.label || 'question'}`} onClick={() => set({ questions: qs.filter((_, j) => j !== i) })}><Trash2 /></Button>
            </div>
            {q.type === 'choice' && <Input className="sm:col-span-3" placeholder="Choices, separated by commas: Female, Male" value={(q.options ?? []).join(', ')}
              onChange={(e) => setQ(i, { options: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })} />}
            <Input className="sm:col-span-3" placeholder="Hint under the question (optional)" maxLength={120} value={q.hint ?? ''} onChange={(e) => setQ(i, { hint: e.target.value || undefined })} />
          </div>
        ))}
        <Button type="button" size="sm" variant="outline" onClick={() => set({ questions: [...qs, { key: questionKey('question', qs.map((x) => x.key)), label: '', type: 'text' }] })}><Plus />Add a question</Button>
      </div>
    </div>
  )
}

/** The form as saved: empty settings become null, blank questions are dropped, each question keeps a stable key. */
export function cleanRsvpForm(f: RsvpForm): RsvpForm | null {
  const taken: string[] = []
  const questions = (f.questions ?? []).filter((q) => q.label.trim()).map((q) => {
    const key = q.key && !q.key.startsWith('question') ? q.key : questionKey(q.label, taken)
    taken.push(key)
    return { ...q, key, label: q.label.trim(), ...(q.type === 'choice' ? { options: q.options ?? [] } : { options: undefined }) }
  })
  const out: RsvpForm = { ...f, questions: questions.length ? questions : undefined }
  for (const k of Object.keys(out) as (keyof RsvpForm)[]) if (out[k] == null || out[k] === '') delete out[k]
  return Object.keys(out).length ? out : null
}
