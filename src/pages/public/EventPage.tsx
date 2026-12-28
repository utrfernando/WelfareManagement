import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarPlus, Camera, CheckCircle2, ChevronLeft, ChevronRight, Clock, MapPin, Medal, MessageCircle, Trophy, Users, X } from 'lucide-react'
import { toast } from 'sonner'
import { rpc, supabase, unwrap } from '@/lib/supabase'
import { Button, Field, Input, LoadingBlock, Select, Textarea } from '@/components/ui'
import { propertySlug } from '@/lib/propertySlug'
import { downloadIcs, googleCalendarUrl, whatsappShareUrl } from '@/lib/calendar'
import { errMsg, fmtDate, fmtTimeRange } from '@/lib/utils'
import { usePublicEvent, usePublicProperties, type PublicEvent } from './shared'

type Photo = { id: string; url: string; caption: string | null; sort_order: number }
type Standing = { team_id: string; team_name: string; colour: string | null; points: number; golds: number; silvers: number; bronzes: number }
type Result = { game_id: string; game: string; sort_order: number; place: number; winner: string; colour: string | null; score: string | null; house?: string | null }

export default function EventPage() {
  const { slug } = useParams()
  const q = usePublicEvent(slug)
  const e = q.data
  useEffect(() => { if (e) document.title = `${e.name} · UGA Arena`; return () => { document.title = 'UGA Arena' } }, [e])
  if (q.isLoading) return <div className="mx-auto max-w-7xl px-4 py-16 sm:px-8"><LoadingBlock rows={6} /></div>
  if (!e) return (
    <div className="mx-auto max-w-3xl px-4 py-24 text-center sm:px-8">
      <p className="font-display text-4xl font-extrabold text-ink">Event not found</p>
      <p className="mt-3 text-stone-500">It may have been removed or is not public.</p>
      <Button asChild className="mt-8"><Link to="/events">See all events</Link></Button>
    </div>
  )
  const today = new Date().toISOString().slice(0, 10)
  const upcoming = e.end_date >= today
  return (
    <>
      <section className="mx-auto max-w-7xl px-4 pt-4 sm:px-8">
        <div className="mt-5 grid gap-3 lg:grid-cols-[1.6fr_1fr]">
          <div className="relative min-h-[320px] overflow-hidden rounded-[28px] bg-brand-700 text-white">
            {e.banner_url && <img src={e.banner_url} alt="" className="absolute inset-0 h-full w-full object-cover" />}
            <div className="absolute inset-0 bg-gradient-to-t from-ink/85 via-ink/30 to-transparent" />
            <div className="relative flex h-full min-h-[320px] flex-col justify-end p-8 sm:p-10">
              <p className="text-sm font-semibold text-gold-400">{e.category}{e.property && <> · <Link to={`/properties/${propertySlug(e.property)}`} className="underline-offset-2 hover:underline">{e.property}</Link></>}</p>
              <h1 className="mt-2 font-display text-[clamp(24px,8.4vw,40px)] leading-[0.95] font-extrabold break-words sm:text-[60px]">{e.name}</h1>
            </div>
          </div>
          <div className="flex flex-col gap-5 rounded-[28px] bg-white p-8">
            <Detail icon={CalendarPlus}>{fmtDate(e.start_date)}{e.end_date !== e.start_date && ` – ${fmtDate(e.end_date)}`}</Detail>
            {e.start_time && <Detail icon={Clock}>{fmtTimeRange(e.start_time, e.end_time)}</Detail>}
            {e.venue && <Detail icon={MapPin}>{e.venue}</Detail>}
            {!!e.going && <Detail icon={Users}>{e.going} going</Detail>}
            <div className="mt-auto flex flex-wrap gap-2 pt-2">
              {upcoming && <CalendarButtons e={e} />}
              <Button asChild variant="outline"><a href={whatsappShareUrl(e)} target="_blank" rel="noopener noreferrer"><MessageCircle />Share on WhatsApp</a></Button>
            </div>
          </div>
        </div>
      </section>

      <section className="mx-auto grid max-w-7xl gap-10 px-4 py-12 sm:px-8 lg:grid-cols-[1.6fr_1fr]">
        <div className="space-y-12">
          {e.description && <p className="max-w-3xl text-lg leading-relaxed whitespace-pre-line text-stone-700">{e.description}</p>}
          <Results eventId={e.id} live={e.status === 'ongoing'} slug={e.slug} />
          <Gallery eventId={e.id} />
        </div>
        <aside>{e.rsvp_open ? <RsvpForm e={e} /> : upcoming ? <div className="rounded-[24px] bg-white p-7 text-stone-600">Sign-ups for this event are handled by your welfare committee.</div> : null}</aside>
      </section>
    </>
  )
}

function Detail({ icon: Icon, children }: { icon: React.ComponentType<{ className?: string }>; children: React.ReactNode }) {
  return <p className="flex items-start gap-3 text-[17px] font-semibold text-ink"><Icon className="mt-0.5 size-5 shrink-0 text-brand-700" />{children}</p>
}

function CalendarButtons({ e }: { e: PublicEvent }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="relative">
      <Button onClick={() => setOpen((o) => !o)} aria-expanded={open}><CalendarPlus />Add to calendar</Button>
      {open && (
        <div className="absolute left-0 top-12 z-10 w-56 overflow-hidden rounded-2xl bg-white shadow-xl ring-1 ring-ink/10">
          <a className="block px-4 py-3 text-sm font-semibold text-ink hover:bg-paper" href={googleCalendarUrl(e)} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)}>Google Calendar</a>
          <button className="block w-full cursor-pointer px-4 py-3 text-left text-sm font-semibold text-ink hover:bg-paper" onClick={() => { downloadIcs(e); setOpen(false) }}>Phone, Outlook or Apple (.ics)</button>
        </div>
      )}
    </div>
  )
}

function RsvpForm({ e }: { e: PublicEvent }) {
  const props = usePublicProperties()
  const qc = useQueryClient()
  const key = `rsvp:${e.id}`
  const [done, setDone] = useState(() => localStorage.getItem(key))
  const [busy, setBusy] = useState(false)
  const form = e.rsvp_form ?? {}
  const questions = form.questions ?? []
  const guests = form.guests !== false
  async function submit(ev: React.FormEvent<HTMLFormElement>) {
    ev.preventDefault()
    const f = Object.fromEntries(new FormData(ev.currentTarget)) as Record<string, string>
    const answers = Object.fromEntries(questions.map((q) => [q.key, (f[`q_${q.key}`] ?? '').trim()]).filter(([, v]) => v))
    setBusy(true)
    try {
      await rpc('rsvp_event', { p_event: e.id, p_name: f.name, p_property: f.property, p_department: f.department || null, p_contact: f.contact || null,
        p_guests: guests ? Number(f.guests || 0) : 0, p_note: f.note || null, ...(questions.length ? { p_answers: answers } : {}) })
      localStorage.setItem(key, f.name!); setDone(f.name!)
      void qc.invalidateQueries({ queryKey: ['public-event', e.slug] }); void qc.invalidateQueries({ queryKey: ['public-events'] })
    } catch (err) { toast.error(errMsg(err)) } finally { setBusy(false) }
  }
  if (done) return (
    <div className="rounded-[24px] bg-brand-700 p-7 text-white">
      <CheckCircle2 className="size-9 text-gold-400" />
      <p className="mt-3 font-display text-3xl font-extrabold">You're on the list!</p>
      <p className="mt-2 text-brand-50">Thanks, {done.split(' ')[0]}. See you at {e.name}.</p>
      <div className="mt-5 flex flex-wrap gap-2"><CalendarButtons e={e} /></div>
      <button className="mt-5 cursor-pointer text-sm font-semibold text-brand-100 underline" onClick={() => { localStorage.removeItem(key); setDone(null) }}>Sign up someone else</button>
    </div>
  )
  return (
    <form onSubmit={submit} className="space-y-4 rounded-[24px] bg-white p-7">
      <div>
        <p className="font-display text-3xl font-extrabold text-ink">{form.title || "I'm coming"}</p>
        <p className="mt-1 text-sm text-stone-500">{form.intro || "Let the committee know you'll be there so they can plan food and seating."}</p>
        {form.closes_at && <p className="mt-2 text-sm font-semibold text-brand-700">Closes {new Date(form.closes_at).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</p>}
      </div>
      <Field label="Your name" required><Input name="name" required minLength={2} maxLength={80} autoComplete="name" /></Field>
      <Field label="Property" required>
        <Select name="property" required defaultValue="">
          <option value="" disabled>Choose…</option>
          {(props.data ?? []).map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
        </Select>
      </Field>
      <div className={guests ? 'grid grid-cols-2 gap-3' : ''}>
        <Field label="Department"><Input name="department" maxLength={60} /></Field>
        {guests && <Field label="Guests" hint="Up to 5"><Input name="guests" type="number" min={0} max={5} defaultValue={0} /></Field>}
      </div>
      {questions.map((q) => (
        <Field key={q.key} label={q.label} required={q.required} hint={q.hint}>
          {q.type === 'choice' ? (
            <Select name={`q_${q.key}`} required={q.required} defaultValue="">
              <option value="" disabled={q.required}>Choose…</option>
              {(q.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
            </Select>
          ) : <Input name={`q_${q.key}`} type={q.type === 'date' ? 'date' : 'text'} required={q.required} maxLength={120} />}
        </Field>
      ))}
      <Field label="Phone or email" hint="Optional, only the committee sees it"><Input name="contact" maxLength={80} /></Field>
      <Field label="Note" hint={questions.length ? 'Anything the committee should know' : 'Dietary needs, questions'}><Textarea name="note" rows={2} maxLength={300} /></Field>
      <Button className="w-full" size="lg" loading={busy}>{questions.length ? 'Send my application' : 'Count me in'}</Button>
    </form>
  )
}

function Results({ eventId, live, slug }: { eventId: string; live: boolean; slug: string }) {
  const refetchInterval = live ? 15_000 : false as const   // follow the scores on the day
  const standings = useQuery({ refetchInterval, queryKey: ['public-standings', eventId], queryFn: async () =>
    unwrap(await supabase.from('public_event_standings').select('*').eq('event_id', eventId).order('points', { ascending: false })) as Standing[] })
  const results = useQuery({ refetchInterval, queryKey: ['public-results', eventId], queryFn: async () =>
    unwrap(await supabase.from('public_event_results').select('*').eq('event_id', eventId).order('sort_order').order('game').order('place')) as Result[] })
  const s = (standings.data ?? []).some((x) => Number(x.points) > 0) ? standings.data! : [], r = results.data ?? []
  if (!s.length && !r.length) return null
  const games = [...new Map(r.map((x) => [x.game_id, x.game])).entries()]
  const max = Math.max(1, ...s.map((x) => Number(x.points)))
  return (
    <div>
      <h2 className="flex items-center gap-2 font-display text-3xl font-extrabold text-ink"><Trophy className="size-7 text-gold-500" />Results</h2>
      {!!s.length && <Link to={`/scoreboard/${slug}`} className="mt-2 inline-block text-sm font-semibold text-brand-700 hover:underline">Open the big-screen scoreboard</Link>}
      {!!s.length && (
        <div className="mt-6 space-y-3 rounded-[24px] bg-white p-6">
          <p className="text-sm font-semibold text-stone-500">Points table</p>
          {s.map((t, i) => (
            <div key={t.team_id} className="flex items-center gap-3">
              <span className="num w-6 text-right font-display text-xl font-extrabold text-ink">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2"><span className="truncate font-semibold text-ink">{t.team_name}</span>
                  <span className="num text-sm text-stone-500">🥇{t.golds} 🥈{t.silvers} 🥉{t.bronzes} · <b className="text-ink">{Number(t.points)} pts</b></span></div>
                <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-paper">
                  <div className="h-full rounded-full" style={{ width: `${(Number(t.points) / max) * 100}%`, background: t.colour || '#1f6f4a' }} /></div>
              </div>
            </div>
          ))}
        </div>
      )}
      {!!games.length && (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {games.map(([id, name]) => (
            <div key={id} className="rounded-[20px] bg-white p-5">
              <p className="font-semibold text-ink">{name}</p>
              <ol className="mt-2 space-y-1">
                {r.filter((x) => x.game_id === id).map((x) => (
                  <li key={x.place + x.winner} className="flex items-center gap-2 text-sm">
                    <Medal className={`size-4 ${x.place === 1 ? 'text-gold-500' : x.place === 2 ? 'text-stone-400' : 'text-amber-700'}`} />
                    <span className="font-medium text-ink">{x.winner}</span>{x.house && <span className="text-stone-500">· {x.house}</span>}{x.score && <span className="text-stone-500">· {x.score}</span>}
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function Gallery({ eventId }: { eventId: string }) {
  const q = useQuery({ queryKey: ['public-photos', eventId], queryFn: async () =>
    unwrap(await supabase.from('public_event_photos').select('*').eq('event_id', eventId).order('sort_order').order('created_at')) as Photo[] })
  const [open, setOpen] = useState<number | null>(null)
  const photos = q.data ?? []
  useEffect(() => {
    if (open === null) return
    const onKey = (k: KeyboardEvent) => {
      if (k.key === 'Escape') setOpen(null)
      if (k.key === 'ArrowRight') setOpen((i) => (i! + 1) % photos.length)
      if (k.key === 'ArrowLeft') setOpen((i) => (i! - 1 + photos.length) % photos.length)
    }
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey)
  }, [open, photos.length])
  if (!photos.length) return null
  const cur = open !== null ? photos[open] : null
  return (
    <div>
      <h2 className="flex items-center gap-2 font-display text-3xl font-extrabold text-ink"><Camera className="size-7 text-brand-700" />Photos</h2>
      <div className="mt-6 grid grid-cols-2 gap-2 sm:grid-cols-3">
        {photos.map((p, i) => (
          <button key={p.id} onClick={() => setOpen(i)} className="group relative aspect-square cursor-pointer overflow-hidden rounded-2xl bg-white">
            <img src={p.url} alt={p.caption ?? ''} loading="lazy" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.05]" />
          </button>
        ))}
      </div>
      {cur && (
        <div className="fixed inset-0 z-50 flex flex-col bg-ink/95 p-4" role="dialog" aria-modal="true" aria-label="Photo viewer" onClick={() => setOpen(null)}>
          <div className="flex justify-end"><button className="rounded-full p-2 text-white hover:bg-white/10 cursor-pointer" aria-label="Close"><X className="size-6" /></button></div>
          <div className="flex min-h-0 flex-1 items-center justify-center gap-2" onClick={(x) => x.stopPropagation()}>
            {photos.length > 1 && <button className="rounded-full p-2 text-white hover:bg-white/10 cursor-pointer" aria-label="Previous" onClick={() => setOpen((open! - 1 + photos.length) % photos.length)}><ChevronLeft className="size-8" /></button>}
            <img src={cur.url} alt={cur.caption ?? ''} className="max-h-full min-w-0 max-w-full rounded-xl object-contain" />
            {photos.length > 1 && <button className="rounded-full p-2 text-white hover:bg-white/10 cursor-pointer" aria-label="Next" onClick={() => setOpen((open! + 1) % photos.length)}><ChevronRight className="size-8" /></button>}
          </div>
          {cur.caption && <p className="pt-3 text-center text-white/80">{cur.caption}</p>}
        </div>
      )}
    </div>
  )
}
