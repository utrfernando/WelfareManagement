import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Plus, Settings2 } from 'lucide-react'
import { useAuth } from '@/lib/auth'
import { rpc } from '@/lib/supabase'
import { useAction, useCategories, useEventsList } from '@/lib/hooks'
import { Button, Card, CardHeader, Checkbox, DataTable, Dialog, Field, Input, PageHeader, Select, StatusBadge, Tabs, TabsList, TabsTrigger } from '@/components/ui'
import { PAYMENT_METHODS, TransactionDetail, TransactionDialog, txnColumns, useTransactions, type Txn } from '@/components/finance'
import { titleCase } from '@/lib/utils'

export default function Finance() {
  const { can, staff, multiProperty } = useAuth()
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') ?? 'all'
  const q = useTransactions()
  const events = useEventsList()
  const [adding, setAdding] = useState<'income' | 'expense' | null>(null)
  const [open, setOpen] = useState<Txn | null>(null)
  const [f, setF] = useState({ status: '', event: '', method: '', from: '', to: '' })
  const filtered = (q.data ?? []).filter((t) =>
    (tab === 'all' || (tab === 'income' && t.kind === 'income') || (tab === 'expenses' && t.kind === 'expense') || (tab === 'mine' && t.by === staff?.id) || (tab === 'corrections' && !!t.correction_of))
    && (!f.status || t.status === f.status) && (!f.event || (f.event === 'general' ? !t.event_id : t.event_id === f.event)) && (!f.method || t.payment_method === f.method)
    && (!f.from || t.date >= f.from) && (!f.to || t.date <= f.to))
  const canAddIncome = can('income_transactions', 'create') || (events.data ?? []).length > 0
  return (
    <div>
      <PageHeader title="Financial transactions" description="Only approved transactions count towards official totals. Rejected and pending entries stay visible for audit."
        actions={<>
          {can('financial_management', 'edit') && multiProperty && <CategoriesButton />}{/* categories are shared by every property */}
          {canAddIncome && <Button variant="outline" onClick={() => setAdding('income')}><Plus />Record income</Button>}
          <Button onClick={() => setAdding('expense')}><Plus />Submit expense</Button>
        </>} />
      <Tabs value={tab} onValueChange={(v) => setParams({ tab: v })}>
        <TabsList>
          <TabsTrigger value="all">All</TabsTrigger><TabsTrigger value="income">Income</TabsTrigger><TabsTrigger value="expenses">Expenses</TabsTrigger>
          <TabsTrigger value="mine">My submissions</TabsTrigger><TabsTrigger value="corrections">Corrections</TabsTrigger>
        </TabsList>
      </Tabs>
      <Card>
        <DataTable rows={filtered} columns={txnColumns({ showEvent: true })} loading={q.isLoading} error={q.error} onRetry={q.refetch} rowKey={(t) => t.id} onRowClick={setOpen}
          search={(t) => `${t.txn_no} ${t.description} ${t.transaction_categories?.name} ${t.events?.name ?? ''} ${t.vendor ?? ''} ${t.reference ?? ''}`}
          toolbar={<>
            <Select className="w-auto" value={f.event} onChange={(e) => setF({ ...f, event: e.target.value })} aria-label="Event">
              <option value="">All events</option><option value="general">General welfare</option>{(events.data ?? []).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select>
            <Select className="w-auto" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} aria-label="Status">
              <option value="">Any status</option>{['pending', 'reviewed', 'approved', 'rejected', 'withdrawn', 'superseded'].map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</Select>
            <Select className="w-auto" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })} aria-label="Payment method">
              <option value="">Any method</option>{PAYMENT_METHODS.map((m) => <option key={m} value={m}>{titleCase(m)}</option>)}</Select>
            <Input type="date" className="w-auto" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} aria-label="From" />
            <Input type="date" className="w-auto" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} aria-label="To" />
          </>} />
      </Card>
      {adding && <TransactionDialog kind={adding} onClose={() => setAdding(null)} />}
      {open && <TransactionDetail txn={open} onClose={() => setOpen(null)} />}
    </div>
  )
}

function CategoriesButton() {
  const [open, setOpen] = useState(false)
  const cats = useCategories()
  const [edit, setEdit] = useState<{ id?: string; type: string; name: string; ledger: string; is_active: boolean } | null>(null)
  const save = useAction(() => rpc('upsert_transaction_category', { p_id: edit!.id ?? null, p_type: edit!.type, p_name: edit!.name, p_ledger: edit!.ledger, p_active: edit!.is_active }),
    { success: 'Category saved', invalidate: [['txn-categories']], onDone: () => setEdit(null) })
  const ledgers = edit?.type === 'income' ? ['event', 'general', 'membership'] : ['event', 'general', 'merchandise_operating', 'inventory_purchase']
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}><Settings2 />Categories</Button>
      <Dialog open={open} onOpenChange={setOpen} title="Transaction categories" wide description="The ledger decides where a category appears in reports. Merchandise sales are not a category: they come from paid orders, so they are never counted twice.">
        <Card>
          <CardHeader title="Categories" action={<Button size="sm" onClick={() => setEdit({ type: 'expense', name: '', ledger: 'event', is_active: true })}><Plus />Add</Button>} />
          <ul className="max-h-96 divide-y divide-stone-100 overflow-y-auto">{(cats.data ?? []).map((c) => (
            <li key={c.id} className="flex items-center gap-3 px-4 py-2 text-sm">
              <span className="w-16 text-xs uppercase text-stone-500">{c.type}</span><span className="flex-1">{c.name}</span>
              <span className="text-xs text-stone-500">{titleCase(c.ledger)}</span><StatusBadge status={c.is_active ? 'active' : 'inactive'} />
              <Button size="sm" variant="ghost" onClick={() => setEdit(c)}>Edit</Button>
            </li>))}</ul>
        </Card>
        {edit && (
          <div className="mt-4 grid gap-3 rounded-lg border border-stone-200 p-4 sm:grid-cols-2">
            <Field label="Type"><Select value={edit.type} onChange={(e) => setEdit({ ...edit, type: e.target.value, ledger: 'event' })} disabled={!!edit.id}><option value="income">Income</option><option value="expense">Expense</option></Select></Field>
            <Field label="Name"><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label="Ledger"><Select value={edit.ledger} onChange={(e) => setEdit({ ...edit, ledger: e.target.value })}>{ledgers.map((l) => <option key={l} value={l}>{titleCase(l)}</option>)}</Select></Field>
            <div className="flex items-end gap-3"><Checkbox label="Active" checked={edit.is_active} onChange={(e) => setEdit({ ...edit, is_active: e.target.checked })} />
              <Button className="ml-auto" size="sm" loading={save.isPending} disabled={!edit.name.trim()} onClick={() => save.mutate()}>Save</Button></div>
          </div>
        )}
      </Dialog>
    </>
  )
}
