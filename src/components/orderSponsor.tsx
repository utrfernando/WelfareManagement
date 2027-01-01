/* A sponsor, such as Head Office, pays part of an order: who, how much, and whether it has been paid. */
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Banknote, FileText } from 'lucide-react'
import { toast } from 'sonner'
import { Badge, Button, Card, CardBody, CardHeader, Dialog, Field, Input, Select, useConfirm } from '@/components/ui'
import { useAuth } from '@/lib/auth'
import { useAction, useOrgName } from '@/lib/hooks'
import { printSponsorBill, sponsorShares, type SponsorShare } from '@/lib/salesDocs'
import { rpc } from '@/lib/supabase'
import { fmtDate, money } from '@/lib/utils'

/** Every sponsored order the person can see (an empty list until migration 0043 is run). */
export const useSponsorShares = () => useQuery({ queryKey: ['sponsor-shares'], queryFn: () => sponsorShares() })

export function SponsorCard({ share, unpaid, inval }: { share: SponsorShare; unpaid: boolean; inval: unknown[][] }) {
  const { can } = useAuth()
  const confirm = useConfirm()
  const org = useOrgName()
  const [pay, setPay] = useState(false)
  const bill = useAction(() => printSponsorBill(share, org))
  const remove = useAction(() => rpc('remove_order_sponsor', { p_order: share.order_id }), { success: 'The buyer now pays the full amount', invalidate: inval })
  const save = useAction((f: Record<string, string>) => rpc<string>('record_sponsor_payment', { p_order: share.order_id, p_date: f.date, p_method: f.method, p_reference: f.reference || null }),
    { invalidate: inval, onDone: (no) => { toast.success(`Payment recorded as ${no}`); setPay(false) } })
  return (
    <Card className="lg:col-span-3"><CardHeader title={`${share.sponsor}'s share`} description={`${share.sponsor} sponsors part of this order and pays it back to the welfare fund.`}
      action={<div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" loading={bill.isPending} onClick={() => bill.mutate()}><FileText />Bill</Button>
        {!share.paid && unpaid && can('payments', 'approve') && <Button variant="ghost" size="sm" loading={remove.isPending} onClick={async () => { if (await confirm({ title: `Remove ${share.sponsor}'s share?`, description: 'The buyer will owe the full amount again.', confirmLabel: 'Remove' })) remove.mutate() }}>Remove</Button>}
        {!share.paid && can('payments', 'create') && can('income_transactions', 'create') && <Button size="sm" onClick={() => setPay(true)}><Banknote />Record its payment</Button>}
      </div>} />
      <CardBody><dl className="grid gap-4 text-sm sm:grid-cols-4">
        {([['Full price', money(Number(share.amount) + Number(share.buyer_total))], ['Buyer pays', money(share.buyer_total)], [`${share.sponsor} pays`, money(share.amount)]] as const).map(([k, v]) => <div key={k}><dt className="text-stone-500">{k}</dt><dd className="num text-lg font-semibold">{v}</dd></div>)}
        <div><dt className="text-stone-500">{share.sponsor} still owes</dt><dd className={`num text-lg font-semibold ${share.paid ? 'text-brand-700' : 'text-red-700'}`}>{money(share.paid ? 0 : share.amount)}</dd>
          {share.paid && <dd className="text-xs text-stone-500">Paid {fmtDate(share.paid_on)} · {share.txn_no}{share.txn_status === 'pending' && <Badge className="ml-1">Awaiting approval</Badge>}</dd>}</div>
      </dl></CardBody>
      {pay && <Dialog open onOpenChange={(o) => !o && setPay(false)} title={`${share.sponsor} paid ${money(share.amount)}`} description="Recorded in Finance as Company Sponsorship. The whole share is recorded at once."
        footer={<><Button variant="outline" onClick={() => setPay(false)}>Cancel</Button><Button form="sponsor-pay" loading={save.isPending}>Record payment</Button></>}>
        <form id="sponsor-pay" className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>) }}>
          <Field label="Date paid" required><Input name="date" type="date" required defaultValue={new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)} /></Field>
          <Field label="Paid by" required><Select name="method" defaultValue="bank_transfer"><option value="bank_transfer">Bank transfer</option><option value="cash">Cash</option><option value="cheque">Cheque</option><option value="other">Other</option></Select></Field>
          <Field label="Reference"><Input name="reference" placeholder="Transfer or cheque number" /></Field>
        </form>
      </Dialog>}
    </Card>
  )
}

/** Split an unpaid order: the buyer pays part (the cost price to start with), the sponsor owes the rest. */
export function SponsorDialog({ order, onClose, inval }: { order: { id: string; order_no: string; customer_name: string; total: number }; onClose: () => void; inval: unknown[][] }) {
  const cost = useQuery({ queryKey: ['order-cost', order.id], retry: false, queryFn: () => rpc<number | null>('order_cost', { p_order: order.id }) })
  const [typed, setTyped] = useState<string | null>(null)
  const [sponsor, setSponsor] = useState('Head Office')
  const total = Number(order.total), c = Number(cost.data ?? 0)
  const buyer = typed ?? (c > 0 && c < total ? String(c) : '')
  const n = Number(buyer), ok = n > 0 && n < total
  const save = useAction(() => rpc('set_order_sponsor', { p_order: order.id, p_sponsor: sponsor, p_buyer_total: n }), { success: 'The order is split', invalidate: inval, onDone: onClose })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Split ${order.order_no}`} description={`${order.customer_name} pays part of ${money(total)}. The sponsor owes the rest.`}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button form="sponsor-split" disabled={!ok} loading={save.isPending}>Save split</Button></>}>
      <form id="sponsor-split" className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
        <Field label="Who pays the rest" required><Input value={sponsor} onChange={(e) => setSponsor(e.target.value)} minLength={2} maxLength={40} required /></Field>
        <Field label="Buyer pays (Rs.)" required hint={c > 0 ? `Cost price of these items: ${money(c)}` : undefined}><Input aria-label="Buyer pays" type="number" step="0.01" min="0.01" max={total - 0.01} value={buyer} onChange={(e) => setTyped(e.target.value)} required /></Field>
        {ok && <p className="rounded-2xl bg-gold-100 px-4 py-3 text-sm">{sponsor.trim() || 'The sponsor'} will owe <b className="num">{money(total - n)}</b></p>}
      </form>
    </Dialog>
  )
}
