/* System settings > Payment emails: who is copied, automatic sending and the wording. */
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Plus, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button, Card, CardBody, CardHeader, Checkbox, Field, Input, Notice, Select, Textarea } from '@/components/ui'
import { useMailSender } from '@/components/receiptEmail'
import { useAuth } from '@/lib/auth'
import { useAction } from '@/lib/hooks'
import { copyTo, emailText } from '@/lib/receiptDoc.js'
import { rpc, supabase, unwrap } from '@/lib/supabase'

export function EmailSettings({ cc, email }: { cc: unknown; email: unknown }) {
  const { can, staff, multiProperty } = useAuth()
  const editable = multiProperty && (can('system_settings', 'edit') || staff?.role_key === 'admin')
  const ready = useMailSender()
  const [people, setPeople] = useState(() => copyTo(cc, ''))
  const [auto, setAuto] = useState((email as { auto?: boolean } | null)?.auto !== false)
  const [text, setText] = useState(() => emailText(email))
  const [other, setOther] = useState('')
  const list = useQuery({ enabled: editable, queryKey: ['staff-emails'], queryFn: async () => unwrap(await supabase.from('users').select('full_name, email').eq('status', 'active').order('full_name')) as { full_name: string; email: string }[] })
  const nameOf = (a: string) => list.data?.find((u) => u.email.toLowerCase() === a)?.full_name
  const save = useAction(() => rpc('update_email_settings', { p_cc: people.join(', '), p_auto: auto, p_intro: text.intro, p_closing: text.closing, p_sign_off: text.sign_off }),
    { success: 'Email settings saved', invalidate: [['settings']] })
  function add(raw: string) {
    const found = copyTo(raw, '')
    if (!found.length) { toast.error('Enter a valid email address'); return }
    setPeople((p) => [...new Set([...p, ...found])]); setOther('')
  }
  const wording = (k: keyof typeof text) => ({ value: text[k], placeholder: emailText(null)[k], onChange: (e: { target: { value: string } }) => setText({ ...text, [k]: e.target.value }) })
  return (
    <Card className="lg:col-span-2"><CardHeader title="Payment emails" description="The email that sends a buyer their paid invoice, from Open in Outlook or automatically" />
      <CardBody><form onSubmit={(e) => { e.preventDefault(); if (other.trim()) { toast.error('Press Add to include the address you typed, or clear it'); return } save.mutate() }}>
        <fieldset disabled={!editable} className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-4">
            <Field label="Copy (CC) these people on every email" hint="Buyers can see these addresses.">
              {people.length ? <ul className="divide-y divide-stone-100 rounded-2xl border border-stone-200">
                {people.map((a) => <li key={a} className="flex items-center justify-between gap-3 px-3.5 py-2">
                  <div className="min-w-0 text-sm">{nameOf(a) && <p className="font-medium">{nameOf(a)}</p>}<p className="break-all text-stone-500">{a}</p></div>
                  {editable && <Button type="button" size="sm" variant="ghost" aria-label={`Stop copying ${a}`} onClick={() => setPeople(people.filter((x) => x !== a))}><X /></Button>}
                </li>)}
              </ul> : <p className="rounded-2xl border border-dashed border-stone-300 px-3.5 py-3 text-sm text-stone-500">Nobody is copied.</p>}
            </Field>
            {editable && <>
              <Field label="Add a staff member"><Select aria-label="Add a staff member" value="" onChange={(e) => e.target.value && add(e.target.value)}>
                <option value="">Choose a person…</option>
                {(list.data ?? []).filter((u) => !people.includes(u.email.toLowerCase())).map((u) => <option key={u.email} value={u.email}>{u.full_name} ({u.email})</option>)}
              </Select></Field>
              <Field label="Or add another address"><div className="flex gap-2"><Input aria-label="Another email address" value={other} onChange={(e) => setOther(e.target.value)} placeholder="name@example.com"
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(other) } }} /><Button type="button" variant="outline" onClick={() => add(other)}><Plus />Add</Button></div></Field>
            </>}
            <div className="space-y-2"><Checkbox checked={auto} onChange={(e) => setAuto(e.target.checked)} label="Email the invoice automatically when a payment is recorded" />
              {!ready && <Notice>Automatic emails are not connected to a mailbox yet, so nothing is sent by itself. Use Open in Outlook until then.</Notice>}</div>
          </div>
          <div className="space-y-4">
            <Field label="Opening message" hint="Comes after “Dear (buyer's name),”. The invoice number, item and amount are added below it."><Textarea rows={3} maxLength={500} {...wording('intro')} /></Field>
            <Field label="Closing message"><Textarea rows={3} maxLength={500} {...wording('closing')} /></Field>
            <Field label="Signed by"><Input maxLength={100} {...wording('sign_off')} /></Field>
            {editable && <p className="text-xs text-stone-500">Clear a box and save to go back to the standard wording.</p>}
          </div>
          {editable && <div className="lg:col-span-2"><Button loading={save.isPending}>Save</Button></div>}
        </fieldset>
      </form></CardBody>
    </Card>
  )
}
