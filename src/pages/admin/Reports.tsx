import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Download, FileSpreadsheet, FileText } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/lib/auth'
import { rpc } from '@/lib/supabase'
import { useCategories, useEventsList, useOrgName } from '@/lib/hooks'
import { exportExcel, exportPdf, type ExportSection } from '@/lib/export'
import { Button, Card, CardBody, CardHeader, DataTable, LoadingBlock, Notice, PageHeader, Select, StatCard, Tabs, TabsContent, TabsList, TabsTrigger, type Column } from '@/components/ui'
import { Donut, GroupedBars, IncomeExpenseLine } from '@/components/charts'
import { PeriodFilter, usePeriod } from '@/components/PeriodFilter'
import { isCompanyFunds, PAYMENT_METHODS, useTransactions, type Txn } from '@/components/finance'
import { errMsg, fmtDate, money, titleCase } from '@/lib/utils'
import { EVENT_BARS, type FinanceSummary } from './Dashboard'

type EvFin = { event_id: string; name: string; kind: string; status: string; start_date: string; budget: number; expected_income: number; income: number; company?: number; welfare_cost?: number; expenses: number; pending_expenses: number; remaining_budget: number; surplus: number }
type Merch = { product_id: string; code: string; name: string; category: string; qty_sold: number; gross: number; discounts: number; net: number; cogs: number; stock_on_hand: number; stock_value: number }

export default function Reports() {
  const { can, viewProperty } = useAuth()
  const org = useOrgName()
  const [period, setPeriod] = usePeriod()
  const [f, setF] = useState({ event: '', category: '', method: '', status: 'approved' })
  const events = useEventsList()
  const cats = useCategories()
  const evId = f.event && f.event !== 'general' ? f.event : null
  const summary = useQuery({ queryKey: ['fin-summary', viewProperty, period.from, period.to, evId], queryFn: () => rpc<FinanceSummary>('finance_summary', { p_from: period.from, p_to: period.to, p_event: evId, p_property: evId ? null : viewProperty }) })
  const trend = useQuery({ queryKey: ['trend', viewProperty, period.from, period.to], queryFn: () => rpc<{ month: string; income: number; company?: number; expenses: number; merchandise: number }[]>('monthly_trend', { p_from: period.from, p_to: period.to, p_property: viewProperty }) })
  const evFin = useQuery({ queryKey: ['event-fin', viewProperty, period.from, period.to], queryFn: () => rpc<EvFin[]>('event_financials', { p_from: period.from, p_to: period.to, p_property: viewProperty }) })
  const merch = useQuery({ queryKey: ['merch-perf', viewProperty, period.from, period.to], queryFn: () => rpc<Merch[]>('merchandise_performance', { p_from: period.from, p_to: period.to, p_property: viewProperty }) })
  const txq = useTransactions()
  const txns = (txq.data ?? []).filter((t) => t.date >= period.from && t.date <= period.to && (!f.event || (f.event === 'general' ? !t.event_id : t.event_id === f.event))
    && (!f.category || t.category_id === f.category) && (!f.method || t.payment_method === f.method) && (!f.status || t.status === f.status))
  const s = summary.data

  function statementRows(): [string, string][] {
    if (!s) return []
    return [
      ['INCOME', ''], ['Event income', money(s.income.event)], ['General welfare income', money(s.income.general)], ['Membership income', money(s.income.membership)],
      ['Merchandise gross sales', money(s.merchandise.gross_sales)], ['Less: discounts', `(${money(s.merchandise.discounts)})`], ['Less: refunds', `(${money(s.merchandise.refunds)})`],
      ['Merchandise net sales', money(s.merchandise.net_sales)], ['Total welfare income', money(s.total_income)], ['', ''],
      ['COMPANY FUNDS (not income)', ''], ['Paid by the company for welfare costs', money(s.company_funding ?? 0)], ['', ''],
      ['EXPENSES', ''], ['Event expenses', money(s.expenses.event)], ['General welfare expenses', money(s.expenses.general)],
      ['Merchandise operating expenses', money(s.expenses.merchandise_operating)], ['Merchandise stock purchases', money(s.expenses.inventory_purchase)], ['Total expenses', money(s.total_expenses)], ['Expenses after company funds', money(s.welfare_cost ?? s.total_expenses)], ['', ''],
      ['Net result (income + company funds - expenses)', money(s.net_result)], ['Available balance at period end', money(s.cash_balance)], ['', ''],
      ['MERCHANDISE TRADING', ''], ['Net sales', money(s.merchandise.net_sales)], ['Cost of goods sold (delivered)', `(${money(s.merchandise.cogs)})`],
      ['Gross profit', money(s.merchandise.gross_profit)], ['Operating profit after merchandise expenses', money(s.merchandise.operating_profit)],
      ['Pending expenses (not in totals)', money(s.pending_expenses.amount)],
    ]
  }
  const txCols = [{ header: 'Txn', key: 'txn_no' }, { header: 'Date', key: 'date' }, { header: 'Type', key: 'kind' }, { header: 'Event', key: 'event', width: 22 }, { header: 'Category', key: 'cat', width: 22 },
    { header: 'Description', key: 'description', width: 30 }, { header: 'Method', key: 'payment_method' }, { header: 'Status', key: 'status' }, { header: 'Amount', key: 'amount', money: true }]
  const txRows = (list: Txn[]) => list.map((t) => ({ ...t, event: t.events?.name ?? 'General', cat: t.transaction_categories?.name }))
  function bucket(list: Txn[], fmt: (d: string) => string) {
    const m = new Map<string, { period: string; income: number; company: number; expenses: number }>()
    list.filter((t) => t.status === 'approved').forEach((t) => {
      const k = fmt(t.date); const r = m.get(k) ?? { period: k, income: 0, company: 0, expenses: 0 }
      if (isCompanyFunds(t)) r.company += Number(t.amount); else if (t.kind === 'income') r.income += Number(t.amount); else r.expenses += Number(t.amount); m.set(k, r)
    })
    return [...m.values()].sort((a, b) => a.period.localeCompare(b.period)).map((r) => ({ ...r, net: r.income + r.company - r.expenses }))
  }
  const bucketCols = [{ header: 'Period', key: 'period' }, { header: 'Welfare income', key: 'income', money: true }, { header: 'Company funds', key: 'company', money: true }, { header: 'Expenses', key: 'expenses', money: true }, { header: 'Net', key: 'net', money: true }]

  const REPORTS: { key: string; label: string; module: string; build: () => { sections: ExportSection[]; summary?: [string, string][] } }[] = [
    { key: 'statement', label: 'Welfare financial statement', module: 'reports', build: () => ({ summary: statementRows(), sections: [] }) },
    { key: 'daily', label: 'Daily financial report', module: 'reports', build: () => ({ sections: [{ heading: 'Daily', columns: bucketCols, rows: bucket(txns, (d) => d) }] }) },
    { key: 'monthly', label: 'Monthly financial report', module: 'reports', build: () => ({ sections: [{ heading: 'Monthly', columns: bucketCols, rows: bucket(txns, (d) => d.slice(0, 7)) }] }) },
    { key: 'annual', label: 'Annual financial report', module: 'reports', build: () => ({ summary: statementRows(), sections: [{ heading: 'By year', columns: bucketCols, rows: bucket(txns, (d) => d.slice(0, 4)) }, { heading: 'By month', columns: bucketCols, rows: bucket(txns, (d) => d.slice(0, 7)) }] }) },
    { key: 'events', label: 'Event-wise financial report', module: 'reports', build: () => ({ sections: [{ heading: 'Events', rows: evFin.data ?? [], columns: [{ header: 'Event', key: 'name', width: 26 }, { header: 'Start', key: 'start_date' },
      { header: 'Budget', key: 'budget', money: true }, { header: 'Welfare income', key: 'income', money: true }, { header: 'Company funds', key: 'company', money: true }, { header: 'Expenses', key: 'expenses', money: true }, { header: 'Cost to welfare', key: 'welfare_cost', money: true }, { header: 'Remaining budget', key: 'remaining_budget', money: true }, { header: 'Surplus/deficit', key: 'surplus', money: true }] }] }) },
    { key: 'budget', label: 'Budget vs actual expenditure', module: 'reports', build: () => ({ sections: [{ heading: 'Budget vs actual', rows: (evFin.data ?? []).map((e) => ({ ...e, used: e.budget > 0 ? `${((100 * e.expenses) / e.budget).toFixed(1)}%` : 'n/a' })),
      columns: [{ header: 'Event', key: 'name', width: 26 }, { header: 'Budget', key: 'budget', money: true }, { header: 'Actual', key: 'expenses', money: true }, { header: 'Pending', key: 'pending_expenses', money: true }, { header: 'Remaining', key: 'remaining_budget', money: true }, { header: 'Used', key: 'used' }] }] }) },
    { key: 'income', label: 'Income report', module: 'reports', build: () => ({ sections: [{ heading: 'Welfare income', columns: txCols, rows: txRows(txns.filter((t) => t.kind === 'income' && !isCompanyFunds(t))) },
      { heading: 'Company funds (not income)', columns: txCols, rows: txRows(txns.filter(isCompanyFunds)) }] }) },
    { key: 'expense', label: 'Expense report', module: 'reports', build: () => ({ sections: [{ heading: 'Expenses', columns: txCols, rows: txRows(txns.filter((t) => t.kind === 'expense')) }] }) },
    { key: 'membership', label: 'Membership income report', module: 'reports', build: () => ({ sections: [{ heading: 'Membership income', columns: txCols, rows: txRows(txns.filter((t) => t.kind === 'income' && t.transaction_categories?.ledger === 'membership')) }] }) },
    { key: 'merch', label: 'Merchandise sales report', module: 'reports', build: () => ({ summary: s ? [['Gross sales', money(s.merchandise.gross_sales)], ['Discounts', money(s.merchandise.discounts)], ['Refunds', money(s.merchandise.refunds)], ['Net sales', money(s.merchandise.net_sales)], ['COGS', money(s.merchandise.cogs)], ['Gross profit', money(s.merchandise.gross_profit)]] : [],
      sections: [{ heading: 'Products', rows: merch.data ?? [], columns: [{ header: 'Code', key: 'code' }, { header: 'Product', key: 'name', width: 26 }, { header: 'Category', key: 'category' }, { header: 'Qty sold', key: 'qty_sold' },
        { header: 'Gross', key: 'gross', money: true }, { header: 'Discounts', key: 'discounts', money: true }, { header: 'Net', key: 'net', money: true }, { header: 'COGS', key: 'cogs', money: true }, { header: 'Stock value', key: 'stock_value', money: true }] }] }) },
    { key: 'pl', label: 'Profit and loss report', module: 'reports', build: () => ({ summary: statementRows(), sections: [{ heading: 'Events', rows: evFin.data ?? [], columns: [{ header: 'Event', key: 'name', width: 26 }, { header: 'Welfare income', key: 'income', money: true }, { header: 'Company funds', key: 'company', money: true }, { header: 'Expenses', key: 'expenses', money: true }, { header: 'Surplus/deficit', key: 'surplus', money: true }] }] }) },
  ]
  async function run(r: (typeof REPORTS)[number], kind: 'pdf' | 'xlsx') {
    try {
      const b = r.build()
      const title = r.label
      const subtitle = `${period.label}: ${fmtDate(period.from)} – ${fmtDate(period.to)}${f.event ? ` · ${events.data?.find((e) => e.id === f.event)?.name ?? 'General'}` : ''}`
      if (kind === 'pdf') await exportPdf({ module: r.module, title, subtitle, orgName: org, summary: b.summary, sections: b.sections, landscape: b.sections.some((s) => s.columns.length > 6) })
      else await exportExcel({ module: r.module, title: `${title} ${period.label}`, summary: b.summary, sections: b.sections })
    } catch (e) { toast.error(errMsg(e)) }
  }

  const evCols: Column<EvFin>[] = [
    { key: 'n', header: 'Event', cell: (e) => <b>{e.name}</b> }, { key: 'b', header: 'Budget', className: 'text-right', cell: (e) => <span className="num">{money(e.budget)}</span> },
    { key: 'i', header: 'Welfare income', className: 'text-right', cell: (e) => <span className="num">{money(e.income)}</span> },
    { key: 'co', header: 'Company funds', className: 'text-right', cell: (e) => <span className="num text-sky-800">{money(e.company ?? 0)}</span> }, { key: 'x', header: 'Expenses', className: 'text-right', cell: (e) => <span className="num">{money(e.expenses)}</span> },
    { key: 'r', header: 'Remaining', className: 'text-right', cell: (e) => <span className={`num ${e.remaining_budget < 0 ? 'text-red-600' : ''}`}>{money(e.remaining_budget)}</span> },
    { key: 's', header: 'Surplus', className: 'text-right', cell: (e) => <span className={`num font-medium ${e.surplus < 0 ? 'text-red-600' : 'text-brand-700'}`}>{money(e.surplus)}</span> },
  ]
  const mCols: Column<Merch>[] = [
    { key: 'n', header: 'Product', cell: (m) => <div><b>{m.name}</b><p className="text-xs text-stone-500">{m.code} · {m.category}</p></div> }, { key: 'q', header: 'Sold', cell: (m) => m.qty_sold },
    { key: 'net', header: 'Net sales', className: 'text-right', cell: (m) => <span className="num">{money(m.net)}</span> }, { key: 'c', header: 'COGS', className: 'text-right', cell: (m) => <span className="num">{money(m.cogs)}</span> },
    { key: 'st', header: 'On hand', cell: (m) => m.stock_on_hand }, { key: 'sv', header: 'Stock value', className: 'text-right', cell: (m) => <span className="num">{money(m.stock_value)}</span> },
  ]
  return (
    <div>
      <PageHeader title="Reports & analytics" description="All totals are computed in the database from approved transactions and verified payments." actions={<PeriodFilter value={period} onChange={setPeriod} />} />
      <Card className="mb-6 p-3"><div className="flex flex-wrap gap-2">
        <Select className="w-auto" value={f.event} onChange={(e) => setF({ ...f, event: e.target.value })} aria-label="Event"><option value="">All events & general</option><option value="general">General welfare only</option>{(events.data ?? []).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select>
        <Select className="w-auto" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} aria-label="Category"><option value="">All categories</option>{(cats.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.type === 'income' ? '↑' : '↓'} {c.name}</option>)}</Select>
        <Select className="w-auto" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })} aria-label="Payment method"><option value="">All payment methods</option>{PAYMENT_METHODS.map((m) => <option key={m} value={m}>{titleCase(m)}</option>)}</Select>
        <Select className="w-auto" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} aria-label="Status"><option value="approved">Approved only</option><option value="">Any status</option>{['pending', 'reviewed', 'rejected', 'superseded'].map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</Select>
      </div><p className="mt-2 px-1 text-xs text-stone-500">The category, payment method and status filters apply to transaction lists and income/expense downloads. Statement totals always use approved records.</p></Card>

      {summary.isLoading ? <LoadingBlock /> : summary.error ? <Notice tone="warn">{errMsg(summary.error)}</Notice> : s && (
        <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          <StatCard label="Welfare income" value={money(s.total_income)} hint={`incl. merchandise net ${money(s.merchandise.net_sales)}`} />
          <StatCard label="Company funds" value={money(s.company_funding ?? 0)} tone="blue" hint="Not counted as income" />
          <StatCard label="Total expenses" value={money(s.total_expenses)} tone="red" hint={s.welfare_cost != null ? `${money(s.welfare_cost)} after company funds` : undefined} />
          <StatCard label="Net result" value={money(s.net_result)} tone={s.net_result < 0 ? 'red' : 'green'} />
          <StatCard label={evId ? 'Remaining budget' : 'Available balance'} value={money(evId ? s.remaining_budget : s.cash_balance)} tone="gold" />
        </div>
      )}
      <Tabs defaultValue="overview">
        <TabsList><TabsTrigger value="overview">Charts</TabsTrigger><TabsTrigger value="events">Event comparison</TabsTrigger><TabsTrigger value="merch">Merchandise</TabsTrigger>
          <TabsTrigger value="tx">Transactions ({txns.length})</TabsTrigger><TabsTrigger value="downloads">Downloads</TabsTrigger></TabsList>
        <TabsContent value="overview">
          <div className="grid gap-4 xl:grid-cols-3">
            <Card className="xl:col-span-2"><CardHeader title="Monthly trend" /><CardBody><IncomeExpenseLine data={(trend.data ?? []).map((t) => ({ label: new Date(t.month).toLocaleDateString('en-GB', { month: 'short', year: '2-digit' }), income: Number(t.income), company: Number(t.company ?? 0), expenses: Number(t.expenses), merchandise: Number(t.merchandise) }))} /></CardBody></Card>
            <Card><CardHeader title="Expense mix" /><CardBody>{s && <Donut centerLabel="Expenses" data={[{ name: 'Event', value: Number(s.expenses.event) }, { name: 'General', value: Number(s.expenses.general) },
              { name: 'Merch. operating', value: Number(s.expenses.merchandise_operating) }, { name: 'Stock purchases', value: Number(s.expenses.inventory_purchase) }]} />}</CardBody></Card>
          </div>
        </TabsContent>
        <TabsContent value="events">
          <Card className="mb-4"><CardBody><GroupedBars data={(evFin.data ?? []).map((e) => ({ label: e.name, budget: Number(e.budget), income: Number(e.income), company: Number(e.company ?? 0), expenses: Number(e.expenses) }))}
            bars={EVENT_BARS} /></CardBody></Card>
          <Card><DataTable rows={evFin.data} columns={evCols} loading={evFin.isLoading} rowKey={(e) => e.event_id} /></Card>
        </TabsContent>
        <TabsContent value="merch"><Card><DataTable rows={merch.data} columns={mCols} loading={merch.isLoading} error={merch.error} rowKey={(m) => m.product_id} search={(m) => `${m.name} ${m.code}`} /></Card></TabsContent>
        <TabsContent value="tx"><Card><DataTable rows={txns} rowKey={(t) => t.id} loading={txq.isLoading} search={(t) => `${t.txn_no} ${t.description}`} columns={[
          { key: 'n', header: 'Txn', cell: (t) => <div><b>{t.txn_no}</b><p className="text-xs text-stone-500">{fmtDate(t.date)}</p></div> }, { key: 'k', header: 'Type', cell: (t) => titleCase(t.kind) },
          { key: 'e', header: 'Event', cell: (t) => t.events?.name ?? 'General' }, { key: 'c', header: 'Category', cell: (t) => t.transaction_categories?.name }, { key: 's', header: 'Status', cell: (t) => titleCase(t.status) },
          { key: 'a', header: 'Amount', className: 'text-right', cell: (t) => <span className="num">{money(t.amount)}</span> }]} /></Card></TabsContent>
        <TabsContent value="downloads">
          {!can('reports', 'export') && <div className="mb-3"><Notice tone="warn">You need Reports → Export permission to download.</Notice></div>}
          <Card><ul className="divide-y divide-stone-100">{REPORTS.map((r) => (
            <li key={r.key} className="flex items-center justify-between gap-3 px-5 py-3 text-sm"><span className="flex items-center gap-2"><Download className="size-4 text-stone-400" />{r.label}</span>
              {can('reports', 'export') && <div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => run(r, 'pdf')}><FileText />PDF</Button><Button size="sm" variant="outline" onClick={() => run(r, 'xlsx')}><FileSpreadsheet />Excel</Button></div>}
            </li>))}</ul></Card>
          <p className="mt-3 text-xs text-stone-500">Stock movement, member directory, committee history, sponsor and approval reports are on the Inventory, Members, Committees, event and Approvals pages.</p>
        </TabsContent>
      </Tabs>
    </div>
  )
}
