/* Correct the buyer's email of a staff sale, and of the same buyer's other sales. */
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Button, Dialog, Field, Input } from '@/components/ui'
import { useAction } from '@/lib/hooks'
import { rpc, supabase, unwrap } from '@/lib/supabase'

export type BuyerOrder = { id: string; order_no: string; customer_id: string; customer_name: string; customer_email: string }

export function BuyerEmailDialog({ order, inval, onClose }: { order: BuyerOrder; inval: unknown[][]; onClose: () => void }) {
  const [email, setEmail] = useState(order.customer_email)
  const [all, setAll] = useState(true)
  const others = useQuery({ queryKey: ['buyer-sales', order.id], queryFn: async () => unwrap(await supabase.from('orders').select('order_no')
    .eq('customer_id', order.customer_id).eq('customer_email', order.customer_email).eq('channel', 'counter').neq('id', order.id).order('order_no')) as { order_no: string }[] })
  const more = others.data ?? []
  const next = email.trim().toLowerCase()
  const save = useAction(() => rpc<number>('set_sale_email', { p_order: order.id, p_email: next, p_all: all && more.length > 0 }),
    { invalidate: inval, onDone: (n) => { toast.success(n > 1 ? `Email corrected on ${n} sales` : 'Email corrected'); onClose() } })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Edit buyer's email" description={`${order.customer_name} · ${order.order_no}`}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button form="buyer-email" disabled={others.isLoading || !next || next === order.customer_email} loading={save.isPending}>Save email</Button></>}>
      <form id="buyer-email" className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
        <Field label="Email" required hint="Invoices and receipts are sent here. Download them again after a change."><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} required /></Field>
        {more.length > 0 && <label className="flex cursor-pointer items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={all} onChange={(e) => setAll(e.target.checked)} />
          <span>Also correct {more.length === 1 ? 'this buyer’s other sale' : `this buyer’s ${more.length} other sales`} with the same address<span className="block text-xs text-stone-500">{more.slice(0, 6).map((m) => m.order_no).join(', ')}{more.length > 6 && ` and ${more.length - 6} more`}</span></span></label>}
      </form>
    </Dialog>
  )
}
