import { EventCard, Section, usePublicEvents } from './shared'
import { LoadingBlock } from '@/components/ui'

export default function PublicEvents() {
  const q = usePublicEvents()
  const today = new Date().toISOString().slice(0, 10)
  const upcoming = (q.data ?? []).filter((e) => e.end_date >= today).sort((a, b) => a.start_date.localeCompare(b.start_date))
  const past = (q.data ?? []).filter((e) => e.end_date < today)
  if (q.isLoading) return <LoadingBlock rows={6} />
  return (
    <>
      <Section title="Upcoming events" kicker="Events">
        {upcoming.length ? <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">{upcoming.map((e) => <EventCard key={e.id} e={e} />)}</div> : <p className="text-stone-500">No upcoming events announced yet.</p>}
      </Section>
      <div className="bg-stone-50">
        <Section title="Previous events" kicker="Memories">
          {past.length ? <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">{past.map((e) => <EventCard key={e.id} e={e} />)}</div> : <p className="text-stone-500">Nothing here yet.</p>}
        </Section>
      </div>
    </>
  )
}
