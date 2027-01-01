/* Sending a buyer proof of payment: the paid invoice in the person's own Outlook on the web, or
   automatically through api/send-receipt.js on the live site once its mailbox is set up. */
import { useState } from 'react'
import { Mail } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Button, Dialog, Field, Input } from '@/components/ui'
import { useAction } from '@/lib/hooks'
import { copyTo } from '@/lib/receiptDoc.js'
import { loadDocOrder, printInvoice, verifiedPayment } from '@/lib/salesDocs'
import { supabase } from '@/lib/supabase'
import { fmtDate, money } from '@/lib/utils'

/** Downloads the paid invoice (issuing its number if it has none yet) and opens a ready-written email
    to the buyer in Outlook on the web. A web page cannot attach the file itself. */
export async function openInOutlook(orderId: string, opts: { org: string; seller?: string | null; cc?: unknown }) {
  // the tab must open straight from the click, or the browser blocks it as a pop-up
  const tab = window.open('about:blank', '_blank')
  if (!tab) throw new Error('Your browser blocked the Outlook tab. Allow pop-ups for this site, then try again.')
  tab.opener = null
  try { await composeInvoice(tab, orderId, opts) } catch (e) { tab.close(); throw e }
}
async function composeInvoice(tab: Window, orderId: string, opts: { org: string; seller?: string | null; cc?: unknown }) {
  const o = await loadDocOrder(orderId)
  const p = verifiedPayment(o)
  if (!p) throw new Error('No payment has been recorded for this order yet')
  const invoiceNo = await printInvoice(o, opts.org, opts.seller)
  const items = o.order_items.map((i) => `${[i.product_name, i.size && `Size ${i.size}`, i.colour].filter(Boolean).join(' · ')} x ${i.qty}`).join(', ')
  const body = [`Dear ${o.customer_name},`, '', 'Thank you for your purchase. We have received your payment, and your paid invoice is attached.', '',
    `Invoice no: ${invoiceNo}`, `Receipt no: ${p.receipt_no}`, `Order no: ${o.order_no}`, `Date paid: ${fmtDate(p.collected_at ?? p.verified_at)}`, `Item: ${items}`, `Amount received: ${money(p.amount)}`, '',
    'Please keep this invoice for your records.', '', 'Thank you for supporting staff welfare.', '', 'Welfare Society of Uga Resorts'].join('\r\n')
  const cc = copyTo(opts.cc, o.customer_email)
  const fields = { to: o.customer_email, cc: cc.join(','), subject: `Invoice ${invoiceNo} (paid) | Order ${o.order_no}`, body }
  tab.location.href = 'https://outlook.office.com/mail/deeplink/compose?' + Object.entries(fields).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')
  // Outlook on the web does not always fill in CC from a link, so the addresses are one click away
  toast.success(`Attach invoice-${invoiceNo}.pdf from your Downloads folder, then press Send.${cc.length ? ' If CC is empty in Outlook, copy the addresses here.' : ''}`, { duration: 60_000,
    ...(cc.length ? { action: { label: 'Copy CC', onClick: () => void navigator.clipboard.writeText(cc.join('; ')).then(() => toast.success('CC addresses copied'), () => toast.error(`Copy these: ${cc.join('; ')}`)) } } : {}) })
}

/** True once the live site's own mail sender is set up. */
export function useMailSender() {
  return useQuery({ queryKey: ['mail-sender'], staleTime: Infinity, retry: false, queryFn: async () => {
    try { const r = await fetch('/api/send-receipt'); return r.ok && ((await r.json()) as { ready?: boolean }).ready === true } catch { return false }
  } }).data ?? false
}

type Result = { sent?: true; already?: true; email?: string; code?: string; error?: string }

async function request(orderId: string, opts: { resend?: boolean; email?: string } = {}): Promise<Result> {
  const { data } = await supabase.auth.getSession()
  const none: Result = { code: 'not_set_up', error: 'Invoice emails are not available here. Use the live site once they are set up.' }
  const res = await fetch('/api/send-receipt', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${data.session?.access_token ?? ''}` },
    body: JSON.stringify({ order_id: orderId, ...opts }) })
  // a local copy of the site has no mail sender: it answers with a page or "not found"
  if (!res.headers.get('content-type')?.includes('application/json')) return res.status >= 500 ? { error: 'The mail sender did not answer. Try again later.' } : none
  return await res.json() as Result
}

/** After a payment is recorded: email the paid invoice, and say how it went. Stays quiet until emails are set up. */
export async function autoEmailReceipt(orderId: string, onSent?: () => void) {
  let r: Result
  try { r = await request(orderId) } catch { r = { error: 'No connection to the mail sender.' } }
  if (r.sent) { toast.success(`Invoice emailed to ${r.email}`); onSent?.() }
  else if (r.error && r.code !== 'not_set_up') toast.warning(`The payment is saved, but the invoice was not emailed. ${r.error}`, { duration: 12_000 })
}

/** Send or re-send a paid invoice; a wrong address on a staff sale can be corrected here. */
export function EmailReceiptDialog({ order, onClose, inval }: { order: { id: string; order_no: string; customer_name: string; customer_email: string; channel?: string }; onClose: () => void; inval: unknown[][] }) {
  const [email, setEmail] = useState(order.customer_email)
  const fixed = order.channel === 'online'
  const send = useAction(async () => {
    const r = await request(order.id, { resend: true, email: email.trim() })
    if (!r.sent) throw new Error(r.error ?? 'The email could not be sent. Try again later.')
    return r.email!
  }, { invalidate: inval, onDone: (to) => { toast.success(`Invoice emailed to ${to}`); onClose() } })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Email invoice" description={`The paid invoice for ${order.order_no} goes to ${order.customer_name} as a PDF.`}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button form="email-receipt" loading={send.isPending}><Mail />Send invoice</Button></>}>
      <form id="email-receipt" onSubmit={(e) => { e.preventDefault(); send.mutate() }}>
        <Field label="Send to" required hint={fixed ? 'The address the customer ordered with.' : 'Check the spelling. If you correct it, the order is updated too.'}>
          <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} readOnly={fixed} required />
        </Field>
      </form>
    </Dialog>
  )
}
