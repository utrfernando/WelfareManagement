import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ShieldAlert } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/lib/auth'
import { rpc, supabase, unwrap } from '@/lib/supabase'
import { useAction, useSettings } from '@/lib/hooks'
import { Button, Card, CardBody, CardHeader, Checkbox, Dialog, Field, Input, Notice, PageHeader, Select, StatusBadge, Textarea } from '@/components/ui'
import { errMsg, fmtDateTime } from '@/lib/utils'

export default function Settings() {
  const { can, isSuperAdmin } = useAuth()
  const s = useSettings()
  const editable = can('system_settings', 'edit')
  const save = useAction(async (entries: [string, unknown][]) => { for (const [k, v] of entries) await rpc('update_setting', { p_key: k, p_value: v }) },
    { success: 'Settings saved', invalidate: [['settings']] })
  if (!s.data) return null
  const d = s.data as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  function submit(e: React.FormEvent<HTMLFormElement>, build: (f: FormData) => [string, unknown][]) { e.preventDefault(); save.mutate(build(new FormData(e.currentTarget))) }
  return (
    <div className="space-y-6">
      <PageHeader title="System settings" description={editable ? undefined : 'Read only: you need System Settings → Edit to change these.'} />
      <SuperAdminTransfer />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card><CardHeader title="Organisation & website" />
          <CardBody><form className="space-y-3" onSubmit={(e) => submit(e, (f) => [['org_name', f.get('org_name')], ['org_tagline', f.get('org_tagline')], ['org_about', f.get('org_about')],
            ['contact', { email: f.get('email'), phone: f.get('phone'), address: f.get('address') }]])}>
            <fieldset disabled={!editable} className="space-y-3">
              <Field label="Association name"><Input name="org_name" defaultValue={d.org_name} required /></Field>
              <Field label="Tagline"><Input name="org_tagline" defaultValue={d.org_tagline} /></Field>
              <Field label="About us"><Textarea name="org_about" defaultValue={d.org_about} rows={4} /></Field>
              <div className="grid gap-3 sm:grid-cols-2"><Field label="Contact email"><Input name="email" type="email" defaultValue={d.contact?.email} /></Field><Field label="Contact phone"><Input name="phone" defaultValue={d.contact?.phone} /></Field></div>
              <Field label="Address"><Textarea name="address" defaultValue={d.contact?.address} rows={2} /></Field>
              {editable && <Button loading={save.isPending}>Save</Button>}
            </fieldset>
          </form></CardBody>
        </Card>
        <Card><CardHeader title="Bank transfer details" description="Shown to customers at checkout" />
          <CardBody><form className="space-y-3" onSubmit={(e) => submit(e, (f) => [['bank_details', Object.fromEntries(['bank', 'branch', 'account_name', 'account_no', 'instructions'].map((k) => [k, f.get(k)]))]])}>
            <fieldset disabled={!editable} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2"><Field label="Bank"><Input name="bank" defaultValue={d.bank_details?.bank} /></Field><Field label="Branch"><Input name="branch" defaultValue={d.bank_details?.branch} /></Field></div>
              <Field label="Account name"><Input name="account_name" defaultValue={d.bank_details?.account_name} /></Field>
              <Field label="Account number"><Input name="account_no" defaultValue={d.bank_details?.account_no} /></Field>
              <Field label="Instructions"><Textarea name="instructions" defaultValue={d.bank_details?.instructions} rows={2} /></Field>
              {editable && <Button loading={save.isPending}>Save</Button>}
            </fieldset>
          </form></CardBody>
        </Card>
        <Card><CardHeader title="Finance & store rules" />
          <CardBody><form className="space-y-3" onSubmit={(e) => submit(e, (f) => [['require_expense_review', f.get('review') === 'on'], ['financial_year_start_month', Number(f.get('fy'))],
            ['order_reservation_hours', Number(f.get('hours'))], ['customer_cancel_statuses', f.getAll('cancel')]])}>
            <fieldset disabled={!editable} className="space-y-3">
              <Checkbox name="review" label="Expenses need a finance review before final approval (recommended)" defaultChecked={d.require_expense_review !== false} />
              <Field label="Financial year starts in"><Select name="fy" defaultValue={String(d.financial_year_start_month ?? 4)}>{['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'].map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</Select></Field>
              <Field label="Hold stock for unpaid orders (hours)" hint="Unpaid pending orders are cancelled after this and their stock released"><Input name="hours" type="number" min={1} max={720} defaultValue={d.order_reservation_hours ?? 72} /></Field>
              <div><p className="mb-1 text-sm font-medium text-stone-700">Customers may cancel online while the order is</p>
                <div className="flex gap-4">{['pending', 'confirmed'].map((st) => <Checkbox key={st} name="cancel" value={st} label={st} defaultChecked={(d.customer_cancel_statuses ?? ['pending']).includes(st)} />)}</div></div>
              <Notice>Card / online payments stay disabled until a payment gateway is configured.</Notice>
              {editable && <Button loading={save.isPending}>Save</Button>}
            </fieldset>
          </form></CardBody>
        </Card>
        {isSuperAdmin && <EventCategories />}
      </div>
    </div>
  )
}

function EventCategories() {
  const q = useQuery({ queryKey: ['event-cats'], queryFn: async () => unwrap(await supabase.from('event_categories').select('*').order('name')) })
  const [name, setName] = useState('')
  const [kind, setKind] = useState('general')
  const add = useAction(async () => unwrap(await supabase.from('event_categories').insert({ name: name.trim(), kind }).select('id')), { success: 'Category added', invalidate: [['event-cats']], onDone: () => setName('') })
  return (
    <Card><CardHeader title="Event categories" description="The type decides which module permission applies (Awurudu / UGA Battle / Events)." />
      <ul className="divide-y divide-stone-100">{(q.data ?? []).map((c) => <li key={c.id} className="flex justify-between px-5 py-2 text-sm"><span>{c.name}</span><span className="text-xs text-stone-500">{c.kind}</span></li>)}</ul>
      <div className="flex gap-2 border-t border-stone-100 p-4"><Input placeholder="New category" value={name} onChange={(e) => setName(e.target.value)} />
        <Select className="w-36" value={kind} onChange={(e) => setKind(e.target.value)}><option value="general">General</option><option value="awurudu">Awurudu</option><option value="sports">Sports</option></Select>
        <Button disabled={!name.trim()} loading={add.isPending} onClick={() => add.mutate()}>Add</Button></div>
    </Card>
  )
}

function SuperAdminTransfer() {
  const { isSuperAdmin, staff, refresh } = useAuth()
  const transfers = useQuery({ queryKey: ['sa-transfers'], queryFn: async () => unwrap(await supabase.from('super_admin_transfers').select('*, from:users!super_admin_transfers_from_user_fkey(full_name), to:users!super_admin_transfers_to_user_fkey(full_name)').order('created_at', { ascending: false }).limit(5)) as unknown as
    { id: string; status: string; from_user: string; to_user: string; created_at: string; expires_at: string; from: { full_name: string }; to: { full_name: string } }[] })
  const admins = useQuery({ enabled: isSuperAdmin, queryKey: ['admins'], queryFn: async () => (unwrap(await supabase.from('users').select('id, full_name, status, system_roles(level, key)').eq('status', 'active')) as unknown as
    { id: string; full_name: string; system_roles: { level: number; key: string } }[]).filter((u) => u.system_roles.level === 2) })
  const [mode, setMode] = useState<{ kind: 'initiate' | 'accept'; id?: string } | null>(null)
  const incoming = transfers.data?.find((t) => t.status === 'pending' && t.to_user === staff?.id && new Date(t.expires_at) > new Date())
  const pendingOut = transfers.data?.find((t) => t.status === 'pending' && t.from_user === staff?.id)
  if (!isSuperAdmin && !incoming) return null
  return (
    <Card className="border-gold-300">
      <CardHeader title={<span className="flex items-center gap-2"><ShieldAlert className="size-5 text-gold-500" />Super Admin transfer</span>}
        description="Two-step: the current Super Admin nominates an active administrator, who must accept within 48 hours. Both re-enter their password." />
      <CardBody className="space-y-3">
        {incoming && <Notice tone="warn"><b>{incoming.from.full_name}</b> has nominated you as Super Admin. <Button size="sm" className="ml-2" onClick={() => setMode({ kind: 'accept', id: incoming.id })}>Review & accept</Button></Notice>}
        {pendingOut && <p className="text-sm">Pending: waiting for <b>{pendingOut.to.full_name}</b> to accept (expires {fmtDateTime(pendingOut.expires_at)}). <Button size="sm" variant="link" onClick={async () => { try { await rpc('cancel_sa_transfer', { p_id: pendingOut.id }); await transfers.refetch() } catch (e) { toast.error(errMsg(e)) } }}>Cancel</Button></p>}
        {isSuperAdmin && !pendingOut && <Button variant="outline" onClick={() => setMode({ kind: 'initiate' })}>Nominate a new Super Admin…</Button>}
        {!!transfers.data?.length && <ul className="text-xs text-stone-500">{transfers.data.map((t) => <li key={t.id}>{fmtDateTime(t.created_at)}: {t.from.full_name} → {t.to.full_name} <StatusBadge status={t.status} /></li>)}</ul>}
      </CardBody>
      {mode && <TransferDialog mode={mode} admins={admins.data ?? []} onClose={() => setMode(null)} onDone={async () => { setMode(null); await transfers.refetch(); await refresh() }} />}
    </Card>
  )
}

function TransferDialog({ mode, admins, onClose, onDone }: { mode: { kind: 'initiate' | 'accept'; id?: string }; admins: { id: string; full_name: string }[]; onClose: () => void; onDone: () => void }) {
  const { staff } = useAuth()
  const [busy, setBusy] = useState(false)
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    setBusy(true)
    try {
      // fresh password sign-in: the database checks it happened within the last 10 minutes
      const { error } = await supabase.auth.signInWithPassword({ email: staff!.email, password: String(f.get('password')) })
      if (error) throw new Error('Password is incorrect')
      if (mode.kind === 'initiate') await rpc('initiate_sa_transfer', { p_to: f.get('to') })
      else await rpc('accept_sa_transfer', { p_id: mode.id })
      toast.success(mode.kind === 'initiate' ? 'Nomination sent' : 'You are now the Super Admin')
      onDone()
    } catch (err) { toast.error(errMsg(err)) } finally { setBusy(false) }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={mode.kind === 'initiate' ? 'Nominate new Super Admin' : 'Accept Super Admin role'}
      description={mode.kind === 'initiate' ? 'After acceptance you become a Welfare Admin. This cannot be undone without a new transfer.' : 'The current Super Admin becomes a Welfare Admin.'}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button variant="destructive" form="sat-form" loading={busy}>Confirm</Button></>}>
      <form id="sat-form" className="space-y-3" onSubmit={submit}>
        {mode.kind === 'initiate' && <Field label="Administrator" required><Select name="to" required>{admins.map((a) => <option key={a.id} value={a.id}>{a.full_name}</option>)}</Select></Field>}
        <Field label="Your password" required><Input name="password" type="password" required autoComplete="current-password" /></Field>
      </form>
    </Dialog>
  )
}
