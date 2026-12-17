import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ChevronLeft, ShoppingBag } from 'lucide-react'
import { toast } from 'sonner'
import { supabase, unwrap } from '@/lib/supabase'
import { useCart } from '@/lib/cart'
import { Badge, Button, EmptyState, Input, Label, LoadingBlock } from '@/components/ui'
import { cn, money } from '@/lib/utils'
import { useDisplayPrice, type StoreProduct } from './shared'

type V = { id: string; product_id: string; size: string | null; colour: string | null; available: number }

export default function ProductPage() {
  const { slug } = useParams()
  const nav = useNavigate()
  const cart = useCart()
  const price = useDisplayPrice()
  const pq = useQuery({ queryKey: ['store-product', slug], queryFn: async () => unwrap(await supabase.from('store_products').select('*').eq('slug', slug!).maybeSingle()) as StoreProduct | null })
  const p = pq.data
  const vq = useQuery({ enabled: !!p, queryKey: ['store-variants', p?.id], queryFn: async () => unwrap(await supabase.from('store_variants').select('*').eq('product_id', p!.id)) as V[] })
  const variants = vq.data ?? []
  const sizes = [...new Set(variants.map((v) => v.size).filter(Boolean))] as string[]
  const colours = [...new Set(variants.map((v) => v.colour).filter(Boolean))] as string[]
  const [size, setSize] = useState<string | null>(null)
  const [colour, setColour] = useState<string | null>(null)
  const [qty, setQty] = useState(1)
  const [img, setImg] = useState(0)
  const chosen = useMemo(() => variants.find((v) => (!sizes.length || v.size === size) && (!colours.length || v.colour === colour)) ?? (variants.length === 1 ? variants[0] : undefined),
    [variants, size, colour, sizes.length, colours.length])
  if (pq.isLoading) return <LoadingBlock rows={8} />
  if (!p) return <EmptyState title="Product not found" action={<Button asChild variant="outline"><Link to="/shop">Back to shop</Link></Button>} />
  const unit = price(p)
  const images = p.images?.length ? p.images : p.image_url ? [p.image_url] : []
  function add(go: boolean) {
    if (!chosen) return toast.error('Choose a size and colour')
    if (chosen.available < qty) return toast.error(`Only ${chosen.available} available`)
    cart.add({ variant_id: chosen.id, product_id: p!.id, name: p!.name, slug: p!.slug, size: chosen.size, colour: chosen.colour, qty, unit_price: unit, image_url: p!.image_url })
    toast.success('Added to cart')
    if (go) nav('/cart')
  }
  const sizeAvail = (s: string) => variants.some((v) => v.size === s && (!colour || v.colour === colour) && v.available > 0)
  const colourAvail = (c: string) => variants.some((v) => v.colour === c && (!size || v.size === size) && v.available > 0)
  return (
    <div className="mx-auto max-w-7xl px-4 pt-14 pb-20 sm:px-8">
      <Link to="/shop" className="mb-4 inline-flex items-center gap-1 text-sm text-stone-500 hover:text-brand-800"><ChevronLeft className="size-4" />Shop</Link>
      <div className="grid gap-10 md:grid-cols-2">
        <div>
          {/* whole picture shown (posters are not cropped) */}
          <div className="aspect-[4/5] overflow-hidden rounded-2xl bg-stone-100">{images[img] ? <img src={images[img]} alt={p.name} className="h-full w-full object-contain" /> : <div className="flex h-full items-center justify-center font-display text-7xl text-stone-300">{p.name[0]}</div>}</div>
          {/* all photos four across; tap one to show it large */}
          {images.length > 1 && <div className="mt-3 grid grid-cols-4 gap-2">{images.map((u, i) => (
            <button key={u} onClick={() => setImg(i)} aria-label={`Photo ${i + 1}`} className={cn('aspect-square overflow-hidden rounded-xl border-2 bg-stone-100 cursor-pointer transition', i === img ? 'border-brand-700' : 'border-transparent hover:border-stone-300')}>
              <img src={u} alt="" loading="lazy" className="h-full w-full object-cover" /></button>))}</div>}
        </div>
        <div>
          <p className="text-sm text-stone-500">{p.category} · {p.code}</p>
          <h1 className="mt-1 font-display text-[44px] leading-[0.95] font-extrabold text-ink sm:text-[64px]">{p.name}</h1>
          <p className="num mt-4 text-3xl font-semibold text-brand-900">{money(unit)}{unit < Number(p.public_price) && <span className="ml-3 text-lg text-stone-400 line-through">{money(p.public_price)}</span>}</p>
          {p.member_price && unit >= Number(p.public_price) && <p className="mt-1 text-sm text-brand-700">Verified welfare members pay {money(p.member_price)}</p>}
          {p.promo_price && <Badge tone="gold" className="mt-2">Promotional price</Badge>}
          {p.description && <p className="mt-6 whitespace-pre-line text-stone-700">{p.description}</p>}
          {sizes.length > 0 && <div className="mt-6"><Label>Size</Label><div className="mt-2 flex flex-wrap gap-2">{sizes.map((s) => (
            <button key={s} disabled={!sizeAvail(s)} onClick={() => setSize(s)} className={cn('min-w-12 rounded-lg border px-3 py-2 text-sm cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 disabled:line-through', size === s ? 'border-brand-800 bg-brand-800 text-white' : 'border-stone-300 hover:border-brand-700')}>{s}</button>))}</div></div>}
          {colours.length > 0 && <div className="mt-4"><Label>Colour</Label><div className="mt-2 flex flex-wrap gap-2">{colours.map((c) => (
            <button key={c} disabled={!colourAvail(c)} onClick={() => setColour(c)} className={cn('rounded-lg border px-3 py-2 text-sm cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 disabled:line-through', colour === c ? 'border-brand-800 bg-brand-800 text-white' : 'border-stone-300 hover:border-brand-700')}>{c}</button>))}</div></div>}
          <div className="mt-6 flex items-end gap-3">
            <div><Label htmlFor="qty">Quantity</Label><Input id="qty" type="number" min={1} max={chosen?.available ?? 1} value={qty} onChange={(e) => setQty(Math.max(1, Number(e.target.value) || 1))} className="mt-1 w-24" /></div>
            <p className="pb-2 text-sm text-stone-500">{chosen ? (chosen.available > 0 ? `${chosen.available} available` : 'Out of stock') : p.available > 0 ? 'Choose options' : 'Out of stock'}</p>
          </div>
          <div className="mt-6 flex gap-3">
            <Button size="lg" variant="outline" disabled={!chosen || chosen.available < 1} onClick={() => add(false)}><ShoppingBag />Add to cart</Button>
            <Button size="lg" disabled={!chosen || chosen.available < 1} onClick={() => add(true)}>Buy now</Button>
          </div>
          <p className="mt-6 text-xs text-stone-500">Pay by cash on collection or bank transfer. Your final price, including member pricing, is confirmed at checkout.</p>
        </div>
      </div>
    </div>
  )
}
