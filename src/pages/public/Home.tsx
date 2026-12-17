import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowUpRight, Building2, HeartHandshake, MapPin, Megaphone, Pin, Shirt, Swords, Trophy } from 'lucide-react'
import { supabase, unwrap } from '@/lib/supabase'
import { useOrgName, useSettings } from '@/lib/hooks'
import { Button } from '@/components/ui'
import { EventCard, PillLink, ProductCard, Section, usePublicEvents, usePublicProperties, useStoreProducts, type PublicEvent } from './shared'
import { fmtDate, fmtTimeRange } from '@/lib/utils'

export default function Home() {
  const org = useOrgName()
  const settings = useSettings()
  const events = usePublicEvents()
  const products = useStoreProducts()
  const today = new Date().toISOString().slice(0, 10)
  const upcoming = (events.data ?? []).filter((e) => e.end_date >= today).sort((a, b) => a.start_date.localeCompare(b.start_date))
  const featured = upcoming.filter((e) => e.is_featured)
  const next = (featured.length ? featured : upcoming)[0]
  const properties = usePublicProperties()
  const notices = useQuery({ queryKey: ['public-notices'], queryFn: async () =>
    unwrap(await supabase.from('public_notices').select('*').order('pinned', { ascending: false }).order('publish_from', { ascending: false }).limit(6)) as Notice[] })
  const upcomingByProp = (code: string) => upcoming.filter((e) => e.property_code === code).length
  return (
    <>
      {/* Hero: big type on paper, one strong colour block */}
      <section className="mx-auto max-w-7xl px-4 pt-14 pb-6 sm:px-8 md:pt-20">
        <h1 className="max-w-5xl font-display text-[52px] leading-[0.92] font-extrabold text-ink sm:text-[84px] lg:text-[112px]">
          Looking after<br />each other<span className="text-brand-600">.</span>
        </h1>
        <div className="mt-8 flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
          <p className="max-w-md text-lg leading-relaxed text-stone-600">{org}: celebrations, sport and support for every colleague.</p>
          <div className="flex flex-wrap gap-2.5">
            <Button asChild size="lg"><Link to="/shop">Shop merchandise</Link></Button>
            <Button asChild size="lg" variant="outline"><Link to="/events">Explore events</Link></Button>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 pb-6 sm:px-8">
        <div className="grid gap-3 lg:grid-cols-[1.6fr_1fr]">
          {next ? <Countdown e={next} /> : (
            <div className="flex min-h-[340px] items-end rounded-[28px] bg-brand-700 p-8 text-white sm:p-10">
              <p className="font-display text-4xl font-extrabold sm:text-5xl">New events are on the way.</p>
            </div>
          )}
          <Link to="/shop" className="group relative flex min-h-[340px] flex-col justify-between overflow-hidden rounded-[28px] bg-gold-400 p-8 text-ink sm:p-10">
            <div className="flex items-start justify-between">
              <Shirt className="size-10" strokeWidth={1.75} />
              <span className="flex size-12 items-center justify-center rounded-full bg-ink text-white transition-transform group-hover:rotate-45"><ArrowUpRight className="size-5" /></span>
            </div>
            <div>
              <p className="font-display text-[40px] leading-[0.95] font-extrabold sm:text-5xl">Wear the<br />colours.</p>
              <p className="mt-3 max-w-xs text-[15px] font-medium text-ink/75">Official merchandise. Every purchase supports welfare activities.</p>
            </div>
          </Link>
        </div>
      </section>

      {!!notices.data?.length && <NoticeBoard notices={notices.data} />}

      {/* What we do */}
      <Section title="What we do" kicker="The association">
        {settings.data?.org_about ? <p className="-mt-4 mb-10 max-w-3xl text-lg leading-relaxed whitespace-pre-line text-stone-600">{String(settings.data.org_about)}</p> : null}
        <div className="grid gap-3 md:grid-cols-3">
          {[
            { icon: Trophy, title: 'Awurudu Uthsawaya', text: 'Our New Year festival: traditional games, food and the whole company together.', cls: 'bg-white text-ink' },
            { icon: Swords, title: 'UGA Battle', text: 'The inter-house sports meet everyone looks forward to, all year round.', cls: 'bg-ink text-white' },
            { icon: HeartHandshake, title: 'Welfare support', text: 'Standing with colleagues and their families when it matters most.', cls: 'bg-brand-100 text-ink' },
          ].map((f) => (
            <div key={f.title} className={`flex min-h-[260px] flex-col justify-between rounded-[24px] p-7 ${f.cls}`}>
              <f.icon className="size-9" strokeWidth={1.75} />
              <div>
                <p className="font-display text-[28px] leading-tight font-extrabold">{f.title}</p>
                <p className="mt-2 text-[15px] leading-relaxed opacity-70">{f.text}</p>
              </div>
            </div>
          ))}
        </div>
      </Section>

      {/* Events */}
      <Section title="Upcoming events" kicker="Join us" action={<PillLink to="/events">All events</PillLink>}>
        {upcoming.length ? <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{upcoming.slice(0, 3).map((e) => <EventCard key={e.id} e={e} />)}</div>
          : <p className="text-lg text-stone-500">New events will be announced soon.</p>}
      </Section>

      {/* Properties */}
      {(properties.data?.length ?? 0) > 1 && (
        <Section title="One family, every property" kicker="Our properties" action={<PillLink to="/committee">Meet the committees</PillLink>}>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {properties.data!.map((p) => {
              const n = upcomingByProp(p.code)
              return (
                <Link key={p.code} to={`/events?property=${p.code}`} className="group flex min-h-[130px] flex-col justify-between rounded-[22px] bg-white p-5 transition-colors hover:bg-ink hover:text-white">
                  <Building2 className="size-6 text-brand-700 group-hover:text-gold-400" strokeWidth={1.75} />
                  <div><p className="font-display text-lg leading-tight font-extrabold">{p.name}</p>
                    <p className="mt-1 text-xs font-semibold opacity-60">{n ? `${n} upcoming event${n > 1 ? 's' : ''}` : 'See events'}</p></div>
                </Link>
              )
            })}
          </div>
        </Section>
      )}

      {/* Shop */}
      <Section title="Merchandise" kicker="The store" action={<PillLink to="/shop">Visit the shop</PillLink>}>
        {products.data?.length ? <div className="grid grid-cols-2 gap-x-4 gap-y-8 md:grid-cols-4">{products.data.slice(0, 4).map((p) => <ProductCard key={p.id} p={p} />)}</div>
          : <div className="rounded-[24px] bg-white px-6 py-16 text-center text-lg font-medium text-stone-500">New merchandise is on its way. Check back soon.</div>}
      </Section>

      {/* CTA */}
      <section className="mx-auto max-w-7xl px-4 pb-20 sm:px-8">
        <div className="flex flex-col items-start gap-8 rounded-[28px] bg-ink px-8 py-14 text-white sm:px-12 md:flex-row md:items-end md:justify-between">
          <p className="font-display text-[40px] leading-[0.95] font-extrabold sm:text-[56px]">Committee<br />or staff<span className="text-gold-400">?</span></p>
          <div className="flex flex-wrap gap-2.5">
            <Button asChild variant="gold" size="lg"><Link to="/admin/login">Member login</Link></Button>
            <Button asChild size="lg" variant="ghost" className="bg-white/10 text-white hover:bg-white/20"><Link to="/contact">Contact us</Link></Button>
          </div>
        </div>
      </section>
    </>
  )
}

type Notice = { id: string; title: string; body: string | null; link_url: string | null; link_label: string | null; pinned: boolean; publish_from: string; property: string | null }

function NoticeBoard({ notices }: { notices: Notice[] }) {
  return (
    <section className="mx-auto max-w-7xl px-4 pt-14 sm:px-8">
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

function Countdown({ e }: { e: PublicEvent }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(t) }, [])
  const ms = Math.max(0, new Date(`${e.start_date}T${(e.start_time ?? '00:00').slice(0, 5)}:00+05:30`).getTime() - now)
  const parts = [['days', Math.floor(ms / 864e5)], ['hrs', Math.floor(ms / 36e5) % 24], ['min', Math.floor(ms / 6e4) % 60]] as const
  return (
    <Link to={`/events/${e.slug}`} className="group flex min-h-[340px] flex-col justify-between rounded-[28px] bg-brand-700 p-8 text-white sm:p-10">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-brand-100">{ms > 0 ? 'Next big event' : 'Happening now'}</p>
          <p className="mt-1 font-display text-[30px] leading-tight font-extrabold sm:text-4xl">{e.name}</p>
          <p className="mt-2 flex flex-wrap items-center gap-x-3 text-[15px] text-brand-50">
            <span>{fmtDate(e.start_date)}{e.end_date !== e.start_date && ` – ${fmtDate(e.end_date)}`}{e.start_time && ` · ${fmtTimeRange(e.start_time, e.end_time)}`}</span>
            {e.venue && <span className="inline-flex items-center gap-1"><MapPin className="size-4" />{e.venue}</span>}
          </p>
        </div>
        <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-white text-ink transition-transform group-hover:rotate-45"><ArrowUpRight className="size-5" /></span>
      </div>
      {ms > 0 && (
        <div className="mt-8 flex flex-wrap items-end gap-x-6 gap-y-2">
          {parts.map(([l, v]) => (
            <p key={l} className="num font-display leading-none font-extrabold">
              <span className="text-[56px] xl:text-[80px]">{String(v).padStart(2, '0')}</span><span className="ml-1.5 text-xl text-gold-400">{l}</span>
            </p>
          ))}
        </div>
      )}
      {e.rsvp_open && <span className="mt-6 inline-flex w-fit rounded-full bg-gold-400 px-4 py-2 text-sm font-bold text-ink">Sign up now{e.going ? ` · ${e.going} going` : ''}</span>}
    </Link>
  )
}
