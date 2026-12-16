import { Building2, Globe2 } from 'lucide-react'
import { useAuth } from '@/lib/auth'
import { Badge, Field, Select } from '@/components/ui'
import { cn } from '@/lib/utils'

/** Header switcher for people who can see more than one property. */
export function PropertySwitcher() {
  const { multiProperty, properties, viewProperty, setViewProperty, property } = useAuth()
  if (!multiProperty) {
    if (!property) return null
    return (
      <span className="hidden items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-ink sm:inline-flex">
        <Building2 className="size-3.5 text-stone-500" />{property.name}
      </span>
    )
  }
  return (
    <label className="relative inline-flex items-center">
      <span className="sr-only">Property</span>
      <Building2 className="pointer-events-none absolute left-3 size-3.5 text-stone-500" />
      <select value={viewProperty ?? ''} onChange={(e) => setViewProperty(e.target.value || null)}
        className="h-9 max-w-[13rem] cursor-pointer appearance-none truncate rounded-full border-0 bg-white pr-4 pl-8 text-xs font-semibold text-ink outline-none hover:bg-ink/[0.06] focus-visible:ring-2 focus-visible:ring-gold-400">
        <option value="">All properties (combined)</option>
        {properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
    </label>
  )
}

/** Property picker for forms. Hidden for people who work in one property. */
export function PropertyField({ value, onChange, label = 'Property', hint, disabled }: {
  value: string | null | undefined; onChange: (id: string) => void; label?: string; hint?: string; disabled?: boolean
}) {
  const { multiProperty, properties } = useAuth()
  if (!multiProperty) return null
  return (
    <Field label={label} hint={hint} required>
      <Select value={value ?? ''} onChange={(e) => onChange(e.target.value)} disabled={disabled} required>
        <option value="" disabled>Choose…</option>
        {properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </Select>
    </Field>
  )
}

/** Small property label for lists; only shown to people who see several properties. */
export function PropertyBadge({ id, className }: { id?: string | null; className?: string }) {
  const { multiProperty, properties } = useAuth()
  if (!multiProperty || !id) return null
  const p = properties.find((x) => x.id === id)
  if (!p) return null
  return (
    <Badge tone={p.kind === 'group' ? 'blue' : undefined} className={cn('gap-1 whitespace-nowrap', className)}>
      {p.kind === 'group' ? <Globe2 className="size-3" /> : <Building2 className="size-3" />}{p.name}
    </Badge>
  )
}

/** Apply the header switcher to a Supabase list query (no-op when "All properties" is selected). */
export function byProperty<Q extends { eq: (col: string, v: string) => Q }>(q: Q, viewProperty: string | null, column = 'property_id'): Q {
  return viewProperty ? q.eq(column, viewProperty) : q
}
