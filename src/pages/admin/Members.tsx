import { useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Download, FileSpreadsheet, MoreHorizontal, Plus, Upload, UserCheck } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/lib/auth'
import { publicUrl, rpc, supabase, unwrap, uploadFile } from '@/lib/supabase'
import { useAction } from '@/lib/hooks'
import { exportExcel, exportPdf, readExcel } from '@/lib/export'
import { Avatar, Button, Card, DataTable, Dialog, Dropdown, Field, Input, Notice, PageHeader, Select, StatusBadge, Tabs, TabsContent, TabsList, TabsTrigger, Textarea, type Column } from '@/components/ui'
import { errMsg, fmtDate } from '@/lib/utils'
import { PropertyBadge, PropertyField } from '@/components/Property'
import { FundStatus, MemberFunds, useMemberFunds } from '@/components/memberFunds'

export type Member = {
  id: string; member_no: string; full_name: string; employee_id: string | null; department: string | null; email: string | null
  contact_number: string | null; status: string; membership_start: string; membership_end: string | null; avatar_url: string | null; notes: string | null
  property_id?: string
}

export default function Members() {
  const { can, viewProperty } = useAuth()
  // /admin/members/collections opens the Collections tab, so the link can be shared
  const { view } = useParams(), nav = useNavigate()
  const [status, setStatus] = useState('active')
  const [dept, setDept] = useState('')
  const [editing, setEditing] = useState<Member | 'new' | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const q = useQuery({ queryKey: ['members'], queryFn: async () => unwrap(await supabase.from('welfare_members').select('*').order('full_name')) as Member[] })
  const departments = useMemo(() => [...new Set((q.data ?? []).filter((m) => !viewProperty || m.property_id === viewProperty).map((m) => m.department).filter(Boolean))].sort() as string[], [q.data, viewProperty])
  const rows = (q.data ?? []).filter((m) => (!viewProperty || m.property_id === viewProperty) && (!status || m.status === status) && (!dept || m.department === dept))
  const { funds, isError: noFunds } = useMemberFunds()
  const toggle = useAction((m: Member) => rpc('upsert_member', { p_id: m.id, p_data: { ...m, status: m.status === 'active' ? 'inactive' : 'active' } }),
    { success: 'Membership updated', invalidate: [['members']] })

  const cols: Column<Member>[] = [
    { key: 'name', header: 'Member', sortValue: (m) => m.full_name, cell: (m) => (
      <div className="flex items-center gap-3"><Avatar name={m.full_name} url={m.avatar_url} size={32} />
        <div><p className="font-medium">{m.full_name}</p><p className="text-xs text-stone-500">{m.member_no}{m.employee_id && ` · Emp ${m.employee_id}`}</p><PropertyBadge id={m.property_id} className="mt-0.5" /></div></div>) },
    { key: 'dept', header: 'Department', sortValue: (m) => m.department, cell: (m) => m.department ?? '—', hideOnMobile: true },
    { key: 'contact', header: 'Contact', cell: (m) => <div className="text-xs"><p>{m.email ?? '—'}</p><p className="text-stone-500">{m.contact_number}</p></div>, hideOnMobile: true },
    { key: 'since', header: 'Membership', sortValue: (m) => m.membership_start, cell: (m) => <span className="text-xs">{fmtDate(m.membership_start)} → {m.membership_end ? fmtDate(m.membership_end) : 'ongoing'}</span>, hideOnMobile: true },
    ...(funds.length ? [{ key: 'fund', header: 'Outstanding', cell: (m: Member) => <FundStatus funds={funds} memberId={m.id} /> }] : []),
    { key: 'status', header: 'Status', cell: (m) => <StatusBadge status={m.status} /> },
    { key: 'act', header: '', className: 'text-right', cell: (m) => can('members', 'edit') && (
      <Dropdown trigger={<Button size="icon" variant="ghost" aria-label="Actions"><MoreHorizontal /></Button>} items={[
        { label: 'Edit', onSelect: () => setEditing(m) },
        { label: m.status === 'active' ? 'Deactivate membership' : 'Activate membership', onSelect: () => toggle.mutate(m), danger: m.status === 'active', hidden: m.status === 'active' && !can('members', 'delete') },
      ]} />) },
  ]

  const exportCols = [
    { header: 'Member ID', key: 'member_no' }, { header: 'Full name', key: 'full_name', width: 28 }, { header: 'Employee ID', key: 'employee_id' },
    { header: 'Department', key: 'department' }, { header: 'Email', key: 'email', width: 28 }, { header: 'Contact', key: 'contact_number' },
    { header: 'Status', key: 'status' }, { header: 'Start', key: 'membership_start' }, { header: 'End', key: 'membership_end' },
  ]
  return (
    <div>
      <PageHeader title="Welfare members" description="The membership directory. Login accounts are managed separately under Users."
        actions={<>
          {can('members', 'export') && (
            <Dropdown trigger={<Button variant="outline"><Download />Export</Button>} items={[
              { label: <><FileSpreadsheet />Excel</>, onSelect: () => exportExcel({ module: 'members', title: 'Member directory', sections: [{ heading: 'Members', columns: exportCols, rows }] }).catch((e) => toast.error(errMsg(e))) },
              { label: <><Download />PDF</>, onSelect: () => exportPdf({ module: 'members', title: 'Member directory', landscape: true, sections: [{ columns: exportCols, rows }] }).catch((e) => toast.error(errMsg(e))) },
            ]} />
          )}
          {can('members', 'create') && <Button variant="outline" onClick={() => setImportOpen(true)}><Upload />Import</Button>}
          {can('members', 'create') && <Button onClick={() => setEditing('new')}><Plus />Add member</Button>}
        </>} />
      <Tabs value={view === 'collections' && !noFunds ? 'funds' : view === 'verification' && can('members', 'approve') ? 'verify' : 'directory'}
        onValueChange={(v) => nav(v === 'funds' ? '/admin/members/collections' : v === 'verify' ? '/admin/members/verification' : '/admin/members', { replace: true })}>
        {(can('members', 'approve') || !noFunds) && <TabsList className="print:hidden"><TabsTrigger value="directory">Directory</TabsTrigger>{!noFunds && <TabsTrigger value="funds">Collections</TabsTrigger>}
          {can('members', 'approve') && <TabsTrigger value="verify">Store member verification</TabsTrigger>}</TabsList>}
        <TabsContent value="directory">
          <Card>
            <DataTable rows={rows} columns={cols} loading={q.isLoading} error={q.error} onRetry={q.refetch} rowKey={(m) => m.id}
              search={(m) => `${m.full_name} ${m.member_no} ${m.employee_id ?? ''} ${m.email ?? ''} ${m.department ?? ''}`} searchPlaceholder="Search name, ID, email…"
              toolbar={<>
                <Select className="w-auto" value={dept} onChange={(e) => setDept(e.target.value)} aria-label="Department"><option value="">All departments</option>{departments.map((d) => <option key={d}>{d}</option>)}</Select>
                <Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option><option value="suspended">Suspended</option></Select>
              </>} />
          </Card>
        </TabsContent>
        <TabsContent value="funds"><MemberFunds members={q.data ?? []} /></TabsContent>
        <TabsContent value="verify"><VerifyCustomers members={q.data ?? []} /></TabsContent>
      </Tabs>
      {editing && <MemberDialog member={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {importOpen && <ImportDialog onClose={() => setImportOpen(false)} />}
    </div>
  )
}

function MemberDialog({ member, onClose }: { member: Member | null; onClose: () => void }) {
  const { defaultProperty } = useAuth()
  const [propertyId, setPropertyId] = useState(member?.property_id ?? defaultProperty ?? '')
  const [avatar, setAvatar] = useState(member?.avatar_url ?? '')
  const [uploading, setUploading] = useState(false)
  const save = useAction((data: Record<string, unknown>) => rpc('upsert_member', { p_id: member?.id ?? null, p_data: { ...data, avatar_url: avatar, property_id: propertyId || null } }),
    { success: member ? 'Member updated' : 'Member added', invalidate: [['members']], onDone: onClose })
  async function onFile(f?: File) {
    if (!f) return
    setUploading(true)
    try { setAvatar(publicUrl('avatars', await uploadFile('avatars', `members/${member?.id ?? 'new'}`, f, 2))) } catch (e) { toast.error(errMsg(e)) } finally { setUploading(false) }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={member ? `Edit ${member.full_name}` : 'Add welfare member'} wide
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button form="member-form" loading={save.isPending}>Save</Button></>}>
      <form id="member-form" className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(Object.fromEntries(new FormData(e.currentTarget))) }}>
        <div className="flex items-center gap-4 sm:col-span-2">
          <Avatar name={member?.full_name} url={avatar} size={56} />
          <Field label="Profile picture" hint="JPG/PNG/WebP up to 2 MB"><Input type="file" accept="image/*" onChange={(e) => onFile(e.target.files?.[0])} disabled={uploading} /></Field>
        </div>
        <div className="sm:col-span-2"><PropertyField value={propertyId} onChange={setPropertyId} hint="The property whose welfare association this person belongs to" /></div>
        <Field label="Full name" required><Input name="full_name" defaultValue={member?.full_name} required minLength={2} /></Field>
        <Field label="Employee ID"><Input name="employee_id" defaultValue={member?.employee_id ?? ''} /></Field>
        <Field label="Department"><Input name="department" defaultValue={member?.department ?? ''} /></Field>
        <Field label="Email"><Input name="email" type="email" defaultValue={member?.email ?? ''} /></Field>
        <Field label="Contact number"><Input name="contact_number" defaultValue={member?.contact_number ?? ''} /></Field>
        <Field label="Membership status"><Select name="status" defaultValue={member?.status ?? 'active'}><option value="active">Active</option><option value="inactive">Inactive</option><option value="suspended">Suspended</option></Select></Field>
        <Field label="Membership start" required><Input name="membership_start" type="date" defaultValue={member?.membership_start ?? new Date().toISOString().slice(0, 10)} required /></Field>
        <Field label="Membership end"><Input name="membership_end" type="date" defaultValue={member?.membership_end ?? ''} /></Field>
        <Field label="Notes" className="sm:col-span-2"><Textarea name="notes" defaultValue={member?.notes ?? ''} /></Field>
      </form>
    </Dialog>
  )
}

function ImportDialog({ onClose }: { onClose: () => void }) {
  const { defaultProperty } = useAuth()
  const [propertyId, setPropertyId] = useState(defaultProperty ?? '')
  const [rows, setRows] = useState<Record<string, string>[]>([])
  const [result, setResult] = useState<{ imported: number; errors: { row: number; name: string; error: string }[] } | null>(null)
  const ref = useRef<HTMLInputElement>(null)
  const run = useAction(() => rpc<typeof result>('import_members', { p_rows: rows.map((r) => ({
    full_name: r.full_name ?? r.name, employee_id: r.employee_id, department: r.department, email: r.email,
    contact_number: r.contact_number ?? r.contact ?? r.phone, membership_start: r.membership_start, membership_end: r.membership_end, status: r.status || 'active', property_id: propertyId || null,
  })) }), { invalidate: [['members']], onDone: (r) => setResult(r) })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Import members from Excel" wide
      footer={<><Button variant="outline" onClick={onClose}>Close</Button>{!result && <Button disabled={!rows.length} loading={run.isPending} onClick={() => run.mutate()}>Import {rows.length} rows</Button>}</>}>
      <div className="space-y-4">
        <Notice>Use an .xlsx file whose first row has these headers: <b>full_name</b>, employee_id, department, email, contact_number, membership_start (YYYY-MM-DD), membership_end, status. Duplicate employee IDs or emails are reported and skipped.</Notice>
        <PropertyField value={propertyId} onChange={setPropertyId} label="Import into" />
        <Input ref={ref} type="file" accept=".xlsx" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { try { setRows(await readExcel(f)); setResult(null) } catch (err) { toast.error(errMsg(err)) } } }} />
        {rows.length > 0 && !result && <p className="text-sm text-stone-600">{rows.length} rows found. First: <b>{rows[0]!.full_name ?? rows[0]!.name}</b></p>}
        {result && (
          <div className="space-y-2 text-sm">
            <p className="font-medium text-brand-800"><UserCheck className="mr-1 inline size-4" />{result.imported} members imported.</p>
            {result.errors.length > 0 && <ul className="max-h-56 overflow-y-auto rounded-lg border border-red-200 bg-red-50 p-3 text-red-800">
              {result.errors.map((e) => <li key={e.row}>Row {e.row + 1} ({e.name ?? '?'}): {e.error}</li>)}</ul>}
          </div>
        )}
      </div>
    </Dialog>
  )
}

function VerifyCustomers({ members }: { members: Member[] }) {
  const q = useQuery({ queryKey: ['customers-claims'], queryFn: async () =>
    unwrap(await supabase.from('customers').select('id,customer_no,full_name,email,phone,member_claim,welfare_member_id,member_verified_at').not('auth_user_id', 'is', null).order('created_at', { ascending: false })) })
  const [pick, setPick] = useState<Record<string, string>>({})
  const verify = useAction((a: { c: string; m: string | null }) => rpc('verify_customer_member', { p_customer: a.c, p_member: a.m }), { success: 'Saved', invalidate: [['customers-claims']] })
  type C = NonNullable<typeof q.data>[number]
  const cols: Column<C>[] = [
    { key: 'c', header: 'Customer', cell: (c) => <div><p className="font-medium">{c.full_name}</p><p className="text-xs text-stone-500">{c.email} · {c.customer_no}</p></div> },
    { key: 'claim', header: 'Says they are', cell: (c) => c.member_claim ?? <span className="text-stone-400">—</span> },
    { key: 'link', header: 'Verified member', cell: (c) => c.welfare_member_id ? <span className="text-brand-800">{members.find((m) => m.id === c.welfare_member_id)?.full_name ?? 'Linked'}</span> : (
      <Select value={pick[c.id] ?? ''} onChange={(e) => setPick((p) => ({ ...p, [c.id]: e.target.value }))} aria-label="Member">
        <option value="">Choose member…</option>
        {members.filter((m) => m.status === 'active').map((m) => <option key={m.id} value={m.id}>{m.full_name} ({m.employee_id ?? m.member_no})</option>)}
      </Select>) },
    { key: 'a', header: '', className: 'text-right', cell: (c) => c.welfare_member_id
      ? <Button size="sm" variant="outline" onClick={() => verify.mutate({ c: c.id, m: null })}>Remove</Button>
      : <Button size="sm" disabled={!pick[c.id]} onClick={() => verify.mutate({ c: c.id, m: pick[c.id]! })}>Verify</Button> },
  ]
  return (
    <Card>
      <div className="p-4"><Notice>Member prices apply only after you link a store account to an active member record here. Customers' own claims are never trusted automatically.</Notice></div>
      <DataTable rows={q.data} columns={cols} loading={q.isLoading} rowKey={(c) => c.id} search={(c) => `${c.full_name} ${c.email} ${c.member_claim ?? ''}`} />
    </Card>
  )
}
