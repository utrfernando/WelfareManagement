import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { MoreHorizontal, Plus, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/lib/auth'
import { rpc, supabase, unwrap } from '@/lib/supabase'
import { DeleteUserDialog, generatePassword, LoginDetailsDialog, PasswordField, passwordProblem, sendResetLink, SetPasswordDialog, type LoginDetails } from '@/components/UserPasswords'
import { useAction } from '@/lib/hooks'
import { Avatar, Badge, Button, Card, Checkbox, DataTable, Dialog, Dropdown, Field, Input, Notice, PageHeader, Select, StatusBadge, Tabs, TabsList, TabsTrigger, useConfirm, type Column } from '@/components/ui'
import { errMsg, fmtDateTime } from '@/lib/utils'
import { PropertyBadge, PropertyField } from '@/components/Property'

export type UserRow = {
  id: string; username: string; full_name: string; email: string; contact_number: string | null; avatar_url: string | null
  status: string; system_role_id: string; welfare_member_id: string | null; last_login_at: string | null; created_at: string
  system_roles: { key: string; name: string; level: number } | null
  welfare_members: { full_name: string; member_no: string } | null
  property_id?: string; all_properties?: boolean
}
export type Role = { id: string; key: string; name: string; level: number; is_active: boolean; is_system: boolean; description: string | null }

export function useUsersData() {
  const users = useQuery({ queryKey: ['users'], queryFn: async () =>
    unwrap(await supabase.from('users').select('*, system_roles(key,name,level), welfare_members!users_welfare_member_id_fkey(full_name, member_no)').order('full_name')) as unknown as UserRow[] })
  const roles = useQuery({ queryKey: ['roles'], queryFn: async () => unwrap(await supabase.from('system_roles').select('*').order('level').order('name')) as Role[] })
  const positionsByMember = useQuery({ queryKey: ['active-positions-by-member'], queryFn: async () => {
    const rows = unwrap(await supabase.from('committee_assignments').select('member_id, is_active, welfare_positions(name), committee_terms!inner(status)').eq('committee_terms.status', 'active').eq('is_active', true)) as unknown as
      { member_id: string; welfare_positions: { name: string } }[]
    const m = new Map<string, string[]>()
    rows.forEach((r) => m.set(r.member_id, [...(m.get(r.member_id) ?? []), r.welfare_positions.name]))
    return m
  } })
  return { users, roles, positionsByMember }
}

export default function Users() {
  const { can, staff, isSuperAdmin, viewProperty } = useAuth()
  const nav = useNavigate()
  const confirm = useConfirm()
  const { users, roles, positionsByMember } = useUsersData()
  const [tab, setTab] = useState('admins')
  const [position, setPosition] = useState('')
  const [editing, setEditing] = useState<UserRow | 'new' | null>(null)
  const [settingPw, setSettingPw] = useState<UserRow | null>(null)
  const [deleting, setDeleting] = useState<UserRow | null>(null)
  const [details, setDetails] = useState<LoginDetails | null>(null)
  const posMap = positionsByMember.data ?? new Map<string, string[]>()
  const allPositions = useMemo(() => [...new Set([...posMap.values()].flat())].sort(), [posMap])

  const posOf = (u: UserRow) => (u.welfare_member_id ? posMap.get(u.welfare_member_id) : undefined) ?? []
  const rows = (users.data ?? []).filter((u) => {
    const lvl = u.system_roles?.level ?? 3
    const inTab = tab === 'deactivated' ? u.status === 'inactive'
      : u.status === 'inactive' ? false
      : tab === 'admins' ? lvl <= 2
      : tab === 'committee' ? lvl > 2 && posOf(u).length > 0
      : lvl > 2 && posOf(u).length === 0
    return inTab && (!position || posOf(u).includes(position)) && (!viewProperty || u.property_id === viewProperty)
  })

  const setStatus = useAction(async (a: { u: UserRow; status: string }) => rpc('admin_update_user', {
    p_user: a.u.id, p_full_name: a.u.full_name, p_username: a.u.username, p_contact: a.u.contact_number, p_role_id: a.u.system_role_id,
    p_member_id: a.u.welfare_member_id, p_status: a.status, p_avatar_url: null }), { success: 'Account updated', invalidate: [['users']] })

  async function resetPassword(u: UserRow) {
    if (!(await confirm({ title: `Email a password reset link to ${u.email}?`, description: 'They choose their own password from the link. The email comes from UGA Arena and only a few can be sent per hour.', confirmLabel: 'Send link' }))) return
    try { await sendResetLink(u); toast.success('Reset link sent') } catch (e) { toast.error(errMsg(e)) }
  }
  const canPw = (u: UserRow) => can('user_management', 'edit') && (u.id === staff?.id || isSuperAdmin || (u.system_roles?.level ?? 3) > 2)

  const editable = (u: UserRow) => can('user_management', 'edit') && u.id !== staff?.id && (isSuperAdmin || (u.system_roles?.level ?? 3) > 2)
  const cols: Column<UserRow>[] = [
    { key: 'u', header: 'User', sortValue: (u) => u.full_name, cell: (u) => (
      <div className="flex items-center gap-3"><Avatar name={u.full_name} url={u.avatar_url} size={34} />
        <div><p className="font-medium">{u.full_name} {u.system_roles?.key === 'super_admin' && <ShieldCheck className="inline size-4 text-gold-500" aria-label="Super Admin" />}</p>
          <p className="text-xs text-stone-500">@{u.username} · {u.email}</p>
          <div className="mt-0.5 flex gap-1"><PropertyBadge id={u.property_id} />{u.all_properties && <Badge tone="blue">sees all properties</Badge>}</div></div></div>) },
    { key: 'role', header: 'Role', sortValue: (u) => u.system_roles?.name ?? '', cell: (u) => <Badge tone={(u.system_roles?.level ?? 3) <= 2 ? 'gold' : 'neutral'}>{u.system_roles?.name}</Badge> },
    { key: 'pos', header: 'Welfare position', cell: (u) => posOf(u).length ? posOf(u).map((p) => <Badge key={p} tone="green" className="mr-1">{p}</Badge>) : <span className="text-stone-400">—</span>, hideOnMobile: true },
    { key: 'member', header: 'Member record', cell: (u) => u.welfare_members ? <span className="text-xs">{u.welfare_members.member_no}</span> : <span className="text-xs text-stone-400">Not linked</span>, hideOnMobile: true },
    { key: 'login', header: 'Last sign-in', sortValue: (u) => u.last_login_at, cell: (u) => <span className="text-xs">{fmtDateTime(u.last_login_at)}</span>, hideOnMobile: true },
    { key: 'status', header: 'Status', cell: (u) => <StatusBadge status={u.status} /> },
    { key: 'a', header: '', className: 'text-right', cell: (u) => (
      <div onClick={(e) => e.stopPropagation()}>
        <Dropdown trigger={<Button size="icon" variant="ghost" aria-label="Actions"><MoreHorizontal /></Button>} items={[
          { label: 'View profile & activity', onSelect: () => nav(`/admin/users/${u.id}`) },
          { label: 'Edit / assign role', onSelect: () => setEditing(u), hidden: !editable(u) },
          { label: 'Set password…', onSelect: () => setSettingPw(u), hidden: !canPw(u) },
          { label: 'Email a password reset link', onSelect: () => resetPassword(u), hidden: !can('user_management', 'edit') || (u.system_roles?.key === 'super_admin' && !isSuperAdmin) },
          { label: 'Activate', onSelect: () => setStatus.mutate({ u, status: 'active' }), hidden: !editable(u) || u.status === 'active' },
          { label: 'Deactivate', danger: true, hidden: !editable(u) || u.status === 'inactive' || !can('user_management', 'delete') || u.system_roles?.key === 'super_admin',
            onSelect: async () => { if (await confirm({ title: `Deactivate ${u.full_name}?`, description: 'They will be signed out of all features immediately. History is kept.', destructive: true, confirmLabel: 'Deactivate' })) setStatus.mutate({ u, status: 'inactive' }) } },
          { label: 'Delete permanently…', danger: true, onSelect: () => setDeleting(u),
            hidden: !can('user_management', 'delete') || u.id === staff?.id || u.system_roles?.key === 'super_admin' || (!isSuperAdmin && (u.system_roles?.level ?? 3) <= 2) },
        ]} />
      </div>) },
  ]
  const counts = (t: string) => (users.data ?? []).filter((u) => !viewProperty || u.property_id === viewProperty).filter((u) => {
    const lvl = u.system_roles?.level ?? 3
    return t === 'deactivated' ? u.status === 'inactive' : u.status !== 'inactive' && (t === 'admins' ? lvl <= 2 : t === 'committee' ? lvl > 2 && posOf(u).length > 0 : lvl > 2 && !posOf(u).length)
  }).length

  return (
    <div>
      <PageHeader title="User management" description="System login accounts. Welfare positions come from the active committee term via the linked member record."
        actions={can('user_management', 'create') && <Button onClick={() => setEditing('new')}><Plus />Add user</Button>} />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="admins">Administrators ({counts('admins')})</TabsTrigger>
          <TabsTrigger value="committee">Welfare Committee ({counts('committee')})</TabsTrigger>
          <TabsTrigger value="other">Other Users ({counts('other')})</TabsTrigger>
          <TabsTrigger value="deactivated">Deactivated ({counts('deactivated')})</TabsTrigger>
        </TabsList>
      </Tabs>
      <Card>
        <DataTable rows={rows} columns={cols} loading={users.isLoading} error={users.error} onRetry={users.refetch} rowKey={(u) => u.id}
          onRowClick={(u) => nav(`/admin/users/${u.id}`)} search={(u) => `${u.full_name} ${u.username} ${u.email} ${u.system_roles?.name}`}
          toolbar={<Select className="w-auto" value={position} onChange={(e) => setPosition(e.target.value)} aria-label="Filter by position">
            <option value="">All positions</option>{allPositions.map((p) => <option key={p}>{p}</option>)}</Select>} />
      </Card>
      {editing && <UserDialog user={editing === 'new' ? null : editing} roles={roles.data ?? []} onClose={() => setEditing(null)} onCreated={setDetails} />}
      {settingPw && <SetPasswordDialog user={settingPw} onClose={() => setSettingPw(null)} onDone={(d) => { setSettingPw(null); setDetails(d) }} />}
      {details && <LoginDetailsDialog details={details} onClose={() => setDetails(null)} />}
      {deleting && <DeleteUserDialog user={deleting} onClose={() => setDeleting(null)} onDeleted={() => { setDeleting(null); users.refetch() }} />}
    </div>
  )
}

export function UserDialog({ user, roles, onClose, onCreated }: { user: UserRow | null; roles: Role[]; onClose: () => void; onCreated?: (d: LoginDetails) => void }) {
  const { isSuperAdmin } = useAuth()
  const members = useQuery({ queryKey: ['members-active'], queryFn: async () => unwrap(await supabase.from('welfare_members').select('id, full_name, member_no, department').eq('status', 'active').order('full_name')) })
  const assignable = roles.filter((r) => r.is_active && r.key !== 'super_admin' && (isSuperAdmin || r.level > 2))
  const { staff } = useAuth()
  // same rule as the database: only the Super Admin changes administrators' emails
  const canChangeEmail = !user || user.id === staff?.id || isSuperAdmin || (user.system_roles?.level ?? 3) > 2
  const [pw, setPw] = useState(() => generatePassword())
  const [mustChange, setMustChange] = useState(true)
  const { defaultProperty, multiProperty } = useAuth()
  const [propertyId, setPropertyId] = useState(user?.property_id ?? defaultProperty ?? '')
  const [allProps, setAllProps] = useState(!!user?.all_properties)
  // kept in state, not read from the list: the member list may still be loading when the form opens,
  // and saving then must not quietly unlink them
  const [memberId, setMemberId] = useState(user?.welfare_member_id ?? '')
  const memberOptions = useMemo(() => {
    const list = members.data ?? []
    // the current link stays visible even if that member is no longer active
    if (user?.welfare_member_id && user.welfare_members && !list.some((m) => m.id === user.welfare_member_id))
      return [{ id: user.welfare_member_id, full_name: user.welfare_members.full_name, member_no: user.welfare_members.member_no }, ...list]
    return list
  }, [members.data, user])
  const save = useAction(async (f: Record<string, string>) => {
    if (!user) {
      const problem = passwordProblem(pw); if (problem) throw new Error(problem)
      // created directly in the database: ready to sign in, no confirmation email needed
      await rpc('admin_create_user', { p_email: f.email!.trim(), p_password: pw, p_full_name: f.full_name, p_username: f.username, p_contact: f.contact || null,
        p_role_id: f.role, p_member_id: f.member || null, p_must_change: mustChange, p_property: propertyId || null }).then(async (id) => {
          if (allProps) await rpc('admin_set_user_property', { p_user: id, p_property: propertyId, p_all: true })
        })
      onCreated?.({ full_name: f.full_name!.trim(), username: f.username!.trim().toLowerCase(), email: f.email!.trim().toLowerCase(), password: pw, mustChange })
      return
    }
    const newEmail = f.email?.trim().toLowerCase()
    if (newEmail && newEmail !== user.email.toLowerCase()) await rpc('admin_set_email', { p_user: user.id, p_email: newEmail })
    await rpc('admin_update_user', { p_user: user.id, p_full_name: f.full_name, p_username: f.username, p_contact: f.contact || null, p_role_id: f.role,
      p_member_id: f.member || null, p_status: f.status, p_avatar_url: null })
    if (multiProperty && propertyId && (propertyId !== user.property_id || allProps !== !!user.all_properties))
      await rpc('admin_set_user_property', { p_user: user.id, p_property: propertyId, p_all: allProps })
  }, { success: user ? 'User updated' : 'User created. They can sign in straight away.', invalidate: [['users']], onDone: onClose })

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={user ? `Edit ${user.full_name}` : 'Add user'} wide
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button form="user-form" loading={save.isPending}>Save</Button></>}>
      <form id="user-form" className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>) }}>
        <Field label="Full name" required><Input name="full_name" defaultValue={user?.full_name} required minLength={2} /></Field>
        <Field label="Username" required><Input name="username" defaultValue={user?.username} required pattern="[A-Za-z0-9._\-]{3,32}" /></Field>
        <Field label="Email" required hint={user ? 'Their login email. The new address works straight away; the old one stops working.' : undefined}>
          <Input name="email" type="email" required defaultValue={user?.email} disabled={!!user && !canChangeEmail} /></Field>
        {!user && <div className="sm:col-span-2 space-y-2"><PasswordField value={pw} onChange={setPw} label="Password" />
          <Checkbox label="Ask them to choose their own password when they first sign in (recommended)" checked={mustChange} onChange={(e) => setMustChange(e.target.checked)} /></div>}
        <Field label="Contact number"><Input name="contact" defaultValue={user?.contact_number ?? ''} /></Field>
        <PropertyField value={propertyId} onChange={setPropertyId} hint="They see and work on this property's welfare" />
        {isSuperAdmin && <div className="flex items-end pb-2"><Checkbox label="Can see all properties (each one and combined totals)" checked={allProps} onChange={(e) => setAllProps(e.target.checked)} /></div>}
        {user?.system_roles?.key === 'super_admin' ? (
          <Field label="System role" hint="Add or remove Super Admins in Settings"><Input value={user.system_roles.name} disabled /><input type="hidden" name="role" value={user.system_role_id} /></Field>
        ) : (
        <Field label="System role" required hint={isSuperAdmin ? undefined : 'Only the Super Admin can create administrators'}>
          <Select name="role" defaultValue={user?.system_role_id ?? assignable.find((r) => r.key === 'staff')?.id} required>
            {assignable.map((r) => <option key={r.id} value={r.id}>{r.name}{r.level === 2 ? ' (admin)' : ''}</option>)}
          </Select>
        </Field>)}
        <Field label="Linked welfare member" hint="Position permissions flow from this member's committee appointment">
          <Select name="member" value={memberId} onChange={(e) => setMemberId(e.target.value)}>
            <option value="">Not linked</option>
            {memberId && !memberOptions.some((m) => m.id === memberId) && <option value={memberId}>Loading…</option>}
            {memberOptions.map((m) => <option key={m.id} value={m.id}>{m.full_name} · {m.member_no}</option>)}
          </Select>
        </Field>
        {user && user.system_roles?.key === 'super_admin' && <input type="hidden" name="status" value="active" />}
        {user && user.system_roles?.key !== 'super_admin' && <Field label="Account status"><Select name="status" defaultValue={user.status === 'pending' ? 'active' : user.status}>
          <option value="active">Active</option><option value="pending">Pending</option><option value="inactive">Inactive</option></Select></Field>}
        <div className="sm:col-span-2"><Notice>Welfare positions are assigned in <b>Annual Committees</b>. Event-specific access is set by the Super Admin in <b>Access Control → Event access</b>.</Notice></div>
      </form>
    </Dialog>
  )
}
