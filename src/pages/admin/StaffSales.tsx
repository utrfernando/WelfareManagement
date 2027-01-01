import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Banknote, Building2, Download,ExternalLink, FileText, Gift, HandCoins, Mail, MoreHorizontal, Package, PackagePlus, Plus, Printer, Receipt, Send, Share2, ShoppingBag, Wallet } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/lib/auth'
import { rpc, supabase, unwrap } from '@/lib/supabase'
import { useAction, useOrgName, useSettings } from '@/lib/hooks'
import { exportExcel, exportPdf } from '@/lib/export'
import { SharePictureDialog } from '@/components/sharePicture'
import { DOC_ORDER_SELECT, loadDocOrder, printInvoice, printReceipt, verifiedPayment, type DocOrder } from '@/lib/salesDocs'
import { useSponsorShares } from '@/components/orderSponsor'
import { autoEmailReceipt, EmailReceiptDialog, openInOutlook, useMailSender } from '@/components/receiptEmail'
import { Badge, Button, Card, CardHeader, Checkbox, DataTable, Dialog, Dropdown, Field, Input, Notice, PageHeader, Select, StatCard, StatusBadge, Tabs, TabsContent, TabsList, TabsTrigger, useConfirm, type Column } from '@/components/ui'
import { errMsg, fmtDate, money } from '@/lib/utils'
import { SalesProfit } from './SalesProfit'

type Sale = DocOrder & { status: string; payment_status: string; legacy_ref: string | null; notes: string | null; buyer_property_id?: string | null }
type Prop = { id: string; code: string; name: string; kind: string; sort_order: number }
type Tab = 'sales' | 'property' | 'sent' | 'pending' | 'profit'
const TAB_TITLES: Record<Tab, string> = { sales: 'All sales', property: 'By property', sent: 'Stock sent to properties', pending: 'Pending payments by department', profit: 'Profit' }
type Batch = { id: string; for_property_id: string | null; qty: number; note: string | null; created_at: string }
const SALE_COLS = `${DOC_ORDER_SELECT}, status, payment_status, legacy_ref, notes`
type StockRow = { variant_id: string; taken: number; handed: number; in_hand: number; in_stores: number; at_properties?: number }
type Variant = { id: string; sku: string; size: string | null; colour: string | null; stock_qty: number; reserved_qty: number; products: { name: string; public_price: number; status: string } }

const qty = (s: Sale) => s.order_items.reduce((n, i) => n + i.qty, 0)
const paid = (s: Sale) => s.payment_status === 'paid'
const handed = (s: Sale) => s.status === 'delivered'
const sheetNo = (s: Sale) => s.legacy_ref?.replace('HO-SHEET-', '#')

/** Every active property (the buyer can be from any of them), plus a name lookup; no buyer recorded = Head Office. */
function useBuyerProperties() {
  const q = useQuery({ queryKey: ['all-properties'], staleTime: 10 * 60_000, queryFn: async () =>
    unwrap(await supabase.from('properties').select('id, code, name, kind, sort_order').eq('is_active', true).order('sort_order')) as Prop[] })
  const list = q.data ?? []
  const ho = list.find((p) => p.kind === 'head_office')
  const name = (id?: string | null) => list.find((p) => p.id === (id ?? ho?.id))?.name ?? 'Head Office'
  return { list, ho, name }
}

export default function StaffSales() {
  const { can, properties, viewProperty } = useAuth()
  const nav = useNavigate()
  const org = useOrgName()
  const settings = useSettings()
  const seller = (settings.data?.counter_seller_name as string | undefined) ?? null
  const confirm = useConfirm()
  // cost prices are for people who look after money or stock, not every order clerk
  const seeProfit = can('reports', 'view') || can('financial_management', 'view') || can('inventory', 'view')
  // Staff sales are a Head Office welfare activity: anyone may buy, the money is Head Office's,
  // so this page always shows every staff sale and ignores the header property switcher.
  // The buyer's property (migration 0025) only counts who bought; the sale and its money stay Head Office's.
  // Until that update is run the column is missing, so fall back to the sales without it.
  const sales = useQuery({ queryKey: ['staff-sales'], queryFn: async () => {
    const list = (cols: string) => supabase.from('orders').select(cols).eq('channel', 'counter').neq('status', 'cancelled').order('created_at', { ascending: false }).limit(5000)
    const r = await list(`${SALE_COLS}, buyer_property_id`)
    if (r.error?.message.includes('buyer_property_id')) return { rows: unwrap(await list(SALE_COLS)) as unknown as Sale[], buyerReady: false }
    return { rows: unwrap(r) as unknown as Sale[], buyerReady: true }
  } })
  const buyerReady = sales.data?.buyerReady ?? false
  const props = useBuyerProperties()
  // People at a property (not Head Office) only see the sales their own staff bought (migration 0026)
  // and follow them up; Head Office records the sales, takes the cash and hands the items over.
  const hoStaff = !props.ho || properties.some((p) => p.id === props.ho!.id)
  // A sales person at a property sells to their own staff, from the umbrellas Head Office sent them (0032).
  // The sale and its money are still Head Office's.
  const ownProp = !hoStaff && properties.length === 1 ? properties[0].id : null
  const propStock = useQuery({ queryKey: ['counter-stock', 'property', ownProp], enabled: !!ownProp, retry: false,
    queryFn: () => rpc<{ variant_id: string; received: number; handed: number; in_hand: number }[]>('property_counter_stock', { p_property: ownProp }) })
  const sellHere = !!ownProp && propStock.isSuccess && can('orders', 'create')
  // may record payment, hand over or invoice this sale
  const mine = (s: Sale) => hoStaff || (!!ownProp && propStock.isSuccess && (s.buyer_property_id ?? props.ho?.id) === ownProp)
  // Head Office people can pick a property in the header to see just that property's staff, as they see it.
  // Head Office (or all properties) shows the whole Head Office welfare project.
  const focus = hoStaff && props.ho && viewProperty && viewProperty !== props.ho.id ? viewProperty : null
  // Property staff see every staff sale too (0029: it's a Head Office project), read only.
  const propView = !!focus
  const myProps = focus ? (properties.find((p) => p.id === focus)?.name ?? props.list.find((p) => p.id === focus)?.name ?? '') : properties.map((p) => p.name).join(', ')
  const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`
  const shares = useSponsorShares().data ?? []
  const shareOf = (s: Sale) => shares.find((x) => x.order_id === s.id)
  const [buyerEdit, setBuyerEdit] = useState<Sale | null>(null)
  const variants = useQuery({ queryKey: ['sale-variants'], queryFn: async () =>
    unwrap(await supabase.from('product_variants').select('id, sku, size, colour, stock_qty, reserved_qty, products!inner(name, public_price, status)').eq('is_active', true).neq('products.status', 'archived')) as unknown as Variant[] })
  // umbrellas given away by the welfare are not sales; they are stock adjustments whose reason starts with "Welfare donation"
  const gifts = useQuery({ queryKey: ['stock-donations'], enabled: can('inventory', 'view'), queryFn: async () =>
    unwrap(await supabase.from('inventory_movements').select('qty_change, created_at, product_variants!inner(avg_cost, products!inner(name))').eq('movement_type', 'adjustment').ilike('reason', 'welfare donation%').order('created_at')) as unknown as
      { qty_change: number; created_at: string; product_variants: { avg_cost: number; products: { name: string } } }[] })
  const donated = (gifts.data ?? []).reduce((a, m) => ({ qty: a.qty - m.qty_change, cost: a.cost - m.qty_change * Number(m.product_variants.avg_cost) }), { qty: 0, cost: 0 })
  const stock = useQuery({ queryKey: ['counter-stock'], queryFn: () => rpc<StockRow[]>('counter_stock') })
  // Batches taken from the Head Office store, and which property each was given to (0027).
  // A property sees the batches sent to it (0028). Missing column = 0027 not run yet.
  const issues = useQuery({ queryKey: ['counter-stock-for'], queryFn: async () => {
    const r = await supabase.from('counter_stock_issues').select('id, for_property_id, qty, note, created_at').order('created_at', { ascending: false }).limit(5000)
    if (r.error?.message.includes('for_property_id')) return { rows: [] as Batch[], ready: false }
    return { rows: unwrap(r) as Batch[], ready: true }
  } })
  // batches given to a property (not kept at Head Office); in a property view, only that property's
  const myIds = focus ? [focus] : properties.map((p) => p.id)
  const sent = (props.ho ? issues.data?.rows ?? [] : []).filter((r) => r.for_property_id && r.for_property_id !== props.ho?.id && (!propView || myIds.includes(r.for_property_id)))
  const received = sent.reduce((n, r) => n + r.qty, 0)
  const [open, setOpen] = useState(false)
  const [takeOpen, setTakeOpen] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  // each tab has its own address, e.g. /admin/sales/profit, so a link or a refresh opens the same tab
  const { view } = useParams()
  const asked = Object.keys(TAB_TITLES).includes(view ?? '') ? view as Tab : 'sales'
  const tab: Tab = asked === 'profit' && !(hoStaff && seeProfit) ? 'sales' : asked
  const setTab = (v: Tab) => nav(v === 'sales' ? '/admin/sales' : `/admin/sales/${v}`, { replace: true })
  function printPage() {
    // the browser offers the page title as the PDF file name
    const old = document.title
    document.title = `Staff sales - ${TAB_TITLES[tab]} - ${new Date().toISOString().slice(0, 10)}`
    window.print()
    document.title = old
  }
  const [f, setF] = useState({ pay: '', handed: '', dept: '', buyer: '' })
  const all = useMemo(() => (sales.data?.rows ?? []).filter((s) => !focus || (s.buyer_property_id ?? props.ho?.id) === focus), [sales.data, focus, props.ho?.id])
  const buyerOf = (s: Sale) => s.buyer_property_id ?? props.ho?.id ?? ''
  const depts = useMemo(() => [...new Set(all.map((s) => s.department).filter(Boolean) as string[])].sort(), [all])
  const rows = all.filter((s) => (!f.pay || (f.pay === 'paid' ? paid(s) : !paid(s))) && (!f.handed || (f.handed === 'yes' ? handed(s) : !handed(s))) && (!f.dept || s.department === f.dept)
    && (!f.buyer || buyerOf(s) === f.buyer))
  const byProperty = useMemo(() => props.list.map((p) => {
    const list = all.filter((s) => (s.buyer_property_id ?? props.ho?.id) === p.id)
    const q = (l: Sale[]) => l.reduce((n, s) => n + qty(s), 0), a = (l: Sale[]) => l.reduce((n, s) => n + Number(s.total), 0)
    return { p, sales: list.length, people: new Set(list.map((s) => s.customer_name.toLowerCase())).size, qty: q(list), amount: a(list),
      paidQty: q(list.filter(paid)), collected: a(list.filter(paid)), dueQty: q(list.filter((s) => !paid(s))), due: a(list.filter((s) => !paid(s))), handed: q(list.filter(handed)) }
  }).filter((r) => r.sales > 0), [all, props.list, props.ho?.id])
  const inval = [['staff-sales'], ['sponsor-shares'], ['all-properties'], ['counter-stock-for'],['sale-variants'], ['counter-stock'], ['staff-sales-profit'], ['orders'], ['dashboard-stats'], ['payments']]

  const t = useMemo(() => {
    const sum = (list: Sale[]) => ({ qty: list.reduce((n, s) => n + qty(s), 0), amount: list.reduce((n, s) => n + Number(s.total), 0), count: list.length })
    return { all: sum(all), paid: sum(all.filter(paid)), due: sum(all.filter((s) => !paid(s))), handed: sum(all.filter(handed)) }
  }, [all])
  const hand = (stock.data ?? []).reduce((a, r) => ({ taken: a.taken + r.taken, handed: a.handed + r.handed, inHand: a.inHand + r.in_hand, stores: a.stores + r.in_stores, props: a.props + (r.at_properties ?? 0) }), { taken: 0, handed: 0, inHand: 0, stores: 0, props: 0 })
  const waiting = t.all.qty - t.handed.qty // sold but not yet handed over
  // still needed from the stores: each property's buyers are served from its own batch first, the rest from Head Office's hand
  const toTake = byProperty.reduce((n, r) => n + Math.max(0, r.qty - r.handed - (r.p.id === props.ho?.id ? 0
    : Math.max(0, sent.filter((b) => b.for_property_id === r.p.id).reduce((m, b) => m + b.qty, 0) - r.handed))), 0) - Math.max(0, hand.inHand)
  const inHand = (variantId: string) => (ownProp ? propStock.data : stock.data)?.find((r) => r.variant_id === variantId)?.in_hand ?? 0
  const ownInHand = (propStock.data ?? []).reduce((n, r) => n + r.in_hand, 0)

  const act = useAction(async (a: { kind: 'pay' | 'hand'; s: Sale }) => {
    if (a.kind === 'pay') return { id: a.s.id, receipt: await rpc<string>('record_cash_payment', { p_order: a.s.id, p_amount: Number(a.s.total), p_collected_at: new Date().toISOString(), p_remarks: null }) }
    await rpc('update_order_status', { p_order: a.s.id, p_status: 'delivered', p_note: 'Handed over' }); return null
  }, { invalidate: inval, onDone: (r) => { if (r) offerReceipt(r.receipt, r.id) } })

  const sender = useMailSender()
  const [emailing, setEmailing] = useState<Sale | null>(null)
  /** A payment was just taken: offer the printed receipt and email the buyer's copy. */
  function offerReceipt(receiptNo: string, orderId: string) {
    void autoEmailReceipt(orderId, () => void sales.refetch())
    toast.success(`Payment recorded · receipt ${receiptNo}`, { duration: 10_000, action: { label: 'Print receipt', onClick: () => void doc('receipt', orderId) } })
  }
  async function doc(kind: 'receipt' | 'invoice', id?: string, s?: Sale) {
    try {
      const o = s && kind === 'receipt' ? s : await loadDocOrder(id ?? s!.id)
      if (kind === 'receipt') await printReceipt(o, org, seller)
      else { const n = await printInvoice(o, org, seller); if (!o.invoice_no) { toast.success(`Invoice ${n} issued`); void sales.refetch() } }
    } catch (e) { toast.error(errMsg(e)) }
  }
  async function pay(s: Sale) {
    if (await confirm({ title: `Record ${money(s.total)} cash from ${s.customer_name}?`, description: 'You are recorded as the person who received the cash. The next office receipt number is issued.', confirmLabel: 'Record payment' }))
      act.mutate({ kind: 'pay', s })
  }
  async function handOver(s: Sale) {
    if (await confirm({ title: `Hand over ${qty(s)} item(s) to ${s.customer_name}?`, description: 'Stock is deducted and the sale is closed.', confirmLabel: 'Mark handed over' }))
      act.mutate({ kind: 'hand', s })
  }

  const cols: Column<Sale>[] = [
    { key: 'n', header: 'Sale', hideOnMobile: true, sortValue: (s) => s.created_at, cell: (s) => <div><p className="whitespace-nowrap font-semibold">{s.order_no}</p><p className="text-xs text-stone-500">{fmtDate(s.created_at)}{sheetNo(s) && ` · sheet ${sheetNo(s)}`}</p></div> },
    { key: 'c', header: 'Employee', sortValue: (s) => s.customer_name.toLowerCase(), cell: (s) => <div className="min-w-0">
      <p className="font-medium">{s.customer_name}</p><p className="truncate text-xs text-stone-500">{s.customer_email}</p>
      {/* on phones the sale number, payment and handover sit here instead of their own columns */}
      <p className="mt-1 text-xs text-stone-500 md:hidden">{s.order_no} · {fmtDate(s.created_at)}</p>
      <div className="mt-1 flex flex-wrap gap-1 md:hidden"><StatusBadge status={s.payment_status} />{handed(s) ? <Badge tone="green">Handed over</Badge> : <Badge>Not handed over</Badge>}</div>
    </div> },
    { key: 'd', header: 'Department', hideOnMobile: true, sortValue: (s) => s.department ?? '', cell: (s) => s.department ?? <span className="text-stone-400">—</span> },
    { key: 'b', header: 'Bought by', hideOnMobile: true, sortValue: (s) => props.name(s.buyer_property_id), cell: (s) => <Badge tone={buyerOf(s) === props.ho?.id ? undefined : 'blue'}>{props.name(s.buyer_property_id)}</Badge> },
    { key: 'q', header: 'Qty', className: 'text-center', sortValue: qty, cell: (s) => <span className="num font-semibold">{qty(s)}</span> },
    { key: 'a', header: 'Amount', className: 'text-right', sortValue: (s) => Number(s.total), cell: (s) => <span className="num whitespace-nowrap font-semibold">{money(s.total)}{shareOf(s) && <span className={`block text-xs font-medium ${shareOf(s)!.paid ? 'text-brand-700' : 'text-red-700'}`}>+ {money(shareOf(s)!.amount)} {shareOf(s)!.sponsor} {shareOf(s)!.paid ? 'paid' : 'owes'}</span>}</span> },
    { key: 'p', header: 'Payment', hideOnMobile: true, sortValue: (s) => s.payment_status, cell: (s) => <div className="flex flex-col items-start gap-0.5"><StatusBadge status={s.payment_status} />{verifiedPayment(s) && <span className="text-xs font-semibold text-brand-700">{verifiedPayment(s)!.receipt_no}</span>}</div> },
    { key: 'h', header: 'Handed over', hideOnMobile: true, sortValue: (s) => (handed(s) ? 1 : 0), cell: (s) => handed(s) ? <Badge tone="green">Yes</Badge> : <Badge>No</Badge> },
    { key: 'x', header: '', className: 'text-right', cell: (s) => (
      <div className="flex items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
        {mine(s) && !paid(s) && can('payments', 'create') && <Button size="sm" variant="secondary" onClick={() => pay(s)} disabled={act.isPending}><Banknote />Paid</Button>}
        {mine(s) && paid(s) && !handed(s) && can('orders', 'edit') && <Button size="sm" variant="secondary" onClick={() => handOver(s)} disabled={act.isPending}><HandCoins />Hand over</Button>}
        <Dropdown trigger={<Button size="icon" variant="ghost" className="size-8" aria-label="More actions"><MoreHorizontal /></Button>} items={[
          { label: <><Printer />Print receipt</>, onSelect: () => doc('receipt', undefined, s), hidden: !verifiedPayment(s) },
          { label: <><Mail />Open in Outlook</>, onSelect: () => void openInOutlook(s.id, { org, seller, cc: settings.data?.receipt_cc, text: settings.data?.receipt_email }).then(() => sales.refetch()).catch((e) => toast.error(errMsg(e))), hidden: !mine(s) || s.payment_status !== 'paid' || !can('payments', 'create') },
          { label: <><Send />Email invoice</>, onSelect: () => setEmailing(s), hidden: !sender || !mine(s) || s.payment_status !== 'paid' || !can('payments', 'create') },
          { label: <><FileText />{s.invoice_no ? `Reprint invoice ${s.invoice_no}` : 'Issue invoice'}</>, onSelect: () => doc('invoice', undefined, s), hidden: !mine(s) && !s.invoice_no },
          { label: <><Building2 />Change buyer's property</>, onSelect: () => setBuyerEdit(s), hidden: !hoStaff || !buyerReady || !can('orders', 'edit') },
          'sep',
          { label: <><ExternalLink />Open order</>, onSelect: () => nav(`/admin/orders/${s.id}`) },
        ]} />
      </div>) },
  ]

  async function exportList() {
    try {
      const cols = [{ header: 'Sale', key: 'order_no' }, { header: 'Sheet #', key: 'sheet' }, { header: 'Date', key: 'date' }, { header: 'Employee', key: 'customer_name', width: 28 },
        { header: 'Department', key: 'department', width: 22 }, { header: 'Bought by (property)', key: 'buyer', width: 22 }, { header: 'Email', key: 'customer_email', width: 30 }, { header: 'Qty', key: 'qty', width: 8 },
        { header: 'Amount (Rs)', key: 'total', money: true }, { header: 'Payment', key: 'payment' }, { header: 'Date paid', key: 'paid_on' }, { header: 'Receipt no', key: 'receipt' },
        { header: 'Handed over', key: 'handed' }, { header: 'Invoice', key: 'invoice_no' }, { header: 'Remarks', key: 'notes', width: 30 }]
      const data = (list: Sale[]) => list.map((s) => { const p = verifiedPayment(s); return { ...s, sheet: sheetNo(s) ?? '', date: s.created_at.slice(0, 10), qty: qty(s), buyer: props.name(s.buyer_property_id),
        payment: paid(s) ? 'Paid' : 'Pending', paid_on: p ? (p.collected_at ?? p.verified_at ?? '').slice(0, 10) : '', receipt: p?.receipt_no ?? '', handed: handed(s) ? 'Yes' : 'No' } })
      const summary: [string, number][] = [['Total qty', t.all.qty], ['Paid qty', t.paid.qty], ['Collected (Rs)', t.paid.amount], ['Outstanding (Rs)', t.due.amount], ['Handed over', t.handed.qty]]
      if (propView) summary.push(['Still to collect (qty)', t.due.qty], ['Still to hand over (qty)', waiting])
      else summary.push(['Taken from stores', hand.taken], ['In hand', hand.inHand], ['In stores', hand.stores])
      await exportExcel({ module: 'orders', title: !propView ? 'Staff sales' : `Staff sales - ${myProps}`, summary,
        sections: [{ heading: 'Sales', columns: cols, rows: data(rows) },
          { heading: 'By property (who bought; all money is Head Office welfare)', columns: [{ header: 'Property', key: 'property', width: 24 }, { header: 'Sales', key: 'sales', width: 8 }, { header: 'People', key: 'people', width: 8 },
            { header: 'Qty', key: 'qty', width: 8 }, { header: 'Value (Rs)', key: 'amount', money: true }, { header: 'Paid qty', key: 'paidQty', width: 10 }, { header: 'Collected (Rs)', key: 'collected', money: true },
            { header: 'Unpaid qty', key: 'dueQty', width: 10 }, { header: 'Outstanding (Rs)', key: 'due', money: true }, { header: 'Handed over', key: 'handed', width: 12 }],
            rows: byProperty.map((r) => ({ ...r, property: r.p.name })) },
{ heading: 'Pending by Dept', columns: cols.filter((c) => !['receipt', 'paid_on', 'handed'].includes(c.key)), rows: data(all.filter((s) => !paid(s)).sort((a, b) => (a.department ?? '').localeCompare(b.department ?? '') || a.customer_name.localeCompare(b.customer_name))) }] })
    } catch (e) { toast.error(errMsg(e)) }
  }

  return (
    <div>
      <PrintHeader org={org} title={TAB_TITLES[tab]} filters={tab === 'sales' ? [f.pay && (f.pay === 'paid' ? 'Paid only' : 'Pending only'), f.handed && (f.handed === 'yes' ? 'Handed over' : 'Not handed over'), f.dept].filter(Boolean) as string[] : []} />
      <div className="print:hidden"><PageHeader title="Staff sales" description={!propView ? (hoStaff ? 'Sales to employees at the office: record who bought what, take cash, issue receipts and invoices, and track handovers.'
            : 'Umbrella sales to staff at every property: who bought, who has paid, and what has been sent and handed over.')
          : `Umbrellas bought by ${myProps} staff: who ordered, who has paid, and how many are still to collect and hand over.`}
        actions={<>
          {all.length > 0 && <Button variant="outline" onClick={() => setShareOpen(true)}><Share2 />Share</Button>}
          <Button variant="outline" onClick={printPage}><Printer />Print</Button>
          {can('orders', 'export') && <Button variant="outline" onClick={exportList}><Download />Export Excel</Button>}
          {hoStaff && (can('orders', 'create') || can('inventory', 'edit')) && <Button variant="outline" onClick={() => setTakeOpen(true)}><PackagePlus />Take from stores</Button>}
          {(hoStaff || sellHere) && can('orders', 'create') && <Button onClick={() => setOpen(true)}><Plus />New sale</Button>}
        </>} /></div>
      {!hoStaff && <div className="mb-4 print:hidden"><Notice>{sellHere
        ? <>Staff sales are a <b>Head Office welfare project</b>. You record sales to <b>{properties[0].name}</b> staff, take their cash and hand over the umbrellas Head Office sent you
            ({ownInHand} in hand now). All the money belongs to Head Office welfare. You can see every property's sales; only Head Office changes the others.</>
        : <>Staff sales are a <b>Head Office welfare project</b>, so you can see every property's sales here. Head Office records the sales, receives the money, sends the umbrellas and hands them over; ask Head Office welfare to change anything.</>}</Notice></div>}
      {propView && <>
        <div className="mb-4 print:hidden"><Notice>{hoStaff
          ? <>Showing only the sales bought by <b>{myProps}</b> staff. The money is still Head Office welfare's. Choose Head Office in the header to see every staff sale.</>
          : <>Staff sales are a <b>Head Office welfare project</b>. You see only the sales bought by {myProps} staff. Head Office records the sales, receives the money and hands the items over; ask Head Office welfare to change anything.</>}</Notice></div>
        <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          <StatCard label={hoStaff ? `Ordered by ${myProps} staff` : 'Ordered by our staff'} value={`${t.all.qty} items`} icon={ShoppingBag} hint={`${people(new Set(all.map((s) => s.customer_name.toLowerCase())).size)} · ${money(t.all.amount)}`} />
          <StatCard label="Paid" value={`${t.paid.qty} items`} icon={Wallet} tone="gold" hint={`${money(t.paid.amount)} collected`} />
          <StatCard label="Still to collect" value={`${t.due.qty} items`} icon={Receipt} tone="red" hint={`${money(t.due.amount)} from ${people(new Set(all.filter((s) => !paid(s)).map((s) => s.customer_name.toLowerCase())).size)}`} />
          <StatCard label="Received from Head Office" value={`${received} items`} icon={PackagePlus} tone="blue"
            hint={`${sent.length} ${sent.length === 1 ? 'batch' : 'batches'}${t.all.qty > received ? ` · ${t.all.qty - received} still to come` : ''}`} />
          <StatCard label="Still to hand over" value={`${waiting} items`} icon={Package} hint={`${t.handed.qty} handed over so far`} />
        </div>
      </>}
      {!propView && <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Total sold" value={`${t.all.qty} items`} icon={ShoppingBag} hint={`${t.all.count} sales · ${money(t.all.amount)}`} />
        <StatCard label="Collected" value={money(t.paid.amount)} icon={Wallet} tone="gold" hint={`${t.paid.qty} items paid`} />
        <StatCard label="Outstanding" value={money(t.due.amount)} icon={Receipt} tone="red" hint={`${t.due.qty} items · ${t.due.count} people`} />
        <StatCard label={hoStaff ? 'In my hand' : 'With Head Office'} value={stock.error ? '—' : `${hand.inHand} items`} icon={Package} tone="blue"
          hint={stock.error ? 'Needs the latest database update (RUN_THIS_UPDATE_2.sql)' : <>{hand.props > 0 && `${hand.props} at properties · `}{hand.stores} in stores · {hand.handed} handed over
            {toTake > 0 && <><br /><span className="font-semibold text-red-700">{toTake} more needed from the stores for buyers waiting</span></>}</>} />
      </div>}
      {!propView && hoStaff && donated.qty > 0 && <Card className="mb-6 flex flex-wrap items-center gap-4 p-5">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-700"><Gift className="size-5" /></span>
        <div className="min-w-0 flex-1"><p className="flex flex-wrap items-center gap-2 font-semibold">Welfare donation: {donated.qty} items{seeProfit && ` at cost price, ${money(donated.cost)}`}<Badge tone="green">Paid by welfare</Badge></p>
          <p className="text-sm text-stone-500">Given on {fmtDate(gifts.data![0]!.created_at)}. Not counted as a sale, and already taken off the stock.</p></div>
        {can('members', 'view') && <Button asChild variant="outline" size="sm" className="print:hidden"><Link to="/admin/members/collections">Who paid for it</Link></Button>}
      </Card>}
      {shares.some((s) => !s.paid && all.some((x) => x.id === s.order_id)) && <div className="mb-6 print:hidden"><Notice tone="warn"><b>Owed by sponsors: {money(shares.filter((s) => !s.paid && all.some((x) => x.id === s.order_id)).reduce((n, s) => n + Number(s.amount), 0))}</b>
        {shares.filter((s) => !s.paid && all.some((x) => x.id === s.order_id)).map((s) => <button key={s.order_id} type="button" className="block cursor-pointer text-left underline" onClick={() => nav(`/admin/orders/${s.order_id}`)}>{s.sponsor} owes {money(s.amount)} for {s.customer_name} ({s.order_no})</button>)}</Notice></div>}
      {shareOpen && <ShareSalesDialog sales={all} props={byProperty.map((r) => r.p)} buyerOf={buyerOf} only={focus ? myProps : ''} onClose={() => setShareOpen(false)} />}
      <Tabs value={propView && (tab === 'property' || tab === 'profit') ? 'sales' : tab} onValueChange={(v) => setTab(v as Tab)}>
        <TabsList className="print:hidden"><TabsTrigger value="sales">{!propView ? 'All sales' : hoStaff ? 'Sales' : 'Our staff'}</TabsTrigger>{!propView && <TabsTrigger value="property">By property</TabsTrigger>}
          {issues.data?.ready && <TabsTrigger value="sent">{propView ? 'Received from Head Office' : 'Sent to properties'}</TabsTrigger>}<TabsTrigger value="pending">Pending by department</TabsTrigger>
          {!propView && hoStaff && seeProfit && <TabsTrigger value="profit">Profit</TabsTrigger>}</TabsList>
        <TabsContent value="sales">
          <Card className="print:hidden">
            <DataTable rows={rows} columns={cols} loading={sales.isLoading} error={sales.error} onRetry={() => sales.refetch()} rowKey={(s) => s.id} pageSize={50}
              onRowClick={(s) => nav(`/admin/orders/${s.id}`)} searchPlaceholder="Search name, email, receipt…"
              search={(s) => `${s.order_no} ${s.customer_name} ${s.customer_email} ${s.department ?? ''} ${verifiedPayment(s)?.receipt_no ?? ''} ${s.invoice_no ?? ''} ${sheetNo(s) ?? ''}`}
              toolbar={<>
                <Select className="w-auto" value={f.pay} onChange={(e) => setF({ ...f, pay: e.target.value })} aria-label="Payment"><option value="">Paid & pending</option><option value="paid">Paid</option><option value="due">Pending</option></Select>
                <Select className="w-auto" value={f.handed} onChange={(e) => setF({ ...f, handed: e.target.value })} aria-label="Handed over"><option value="">Any handover</option><option value="yes">Handed over</option><option value="no">Not handed over</option></Select>
                <Select className="w-auto" value={f.dept} onChange={(e) => setF({ ...f, dept: e.target.value })} aria-label="Department"><option value="">All departments</option>{depts.map((d) => <option key={d}>{d}</option>)}</Select>
                {!propView && buyerReady && <Select className="w-auto" value={f.buyer} onChange={(e) => setF({ ...f, buyer: e.target.value })} aria-label="Bought by"><option value="">Bought by any property</option>{byProperty.map((r) => <option key={r.p.id} value={r.p.id}>{r.p.name}</option>)}</Select>}
              </>} />
          </Card>
          <PrintSalesTable rows={rows} />
        </TabsContent>
        {!propView && <TabsContent value="property">
          <ByProperty rows={byProperty} total={t} ready={buyerReady} onPick={(id) => { setF({ pay: '', handed: '', dept: '', buyer: id }); setTab('sales') }} />
        </TabsContent>}
        {issues.data?.ready && <TabsContent value="sent">
          <SentToProperties batches={sent} propView={propView} name={props.name}
            summary={props.list.filter((p) => p.id !== props.ho?.id && (!propView || myIds.includes(p.id))).map((p) => {
              const got = sent.filter((b) => b.for_property_id === p.id).reduce((n, b) => n + b.qty, 0)
              const ordered = byProperty.find((r) => r.p.id === p.id)?.qty ?? 0
              return { p, sent: got, ordered, handed: byProperty.find((r) => r.p.id === p.id)?.handed ?? 0 }
            }).filter((r) => r.sent || r.ordered)} />
        </TabsContent>}
        {!propView && hoStaff && seeProfit && <TabsContent value="profit"><SalesProfit /></TabsContent>}
        <TabsContent value="pending"><PendingByDept sales={all.filter((s) => !paid(s))} mine={mine} onPay={can('payments', 'create') ? pay : undefined}
          onInvoice={(s) => doc('invoice', undefined, s)} /></TabsContent>
      </Tabs>
      {takeOpen && <TakeFromStoresDialog variants={variants.data ?? []} stock={stock.data ?? []} inval={inval} onClose={() => setTakeOpen(false)}
        forReady={issues.data?.ready ?? false} props={props.list} defaultFor={focus ?? props.ho?.id ?? ''} hoId={props.ho?.id ?? ''} />}
      {emailing && <EmailReceiptDialog order={emailing} inval={inval} onClose={() => setEmailing(null)} />}
      {buyerEdit && <BuyerDialog sale={buyerEdit} props={props.list} current={buyerOf(buyerEdit)} inval={inval} onClose={() => setBuyerEdit(null)} />}
      {open && <NewSaleDialog variants={variants.data ?? []} known={sales.data?.rows ?? []} inHand={inHand} onClose={() => setOpen(false)} inval={inval} buyerReady={buyerReady} props={props.list} hoId={props.ho?.id ?? ''}
        defaultBuyer={ownProp ?? focus ?? props.ho?.id ?? ''} lockBuyer={!!ownProp}
        onDone={(r) => { if (r.receipt_no) offerReceipt(r.receipt_no, r.order_id); else toast.success(`Sale ${r.order_no} saved`, { action: { label: 'Issue invoice', onClick: () => void doc('invoice', r.order_id) } }) }} />}
    </div>
  )
}

/** Batches Head Office took from its store and gave to a property, and how that compares with what the property's staff ordered. */
function SentToProperties({ batches, summary, propView, name }: { batches: Batch[]; summary: { p: Prop; sent: number; ordered: number; handed: number }[]; propView: boolean; name: (id: string | null | undefined) => string }) {
  const th = 'px-4 py-3 text-xs font-semibold text-stone-500'
  const td = 'px-4 py-3'
  return (
    <div className="space-y-3">
      <Notice>{propView
        ? <>Umbrellas Head Office sent to this property for its staff. They are still Head Office welfare stock.</>
        : <>Umbrellas are kept in the Head Office store. Each batch sent to a property is recorded here, and every property can see it. Send one with <b>Take from stores</b> and choose the property.</>}</Notice>
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead className="border-b border-ink/[0.06] text-left"><tr>
            <th className={th}>Property</th><th className={`${th} text-center`}>Ordered by staff</th><th className={`${th} text-center`}>{propView ? 'Received' : 'Sent'}</th>
            <th className={`${th} text-center`}>Still to send</th><th className={`${th} text-center`}>Handed over to staff</th></tr></thead>
          <tbody className="divide-y divide-ink/[0.06]">
            {summary.map((r) => (
              <tr key={r.p.id}>
                <td className={`${td} font-semibold`}>{r.p.name}</td>
                <td className={`${td} num text-center`}>{r.ordered}</td>
                <td className={`${td} num text-center font-display text-lg font-extrabold`}>{r.sent}</td>
                <td className={`${td} num text-center ${r.ordered > r.sent ? 'font-semibold text-red-700' : ''}`}>{Math.max(r.ordered - r.sent, 0)}</td>
                <td className={`${td} num text-center`}>{r.handed}</td>
              </tr>))}
            {!summary.length && <tr><td className={`${td} text-stone-500`} colSpan={5}>Nothing ordered or sent yet.</td></tr>}
          </tbody>
        </table>
      </Card>
      <Card className="overflow-x-auto">
        <CardHeader title={propView ? 'Batches received' : 'Batches sent'} description={`${batches.length} ${batches.length === 1 ? 'batch' : 'batches'}`} />
        <table className="w-full min-w-[560px] text-sm">
          <thead className="border-b border-ink/[0.06] text-left"><tr>
            <th className={th}>Date</th>{!propView && <th className={th}>Sent to</th>}<th className={`${th} text-center`}>Qty</th><th className={th}>Note</th></tr></thead>
          <tbody className="divide-y divide-ink/[0.06]">
            {batches.map((b) => (
              <tr key={b.id}>
                <td className={td}>{fmtDate(b.created_at)}</td>
                {!propView && <td className={`${td} font-semibold`}>{name(b.for_property_id)}</td>}
                <td className={`${td} num text-center font-semibold ${b.qty < 0 ? 'text-red-700' : ''}`}>{b.qty < 0 ? `${b.qty} (returned)` : b.qty}</td>
                <td className={`${td} text-stone-600`}>{b.note ?? '—'}</td>
              </tr>))}
            {!batches.length && <tr><td className={`${td} text-stone-500`} colSpan={4}>{propView ? 'Nothing received from Head Office yet.' : 'Nothing sent to a property yet.'}</td></tr>}
          </tbody>
        </table>
      </Card>
    </div>
  )
}

type PropRow = { p: Prop; sales: number; people: number; qty: number; amount: number; paidQty: number; collected: number; dueQty: number; due: number; handed: number }

/** How many each property's employees bought. Counting only: the money, cost and profit are all Head Office welfare's. */
function ByProperty({ rows, total, ready, onPick }: { rows: PropRow[]; total: { all: { qty: number; amount: number }; paid: { qty: number; amount: number }; due: { qty: number; amount: number }; handed: { qty: number } }
  ready: boolean; onPick: (propertyId: string) => void }) {
  const th = 'px-4 py-3 text-xs font-semibold text-stone-500'
  const td = 'px-4 py-3'
  return (
    <div className="space-y-3">
      <Notice>Staff sales are a <b>Head Office welfare project</b>. Employees from every property buy, but all the money, costs and profit belong to Head Office welfare. This breakdown only shows who bought how many.</Notice>
      {!ready && <Notice tone="warn">Run database update 0025 in Supabase to record each buyer's property. Until then every sale counts as Head Office.</Notice>}
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="border-b border-ink/[0.06] text-left"><tr>
            <th className={th}>Property</th><th className={`${th} text-center`}>People</th><th className={`${th} text-center`}>Qty bought</th><th className={`${th} text-right`}>Value</th>
            <th className={`${th} text-center`}>Paid qty</th><th className={`${th} text-right`}>Collected</th><th className={`${th} text-right`}>Outstanding</th><th className={`${th} text-center`}>Handed over</th></tr></thead>
          <tbody className="divide-y divide-ink/[0.06]">
            {rows.map((r) => (
              <tr key={r.p.id} className="cursor-pointer hover:bg-paper print:cursor-auto" onClick={() => onPick(r.p.id)}>
                <td className={`${td} font-semibold`}>{r.p.name}</td>
                <td className={`${td} num text-center`}>{r.people}</td>
                <td className={`${td} num text-center font-display text-lg font-extrabold`}>{r.qty}</td>
                <td className={`${td} num text-right`}>{money(r.amount)}</td>
                <td className={`${td} num text-center`}>{r.paidQty}</td>
                <td className={`${td} num text-right`}>{money(r.collected)}</td>
                <td className={`${td} num text-right ${r.due ? 'font-semibold text-red-700' : ''}`}>{money(r.due)}<span className="block text-xs font-normal text-stone-500">{r.dueQty} items</span></td>
                <td className={`${td} num text-center`}>{r.handed}</td>
              </tr>))}
          </tbody>
          <tfoot className="border-t-2 border-ink/20 font-bold"><tr>
            <td className={td}>All properties · Head Office welfare</td><td className={td} />
            <td className={`${td} num text-center font-display text-lg`}>{total.all.qty}</td><td className={`${td} num text-right`}>{money(total.all.amount)}</td>
            <td className={`${td} num text-center`}>{total.paid.qty}</td><td className={`${td} num text-right`}>{money(total.paid.amount)}</td>
            <td className={`${td} num text-right`}>{money(total.due.amount)}</td><td className={`${td} num text-center`}>{total.handed.qty}</td></tr></tfoot>
        </table>
      </Card>
      <p className="text-xs text-stone-500 print:hidden">Click a property to see its buyers.</p>
    </div>
  )
}

function BuyerDialog({ sale, props, current, inval, onClose }: { sale: Sale; props: Prop[]; current: string; inval: unknown[][]; onClose: () => void }) {
  const [p, setP] = useState(current)
  const save = useAction(() => rpc('set_staff_sale_buyer', { p_order: sale.id, p_property: p }), { success: 'Buyer\'s property updated', invalidate: inval, onDone: onClose })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Buyer's property" description={`${sale.order_no} · ${sale.customer_name}. This only changes the breakdown; the money stays with Head Office welfare.`}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={save.isPending} disabled={p === current} onClick={() => save.mutate()}>Save</Button></>}>
      <Field label="Bought by an employee of"><Select value={p} onChange={(e) => setP(e.target.value)}>{props.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></Field>
    </Dialog>
  )
}

function PendingByDept({ sales, mine, onPay, onInvoice }: { sales: Sale[]; mine: (s: Sale) => boolean; onPay?: (s: Sale) => void; onInvoice?: (s: Sale) => void }) {
  const groups = useMemo(() => {
    const m = new Map<string, Sale[]>()
    for (const s of sales) { const k = s.department ?? 'No department'; m.set(k, [...(m.get(k) ?? []), s]) }
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([dept, list]) => ({ dept, list: list.sort((a, b) => a.customer_name.localeCompare(b.customer_name)),
      people: new Set(list.map((s) => s.customer_name.toLowerCase())).size, qty: list.reduce((n, s) => n + qty(s), 0), amount: list.reduce((n, s) => n + Number(s.total), 0) }))
  }, [sales])
  if (!groups.length) return <Card><Notice>Everyone has paid. Nothing is pending.</Notice></Card>
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      {groups.map((g) => (
        <Card key={g.dept} className="print-keep">
          <CardHeader title={g.dept} description={`${g.people} people · ${g.qty} items`} action={<span className="num font-display text-xl font-extrabold">{money(g.amount)}</span>} />
          <ul className="divide-y divide-ink/[0.06] pb-2">
            {g.list.map((s) => (
              <li key={s.id} className="flex items-center gap-3 px-6 py-2.5 text-sm">
                <div className="min-w-0 flex-1"><Link to={`/admin/orders/${s.id}`} className="font-medium hover:underline">{s.customer_name}</Link><p className="truncate text-xs text-stone-500">{s.customer_email}</p></div>
                <span className="num w-8 text-center font-semibold">{qty(s)}</span>
                <span className="num w-24 text-right">{money(s.total)}</span>
                <span className="flex items-center gap-1.5 print:hidden">
                  {onInvoice && mine(s) && <Button size="sm" variant="ghost" onClick={() => onInvoice(s)} aria-label={`Invoice for ${s.customer_name}`}><FileText /></Button>}
                  {onPay && mine(s) && <Button size="sm" variant="secondary" onClick={() => onPay(s)}><Banknote />Paid</Button>}
                </span>
              </li>))}
          </ul>
        </Card>
      ))}
    </div>
  )
}

/** What a property still has from the batches Head Office sent it (0 for Head Office itself). */
function usePropertyHand(property: string | null, variantId: string) {
  const q = useQuery({ queryKey: ['counter-stock', 'property', property], enabled: !!property, retry: false,
    queryFn: () => rpc<{ variant_id: string; received: number; handed: number; in_hand: number }[]>('property_counter_stock', { p_property: property }) })
  return property ? Math.max(0, q.data?.find((r) => r.variant_id === variantId)?.in_hand ?? 0) : 0
}

/** A picture (or PDF) of who still has to pay, for everyone or for one property's WhatsApp group. */
function ShareSalesDialog({ sales, props, buyerOf, only, onClose }: { sales: Sale[]; props: Prop[]; buyerOf: (s: Sale) => string; only: string; onClose: () => void }) {
  const { can } = useAuth()
  const [prop, setProp] = useState('')
  const [who, setWho] = useState<'due' | 'all'>('due')
  const list = sales.filter((s) => !prop || buyerOf(s) === prop)
  // one line for each person, however many times they bought (by name and department: several people can share an email address)
  const people = new Map<string, { name: string; dept: string; qty: number; dueQty: number; total: number; owes: number }>()
  for (const s of [...list].sort((a, b) => a.customer_name.localeCompare(b.customer_name))) {
    const k = `${s.customer_name.trim().replace(/\s+/g, ' ')}|${s.department ?? ''}|${buyerOf(s)}`.toLowerCase()
    const p = people.get(k) ?? { name: s.customer_name, dept: s.department ?? props.find((x) => x.id === buyerOf(s))?.name ?? '', qty: 0, dueQty: 0, total: 0, owes: 0 }
    p.qty += qty(s); p.total += Number(s.total)
    if (!paid(s)) { p.owes += Number(s.total); p.dueQty += qty(s) }
    people.set(k, p)
  }
  const everyone = [...people.values()], debtors = everyone.filter((p) => p.owes > 0), rows = who === 'due' ? debtors : everyone
  const outstanding = debtors.reduce((n, p) => n + p.owes, 0), collected = everyone.reduce((n, p) => n + p.total, 0) - outstanding
  const items = [...new Set(list.flatMap((s) => s.order_items.map((i) => i.product_name)))], place = only || props.find((p) => p.id === prop)?.name
  const title = `${items.length === 1 ? `${items[0]} sales` : 'Staff sales'}${place ? ` - ${place}` : ''}`
  const count = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`
  const pdf = () => exportPdf({ module: 'orders', title, orgName: 'Welfare Society of Uga Resorts', summary: [['Collected', money(collected)], ['Still to pay', money(outstanding)], ['People still to pay', `${debtors.length} of ${everyone.length}`]],
    sections: [{ columns: [{ header: 'Employee', key: 'name' }, { header: 'Department', key: 'dept' }, { header: 'Items', key: 'qty' }, { header: 'Amount', key: 'total', money: true }, { header: 'Still to pay', key: 'owes', money: true }], rows }] })
  return (
    <SharePictureDialog onClose={onClose} onPdf={can('orders', 'export') ? pdf : undefined}
      picture={{ title, collected, outstanding, progress: `${everyone.length - debtors.length} of ${everyone.length} people have paid`,
        rows: rows.map((p) => ({ name: p.name, note: [p.dept, count(p.owes ? p.dueQty : p.qty)].filter(Boolean).join(' · '), owes: p.owes })) }}>
      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        {!only && <Field label="Whose staff"><Select value={prop} onChange={(e) => setProp(e.target.value)}><option value="">Everyone</option>{props.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>}
        <Field label="Show"><Select value={who} onChange={(e) => setWho(e.target.value as 'due' | 'all')}><option value="due">Only people who still owe</option><option value="all">Paid and not paid</option></Select></Field>
      </div>
    </SharePictureDialog>
  )
}

function TakeFromStoresDialog({ variants, stock, inval, onClose, forReady, props, defaultFor, hoId }: { variants: Variant[]; stock: StockRow[]; inval: unknown[][]; onClose: () => void
  forReady: boolean; props: Prop[]; defaultFor: string; hoId: string }) {
  // starts on the property picked in the header (Head Office otherwise)
  const [forProp, setForProp] = useState(defaultFor)
  const target = forProp || defaultFor
  const toProp = forReady && !!target && target !== hoId  // a batch given to a property, not kept at Head Office
  const toName = props.find((x) => x.id === target)?.name ?? ''
  const [v, setV] = useState(variants.find((x) => stock.some((s) => s.variant_id === x.id))?.id ?? variants[0]?.id ?? '')
  const [n, setN] = useState(10)
  const [giveBack, setGiveBack] = useState(false)
  const [note, setNote] = useState('')
  const row = stock.find((s) => s.variant_id === v)
  const atProp = usePropertyHand(toProp ? target : null, v)
  const variant = variants.find((x) => x.id === v)
  const hand = toProp ? atProp : row?.in_hand ?? 0
  const stores = row?.in_stores ?? variant?.stock_qty ?? 0
  const max = giveBack ? hand : stores
  const save = useAction(() => rpc<number>('take_from_stores', { p_variant: v, p_qty: giveBack ? -n : n, p_note: note, ...(forReady ? { p_for_property: target } : {}) }),
    { invalidate: inval, onDone: (left) => {
      toast.success(toProp ? (giveBack ? `Recorded ${n} returned by ${toName}.` : `Sent ${n} to ${toName}. ${toName} can now see this batch.`)
        : `${giveBack ? 'Returned' : 'Taken'} ${n}. You now have ${left} in hand.`); onClose() } })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={giveBack ? (toProp ? `Returned by ${toName}` : 'Return to stores') : toProp ? `Send to ${toName}` : 'Take from stores'}
      description={toProp ? `Record a batch leaving the Head Office store for ${toName} staff. ${toName} will see it under Received from Head Office.`
        : 'Record items you collect from the stores to sell, or give back. Buyers can only be handed items you have in hand.'}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button form="take-form" loading={save.isPending} disabled={!v || n < 1 || n > max}><PackagePlus />{giveBack ? 'Return' : toProp ? 'Send' : 'Take'} {n}</Button></>}>
      <form id="take-form" className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
        <Field label="Item" required className="sm:col-span-2">
          <Select value={v} onChange={(e) => setV(e.target.value)} required>
            {variants.map((x) => <option key={x.id} value={x.id}>{[x.products.name, x.size, x.colour].filter(Boolean).join(' · ')}</option>)}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-3 rounded-2xl bg-paper p-4 text-sm sm:col-span-2">
          <div><p className="text-stone-500">{toProp ? `At ${toName}` : 'In my hand'}</p><p className="num font-display text-2xl font-extrabold">{hand}</p></div>
          <div><p className="text-stone-500">In the stores</p><p className="num font-display text-2xl font-extrabold">{stores}</p></div>
        </div>
        {forReady && <Field label="Sending to" hint="Choose a property to record the batch as given to it. The stock stays Head Office's." className="sm:col-span-2">
          <Select value={target} onChange={(e) => setForProp(e.target.value)}>{props.map((x) => <option key={x.id} value={x.id}>{x.id === hoId ? 'Head Office (keep in my hand)' : x.name}</option>)}</Select>
        </Field>}
        <Field label="Quantity" required hint={`Up to ${max}`}><Input type="number" min={1} max={Math.max(1, max)} value={n} onChange={(e) => setN(Math.max(1, Number(e.target.value) || 1))} required /></Field>
        <Field label="Note"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={toProp ? 'e.g. Sent with the driver, received by …' : 'e.g. Collected from main stores'} /></Field>
        <div className="sm:col-span-2"><Checkbox label={toProp ? `${toName} is giving items back to the stores` : "I'm giving items back to the stores"} checked={giveBack} onChange={(e) => setGiveBack(e.target.checked)} /></div>
      </form>
    </Dialog>
  )
}

function NewSaleDialog({ variants, known, inHand, onClose, onDone, inval, buyerReady, props, hoId, defaultBuyer, lockBuyer }: { variants: Variant[]; known: Sale[]; inHand: (variantId: string) => number; onClose: () => void; inval: unknown[][]
  onDone: (r: { order_id: string; order_no: string; receipt_no: string | null }) => void; buyerReady: boolean; props: Prop[]; hoId: string; defaultBuyer: string
  /** a property's sales person: the buyer is always one of their own staff */ lockBuyer?: boolean }) {
  // starts on the property picked in the header (Head Office otherwise)
  const [buyer, setBuyer] = useState(defaultBuyer)
  const { can } = useAuth()
  const sellable = variants.filter((v) => v.products.status === 'active')
  const [v, setV] = useState(sellable[0]?.id ?? '')
  const [n, setN] = useState(1)
  const [c, setC] = useState({ full_name: '', email: '', department: '', phone: '' })
  const [paidNow, setPaidNow] = useState(true)
  const [handNow, setHandNow] = useState(true)
  const variant = sellable.find((x) => x.id === v)
  const avail = variant ? variant.stock_qty - variant.reserved_qty : 0
  // a property's staff can be served from the batch already at their property
  const atProp = usePropertyHand(!lockBuyer && buyer && buyer !== hoId ? buyer : null, v)
  const hand = (v ? Math.max(0, inHand(v)) : 0) + atProp
  const handing = paidNow && handNow
  const short = handing && n > hand
  const people = useMemo(() => { const m = new Map<string, Sale>(); for (const s of known) if (!m.has(s.customer_name.toLowerCase())) m.set(s.customer_name.toLowerCase(), s); return m }, [known])
  const depts = useMemo(() => [...new Set(known.map((s) => s.department).filter(Boolean) as string[])].sort(), [known])
  const save = useAction(() => rpc<{ order_id: string; order_no: string; receipt_no: string | null }>(buyerReady ? 'create_staff_sale' : 'create_counter_sale', {
    p: { customer: c, items: [{ variant_id: v, qty: n }], paid: paidNow, handed_over: paidNow && handNow, ...(buyerReady ? { buyer_property_id: buyer || hoId } : {}) } }),
    { invalidate: inval, onDone: (r) => { onDone(r); onClose() } })

  function pickName(name: string) {
    const hit = people.get(name.trim().toLowerCase())
    setC((x) => ({ ...x, full_name: name, ...(hit && !x.email ? { email: hit.customer_email } : {}), ...(hit && !x.department ? { department: hit.department ?? '' } : {}) }))
    if (hit?.buyer_property_id && !lockBuyer) setBuyer(hit.buyer_property_id)
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="New sale" description="Record a sale to an employee. Tick “Paid now” to take cash and issue the next office receipt."
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button form="sale-form" loading={save.isPending} disabled={!variant || n > avail || short}>{paidNow ? <><Banknote />Save & issue receipt</> : 'Save sale'}</Button></>}>
      <form id="sale-form" className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
        <Field label="Item" required className="sm:col-span-2">
          <Select value={v} onChange={(e) => setV(e.target.value)} required>
            {!sellable.length && <option value="">No active products. Add one under Products.</option>}
            {sellable.map((x) => <option key={x.id} value={x.id}>{[x.products.name, x.size, x.colour].filter(Boolean).join(' · ')} · {money(x.products.public_price)} · {inHand(x.id)} in hand · {x.stock_qty - x.reserved_qty} unsold</option>)}
          </Select>
        </Field>
        <Field label="Quantity" required hint={variant ? `Total ${money(variant.products.public_price * n)}` : undefined}>
          <Input type="number" min={1} max={Math.max(1, Math.min(100, avail))} value={n} onChange={(e) => setN(Math.max(1, Number(e.target.value) || 1))} required />
        </Field>
        <Field label="Department">
          <Input list="sale-depts" value={c.department} onChange={(e) => setC({ ...c, department: e.target.value })} placeholder="e.g. Finance" />
          <datalist id="sale-depts">{depts.map((d) => <option key={d} value={d} />)}</datalist>
        </Field>
        <Field label="Employee name" required>
          <Input list="sale-people" value={c.full_name} onChange={(e) => pickName(e.target.value)} required minLength={2} autoFocus />
          <datalist id="sale-people">{[...people.values()].map((s) => <option key={s.id} value={s.customer_name} />)}</datalist>
        </Field>
        <Field label="Email" required><Input type="email" value={c.email} onChange={(e) => setC({ ...c, email: e.target.value })} required /></Field>
        {lockBuyer && <p className="text-sm text-stone-600 sm:col-span-2">Bought by <b>{props.find((x) => x.id === defaultBuyer)?.name}</b> staff. The money goes to Head Office welfare.</p>}
        {buyerReady && !lockBuyer && (
          <Field label="Bought by (property)" className="sm:col-span-2" hint="Only for the breakdown. The money always goes to Head Office welfare.">
            <Select value={buyer || hoId} onChange={(e) => setBuyer(e.target.value)}>{props.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>
          </Field>
        )}
        {n > avail && <div className="sm:col-span-2"><Notice tone="warn">Only {avail} unsold. Add stock under Inventory first.</Notice></div>}
        {n <= avail && short && <div className="sm:col-span-2"><Notice tone="warn">{lockBuyer
          ? <>You have {hand} from Head Office still to hand over. Untick “Handed over now”, and hand it over when Head Office sends more.</>
          : <>You have {hand - atProp} in hand{atProp > 0 && ` and ${props.find((x) => x.id === buyer)?.name} has ${atProp}`}. Untick “Handed over now”, or use “Take from stores” first.</>}</Notice></div>}
        <div className="flex flex-col gap-2 rounded-2xl bg-paper p-4 sm:col-span-2">
          {can('payments', 'create') && <Checkbox label={<span><b>Paid now</b> in cash</span>} checked={paidNow} onChange={(e) => setPaidNow(e.target.checked)} />}
          {can('orders', 'edit') && <Checkbox label={<span><b>Handed over now</b></span>} checked={paidNow && handNow} disabled={!paidNow} onChange={(e) => setHandNow(e.target.checked)} />}
          <p className="text-xs text-stone-500">Leave “Paid now” unticked for people who will pay later; you can issue them an invoice.</p>
        </div>
      </form>
    </Dialog>
  )
}

/** Shown only on paper: organisation, report name, when it was printed and any filters. */
function PrintHeader({ org, title, filters }: { org: string; title: string; filters: string[] }) {
  return (
    <div className="mb-5 hidden border-b-2 border-ink pb-3 print:block">
      <p className="text-xs font-bold tracking-wide text-stone-500 uppercase">{org}</p>
      <div className="flex items-end justify-between gap-4">
        <h1 className="font-display text-2xl font-extrabold">Staff sales · {title}</h1>
        <p className="text-xs text-stone-500">Printed {new Date().toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</p>
      </div>
      {filters.length > 0 && <p className="mt-1 text-xs text-stone-600">Showing: {filters.join(' · ')}</p>}
    </div>
  )
}

/** Every row (the screen table shows 50 a page), laid out for A4. */
function PrintSalesTable({ rows }: { rows: Sale[] }) {
  const list = [...rows].sort((a, b) => (a.legacy_ref && b.legacy_ref ? Number(a.legacy_ref.replace(/\D/g, '')) - Number(b.legacy_ref.replace(/\D/g, '')) : a.created_at.localeCompare(b.created_at)))
  const tot = { qty: list.reduce((n, s) => n + qty(s), 0), amount: list.reduce((n, s) => n + Number(s.total), 0),
    paid: list.filter(paid).reduce((n, s) => n + Number(s.total), 0), handed: list.filter(handed).reduce((n, s) => n + qty(s), 0) }
  const th = 'border-b-2 border-ink px-1.5 py-1.5 text-left font-bold'
  const td = 'border-b border-stone-200 px-1.5 py-1 align-top'
  return (
    <table className="hidden w-full border-collapse text-[10px] leading-tight print:table">
      <thead><tr>
        <th className={th}>#</th><th className={th}>Date</th><th className={th}>Employee</th><th className={th}>Department</th>
        <th className={`${th} text-center`}>Qty</th><th className={`${th} text-right`}>Amount (Rs)</th><th className={th}>Payment</th>
        <th className={th}>Receipt</th><th className={th}>Handed over</th></tr></thead>
      <tbody>
        {list.map((s, i) => { const p = verifiedPayment(s); return (
          <tr key={s.id}>
            <td className={td}>{sheetNo(s)?.slice(1) ?? i + 1}</td>
            <td className={`${td} whitespace-nowrap`}>{fmtDate(s.created_at)}</td>
            <td className={td}><span className="font-semibold">{s.customer_name}</span><br /><span className="text-stone-500">{s.customer_email}</span></td>
            <td className={td}>{s.department ?? '—'}</td>
            <td className={`${td} num text-center`}>{qty(s)}</td>
            <td className={`${td} num text-right`}>{Number(s.total).toLocaleString('en-LK')}</td>
            <td className={td}>{paid(s) ? 'Paid' : 'Pending'}</td>
            <td className={td}>{p?.receipt_no ?? ''}</td>
            <td className={td}>{handed(s) ? 'Yes' : 'No'}</td>
          </tr>) })}
      </tbody>
      <tfoot><tr className="font-bold">
        <td className="border-t-2 border-ink px-1.5 py-1.5" colSpan={4}>Total · {list.length} sales · paid Rs {tot.paid.toLocaleString('en-LK')} · due Rs {(tot.amount - tot.paid).toLocaleString('en-LK')}</td>
        <td className="num border-t-2 border-ink px-1.5 py-1.5 text-center">{tot.qty}</td>
        <td className="num border-t-2 border-ink px-1.5 py-1.5 text-right">{tot.amount.toLocaleString('en-LK')}</td>
        <td className="border-t-2 border-ink px-1.5 py-1.5" colSpan={3}>{tot.handed} handed over</td>
      </tr></tfoot>
    </table>
  )
}