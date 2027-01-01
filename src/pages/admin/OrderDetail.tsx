import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Banknote, FileText, HandCoins, Mail, Pencil, Paperclip, Printer, Send, Undo2 } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/lib/auth'
import { rpc, signedUrl, supabase, unwrap } from '@/lib/supabase'
import { useAction, useOrgName, useSettings } from '@/lib/hooks'
import { loadDocOrder, printInvoice, printReceipt } from '@/lib/salesDocs'
import { BuyerEmailDialog, type BuyerOrder } from '@/components/buyerEmail'
import { SponsorCard, SponsorDialog, useSponsorShares } from '@/components/orderSponsor'
import { autoEmailReceipt, EmailReceiptDialog, openInOutlook, useMailSender } from '@/components/receiptEmail'
import { Badge, Button, Card, CardBody, CardHeader, DescList, Dialog, EmptyState, Field, Input, LoadingBlock, Notice, PageHeader, Select, StatusBadge, Textarea, useConfirm } from '@/components/ui'
import { errMsg, fmtDateTime, money, titleCase } from '@/lib/utils'

const NEXT: Record<string, string[]> = { pending: ['confirmed'], confirmed: ['processing', 'ready_for_collection', 'delivered'], processing: ['ready_for_collection', 'delivered'], ready_for_collection: ['delivered'] }

export default function OrderDetail() {
  const { id } = useParams()
  const { can } = useAuth()
  const org = useOrgName()
  const settings = useSettings().data
  const seller = (settings?.counter_seller_name as string | undefined) ?? null
  const sender = useMailSender()
  const confirm = useConfirm()
  const key = ['order', id]
  const q = useQuery({ queryKey: key, queryFn: async () => unwrap(await supabase.from('orders').select('*, order_items(*), order_status_history(*), payments(*), order_refunds(*), customers(customer_no, welfare_member_id)').eq('id', id!).maybeSingle()) })
  const [cash, setCash] = useState(false)
  const [refund, setRefund] = useState(false)
  const [emailing, setEmailing] = useState(false)
  const [split, setSplit] = useState(false)
  const [editEmail, setEditEmail] = useState(false)
  const shares = useSponsorShares()
  const share = shares.data?.find((s) => s.order_id === id)
  const inval = [key, ['sponsor-shares'], ['staff-sales'], ['staff-sales-profit'], ['orders'], ['dashboard-stats'], ['payments']]
  const status = useAction((a: { s: string; note: string }) => rpc('update_order_status', { p_order: id, p_status: a.s, p_note: a.note || null }), { success: 'Order updated', invalidate: inval })
  if (q.isLoading) return <LoadingBlock rows={6} />
  const o = q.data
  if (!o) return <EmptyState title="Order not found" />
  const verified = (o.payments as { status: string; receipt_no: string; method: string; amount: number; verified_at: string }[]).find((p) => p.status === 'verified')

  const mayEmail = !!verified && o.status !== 'cancelled' && o.payment_status === 'paid' && (can('payments', 'create') || can('payments', 'approve'))

  async function move(s: string) {
    const r = await confirm({ title: s === 'cancelled' ? `Cancel ${o!.order_no}?` : `Mark ${o!.order_no} as ${titleCase(s)}?`, withRemarks: true, destructive: s === 'cancelled',
      description: s === 'cancelled' ? 'Reserved stock is released. Any verified payment must then be refunded.' : s === 'delivered' ? 'Stock will be deducted and cost of goods recorded.' : undefined,
      confirmLabel: s === 'cancelled' ? 'Cancel order' : 'Update' })
    if (r) status.mutate({ s, note: r.remarks })
  }
  async function printDoc(kind: 'receipt' | 'invoice') {
    try {
      const d = await loadDocOrder(o!.id)
      if (kind === 'receipt') await printReceipt(d, org, seller)
      else { const n = await printInvoice(d, org, seller); if (!o!.invoice_no) { toast.success(`Invoice ${n} issued`); void q.refetch() } }
    } catch (e) { toast.error(errMsg(e)) }
  }
  return (
    <div>
      <PageHeader title={o.order_no}
        description={<span className="flex flex-wrap items-center gap-2"><StatusBadge status={o.status} /><StatusBadge status={o.payment_status} /><span>Placed {fmtDateTime(o.created_at)}</span></span>}
        actions={<>
          {verified && <Button variant="outline" onClick={() => printDoc('receipt')}><Printer />Receipt</Button>}
          {mayEmail && <Button variant="outline" onClick={() => openInOutlook(o!.id, { org, seller, cc: settings?.receipt_cc, text: settings?.receipt_email }).then(() => q.refetch()).catch((e) => toast.error(errMsg(e)))}><Mail />Open in Outlook</Button>}
          {mayEmail && sender && <Button variant="outline" onClick={() => setEmailing(true)}><Send />Email invoice</Button>}
          {o.status !== 'cancelled' && <Button variant="outline" onClick={() => printDoc('invoice')}><FileText />{o.invoice_no ? 'Invoice' : 'Issue invoice'}</Button>}
          {can('payments', 'create') && o.status !== 'cancelled' && o.payment_status === 'unpaid' && <Button variant="outline" onClick={() => setCash(true)}><Banknote />Record cash payment</Button>}
          {can('payments', 'approve') && shares.isSuccess && !share && o.status !== 'cancelled' && o.payment_status === 'unpaid' && <Button variant="outline" onClick={() => setSplit(true)}><HandCoins />Split with a sponsor</Button>}
          {can('payments', 'approve') && verified && ['paid', 'partially_refunded'].includes(o.payment_status) && <Button variant="outline" onClick={() => setRefund(true)}><Undo2 />Refund</Button>}
          {can('orders', 'edit') && (NEXT[o.status] ?? []).map((s) => <Button key={s} onClick={() => move(s)} disabled={s === 'delivered' && o.payment_status !== 'paid'}>{titleCase(s)}</Button>)}
          {can('orders', 'edit') && !['delivered', 'cancelled'].includes(o.status) && <Button variant="destructive" onClick={() => move('cancelled')}>Cancel</Button>}
        </>} />
      {o.status !== 'delivered' && o.status !== 'cancelled' && o.payment_status !== 'paid' && <div className="mb-4"><Notice tone="warn">Payment must be recorded (cash) or verified (bank transfer) before the order can be delivered.</Notice></div>}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Items" description={o.price_basis === 'member' ? 'Member prices applied (verified member)' : 'Public prices'} />
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left text-xs uppercase text-stone-500"><th className="px-5 py-2">Item</th><th className="px-2">Qty</th><th className="px-2 text-right">Unit</th><th className="px-5 text-right">Total</th></tr></thead>
            <tbody>{(o.order_items as { id: string; product_name: string; size: string | null; colour: string | null; qty: number; unit_price: number; list_price: number; line_total: number }[]).map((i) => (
              <tr key={i.id} className="border-b border-stone-100"><td className="px-5 py-2.5">{i.product_name}<p className="text-xs text-stone-500">{[i.size, i.colour].filter(Boolean).join(' / ')}</p></td><td className="px-2">{i.qty}</td>
                <td className="num px-2 text-right">{money(i.unit_price)}{Number(i.unit_price) < Number(i.list_price) && <p className="text-xs text-stone-400 line-through">{money(i.list_price)}</p>}</td>
                <td className="num px-5 text-right">{money(i.line_total)}</td></tr>))}</tbody>
            <tfoot className="text-sm">
              <tr><td colSpan={3} className="px-5 pt-3 text-right text-stone-500">Gross</td><td className="num px-5 pt-3 text-right">{money(o.gross_total)}</td></tr>
              <tr><td colSpan={3} className="px-5 text-right text-stone-500">{share ? `Sponsored by ${share.sponsor}${Number(o.discount_total) > Number(share.amount) ? ' and discounts' : ''}` : 'Discounts'}</td><td className="num px-5 text-right">−{money(o.discount_total)}</td></tr>
              <tr><td colSpan={3} className="px-5 pb-3 text-right font-semibold">{share ? 'Buyer pays' : 'Total'}</td><td className="num px-5 pb-3 text-right font-semibold">{money(o.total)}</td></tr>
            </tfoot>
          </table>
        </Card>
        <Card><CardHeader title="Customer" action={can('orders', 'edit') && o.channel === 'counter' && o.status !== 'cancelled' && <Button variant="outline" size="sm" onClick={() => setEditEmail(true)}><Pencil />Edit email</Button>} /><CardBody>
          <DescList items={[['Name', o.customer_name], ['Email', o.customer_email], ['Department', o.department], ['Phone', o.customer_phone], ['Customer no', (o.customers as { customer_no: string } | null)?.customer_no],
            ['Sale type', o.channel === 'counter' ? 'Staff sale (office)' : 'Online shop'], ['Payment method', titleCase(o.payment_method)], ['Invoice', o.invoice_no], ['Notes', o.notes]]} />
        </CardBody></Card>
        {share && <SponsorCard share={share} unpaid={o.payment_status === 'unpaid'} inval={[...inval, ['finance']]} />}
        <Card className="lg:col-span-2"><CardHeader title="Payments & refunds" />
          <ul className="divide-y divide-stone-100">
            {(o.payments as { id: string; payment_no: string; method: string; amount: number; status: string; transfer_reference: string | null; slip_path: string | null; receipt_no: string | null; remarks: string | null; created_at: string }[]).map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
                <span className="font-medium">{p.payment_no}</span><Badge>{titleCase(p.method)}</Badge><StatusBadge status={p.status} />
                {p.transfer_reference && <span className="text-xs text-stone-500">Ref {p.transfer_reference}</span>}
                {p.receipt_no && <span className="text-xs text-brand-700">Receipt {p.receipt_no}</span>}
                {p.remarks && <span className="text-xs text-stone-500">“{p.remarks}”</span>}
                {p.slip_path && can('payments') && <Button size="sm" variant="ghost" onClick={async () => { try { window.open(await signedUrl('payment-slips', p.slip_path!), '_blank', 'noopener') } catch (e) { toast.error(errMsg(e)) } }}><Paperclip />Slip</Button>}
                <span className="num ml-auto">{money(p.amount)}</span>
              </li>))}
            {(o.order_refunds as { id: string; amount: number; reason: string; refunded_at: string }[]).map((r) => (
              <li key={r.id} className="flex items-center gap-3 px-5 py-3 text-sm"><Badge tone="purple">Refund</Badge><span>{r.reason}</span><span className="text-xs text-stone-500">{fmtDateTime(r.refunded_at)}</span><span className="num ml-auto text-red-600">−{money(r.amount)}</span></li>))}
            {!(o.payments as unknown[]).length && <li className="px-5 py-6 text-center text-sm text-stone-500">No payment yet</li>}
          </ul>
        </Card>
        <Card><CardHeader title="Timeline" /><CardBody>
          <ol className="space-y-2 border-l-2 border-brand-100 pl-4 text-sm">{[...(o.order_status_history as { id: number; status: string; note: string | null; created_at: string }[])].sort((a, b) => a.created_at.localeCompare(b.created_at)).map((h) => (
            <li key={h.id}><span className="font-medium">{titleCase(h.status)}</span> <span className="text-xs text-stone-500">{fmtDateTime(h.created_at)}</span>{h.note && <p className="text-xs text-stone-600">{h.note}</p>}</li>))}</ol>
        </CardBody></Card>
      </div>
      {cash && <CashDialog order={o as { id: string; total: number; order_no: string }} onClose={() => setCash(false)} inval={inval} onPaid={() => void autoEmailReceipt(o.id, () => void q.refetch())} />}
      {editEmail && <BuyerEmailDialog order={o as BuyerOrder} inval={inval} onClose={() => setEditEmail(false)} />}
      {split && <SponsorDialog order={o as { id: string; order_no: string; customer_name: string; total: number }} onClose={() => setSplit(false)} inval={inval} />}
      {emailing && <EmailReceiptDialog order={o as { id: string; order_no: string; customer_name: string; customer_email: string; channel: string }} onClose={() => setEmailing(false)} inval={[...inval, ['staff-sales']]} />}
      {refund && <RefundDialog order={o as { id: string; total: number; order_no: string }} onClose={() => setRefund(false)} inval={inval} />}
    </div>
  )
}

function CashDialog({ order, onClose, inval, onPaid }: { order: { id: string; total: number; order_no: string }; onClose: () => void; inval: unknown[][]; onPaid: () => void }) {
  const save = useAction((f: Record<string, string>) => rpc<string>('record_cash_payment', { p_order: order.id, p_amount: Number(f.amount), p_collected_at: new Date(f.at!).toISOString(), p_remarks: f.remarks || null }),
    { invalidate: inval, onDone: (r) => { toast.success(`Cash recorded. Receipt ${r}`); onPaid(); onClose() } })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Record cash for ${order.order_no}`} description="You are recorded as the collecting staff member. A receipt number is generated."
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button form="cash-form" loading={save.isPending}><FileText />Record & issue receipt</Button></>}>
      <form id="cash-form" className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>) }}>
        <Field label="Amount collected (Rs.)" required hint={`Must equal the order total ${money(order.total)}`}><Input name="amount" type="number" step="0.01" defaultValue={order.total} required /></Field>
        <Field label="Collected at" required><Input name="at" type="datetime-local" defaultValue={new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)} required /></Field>
        <Field label="Remarks"><Input name="remarks" /></Field>
      </form>
    </Dialog>
  )
}

function RefundDialog({ order, onClose, inval }: { order: { id: string; total: number; order_no: string }; onClose: () => void; inval: unknown[][] }) {
  const save = useAction((f: Record<string, string>) => rpc('refund_order', { p_order: order.id, p_amount: Number(f.amount), p_method: f.method, p_reason: f.reason }), { success: 'Refund recorded', invalidate: inval, onDone: onClose })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Refund ${order.order_no}`}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button variant="destructive" form="refund-form" loading={save.isPending}>Record refund</Button></>}>
      <form id="refund-form" className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>) }}>
        <Field label="Amount (Rs.)" required><Input name="amount" type="number" step="0.01" min="0.01" max={order.total} defaultValue={order.total} required /></Field>
        <Field label="Refunded by"><Select name="method"><option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option></Select></Field>
        <Field label="Reason" required><Textarea name="reason" required /></Field>
      </form>
    </Dialog>
  )
}
