import { useState } from 'react'
import { BackButton } from '@/components/BackButton'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { rpc, supabase } from '@/lib/supabase'
import { Button, Card, Field, Input } from '@/components/ui'

export default function ResetPassword() {
  const [busy, setBusy] = useState(false)
  const nav = useNavigate()
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const p1 = String(f.get('p1')), p2 = String(f.get('p2'))
    if (p1.length < 10) return toast.error('Use at least 10 characters')
    if (p1 !== p2) return toast.error('Passwords do not match')
    setBusy(true)
    const { error } = await supabase.auth.updateUser({ password: p1 })
    setBusy(false)
    if (error) return toast.error(error.message)
    await rpc('password_changed').catch(() => {}) // staff only; customers have no staff profile
    toast.success('Password updated')
    nav('/admin')
  }
  return (
    <div className="flex min-h-screen items-center justify-center bg-stone-50 p-6">
      <div className="w-full max-w-sm"><BackButton className="mb-3 flex w-fit" />
      <Card className="w-full p-6">
        <h1 className="font-display text-xl font-extrabold">Choose a new password</h1>
        <form onSubmit={submit} className="mt-4 space-y-3">
          <Field label="New password"><Input name="p1" type="password" required minLength={10} autoComplete="new-password" /></Field>
          <Field label="Repeat password"><Input name="p2" type="password" required minLength={10} autoComplete="new-password" /></Field>
          <Button className="w-full" loading={busy}>Update password</Button>
        </form>
      </Card></div>
    </div>
  )
}
