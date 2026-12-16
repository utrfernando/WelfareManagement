import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Banknote, Landmark } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/lib/auth'
import { useCart } from '@/lib/cart'
import { rpc } from '@/lib/supabase'
import { useSettings } from '@/lib/hooks'
import { Button, Card, CardBody, EmptyState, Field, Input, Notice, Textarea } from '@/components/ui'
import { cn, errMsg, money } from '@/lib/utils'

export default function Checkout() {
  const { customer, staff } = useAuth()
  const cart = useCart()
  const nav = useNavigate()
  const settings = useSettings()
  const bank = (settings.data?.bank_details ?? {}) as Record<string, string>
  const [method, setMethod] = useState<'cash' | 'bank_transfer'>('cash')
  const [busy, setBusy] = useState(false)
  if (!cart.lines.length) return <div className="py-16"><EmptyState title="Your cart is empty" action={<Button asChild><Link to="/shop">Shop</Link></Button>} /></div>
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
    setBusy(true)
    try {
      const r = await rpc<{ order_no: string; total: number; price_basis: string }>('place_order', { p: {
        customer: { full_name: f.full_name, email: f.email, phone: f.phone, address: f.address }, payment_method: method, notes: f.notes,
        items: cart.lines.map((l) => ({ variant_id: l.variant_id, qty: l.qty })) } })
      sessionStorage.setItem(`order-email:${r.order_no}`, f.email!.toLowerCase())
      cart.clear()
      toast.success(`Order ${r.order_no} placed`)
      nav(`/order/${r.order_no}`)
    } catch (err) { toast.error(errMsg(err)) } finally { setBusy(false) }
  }
  return (
    <div className="mx-auto grid max-w-5xl gap-8 px-4 py-10 md:grid-cols-5">
      <form id="checkout" onSubmit={submit} className="space-y-6 md:col-span-3">
        <h1 className="font-display text-[44px] leading-[0.95] font-extrabold text-ink sm:text-[64px]">Checkout</h1>
        {!customer && !staff && <Notice>Checking out as a guest. <Link to="/account" className="font-medium underline">Sign in or register</Link> to see your order history and, once verified, member prices.</Notice>}
        <Card><CardBody className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" required><Input name="full_name" defaultValue={customer?.full_name ?? staff?.full_name} required minLength={2} autoComplete="name" /></Field>
          <Field label="Email" required hint="Used to track your order"><Input name="email" type="email" defaultValue={customer?.email ?? staff?.email} required readOnly={!!customer} autoComplete="email" /></Field>
          <Field label="Phone" required><Input name="phone" type="tel" defaultValue={customer?.phone ?? ''} required pattern="[0-9+ \-]{9,15}" autoComplete="tel" /></Field>
          <Field label="Address / department"><Input name="address" defaultValue={customer?.address ?? ''} /></Field>
          <Field label="Order notes" className="sm:col-span-2"><Textarea name="notes" rows={2} maxLength={1000} /></Field>
        </CardBody></Card>
        <div>
          <p className="mb-2 font-medium">Payment method</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {([['cash', Banknote, 'Cash', 'Pay when you collect. A receipt is issued on payment.'], ['bank_transfer', Landmark, 'Bank transfer', 'Transfer and upload your slip. Confirmed after we check our account.']] as const).map(([k, Icon, t, d]) => (
              <button type="button" key={k} onClick={() => setMethod(k)} className={cn('rounded-xl border-2 p-4 text-left cursor-pointer', method === k ? 'border-brand-700 bg-brand-50' : 'border-stone-200 hover:border-stone-300')}>
                <Icon className="mb-2 size-5 text-brand-800" /><p className="font-medium">{t}</p><p className="text-xs text-stone-500">{d}</p>
              </button>))}
          </div>
          {method === 'bank_transfer' && (
            <Card className="mt-3"><CardBody className="text-sm">
              <p className="font-medium">Transfer to</p>
              <p>{bank.account_name}<br />{bank.bank}{bank.branch && `, ${bank.branch}`}<br />Account <b className="num">{bank.account_no}</b></p>
              {bank.instructions && <p className="mt-2 text-stone-600">{bank.instructions}</p>}
              <p className="mt-2 text-xs text-stone-500">After placing the order you will be asked for the transfer reference and slip.</p>
            </CardBody></Card>
          )}
        </div>
      </form>
      <aside className="md:col-span-2">
        <Card className="sticky top-20"><CardBody>
          <p className="mb-3 font-medium">Order summary</p>
          <ul className="space-y-2 text-sm">{cart.lines.map((l) => <li key={l.variant_id} className="flex justify-between gap-2"><span>{l.qty} × {l.name}<span className="block text-xs text-stone-500">{[l.size, l.colour].filter(Boolean).join(' / ')}</span></span><span className="num">{money(l.qty * l.unit_price)}</span></li>)}</ul>
          <div className="mt-4 flex justify-between border-t pt-3 font-semibold"><span>Estimated total</span><span className="num">{money(cart.subtotal)}</span></div>
          <p className="mt-1 text-xs text-stone-500">Member prices apply only to verified members. The confirmed total is shown after you place the order.</p>
          <Button form="checkout" size="lg" className="mt-4 w-full" loading={busy}>Place order</Button>
        </CardBody></Card>
      </aside>
    </div>
  )
}
