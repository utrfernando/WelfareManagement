import { Link, useSearchParams } from 'react-router-dom'
import { findProperty, propertySlug } from '@/lib/propertySlug'
import { useQuery } from '@tanstack/react-query'
import { supabase, unwrap } from '@/lib/supabase'
import { Avatar, LoadingBlock } from '@/components/ui'
import { cn } from '@/lib/utils'
import { Section, usePublicProperties } from './shared'

type Row = { property: string; property_code: string; property_order: number; term: string; position: string; position_order: number; full_name: string; avatar_url: string | null }

export default function Committee() {
  const q = useQuery({ queryKey: ['public-committee'], queryFn: async () => unwrap(await supabase.from('public_committee').select('*')) as Row[] })
  const rows = q.data ?? []
  const withCommittee = [...new Map([...rows].sort((a, b) => a.property_order - b.property_order).map((r) => [r.property_code, r.property])).entries()]
  // every public property is selectable, so a property without a committee yet still shows as itself
  const all = usePublicProperties()
  const props: [string, string][] = all.data?.length ? all.data.map((p) => [p.code, p.name]) : withCommittee
  // ?property=CODE (set when arriving from a property page) picks that property's committee
  const [params, setParams] = useSearchParams()
  const selected = findProperty(all.data, params.get('property') ?? undefined)
  const sel = selected?.code ?? ''
  const setSel = (code: string) => setParams(code ? { property: code } : {}, { replace: true })
  const shown: [string, string][] = selected ? [[selected.code, selected.name]] : withCommittee
  return (
    <Section title="Meet your committee" kicker="Who runs your welfare">
      <p className="-mt-4 mb-8 max-w-2xl text-lg text-stone-600">Each property has its own welfare committee, chosen every year. Speak to any of them about events, support or ideas.</p>
      {props.length > 1 && (
        <div className="mb-8 flex flex-wrap gap-2" role="group" aria-label="Property">
          {[['', 'All properties'] as [string, string], ...props].map(([c, n]) => (
            <button key={c} onClick={() => setSel(c)} aria-pressed={sel === c}
              className={cn('cursor-pointer rounded-full px-4 py-2 text-sm font-semibold', sel === c ? 'bg-ink text-white' : 'bg-white text-ink hover:bg-ink/[0.06]')}>{n}</button>
          ))}
        </div>
      )}
      {q.isLoading ? <LoadingBlock /> : selected && !rows.some((r) => r.property_code === selected.code) ? (
        <div className="rounded-[24px] bg-white px-6 py-14 text-center">
          <Link to={`/properties/${propertySlug(selected.name)}`} className="font-display text-3xl font-extrabold text-ink hover:text-brand-700">{selected.name}</Link>
          <p className="mt-2 text-lg text-stone-500">This property's committee will be listed here once it is appointed.</p>
        </div>
      ) : !rows.length ?<p className="rounded-[24px] bg-white px-6 py-14 text-center text-lg text-stone-500">Committees will be listed here once they are appointed.</p> : (
        <div className="space-y-12">
          {shown.map(([code, name]) => {
            const people = rows.filter((r) => r.property_code === code).sort((a, b) => a.position_order - b.position_order || a.full_name.localeCompare(b.full_name))
            return (
              <div key={code}>
                <Link to={`/properties/${propertySlug(name)}`} className="font-display text-3xl font-extrabold text-ink hover:text-brand-700">{name}</Link>
                <p className="text-sm text-stone-500">{people[0]?.term}</p>
                <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                  {people.map((p) => (
                    <div key={p.position + p.full_name} className="flex flex-col items-center rounded-[22px] bg-white p-5 text-center">
                      <Avatar name={p.full_name} url={p.avatar_url} size={84} />
                      <p className="mt-3 font-bold leading-tight text-ink">{p.full_name}</p>
                      <p className="mt-1 text-sm font-semibold text-brand-700">{p.position}</p>
                    </div>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </Section>
  )
}
