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
  const { can, isSuperAdmin, multiProperty } = useAuth()
  const s = useSettings()
  const editable = can('system_settings', 'edit') && multiProperty // site settings are shared by every property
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
        <Card><CardHeader title="Receipts and invoices" description="Copied (CC) on every payment email sent to a buyer" />
          <CardBody><form className="space-y-3" onSubmit={(e) => submit(e, (f) => [['receipt_cc', String(f.get('receipt_cc')).split(/[,;\s]+/).filter(Boolean).join(', ')]])}>
            <fieldset disabled={!editable} className="space-y-3">
              <Field label="Copy every email to" hint="Email addresses separated by commas. Leave empty to copy nobody. Buyers can see these."><Input name="receipt_cc" defaultValue={d.receipt_cc ?? ''} /></Field>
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
  const staffList = useQuery({ enabled: isSuperAdmin, queryKey: ['admins'], queryFn: async () => unwrap(await supabase.from('users').select('id, full_name, email, status, system_roles(level, key)').eq('status', 'active')) as unknown as
    { id: string; full_name: string; email: string; system_roles: { level: number; key: string } }[] })
  const admins = { data: staffList.data?.filter((u) => u.system_roles.level === 2) }
  const supers = staffList.data?.filter((u) => u.system_roles.key === 'super_admin') ?? []
  const [mode, setMode] = useState<{ kind: 'initiate' | 'accept' | 'add' | 'remove'; id?: string; name?: string } | null>(null)
  const incoming = transfers.data?.find((t) => t.status === 'pending' && t.to_user === staff?.id && new Date(t.expires_at) > new Date())
  const pendingOut = transfers.data?.find((t) => t.status === 'pending' && t.from_user === staff?.id)
  if (!isSuperAdmin && !incoming) return null
  return (
    <div className="space-y-6">
    {isSuperAdmin && (
      <Card className="border-gold-300">
        <CardHeader title={<span className="flex items-center gap-2"><ShieldAlert className="size-5 text-gold-500" />Super Admins</span>}
          description="Super Admins have full control of every property. Add or remove one with your password. There is always at least one."
          action={<Button size="sm" variant="outline" disabled={!admins.data?.length} onClick={() => setMode({ kind: 'add' })}>Add a Super Admin…</Button>} />
        <CardBody>
          <ul className="divide-y divide-stone-100">
            {supers.map((u) => (
              <li key={u.id} className="flex items-center justify-between gap-3 py-2.5">
                <div><p className="font-medium">{u.full_name}{u.id === staff?.id && <span className="ml-1.5 text-xs text-stone-500">(you)</span>}</p><p className="text-xs text-stone-500">{u.email}</p></div>
                {supers.length > 1 && <Button size="sm" variant="ghost" className="text-red-600" onClick={() => setMode({ kind: 'remove', id: u.id, name: u.full_name })}>{u.id === staff?.id ? 'Step down' : 'Remove'}</Button>}
              </li>
            ))}
          </ul>
        </CardBody>
      </Card>
    )}
    <Card className="border-gold-300">
      <CardHeader title={<span className="flex items-center gap-2"><ShieldAlert className="size-5 text-gold-500" />Super Admin transfer</span>}
        description="Hand your Super Admin role to an administrator and become a Welfare Admin yourself. They must accept within 48 hours; both re-enter their password." />
      <CardBody className="space-y-3">
        {incoming && <Notice tone="warn"><b>{incoming.from.full_name}</b> has nominated you as Super Admin. <Button size="sm" className="ml-2" onClick={() => setMode({ kind: 'accept', id: incoming.id })}>Review & accept</Button></Notice>}
        {pendingOut && <p className="text-sm">Pending: waiting for <b>{pendingOut.to.full_name}</b> to accept (expires {fmtDateTime(pendingOut.expires_at)}). <Button size="sm" variant="link" onClick={async () => { try { await rpc('cancel_sa_transfer', { p_id: pendingOut.id }); await transfers.refetch() } catch (e) { toast.error(errMsg(e)) } }}>Cancel</Button></p>}
        {isSuperAdmin && !pendingOut && <Button variant="outline" onClick={() => setMode({ kind: 'initiate' })}>Nominate a new Super Admin…</Button>}
        {!!transfers.data?.length && <ul className="text-xs text-stone-500">{transfers.data.map((t) => <li key={t.id}>{fmtDateTime(t.created_at)}: {t.from.full_name} → {t.to.full_name} <StatusBadge status={t.status} /></li>)}</ul>}
      </CardBody>
    </Card>
      {mode && <TransferDialog mode={mode} admins={admins.data ?? []} onClose={() => setMode(null)} onDone={async () => { setMode(null); await transfers.refetch(); await staffList.refetch(); await refresh() }} />}
    </div>
  )
}

function TransferDialog({ mode, admins, onClose, onDone }: { mode: { kind: 'initiate' | 'accept' | 'add' | 'remove'; id?: string; name?: string }; admins: { id: string; full_name: string }[]; onClose: () => void; onDone: () => void }) {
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
      else if (mode.kind === 'add') await rpc('grant_super_admin', { p_user: f.get('to') })
      else if (mode.kind === 'remove') await rpc('revoke_super_admin', { p_user: mode.id })
      else await rpc('accept_sa_transfer', { p_id: mode.id })
      toast.success({ initiate: 'Nomination sent', add: 'Super Admin added', remove: 'Super Admin removed', accept: 'You are now the Super Admin' }[mode.kind])
      onDone()
    } catch (err) { toast.error(errMsg(err)) } finally { setBusy(false) }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}
      title={{ initiate: 'Nominate new Super Admin', add: 'Add a Super Admin', remove: staff?.id === mode.id ? 'Step down as Super Admin' : `Remove ${mode.name} as Super Admin`, accept: 'Accept Super Admin role' }[mode.kind]}
      description={{ initiate: 'After acceptance you become a Welfare Admin. This cannot be undone without a new transfer.',
        add: 'They get full control of every property, including managing administrators and other Super Admins. You both stay Super Admin.',
        remove: 'They become a Welfare Admin and keep their account and history.', accept: 'The current Super Admin becomes a Welfare Admin.' }[mode.kind]}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button variant="destructive" form="sat-form" loading={busy}>Confirm</Button></>}>
      <form id="sat-form" className="space-y-3" onSubmit={submit}>
        {(mode.kind === 'initiate' || mode.kind === 'add') && <Field label="Administrator" required><Select name="to" required>{admins.map((a) => <option key={a.id} value={a.id}>{a.full_name}</option>)}</Select></Field>}
        <Field label="Your password" required><Input name="password" type="password" required autoComplete="current-password" /></Field>
      </form>
    </Dialog>
  )
}
