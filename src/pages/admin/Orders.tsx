import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Download } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/lib/auth'
import { supabase, unwrap } from '@/lib/supabase'
import { exportExcel, exportPdf } from '@/lib/export'
import { Badge, Button, Card, DataTable, Dropdown, Input, PageHeader, Select, StatusBadge, type Column } from '@/components/ui'
import { errMsg, fmtDateTime, money, titleCase } from '@/lib/utils'

type Order = { id: string; order_no: string; customer_name: string; customer_email: string; customer_phone: string | null; status: string; payment_method: string; payment_status: string
  price_basis: string; gross_total: number; discount_total: number; total: number; created_at: string }
const STATUSES = ['pending', 'confirmed', 'processing', 'ready_for_collection', 'delivered', 'cancelled']

export default function Orders() {
  const { can, viewProperty } = useAuth()
  const nav = useNavigate()
  const q = useQuery({ queryKey: ['orders', viewProperty], queryFn: async () => {
    let s = supabase.from('orders').select('*').order('created_at', { ascending: false }).limit(3000)
    if (viewProperty) s = s.eq('property_id', viewProperty)
    return unwrap(await s) as Order[]
  } })
  const [f, setF] = useState({ status: '', pay: '', from: '', to: '' })
  const rows = (q.data ?? []).filter((o) => (!f.status || o.status === f.status) && (!f.pay || o.payment_status === f.pay)
    && (!f.from || o.created_at.slice(0, 10) >= f.from) && (!f.to || o.created_at.slice(0, 10) <= f.to))
  const cols: Column<Order>[] = [
    { key: 'no', header: 'Order', sortValue: (o) => o.created_at, cell: (o) => <div><p className="font-medium">{o.order_no}</p><p className="text-xs text-stone-500">{fmtDateTime(o.created_at)}</p></div> },
    { key: 'c', header: 'Customer', cell: (o) => <div><p>{o.customer_name} {o.price_basis === 'member' && <Badge tone="green">member</Badge>}</p><p className="text-xs text-stone-500">{o.customer_email}</p></div> },
    { key: 'pm', header: 'Payment', cell: (o) => <div className="flex flex-col items-start gap-0.5"><span className="text-xs">{titleCase(o.payment_method)}</span><StatusBadge status={o.payment_status} /></div> },
    { key: 't', header: 'Total', className: 'text-right', sortValue: (o) => Number(o.total), cell: (o) => <span className="num font-medium">{money(o.total)}</span> },
    { key: 's', header: 'Status', cell: (o) => <StatusBadge status={o.status} /> },
  ]
  async function doExport(kind: 'pdf' | 'xlsx') {
    try {
      const columns = [{ header: 'Order', key: 'order_no' }, { header: 'Date', key: 'date' }, { header: 'Customer', key: 'customer_name', width: 24 }, { header: 'Price basis', key: 'price_basis' },
        { header: 'Status', key: 'status' }, { header: 'Payment', key: 'payment_status' }, { header: 'Gross', key: 'gross_total', money: true }, { header: 'Discount', key: 'discount_total', money: true }, { header: 'Total', key: 'total', money: true }]
      const data = rows.map((o) => ({ ...o, date: o.created_at.slice(0, 10) }))
      const opts = { module: 'orders', title: 'Merchandise orders', sections: [{ heading: 'Orders', columns, rows: data }] }
      if (kind === 'pdf') await exportPdf({ ...opts, landscape: true }); else await exportExcel(opts)
    } catch (e) { toast.error(errMsg(e)) }
  }
  return (
    <div>
      <PageHeader title="Merchandise orders" description="Stock is reserved when an order is placed, released on cancellation and deducted on delivery."
        actions={can('orders', 'export') && <Dropdown trigger={<Button variant="outline"><Download />Export</Button>} items={[{ label: 'PDF', onSelect: () => doExport('pdf') }, { label: 'Excel', onSelect: () => doExport('xlsx') }]} />} />
      <Card>
        <DataTable rows={rows} columns={cols} loading={q.isLoading} error={q.error} rowKey={(o) => o.id} onRowClick={(o) => nav(`/admin/orders/${o.id}`)}
          search={(o) => `${o.order_no} ${o.customer_name} ${o.customer_email} ${o.customer_phone ?? ''}`}
          toolbar={<>
            <Select className="w-auto" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} aria-label="Status"><option value="">Any status</option>{STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</Select>
            <Select className="w-auto" value={f.pay} onChange={(e) => setF({ ...f, pay: e.target.value })} aria-label="Payment"><option value="">Any payment</option>{['unpaid', 'pending_verification', 'paid', 'refunded', 'partially_refunded'].map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</Select>
            <Input type="date" className="w-auto" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} aria-label="From" />
            <Input type="date" className="w-auto" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} aria-label="To" />
          </>} />
      </Card>
    </div>
  )
}
