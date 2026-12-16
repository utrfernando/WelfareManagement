import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { KeyRound, Mail, Pencil, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/lib/auth'
import { rpc, supabase, unwrap } from '@/lib/supabase'
import { useAction } from '@/lib/hooks'
import { ACTIONS, EVENT_PERMISSIONS, MODULES } from '@/lib/permissions'
import { BackLink } from '@/layouts/AdminLayout'
import { Avatar, Badge, Button, Card, CardBody, CardHeader, Checkbox, DescList, Dialog, EmptyState, Field, Input, LoadingBlock, Notice, PageHeader, Select, StatusBadge, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui'
import { errMsg, fmtDateTime, titleCase } from '@/lib/utils'
import { UserDialog, useUsersData, type UserRow } from './Users'
import { DeleteUserDialog, LoginDetailsDialog, sendResetLink, SetPasswordDialog, type LoginDetails } from '@/components/UserPasswords'

export default function UserProfile() {
  const { id } = useParams()
  const { isSuperAdmin, can, staff } = useAuth()
  const { users, roles, positionsByMember } = useUsersData()
  const u = users.data?.find((x) => x.id === id)
  const [editing, setEditing] = useState(false)
  const [settingPw, setSettingPw] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const nav = useNavigate()
  const [details, setDetails] = useState<LoginDetails | null>(null)
  const effective = useQuery({ enabled: !!id, queryKey: ['effective', id], queryFn: () => rpc<string[]>('user_effective_permissions', { p_user: id }) })
  const activity = useQuery({ enabled: !!id, queryKey: ['activity', id], queryFn: async () =>
    unwrap(await supabase.from('audit_logs').select('id, action, entity_type, entity_id, summary, created_at, user_id').or(`user_id.eq.${id},entity_id.eq.${id}`).order('created_at', { ascending: false }).limit(100)) })

  if (users.isLoading) return <LoadingBlock rows={6} />
  if (!u) return <EmptyState title="User not found" />
  const positions = u.welfare_member_id ? positionsByMember.data?.get(u.welfare_member_id) ?? [] : []
  const isSA = u.system_roles?.key === 'super_admin'
  const canEdit = can('user_management', 'edit') && u.id !== staff?.id && (isSuperAdmin || (u.system_roles?.level ?? 3) > 2)

  return (
    <div>
      <PageHeader back={<BackLink to="/admin/users" label="Users" />} title={
        <span className="flex items-center gap-3"><Avatar name={u.full_name} url={u.avatar_url} size={48} />{u.full_name}</span>}
        actions={<div className="flex flex-wrap gap-2">
          {can('user_management', 'edit') && (isSuperAdmin || (u.system_roles?.level ?? 3) > 2 || u.id === staff?.id) && <>
            <Button variant="outline" onClick={() => setSettingPw(true)}><KeyRound />Set password</Button>
            <Button variant="outline" onClick={async () => { try { await sendResetLink(u); toast.success('Reset link sent to ' + u.email) } catch (e) { toast.error(errMsg(e)) } }}><Mail />Email reset link</Button></>}
          {canEdit && <Button variant="outline" onClick={() => setEditing(true)}><Pencil />Edit</Button>}
          {can('user_management', 'delete') && u.id !== staff?.id && !isSA && (isSuperAdmin || (u.system_roles?.level ?? 3) > 2) &&
            <Button variant="outline" className="text-red-600" onClick={() => setDeleting(true)}><Trash2 />Delete</Button>}</div>} />
      <Tabs defaultValue="profile">
        <TabsList>
          <TabsTrigger value="profile">Profile</TabsTrigger>
          <TabsTrigger value="perms">Permissions</TabsTrigger>
          {isSuperAdmin && !isSA && <TabsTrigger value="events">Event access</TabsTrigger>}
          <TabsTrigger value="activity">Activity</TabsTrigger>
        </TabsList>
        <TabsContent value="profile">
          <Card><CardBody>
            <DescList items={[
              ['Username', '@' + u.username], ['Email', u.email], ['Contact number', u.contact_number], ['System role', u.system_roles?.name],
              ['Welfare position', positions.length ? positions.map((p) => <Badge key={p} tone="green" className="mr-1">{p}</Badge>) : 'None in the active committee'],
              ['Member record', u.welfare_members ? `${u.welfare_members.full_name} (${u.welfare_members.member_no})` : 'Not linked'],
              ['Account status', <StatusBadge status={u.status} />], ['Last sign-in', fmtDateTime(u.last_login_at)], ['Created', fmtDateTime(u.created_at)],
            ]} />
          </CardBody></Card>
        </TabsContent>
        <TabsContent value="perms">
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader title="Effective permissions" description="Combined result of role, active position and personal overrides" />
              <CardBody>{isSA ? <p className="text-sm">The Super Admin has every permission.</p> : (
                <div className="flex flex-wrap gap-1.5">{(effective.data ?? []).map((p) => <Badge key={p} tone="green">{p}</Badge>)}
                  {!effective.data?.length && <span className="text-sm text-stone-500">No permissions.</span>}</div>)}</CardBody>
            </Card>
            {isSuperAdmin && !isSA && <Overrides user={u} />}
          </div>
        </TabsContent>
        {isSuperAdmin && !isSA && <TabsContent value="events"><EventAccess userId={u.id} /></TabsContent>}
        <TabsContent value="activity">
          <Card>
            {!activity.data?.length ? <EmptyState title="No recorded activity" /> : (
              <ul className="divide-y divide-stone-100">{activity.data.map((a) => (
                <li key={a.id} className="flex flex-col gap-0.5 px-5 py-2.5 sm:flex-row sm:items-center sm:gap-4">
                  <span className="w-40 shrink-0 text-xs text-stone-500">{fmtDateTime(a.created_at)}</span>
                  <Badge>{a.action}</Badge>
                  <span className="text-sm">{a.summary ?? `${titleCase(a.entity_type)} ${a.user_id === u.id ? '(by this user)' : '(on this user)'}`}</span>
                </li>))}</ul>
            )}
          </Card>
        </TabsContent>
      </Tabs>
      {editing && <UserDialog user={u as UserRow} roles={roles.data ?? []} onClose={() => setEditing(false)} />}
      {settingPw && <SetPasswordDialog user={u} onClose={() => setSettingPw(false)} onDone={(d) => { setSettingPw(false); setDetails(d) }} />}
      {details && <LoginDetailsDialog details={details} onClose={() => setDetails(null)} />}
      {deleting && <DeleteUserDialog user={u} onClose={() => setDeleting(false)} onDeleted={() => { users.refetch(); nav('/admin/users') }} />}
    </div>
  )
}

function Overrides({ user }: { user: UserRow }) {
  const perms = useQuery({ queryKey: ['permissions'], queryFn: async () => unwrap(await supabase.from('permissions').select('id, module, action')) })
  const overrides = useQuery({ queryKey: ['user-overrides', user.id], queryFn: async () => unwrap(await supabase.from('user_permissions').select('*').eq('user_id', user.id)) })
  const [edit, setEdit] = useState<{ id: string; module: string; action: string } | null>(null)
  const byId = new Map((overrides.data ?? []).map((o) => [o.permission_id, o]))
  return (
    <Card>
      <CardHeader title="Personal overrides" description="Allow or deny individual permissions, optionally until a date. Deny always wins." />
      <div className="max-h-[32rem] overflow-auto scrollbar-thin">
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-white"><tr className="border-b text-stone-500"><th className="px-3 py-2 text-left">Module</th>{ACTIONS.map((a) => <th key={a} className="px-1 py-2 capitalize">{a}</th>)}</tr></thead>
          <tbody>{MODULES.map((m) => (
            <tr key={m.key} className="border-b border-stone-100">
              <td className="px-3 py-1.5">{m.label}</td>
              {ACTIONS.map((a) => {
                const p = perms.data?.find((x) => x.module === m.key && x.action === a)
                const o = p && byId.get(p.id)
                return <td key={a} className="px-1 text-center">
                  <button onClick={() => p && setEdit({ id: p.id, module: m.key, action: a })} className={`h-6 w-12 rounded text-[10px] font-semibold cursor-pointer ${o?.effect === 'allow' ? 'bg-brand-100 text-brand-800' : o?.effect === 'deny' ? 'bg-red-100 text-red-700' : 'bg-stone-50 text-stone-300 hover:bg-stone-100'}`}>
                    {o?.effect ?? '·'}</button>
                </td>
              })}
            </tr>))}</tbody>
        </table>
      </div>
      {edit && <OverrideDialog user={user} perm={edit} current={byId.get(edit.id)} onClose={() => setEdit(null)} />}
    </Card>
  )
}

function OverrideDialog({ user, perm, current, onClose }: { user: UserRow; perm: { id: string; module: string; action: string }; current?: { effect: string; expires_at: string | null; reason: string | null }; onClose: () => void }) {
  const save = useAction((f: Record<string, string>) => rpc('set_user_permission', { p_user: user.id, p_permission_id: perm.id, p_effect: f.effect || null,
    p_expires_at: f.expires ? new Date(f.expires + 'T23:59:59').toISOString() : null, p_reason: f.reason || null }),
    { success: 'Override saved', invalidate: [['user-overrides', user.id], ['effective', user.id]], onDone: onClose })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`${perm.module}.${perm.action}`} description={user.full_name}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button form="ov-form" loading={save.isPending}>Save</Button></>}>
      <form id="ov-form" className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>) }}>
        <Field label="Override"><Select name="effect" defaultValue={current?.effect ?? ''}><option value="">Inherit (no override)</option><option value="allow">Allow</option><option value="deny">Deny</option></Select></Field>
        <Field label="Expires" hint="Use for temporary authorisation, e.g. a former committee member helping out"><Input type="date" name="expires" defaultValue={current?.expires_at?.slice(0, 10) ?? ''} /></Field>
        <Field label="Reason"><Input name="reason" defaultValue={current?.reason ?? ''} /></Field>
      </form>
    </Dialog>
  )
}

export function EventAccess({ userId }: { userId: string }) {
  const events = useQuery({ queryKey: ['events-all-sa'], queryFn: async () => unwrap(await supabase.from('events').select('id, name, kind, start_date, status').order('start_date', { ascending: false })) })
  const assigned = useQuery({ queryKey: ['user-event-access', userId], queryFn: async () =>
    unwrap(await supabase.from('user_event_assignments').select('id, event_id, role_label, event_permissions(permission)').eq('user_id', userId)) })
  const [draft, setDraft] = useState<Record<string, string[]>>({})
  const save = useAction((evId: string) => rpc('set_event_assignment', { p_user: userId, p_event: evId, p_permissions: draft[evId] ?? [], p_role_label: null }),
    { success: 'Event access saved', invalidate: [['user-event-access', userId]] })
  const current = (evId: string) => draft[evId] ?? assigned.data?.find((a) => a.event_id === evId)?.event_permissions.map((p) => p.permission) ?? []
  return (
    <Card>
      <CardHeader title="Event-specific permissions" description="Grant access to one event without giving module-wide access. Leave all unticked to remove access." />
      <div className="p-4"><Notice>Example: tick only <b>Submit expenses</b> on Awurudu so this person can claim costs for Awurudu but cannot approve them or see UGA Battle.</Notice></div>
      <div className="divide-y divide-stone-100">
        {(events.data ?? []).map((ev) => {
          const cur = current(ev.id)
          const dirty = !!draft[ev.id]
          return (
            <div key={ev.id} className="px-5 py-3">
              <div className="mb-2 flex items-center gap-2"><span className="font-medium text-sm">{ev.name}</span><Badge>{ev.kind}</Badge>{cur.length > 0 && <Badge tone="green">has access</Badge>}
                {dirty && <Button size="sm" className="ml-auto" loading={save.isPending} onClick={() => save.mutate(ev.id, { onSuccess: () => setDraft((d) => { const n = { ...d }; delete n[ev.id]; return n }) })}>Save</Button>}</div>
              <div className="flex flex-wrap gap-x-5 gap-y-1.5">
                {EVENT_PERMISSIONS.map((p) => (
                  <Checkbox key={p.key} label={<span className="text-xs">{p.label}</span>} checked={cur.includes(p.key)}
                    onChange={(e) => setDraft((d) => ({ ...d, [ev.id]: e.target.checked ? [...cur, p.key] : cur.filter((x) => x !== p.key) }))} />
                ))}
              </div>
            </div>
          )
        })}
      </div>
    </Card>
  )
}
