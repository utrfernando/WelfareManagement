import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { CalendarDays, Copy, MapPin, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/lib/auth'
import { rpc, supabase, unwrap } from '@/lib/supabase'
import { removeFiles, resolveDesign, shownPath, uploadBanner, type WatermarkDesign } from '@/lib/watermark'
import type { RsvpForm } from '@/lib/rsvpForm'
import { cleanRsvpForm, RsvpFormEditor } from '@/components/RsvpFormEditor'
import { useAction, useStaffList } from '@/lib/hooks'
import { Badge, Button, Card, Checkbox, Dialog, EmptyState, Field, Input, LoadingBlock, PageHeader, Select, StatusBadge, Textarea } from '@/components/ui'
import { errMsg, fmtDate, fmtTimeRange, money } from '@/lib/utils'
import { PropertyBadge, PropertyField } from '@/components/Property'

export type EventRow = {
  id: string; name: string; slug: string; category_id: string; kind: string; description: string | null; banner_url: string | null
  start_date: string; end_date: string; start_time: string | null; end_time: string | null; venue: string | null; coordinator_id: string | null; allocated_budget: number; expected_income: number
  status: string; is_public: boolean; is_featured: boolean; duplicated_from: string | null; committee_term_id: string | null
  event_categories?: { name: string } | null
  property_id?: string
  rsvp_open?: boolean
  watermark?: Partial<WatermarkDesign> | null
  rsvp_form?: RsvpForm | null
  house_rule?: 'number' | 'property' | null
  max_individual_entries?: number | null
}
const KIND_LABEL: Record<string, string> = { awurudu: 'Awurudu Uthsawaya', sports: 'UGA Battle', general: 'Welfare event' }

export default function Events() {
  const { canAny, can, viewProperty } = useAuth()
  const [params, setParams] = useSearchParams()
  const kind = params.get('kind') ?? ''
  const thisYear = String(new Date().getFullYear())
  const year = params.get('year') ?? thisYear   // 'all' shows every year
  const setParam = (k: string, v: string, empty: string) => setParams((p) => { const n = new URLSearchParams(p); if (v === empty) n.delete(k); else n.set(k, v); return n }, { replace: true })
  const [status, setStatus] = useState('')
  const [creating, setCreating] = useState(false)
  const [dup, setDup] = useState<EventRow | null>(null)
  const q = useQuery({ queryKey: ['events'], queryFn: async () => unwrap(await supabase.from('events').select('*, event_categories(name)').order('start_date', { ascending: false })) as EventRow[] })
  const inYear = (e: EventRow) => year === 'all' || (e.start_date.slice(0, 4) <= year && e.end_date.slice(0, 4) >= year)
  const scoped = (q.data ?? []).filter((e) => (!viewProperty || e.property_id === viewProperty) && (!kind || e.kind === kind))
  const years = [...new Set([thisYear, ...scoped.flatMap((e) => [e.start_date.slice(0, 4), e.end_date.slice(0, 4)])])].sort().reverse()
  const rows = scoped.filter((e) => inYear(e) && (!status || e.status === status))
  const canCreate = canAny(['events', 'create'], ['awurudu', 'create'], ['uga_battle', 'create'])
  const title = kind ? KIND_LABEL[kind] : 'Events'

  return (
    <div>
      <PageHeader title={title} description="Every event keeps its own budget, income, expenses, sponsors, participants, activities and reports."
        actions={canCreate && <Button onClick={() => setCreating(true)}><Plus />New event</Button>} />
      <div className="mb-4 flex flex-wrap gap-2">
        <Select className="w-auto" value={kind} onChange={(e) => setParam('kind', e.target.value, '')} aria-label="Event type">
          <option value="">All types</option><option value="awurudu">Awurudu Uthsawaya</option><option value="sports">UGA Battle</option><option value="general">Other welfare events</option>
        </Select>
        <Select className="w-auto" value={year} onChange={(e) => setParam('year', e.target.value, thisYear)} aria-label="Year">
          {years.map((y) => <option key={y} value={y}>{y}{y === thisYear ? ' (this year)' : ''}</option>)}<option value="all">All years</option>
        </Select>
        <Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          <option value="">All statuses</option>{['planning', 'upcoming', 'ongoing', 'completed', 'cancelled'].map((s) => <option key={s} value={s}>{s[0]!.toUpperCase() + s.slice(1)}</option>)}
        </Select>
      </div>
      {q.isLoading ? <LoadingBlock /> : !rows.length ? <Card><EmptyState icon={CalendarDays} title="No events" description={year === 'all' ? 'Events you can access will appear here.' : `No events in ${year}. Pick another year or All years.`} /></Card> : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {rows.map((e) => (
            <Card key={e.id} className="group overflow-hidden transition-shadow hover:shadow-md">
              <Link to={`/admin/events/${e.id}`}>
                <div className="relative h-32 bg-brand-700">
                  {e.banner_url && <img src={e.banner_url} alt="" className="absolute inset-0 h-full w-full object-cover opacity-80" />}
                  <div className="absolute left-3 top-3 flex gap-1.5"><Badge tone="gold">{KIND_LABEL[e.kind]}</Badge>{e.is_public && <Badge tone="blue">Public</Badge>}</div>
                  <div className="absolute right-3 top-3"><StatusBadge status={e.status} /></div>
                </div>
                <div className="p-4">
                  <p className="font-semibold text-stone-900 group-hover:text-brand-800">{e.name}</p>
                  <PropertyBadge id={e.property_id} className="mt-1" />
                  <p className="mt-1 flex items-center gap-1 text-xs text-stone-500"><CalendarDays className="size-3.5" />{fmtDate(e.start_date)}{e.end_date !== e.start_date && ` – ${fmtDate(e.end_date)}`}{e.start_time && ` · ${fmtTimeRange(e.start_time, e.end_time)}`}</p>
                  {e.venue && <p className="mt-0.5 flex items-center gap-1 text-xs text-stone-500"><MapPin className="size-3.5" />{e.venue}</p>}
                  <p className="num mt-2 text-sm">Budget <b>{money(e.allocated_budget)}</b></p>
                </div>
              </Link>
              {(can('events', 'create') || can(e.kind === 'awurudu' ? 'awurudu' : e.kind === 'sports' ? 'uga_battle' : 'events', 'create')) && (
                <div className="border-t border-stone-100 px-4 py-2"><Button size="sm" variant="ghost" onClick={() => setDup(e)}><Copy />Duplicate for next year</Button></div>
              )}
            </Card>
          ))}
        </div>
      )}
      {creating && <EventDialog onClose={() => setCreating(false)} defaultKind={kind} />}
      {dup && <DuplicateDialog ev={dup} onClose={() => setDup(null)} />}
    </div>
  )
}

export function EventDialog({ ev, onClose, defaultKind }: { ev?: EventRow; onClose: () => void; defaultKind?: string }) {
  const nav = useNavigate()
  const { canAny, can, defaultProperty } = useAuth()
  const [propertyId, setPropertyId] = useState(ev?.property_id ?? defaultProperty ?? '')
  const cats = useQuery({ queryKey: ['event-cats'], queryFn: async () => unwrap(await supabase.from('event_categories').select('*').eq('is_active', true).order('name')) })
  const staff = useStaffList()
  const [banner, setBanner] = useState(ev?.banner_url ?? '')
  const [bannerOriginal, setBannerOriginal] = useState<string | null>(null)
  const [bannerBusy, setBannerBusy] = useState(false)
  const [rsvpForm, setRsvpForm] = useState<RsvpForm>(ev?.rsvp_form ?? {})
  const allowedCats = (cats.data ?? []).filter((c) => ev || canAny(['events', 'create'], [c.kind === 'awurudu' ? 'awurudu' : c.kind === 'sports' ? 'uga_battle' : 'events', 'create']))
  const save = useAction(async (f: Record<string, string>) => {
    const row = { name: f.name!.trim(), category_id: f.category_id, description: f.description || null, banner_url: banner || null, start_date: f.start_date, end_date: f.end_date, start_time: f.start_time || null, end_time: f.end_time || null,
      venue: f.venue || null, coordinator_id: f.coordinator_id || null, status: f.status, is_public: f.is_public === 'on', is_featured: f.is_featured === 'on', rsvp_open: f.rsvp_open === 'on',
      ...(propertyId ? { property_id: propertyId } : {}),
      // only sent when someone set up a form, so events without one save as before
      ...(ev?.rsvp_form || cleanRsvpForm(rsvpForm) ? { rsvp_form: cleanRsvpForm(rsvpForm) } : {}),
      // the new banner's clean original, so a changed watermark design can be re-applied to it
      ...(bannerOriginal ? { watermark: { ...(ev?.watermark ?? {}), banner_original: bannerOriginal } } : {}) }
    if (ev) {
      unwrap(await supabase.from('events').update(row).eq('id', ev.id).select('id').single())
      // A new banner replaced the old one: its watermarked copy and original are no longer used.
      if (bannerOriginal && ev.banner_url !== banner) await removeFiles([shownPath(ev.banner_url), ev.watermark?.banner_original])
      if (Number(f.allocated_budget) !== Number(ev.allocated_budget) || Number(f.expected_income) !== Number(ev.expected_income))
        await rpc('set_event_budget', { p_event: ev.id, p_budget: Number(f.allocated_budget), p_expected_income: Number(f.expected_income) })
      return ev.id
    }
    const r = unwrap(await supabase.from('events').insert({ ...row, allocated_budget: Number(f.allocated_budget || 0), expected_income: Number(f.expected_income || 0) }).select('id').single())
    return r.id as string
  }, { success: ev ? 'Event updated' : 'Event created', invalidate: [['events'], ['event', ev?.id], ['events-list']], onDone: (id) => { onClose(); if (!ev) nav(`/admin/events/${id}`) } })

  // The name as typed in the form right now (the banner can be added before the event is saved).
  const eventNameNow = () => ((document.getElementById('event-form') as HTMLFormElement | null)?.elements.namedItem('name') as HTMLInputElement | null)?.value || ev?.name
  async function onBanner(file?: File) {
    if (!file) return
    setBannerBusy(true)
    try {
      const up = await uploadBanner(file, resolveDesign(ev?.watermark, eventNameNow() ?? ''))
      setBanner(up.url); setBannerOriginal(up.original)
    } catch (e) { toast.error(errMsg(e)) } finally { setBannerBusy(false) }
  }
  const defaultCat = ev?.category_id ?? allowedCats.find((c) => c.kind === defaultKind)?.id
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={ev ? `Edit ${ev.name}` : 'New event'} wide
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button form="event-form" loading={save.isPending} disabled={bannerBusy}>Save</Button></>}>
      <form id="event-form" className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => {
        e.preventDefault(); const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
        if (f.end_date! < f.start_date!) return toast.error('End date must be on or after the start date')
        if (f.start_time && f.end_time && f.end_date === f.start_date && f.end_time <= f.start_time) return toast.error('End time must be after the start time')
        save.mutate(f)
      }}>
        <Field label="Event name" required className="sm:col-span-2"><Input name="name" defaultValue={ev?.name} required minLength={3} /></Field>
        <div className="sm:col-span-2"><PropertyField value={propertyId} onChange={setPropertyId} label="Organised by" /></div>
        <Field label="Event category" required>
          {cats.isLoading ? <Input disabled /> : <Select name="category_id" defaultValue={defaultCat} required>{allowedCats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}
        </Field>
        <Field label="Status"><Select name="status" defaultValue={ev?.status ?? 'planning'}>{['planning', 'upcoming', 'ongoing', 'completed', 'cancelled'].map((s) => <option key={s} value={s}>{s[0]!.toUpperCase() + s.slice(1)}</option>)}</Select></Field>
        <Field label="Start date" required><Input type="date" name="start_date" defaultValue={ev?.start_date} required /></Field>
        <Field label="End date" required><Input type="date" name="end_date" defaultValue={ev?.end_date} required /></Field>
        <Field label="Start time" hint="Optional"><Input type="time" name="start_time" defaultValue={ev?.start_time?.slice(0, 5) ?? ''} /></Field>
        <Field label="End time" hint="Optional"><Input type="time" name="end_time" defaultValue={ev?.end_time?.slice(0, 5) ?? ''} /></Field>
        <Field label="Venue"><Input name="venue" defaultValue={ev?.venue ?? ''} /></Field>
        <Field label="Event coordinator" hint="Coordinators manage the event and submit expenses but cannot approve them">
          <Select key={staff.data ? 'ready' : 'loading'} name="coordinator_id" defaultValue={ev?.coordinator_id ?? ''}><option value="">None</option>{(staff.data ?? []).filter((s) => s.status === 'active').map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}</Select>
        </Field>
        <Field label="Allocated budget (Rs.)"><Input type="number" name="allocated_budget" min={0} step="0.01" defaultValue={ev?.allocated_budget ?? 0} disabled={!!ev && !can('financial_management', 'edit') && !canAny(['events', 'edit'])} /></Field>
        <Field label="Expected income (Rs.)"><Input type="number" name="expected_income" min={0} step="0.01" defaultValue={ev?.expected_income ?? 0} /></Field>
        <Field label="Description" className="sm:col-span-2"><Textarea name="description" defaultValue={ev?.description ?? ''} rows={3} /></Field>
        <Field label="Event banner" hint={bannerBusy ? 'Adding the watermark…' : 'JPG/PNG/WebP up to 25 MB. It gets this event\'s watermark.'} className="sm:col-span-2">
          <div className="flex items-center gap-3">{banner && <img src={banner} alt="" className="h-14 w-24 rounded object-cover" />}<Input type="file" accept="image/jpeg,image/png,image/webp" disabled={bannerBusy} onChange={(e) => onBanner(e.target.files?.[0])} /></div>
        </Field>
        <div className="flex flex-wrap gap-x-6 gap-y-2 sm:col-span-2">
          <Checkbox name="is_public" label="Show on public website" defaultChecked={ev?.is_public} />
          <Checkbox name="is_featured" label="Featured" defaultChecked={ev?.is_featured} />
          <Checkbox name="rsvp_open" label="Take sign-ups on the website" defaultChecked={ev?.rsvp_open} />
        </div>
        <details className="rounded-xl border border-stone-200 p-4 sm:col-span-2" open={!!ev?.rsvp_form}>
          <summary className="cursor-pointer text-sm font-semibold text-ink">Sign-up form: questions, guests and closing time</summary>
          <div className="mt-3"><RsvpFormEditor value={rsvpForm} onChange={setRsvpForm} /></div>
        </details>
      </form>
    </Dialog>
  )
}

function DuplicateDialog({ ev, onClose }: { ev: EventRow; onClose: () => void }) {
  const nav = useNavigate()
  const next = (d: string) => { const x = new Date(d + 'T00:00:00'); x.setFullYear(x.getFullYear() + 1); return x.toISOString().slice(0, 10) }
  const save = useAction((f: Record<string, string>) => rpc<string>('duplicate_event', { p_event: ev.id, p_name: f.name, p_start: f.start, p_end: f.end }),
    { success: 'Event duplicated', invalidate: [['events']], onDone: (id) => { onClose(); nav(`/admin/events/${id}`) } })
  const y = new Date(ev.start_date).getFullYear()
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Duplicate ${ev.name}`} description="Copies activities, games/sports, teams and the budget template. Never copies transactions, payments, participants, sponsors or results."
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button form="dup-form" loading={save.isPending}>Duplicate</Button></>}>
      <form id="dup-form" className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>) }}>
        <Field label="New name" required><Input name="name" defaultValue={ev.name.replace(String(y), String(y + 1)) === ev.name ? `${ev.name} (copy)` : ev.name.replace(String(y), String(y + 1))} required /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Start" required><Input type="date" name="start" defaultValue={next(ev.start_date)} required /></Field>
          <Field label="End" required><Input type="date" name="end" defaultValue={next(ev.end_date)} required /></Field>
        </div>
      </form>
    </Dialog>
  )
}
