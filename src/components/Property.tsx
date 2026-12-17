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

/**
 * Merchandise and its stock are kept at Head Office. Returns the property name when the person is
 * looking at a property other than Head Office (header switcher, or they don't see Head Office at
 * all), so stock pages can say there is nothing for that property; null otherwise.
 */
export function useNotHeadOffice(): string | null {
  const { viewProperty, properties } = useAuth()
  const sel = viewProperty ? properties.find((p) => p.id === viewProperty) : null
  if (sel) return sel.kind === 'head_office' ? null : sel.name
  if (properties.length && !properties.some((p) => p.kind === 'head_office')) return properties.map((p) => p.name).join(', ')
  return null
}

/** Shown instead of Head Office stock when a property is selected. */
export function HeadOfficeOnly({ name, what }: { name: string; what: string }) {
  return (
    <div className="rounded-3xl bg-white p-8 text-center shadow-sm">
      <Building2 className="mx-auto size-8 text-stone-400" />
      <p className="mt-3 font-display text-lg font-bold">Nothing for {name} here</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-stone-500">{what} are kept and managed by Head Office, so {name} has none of its own. Choose Head Office in the header to see them.</p>
    </div>
  )
}

/** Apply the header switcher to a Supabase list query (no-op when "All properties" is selected). */
export function byProperty<Q extends { eq: (col: string, v: string) => Q }>(q: Q, viewProperty: string | null, column = 'property_id'): Q {
  return viewProperty ? q.eq(column, viewProperty) : q
}
