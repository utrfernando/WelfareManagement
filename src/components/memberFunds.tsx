/* Money the welfare members put together: who has paid and what each person still owes (migration 0046). */
import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Banknote, CheckCircle2, Coins, Download, FileText, HandCoins, ImageDown, MessageCircle, Pencil, PiggyBank, Plus, Share2, Wallet } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/lib/auth'
import { rpc } from '@/lib/supabase'
import { useAction } from '@/lib/hooks'
import { download, exportExcel, exportPdf } from '@/lib/export'
import { fundPicture } from '@/lib/fundPicture'
import { Avatar, Button, Card, Checkbox, Dialog, EmptyState, ErrorState, Field, Input, Notice, Select, Spinner, StatCard } from '@/components/ui'
import { cn, errMsg, fmtDate, money, today } from '@/lib/utils'

type Payment = { amount: number; paid_on: string; method: string; txn_no: string; status: string }
export type FundPerson = { member_id: string; name: string; department: string | null; avatar_url: string | null; due: number; paid: number; payments: Payment[] }
export type Fund = { id: string; name: string; amount: number; cost: number; property_id: string; people: FundPerson[] }
type MemberRow = { id: string; full_name: string; status: string; department: string | null; property_id?: string }

export const owes = (p: FundPerson) => Math.max(0, p.due - p.paid)
const inval = [['member-funds'], ['transactions'], ['fin-summary'], ['dashboard-stats'], ['approvals']]

export function useMemberFunds() {
  const { viewProperty } = useAuth()
  const q = useQuery({ queryKey: ['member-funds'], retry: false, queryFn: () => rpc<Fund[]>('member_funds') })
  return { ...q, funds: (q.data ?? []).filter((f) => !viewProperty || f.property_id === viewProperty) }
}

/** What a member owes over all collections, for the directory. */
export function FundStatus({ funds, memberId }: { funds: Fund[]; memberId: string }) {
  const mine = funds.flatMap((f) => f.people.filter((p) => p.member_id === memberId))
  if (!mine.length) return <span className="text-stone-400">—</span>
  const left = mine.reduce((n, p) => n + owes(p), 0)
  return left ? <span className="num font-semibold text-red-700">{money(left)}</span>
    : <span className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700"><CheckCircle2 className="size-3.5" />Paid</span>
}

export function MemberFunds({ members }: { members: MemberRow[] }) {
  const { can } = useAuth()
  const q = useMemberFunds()
  const [pick, setPick] = useState('')
  const [show, setShow] = useState<'all' | 'due' | 'paid'>('all')
  const [paying, setPaying] = useState<string[] | null>(null)
  const [editing, setEditing] = useState<Fund | 'new' | null>(null)
  const [sharing, setSharing] = useState(false)
  const edit = can('income_transactions', 'create')
  if (q.isLoading) return <div className="flex justify-center py-16"><Spinner className="size-7" /></div>
  if (q.error) return <Card><ErrorState error={q.error} onRetry={q.refetch} /></Card>
  const fund = q.funds.find((f) => f.id === pick) ?? q.funds[0]
  const dialogs = <>
    {editing && <FundDialog fund={editing === 'new' ? null : editing} members={members} onClose={() => setEditing(null)} onSaved={setPick} />}
    {sharing && fund && <ShareDialog fund={fund} onClose={() => setSharing(false)} />}
    {paying && fund && <PayDialog fund={fund} start={paying} onClose={() => setPaying(null)} />}
  </>
  if (!fund) return <Card><EmptyState icon={HandCoins} title="No collections yet" description="Collect money from members for a gift, a donation or a trip, and see who has paid."
    action={edit && <Button onClick={() => setEditing('new')}><Plus />New collection</Button>} />{dialogs}</Card>

  const due = fund.people.reduce((n, p) => n + p.due, 0), paid = fund.people.reduce((n, p) => n + p.paid, 0), left = fund.people.reduce((n, p) => n + owes(p), 0)
  const debtors = fund.people.filter(owes), done = fund.people.length - debtors.length
  const pct = due ? Math.round((paid / due) * 100) : 0
  const list = [...debtors, ...fund.people.filter((p) => !owes(p))].filter((p) => show === 'all' || (show === 'due') === !!owes(p))
  const reminder = `Dear all,\n\nA kind reminder about our collection: ${fund.name}.\n\nStill to pay:\n${debtors.map((p) => `• ${p.name} - ${money(owes(p))}`).join('\n')}\n\nPlease give it when you can. Thank you!`
  const excel = () => exportExcel({ module: 'members', title: fund.name, summary: [['To collect', due], ['Collected', paid], ['Outstanding', left], ['Cost', fund.cost]],
    sections: [{ heading: 'Members', columns: [{ header: 'Member', key: 'name', width: 28 }, { header: 'Department', key: 'department', width: 24 }, { header: 'To pay', key: 'due', money: true }, { header: 'Paid', key: 'paid', money: true },
      { header: 'Outstanding', key: 'owes', money: true }, { header: 'Paid on', key: 'on', width: 16 }, { header: 'Finance no.', key: 'txn', width: 20 }],
      rows: fund.people.map((p) => ({ ...p, owes: owes(p), on: p.payments.map((x) => x.paid_on).join(', '), txn: p.payments.map((x) => x.txn_no).join(', ') })) }] }).catch((e) => toast.error(errMsg(e)))

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          {q.funds.length > 1
            ? <Select className="w-auto max-w-full font-semibold" value={fund.id} onChange={(e) => setPick(e.target.value)} aria-label="Collection">{q.funds.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</Select>
            : <h2 className="font-display text-xl font-extrabold">{fund.name}</h2>}
          <p className="mt-1 text-sm text-stone-500">{fund.people.length} members · {money(fund.amount)} each</p>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          <Button variant="outline" onClick={() => setSharing(true)}><Share2 />Share or print</Button>
          {debtors.length > 0 && <Button variant="outline" onClick={async () => { try { await navigator.clipboard.writeText(reminder); toast.success('Reminder copied. Paste it in WhatsApp.') } catch (e) { toast.error(errMsg(e)) } }}><MessageCircle />Copy reminder</Button>}
          {can('members', 'export') && <Button variant="outline" onClick={excel}><Download />Excel</Button>}
          {edit && <Button variant="outline" onClick={() => setEditing(fund)}><Pencil />Edit</Button>}
          {edit && <Button variant="outline" onClick={() => setEditing('new')}><Plus />New collection</Button>}
          {edit && debtors.length > 0 && <Button onClick={() => setPaying([])}><Banknote />Record payments</Button>}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="To collect" value={money(due)} icon={Wallet} tone="blue" hint={`${fund.people.length} members`} />
        <StatCard label="Collected" value={money(paid)} icon={Coins} hint={`${done} paid in full`} />
        <StatCard label="Outstanding" value={money(left)} icon={HandCoins} tone="red" hint={debtors.length ? `${debtors.length} still to pay` : 'Everyone has paid'} />
        <StatCard label={due >= fund.cost ? 'Left over when all have paid' : 'Short when all have paid'} value={money(Math.abs(due - fund.cost))} icon={PiggyBank} tone="gold" hint={`Cost ${money(fund.cost)}`} />
      </div>

      <Card className="p-5">
        <div className="mb-2 flex justify-between text-sm font-semibold"><span>{done} of {fund.people.length} have paid</span><span className="num">{pct}%</span></div>
        <div className="h-3 overflow-hidden rounded-full bg-ink/[0.07]" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Collected"><div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${pct}%` }} /></div>
      </Card>

      <div className="flex flex-wrap gap-2 print:hidden" role="group" aria-label="Show">
        {([['all', `Everyone (${fund.people.length})`], ['due', `Outstanding (${debtors.length})`], ['paid', `Paid (${done})`]] as const).map(([k, label]) => (
          <button key={k} type="button" aria-pressed={show === k} onClick={() => setShow(k)}
            className={cn('cursor-pointer rounded-full border px-4 py-1.5 text-sm font-semibold transition-colors', show === k ? 'border-ink bg-ink text-white' : 'border-ink/10 bg-white text-stone-600 hover:border-ink/30')}>{label}</button>))}
      </div>

      {!list.length && <Card><p className="p-6 text-sm text-stone-500">{show === 'due' ? 'Everyone has paid.' : 'Nobody has paid yet.'}</p></Card>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {list.map((p) => { const o = owes(p); return (
          <Card key={p.member_id} className={cn('print-keep flex flex-col gap-4 border-l-4 p-5', o ? 'border-l-red-400' : 'border-l-brand-500')}>
            <div className="flex items-center gap-3">
              <Avatar name={p.name} url={p.avatar_url} size={42} />
              <div className="min-w-0"><p className="truncate font-semibold">{p.name}</p><p className="truncate text-xs text-stone-500">{p.department ?? '—'}</p></div>
            </div>
            <div className="mt-auto flex items-end justify-between gap-3">
              {o ? <div><p className="text-xs font-semibold text-stone-500">Outstanding</p><p className="num font-display text-2xl font-extrabold text-red-700">{money(o)}</p>
                  {p.paid > 0 && <p className="text-xs text-stone-500">{money(p.paid)} of {money(p.due)} paid</p>}</div>
                : <div><p className="flex items-center gap-1 text-sm font-semibold text-brand-700"><CheckCircle2 className="size-4" />Paid {money(p.paid)}</p>
                  <p className="text-xs text-stone-500">{p.payments.map((x) => `${fmtDate(x.paid_on)} · ${x.txn_no}${x.status === 'pending' ? ' (awaiting approval)' : ''}`).join(', ')}</p></div>}
              {o > 0 && edit && <Button size="sm" variant="outline" className="print:hidden" onClick={() => setPaying([p.member_id])}>Mark paid</Button>}
            </div>
          </Card>) })}
      </div>
      {dialogs}
    </div>
  )
}

/** A picture of the list to send on WhatsApp, and a PDF to print. */
function ShareDialog({ fund, onClose }: { fund: Fund; onClose: () => void }) {
  const { can } = useAuth()
  const [pic, setPic] = useState<{ blob: Blob; url: string } | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let url = '', gone = false
    fundPicture(fund.name, fund.people).then((blob) => { if (!gone) { url = URL.createObjectURL(blob); setPic({ blob, url }) } }, (e) => setError(errMsg(e)))
    return () => { gone = true; if (url) URL.revokeObjectURL(url) }
  }, [fund])
  const name = `${fund.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${today()}.png`
  const file = pic && new File([pic.blob], name, { type: 'image/png' })
  const canShare = !!file && !!navigator.canShare?.({ files: [file] })
  const copy = async () => {
    try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': pic!.blob })]); toast.success('Picture copied. Open the WhatsApp chat and press Ctrl + V.') }
    catch { download(pic!.blob, name); toast.success('Picture saved in Downloads. Attach it in WhatsApp.') }
  }
  const pdf = () => exportPdf({ module: 'members', title: fund.name, orgName: 'Welfare Society of Uga Resorts',
    summary: [['To collect', money(fund.people.reduce((n, p) => n + p.due, 0))], ['Collected', money(fund.people.reduce((n, p) => n + p.paid, 0))], ['Still to pay', money(fund.people.reduce((n, p) => n + owes(p), 0))]],
    sections: [{ columns: [{ header: 'Member', key: 'name' }, { header: 'Department', key: 'department' }, { header: 'To pay', key: 'due', money: true }, { header: 'Paid', key: 'paid', money: true }, { header: 'Outstanding', key: 'owes', money: true }, { header: 'Paid on', key: 'on' }],
      rows: fund.people.map((p) => ({ ...p, owes: owes(p), on: p.payments.map((x) => fmtDate(x.paid_on)).join(', ') })) }] }).catch((e) => toast.error(errMsg(e)))
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Share or print" description="Send the picture on WhatsApp, or save a PDF to print."
      footer={<div className="flex flex-wrap justify-end gap-2">
        {can('members', 'export') && <Button variant="outline" onClick={pdf}><FileText />PDF to print</Button>}
        <Button variant="outline" disabled={!pic} onClick={() => download(pic!.blob, name)}><ImageDown />Save picture</Button>
        {canShare && <Button variant="outline" onClick={() => navigator.share({ files: [file!], title: fund.name }).catch((e: Error) => { if (e.name !== 'AbortError') toast.error(errMsg(e)) })}><Share2 />Share</Button>}
        <Button disabled={!pic} onClick={copy}><MessageCircle />Copy picture</Button>
      </div>}>
      {error ? <Notice tone="warn">{error}</Notice> : pic ? <img src={pic.url} alt={`${fund.name}: who has paid and who still owes`} className="mx-auto w-full max-w-sm rounded-2xl border border-ink/10" />
        : <div className="flex justify-center py-16"><Spinner className="size-7" /></div>}
    </Dialog>
  )
}

function PayDialog({ fund, start, onClose }: { fund: Fund; start: string[]; onClose: () => void }) {
  const debtors = fund.people.filter(owes)
  const [ids, setIds] = useState<string[]>(start)
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(today())
  const [method, setMethod] = useState('cash')
  const chosen = debtors.filter((p) => ids.includes(p.member_id))
  const single = chosen.length === 1 ? chosen[0]! : null
  const total = single && amount ? Number(amount) : chosen.reduce((n, p) => n + owes(p), 0)
  const save = useAction(() => rpc<string>('record_member_payments', { p_collection: fund.id, p_members: ids, p_date: date, p_method: method, p_amount: single && amount ? Number(amount) : null }),
    { invalidate: inval, onDone: (no) => { toast.success(`${money(total)} recorded in Finance as ${no}`); onClose() } })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Record payments" description={fund.name}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button form="fund-pay" loading={save.isPending} disabled={!chosen.length || !(total > 0)}><Banknote />Record {money(total)}</Button></>}>
      <form id="fund-pay" className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
        <fieldset><legend className="mb-2 text-sm font-semibold">Who paid?</legend>
          <div className="max-h-64 space-y-2 overflow-y-auto rounded-2xl bg-paper p-4">
            {debtors.map((p) => <Checkbox key={p.member_id} label={<span>{p.name} <span className="num text-stone-500">· {money(owes(p))}</span></span>} checked={ids.includes(p.member_id)}
              onChange={(e) => { setAmount(''); setIds(e.target.checked ? [...ids, p.member_id] : ids.filter((x) => x !== p.member_id)) }} />)}
          </div></fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Date paid" required><Input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} required /></Field>
          <Field label="How" required><Select value={method} onChange={(e) => setMethod(e.target.value)}><option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option><option value="cheque">Cheque</option><option value="other">Other</option></Select></Field>
          {single && <Field label="Amount (Rs.)" hint="Change it only if they paid a part" className="sm:col-span-2"><Input type="number" step="0.01" min={0.01} max={owes(single)} value={amount} placeholder={String(owes(single))} onChange={(e) => setAmount(e.target.value)} /></Field>}
        </div>
        <Notice>This also records the income in Finance (General Donations), so don't enter it there again.</Notice>
      </form>
    </Dialog>
  )
}

function FundDialog({ fund, members, onClose, onSaved }: { fund: Fund | null; members: MemberRow[]; onClose: () => void; onSaved: (id: string) => void }) {
  const { viewProperty, defaultProperty } = useAuth()
  const property = fund?.property_id ?? viewProperty ?? defaultProperty ?? null
  const has = (id: string) => fund?.people.find((p) => p.member_id === id)
  const list = members.filter((m) => m.property_id === property && (m.status === 'active' || has(m.id)))
  const [f, setF] = useState({ name: fund?.name ?? '', amount: fund ? String(fund.amount) : '', cost: fund ? String(fund.cost) : '' })
  const [ids, setIds] = useState<string[]>(fund ? fund.people.map((p) => p.member_id) : list.map((m) => m.id))
  const save = useAction(() => rpc<string>('save_member_collection', { p_id: fund?.id ?? null, p_name: f.name, p_amount: Number(f.amount), p_cost: Number(f.cost || 0), p_members: ids, p_property: property }),
    { success: fund ? 'Collection updated' : 'Collection started', invalidate: inval, onDone: (id) => { onSaved(id); onClose() } })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={fund ? 'Edit collection' : 'New collection'} description="Money members put together for a gift, a donation or a trip."
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button form="fund-form" loading={save.isPending} disabled={!ids.length}>Save</Button></>}>
      <form id="fund-form" className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
        <Field label="What is it for?" required className="sm:col-span-2"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={3} maxLength={80} placeholder="e.g. Umbrella donation for helping staff" /></Field>
        <Field label="Each person gives (Rs.)" required hint={fund ? 'A new amount applies to people who have not paid anything' : undefined}><Input type="number" min={0.01} step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required /></Field>
        <Field label="What it costs (Rs.)" hint="Shows what is left over"><Input type="number" min={0} step="0.01" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} /></Field>
        <fieldset className="sm:col-span-2"><legend className="mb-2 text-sm font-semibold">Who is paying? ({ids.length})</legend>
          <div className="grid max-h-64 gap-2 overflow-y-auto rounded-2xl bg-paper p-4 sm:grid-cols-2">
            {list.map((m) => <Checkbox key={m.id} label={m.full_name} checked={ids.includes(m.id)} disabled={!!has(m.id)?.paid} onChange={(e) => setIds(e.target.checked ? [...ids, m.id] : ids.filter((x) => x !== m.id))} />)}
          </div></fieldset>
      </form>
    </Dialog>
  )
}
