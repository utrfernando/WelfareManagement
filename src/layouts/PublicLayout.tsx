import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useSearchParams } from 'react-router-dom'
import { ArrowUpRight, Mail, MapPin, Menu, Phone, ShoppingBag, User, X } from 'lucide-react'
import { useCart } from '@/lib/cart'
import { useAuth } from '@/lib/auth'
import { useOrgName, useSettings } from '@/lib/hooks'
import { cn } from '@/lib/utils'
import { Logo } from '@/components/Logo'
import { BackButton, hasBack } from '@/components/BackButton'
import { findProperty, propertySlug } from '@/lib/propertySlug'
import { usePublicProperties } from '@/pages/public/shared'

const links = [
  { to: '/', label: 'Home' },
  { to: '/events', label: 'Events' },
  { to: '/committee', label: 'Committee' },
  { to: '/shop', label: 'Shop' },
  { to: '/track', label: 'Track order' },
  { to: '/contact', label: 'Contact' },
]
const BROWSING_KEY = 'arena.browsingProperty'

export default function PublicLayout() {
  const { count } = useCart()
  const { staff, customer } = useAuth()
  const org = useOrgName()
  const settings = useSettings()
  const contact = (settings.data?.contact ?? {}) as { email?: string; phone?: string; address?: string }
  const [open, setOpen] = useState(false)
  const loc = useLocation()
  useEffect(() => { setOpen(false); window.scrollTo({ top: 0 }) }, [loc.pathname])
  // The property being browsed (from /properties/:slug or ?property=CODE) follows every site link,
  // so Events, Committee and the rest open on that property until "All properties" is chosen.
  const [params] = useSearchParams()
  const props = usePublicProperties()
  const onPropertyPage = loc.pathname.match(/^\/properties\/([^/]+)/)?.[1]
  const fromUrl = onPropertyPage ?? params.get('property') ?? undefined
  // Detail pages (an event, a product, the cart, checkout, an order) have no property of their own in
  // the address, so they keep the property being browsed. A list page without one means "All properties".
  const detail = /^\/(events|shop|order)\/[^/]+|^\/(cart|checkout)$/.test(loc.pathname)
  const remembered = (() => { try { return sessionStorage.getItem(BROWSING_KEY) ?? undefined } catch { return undefined } })()
  const current = findProperty(props.data, fromUrl ?? (detail ? remembered : undefined))
  useEffect(() => {
    try {
      if (fromUrl) sessionStorage.setItem(BROWSING_KEY, fromUrl)
      else if (!detail) sessionStorage.removeItem(BROWSING_KEY)
    } catch { /* storage blocked: links just won't remember the property */ }
  }, [fromUrl, detail])
  const href = (to: string) => !current ? to : to === '/' ? `/properties/${propertySlug(current.name)}` : `${to}?property=${current.code}`
  return (
    <div className="flex min-h-screen flex-col bg-paper">
      <header className="sticky top-0 z-40 bg-white">
        <div className="mx-auto flex h-[72px] max-w-7xl items-center gap-6 px-4 sm:px-8">
          <Link to="/" className="flex min-w-0 items-center gap-2.5">
            <Logo size={36} />
            <p className="max-w-[15rem] font-display text-[16px] leading-[1.05] font-extrabold text-ink">{org}</p>
          </Link>
          <nav className="hidden flex-1 items-center justify-center gap-1 whitespace-nowrap lg:flex" aria-label="Site">
            {links.map((l) => (
              <NavLink key={l.to} to={href(l.to)} end={l.to === '/'}
                className={({ isActive }) => cn('rounded-full px-4 py-2 text-[14.5px] font-semibold transition-colors',
                  isActive ? 'bg-paper text-ink' : 'text-stone-600 hover:text-ink')}>{l.label}</NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-1.5">
            <Link to="/account" className="flex h-10 items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-ink transition-colors hover:bg-paper" aria-label="My account">
              <User className="size-[18px]" /><span className="hidden sm:inline">{customer ? customer.full_name.split(' ')[0] : 'Account'}</span>
            </Link>
            <Link to="/cart" className="relative flex size-10 items-center justify-center rounded-full text-ink transition-colors hover:bg-paper" aria-label={`Cart, ${count} items`}>
              <ShoppingBag className="size-[18px]" />
              {count > 0 && <span className="absolute -right-0.5 -top-0.5 flex min-w-[18px] items-center justify-center rounded-full bg-gold-400 px-1 text-[10px] leading-[18px] font-bold text-ink">{count}</span>}
            </Link>
            <Link to={staff ? '/admin' : '/admin/login'} className="ml-1.5 hidden h-10 items-center gap-1.5 whitespace-nowrap rounded-full bg-ink px-5 text-sm font-semibold text-white transition-colors hover:bg-brand-700 sm:inline-flex">
              {staff ? 'Admin portal' : 'Member login'}
            </Link>
            <button className="flex size-10 items-center justify-center rounded-full hover:bg-paper lg:hidden cursor-pointer" onClick={() => setOpen((o) => !o)} aria-label="Menu">{open ? <X className="size-5" /> : <Menu className="size-5" />}</button>
          </div>
        </div>
        {open && (
          <nav className="animate-fade-in border-t border-ink/[0.06] bg-white px-4 py-4 lg:hidden">
            {[...links, { to: staff ? '/admin' : '/admin/login', label: staff ? 'Admin portal' : 'Member login' }].map((l) => (
              <Link key={l.to} to={l.to.startsWith('/admin') ? l.to : href(l.to)} className="block py-2.5 font-display text-2xl font-extrabold text-ink">{l.label}</Link>
            ))}
          </nav>
        )}
      </header>
      <main key={loc.pathname} className="flex-1 animate-fade-in">
        {hasBack(loc.pathname) && <div className="mx-auto max-w-7xl px-4 pt-6 sm:px-8"><BackButton /></div>}
        <Outlet />
      </main>
      <footer className="bg-ink text-white/60">
        <div className="mx-auto grid max-w-7xl gap-10 px-4 pt-16 pb-10 sm:px-8 md:grid-cols-[1.5fr_1fr_1fr]">
          <div>
            <div className="flex items-center gap-3"><Logo size={40} /><p className="font-display text-xl font-extrabold text-white">{org}</p></div>
            <p className="mt-4 max-w-sm text-[15px] leading-relaxed">{String(settings.data?.org_tagline ?? '')}</p>
          </div>
          <div>
            <p className="mb-4 text-sm font-semibold text-white">Explore</p>
            {links.map((l) => <Link key={l.to} to={href(l.to)} className="block py-1.5 text-[15px] transition-colors hover:text-gold-400">{l.label}</Link>)}
          </div>
          <div className="space-y-3 text-[15px]">
            <p className="mb-4 text-sm font-semibold text-white">Get in touch</p>
            {contact.email && <a href={`mailto:${contact.email}`} className="flex items-center gap-2.5 hover:text-gold-400"><Mail className="size-4" />{contact.email}</a>}
            {contact.phone && <a href={`tel:${contact.phone.replace(/\s/g, '')}`} className="flex items-center gap-2.5 hover:text-gold-400"><Phone className="size-4" />{contact.phone}</a>}
            {contact.address && <p className="flex gap-2.5 whitespace-pre-line"><MapPin className="mt-1 size-4 shrink-0" />{contact.address}</p>}
            <Link to={staff ? '/admin' : '/admin/login'} className="!mt-6 inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-4 py-2 text-sm font-semibold text-white hover:bg-white/[0.14]">
              {staff ? 'Admin portal' : 'Member login'}<ArrowUpRight className="size-4" />
            </Link>
          </div>
        </div>
        <div className="mx-auto max-w-7xl overflow-hidden px-4 sm:px-8">
          <p aria-hidden className="select-none font-display text-[18vw] leading-[0.8] font-extrabold tracking-[-0.06em] text-white/[0.06] lg:text-[200px]">UGA Arena</p>
        </div>
        <div className="border-t border-white/[0.08]">
          <p className="mx-auto max-w-7xl px-4 py-5 text-xs sm:px-8">© {new Date().getFullYear()} {org} · All prices in Sri Lankan Rupees (LKR)</p>
        </div>
      </footer>
    </div>
  )
}
