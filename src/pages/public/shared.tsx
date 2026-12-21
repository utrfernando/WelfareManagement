import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowUpRight, Camera, MapPin, Megaphone, Package, Pin, Users } from 'lucide-react'
import { supabase, unwrap } from '@/lib/supabase'
import { useAuth } from '@/lib/auth'
import { fmtDate, fmtTimeRange, money } from '@/lib/utils'
import type { RsvpForm } from '@/lib/rsvpForm'

export type StoreProduct = { id: string; code: string; name: string; slug: string; description: string | null; category: string; category_slug: string
  public_price: number; member_price: number | null; promo_price: number | null; image_url: string | null; images: string[]; available: number; event_id: string | null }
export type PublicEvent = { id: string; name: string; slug: string; kind: string; category: string; description: string | null; banner_url: string | null; start_date: string; end_date: string; venue: string | null; status: string; is_featured: boolean; start_time?: string | null; end_time?: string | null
  property?: string | null; property_code?: string | null; property_kind?: string | null
  rsvp_open?: boolean; going?: number; photo_count?: number; rsvp_form?: RsvpForm | null }

export function usePublicEvents() {
  return useQuery({ queryKey: ['public-events'], queryFn: async () => unwrap(await supabase.from('public_events').select('*').order('start_date', { ascending: false })) as PublicEvent[] })
}
export function usePublicEvent(slug?: string) {
  return useQuery({ enabled: !!slug, queryKey: ['public-event', slug], queryFn: async () => unwrap(await supabase.from('public_events').select('*').eq('slug', slug!).maybeSingle()) as PublicEvent | null })
}
export type PublicProperty = { code: string; name: string; kind: string; sort_order: number }
export function usePublicProperties() {
  return useQuery({ queryKey: ['public-properties'], staleTime: 10 * 60_000, queryFn: async () => unwrap(await supabase.from('public_properties').select('*').order('sort_order')) as PublicProperty[] })
}
export function usePublicNotices() {
  return useQuery({ queryKey: ['public-notices'], queryFn: async () =>
    unwrap(await supabase.from('public_notices').select('*').order('pinned', { ascending: false }).order('publish_from', { ascending: false }).limit(30)) as Notice[] })
}
export function useStoreProducts() {
  return useQuery({ queryKey: ['store-products'], queryFn: async () => unwrap(await supabase.from('store_products').select('*').order('name')) as StoreProduct[] })
}

/** Indicative price for display; the database decides the real price at checkout. */
export function useDisplayPrice() {
  const { customer } = useAuth()
  const verified = !!customer?.member_verified_at && !!customer.welfare_member_id
  return (p: Pick<StoreProduct, 'public_price' | 'member_price' | 'promo_price'>) => {
    const base = verified && p.member_price ? Number(p.member_price) : Number(p.public_price)
    return Math.min(base, p.promo_price ? Number(p.promo_price) : Infinity)
  }
}

export function ProductCard({ p }: { p: StoreProduct }) {
  const price = useDisplayPrice()(p)
  const discounted = price < Number(p.public_price)
  return (
    <Link to={`/shop/${p.slug}`} className="group block">
      <div className="relative aspect-square overflow-hidden rounded-[22px] bg-white">
        {p.image_url ? <img src={p.image_url} alt={p.name} loading="lazy" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.05]" />
          : <div className="flex h-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-gold-300 to-gold-400 text-ink/70">
              <Package className="size-12" strokeWidth={1.5} /><span className="px-4 text-center font-display text-lg font-extrabold">{p.name}</span>
            </div>}
        {p.available <= 0 && <span className="absolute left-3 bottom-3 rounded-full bg-ink px-3 py-1 text-xs font-semibold text-white">Out of stock</span>}
        {p.promo_price && <span className="absolute left-3 top-3 rounded-full bg-gold-400 px-3 py-1 text-xs font-bold text-ink">Offer</span>}
        <span className="absolute right-3 top-3 flex size-9 items-center justify-center rounded-full bg-ink text-white opacity-0 transition-opacity group-hover:opacity-100"><ArrowUpRight className="size-4" /></span>
      </div>
      <div className="px-1 pt-3.5">
        <p className="text-xs font-semibold text-stone-500">{p.category}</p>
        <p className="mt-0.5 text-[15px] font-bold text-ink">{p.name}</p>
        <p className="num mt-1 flex items-baseline gap-2"><span className="text-[15px] font-semibold text-ink">{money(price)}</span>{discounted && <span className="text-xs text-stone-400 line-through">{money(p.public_price)}</span>}</p>
        {p.member_price && !discounted && <p className="mt-0.5 text-xs font-medium text-brand-700">Members pay {money(p.member_price)}</p>}
      </div>
    </Link>
  )
}

export function EventCard({ e }: { e: PublicEvent }) {
  const d = new Date(e.start_date + 'T00:00:00')
  return (
    <Link to={`/events/${e.slug}`} className="group flex flex-col overflow-hidden rounded-[24px] bg-white transition-shadow hover:shadow-lg">
      <div className="relative h-48 overflow-hidden bg-brand-700">
        {e.banner_url ? <img src={e.banner_url} alt="" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.04]" />
          : <div className="flex h-full items-end p-5">
              <p className="font-display text-[88px] leading-[0.8] font-extrabold text-white">{d.getDate()}<span className="ml-2 text-2xl text-gold-400">{d.toLocaleDateString('en-GB', { month: 'short' })}</span></p>
            </div>}
        <span className="absolute left-4 top-4 rounded-full bg-white px-3 py-1 text-xs font-semibold text-ink">{e.category}</span>
      </div>
      <div className="flex flex-1 flex-col p-6">
        {e.property && <p className="mb-1 text-xs font-semibold text-brand-800">{e.property}</p>}
        <p className="font-display text-[22px] leading-tight font-extrabold text-ink">{e.name}</p>
        <p className="mt-2 text-sm font-semibold text-stone-600">{fmtDate(e.start_date)}{e.end_date !== e.start_date && ` – ${fmtDate(e.end_date)}`}{e.start_time && ` · ${fmtTimeRange(e.start_time, e.end_time)}`}</p>
        {e.venue && <p className="mt-1 flex items-center gap-1.5 text-sm text-stone-500"><MapPin className="size-3.5" />{e.venue}</p>}
        {e.description && <p className="mt-3 line-clamp-3 text-sm leading-relaxed text-stone-600">{e.description}</p>}
        {(e.rsvp_open || !!e.going || !!e.photo_count) && (
          <div className="mt-auto flex flex-wrap gap-2 pt-4 text-xs font-semibold">
            {e.rsvp_open && <span className="rounded-full bg-gold-400 px-3 py-1 text-ink">Sign-ups open</span>}
            {!!e.going && <span className="inline-flex items-center gap-1 rounded-full bg-paper px-3 py-1 text-ink"><Users className="size-3.5" />{e.going} going</span>}
            {!!e.photo_count && <span className="inline-flex items-center gap-1 rounded-full bg-paper px-3 py-1 text-ink"><Camera className="size-3.5" />{e.photo_count} photos</span>}
          </div>
        )}
      </div>
    </Link>
  )
}

export function Section({ title, kicker, children, action }: { title: string; kicker?: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="mx-auto max-w-7xl px-4 py-20 sm:px-8">
      <div className="mb-10 flex flex-wrap items-end justify-between gap-4">
        <div>
          {kicker && <p className="text-sm font-semibold text-brand-700">{kicker}</p>}
          <h2 className="mt-1 font-display text-[40px] leading-[0.98] font-extrabold text-ink sm:text-[56px]">{title}</h2>
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

/** Pill link used for "see all" actions. */
export function PillLink({ to, children }: { to: string; children: React.ReactNode }) {
  return <Link to={to} className="inline-flex h-10 items-center gap-1.5 rounded-full border-[1.5px] border-ink/15 bg-white px-5 text-sm font-semibold text-ink transition-colors hover:border-ink hover:bg-ink hover:text-white">{children}<ArrowUpRight className="size-4" /></Link>
}

export type Notice = { id: string; title: string; body: string | null; link_url: string | null; link_label: string | null; pinned: boolean; publish_from: string; property: string | null; property_code?: string | null }

export function NoticeBoard({ notices }: { notices: Notice[] }) {
  return (
    <section className="mx-auto max-w-7xl px-4 pt-6 sm:px-8">
      <p className="mb-4 flex items-center gap-2 text-sm font-semibold text-brand-700"><Megaphone className="size-4" />Notice board</p>
      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        {notices.map((n) => (
          <div key={n.id} className={`flex flex-col rounded-[22px] p-6 ${n.pinned ? 'bg-gold-300' : 'bg-white'}`}>
            <div className="flex items-center justify-between gap-2 text-xs font-semibold text-stone-600">
              <span>{n.property ?? 'All properties'} · {fmtDate(n.publish_from)}</span>{n.pinned && <Pin className="size-3.5" />}
            </div>
            <p className="mt-2 font-display text-xl leading-tight font-extrabold text-ink">{n.title}</p>
            {n.body && <p className="mt-2 text-[15px] leading-relaxed whitespace-pre-line text-stone-700">{n.body}</p>}
            {n.link_url && (n.link_url.startsWith('/')
              ? <Link to={n.link_url} className="mt-auto inline-flex items-center gap-1 pt-4 text-sm font-semibold text-brand-800 hover:underline">{n.link_label || 'Read more'}<ArrowUpRight className="size-4" /></Link>
              : <a href={n.link_url} target="_blank" rel="noopener noreferrer" className="mt-auto inline-flex items-center gap-1 pt-4 text-sm font-semibold text-brand-800 hover:underline">{n.link_label || 'Read more'}<ArrowUpRight className="size-4" /></a>)}
          </div>
        ))}
      </div>
    </section>
  )
}
