import { Link } from 'react-router-dom'
import { Minus, Plus, ShoppingBag, Trash2 } from 'lucide-react'
import { useCart } from '@/lib/cart'
import { Button, EmptyState } from '@/components/ui'
import { money } from '@/lib/utils'

export default function Cart() {
  const cart = useCart()
  if (!cart.lines.length) return <div className="py-16"><EmptyState icon={ShoppingBag} title="Your cart is empty" action={<Button asChild><Link to="/shop">Browse merchandise</Link></Button>} /></div>
  return (
    <div className="mx-auto max-w-4xl px-4 pt-14 pb-20 sm:px-8">
      <h1 className="font-display text-[44px] leading-[0.95] font-extrabold text-ink sm:text-[64px]">Your cart</h1>
      <ul className="mt-6 divide-y divide-stone-200 rounded-2xl border border-stone-200 bg-white">
        {cart.lines.map((l) => (
          <li key={l.variant_id} className="flex items-center gap-4 p-4">
            <div className="size-20 shrink-0 overflow-hidden rounded-lg bg-stone-100">{l.image_url && <img src={l.image_url} alt="" className="h-full w-full object-cover" />}</div>
            <div className="min-w-0 flex-1">
              <Link to={`/shop/${l.slug}`} className="font-medium hover:text-brand-800">{l.name}</Link>
              <p className="text-sm text-stone-500">{[l.size, l.colour].filter(Boolean).join(' / ') || 'Standard'}</p>
              <p className="num text-sm">{money(l.unit_price)}</p>
            </div>
            <div className="flex items-center gap-1">
              <Button size="icon" variant="outline" aria-label="Decrease" onClick={() => cart.setQty(l.variant_id, l.qty - 1)}><Minus /></Button>
              <span className="w-8 text-center">{l.qty}</span>
              <Button size="icon" variant="outline" aria-label="Increase" onClick={() => cart.setQty(l.variant_id, l.qty + 1)}><Plus /></Button>
            </div>
            <p className="num w-28 text-right font-medium">{money(l.qty * l.unit_price)}</p>
            <Button size="icon" variant="ghost" aria-label="Remove" onClick={() => cart.remove(l.variant_id)}><Trash2 className="text-red-600" /></Button>
          </li>
        ))}
      </ul>
      <div className="mt-6 flex flex-col items-end gap-3">
        <p className="text-lg">Estimated total <span className="num ml-2 font-semibold">{money(cart.subtotal)}</span></p>
        <p className="text-xs text-stone-500">Final prices and stock are confirmed when you place the order.</p>
        <div className="flex gap-3"><Button asChild variant="outline"><Link to="/shop">Continue shopping</Link></Button><Button asChild size="lg"><Link to="/checkout">Checkout</Link></Button></div>
      </div>
    </div>
  )
}
