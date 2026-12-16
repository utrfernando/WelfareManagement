import { useState } from 'react'
import { Copy, Eye, EyeOff, Mail, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/lib/auth'
import { rpc, supabase } from '@/lib/supabase'
import { useOrgName } from '@/lib/hooks'
import { Button, Checkbox, Dialog, Field, Input, Notice } from '@/components/ui'
import { errMsg } from '@/lib/utils'

export type LoginDetails = { full_name: string; username: string; email: string; password: string; mustChange: boolean }

/** Readable random password: no look-alike characters (0/O, 1/l/I), always letters and numbers. */
export function generatePassword(length = 12): string {
  const letters = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ', digits = '23456789', all = letters + digits
  const pick = (set: string) => { const b = new Uint32Array(1); crypto.getRandomValues(b); return set[b[0]! % set.length]! }
  const chars = [pick(letters), pick(letters.toUpperCase()), pick(digits), ...Array.from({ length: length - 3 }, () => pick(all))]
  for (let i = chars.length - 1; i > 0; i--) { const b = new Uint32Array(1); crypto.getRandomValues(b); const j = b[0]! % (i + 1); [chars[i], chars[j]] = [chars[j]!, chars[i]!] }
  return chars.join('')
}

export function passwordProblem(p: string): string | null {
  if (p.length < 10) return 'Password must be at least 10 characters'
  if (!/[A-Za-z]/.test(p) || !/[0-9]/.test(p)) return 'Password must contain letters and numbers'
  return null
}

/** Password box with Show and Generate buttons */
export function PasswordField({ value, onChange, label = 'Password' }: { value: string; onChange: (v: string) => void; label?: string }) {
  const [show, setShow] = useState(true)
  return (
    <Field label={label} required hint="At least 10 characters, letters and numbers">
      <div className="flex gap-2">
        <Input name="password" type={show ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} required minLength={10} autoComplete="new-password" className="font-mono" />
        <Button type="button" variant="outline" size="icon" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'}>{show ? <EyeOff /> : <Eye />}</Button>
        <Button type="button" variant="outline" onClick={() => { onChange(generatePassword()); setShow(true) }}><RefreshCw />Generate</Button>
      </div>
    </Field>
  )
}

const loginUrl = () => `${location.origin}/admin/login`
function detailsText(d: LoginDetails, org: string) {
  return [`Hi ${d.full_name.split(' ')[0]},`, '', `Your ${org} account is ready.`, '',
    `Sign in at: ${loginUrl()}`, `Username: ${d.username}  (or your email ${d.email})`, `Password: ${d.password}`, '',
    d.mustChange ? 'You will be asked to choose your own password when you first sign in.' : 'Please keep this password private.', '', 'Thank you'].join('\n')
}

/** Shown once after creating an account or setting a password */
export function LoginDetailsDialog({ details, onClose }: { details: LoginDetails; onClose: () => void }) {
  const org = useOrgName()
  const text = detailsText(details, org)
  const mailto = `mailto:${encodeURIComponent(details.email)}?subject=${encodeURIComponent(`Your ${org} login`)}&body=${encodeURIComponent(text)}`
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Login details" description="This password is shown only now. Send it to the person, then close this window."
      footer={<Button onClick={onClose}>Done</Button>}>
      <div className="space-y-4">
        <dl className="grid grid-cols-[7rem_1fr] gap-y-2 rounded-2xl bg-paper p-4 text-sm">
          <dt className="text-stone-500">Name</dt><dd className="font-medium">{details.full_name}</dd>
          <dt className="text-stone-500">Sign-in page</dt><dd className="break-all">{loginUrl()}</dd>
          <dt className="text-stone-500">Username</dt><dd className="font-mono">{details.username}</dd>
          <dt className="text-stone-500">Email</dt><dd className="break-all">{details.email}</dd>
          <dt className="text-stone-500">Password</dt><dd className="font-mono text-base font-bold">{details.password}</dd>
        </dl>
        <div className="flex flex-wrap gap-2">
          <a href={mailto} className="inline-flex h-10 items-center gap-2 rounded-full bg-ink px-5 text-sm font-semibold text-white hover:bg-brand-700"><Mail className="size-4" />Email to {details.email}</a>
          <Button variant="outline" onClick={async () => { await navigator.clipboard.writeText(text); toast.success('Login details copied') }}><Copy />Copy message</Button>
        </div>
        <Notice>“Email” opens a ready-written message in your own mail app (Outlook), addressed to them. Check it and press Send there.
          {details.mustChange && ' They will have to choose their own password the first time they sign in.'}</Notice>
      </div>
    </Dialog>
  )
}

/** Admin sets a new password for someone */
export function SetPasswordDialog({ user, onClose, onDone }: { user: { id: string; full_name: string; username: string; email: string }; onClose: () => void; onDone: (d: LoginDetails) => void }) {
  const [pw, setPw] = useState(() => generatePassword())
  const [mustChange, setMustChange] = useState(true)
  const [busy, setBusy] = useState(false)
  async function save(e: React.FormEvent) {
    e.preventDefault()
    const problem = passwordProblem(pw); if (problem) return toast.error(problem)
    setBusy(true)
    try {
      await rpc('admin_set_password', { p_user: user.id, p_password: pw, p_must_change: mustChange })
      toast.success('Password set')
      onDone({ full_name: user.full_name, username: user.username, email: user.email, password: pw, mustChange })
    } catch (err) { toast.error(errMsg(err)) } finally { setBusy(false) }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Set password for ${user.full_name}`} description="Their old password stops working straight away."
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button form="set-pw" loading={busy}>Set password</Button></>}>
      <form id="set-pw" onSubmit={save} className="space-y-4">
        <PasswordField value={pw} onChange={setPw} label="New password" />
        <Checkbox label="Ask them to choose their own password when they next sign in (recommended)" checked={mustChange} onChange={(e) => setMustChange(e.target.checked)} />
      </form>
    </Dialog>
  )
}

/** Email the person a secure link to choose their own password (Supabase sends it) */
export async function sendResetLink(u: { id: string; email: string }) {
  await rpc('log_password_reset', { p_user: u.id })
  const { error } = await supabase.auth.resetPasswordForEmail(u.email, { redirectTo: `${location.origin}/admin/reset-password` })
  if (error) throw new Error(/rate limit/i.test(error.message)
    ? 'Too many emails sent in the last hour. Use "Set password" and email the login details instead, or try again later.' : error.message)
}

/** Blocks the admin portal until someone with a temporary password chooses their own */
export function ChangePasswordGate() {
  const { staff, refresh, signOut } = useAuth()
  const [p1, setP1] = useState(''); const [p2, setP2] = useState('')
  const [busy, setBusy] = useState(false)
  if (!staff || !(staff as { must_change_password?: boolean }).must_change_password) return null
  async function save(e: React.FormEvent) {
    e.preventDefault()
    const problem = passwordProblem(p1); if (problem) return toast.error(problem)
    if (p1 !== p2) return toast.error('Passwords do not match')
    setBusy(true)
    try {
      const { error } = await supabase.auth.updateUser({ password: p1 })
      if (error) throw error
      await rpc('password_changed')
      await refresh()
      toast.success('Your password is changed')
    } catch (err) { toast.error(errMsg(err)) } finally { setBusy(false) }
  }
  return (
    <Dialog open onOpenChange={() => {}} title="Choose your own password" description="You signed in with a temporary password. Pick a new one that only you know."
      footer={<><Button variant="outline" onClick={signOut}>Sign out</Button><Button form="own-pw" loading={busy}>Save password</Button></>}>
      <form id="own-pw" onSubmit={save} className="space-y-3">
        <Field label="New password" hint="At least 10 characters, letters and numbers"><Input type="password" value={p1} onChange={(e) => setP1(e.target.value)} required minLength={10} autoComplete="new-password" /></Field>
        <Field label="Repeat new password"><Input type="password" value={p2} onChange={(e) => setP2(e.target.value)} required minLength={10} autoComplete="new-password" /></Field>
      </form>
    </Dialog>
  )
}

/** Permanently delete an account: the admin must type the username to confirm */
export function DeleteUserDialog({ user, onClose, onDeleted }: { user: { id: string; full_name: string; username: string; email: string }; onClose: () => void; onDeleted: () => void }) {
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const ok = typed.trim().toLowerCase() === user.username.toLowerCase()
  async function del() {
    setBusy(true)
    try {
      await rpc('admin_delete_user', { p_user: user.id, p_confirm_username: typed.trim() })
      toast.success(`${user.full_name}'s account was deleted`)
      onDeleted()
    } catch (err) { toast.error(errMsg(err)) } finally { setBusy(false) }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Delete ${user.full_name} permanently?`} description="This cannot be undone."
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button variant="destructive" disabled={!ok} loading={busy} onClick={del}>Delete permanently</Button></>}>
      <div className="space-y-4 text-sm">
        <ul className="list-disc space-y-1 pl-5 text-stone-700">
          <li>The login <b>{user.email}</b> stops working and is removed, with their permissions and event access.</li>
          <li>Their welfare member record and any shop orders are kept.</li>
          <li>The audit log keeps a note of who was deleted, and when.</li>
          <li>People who recorded, approved or collected money can’t be deleted, so that history keeps its author. <b>Deactivate</b> them instead.</li>
        </ul>
        <Field label={`Type the username “${user.username}” to confirm`}>
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoFocus />
        </Field>
      </div>
    </Dialog>
  )
}