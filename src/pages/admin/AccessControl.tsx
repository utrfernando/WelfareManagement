import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Pencil, Plus, Save } from 'lucide-react'
import { rpc, supabase, unwrap } from '@/lib/supabase'
import { useAction } from '@/lib/hooks'
import { ACTIONS, APPROVE_HINT, MODULES } from '@/lib/permissions'
import { Badge, Button, Card, CardHeader, Checkbox, Dialog, Field, Input, LoadingBlock, Notice, PageHeader, Select, StatusBadge, Tabs, TabsContent, TabsList, TabsTrigger, Textarea } from '@/components/ui'
import type { Role } from './Users'
import { EventAccess } from './UserProfile'

type Pos = { id: string; name: string; description: string | null; reports_to: string | null; sort_order: number; max_holders: number | null; is_active: boolean }

export default function AccessControl() {
  return (
    <div>
      <PageHeader title="Access control" description="Super Admin only. Every change here is written to the audit log." />
      <Tabs defaultValue="matrix">
        <TabsList>
          <TabsTrigger value="matrix">Permission matrix</TabsTrigger>
          <TabsTrigger value="roles">System roles</TabsTrigger>
          <TabsTrigger value="positions">Welfare positions</TabsTrigger>
          <TabsTrigger value="events">Event access</TabsTrigger>
        </TabsList>
        <TabsContent value="matrix"><Matrix /></TabsContent>
        <TabsContent value="roles"><Roles /></TabsContent>
        <TabsContent value="positions"><Positions /></TabsContent>
        <TabsContent value="events"><EventAccessTab /></TabsContent>
      </Tabs>
    </div>
  )
}

function Matrix() {
  const roles = useQuery({ queryKey: ['roles'], queryFn: async () => unwrap(await supabase.from('system_roles').select('*').order('level').order('name')) as Role[] })
  const positions = useQuery({ queryKey: ['positions'], queryFn: async () => unwrap(await supabase.from('welfare_positions').select('*').order('sort_order')) as Pos[] })
  const perms = useQuery({ queryKey: ['permissions'], queryFn: async () => unwrap(await supabase.from('permissions').select('id, module, action')) })
  const [subject, setSubject] = useState('')
  useEffect(() => { if (!subject && positions.data?.length) setSubject('position:' + positions.data[0]!.id) }, [positions.data, subject])
  const [kind, sid] = subject.split(':') as ['role' | 'position', string]
  const granted = useQuery({ enabled: !!sid, queryKey: ['role-perms', subject], queryFn: async () =>
    new Set(unwrap(await supabase.from('role_permissions').select('permission_id').eq(kind === 'role' ? 'role_id' : 'position_id', sid)).map((r) => r.permission_id)) })
  const [draft, setDraft] = useState<Set<string> | null>(null)
  useEffect(() => setDraft(null), [subject])
  const current = draft ?? granted.data ?? new Set<string>()
  const idOf = useMemo(() => new Map((perms.data ?? []).map((p) => [`${p.module}.${p.action}`, p.id])), [perms.data])
  const save = useAction(() => rpc('set_role_permissions', { p_role_id: kind === 'role' ? sid : null, p_position_id: kind === 'position' ? sid : null, p_permission_ids: [...current] }),
    { success: 'Permissions saved', invalidate: [['role-perms', subject]], onDone: () => setDraft(null) })
  const toggle = (id: string | undefined, on: boolean) => { if (!id) return; const n = new Set(current); if (on) n.add(id); else n.delete(id); setDraft(n) }
  const subjectName = kind === 'role' ? roles.data?.find((r) => r.id === sid)?.name : positions.data?.find((p) => p.id === sid)?.name

  if (roles.isLoading || positions.isLoading || perms.isLoading) return <LoadingBlock />
  return (
    <Card>
      <CardHeader title={`Permissions for ${subjectName ?? '…'}`} description="Users get the union of their system role and their current committee position, plus personal overrides."
        action={<div className="flex flex-wrap items-center gap-2">
          <Select className="w-64" value={subject} onChange={(e) => setSubject(e.target.value)} aria-label="Role or position">
            <optgroup label="Welfare positions">{positions.data!.map((p) => <option key={p.id} value={`position:${p.id}`}>{p.name}{!p.is_active ? ' (inactive)' : ''}</option>)}</optgroup>
            <optgroup label="System roles">{roles.data!.filter((r) => r.key !== 'super_admin').map((r) => <option key={r.id} value={`role:${r.id}`}>{r.name}</option>)}</optgroup>
          </Select>
          <Button disabled={!draft} loading={save.isPending} onClick={() => save.mutate()}><Save />Save</Button>
        </div>} />
      <div className="overflow-x-auto scrollbar-thin">
        <table className="w-full text-sm">
          <thead><tr className="border-b border-stone-200 bg-stone-50 text-xs uppercase tracking-wide text-stone-500">
            <th className="px-4 py-2 text-left">Module</th>
            {ACTIONS.map((a) => <th key={a} className="px-2 py-2 text-center">{a}</th>)}
            <th className="px-2 py-2 text-center">All</th>
          </tr></thead>
          <tbody>
            {MODULES.map((m) => {
              const ids = ACTIONS.map((a) => idOf.get(`${m.key}.${a}`)!).filter(Boolean)
              const all = ids.every((i) => current.has(i))
              return (
                <tr key={m.key} className="border-b border-stone-100 hover:bg-stone-50/50">
                  <td className="px-4 py-2"><p className="font-medium">{m.label}</p>{APPROVE_HINT[m.key] && <p className="text-xs text-stone-500">Approve = {APPROVE_HINT[m.key]}</p>}</td>
                  {ACTIONS.map((a) => { const id = idOf.get(`${m.key}.${a}`); return (
                    <td key={a} className="px-2 py-2 text-center"><input type="checkbox" aria-label={`${m.label} ${a}`} className="size-4 accent-brand-700 cursor-pointer" checked={!!id && current.has(id)} onChange={(e) => toggle(id, e.target.checked)} /></td>) })}
                  <td className="px-2 py-2 text-center"><input type="checkbox" aria-label={`${m.label} all`} className="size-4 accent-gold-500 cursor-pointer" checked={all}
                    onChange={(e) => { const n = new Set(current); ids.forEach((i) => e.target.checked ? n.add(i) : n.delete(i)); setDraft(n) }} /></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {draft && <div className="border-t border-amber-200 bg-amber-50 px-5 py-2 text-sm text-amber-900">Unsaved changes</div>}
    </Card>
  )
}

function Roles() {
  const roles = useQuery({ queryKey: ['roles'], queryFn: async () => unwrap(await supabase.from('system_roles').select('*').order('level').order('name')) as Role[] })
  const [edit, setEdit] = useState<Role | 'new' | null>(null)
  return (
    <Card>
      <CardHeader title="System roles" description="Level 2 roles can manage users (but never administrators or the Super Admin). Level 3 roles are staff."
        action={<Button size="sm" onClick={() => setEdit('new')}><Plus />Custom role</Button>} />
      <ul className="divide-y divide-stone-100">{(roles.data ?? []).map((r) => (
        <li key={r.id} className="flex items-center gap-3 px-5 py-3">
          <div className="flex-1"><p className="font-medium text-sm">{r.name} <span className="text-xs text-stone-400">({r.key})</span></p><p className="text-xs text-stone-500">{r.description}</p></div>
          <Badge tone={r.level === 1 ? 'gold' : r.level === 2 ? 'blue' : 'neutral'}>Level {r.level}</Badge>
          {r.is_system && <Badge>built-in</Badge>}
          <StatusBadge status={r.is_active ? 'active' : 'inactive'} />
          {r.key !== 'super_admin' && <Button size="icon" variant="ghost" aria-label="Edit role" onClick={() => setEdit(r)}><Pencil /></Button>}
        </li>))}</ul>
      {edit && <RoleDialog role={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </Card>
  )
}

function RoleDialog({ role, onClose }: { role: Role | null; onClose: () => void }) {
  const save = useAction((f: Record<string, string>) => rpc('upsert_role', { p_id: role?.id ?? null, p_key: f.key ?? role?.key, p_name: f.name, p_description: f.description || null,
    p_level: Number(f.level ?? role?.level), p_active: role?.is_system ? true : f.active === 'on' }), { success: 'Role saved', invalidate: [['roles']], onDone: onClose })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={role ? `Edit ${role.name}` : 'New custom role'}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button form="role-form" loading={save.isPending}>Save</Button></>}>
      <form id="role-form" className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>) }}>
        {!role && <Field label="Key" required hint="lowercase, e.g. merchandise_lead"><Input name="key" required pattern="[a-z][a-z0-9_]{1,40}" /></Field>}
        <Field label="Name" required><Input name="name" defaultValue={role?.name} required /></Field>
        <Field label="Description"><Textarea name="description" defaultValue={role?.description ?? ''} /></Field>
        <Field label="Level"><Select name="level" defaultValue={String(role?.level ?? 3)} disabled={role?.is_system}><option value="2">2 · Administrator</option><option value="3">3 · Staff</option></Select></Field>
        <Checkbox name="active" label="Active" defaultChecked={role?.is_active ?? true} disabled={role?.is_system} />
        <Notice>After saving, set this role's permissions in the Permission matrix tab.</Notice>
      </form>
    </Dialog>
  )
}

function Positions() {
  const positions = useQuery({ queryKey: ['positions'], queryFn: async () => unwrap(await supabase.from('welfare_positions').select('*').order('sort_order')) as Pos[] })
  const [edit, setEdit] = useState<Pos | 'new' | null>(null)
  const reorder = useAction((ids: string[]) => rpc('reorder_positions', { p_ids: ids }), { invalidate: [['positions']] })
  const list = positions.data ?? []
  const move = (i: number, d: -1 | 1) => { const ids = list.map((p) => p.id); const j = i + d; if (j < 0 || j >= ids.length) return; [ids[i], ids[j]] = [ids[j]!, ids[i]!]; reorder.mutate(ids) }
  return (
    <Card>
      <CardHeader title="Welfare hierarchy positions" description="Add, rename, reorder or deactivate positions. Deactivated positions keep their history."
        action={<Button size="sm" onClick={() => setEdit('new')}><Plus />Add position</Button>} />
      <ul className="divide-y divide-stone-100">{list.map((p, i) => (
        <li key={p.id} className="flex items-center gap-3 px-5 py-3">
          <div className="flex flex-col"><button className="text-stone-400 hover:text-stone-800 cursor-pointer disabled:opacity-30" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up"><ArrowUp className="size-4" /></button>
            <button className="text-stone-400 hover:text-stone-800 cursor-pointer disabled:opacity-30" disabled={i === list.length - 1} onClick={() => move(i, 1)} aria-label="Move down"><ArrowDown className="size-4" /></button></div>
          <div className="flex-1"><p className="font-medium text-sm">{p.name}</p>
            <p className="text-xs text-stone-500">Reports to {list.find((x) => x.id === p.reports_to)?.name ?? '—'}{p.max_holders ? ` · max ${p.max_holders}` : ''}</p></div>
          <StatusBadge status={p.is_active ? 'active' : 'inactive'} />
          <Button size="icon" variant="ghost" aria-label="Edit position" onClick={() => setEdit(p)}><Pencil /></Button>
        </li>))}</ul>
      {edit && <PositionDialog pos={edit === 'new' ? null : edit} all={list} onClose={() => setEdit(null)} />}
    </Card>
  )
}

function PositionDialog({ pos, all, onClose }: { pos: Pos | null; all: Pos[]; onClose: () => void }) {
  const save = useAction((f: Record<string, string>) => rpc('upsert_position', { p_id: pos?.id ?? null, p_name: f.name, p_description: f.description || null,
    p_reports_to: f.reports_to || null, p_sort_order: pos?.sort_order ?? (all.length + 1) * 10, p_max_holders: f.max ? Number(f.max) : null, p_active: f.active === 'on' }),
    { success: 'Position saved', invalidate: [['positions']], onDone: onClose })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={pos ? `Edit ${pos.name}` : 'Add position'}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button form="pos-form" loading={save.isPending}>Save</Button></>}>
      <form id="pos-form" className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>) }}>
        <Field label="Name" required><Input name="name" defaultValue={pos?.name} required /></Field>
        <Field label="Description"><Textarea name="description" defaultValue={pos?.description ?? ''} /></Field>
        <Field label="Reports to"><Select name="reports_to" defaultValue={pos?.reports_to ?? ''}><option value="">— Top —</option>{all.filter((p) => p.id !== pos?.id).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
        <Field label="Maximum holders" hint="Blank = unlimited"><Input name="max" type="number" min={1} defaultValue={pos?.max_holders ?? ''} /></Field>
        <Checkbox name="active" label="Active" defaultChecked={pos?.is_active ?? true} />
      </form>
    </Dialog>
  )
}

function EventAccessTab() {
  const users = useQuery({ queryKey: ['users-min'], queryFn: async () => unwrap(await supabase.from('users').select('id, full_name, username, status, system_roles(key)').eq('status', 'active').order('full_name')) as unknown as
    { id: string; full_name: string; username: string; system_roles: { key: string } }[] })
  const [uid, setUid] = useState('')
  return (
    <div className="space-y-4">
      <Card className="p-4">
        <Field label="User"><Select value={uid} onChange={(e) => setUid(e.target.value)}>
          <option value="">Choose a user…</option>
          {(users.data ?? []).filter((u) => u.system_roles?.key !== 'super_admin').map((u) => <option key={u.id} value={u.id}>{u.full_name} (@{u.username})</option>)}
        </Select></Field>
      </Card>
      {uid && <EventAccess userId={uid} />}
    </div>
  )
}
