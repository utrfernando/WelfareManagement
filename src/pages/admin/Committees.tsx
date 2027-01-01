import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Archive, Download, Pencil, Play, Plus, UserMinus, UserPlus } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/lib/auth'
import { rpc, supabase, unwrap } from '@/lib/supabase'
import { useAction } from '@/lib/hooks'
import { exportExcel, exportPdf } from '@/lib/export'
import { Avatar, Badge, Button, Card, CardHeader, Dialog, Dropdown, EmptyState, Field, Input, LoadingBlock, Notice, PageHeader, Select, StatusBadge, Textarea, useConfirm } from '@/components/ui'
import { errMsg, fmtDate } from '@/lib/utils'
import { PropertyField } from '@/components/Property'

type Term = { id: string; name: string; start_date: string; end_date: string; status: string; notes: string | null; activated_at: string | null; archived_at: string | null
  property_id?: string; properties?: { name: string; kind: string } | null }
type Assignment = { id: string; term_id: string; position_id: string; member_id: string; start_date: string | null; end_date: string | null; is_active: boolean; notes: string | null
  welfare_members: { full_name: string; avatar_url: string | null; member_no: string; department: string | null } | null }
type Position = { id: string; name: string; sort_order: number; is_active: boolean; max_holders: number | null }

export default function Committees() {
  const { can, viewProperty, property, multiProperty } = useAuth()
  const confirm = useConfirm()
  const terms = useQuery({ queryKey: ['terms'], queryFn: async () => unwrap(await supabase.from('committee_terms').select('*, properties(name, kind)').order('start_date', { ascending: false })) as Term[] })
  const shown = (terms.data ?? []).filter((t) => !viewProperty || t.property_id === viewProperty)
  const otherProperty = (t: Term) => (multiProperty || t.property_id !== property?.id) ? t.properties?.name : null
  const positions = useQuery({ queryKey: ['positions'], queryFn: async () => unwrap(await supabase.from('welfare_positions').select('*').order('sort_order')) as Position[] })
  const [termId, setTermId] = useState<string | null>(null)
  useEffect(() => {
    if (termId && shown.some((t) => t.id === termId)) return
    const mine = shown.filter((t) => t.property_id === (viewProperty ?? property?.id))
    const pick = mine.find((t) => t.status === 'active') ?? shown.find((t) => t.status === 'active') ?? shown[0]
    setTermId(pick?.id ?? null)
  }, [shown, termId, viewProperty, property?.id])
  const term = shown.find((t) => t.id === termId) ?? null
  const assignments = useQuery({ enabled: !!termId, queryKey: ['assignments', termId], queryFn: async () =>
    unwrap(await supabase.from('committee_assignments').select('*, welfare_members(full_name, avatar_url, member_no, department)').eq('term_id', termId!)) as Assignment[] })
  const [editTerm, setEditTerm] = useState<Term | 'new' | null>(null)
  const [assignPos, setAssignPos] = useState<Position | null>(null)

  const activate = useAction((id: string) => rpc('activate_committee_term', { p_term: id }), { success: 'Committee activated', invalidate: [['terms']] })
  const archive = useAction((id: string) => rpc('archive_committee_term', { p_term: id }), { success: 'Committee archived', invalidate: [['terms']] })
  const remove = useAction((id: string) => rpc('remove_committee_member', { p_assignment: id }), { success: 'Appointment ended', invalidate: [['assignments', termId]] })
  const readOnly = !term || term.status === 'archived' || !can('committees', 'edit')

  async function exportHistory(kind: 'pdf' | 'xlsx') {
    try {
      const all = unwrap(await supabase.from('committee_assignments').select('*, welfare_members(full_name, member_no), committee_terms(name, start_date, end_date, status), welfare_positions(name, sort_order)')) as
        (Assignment & { committee_terms: Term; welfare_positions: Position })[]
      const rows = all.sort((a, b) => b.committee_terms.start_date.localeCompare(a.committee_terms.start_date) || a.welfare_positions.sort_order - b.welfare_positions.sort_order)
        .map((a) => ({ term: a.committee_terms.name, period: `${a.committee_terms.start_date} – ${a.committee_terms.end_date}`, position: a.welfare_positions.name,
          member: a.welfare_members?.full_name, member_no: a.welfare_members?.member_no, status: a.is_active ? 'Served' : 'Ended early' }))
      const columns = [{ header: 'Committee', key: 'term', width: 24 }, { header: 'Period', key: 'period', width: 24 }, { header: 'Position', key: 'position', width: 22 },
        { header: 'Member', key: 'member', width: 26 }, { header: 'Member ID', key: 'member_no' }, { header: 'Status', key: 'status' }]
      if (kind === 'pdf') await exportPdf({ module: 'committees', title: 'Committee history', sections: [{ columns, rows }] })
      else await exportExcel({ module: 'committees', title: 'Committee history', sections: [{ heading: 'History', columns, rows }] })
    } catch (e) { toast.error(errMsg(e)) }
  }

  return (
    <div>
      <PageHeader title="Annual committees" description="Committee terms, appointments and history. Position permissions only apply during an active term."
        actions={<>
          {can('committees', 'export') && <Dropdown trigger={<Button variant="outline"><Download />History</Button>} items={[
            { label: 'Export PDF', onSelect: () => exportHistory('pdf') }, { label: 'Export Excel', onSelect: () => exportHistory('xlsx') }]} />}
          {can('committees', 'create') && <Button onClick={() => setEditTerm('new')}><Plus />New committee term</Button>}
        </>} />
      <div className="grid gap-6 lg:grid-cols-[18rem_1fr]">
        <Card className="h-fit">
          <CardHeader title="Terms" />
          {terms.isLoading ? <LoadingBlock rows={3} /> : !shown.length ? <EmptyState title="No committee terms yet" description={viewProperty && terms.data?.length ? 'This property has none. To see the others, choose “All properties” or Head Office at the top.' : undefined} /> : (
            <ul className="p-2">
              {shown.map((t) => (
                <li key={t.id}><button onClick={() => setTermId(t.id)} className={`w-full rounded-lg px-3 py-2.5 text-left cursor-pointer ${t.id === termId ? 'bg-brand-50 ring-1 ring-brand-200' : 'hover:bg-stone-50'}`}>
                  <div className="flex items-center justify-between gap-2"><span className="font-medium text-sm">{t.name}</span><StatusBadge status={t.status} /></div>
                  <p className="text-xs text-stone-500">{fmtDate(t.start_date)} – {fmtDate(t.end_date)}</p>
                  {otherProperty(t) && <p className="text-xs font-medium text-brand-800">{otherProperty(t)}</p>}
                </button></li>
              ))}
            </ul>
          )}
        </Card>
        {term && (
          <Card>
            <CardHeader title={<span className="flex items-center gap-2">{term.name} <StatusBadge status={term.status} /></span>}
              description={`${fmtDate(term.start_date)} – ${fmtDate(term.end_date)}${term.status === 'active' && new Date(term.end_date) < new Date() ? ' · term has ended: position permissions no longer apply' : ''}`}
              action={<div className="flex flex-wrap gap-2">
                {term.status !== 'archived' && can('committees', 'edit') && <Button size="sm" variant="outline" onClick={() => setEditTerm(term)}><Pencil />Edit</Button>}
                {term.status === 'draft' && can('committees', 'approve') && <Button size="sm" onClick={async () => {
                  if (await confirm({ title: `Activate ${term.name}?`, description: 'The current active committee of this property will be archived. Its members lose position-based access; history is kept.', confirmLabel: 'Activate' })) activate.mutate(term.id)
                }}><Play />Activate</Button>}
                {term.status === 'active' && can('committees', 'approve') && <Button size="sm" variant="outline" onClick={async () => {
                  if (await confirm({ title: `Archive ${term.name}?`, description: 'Members of this committee will lose position-based permissions. Records are kept.', destructive: true, confirmLabel: 'Archive' })) archive.mutate(term.id)
                }}><Archive />Archive</Button>}
              </div>} />
            {term.status === 'archived' && <div className="p-4 pb-0"><Notice>This committee is archived and read-only. Its events and financial records remain intact.</Notice></div>}
            {assignments.isLoading || positions.isLoading ? <LoadingBlock /> : (
              <div className="divide-y divide-stone-100">
                {(positions.data ?? []).filter((p) => p.is_active || assignments.data?.some((a) => a.position_id === p.id)).map((p) => {
                  const holders = (assignments.data ?? []).filter((a) => a.position_id === p.id)
                  return (
                    <div key={p.id} className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center">
                      <div className="w-48 shrink-0 font-medium text-sm">{p.name}{p.max_holders && <span className="ml-1 text-xs text-stone-400">(max {p.max_holders})</span>}</div>
                      <div className="flex flex-1 flex-wrap gap-2">
                        {!holders.length && <span className="text-sm text-stone-400">Vacant</span>}
                        {holders.map((a) => (
                          <div key={a.id} className={`flex items-center gap-2 rounded-full border py-1 pl-1 pr-2 ${a.is_active ? 'border-stone-200' : 'border-dashed border-stone-300 opacity-60'}`}>
                            <Avatar name={a.welfare_members?.full_name} url={a.welfare_members?.avatar_url} size={26} />
                            <span className="text-sm">{a.welfare_members?.full_name}</span>
                            {!a.is_active && <Badge>ended</Badge>}
                            {(a.start_date || a.end_date) && <span className="text-xs text-stone-500">{fmtDate(a.start_date ?? term.start_date)}–{fmtDate(a.end_date ?? term.end_date)}</span>}
                            {!readOnly && a.is_active && <button className="rounded p-0.5 text-stone-400 hover:text-red-600 cursor-pointer" aria-label="End appointment" onClick={async () => {
                              if (await confirm({ title: `End ${a.welfare_members?.full_name}'s appointment?`, description: 'The record stays in the committee history.', destructive: true, confirmLabel: 'End appointment' })) remove.mutate(a.id)
                            }}><UserMinus className="size-3.5" /></button>}
                          </div>
                        ))}
                      </div>
                      {!readOnly && p.is_active && <Button size="sm" variant="ghost" onClick={() => setAssignPos(p)}><UserPlus />Assign</Button>}
                    </div>
                  )
                })}
              </div>
            )}
          </Card>
        )}
      </div>
      {editTerm && <TermDialog term={editTerm === 'new' ? null : editTerm} onClose={() => setEditTerm(null)} />}
      {assignPos && term && <AssignDialog term={term} position={assignPos} onClose={() => setAssignPos(null)} />}
    </div>
  )
}

function TermDialog({ term, onClose }: { term: Term | null; onClose: () => void }) {
  const y = new Date().getFullYear()
  const { defaultProperty } = useAuth()
  const [propertyId, setPropertyId] = useState(term?.property_id ?? defaultProperty ?? '')
  const save = useAction((f: Record<string, string>) => rpc('upsert_committee_term', { p_id: term?.id ?? null, p_name: f.name, p_start: f.start, p_end: f.end, p_notes: f.notes || null, p_property: propertyId || null }),
    { success: 'Saved', invalidate: [['terms']], onDone: onClose })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={term ? 'Edit committee term' : 'New committee term'}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button form="term-form" loading={save.isPending}>Save</Button></>}>
      <form id="term-form" className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>) }}>
        {!term && <PropertyField value={propertyId} onChange={setPropertyId} label="Committee of" />}
        <Field label="Name" required><Input name="name" defaultValue={term?.name ?? `Welfare Committee ${y}/${String(y + 1).slice(2)}`} required /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Start date" required><Input type="date" name="start" defaultValue={term?.start_date} required /></Field>
          <Field label="End date" required><Input type="date" name="end" defaultValue={term?.end_date} required /></Field>
        </div>
        <Field label="Notes"><Textarea name="notes" defaultValue={term?.notes ?? ''} /></Field>
        {!term && <Notice>New terms start as drafts. Assign members, then activate it to hand over.</Notice>}
      </form>
    </Dialog>
  )
}

function AssignDialog({ term, position, onClose }: { term: Term; position: Position; onClose: () => void }) {
  const members = useQuery({ queryKey: ['members-active'], queryFn: async () => unwrap(await supabase.from('welfare_members').select('id, full_name, member_no, department, property_id').eq('status', 'active').order('full_name')) })
  const { properties } = useAuth()
  const groupTerm = term.properties?.kind === 'group' || properties.find((p) => p.id === term.property_id)?.kind === 'group'
  const [q, setQ] = useState('')
  const save = useAction((f: Record<string, string>) => rpc('assign_committee_member', { p_term: term.id, p_position: position.id, p_member: f.member,
    p_start: f.start || null, p_end: f.end || null, p_notes: f.notes || null }), { success: 'Member assigned', invalidate: [['assignments', term.id]], onDone: onClose })
  const list = (members.data ?? []).filter((m) => (groupTerm || !term.property_id || m.property_id === term.property_id) && `${m.full_name} ${m.member_no} ${m.department ?? ''}`.toLowerCase().includes(q.toLowerCase()))
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Assign ${position.name}`} description={term.name}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button form="assign-form" loading={save.isPending}>Assign</Button></>}>
      <form id="assign-form" className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>) }}>
        <Input placeholder="Filter members…" value={q} onChange={(e) => setQ(e.target.value)} />
        <Field label="Member" required><Select name="member" required size={6} className="h-40">{list.map((m) => <option key={m.id} value={m.id}>{m.full_name} · {m.member_no}{m.department ? ` · ${m.department}` : ''}</option>)}</Select></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="From" hint="Blank = term start"><Input type="date" name="start" min={term.start_date} max={term.end_date} /></Field>
          <Field label="To" hint="Blank = term end"><Input type="date" name="end" min={term.start_date} max={term.end_date} /></Field>
        </div>
        <Field label="Notes"><Input name="notes" /></Field>
        <Notice>The member's login account (if linked under Users) receives this position's permissions only while the term is active and within these dates.</Notice>
      </form>
    </Dialog>
  )
}
