import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Paperclip } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/lib/auth'
import { rpc, signedUrl, supabase, unwrap, uploadFile } from '@/lib/supabase'
import { useAction, useCategories, useEventsList } from '@/lib/hooks'
import { PropertyBadge, PropertyField } from '@/components/Property'
import { ExpenseBudgetLine, overBudgetText, useBudgetCheck, useBudgetLines } from '@/components/EventBudget'
import { Badge, Button, DescList, Dialog, Field, Input, Notice, Select, StatusBadge, Textarea, useConfirm, type Column } from '@/components/ui'
import { errMsg, fmtDate, fmtDateTime, money, titleCase, today } from '@/lib/utils'

export const PAYMENT_METHODS = ['cash', 'bank_transfer', 'cheque', 'card', 'other']

export type Txn = {
  id: string; txn_no: string; kind: 'income' | 'expense'; category_id: string; event_id: string | null; amount: number; date: string
  description: string; payment_method: string; reference: string | null; doc: string | null; status: string; by: string
  vendor?: string | null; reviewed_by?: string | null; approved_by?: string | null; remarks: string | null; correction_of: string | null; correction_reason: string | null
  transaction_categories?: { name: string; ledger: string; is_company_funding?: boolean } | null; events?: { name: string; kind: string; coordinator_id: string | null } | null
  submitter?: { full_name: string } | null
  property_id?: string
  budget_line_id?: string | null
}

const SEL_INC = '*, transaction_categories(*), events(name, kind, coordinator_id), submitter:users!income_transactions_recorded_by_fkey(full_name)'
const SEL_EXP = '*, transaction_categories(*), events(name, kind, coordinator_id), submitter:users!expense_transactions_submitted_by_fkey(full_name)'

/** Money the company gave for welfare costs: shown apart from the fund's own income. */
export const isCompanyFunds = (t: Pick<Txn, 'kind' | 'transaction_categories'>) => t.kind === 'income' && !!t.transaction_categories?.is_company_funding

/** Load income + expenses the user can see (RLS filters rows), normalised to one shape. */
export function useTransactions(filter: { eventId?: string | null; kind?: 'income' | 'expense' } = {}) {
  const { viewProperty } = useAuth()
  const prop = filter.eventId ? null : viewProperty
  return useQuery({
    queryKey: ['transactions', filter.eventId ?? 'all', filter.kind ?? 'both', prop],
    queryFn: async () => {
      const out: Txn[] = []
      if (filter.kind !== 'expense') {
        let q = supabase.from('income_transactions').select(SEL_INC).order('txn_date', { ascending: false }).limit(2000)
        if (filter.eventId) q = q.eq('event_id', filter.eventId)
        if (prop) q = q.eq('property_id', prop)
        out.push(...(unwrap(await q) as Record<string, unknown>[]).map((r) => ({ ...r, kind: 'income', date: r.txn_date, doc: r.document_url, by: r.recorded_by } as unknown as Txn)))
      }
      if (filter.kind !== 'income') {
        let q = supabase.from('expense_transactions').select(SEL_EXP).order('expense_date', { ascending: false }).limit(2000)
        if (filter.eventId) q = q.eq('event_id', filter.eventId)
        if (prop) q = q.eq('property_id', prop)
        out.push(...(unwrap(await q) as Record<string, unknown>[]).map((r) => ({ ...r, kind: 'expense', date: r.expense_date, doc: r.receipt_url, by: r.submitted_by } as unknown as Txn)))
      }
      return out.sort((a, b) => b.date.localeCompare(a.date))
    },
  })
}

export const txnColumns = (opts: { showEvent?: boolean } = {}): Column<Txn>[] => [
  { key: 'no', header: 'Transaction', sortValue: (t) => t.txn_no, cell: (t) => <div><p className="font-medium">{t.txn_no}</p><p className="text-xs text-stone-500">{fmtDate(t.date)}</p><PropertyBadge id={t.property_id} className="mt-1" /></div> },
  { key: 'type', header: 'Type', cell: (t) => isCompanyFunds(t) ? <Badge tone="blue">company funds</Badge> : <Badge tone={t.kind === 'income' ? 'green' : 'red'}>{t.kind}</Badge> },
  { key: 'cat', header: 'Category', sortValue: (t) => t.transaction_categories?.name ?? '', cell: (t) => <div><p>{t.transaction_categories?.name}</p><p className="max-w-56 truncate text-xs text-stone-500">{t.description}</p></div> },
  ...(opts.showEvent ? [{ key: 'ev', header: 'Event', hideOnMobile: true, cell: (t: Txn) => t.events?.name ?? <span className="text-stone-400">General</span> }] : []),
  { key: 'by', header: 'Recorded by', hideOnMobile: true, cell: (t) => <span className="text-xs">{t.submitter?.full_name}</span> },
  { key: 'amt', header: 'Amount', className: 'text-right', sortValue: (t) => Number(t.amount), cell: (t) => <span className="num font-medium">{money(t.amount)}</span> },
  { key: 'st', header: 'Status', cell: (t) => <div className="flex flex-col items-start gap-0.5"><StatusBadge status={t.status} />{t.correction_of && <Badge tone="purple">correction</Badge>}</div> },
]

const invalidateAll = [['transactions'], ['fin-summary'], ['dashboard-stats'], ['event-summary'], ['approvals'], ['event_budget_lines']]

export function TransactionDialog({ kind, eventId, onClose }: { kind: 'income' | 'expense'; eventId?: string | null; onClose: () => void }) {
  const { can, canEvent, defaultProperty } = useAuth()
  const [propertyId, setPropertyId] = useState(defaultProperty ?? '')
  const cats = useCategories(kind)
  const events = useEventsList()
  const [file, setFile] = useState<File | null>(null)
  const [dupWarn, setDupWarn] = useState<Record<string, string> | null>(null)
  const [key] = useState(() => crypto.randomUUID())
  const perm = kind === 'income' ? 'record_income' : 'submit_expenses'
  const evs = (events.data ?? []).filter((e) => canEvent(e, perm))
  const generalAllowed = kind === 'income' ? can('income_transactions', 'create') : can('expense_transactions', 'create')
  const [ev, setEv] = useState(eventId ?? '')
  const budgetLines = useBudgetLines(kind === 'expense' ? ev : null)
  const save = useAction(async (f: Record<string, string>) => {
    let doc: string | null = null
    if (file) { const { data } = await supabase.auth.getUser(); doc = await uploadFile('documents', data.user!.id, file, 10) }
    const p = { ...f, event_id: ev || null, property_id: ev ? null : propertyId || null, idempotency_key: key, budget_line_id: f.budget_line_id === 'none' ? null : f.budget_line_id ?? null, ...(kind === 'income' ? { document_url: doc } : { receipt_url: doc }) }
    try {
      return await rpc(kind === 'income' ? 'record_income' : 'submit_expense', { p })
    } catch (e) {
      if (errMsg(e).startsWith('POSSIBLE_DUPLICATE')) { setDupWarn(f); throw new Error('This looks like a duplicate. Review and confirm below.') }
      throw e
    }
  }, { success: kind === 'income' ? 'Income recorded' : 'Expense submitted for review', invalidate: invalidateAll, onDone: onClose })

  const filteredCats = (cats.data ?? []).filter((c) => c.is_active && (ev ? true : c.ledger !== 'event'))
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={kind === 'income' ? 'Record income' : 'Submit expense'} wide
      description={kind === 'expense' ? 'Saved as Pending. A finance reviewer checks it, then an approver decides. You cannot approve your own expense.' : 'Entries by users without income approval rights wait for approval.'}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button form="txn-form" loading={save.isPending}>{kind === 'income' ? 'Record income' : 'Submit expense'}</Button></>}>
      <form id="txn-form" className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate({ ...(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>), ...(dupWarn ? { confirm_duplicate: 'true' } : {}) }) }}>
        <Field label="Event" className="sm:col-span-2">
          <Select value={ev} onChange={(e) => setEv(e.target.value)} disabled={!!eventId}>
            {generalAllowed && <option value="">General welfare (no event)</option>}
            {!generalAllowed && !ev && <option value="">Choose an event…</option>}
            {evs.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </Select>
        </Field>
        {!ev && <div className="sm:col-span-2"><PropertyField value={propertyId} onChange={setPropertyId} hint="Whose welfare fund this belongs to" /></div>}
        {kind === 'expense' && !!budgetLines.data?.length && (
          <Field label="Budget line" required className="sm:col-span-2" hint="Which planned item this money is for">
            <Select key={ev} name="budget_line_id" required defaultValue="">
              <option value="" disabled>Choose a budget line…</option>
              {budgetLines.data.map((l) => <option key={l.id} value={l.id}>{l.category}</option>)}
              <option value="none">Not in the budget</option>
            </Select>
          </Field>)}
        <Field label="Category" required><Select name="category_id" required>{filteredCats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
        <Field label="Amount (Rs.)" required><Input name="amount" type="number" step="0.01" min="0.01" required /></Field>
        <Field label={kind === 'income' ? 'Date received' : 'Expense date'} required><Input name={kind === 'income' ? 'txn_date' : 'expense_date'} type="date" defaultValue={today()} max={today()} required /></Field>
        <Field label="Payment method" required><Select name="payment_method" required>{PAYMENT_METHODS.map((m) => <option key={m} value={m}>{titleCase(m)}</option>)}</Select></Field>
        {kind === 'expense' && <Field label="Vendor / supplier"><Input name="vendor" /></Field>}
        <Field label="Reference" hint="Invoice / cheque / bank reference"><Input name="reference" /></Field>
        <Field label="Description" required className="sm:col-span-2"><Textarea name="description" required rows={2} /></Field>
        <Field label={kind === 'income' ? 'Supporting document' : 'Receipt'} hint="JPG, PNG or PDF up to 10 MB" className="sm:col-span-2">
          <Input type="file" accept="image/*,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
        {dupWarn && <div className="sm:col-span-2"><Notice tone="warn">An identical entry already exists (same category, amount, date and {kind === 'income' ? 'reference' : 'vendor'}). Submit again only if this is genuinely a separate transaction.</Notice></div>}
      </form>
    </Dialog>
  )
}

export function TransactionDetail({ txn, onClose }: { txn: Txn; onClose: () => void }) {
  const { staff, can, canEvent, isSuperAdmin } = useAuth()
  const confirm = useConfirm()
  const [correcting, setCorrecting] = useState(false)
  const history = useQuery({ queryKey: ['approvals-history', txn.id], queryFn: async () =>
    unwrap(await supabase.from('expense_approvals').select('*, users(full_name)').eq(txn.kind === 'income' ? 'income_id' : 'expense_id', txn.id).order('created_at')) as
      { id: number; action: string; remarks: string | null; created_at: string; users: { full_name: string } | null }[] })
  const settings = useQuery({ queryKey: ['settings'], queryFn: async () => Object.fromEntries(unwrap(await supabase.from('system_settings').select('key,value')).map((r) => [r.key, r.value])) })
  const requireReview = settings.data?.require_expense_review !== false
  // The Super Admin is exempt from the separation-of-duties rules (the database enforces the same)
  const mine = !isSuperAdmin && txn.by === staff?.id
  const reviewedByMe = !isSuperAdmin && txn.reviewed_by === staff?.id
  const ev = txn.event_id && txn.events ? { id: txn.event_id, kind: txn.events.kind, coordinator_id: txn.events.coordinator_id } : null
  const canReview = txn.kind === 'expense' && txn.status === 'pending' && !mine && (can('financial_management', 'approve') || (!!ev && canEvent(ev, 'review_expenses')))
  const canApprove = txn.kind === 'expense' && (txn.status === 'reviewed' || (txn.status === 'pending' && !requireReview)) && !mine && !reviewedByMe
    && (can('expense_approvals', 'approve') || (!!ev && canEvent(ev, 'approve_expenses')))
  const open = txn.status === 'pending' || txn.status === 'reviewed'
  const seesSpending = !!ev && (canEvent(ev, 'view_finance') || canEvent(ev, 'review_expenses') || canEvent(ev, 'approve_expenses'))
  const budget = useBudgetCheck(txn, txn.kind === 'expense' && open && seesSpending)
  const lines = useBudgetLines(txn.kind === 'expense' ? txn.event_id : null)
  const canChangeLine = txn.kind === 'expense' && open && !!ev && (canEvent(ev, 'review_expenses') || canEvent(ev, 'approve_expenses') || (txn.by === staff?.id && txn.status === 'pending'))
  const canDecideIncome = txn.kind === 'income' && txn.status === 'pending' && !mine && can('income_transactions', 'approve')
  const act = useAction((a: { fn: string; decision: string; remarks: string }) => rpc(a.fn, { p_id: txn.id, p_decision: a.decision, p_remarks: a.remarks || null }),
    { success: 'Decision recorded', invalidate: invalidateAll, onDone: onClose })
  const withdraw = useAction(() => rpc('withdraw_expense', { p_id: txn.id }), { success: 'Expense withdrawn', invalidate: invalidateAll, onDone: onClose })
  async function decide(fn: string, decision: string, label: string, destructive = false) {
    const over = decision === 'rejected' ? null : overBudgetText(seesSpending && txn.kind === 'expense' ? budget.data ?? (await budget.refetch()).data : null)
    const r = await confirm({ title: `${label} ${txn.txn_no}?`, description: `${money(txn.amount)} · ${txn.description}${over ? `. Over budget: ${over}` : ''}`, confirmLabel: label, withRemarks: true, destructive })
    if (r) act.mutate({ fn, decision, remarks: r.remarks })
  }
  async function openDoc() { try { window.open(await signedUrl('documents', txn.doc!), '_blank', 'noopener') } catch (e) { toast.error(errMsg(e)) } }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`${txn.txn_no}`} description={`${titleCase(txn.kind)} · ${txn.transaction_categories?.name}`} wide
      footer={<>
        {mine && txn.status === 'pending' && txn.kind === 'expense' && <Button variant="outline" loading={withdraw.isPending} onClick={() => withdraw.mutate()}>Withdraw</Button>}
        {txn.status === 'approved' && can('financial_management', 'edit') && <Button variant="outline" onClick={() => setCorrecting(true)}>Submit correction</Button>}
        {canReview && <><Button variant="destructive" onClick={() => decide('review_expense', 'rejected', 'Reject', true)}>Reject</Button><Button onClick={() => decide('review_expense', 'reviewed', 'Mark reviewed')}>Mark reviewed</Button></>}
        {canApprove && <><Button variant="destructive" onClick={() => decide('approve_expense', 'rejected', 'Reject', true)}>Reject</Button><Button onClick={() => decide('approve_expense', 'approved', 'Approve')}>Approve</Button></>}
        {canDecideIncome && <><Button variant="destructive" onClick={() => decide('decide_income', 'rejected', 'Reject', true)}>Reject</Button><Button onClick={() => decide('decide_income', 'approved', 'Approve')}>Approve</Button></>}
      </>}>
      <div className="space-y-5">
        {mine && (txn.status === 'pending' || txn.status === 'reviewed') && <Notice>You submitted this, so another authorised person must decide it.</Notice>}
        {txn.correction_of && <Notice tone="warn">Correction of an approved transaction. Reason: {txn.correction_reason}. When approved, the original is marked superseded.</Notice>}
        {txn.kind === 'expense' && open && <ExpenseBudgetLine txn={txn} check={budget.data} canChange={canChangeLine} />}
        <DescList items={[
          ['Amount', <span className="num text-base font-semibold">{money(txn.amount)}</span>], ['Status', <StatusBadge status={txn.status} />],
          ['Date', fmtDate(txn.date)], ['Event', txn.events?.name ?? 'General welfare'], ['Category', `${txn.transaction_categories?.name} (${titleCase(txn.transaction_categories?.ledger)})`],
          ...(txn.kind === 'expense' && !canChangeLine && lines.data?.length ? [['Budget line', lines.data.find((l) => l.id === txn.budget_line_id)?.category ?? 'Not in the budget'] as [string, string]] : []),
          ['Payment method', titleCase(txn.payment_method)], ...(txn.kind === 'expense' ? [['Vendor', txn.vendor ?? '—'] as [string, string]] : []),
          ['Reference', txn.reference ?? '—'], ['Recorded by', txn.submitter?.full_name], ['Description', txn.description],
          ['Document', txn.doc ? <Button size="sm" variant="outline" onClick={openDoc}><Paperclip />Open</Button> : 'None attached'],
          ...(txn.remarks ? [['Latest remarks', txn.remarks] as [string, string]] : []),
        ]} />
        <div>
          <p className="mb-2 text-sm font-semibold">Approval trail</p>
          <ol className="space-y-2 border-l-2 border-brand-100 pl-4">
            {(history.data ?? []).map((h) => (
              <li key={h.id} className="text-sm"><span className="font-medium">{titleCase(h.action)}</span> by {h.users?.full_name} · <span className="text-stone-500">{fmtDateTime(h.created_at)}</span>
                {h.remarks && <p className="text-stone-600">“{h.remarks}”</p>}</li>
            ))}
          </ol>
        </div>
      </div>
      {correcting && <CorrectionDialog txn={txn} onClose={() => { setCorrecting(false); onClose() }} />}
    </Dialog>
  )
}

function CorrectionDialog({ txn, onClose }: { txn: Txn; onClose: () => void }) {
  const cats = useCategories(txn.kind)
  const lines = useBudgetLines(txn.kind === 'expense' ? txn.event_id : null)
  const save = useAction((f: Record<string, string>) => rpc('submit_correction', { p_kind: txn.kind, p_original: txn.id, p_reason: f.reason,
    p: { amount: f.amount, category_id: f.category_id, description: f.description, [txn.kind === 'income' ? 'txn_date' : 'expense_date']: f.date, ...('budget_line_id' in f ? { budget_line_id: f.budget_line_id } : {}) } }),
    { success: 'Correction submitted for approval', invalidate: invalidateAll, onDone: onClose })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Correct ${txn.txn_no}`} description="Approved records are never edited. This creates a replacement that must be approved by someone else."
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button form="corr-form" loading={save.isPending}>Submit correction</Button></>}>
      <form id="corr-form" className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>) }}>
        <Field label="Correct amount (Rs.)" required><Input name="amount" type="number" step="0.01" min="0.01" defaultValue={txn.amount} required /></Field>
        <Field label="Category"><Select key={cats.data ? 'ready' : 'loading'} name="category_id" defaultValue={txn.category_id}>{(cats.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
        {!!lines.data?.length && <Field label="Budget line"><Select name="budget_line_id" defaultValue={txn.budget_line_id ?? ''}><option value="">Not in the budget</option>{lines.data.map((l) => <option key={l.id} value={l.id}>{l.category}</option>)}</Select></Field>}
        <Field label="Date"><Input name="date" type="date" defaultValue={txn.date} /></Field>
        <Field label="Description"><Textarea name="description" defaultValue={txn.description} rows={2} /></Field>
        <Field label="Reason for correction" required><Textarea name="reason" required rows={2} /></Field>
      </form>
    </Dialog>
  )
}
