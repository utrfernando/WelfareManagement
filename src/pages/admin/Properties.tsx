import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Building2, Globe2, Landmark, Pencil, Plus } from 'lucide-react'
import { supabase, rpc, unwrap } from '@/lib/supabase'
import { useAuth } from '@/lib/auth'
import { useAction } from '@/lib/hooks'
import { propertySlug } from '@/lib/propertySlug'
import { Badge, Button, Card, Checkbox, Dialog, Field, Input, LoadingBlock, Notice, PageHeader } from '@/components/ui'

type Prop = { id: string; code: string; name: string; kind: 'group' | 'head_office' | 'property'; is_active: boolean; sort_order: number }
type Counts = Record<string, { users: number; members: number; events: number }>

export default function Properties() {
  const { refresh } = useAuth()
  const [edit, setEdit] = useState<Prop | 'new' | null>(null)
  const list = useQuery({ queryKey: ['properties'], queryFn: async () => unwrap(await supabase.from('properties').select('*').order('sort_order').order('name')) })
  const counts = useQuery({
    queryKey: ['property-counts'],
    queryFn: async () => {
      const [u, m, e] = await Promise.all(['users', 'welfare_members', 'events'].map(async (t) => unwrap(await supabase.from(t).select('property_id')) as { property_id: string }[]))
      const c: Counts = {}
      const add = (rows: { property_id: string }[], k: keyof Counts[string]) => rows.forEach((r) => { (c[r.property_id] ??= { users: 0, members: 0, events: 0 })[k]++ })
      add(u ?? [], 'users'); add(m ?? [], 'members'); add(e ?? [], 'events')
      return c
    },
  })
  return (
    <div className="space-y-6">
      <PageHeader title="Properties" description="Each property runs its own welfare committee, members, events and money. People who can see all properties also get combined totals."
        actions={<Button onClick={() => setEdit('new')}><Plus />Add property</Button>} />
      <Notice>People see only their own property. To let someone see every property (with combined totals), open their account under Users and tick “Can see all properties”.</Notice>
      {list.isLoading ? <LoadingBlock /> : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {(list.data as Prop[] | undefined)?.map((p) => {
            const c = counts.data?.[p.id]
            const Icon = p.kind === 'group' ? Globe2 : p.kind === 'head_office' ? Landmark : Building2
            return (
              <Card key={p.id} className={p.is_active ? 'p-5' : 'p-5 opacity-60'}>
                <div className="flex items-start gap-3">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-gold-300 text-ink"><Icon className="size-5" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="font-display text-lg leading-tight font-bold text-ink">{p.name}</p>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      <Badge>{p.code}</Badge>
                      {p.kind === 'group' && <Badge tone="blue">Group welfare</Badge>}
                      {p.kind === 'head_office' && <Badge tone="blue">Head Office</Badge>}
                      {!p.is_active && <Badge>Inactive</Badge>}
                    </div>
                  </div>
                  <Button size="sm" variant="ghost" onClick={() => setEdit(p)} aria-label={`Edit ${p.name}`}><Pencil /></Button>
                </div>
                <p className="mt-4 text-[13px] text-stone-500">{c?.users ?? 0} users · {c?.members ?? 0} members · {c?.events ?? 0} events</p>
                {p.is_active && <a href={`/${propertySlug(p.name)}`} target="_blank" rel="noopener" className="mt-1 inline-block font-mono text-[13px] font-semibold text-brand-800 hover:underline">{window.location.host}/{propertySlug(p.name)}</a>}
              </Card>
            )
          })}
        </div>
      )}
      {edit && <PropertyDialog prop={edit === 'new' ? null : edit} onClose={() => { setEdit(null); void refresh() }} />}
    </div>
  )
}

function PropertyDialog({ prop, onClose }: { prop: Prop | null; onClose: () => void }) {
  const [active, setActive] = useState(prop?.is_active ?? true)
  const save = useAction((f: { code: string; name: string; sort: number }) =>
    rpc('upsert_property', { p_id: prop?.id ?? null, p_code: f.code, p_name: f.name, p_active: active, p_sort: f.sort }),
    { success: prop ? 'Property saved' : 'Property added', invalidate: [['properties']], onDone: onClose })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={prop ? `Edit ${prop.name}` : 'Add a property'}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button form="prop-form" loading={save.isPending}>Save</Button></>}>
      <form id="prop-form" className="space-y-3" onSubmit={(e) => {
        e.preventDefault()
        const f = new FormData(e.currentTarget)
        save.mutate({ code: String(f.get('code')), name: String(f.get('name')), sort: Number(f.get('sort') || 100) })
      }}>
        <Field label="Name" required><Input name="name" defaultValue={prop?.name} required minLength={2} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Short code" hint="2–8 letters, e.g. RIVA" required><Input name="code" defaultValue={prop?.code} required pattern="[A-Za-z0-9]{2,8}" className="uppercase" /></Field>
          <Field label="Order in lists"><Input name="sort" type="number" defaultValue={prop?.sort_order ?? 100} /></Field>
        </div>
        {(!prop || prop.kind === 'property') && <Checkbox label="Active (inactive properties are hidden from pickers; their records are kept)" checked={active} onChange={(e) => setActive(e.target.checked)} />}
      </form>
    </Dialog>
  )
}
