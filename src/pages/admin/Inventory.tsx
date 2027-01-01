import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Download, PackagePlus, SlidersHorizontal } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/lib/auth'
import { HeadOfficeOnly, useNotHeadOffice } from '@/components/Property'
import { rpc, supabase, unwrap } from '@/lib/supabase'
import { useAction } from '@/lib/hooks'
import { exportExcel, exportPdf } from '@/lib/export'
import { Badge, Button, Card, Checkbox, DataTable, Dialog, Dropdown, Field, Input, PageHeader, StatCard, Tabs, TabsContent, TabsList, TabsTrigger, type Column } from '@/components/ui'
import { errMsg, fmtDateTime, money, titleCase } from '@/lib/utils'

type Variant = { id: string; sku: string; size: string | null; colour: string | null; stock_qty: number; reserved_qty: number; avg_cost: number; low_stock_threshold: number | null; is_active: boolean
  products: { id: string; name: string; code: string; low_stock_threshold: number; status: string } }
type Move = { id: number; movement_type: string; qty_change: number; reserved_change: number; unit_cost: number | null; stock_after: number; reserved_after: number; reason: string | null; created_at: string
  product_variants: { sku: string; products: { name: string } }; users: { full_name: string } | null; orders: { order_no: string } | null }

export default function Inventory() {
  const { can } = useAuth()
  const elsewhere = useNotHeadOffice()  // stock is Head Office's
  const vq = useQuery({ queryKey: ['inventory'], enabled: !elsewhere, queryFn: async () => unwrap(await supabase.from('product_variants').select('*, products(id, name, code, low_stock_threshold, status)').order('sku')) as unknown as Variant[] })
  const mq = useQuery({ queryKey: ['movements'], enabled: !elsewhere, queryFn: async () => unwrap(await supabase.from('inventory_movements')
    .select('*, product_variants(sku, products(name)), users(full_name), orders(order_no)').order('created_at', { ascending: false }).limit(1000)) as unknown as Move[] })
  const [lowOnly, setLowOnly] = useState(false)
  const [act, setAct] = useState<{ v: Variant; type: 'stock_in' | 'adjustment' } | null>(null)
  const avail = (v: Variant) => v.stock_qty - v.reserved_qty
  const threshold = (v: Variant) => v.low_stock_threshold ?? v.products.low_stock_threshold
  const isLow = (v: Variant) => v.is_active && avail(v) <= threshold(v)
  const rows = (vq.data ?? []).filter((v) => !lowOnly || isLow(v))
  const value = (vq.data ?? []).reduce((s, v) => s + v.stock_qty * Number(v.avg_cost), 0)
  const cols: Column<Variant>[] = [
    { key: 'p', header: 'Product', sortValue: (v) => v.products.name, cell: (v) => <div><p className="font-medium">{v.products.name}</p><p className="text-xs text-stone-500">{v.sku} · {[v.size, v.colour].filter(Boolean).join(' / ') || 'Standard'}</p></div> },
    { key: 'h', header: 'On hand', sortValue: (v) => v.stock_qty, cell: (v) => v.stock_qty },
    { key: 'r', header: 'Reserved', cell: (v) => v.reserved_qty },
    { key: 'a', header: 'Available', sortValue: (v) => avail(v), cell: (v) => <Badge tone={isLow(v) ? 'red' : 'green'}>{avail(v)}{isLow(v) && ' · low'}</Badge> },
    { key: 'c', header: 'Avg. cost', hideOnMobile: true, cell: (v) => <span className="num">{money(v.avg_cost)}</span> },
    { key: 'v', header: 'Stock value', className: 'text-right', sortValue: (v) => v.stock_qty * Number(v.avg_cost), cell: (v) => <span className="num">{money(v.stock_qty * Number(v.avg_cost))}</span> },
    { key: 'x', header: '', className: 'text-right', cell: (v) => (
      <div className="flex justify-end gap-1">
        {can('inventory', 'create') && <Button size="sm" variant="outline" onClick={() => setAct({ v, type: 'stock_in' })}><PackagePlus />Add</Button>}
        {can('inventory', 'edit') && <Button size="sm" variant="ghost" onClick={() => setAct({ v, type: 'adjustment' })}><SlidersHorizontal />Adjust</Button>}
      </div>) },
  ]
  const mcols: Column<Move>[] = [
    { key: 'd', header: 'When', cell: (m) => <span className="text-xs">{fmtDateTime(m.created_at)}</span> },
    { key: 'p', header: 'Item', cell: (m) => <div><p>{m.product_variants.products.name}</p><p className="text-xs text-stone-500">{m.product_variants.sku}</p></div> },
    { key: 't', header: 'Movement', cell: (m) => <Badge tone={m.movement_type === 'stock_in' ? 'green' : m.movement_type === 'sale' ? 'blue' : m.movement_type === 'adjustment' ? 'amber' : 'neutral'}>{titleCase(m.movement_type)}</Badge> },
    { key: 'q', header: 'Stock Δ', cell: (m) => <span className={m.qty_change < 0 ? 'text-red-600' : m.qty_change > 0 ? 'text-brand-700' : 'text-stone-400'}>{m.qty_change > 0 ? '+' : ''}{m.qty_change}</span> },
    { key: 'rq', header: 'Reserved Δ', hideOnMobile: true, cell: (m) => m.reserved_change ? (m.reserved_change > 0 ? '+' : '') + m.reserved_change : '—' },
    { key: 'after', header: 'After', cell: (m) => `${m.stock_after} (${m.reserved_after} res.)` },
    { key: 'r', header: 'Reference', cell: (m) => <span className="text-xs">{m.orders?.order_no ?? m.reason ?? '—'}{m.users && <span className="text-stone-500"> · {m.users.full_name}</span>}</span> },
  ]
  async function doExport(kind: 'pdf' | 'xlsx') {
    try {
      const val = { heading: 'Stock valuation', columns: [{ header: 'Product', key: 'name', width: 26 }, { header: 'SKU', key: 'sku' }, { header: 'On hand', key: 'stock_qty' }, { header: 'Reserved', key: 'reserved_qty' },
        { header: 'Avg cost', key: 'avg_cost', money: true }, { header: 'Value', key: 'value', money: true }], rows: (vq.data ?? []).map((v) => ({ ...v, name: v.products.name, value: v.stock_qty * Number(v.avg_cost) })) }
      const mv = { heading: 'Stock movements', columns: [{ header: 'Date', key: 'date', width: 18 }, { header: 'Product', key: 'name', width: 24 }, { header: 'SKU', key: 'sku' }, { header: 'Type', key: 'movement_type' },
        { header: 'Stock change', key: 'qty_change' }, { header: 'Reserved change', key: 'reserved_change' }, { header: 'Unit cost', key: 'unit_cost', money: true }, { header: 'Reference', key: 'ref', width: 24 }],
        rows: (mq.data ?? []).map((m) => ({ ...m, date: fmtDateTime(m.created_at), name: m.product_variants.products.name, sku: m.product_variants.sku, ref: m.orders?.order_no ?? m.reason ?? '' })) }
      const opts = { module: 'inventory', title: 'Inventory report', summary: [['Total stock value', money(value)] as [string, string]], sections: [val, mv] }
      if (kind === 'pdf') await exportPdf({ ...opts, landscape: true }); else await exportExcel(opts)
    } catch (e) { toast.error(errMsg(e)) }
  }
  if (elsewhere) return <div><PageHeader title="Inventory" description="Variant-level stock. Available = on hand − reserved for open orders." /><HeadOfficeOnly name={elsewhere} what="Merchandise stock and its movements" /></div>
  return (
    <div>
      <PageHeader title="Inventory" description="Variant-level stock. Available = on hand − reserved for open orders."
        actions={can('inventory', 'export') && <Dropdown trigger={<Button variant="outline"><Download />Export</Button>} items={[{ label: 'PDF', onSelect: () => doExport('pdf') }, { label: 'Excel', onSelect: () => doExport('xlsx') }]} />} />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <StatCard label="Stock valuation (at average cost)" value={money(value)} />
        <StatCard label="Units on hand" value={(vq.data ?? []).reduce((s, v) => s + v.stock_qty, 0)} tone="blue" />
        <StatCard label="Low-stock variants" value={(vq.data ?? []).filter(isLow).length} tone="red" />
      </div>
      <Tabs defaultValue="stock">
        <TabsList><TabsTrigger value="stock">Stock levels</TabsTrigger><TabsTrigger value="moves">Movement history</TabsTrigger></TabsList>
        <TabsContent value="stock"><Card><DataTable rows={rows} columns={cols} loading={vq.isLoading} error={vq.error} rowKey={(v) => v.id}
          search={(v) => `${v.products.name} ${v.sku} ${v.size ?? ''} ${v.colour ?? ''}`} toolbar={<Checkbox label="Low stock only" checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} />} /></Card></TabsContent>
        <TabsContent value="moves"><Card><DataTable rows={mq.data} columns={mcols} loading={mq.isLoading} rowKey={(m) => String(m.id)} search={(m) => `${m.product_variants.sku} ${m.product_variants.products.name} ${m.orders?.order_no ?? ''} ${m.reason ?? ''}`} /></Card></TabsContent>
      </Tabs>
      {act && <StockDialog v={act.v} type={act.type} onClose={() => setAct(null)} />}
    </div>
  )
}

function StockDialog({ v, type, onClose }: { v: Variant; type: 'stock_in' | 'adjustment'; onClose: () => void }) {
  const save = useAction((f: Record<string, string>) => rpc('adjust_stock', { p_variant: v.id, p_type: type, p_qty: Number(f.qty), p_unit_cost: f.cost ? Number(f.cost) : null, p_reason: f.reason || null }),
    { success: 'Stock updated', invalidate: [['inventory'], ['movements'], ['products']], onDone: onClose })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={type === 'stock_in' ? `Add stock: ${v.sku}` : `Adjust stock: ${v.sku}`}
      description={type === 'stock_in' ? 'Record goods received. Pay the supplier through Finance → Submit expense (category: Merchandise Stock Purchase).' : `On hand ${v.stock_qty}, reserved ${v.reserved_qty}. Use a negative number to remove damaged or lost stock. For items given away, start the reason with “Welfare donation”. If fewer were bought than recorded, start the reason with “Purchase correction” so the profit report counts it.`}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button form="stock-form" loading={save.isPending}>Save</Button></>}>
      <form id="stock-form" className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>) }}>
        <Field label={type === 'stock_in' ? 'Quantity received' : 'Quantity change (+/−)'} required><Input name="qty" type="number" step="1" min={type === 'stock_in' ? 1 : undefined} required /></Field>
        {type === 'stock_in' && <Field label="Unit purchase cost (Rs.)" required><Input name="cost" type="number" step="0.01" min="0" defaultValue={v.avg_cost || ''} required /></Field>}
        <Field label="Reason / supplier reference" required={type === 'adjustment'}><Input name="reason" required={type === 'adjustment'} /></Field>
      </form>
    </Dialog>
  )
}
