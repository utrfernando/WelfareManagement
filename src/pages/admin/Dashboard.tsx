import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, Banknote, Building2, CalendarClock, CalendarDays, ClipboardCheck, PiggyBank, ShoppingBag, TrendingDown, TrendingUp, Users } from 'lucide-react'
import { useAuth } from '@/lib/auth'
import { rpc, supabase, unwrap } from '@/lib/supabase'
import { Badge, Card, CardBody, CardHeader, EmptyState, LoadingBlock, StatCard, StatusBadge } from '@/components/ui'
import { Donut, GroupedBars, IncomeExpenseLine } from '@/components/charts'
import { PeriodFilter, usePeriod } from '@/components/PeriodFilter'
import { fmtDate, money } from '@/lib/utils'

export type FinanceSummary = {
  income: { event: number; general: number; membership: number; company?: number; total: number }
  expenses: { event: number; general: number; merchandise_operating: number; inventory_purchase: number; total: number }
  merchandise: { gross_sales: number; discounts: number; refunds: number; net_sales: number; cogs: number; gross_profit: number; operating_profit: number; orders: number }
  pending_expenses: { count: number; amount: number; reviewed: number }
  total_income: number; total_expenses: number; net_result: number; cash_balance: number | null
  /** money the company gave; not counted in total_income (absent until migration 0014 runs) */
  company_funding?: number; welfare_cost?: number
  budget?: number; remaining_budget?: number; budget_used_pct?: number | null; sponsors?: number; sponsor_pledged?: number; participants?: number; expected_income?: number
}

/** Bars for event charts: company funds sit apart from the event's own income */
export const EVENT_BARS = [{ key: 'budget', name: 'Budget', color: '#d9d8d2' }, { key: 'company', name: 'Company funds', color: '#0ea5e9' },
  { key: 'income', name: 'Welfare income', color: '#0f7745' }, { key: 'expenses', name: 'Expenses', color: '#ef4444' }]

function greeting() {
  const h = new Date().getHours()
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}
function daysUntil(date: string) {
  const d = Math.ceil((new Date(date + 'T00:00:00').getTime() - Date.now()) / 86_400_000)
  return d <= 0 ? '(today)' : d === 1 ? '(tomorrow)' : `(in ${d} days)`
}

export default function Dashboard() {
  const { staff, can, canAny, access, viewProperty } = useAuth()
  const [period, setPeriod] = usePeriod()
  const finance = canAny(['financial_management', 'view'], ['reports', 'view'])
  const stats = useQuery({ queryKey: ['dashboard-stats', viewProperty], queryFn: () => rpc<Record<string, number | null>>('dashboard_stats', { p_property: viewProperty }) })
  const summary = useQuery({ enabled: finance, queryKey: ['fin-summary', viewProperty, period.from, period.to],
    queryFn: () => rpc<FinanceSummary>('finance_summary', { p_from: period.from, p_to: period.to, p_event: null, p_property: viewProperty }) })
  const trend = useQuery({ enabled: finance, queryKey: ['trend', viewProperty, period.from, period.to],
    queryFn: () => rpc<{ month: string; income: number; company?: number; expenses: number; merchandise: number }[]>('monthly_trend', { p_from: period.from, p_to: period.to, p_property: viewProperty }) })
  const evFin = useQuery({ enabled: finance, queryKey: ['event-fin', viewProperty, period.from, period.to],
    queryFn: () => rpc<{ event_id: string; name: string; income: number; company?: number; expenses: number; budget: number }[]>('event_financials', { p_from: period.from, p_to: period.to, p_property: viewProperty }) })
  const merch = useQuery({ enabled: canAny(['reports', 'view'], ['merchandise', 'view']), queryKey: ['merch-perf', viewProperty, period.from, period.to],
    queryFn: () => rpc<{ name: string; net: number; cogs: number; qty_sold: number }[]>('merchandise_performance', { p_from: period.from, p_to: period.to, p_property: viewProperty }) })
  const upcoming = useQuery({ queryKey: ['upcoming-events', viewProperty], queryFn: async () => {
    let q = supabase.from('events').select('id,name,kind,status,start_date,venue').gte('end_date', new Date().toISOString().slice(0, 10)).neq('status', 'cancelled')
    if (viewProperty) q = q.eq('property_id', viewProperty)
    return unwrap(await q.order('start_date').limit(6))
  } })
  const recentTx = useQuery({ enabled: finance, queryKey: ['recent-tx', viewProperty], queryFn: async () => {
    let iq = supabase.from('income_transactions').select('id,txn_no,amount,txn_date,status,description')
    let eq = supabase.from('expense_transactions').select('id,txn_no,amount,expense_date,status,description')
    if (viewProperty) { iq = iq.eq('property_id', viewProperty); eq = eq.eq('property_id', viewProperty) }
    const [i, e] = await Promise.all([iq.order('created_at', { ascending: false }).limit(5), eq.order('created_at', { ascending: false }).limit(5)])
    return [...unwrap(i).map((x) => ({ ...x, type: 'income', date: x.txn_date })), ...unwrap(e).map((x) => ({ ...x, type: 'expense', date: x.expense_date }))]
      .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6)
  } })
  const recentOrders = useQuery({ enabled: can('orders'), queryKey: ['recent-orders'], queryFn: async () =>
    unwrap(await supabase.from('orders').select('id,order_no,customer_name,total,status,payment_status,created_at').order('created_at', { ascending: false }).limit(6)) })

  const s = summary.data
  const st = stats.data ?? {}
  const nextEvent = upcoming.data?.[0]
  return (
    <div className="space-y-6">
      <section className="rounded-[28px] bg-brand-700 px-6 py-8 text-white sm:px-10 sm:py-10">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="text-sm font-semibold text-brand-100">{greeting()}</p>
            <h1 className="mt-1 font-display text-[44px] leading-[0.95] font-extrabold sm:text-[64px]">Welcome, {staff?.full_name.split(' ')[0] ?? ''}.</h1>
            <p className="mt-4 max-w-xl text-[15px] text-brand-50">
              {access?.positions?.length ? `${access.positions.map((p) => p.position).join(', ')} · ${access.positions[0]!.term}` : staff?.role_name}
              {nextEvent && <> · Next up: <Link to={`/admin/events/${nextEvent.id}`} className="font-semibold text-white underline decoration-gold-400 decoration-2 underline-offset-4">{nextEvent.name}</Link> {daysUntil(nextEvent.start_date)}</>}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(st.to_review || st.to_approve) ? <Link to="/admin/approvals" className="inline-flex h-10 items-center gap-2 rounded-full bg-gold-400 px-5 text-sm font-semibold text-ink transition-colors hover:bg-gold-300">
              <ClipboardCheck className="size-4" />{(st.to_review ?? 0) + (st.to_approve ?? 0)} awaiting approval</Link> : null}
            {finance && <div className="text-ink [&_input]:border-transparent [&_select]:border-transparent [&_span]:text-white/80"><PeriodFilter value={period} onChange={setPeriod} /></div>}
          </div>
        </div>
      </section>

      {finance && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          <StatCard label="Welfare income" value={s ? money(s.total_income) : '…'} icon={TrendingUp} hint="What the fund earned: merchandise sales and own income" />
          <StatCard label="Company funds" value={s ? money(s.company_funding ?? 0) : '…'} icon={Building2} tone="blue" hint="Paid by the company for welfare costs; not income" />
          <StatCard label="Total welfare expenses" value={s ? money(s.total_expenses) : '…'} icon={TrendingDown} tone="red"
            hint={s && s.welfare_cost != null ? `${money(s.welfare_cost)} after company funds` : 'Approved expenses only'} />
          <StatCard label="Available balance" value={s ? money(s.cash_balance) : '…'} icon={PiggyBank} tone="gold" hint={`As at ${fmtDate(period.to)}`} />
          <StatCard label="Merchandise revenue" value={s ? money(s.merchandise.net_sales) : '…'} icon={Banknote} tone="blue" hint={s ? `${s.merchandise.orders} paid orders · gross profit ${money(s.merchandise.gross_profit)}` : ''} />
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Active events" value={st.active_events ?? '…'} icon={CalendarDays} />
        <StatCard label="Upcoming events" value={st.upcoming_events ?? '…'} icon={CalendarClock} tone="blue" />
        {(st.to_review != null || st.to_approve != null) && (
          <Link to="/admin/approvals"><StatCard label="Pending expense approvals" value={(st.to_review ?? 0) + (st.to_approve ?? 0)} icon={ClipboardCheck} tone="gold"
            hint={`${st.to_review ?? 0} to review · ${st.to_approve ?? 0} to approve`} /></Link>
        )}
        {st.open_orders != null && <Link to="/admin/orders"><StatCard label="Open merchandise orders" value={st.open_orders} icon={ShoppingBag} hint={st.payments_to_verify ? `${st.payments_to_verify} payments to verify` : undefined} /></Link>}
        {st.members != null && <Link to="/admin/members"><StatCard label="Active members" value={st.members} icon={Users} /></Link>}
        {!!st.low_stock && <Link to="/admin/inventory"><StatCard label="Low-stock variants" value={st.low_stock} icon={AlertTriangle} tone="red" /></Link>}
        {st.my_pending_expenses != null && st.my_pending_expenses > 0 && <StatCard label="My expenses awaiting decision" value={st.my_pending_expenses} icon={ClipboardCheck} />}
      </div>

      {finance && (
        <div className="grid gap-4 xl:grid-cols-3">
          <Card className="xl:col-span-2">
            <CardHeader title="Monthly income vs expenses" description="Approved figures; merchandise shown as net sales" />
            <CardBody>{trend.isLoading ? <LoadingBlock /> : <IncomeExpenseLine data={(trend.data ?? []).map((t) => ({
              label: new Date(t.month).toLocaleDateString('en-GB', { month: 'short', year: '2-digit' }), income: Number(t.income), company: Number(t.company ?? 0), expenses: Number(t.expenses), merchandise: Number(t.merchandise) }))} />}</CardBody>
          </Card>
          <Card>
            <CardHeader title="Welfare financial overview" />
            <CardBody>{s && <Donut data={[
              { name: 'Event income', value: Number(s.income.event) }, { name: 'General income', value: Number(s.income.general) },
              { name: 'Membership', value: Number(s.income.membership) }, { name: 'Merchandise (net)', value: Number(s.merchandise.net_sales) },
              { name: 'Company funds', value: Number(s.company_funding ?? 0) },
              { name: 'Event expenses', value: Number(s.expenses.event) }, { name: 'General expenses', value: Number(s.expenses.general) },
            ]} />}</CardBody>
          </Card>
          <Card className="xl:col-span-2">
            <CardHeader title="Event-wise income and expenses" />
            <CardBody>{evFin.data?.length ? <GroupedBars data={evFin.data.map((e) => ({ label: e.name, income: Number(e.income), company: Number(e.company ?? 0), expenses: Number(e.expenses), budget: Number(e.budget) }))}
              bars={EVENT_BARS} />
              : <EmptyState title="No event finances in this period" />}</CardBody>
          </Card>
          <Card>
            <CardHeader title="Merchandise sales performance" />
            <CardBody>{merch.data?.some((m) => Number(m.net) > 0) ? <GroupedBars height={260}
              data={merch.data.filter((m) => Number(m.net) > 0).slice(0, 6).map((m) => ({ label: m.name, net: Number(m.net), cogs: Number(m.cogs) }))}
              bars={[{ key: 'net', name: 'Net sales', color: '#f9c22e' }, { key: 'cogs', name: 'Cost of goods', color: '#0d0f0e' }]} />
              : <EmptyState title="No paid sales in this period" />}</CardBody>
          </Card>
        </div>
      )}

      <div className="grid gap-4 xl:grid-cols-3">
        <Card>
          <CardHeader title="Upcoming events" action={<Link to="/admin/events" className="rounded-full bg-paper px-3 py-1 text-xs font-semibold text-ink hover:bg-ink hover:text-white">All events</Link>} />
          {upcoming.isLoading ? <LoadingBlock rows={3} /> : !upcoming.data?.length ? <EmptyState title="No upcoming events" /> : (
            <ul className="divide-y divide-ink/[0.06]">
              {upcoming.data.map((e) => {
                const d = new Date(e.start_date + 'T00:00:00')
                return (
                  <li key={e.id}><Link to={`/admin/events/${e.id}`} className="flex items-center gap-3 px-6 py-3 hover:bg-paper">
                    <div className="w-12 rounded-xl bg-ink py-1.5 text-center text-white">
                      <p className="text-[10px] font-semibold uppercase text-gold-400">{d.toLocaleDateString('en-GB', { month: 'short' })}</p>
                      <p className="font-display text-lg leading-none font-extrabold">{d.getDate()}</p>
                    </div>
                    <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{e.name}</p><p className="truncate text-xs text-stone-500">{e.venue ?? 'Venue TBC'}</p></div>
                    <StatusBadge status={e.status} />
                  </Link></li>
                )
              })}
            </ul>
          )}
        </Card>
        {finance && (
          <Card>
            <CardHeader title="Recent transactions" action={<Link to="/admin/finance" className="rounded-full bg-paper px-3 py-1 text-xs font-semibold text-ink hover:bg-ink hover:text-white">View all</Link>} />
            {!recentTx.data?.length ? <EmptyState title="No transactions yet" /> : (
              <ul className="divide-y divide-ink/[0.06]">
                {recentTx.data.map((t) => (
                  <li key={t.id} className="flex items-center gap-3 px-6 py-3">
                    <Badge tone={t.type === 'income' ? 'green' : 'red'}>{t.type}</Badge>
                    <div className="min-w-0 flex-1"><p className="truncate text-sm">{t.description}</p><p className="text-xs text-stone-500">{t.txn_no} · {fmtDate(t.date)}</p></div>
                    <div className="text-right"><p className="num text-sm font-medium">{money(t.amount)}</p><StatusBadge status={t.status} /></div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}
        {can('orders') && (
          <Card>
            <CardHeader title="Recent merchandise orders" action={<Link to="/admin/orders" className="rounded-full bg-paper px-3 py-1 text-xs font-semibold text-ink hover:bg-ink hover:text-white">All orders</Link>} />
            {!recentOrders.data?.length ? <EmptyState title="No orders yet" /> : (
              <ul className="divide-y divide-ink/[0.06]">
                {recentOrders.data.map((o) => (
                  <li key={o.id}><Link to={`/admin/orders/${o.id}`} className="flex items-center gap-3 px-6 py-3 hover:bg-paper">
                    <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{o.order_no}</p><p className="truncate text-xs text-stone-500">{o.customer_name}</p></div>
                    <div className="text-right"><p className="num text-sm">{money(o.total)}</p><StatusBadge status={o.status} /></div>
                  </Link></li>
                ))}
              </ul>
            )}
          </Card>
        )}
      </div>
    </div>
  )
}
