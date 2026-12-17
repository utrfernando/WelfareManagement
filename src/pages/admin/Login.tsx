import { useState } from 'react'
import { BackButton } from '@/components/BackButton'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { supabase, rpc } from '@/lib/supabase'
import { useAuth } from '@/lib/auth'
import { ClipboardCheck, ScrollText, ShieldCheck } from 'lucide-react'
import { Button, Field, Input, Label, Notice } from '@/components/ui'
import { Logo } from '@/components/Logo'
import { errMsg } from '@/lib/utils'
import { authError } from '@/lib/supabase'

export default function Login() {
  const [mode, setMode] = useState<'login' | 'request' | 'forgot'>('login')
  const [busy, setBusy] = useState(false)
  const [params] = useSearchParams()
  const nav = useNavigate()
  const loc = useLocation()
  const { refresh, session, staff } = useAuth()

  async function login(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    setBusy(true)
    try {
      const email = await rpc<string | null>('email_for_login', { p_identifier: String(f.get('identifier')) })
      if (!email) throw new Error('Invalid username or password')
      const { error } = await supabase.auth.signInWithPassword({ email, password: String(f.get('password')) })
      if (error) throw new Error('Invalid username or password')
      await refresh()
      const access = await rpc<{ user: { status: string } | null }>('my_access')
      if (!access.user) { toast.error('This is a store customer account. Use the shop account page.'); nav('/account'); return }
      if (access.user.status !== 'active') { toast.error('Your staff account is not active yet. An administrator must approve it.'); await supabase.auth.signOut(); return }
      void rpc('touch_last_login').catch(() => {})
      nav((loc.state as { from?: string } | null)?.from ?? '/admin')
    } catch (err) { toast.error(errMsg(err)) } finally { setBusy(false) }
  }

  async function request(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const password = String(f.get('password'))
    if (password.length < 10) return toast.error('Use at least 10 characters for your password')
    setBusy(true)
    try {
      const username = String(f.get('username')).trim()
      // Advisory only: the database still guarantees a unique username if this check cannot run.
      const free = await rpc<boolean>('username_available', { p_username: username }).catch(() => true)
      if (!free) throw new Error('That username is taken')
      const { error } = await supabase.auth.signUp({
        email: String(f.get('email')).trim(), password,
        options: { data: { account_type: 'staff', full_name: String(f.get('full_name')).trim(), username, contact_number: String(f.get('contact')) },
                   emailRedirectTo: `${location.origin}/admin/login` },
      })
      if (error) throw new Error(authError(error.message))
      await supabase.auth.signOut()
      toast.success('Request sent. Confirm your email; an administrator will then activate your account.')
      setMode('login')
    } catch (err) { toast.error(errMsg(err)) } finally { setBusy(false) }
  }

  async function forgot(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    setBusy(true)
    try {
      const email = await rpc<string | null>('email_for_login', { p_identifier: String(f.get('identifier')) })
      if (email) await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${location.origin}/admin/reset-password` })
      toast.success('If the account exists, a reset link has been emailed.')
      setMode('login')
    } catch (err) { toast.error(errMsg(err)) } finally { setBusy(false) }
  }

  return (
    <div className="grid min-h-screen bg-paper p-3 lg:grid-cols-[1.1fr_1fr]">
      <div className="hidden flex-col justify-between overflow-hidden rounded-[28px] bg-ink p-12 text-white lg:flex">
        <Link to="/" className="flex items-center gap-3">
          <Logo size={42} />
          <span className="font-display text-2xl font-extrabold">UGA Arena</span>
        </Link>
        <div>
          <h1 className="font-display text-[64px] leading-[0.94] font-extrabold xl:text-[76px]">Welfare.<br />Events.<br /><span className="text-gold-400">Finances.</span></h1>
          <p className="mt-6 max-w-md text-lg leading-relaxed text-white/65">Committee members and staff sign in here. Every action is permission-checked and recorded.</p>
          <div className="mt-8 flex flex-wrap gap-2">
            {[[ShieldCheck, 'Role-based access'], [ClipboardCheck, 'Two-step approvals'], [ScrollText, 'Full audit trail']].map(([Icon, t]) => {
              const I = Icon as typeof ShieldCheck
              return <span key={t as string} className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3.5 py-1.5 text-xs font-semibold text-white"><I className="size-3.5 text-gold-400" />{t as string}</span>
            })}
          </div>
        </div>
        <p className="text-sm text-white/50">Store customers: use <Link to="/account" className="font-semibold text-white underline decoration-gold-400 decoration-2 underline-offset-4">My account</Link> instead.</p>
      </div>
      <div className="flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-[400px] animate-fade-in">
          <BackButton className="mb-8 flex w-fit bg-paper" />
          <Link to="/" className="mb-10 flex items-center gap-2.5 lg:hidden"><Logo size={36} /><span className="font-display text-xl font-extrabold text-ink">UGA Arena</span></Link>
          <h2 className="font-display text-[40px] leading-none font-extrabold text-ink">
            {mode === 'login' ? 'Welcome back' : mode === 'request' ? 'Request a staff account' : 'Reset your password'}
          </h2>
          <p className="mt-3 text-[15px] text-stone-600">
            {mode === 'login' ? 'Sign in with your username or work email.' : mode === 'request' ? 'An administrator will review and activate your account.' : 'We will email you a secure reset link.'}
          </p>
          {params.get('inactive') && session && !staff?.status && <div className="mt-4"><Notice tone="warn">This login is not a staff account.</Notice></div>}
          {params.get('inactive') && staff && staff.status !== 'active' && <div className="mt-4"><Notice tone="warn">Your account is {staff.status}. An administrator must activate it.</Notice></div>}
          {mode === 'login' && (
            <form onSubmit={login} className="mt-8 space-y-4">
              <Field label="Username or email"><Input name="identifier" autoComplete="username" required autoFocus className="h-11" /></Field>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between"><Label>Password</Label>
                  <button type="button" className="text-xs font-medium text-brand-700 hover:underline cursor-pointer" onClick={() => setMode('forgot')}>Forgot password?</button></div>
                <Input name="password" type="password" autoComplete="current-password" required className="h-11" />
              </div>
              <Button className="h-11 w-full" loading={busy}>Sign in</Button>
              <div className="relative py-2 text-center text-xs text-stone-400 before:absolute before:inset-x-0 before:top-1/2 before:h-px before:bg-stone-200"><span className="relative bg-paper px-3 font-medium">New to UGA Arena?</span></div>
              <Button type="button" variant="outline" className="h-11 w-full" onClick={() => setMode('request')}>Request access</Button>
            </form>
          )}
          {mode === 'request' && (
            <form onSubmit={request} className="mt-6 space-y-3">
              <Field label="Full name" required><Input name="full_name" required minLength={2} /></Field>
              <Field label="Username" required hint="3–32 letters, numbers, dot, dash or underscore"><Input name="username" required pattern="[A-Za-z0-9._\-]{3,32}" /></Field>
              <Field label="Work email" required><Input name="email" type="email" required /></Field>
              <Field label="Contact number"><Input name="contact" /></Field>
              <Field label="Password" required hint="At least 10 characters"><Input name="password" type="password" required minLength={10} autoComplete="new-password" /></Field>
              <Notice>New accounts have no access until an administrator activates them and assigns a role.</Notice>
              <Button className="w-full" loading={busy}>Send request</Button>
              <button type="button" className="w-full text-sm font-medium text-brand-700 hover:underline cursor-pointer" onClick={() => setMode('login')}>Back to sign in</button>
            </form>
          )}
          {mode === 'forgot' && (
            <form onSubmit={forgot} className="mt-6 space-y-4">
              <Field label="Username or email"><Input name="identifier" required /></Field>
              <Button className="h-11 w-full" loading={busy}>Email me a reset link</Button>
              <button type="button" className="w-full text-sm font-medium text-brand-700 hover:underline cursor-pointer" onClick={() => setMode('login')}>Back to sign in</button>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}
