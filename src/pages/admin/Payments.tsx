import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Paperclip } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/lib/auth'
import { rpc, signedUrl, supabase, unwrap } from '@/lib/supabase'
import { useAction } from '@/lib/hooks'
import { autoEmailReceipt } from '@/components/receiptEmail'
import { Badge, Button, Card, DataTable, EmptyState, Notice, PageHeader, StatusBadge, Tabs, TabsList, TabsTrigger, useConfirm, type Column } from '@/components/ui'
import { errMsg, fmtDateTime, money, titleCase } from '@/lib/utils'

type Pay = { id: string; payment_no: string; order_id: string; method: string; amount: number; status: string; transfer_reference: string | null; slip_path: string | null
  receipt_no: string | null; remarks: string | null; created_at: string; verified_at: string | null; orders: { order_no: string; customer_name: string; total: number } | null
  verifier: { full_name: string } | null; collector: { full_name: string } | null }

export default function Payments() {
  const { can, viewProperty } = useAuth()
  const confirm = useConfirm()
  const [tab, setTab] = useState('pending')
  // payments belong to a property through their order
  const q = useQuery({ queryKey: ['payments', viewProperty], queryFn: async () => {
    let s = supabase.from('payments')
      .select(`*, orders${viewProperty ? '!inner' : ''}(order_no, customer_name, total, property_id), verifier:users!payments_verified_by_fkey(full_name), collector:users!payments_collected_by_fkey(full_name)`)
      .order('created_at', { ascending: false }).limit(2000)
    if (viewProperty) s = s.eq('orders.property_id', viewProperty)
    return unwrap(await s) as unknown as Pay[]
  } })
  const decide = useAction(async (a: { id: string; d: string; r: string; order: string }) => { await rpc('verify_payment', { p_payment: a.id, p_decision: a.d, p_remarks: a.r || null }); return a },
    { success: 'Payment updated', invalidate: [['payments'], ['orders'], ['dashboard-stats']], onDone: (a) => { if (a.d === 'verified') void autoEmailReceipt(a.order) } })
  const rows = (q.data ?? []).filter((p) => tab === 'pending' ? p.status === 'pending' : tab === 'all' ? true : p.status === tab)
  async function act(p: Pay, d: 'verified' | 'rejected') {
    const r = await confirm({ title: d === 'verified' ? `Verify ${money(p.amount)} from ${p.orders?.customer_name}?` : 'Reject this transfer?',
      description: d === 'verified' ? `Confirm you have seen reference "${p.transfer_reference}" for ${money(p.amount)} in the bank statement. The slip image alone is not proof.` : 'The customer will see your remarks and can upload a new slip.',
      withRemarks: true, destructive: d === 'rejected', confirmLabel: d === 'verified' ? 'Verify payment' : 'Reject' })
    if (r) decide.mutate({ id: p.id, d, r: r.remarks, order: p.order_id })
  }
  const cols: Column<Pay>[] = [
    { key: 'p', header: 'Payment', cell: (p) => <div><p className="font-medium">{p.payment_no}</p><p className="text-xs text-stone-500">{fmtDateTime(p.created_at)}</p></div> },
    { key: 'o', header: 'Order', cell: (p) => <Link className="text-brand-700 hover:underline" to={`/admin/orders/${p.order_id}`}>{p.orders?.order_no}</Link> },
    { key: 'c', header: 'Customer', cell: (p) => p.orders?.customer_name },
    { key: 'm', header: 'Method', cell: (p) => <div><Badge>{titleCase(p.method)}</Badge>{p.transfer_reference && <p className="text-xs text-stone-500">Ref {p.transfer_reference}</p>}</div> },
    { key: 'a', header: 'Amount', className: 'text-right', cell: (p) => <span className="num font-medium">{money(p.amount)}</span> },
    { key: 's', header: 'Status', cell: (p) => <div><StatusBadge status={p.status} />{p.receipt_no && <p className="text-xs text-brand-700">{p.receipt_no}</p>}
      {(p.verifier || p.collector) && <p className="text-xs text-stone-500">by {(p.collector ?? p.verifier)!.full_name}</p>}</div> },
    { key: 'x', header: '', className: 'text-right', cell: (p) => (
      <div className="flex justify-end gap-1">
        {p.slip_path && <Button size="sm" variant="ghost" onClick={async () => { try { window.open(await signedUrl('payment-slips', p.slip_path!), '_blank', 'noopener') } catch (e) { toast.error(errMsg(e)) } }}><Paperclip />Slip</Button>}
        {p.status === 'pending' && can('payments', 'approve') && <><Button size="sm" variant="outline" onClick={() => act(p, 'rejected')}>Reject</Button><Button size="sm" onClick={() => act(p, 'verified')}>Verify</Button></>}
      </div>) },
  ]
  return (
    <div>
      <PageHeader title="Payments" description="Cash collections and bank transfers. Bank transfers become paid only after staff verify them against the bank account." />
      <div className="mb-4"><Notice tone="warn">Never verify a transfer from the slip image alone. Check the amount and reference in the welfare bank account first.</Notice></div>
      <Tabs value={tab} onValueChange={setTab}><TabsList>
        <TabsTrigger value="pending">To verify ({(q.data ?? []).filter((p) => p.status === 'pending').length})</TabsTrigger>
        <TabsTrigger value="verified">Verified</TabsTrigger><TabsTrigger value="rejected">Rejected</TabsTrigger><TabsTrigger value="all">All</TabsTrigger>
      </TabsList></Tabs>
      <Card><DataTable rows={rows} columns={cols} loading={q.isLoading} error={q.error} rowKey={(p) => p.id}
        search={(p) => `${p.payment_no} ${p.orders?.order_no} ${p.orders?.customer_name} ${p.transfer_reference ?? ''} ${p.receipt_no ?? ''}`}
        empty={<EmptyState title="No payments here" />} /></Card>
    </div>
  )
}
