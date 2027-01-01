/* Emailing payment receipts to buyers, through api/send-receipt.js on the live site. */
import { useState } from 'react'
import { Mail } from 'lucide-react'
import { toast } from 'sonner'
import { Button, Dialog, Field, Input } from '@/components/ui'
import { useAction } from '@/lib/hooks'
import { supabase } from '@/lib/supabase'

type Result = { sent?: true; already?: true; email?: string; code?: string; error?: string }

async function request(orderId: string, opts: { resend?: boolean; email?: string } = {}): Promise<Result> {
  const { data } = await supabase.auth.getSession()
  const none: Result = { code: 'not_set_up', error: 'Receipt emails are not available here. Use the live site once they are set up.' }
  const res = await fetch('/api/send-receipt', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${data.session?.access_token ?? ''}` },
    body: JSON.stringify({ order_id: orderId, ...opts }) })
  // a local copy of the site has no mail sender: it answers with a page or "not found"
  if (!res.headers.get('content-type')?.includes('application/json')) return res.status >= 500 ? { error: 'The mail sender did not answer. Try again later.' } : none
  return await res.json() as Result
}

/** After a payment is recorded: email the receipt, and say how it went. Stays quiet until emails are set up. */
export async function autoEmailReceipt(orderId: string, onSent?: () => void) {
  let r: Result
  try { r = await request(orderId) } catch { r = { error: 'No connection to the mail sender.' } }
  if (r.sent) { toast.success(`Receipt emailed to ${r.email}`); onSent?.() }
  else if (r.error && r.code !== 'not_set_up') toast.warning(`The payment is saved, but the receipt was not emailed. ${r.error}`, { duration: 12_000 })
}

/** Send or re-send a receipt; a wrong address on a staff sale can be corrected here. */
export function EmailReceiptDialog({ order, onClose, inval }: { order: { id: string; order_no: string; customer_name: string; customer_email: string; channel?: string }; onClose: () => void; inval: unknown[][] }) {
  const [email, setEmail] = useState(order.customer_email)
  const fixed = order.channel === 'online'
  const send = useAction(async () => {
    const r = await request(order.id, { resend: true, email: email.trim() })
    if (!r.sent) throw new Error(r.error ?? 'The email could not be sent. Try again later.')
    return r.email!
  }, { invalidate: inval, onDone: (to) => { toast.success(`Receipt emailed to ${to}`); onClose() } })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Email receipt" description={`The receipt for ${order.order_no} goes to ${order.customer_name} as a PDF.`}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button form="email-receipt" loading={send.isPending}><Mail />Send receipt</Button></>}>
      <form id="email-receipt" onSubmit={(e) => { e.preventDefault(); send.mutate() }}>
        <Field label="Send to" required hint={fixed ? 'The address the customer ordered with.' : 'Check the spelling. If you correct it, the order is updated too.'}>
          <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} readOnly={fixed} required />
        </Field>
      </form>
    </Dialog>
  )
}
