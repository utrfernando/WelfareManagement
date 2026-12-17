import { useEffect, useState } from 'react'
import { Link, Navigate, useLocation, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Building2, Check, Copy, MessageCircle } from 'lucide-react'
import { supabase, unwrap } from '@/lib/supabase'
import { findProperty, propertySlug } from '@/lib/propertySlug'
import { Avatar, Button, LoadingBlock } from '@/components/ui'
import { EventCard, NoticeBoard, PillLink, Section, usePublicEvents, usePublicNotices, usePublicProperties } from './shared'

type CommitteeRow = { property_code: string; term: string; position: string; position_order: number; full_name: string; avatar_url: string | null }
type Photo = { id: string; event_id: string; url: string; caption: string | null }

/** /properties/riva: everything public about one property's welfare. */
export default function PropertyPage() {
  const { key } = useParams()
  const viaShortLink = !useLocation().pathname.startsWith('/properties/')
  const props = usePublicProperties()
  const p = findProperty(props.data, key)
  const events = usePublicEvents()
  const notices = usePublicNotices()
  const committee = useQuery({ enabled: !!p, queryKey: ['public-committee', p?.code], queryFn: async () =>
    unwrap(await supabase.from('public_committee').select('*').eq('property_code', p!.code)) as CommitteeRow[] })
  const mine = (events.data ?? []).filter((e) => e.property_code === p?.code)
  const photos = useQuery({ enabled: mine.length > 0, queryKey: ['public-property-photos', p?.code], queryFn: async () =>
    unwrap(await supabase.from('public_event_photos').select('id,event_id,url,caption').in('event_id', mine.map((e) => e.id)).order('created_at', { ascending: false }).limit(8)) as Photo[] })
  useEffect(() => { if (p) document.title = `${p.name} · UGA Arena`; return () => { document.title = 'UGA Arena' } }, [p])

  if (props.isLoading) return <div className="mx-auto max-w-7xl px-4 py-16 sm:px-8"><LoadingBlock rows={6} /></div>
  if (!p) return (
    <div className="mx-auto max-w-3xl px-4 py-24 text-center sm:px-8">
      <p className="font-display text-4xl font-extrabold text-ink">Page not found</p>
      <p className="mt-3 text-stone-500">Choose your property:</p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        {(props.data ?? []).map((x) => <Link key={x.code} to={`/properties/${propertySlug(x.name)}`} className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-ink hover:bg-ink hover:text-white">{x.name}</Link>)}
      </div>
    </div>
  )
  // always show the friendly address (e.g. /properties/RIVA → /properties/riva)
  if (viaShortLink || key !== propertySlug(p.name)) return <Navigate to={`/properties/${propertySlug(p.name)}`} replace />

  const today = new Date().toISOString().slice(0, 10)
  const upcoming = mine.filter((e) => e.end_date >= today).sort((a, b) => a.start_date.localeCompare(b.start_date))
  const past = mine.filter((e) => e.end_date < today)
  const myNotices = (notices.data ?? []).filter((n) => n.property_code === p.code || !n.property_code)
  const people = (committee.data ?? []).sort((a, b) => a.position_order - b.position_order || a.full_name.localeCompare(b.full_name))
  return (
    <>
      <section className="mx-auto max-w-7xl px-4 pt-8 sm:px-8">
        <Link to="/" className="inline-flex items-center gap-1.5 text-sm font-semibold text-stone-600 hover:text-ink"><ArrowLeft className="size-4" />Home</Link>
        <div className="mt-5 flex flex-col gap-6 rounded-[28px] bg-brand-700 p-8 text-white sm:p-12 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="flex items-center gap-2 text-sm font-semibold text-gold-400"><Building2 className="size-4" />Staff welfare</p>
            <h1 className="mt-2 font-display text-[48px] leading-[0.92] font-extrabold sm:text-[76px]">{p.name}</h1>
            <p className="mt-4 max-w-lg text-lg text-brand-50">Events, your committee and notices for everyone at {p.name}.</p>
          </div>
          <ShareLink slug={propertySlug(p.name)} name={p.name} />
        </div>
      </section>

      {!!myNotices.length && <NoticeBoard notices={myNotices.slice(0, 6)} />}

      <Section title="Upcoming events" kicker={p.name} action={<PillLink to={`/events?property=${p.code}`}>All events</PillLink>}>
        {upcoming.length ? <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{upcoming.map((e) => <EventCard key={e.id} e={e} />)}</div>
          : <p className="rounded-[24px] bg-white px-6 py-12 text-center text-lg text-stone-500">No upcoming events announced yet. Check back soon.</p>}
      </Section>

      {!!people.length && (
        <Section title="Your committee" kicker={people[0]!.term}>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {people.map((x) => (
              <div key={x.position + x.full_name} className="flex flex-col items-center rounded-[22px] bg-white p-5 text-center">
                <Avatar name={x.full_name} url={x.avatar_url} size={84} />
                <p className="mt-3 font-bold leading-tight text-ink">{x.full_name}</p>
                <p className="mt-1 text-sm font-semibold text-brand-700">{x.position}</p>
              </div>
            ))}
          </div>
        </Section>
      )}

      {!!photos.data?.length && (
        <Section title="Recent photos" kicker="Memories">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {photos.data.map((ph) => {
              const ev = mine.find((e) => e.id === ph.event_id)
              return (
                <Link key={ph.id} to={`/events/${ev?.slug}`} className="group relative aspect-square overflow-hidden rounded-2xl bg-white">
                  <img src={ph.url} alt={ph.caption ?? ev?.name ?? ''} loading="lazy" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.05]" />
                  <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-ink/80 to-transparent p-3 text-xs font-semibold text-white">{ev?.name}</span>
                </Link>
              )
            })}
          </div>
        </Section>
      )}

      {!!past.length && (
        <div className="bg-stone-50">
          <Section title="Previous events" kicker="Memories">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{past.slice(0, 6).map((e) => <EventCard key={e.id} e={e} />)}</div>
          </Section>
        </div>
      )}
    </>
  )
}

function ShareLink({ slug, name }: { slug: string; name: string }) {
  const url = `${window.location.origin}/${slug}`
  const [copied, setCopied] = useState(false)
  return (
    <div className="shrink-0 rounded-2xl bg-white/10 p-4">
      <p className="text-xs font-semibold text-brand-100">Short link to share</p>
      <p className="mt-1 font-mono text-[15px] font-semibold">{url.replace(/^https?:\/\//, '')}</p>
      <div className="mt-3 flex gap-2">
        <Button size="sm" variant="gold" onClick={async () => { try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { /* clipboard blocked */ } }}>
          {copied ? <Check /> : <Copy />}{copied ? 'Copied' : 'Copy'}</Button>
        <Button size="sm" variant="ghost" className="bg-white/10 text-white hover:bg-white/20" asChild>
          <a href={`https://wa.me/?text=${encodeURIComponent(`${name} staff welfare: ${url}`)}`} target="_blank" rel="noopener noreferrer"><MessageCircle />WhatsApp</a></Button>
      </div>
    </div>
  )
}
