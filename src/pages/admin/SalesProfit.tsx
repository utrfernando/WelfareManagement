/* Profit for staff (counter) sales: what was spent on stock, what has come back, and what each sale earns. */
import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Coins, PiggyBank, Scale, TrendingUp } from 'lucide-react'
import { sponsorShares } from '@/lib/salesDocs'
import { supabase, unwrap } from '@/lib/supabase'
import { Card, CardHeader, Notice, Spinner, StatCard } from '@/components/ui'
import { money } from '@/lib/utils'

type Item = { order_id: string; share?: number; shareIn?: number; variant_id: string; qty: number; line_total: number; unit_cost: number | null; product_name: string
  orders: { status: string; payment_status: string; department: string | null } }
type Variant = { id: string; avg_cost: number; stock_qty: number; reserved_qty: number; products: { name: string; public_price: number } }
type Move = { variant_id: string; qty_change: number; unit_cost: number | null; reason: string | null }
const isDonation = (m: Move) => /^welfare donation/i.test(m.reason ?? '')

export function SalesProfit() {
  // Head Office welfare activity: always every staff sale, whatever property is chosen in the header
  const q = useQuery({
    queryKey: ['staff-sales-profit'],
    queryFn: async () => {
      const items = unwrap(await supabase.from('order_items').select('order_id, variant_id, qty, line_total, unit_cost, product_name, orders!inner(status, payment_status, department, channel)')
        .eq('orders.channel', 'counter').neq('orders.status', 'cancelled').limit(10000)) as unknown as Item[]
      // the whole share sits on the first item of its order
      for (const s of await sponsorShares()) { const i = items.find((x) => x.order_id === s.order_id); if (i) { i.share = Number(s.amount); i.shareIn = s.paid ? i.share : 0 } }
      const ids = [...new Set(items.map((i) => i.variant_id))]
      if (!ids.length) return { items, variants: [] as Variant[], moves: [] as Move[] }
      const variants = unwrap(await supabase.from('product_variants').select('id, avg_cost, stock_qty, reserved_qty, products(name, public_price)').in('id', ids)) as unknown as Variant[]
      // stock received, less adjustments marked as corrections to a purchase (damaged or lost stock was still paid for),
      // and adjustments marked as welfare donations, which are listed on their own line
      const moves = unwrap(await supabase.from('inventory_movements').select('variant_id, qty_change, unit_cost, reason').in('variant_id', ids).or('movement_type.eq.stock_in,and(movement_type.eq.adjustment,reason.ilike."purchase correction*"),and(movement_type.eq.adjustment,reason.ilike."welfare donation*")').limit(10000)) as Move[]
      return { items, variants, moves }
    },
  })

  const r = useMemo(() => {
    if (!q.data) return null
    const { items, variants, moves } = q.data
    const vmap = new Map(variants.map((v) => [v.id, v]))
    const cost = (i: Item) => i.qty * Number(i.unit_cost ?? vmap.get(i.variant_id)?.avg_cost ?? 0)
    const sum = (list: Item[], received = false) => {
      const qty = list.reduce((n, i) => n + i.qty, 0), revenue = list.reduce((n, i) => n + Number(i.line_total) + ((received ? i.shareIn : i.share) ?? 0), 0), c = list.reduce((n, i) => n + cost(i), 0)
      return { qty, revenue, cost: c, profit: revenue - c, margin: revenue ? (revenue - c) / revenue : 0 }
    }
    const paid = items.filter((i) => i.orders.payment_status === 'paid')
    const buys = moves.filter((m) => !isDonation(m)), gifts = moves.filter(isDonation)
    const donated = gifts.reduce((a, m) => ({ qty: a.qty - m.qty_change, cost: a.cost - m.qty_change * Number(m.unit_cost ?? vmap.get(m.variant_id)?.avg_cost ?? 0) }), { qty: 0, cost: 0 })
    const bought = { qty: buys.reduce((n, m) => n + m.qty_change, 0), cost: buys.reduce((n, m) => n + m.qty_change * Number(m.unit_cost ?? 0), 0) }
    const unsold = variants.reduce((a, v) => { const n = v.stock_qty - v.reserved_qty; return { qty: a.qty + n, cost: a.cost + n * Number(v.avg_cost), value: a.value + n * Number(v.products.public_price) } }, { qty: 0, cost: 0, value: 0 })
    const depts = new Map<string, Item[]>()
    for (const i of items) { const k = i.orders.department ?? 'No department'; depts.set(k, [...(depts.get(k) ?? []), i]) }
    const byDept = [...depts.entries()].map(([dept, list]) => ({ dept, all: sum(list), paid: sum(list.filter((i) => i.orders.payment_status === 'paid'), true) })).sort((a, b) => b.all.profit - a.all.profit)
    const all = sum(items), collected = sum(paid, true)
    const early = items.filter((i) => i.orders.payment_status !== 'paid').reduce((n, i) => n + (i.shareIn ?? 0), 0) // sponsor paid before the buyer
    const cashIn = collected.revenue + early, sponsorOwes = items.reduce((n, i) => n + (i.share ?? 0) - (i.shareIn ?? 0), 0)
    return { all, collected, cashIn, sponsorOwes, owed: all.revenue - cashIn - sponsorOwes, bought, donated, unsold, byDept,
      // welfare donations are paid for by the members, so sales only have to earn back the rest
      toRecover: bought.cost - donated.cost, ifAllSold: all.revenue + unsold.value - (bought.cost - donated.cost), cashPosition: cashIn - (bought.cost - donated.cost) }
  }, [q.data])

  if (q.isLoading) return <div className="flex justify-center py-16"><Spinner className="size-7" /></div>
  if (q.error) return <Card><Notice tone="warn">Could not load the profit figures. Cost prices need permission to view inventory.</Notice></Card>
  if (!r || !r.all.qty) return <Card><Notice>No staff sales yet.</Notice></Card>
  const pct = (n: number) => `${(n * 100).toFixed(1)}%`

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Profit on all sales" value={money(r.all.profit)} icon={TrendingUp} tone="green" hint={`${r.all.qty} sold · ${pct(r.all.margin)} margin`} />
        <StatCard label="Profit already collected" value={money(r.collected.profit)} icon={Coins} tone="gold" hint={`on ${r.collected.qty} paid items`} />
        <StatCard label="Cash still to recover" value={money(Math.max(0, -r.cashPosition))} icon={Scale} tone={r.cashPosition >= 0 ? 'green' : 'red'}
          hint={r.cashPosition >= 0 ? `Stock fully paid back, ${money(r.cashPosition)} ahead` : `${r.donated.qty ? 'To recover' : 'Spent'} ${money(r.toRecover)} · collected ${money(r.cashIn)}`} />
        <StatCard label="Profit if all stock sells" value={money(r.ifAllSold)} icon={PiggyBank} tone="blue" hint={`${r.unsold.qty} unsold items left`} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Profit and loss" description="Selling price minus purchase cost of the items sold." />
          <Lines rows={[
            ['Sales (all, paid or not)', money(r.all.revenue)],
            ['Cost of items sold', `− ${money(r.all.cost)}`],
            ['Gross profit', money(r.all.profit), 'strong'],
            ['of which collected in cash', money(r.collected.profit)],
            [r.sponsorOwes ? 'of which still owed by buyers and sponsors' : 'of which still owed by buyers', money(r.all.profit - r.collected.profit)],
          ]} />
        </Card>
        <Card>
          <CardHeader title="Stock and cash" description="What was spent on stock and how much has come back." />
          <Lines rows={[
            [`Stock bought (${r.bought.qty} items)`, money(r.bought.cost)],
            ...(r.donated.qty ? [[`Less: donated, paid by members (${r.donated.qty} items at cost)`, `− ${money(r.donated.cost)}`], ['Cost to recover from sales', money(r.toRecover), 'strong']] as [string, string, 'strong'?][] : []),
            ['Cash collected so far', money(r.cashIn)],
            ['Still owed by buyers', money(r.owed)],
            ...(r.sponsorOwes ? [['Still owed by sponsors (Head Office)', money(r.sponsorOwes)] as [string, string]] : []),
            [`Unsold stock (${r.unsold.qty} items) at cost`, money(r.unsold.cost)],
            ['Unsold stock at selling price', money(r.unsold.value)],
            [r.cashPosition >= 0 ? 'Cash ahead of spend' : 'Cash still to recover', money(Math.abs(r.cashPosition)), 'strong'],
          ]} />
        </Card>
      </div>

      <Card>
        <CardHeader title="Profit by department" />
        <div className="overflow-x-auto px-2 pb-3">
          <table className="w-full text-sm">
            <thead><tr className="border-b-[1.5px] border-ink/10 text-left text-xs font-semibold uppercase tracking-wide text-stone-500">
              <th className="px-4 py-2.5">Department</th><th className="px-4 py-2.5 text-center">Items</th><th className="px-4 py-2.5 text-right">Sales</th>
              <th className="px-4 py-2.5 text-right">Cost</th><th className="px-4 py-2.5 text-right">Profit</th><th className="px-4 py-2.5 text-right">Collected</th></tr></thead>
            <tbody className="divide-y divide-ink/[0.06]">
              {r.byDept.map((d) => (
                <tr key={d.dept}>
                  <td className="px-4 py-2.5 font-medium">{d.dept}</td>
                  <td className="num px-4 py-2.5 text-center">{d.all.qty}</td>
                  <td className="num px-4 py-2.5 text-right">{money(d.all.revenue)}</td>
                  <td className="num px-4 py-2.5 text-right text-stone-500">{money(d.all.cost)}</td>
                  <td className="num px-4 py-2.5 text-right font-semibold text-brand-700">{money(d.all.profit)}</td>
                  <td className="num px-4 py-2.5 text-right">{money(d.paid.revenue)}</td>
                </tr>))}
            </tbody>
            <tfoot><tr className="border-t-[1.5px] border-ink/10 font-semibold">
              <td className="px-4 py-2.5">Total</td><td className="num px-4 py-2.5 text-center">{r.all.qty}</td><td className="num px-4 py-2.5 text-right">{money(r.all.revenue)}</td>
              <td className="num px-4 py-2.5 text-right">{money(r.all.cost)}</td><td className="num px-4 py-2.5 text-right text-brand-700">{money(r.all.profit)}</td>
              <td className="num px-4 py-2.5 text-right">{money(r.collected.revenue)}</td></tr></tfoot>
          </table>
        </div>
      </Card>
    </div>
  )
}

function Lines({ rows }: { rows: [string, string, 'strong'?][] }) {
  return (
    <dl className="divide-y divide-ink/[0.06] px-6 pb-4">
      {rows.map(([k, v, s]) => (
        <div key={k} className={`flex items-baseline justify-between gap-4 py-2.5 text-sm ${s ? 'font-bold text-ink' : ''}`}>
          <dt className={s ? '' : 'text-stone-600'}>{k}</dt><dd className={`num ${s ? 'text-lg' : ''}`}>{v}</dd>
        </div>))}
    </dl>
  )
}
