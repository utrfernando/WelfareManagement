import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Mail, Move, Phone } from 'lucide-react'
import { useAuth } from '@/lib/auth'
import { rpc, supabase, unwrap } from '@/lib/supabase'
import { useAction } from '@/lib/hooks'
import { Avatar, Button, Card, Dialog, EmptyState, Field, LoadingBlock, PageHeader, Select } from '@/components/ui'
import { fmtDate } from '@/lib/utils'

type Pos = { id: string; name: string; description: string | null; reports_to: string | null; sort_order: number; is_active: boolean; max_holders: number | null }
type Holder = { id: string; position_id: string; welfare_members: { full_name: string; avatar_url: string | null; email: string | null; contact_number: string | null; department: string | null } | null }

export default function OrgChart() {
  const { can, multiProperty, viewProperty, property } = useAuth()
  // each property has its own active term: show the chosen property's (or your own when "All properties" is selected)
  const termProp = viewProperty ?? property?.id ?? null
  const term = useQuery({ enabled: !!termProp, queryKey: ['active-term', termProp], queryFn: async () =>
    unwrap(await supabase.from('committee_terms').select('*').eq('status', 'active').eq('property_id', termProp!).maybeSingle()) })
  const positions = useQuery({ queryKey: ['positions'], queryFn: async () => unwrap(await supabase.from('welfare_positions').select('*').order('sort_order')) as Pos[] })
  const holders = useQuery({ enabled: !!term.data, queryKey: ['assignments', term.data?.id, 'chart'], queryFn: async () =>
    unwrap(await supabase.from('committee_assignments').select('id, position_id, is_active, welfare_members(full_name, avatar_url, email, contact_number, department)').eq('term_id', term.data!.id).eq('is_active', true)) as unknown as Holder[] })
  const [moving, setMoving] = useState<Pos | null>(null)
  const canArrange = can('committees', 'edit') && multiProperty // positions are shared by every property

  if (positions.isLoading || term.isLoading) return <LoadingBlock rows={6} />
  const active = (positions.data ?? []).filter((p) => p.is_active)
  const children = (id: string | null) => active.filter((p) => p.reports_to === id || (id === null && p.reports_to && !active.some((x) => x.id === p.reports_to)))

  function Node({ p }: { p: Pos }) {
    const hs = (holders.data ?? []).filter((h) => h.position_id === p.id)
    const kids = children(p.id)
    return (
      <li className="relative flex flex-col items-center px-2 pt-6 before:absolute before:left-0 before:right-0 before:top-0 before:border-t-2 before:border-brand-200 first:before:left-1/2 last:before:right-1/2 only:before:hidden">
        <span className="absolute top-0 h-6 border-l-2 border-brand-200" />
        <Card className="w-60 overflow-hidden">
          <div className="flex items-center justify-between bg-brand-900 px-3 py-1.5">
            <span className="text-xs font-semibold uppercase tracking-wide text-gold-300">{p.name}</span>
            {canArrange && <button onClick={() => setMoving(p)} className="rounded p-0.5 text-brand-300 hover:text-white cursor-pointer" aria-label={`Move ${p.name}`}><Move className="size-3.5" /></button>}
          </div>
          <div className="space-y-2 p-3">
            {!hs.length && <p className="text-sm text-stone-400">Vacant</p>}
            {hs.map((h) => (
              <div key={h.id} className="flex gap-2.5">
                <Avatar name={h.welfare_members?.full_name} url={h.welfare_members?.avatar_url} size={38} />
                <div className="min-w-0 text-xs">
                  <p className="truncate text-sm font-medium text-stone-900">{h.welfare_members?.full_name}</p>
                  {h.welfare_members?.department && <p className="truncate text-stone-500">{h.welfare_members.department}</p>}
                  {h.welfare_members?.email && <a href={`mailto:${h.welfare_members.email}`} className="flex items-center gap-1 truncate text-brand-700 hover:underline"><Mail className="size-3" />{h.welfare_members.email}</a>}
                  {h.welfare_members?.contact_number && <a href={`tel:${h.welfare_members.contact_number}`} className="flex items-center gap-1 text-stone-600"><Phone className="size-3" />{h.welfare_members.contact_number}</a>}
                </div>
              </div>
            ))}
          </div>
        </Card>
        {kids.length > 0 && (<><span className="h-6 border-l-2 border-brand-200" /><ul className="flex justify-center">{kids.map((k) => <Node key={k.id} p={k} />)}</ul></>)}
      </li>
    )
  }

  return (
    <div>
      <PageHeader title="Organisation chart" description={term.data ? `${term.data.name} · ${fmtDate(term.data.start_date)} – ${fmtDate(term.data.end_date)}` : 'No active committee term'}
        actions={can('committees') && <Button asChild variant="outline"><Link to="/admin/committees">Manage appointments</Link></Button>} />
      {!term.data && <EmptyState title="No active committee" description="Activate a committee term to show the current hierarchy." />}
      <div className="overflow-x-auto pb-6 scrollbar-thin">
        <ul className="mx-auto flex w-max justify-center [&>li]:before:hidden [&>li>span:first-child]:hidden">
          {children(null).map((p) => <Node key={p.id} p={p} />)}
        </ul>
      </div>
      {moving && <MoveDialog pos={moving} all={active} onClose={() => setMoving(null)} />}
    </div>
  )
}

function MoveDialog({ pos, all, onClose }: { pos: Pos; all: Pos[]; onClose: () => void }) {
  const [to, setTo] = useState(pos.reports_to ?? '')
  const save = useAction(() => rpc('upsert_position', { p_id: pos.id, p_name: pos.name, p_description: pos.description, p_reports_to: to || null,
    p_sort_order: pos.sort_order, p_max_holders: pos.max_holders, p_active: pos.is_active }), { success: 'Hierarchy updated', invalidate: [['positions']], onDone: onClose })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Move ${pos.name}`}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
      <Field label="Reports to"><Select value={to} onChange={(e) => setTo(e.target.value)}>
        <option value="">— Top of the hierarchy —</option>
        {all.filter((p) => p.id !== pos.id).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </Select></Field>
    </Dialog>
  )
}
