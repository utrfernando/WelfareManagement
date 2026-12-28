/* Planned against actual for an event's budget lines, and the over-budget warning for approvers (migration 0039). */
import { useQuery } from '@tanstack/react-query'
import { rpc, supabase, unwrap } from '@/lib/supabase'
import { useAuth } from '@/lib/auth'
import { useAction } from '@/lib/hooks'
import { SimpleCrud } from '@/components/SimpleCrud'
import { Badge, Field, Notice, Select } from '@/components/ui'
import { errMsg, money } from '@/lib/utils'
import type { EventRow } from '@/pages/admin/Events'
import type { Txn } from '@/components/finance'

type Line = { id: string; category: string; amount: number }
type Status = { line_id: string | null; planned: number; spent: number; waiting: number }
type Check = { has_lines: boolean; line: string | null; line_planned: number | null; line_spent: number | null; line_over: number | null
  event_budget: number; event_spent: number; event_over: number }

export function useBudgetLines(eventId: string | null | undefined) {
  return useQuery({ enabled: !!eventId, queryKey: ['event_budget_lines', { event_id: eventId }, 'min'], queryFn: async () =>
    unwrap(await supabase.from('event_budget_lines').select('id,category,amount').eq('event_id', eventId!).order('created_at', { ascending: false })) as Line[] })
}

export function EventBudget({ ev }: { ev: EventRow }) {
  const { canEvent } = useAuth()
  const canSee = canEvent(ev, 'view_finance') || canEvent(ev, 'review_expenses') || canEvent(ev, 'approve_expenses')
  const q = useQuery({ enabled: canSee, queryKey: ['event_budget_lines', { event_id: ev.id }, 'status'], queryFn: () => rpc<Status[]>('event_budget_status', { p_event: ev.id }) })
  const rows = q.data ?? []
  const of = (id: string) => rows.find((r) => r.line_id === id)
  const loose = rows.find((r) => r.line_id === null)
  const sum = (k: 'planned' | 'spent' | 'waiting') => rows.reduce((s, r) => s + Number(r[k]), 0)
  const planned = sum('planned'), spent = sum('spent'), waiting = sum('waiting'), allocated = Number(ev.allocated_budget)
  const num = (v: number | undefined, cls = '') => <span className={`num ${cls}`}>{v === undefined ? '…' : money(v)}</span>
  return (
    <div className="space-y-4">
      {canSee && q.isError && <Notice tone="warn">Spending could not be loaded: {errMsg(q.error)}</Notice>}
      {canSee && q.isSuccess && (
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 rounded-2xl bg-white p-5 lg:grid-cols-5">
          {([['Allocated budget', allocated], ['Planned in lines', planned], ['Spent', spent], ['Waiting for approval', waiting], ['Left to spend', allocated - spent]] as [string, number][]).map(([k, v]) => (
            <div key={k}><dt className="text-xs text-stone-500">{k}</dt><dd className={`num text-lg font-semibold ${v < 0 && k === 'Left to spend' ? 'text-red-700' : 'text-ink'}`}>{money(v)}</dd></div>))}
        </dl>
      )}
      {loose && (Number(loose.spent) !== 0 || Number(loose.waiting) !== 0) && (
        <Notice tone="warn">Not matched to a budget line: {money(loose.spent)} spent and {money(loose.waiting)} waiting. Open a waiting expense to choose its line, or submit a correction for an approved one.</Notice>)}
      <SimpleCrud table="event_budget_lines" title="Budget line" filter={{ event_id: ev.id }} canEdit={canEvent(ev, 'manage')}
        search={(r) => `${r.category} ${r.description ?? ''}`}
        fields={[{ name: 'category', label: 'Category', required: true }, { name: 'amount', label: 'Planned amount (Rs.)', type: 'number', required: true }, { name: 'description', label: 'Description', type: 'textarea' }]}
        columns={[
          { key: 'c', header: 'Category', cell: (r) => <div><p className="font-medium">{r.category as string}</p>{r.description ? <p className="text-xs text-stone-500">{r.description as string}</p> : null}</div> },
          { key: 'a', header: 'Planned', className: 'text-right', sortValue: (r) => Number(r.amount), cell: (r) => num(Number(r.amount)) },
          ...(canSee ? [
            { key: 's', header: 'Spent', className: 'text-right', sortValue: (r: { id: string }) => Number(of(r.id)?.spent ?? 0), cell: (r: { id: string }) => num(of(r.id) && Number(of(r.id)!.spent)) },
            { key: 'w', header: 'Waiting', className: 'text-right', hideOnMobile: true, cell: (r: { id: string }) => num(of(r.id) && Number(of(r.id)!.waiting), 'text-stone-500') },
            { key: 'l', header: 'Left', className: 'text-right', cell: (r: { id: string }) => {
              const s = of(r.id); if (!s) return '…'
              const left = Number(s.planned) - Number(s.spent), risky = left - Number(s.waiting) < 0
              return <div className="flex flex-col items-end gap-0.5">{num(left, left < 0 ? 'font-semibold text-red-700' : '')}
                {left < 0 ? <Badge tone="red">over budget</Badge> : risky && <Badge tone="amber">over if approved</Badge>}</div>
            } }] : []),
        ]}
        toolbar={!canSee && <span className="text-sm text-stone-500">Allocated budget: <b className="num">{money(allocated)}</b></span>}
        emptyText="No budget lines yet. Add what you plan to spend, then choose a line on each expense." />
    </div>
  )
}

/** The effect of approving this expense. Fetch only for people who can see the event's spending. */
export function useBudgetCheck(txn: Txn, enabled: boolean) {
  return useQuery({ enabled: enabled && !!txn.event_id, queryKey: ['event_budget_lines', { event_id: txn.event_id }, 'check', txn.id], queryFn: () => rpc<Check | null>('expense_budget_check', { p_expense: txn.id }) })
}
export function overBudgetText(c: Check | null | undefined): string | null {
  if (!c) return null
  const out: string[] = []
  if (Number(c.line_over) > 0) out.push(`Approving this puts “${c.line}” ${money(c.line_over)} over its planned ${money(c.line_planned)}.`)
  if (Number(c.event_over) > 0) out.push(`It puts the whole event ${money(c.event_over)} over its ${money(c.event_budget)} budget.`)
  return out.length ? out.join(' ') : null
}

export function ExpenseBudgetLine({ txn, check, canChange }: { txn: Txn; check: Check | null | undefined; canChange: boolean }) {
  const lines = useBudgetLines(txn.event_id)
  const save = useAction((line: string) => rpc('set_expense_budget_line', { p_expense: txn.id, p_line: line || null }), { success: 'Budget line saved', invalidate: [['transactions'], ['event_budget_lines']] })
  const over = overBudgetText(check)
  if (!lines.data?.length && !over) return null
  const current = save.isSuccess ? save.variables : txn.budget_line_id ?? ''
  return (
    <div className="space-y-3">
      {over && <Notice tone="warn"><b>Over budget.</b> {over}</Notice>}
      {canChange && !!lines.data?.length && (
        <Field label="Budget line" hint={check?.line ? `Planned ${money(check.line_planned)}, already spent ${money(check.line_spent)}` : 'Not matched to a line yet'}>
          <Select value={current} disabled={save.isPending} onChange={(e) => save.mutate(e.target.value)}>
            <option value="">Not in the budget</option>
            {lines.data.map((l) => <option key={l.id} value={l.id}>{l.category} ({money(l.amount)})</option>)}
          </Select>
        </Field>)}
    </div>
  )
}
