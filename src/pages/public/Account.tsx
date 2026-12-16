import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useAuth } from '@/lib/auth'
import { authError, rpc, supabase, unwrap } from '@/lib/supabase'
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, Field, Input, Notice, StatusBadge, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui'
import { errMsg, fmtDateTime, money } from '@/lib/utils'

export default function Account() {
  const { session, customer, staff } = useAuth()
  if (!session) return <AuthForms />
  if (staff && !customer) return (
    <div className="mx-auto max-w-lg px-4 py-16"><Notice>You are signed in as staff. <Link to="/admin" className="font-medium underline">Open the admin portal</Link>.</Notice></div>)
  return <CustomerHome />
}

function AuthForms() {
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  async function login(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); const f = new FormData(e.currentTarget); setBusy(true)
    const { error } = await supabase.auth.signInWithPassword({ email: String(f.get('email')).trim(), password: String(f.get('password')) })
    setBusy(false); if (error) toast.error('Email or password is incorrect')
  }
  async function register(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); const f = new FormData(e.currentTarget)
    if (String(f.get('password')).length < 10) return toast.error('Password must be at least 10 characters')
    setBusy(true)
    const { data, error } = await supabase.auth.signUp({ email: String(f.get('email')).trim(), password: String(f.get('password')),
      options: { emailRedirectTo: `${location.origin}/account`, data: { account_type: 'customer', full_name: f.get('full_name'), phone: f.get('phone'), member_claim: f.get('member_claim') } } })
    setBusy(false)
    if (error) return toast.error(authError(error.message))
    if (!data.session) setSent(true)
  }
  async function forgot(email: string) {
    if (!email) return toast.error('Enter your email first')
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${location.origin}/admin/reset-password` })
    if (error) toast.error(error.message); else toast.success('Password reset email sent')
  }
  const [email, setEmail] = useState('')
  if (sent) return <div className="mx-auto max-w-lg px-4 py-16"><Notice>Check your email to confirm your account, then sign in.</Notice></div>
  return (
    <div className="mx-auto max-w-md px-4 pt-14 pb-20 sm:px-8">
      <h1 className="mb-6 text-center font-display text-[40px] leading-none font-extrabold text-ink">Customer account</h1>
      <Tabs defaultValue="login">
        <TabsList className="w-full"><TabsTrigger value="login" className="flex-1">Sign in</TabsTrigger><TabsTrigger value="register" className="flex-1">Register</TabsTrigger></TabsList>
        <TabsContent value="login"><Card><CardBody>
          <form className="space-y-3" onSubmit={login}>
            <Field label="Email"><Input name="email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
            <Field label="Password"><Input name="password" type="password" required autoComplete="current-password" /></Field>
            <Button className="w-full" loading={busy}>Sign in</Button>
            <button type="button" className="w-full text-center text-sm text-brand-700 hover:underline cursor-pointer" onClick={() => forgot(email)}>Forgot password?</button>
          </form>
        </CardBody></Card></TabsContent>
        <TabsContent value="register"><Card><CardBody>
          <form className="space-y-3" onSubmit={register}>
            <Field label="Full name" required><Input name="full_name" required minLength={2} autoComplete="name" /></Field>
            <Field label="Email" required><Input name="email" type="email" required autoComplete="email" /></Field>
            <Field label="Phone"><Input name="phone" type="tel" autoComplete="tel" /></Field>
            <Field label="Welfare member / employee number" hint="Optional. Member prices apply only after the welfare committee verifies you."><Input name="member_claim" /></Field>
            <Field label="Password" required hint="At least 10 characters"><Input name="password" type="password" required minLength={10} autoComplete="new-password" /></Field>
            <Button className="w-full" loading={busy}>Create account</Button>
          </form>
        </CardBody></Card></TabsContent>
      </Tabs>
      <p className="mt-6 text-center text-sm text-stone-500">Committee member or staff? <Link to="/admin/login" className="text-brand-700 hover:underline">Staff login</Link></p>
    </div>
  )
}

function CustomerHome() {
  const { customer, refresh, signOut } = useAuth()
  const orders = useQuery({ queryKey: ['my-orders'], queryFn: async () => unwrap(await supabase.from('orders').select('id, order_no, status, payment_status, total, created_at').order('created_at', { ascending: false })) })
  const [busy, setBusy] = useState(false)
  if (!customer) return null
  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); const f = new FormData(e.currentTarget); setBusy(true)
    try { await rpc('update_my_customer_profile', { p_full_name: f.get('full_name'), p_phone: f.get('phone'), p_address: f.get('address'), p_member_claim: f.get('member_claim') }); await refresh(); toast.success('Profile saved') }
    catch (err) { toast.error(errMsg(err)) } finally { setBusy(false) }
  }
  return (
    <div className="mx-auto max-w-5xl px-4 pt-14 pb-20 sm:px-8">
      <div className="mb-6 flex items-center justify-between"><div><h1 className="font-display text-[40px] leading-none font-extrabold text-ink">Hello, {customer.full_name.split(' ')[0]}</h1><p className="text-sm text-stone-500">Customer {customer.customer_no}</p></div>
        <Button variant="outline" onClick={signOut}>Sign out</Button></div>
      <div className="grid gap-6 md:grid-cols-3">
        <Card className="md:col-span-2"><CardHeader title="My orders" />
          {!orders.data?.length ? <EmptyState title="No orders yet" action={<Button asChild><Link to="/shop">Shop now</Link></Button>} /> : (
            <ul className="divide-y divide-stone-100">{orders.data.map((o) => (
              <li key={o.id}><Link to={`/order/${o.order_no}`} className="flex flex-wrap items-center gap-3 px-5 py-3 hover:bg-stone-50">
                <span className="font-medium">{o.order_no}</span><span className="text-xs text-stone-500">{fmtDateTime(o.created_at)}</span>
                <StatusBadge status={o.status} /><StatusBadge status={o.payment_status} /><span className="num ml-auto">{money(o.total)}</span></Link></li>))}</ul>)}
        </Card>
        <Card><CardHeader title="Profile" action={customer.member_verified_at ? <Badge tone="green">Verified member</Badge> : customer.member_claim ? <Badge tone="amber">Verification pending</Badge> : undefined} /><CardBody>
          <form className="space-y-3" onSubmit={save}>
            <Field label="Full name"><Input name="full_name" defaultValue={customer.full_name} required /></Field>
            <Field label="Email"><Input value={customer.email} disabled /></Field>
            <Field label="Phone"><Input name="phone" defaultValue={customer.phone ?? ''} /></Field>
            <Field label="Address"><Input name="address" defaultValue={customer.address ?? ''} /></Field>
            <Field label="Member / employee number" hint={customer.member_verified_at ? 'Verified' : 'Checked by the welfare committee'}><Input name="member_claim" defaultValue={customer.member_claim ?? ''} disabled={!!customer.member_verified_at} /></Field>
            <Button loading={busy}>Save</Button>
          </form>
        </CardBody></Card>
      </div>
    </div>
  )
}
