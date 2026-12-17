import { useSearchParams } from 'react-router-dom'
import { EventCard, Section, usePublicEvents, usePublicProperties } from './shared'
import { LoadingBlock } from '@/components/ui'
import { cn } from '@/lib/utils'

export default function PublicEvents() {
  const q = usePublicEvents()
  const [params, setParams] = useSearchParams()
  const prop = (params.get('property') ?? '').toUpperCase()
  const setProp = (code: string) => setParams(code ? { property: code } : {}, { replace: true })
  const today = new Date().toISOString().slice(0, 10)
  // every public property (so the one you came from is always selectable); group-wide events show under every property
  const all = usePublicProperties()
  const props: [string, string][] = all.data?.length ? all.data.filter((p) => p.kind !== 'group').map((p) => [p.code, p.name])
    : [...new Map((q.data ?? []).filter((e) => e.property && e.property_kind !== 'group').map((e) => [e.property_code!, e.property!])).entries()]
      .sort((a, b) => a[1].localeCompare(b[1]))
  const events = (q.data ?? []).filter((e) => !prop || e.property_code === prop || e.property_kind === 'group')
  const upcoming = events.filter((e) => e.end_date >= today).sort((a, b) => a.start_date.localeCompare(b.start_date))
  const past = events.filter((e) => e.end_date < today)
  if (q.isLoading) return <LoadingBlock rows={6} />
  return (
    <>
      {props.length > 1 && (
        <div className="mx-auto flex max-w-7xl flex-wrap gap-2 px-4 pt-8 sm:px-8" role="group" aria-label="Filter by property">
          {[['', 'All properties'] as [string, string], ...props].map(([code, name]) => (
            <button key={code} onClick={() => setProp(code)} aria-pressed={prop === code}
              className={cn('cursor-pointer rounded-full px-4 py-2 text-sm font-semibold transition-colors', prop === code ? 'bg-ink text-white' : 'bg-white text-ink hover:bg-ink/[0.06]')}>{name}</button>
          ))}
        </div>
      )}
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
