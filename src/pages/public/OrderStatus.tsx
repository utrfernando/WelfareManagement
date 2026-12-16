import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { CheckCircle2, Printer, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/lib/auth'
import { rpc, uploadFile } from '@/lib/supabase'
import { useOrgName, useSettings } from '@/lib/hooks'
import { receiptPdf } from '@/lib/export'
import { Button, Card, CardBody, CardHeader, Field, Input, LoadingBlock, Notice, StatusBadge, useConfirm } from '@/components/ui'
import { errMsg, fmtDateTime, money, titleCase } from '@/lib/utils'

type Tracked = { id: string; order_no: string; status: string; payment_method: string; payment_status: string; price_basis: string; gross_total: number; discount_total: number; total: number
  customer_name: string; customer_email: string; created_at: string
  items: { product_name: string; size: string | null; colour: string | null; qty: number; unit_price: number; line_total: number }[] | null
  history: { status: string; note: string | null; at: string }[] | null
  payments: { payment_no: string; method: string; amount: number; status: string; receipt_no: string | null; remarks: string | null; verified_at: string | null }[] | null }

export default function OrderStatus() {
  const { orderNo } = useParams()
  const { customer } = useAuth()
  const nav = useNavigate()
  const stored = orderNo ? sessionStorage.getItem(`order-email:${orderNo}`) : null
  const [email, setEmail] = useState(stored ?? customer?.email ?? '')
  const [no, setNo] = useState(orderNo ?? '')
  const [lookup, setLookup] = useState<{ no: string; email: string } | null>(orderNo && (stored || customer?.email) ? { no: orderNo, email: (stored ?? customer!.email) } : null)
  const q = useQuery({ enabled: !!lookup, queryKey: ['track', lookup], queryFn: () => rpc<Tracked | null>('track_order', { p_order_no: lookup!.no, p_email: lookup!.email }) })
  return (
    <div className="mx-auto max-w-3xl px-4 pt-14 pb-20 sm:px-8">
      <h1 className="font-display text-[44px] leading-[0.95] font-extrabold text-ink sm:text-[64px]">{orderNo ? `Order ${orderNo}` : 'Track your order'}</h1>
      {(!lookup || q.data === null) && (
        <Card className="mt-6"><CardBody>
          {q.data === null && <div className="mb-3"><Notice tone="warn">No order matches that number and email.</Notice></div>}
          <form className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); const n = no.trim().toUpperCase(); setLookup({ no: n, email: email.trim() }); if (n !== orderNo) nav(`/order/${n}`, { replace: true }) }}>
            <Field label="Order number"><Input value={no} onChange={(e) => setNo(e.target.value)} placeholder="ORD-2026-000001" required /></Field>
            <Field label="Email used for the order"><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
            <Button>Find order</Button>
          </form>
        </CardBody></Card>
      )}
      {q.isLoading && <LoadingBlock />}
      {q.error && <div className="mt-6"><Notice tone="warn">{errMsg(q.error)}</Notice></div>}
      {q.data && <OrderView o={q.data} email={lookup!.email} refetch={() => q.refetch()} />}
    </div>
  )
}

function OrderView({ o, email, refetch }: { o: Tracked; email: string; refetch: () => void }) {
  const org = useOrgName()
  const settings = useSettings()
  const confirm = useConfirm()
  const bank = (settings.data?.bank_details ?? {}) as Record<string, string>
  const cancellable = ((settings.data?.customer_cancel_statuses as string[] | undefined) ?? ['pending']).includes(o.status) && o.payment_status !== 'paid'
  const payments = o.payments ?? []
  const verified = payments.find((p) => p.status === 'verified')
  const pendingSlip = payments.find((p) => p.status === 'pending')
  const rejected = [...payments].reverse().find((p) => p.status === 'rejected')
  const needsSlip = o.payment_method === 'bank_transfer' && o.payment_status === 'unpaid' && o.status !== 'cancelled'
  async function cancel() {
    const r = await confirm({ title: `Cancel ${o.order_no}?`, description: 'Please tell us why. Reserved items are released.', withRemarks: true, destructive: true, confirmLabel: 'Cancel order' })
    if (!r) return
    try { await rpc('cancel_my_order', { p_order_no: o.order_no, p_email: email, p_reason: r.remarks || 'Cancelled by customer' }); toast.success('Order cancelled'); refetch() } catch (e) { toast.error(errMsg(e)) }
  }
  return (
    <div className="mt-6 space-y-5">
      <Card><CardBody className="flex flex-wrap items-center gap-3">
        <StatusBadge status={o.status} /><StatusBadge status={o.payment_status} /><span className="text-sm text-stone-500">Placed {fmtDateTime(o.created_at)} · {titleCase(o.payment_method)}</span>
        <div className="ml-auto flex gap-2">
          {verified && <Button variant="outline" size="sm" onClick={() => receiptPdf({ orgName: org, receiptNo: verified.receipt_no!, orderNo: o.order_no, date: fmtDateTime(verified.verified_at), customer: o.customer_name,
            method: titleCase(verified.method), amount: Number(verified.amount), items: (o.items ?? []).map((i) => ({ name: [i.product_name, i.size, i.colour].filter(Boolean).join(' · '), qty: i.qty, total: Number(i.line_total) })) })}><Printer />Receipt</Button>}
          {cancellable && o.status !== 'cancelled' && <Button variant="outline" size="sm" onClick={cancel}>Cancel order</Button>}
        </div>
      </CardBody></Card>
      {o.status === 'pending' && o.payment_method === 'cash' && <Notice>Please pay <b>{money(o.total)}</b> in cash when you collect. Quote your order number <b>{o.order_no}</b>.</Notice>}
      {pendingSlip && <Notice><CheckCircle2 className="mr-1 inline size-4" />Thank you. Your transfer is waiting for verification by our finance team.</Notice>}
      {needsSlip && (
        <Card><CardHeader title="Pay by bank transfer" description={`Transfer ${money(o.total)} and use ${o.order_no} as the reference.`} /><CardBody>
          {rejected && <div className="mb-3"><Notice tone="warn">Your previous transfer could not be verified{rejected.remarks ? `: ${rejected.remarks}` : ''}. Please check and upload again.</Notice></div>}
          <p className="mb-4 text-sm">{bank.account_name} · {bank.bank}{bank.branch && `, ${bank.branch}`} · Account <b className="num">{bank.account_no}</b></p>
          <SlipForm orderNo={o.order_no} email={email} onDone={refetch} />
        </CardBody></Card>
      )}
      <Card><CardHeader title="Items" description={o.price_basis === 'member' ? 'Member prices applied' : undefined} />
        <ul className="divide-y divide-stone-100 text-sm">{(o.items ?? []).map((i, k) => (
          <li key={k} className="flex justify-between px-5 py-2.5"><span>{i.qty} × {i.product_name} <span className="text-stone-500">{[i.size, i.colour].filter(Boolean).join(' / ')}</span></span><span className="num">{money(i.line_total)}</span></li>))}</ul>
        <div className="space-y-1 border-t px-5 py-3 text-sm">
          {Number(o.discount_total) > 0 && <><p className="flex justify-between text-stone-500"><span>Subtotal</span><span className="num">{money(o.gross_total)}</span></p><p className="flex justify-between text-stone-500"><span>Savings</span><span className="num">−{money(o.discount_total)}</span></p></>}
          <p className="flex justify-between font-semibold"><span>Total</span><span className="num">{money(o.total)}</span></p>
        </div>
      </Card>
      <Card><CardHeader title="Progress" /><CardBody>
        <ol className="space-y-2 border-l-2 border-brand-100 pl-4 text-sm">{(o.history ?? []).map((h, k) => <li key={k}><b>{titleCase(h.status)}</b> <span className="text-xs text-stone-500">{fmtDateTime(h.at)}</span>{h.note && <p className="text-xs text-stone-600">{h.note}</p>}</li>)}</ol>
      </CardBody></Card>
    </div>
  )
}

function SlipForm({ orderNo, email, onDone }: { orderNo: string; email: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const file = f.get('slip') as File
    setBusy(true)
    try {
      const path = await uploadFile('payment-slips', orderNo, file, 5)
      await rpc('submit_bank_transfer', { p_order_no: orderNo, p_email: email, p_reference: String(f.get('reference')).trim(), p_slip_path: path })
      toast.success('Payment slip submitted')
      onDone()
    } catch (err) { toast.error(errMsg(err)) } finally { setBusy(false) }
  }
  return (
    <form className="grid gap-3 sm:grid-cols-2" onSubmit={submit}>
      <Field label="Bank transfer reference" required><Input name="reference" required minLength={3} maxLength={60} /></Field>
      <Field label="Payment slip (JPG, PNG or PDF, max 5 MB)" required><Input name="slip" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" required /></Field>
      <div className="sm:col-span-2"><Button loading={busy}><Upload />Submit payment</Button></div>
      <p className="text-xs text-stone-500 sm:col-span-2">Your order is confirmed as paid only after we see the money in our account.</p>
    </form>
  )
}
