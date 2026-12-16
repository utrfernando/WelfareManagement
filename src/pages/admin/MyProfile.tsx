import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useAuth } from '@/lib/auth'
import { publicUrl, rpc, supabase, uploadFile } from '@/lib/supabase'
import { Avatar, Badge, Button, Card, CardBody, CardHeader, Field, Input, PageHeader } from '@/components/ui'
import { errMsg, fmtDate } from '@/lib/utils'

export default function MyProfile() {
  const { staff, access, refresh, isSuperAdmin } = useAuth()
  const [avatar, setAvatar] = useState(staff?.avatar_url ?? '')
  const [busy, setBusy] = useState(false)
  const perms = useQuery({ queryKey: ['my-perms'], queryFn: () => rpc<string[]>('user_effective_permissions', { p_user: staff!.id }), enabled: !!staff && !isSuperAdmin })
  if (!staff) return null
  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); const f = new FormData(e.currentTarget); setBusy(true)
    try { await rpc('update_my_profile', { p_full_name: f.get('full_name'), p_contact: f.get('contact'), p_avatar_url: avatar || null }); await refresh(); toast.success('Profile updated') }
    catch (err) { toast.error(errMsg(err)) } finally { setBusy(false) }
  }
  async function changePassword(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); const f = new FormData(e.currentTarget); const p = String(f.get('p1'))
    if (p.length < 10) return toast.error('Use at least 10 characters')
    if (p !== f.get('p2')) return toast.error('Passwords do not match')
    const { error } = await supabase.auth.updateUser({ password: p })
    if (error) toast.error(error.message); else { toast.success('Password changed'); e.currentTarget.reset() }
  }
  return (
    <div>
      <PageHeader title="My profile" description="You can update your own details. Roles and positions are changed by authorised administrators only." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card><CardHeader title="Details" /><CardBody>
          <form className="space-y-3" onSubmit={save}>
            <div className="flex items-center gap-4"><Avatar name={staff.full_name} url={avatar} size={64} />
              <Input type="file" accept="image/*" onChange={async (e) => { const file = e.target.files?.[0]; if (!file) return
                try { setAvatar(publicUrl('avatars', await uploadFile('avatars', staff.id, file, 2))) } catch (err) { toast.error(errMsg(err)) } }} /></div>
            <Field label="Full name"><Input name="full_name" defaultValue={staff.full_name} required /></Field>
            <Field label="Contact number"><Input name="contact" defaultValue={staff.contact_number ?? ''} /></Field>
            <Field label="Username"><Input value={staff.username} disabled /></Field>
            <Field label="Email"><Input value={staff.email} disabled /></Field>
            <Button loading={busy}>Save</Button>
          </form>
        </CardBody></Card>
        <div className="space-y-6">
          <Card><CardHeader title="Access" /><CardBody className="space-y-3 text-sm">
            <p>Role: <Badge tone="gold">{staff.role_name}</Badge></p>
            {access?.positions?.map((p) => <p key={p.position}>Position: <Badge tone="green">{p.position}</Badge> {p.term}, until {fmtDate(p.end_date)}</p>)}
            {isSuperAdmin ? <p>You have full access.</p> : <div className="flex flex-wrap gap-1">{(perms.data ?? []).map((p) => <Badge key={p}>{p}</Badge>)}</div>}
          </CardBody></Card>
          <Card><CardHeader title="Change password" /><CardBody>
            <form className="space-y-3" onSubmit={changePassword}>
              <Field label="New password"><Input name="p1" type="password" minLength={10} required autoComplete="new-password" /></Field>
              <Field label="Repeat"><Input name="p2" type="password" minLength={10} required autoComplete="new-password" /></Field>
              <Button variant="outline">Change password</Button>
            </form>
          </CardBody></Card>
        </div>
      </div>
    </div>
  )
}
