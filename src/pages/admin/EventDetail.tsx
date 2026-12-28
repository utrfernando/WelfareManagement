import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { CalendarDays, Download, MapPin, Medal, Pencil, Plus, Trophy, Users, Wallet } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/lib/auth'
import { rpc, supabase, unwrap } from '@/lib/supabase'
import { useAction, useOrgName } from '@/lib/hooks'
import { exportExcel, exportPdf } from '@/lib/export'
import { EVENT_PERMISSIONS } from '@/lib/permissions'
import { Badge, Button, Card, CardBody, CardHeader, DataTable, Dialog, Dropdown, EmptyState, Field, Input, LoadingBlock, PageHeader, Select, StatCard, StatusBadge, Tabs, TabsContent, TabsList, TabsTrigger, type Column } from '@/components/ui'
import { SimpleCrud } from '@/components/SimpleCrud'
import { EventPhotos, EventSignups } from '@/components/EventPublic'
import { WatermarkDesigner } from '@/components/WatermarkDesigner'
import { CertificatesButton, ParticipantTools, RaceTab, SportsSetupButton } from '@/components/SportsMeet'
import { isCompanyFunds, TransactionDetail, TransactionDialog, txnColumns, useTransactions, type Txn } from '@/components/finance'
import { GroupedBars } from '@/components/charts'
import { errMsg, fmtDate, fmtDateTime, fmtTimeRange, money, titleCase } from '@/lib/utils'
import { EventDialog, type EventRow } from './Events'
import { EVENT_BARS, type FinanceSummary } from './Dashboard'

type R = Record<string, unknown> & { id: string }
const txt = (k: string) => (r: R) => (r[k] as string) ?? '—'

export default function EventDetail() {
  const { id } = useParams()
  const auth = useAuth()
  const { canEvent, can, isSuperAdmin } = auth
  const q = useQuery({ queryKey: ['event', id], queryFn: async () => unwrap(await supabase.from('events').select('*, event_categories(name)').eq('id', id!).maybeSingle()) as EventRow | null })
  const [editing, setEditing] = useState(false)
  const ev = q.data
  const teams = useQuery({ enabled: !!ev, queryKey: ['teams', { event_id: id }, 'min'], queryFn: async () => unwrap(await supabase.from('teams').select('id,name').eq('event_id', id!).order('name')) })
  const parts = useQuery({ enabled: !!ev, queryKey: ['participants', { event_id: id }, 'min'], queryFn: async () => unwrap(await supabase.from('participants').select('id,full_name,team_id').eq('event_id', id!).order('full_name')) })
  const props = useQuery({ queryKey: ['properties', 'min'], queryFn: async () => unwrap(await supabase.from('properties').select('id,name').order('sort_order')) })
  if (q.isLoading) return <LoadingBlock rows={6} />
  if (!ev) return <EmptyState title="Event not found or no access" />
  const c = (p: Parameters<typeof canEvent>[1]) => canEvent(ev, p)
  const competitive = ev.kind !== 'general'
  const gameWord = ev.kind === 'sports' ? 'Sports' : ev.kind === 'awurudu' ? 'Traditional games' : 'Competitions'
  const teamOpts = (teams.data ?? []).map((t) => ({ value: t.id, label: t.name }))
  const partOpts = (parts.data ?? []).map((p) => ({ value: p.id, label: p.team_id ? `${p.full_name} · ${teamOpts.find((t) => t.value === p.team_id)?.label ?? ''}` : p.full_name }))
  const propOpts = (props.data ?? []).map((p) => ({ value: p.id, label: p.name }))
  const sponsorsVisible = can('sponsors') || c('manage_sponsors')

  return (
    <div>
      <PageHeader
        title={ev.name}
        description={<span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <StatusBadge status={ev.status} /><Badge tone="gold">{ev.event_categories?.name}</Badge>
          <span className="flex items-center gap-1"><CalendarDays className="size-3.5" />{fmtDate(ev.start_date)}{ev.end_date !== ev.start_date && ` – ${fmtDate(ev.end_date)}`}{ev.start_time && ` · ${fmtTimeRange(ev.start_time, ev.end_time)}`}</span>
          {ev.venue && <span className="flex items-center gap-1"><MapPin className="size-3.5" />{ev.venue}</span>}</span>}
        actions={c('manage') && <Button variant="outline" onClick={() => setEditing(true)}><Pencil />Edit event</Button>} />
      <Tabs defaultValue="overview">
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          {(c('view_finance') || c('record_income')) && <TabsTrigger value="income">Income</TabsTrigger>}
          {(c('view_finance') || c('submit_expenses')) && <TabsTrigger value="expenses">Expenses</TabsTrigger>}
          {sponsorsVisible && <TabsTrigger value="sponsors">Sponsors</TabsTrigger>}
          <TabsTrigger value="signups">Sign-ups</TabsTrigger>
          <TabsTrigger value="photos">Photos</TabsTrigger>
          <TabsTrigger value="watermark">Watermark</TabsTrigger>
          <TabsTrigger value="participants">Participants</TabsTrigger>
          {competitive && <TabsTrigger value="teams">{ev.kind === 'sports' ? 'Teams & houses' : 'Teams'}</TabsTrigger>}
          <TabsTrigger value="games">{gameWord}</TabsTrigger>
          {competitive && <TabsTrigger value="points">Points table</TabsTrigger>}
          <TabsTrigger value="activities">Activities</TabsTrigger>
          <TabsTrigger value="officials">Coordinators & judges</TabsTrigger>
          <TabsTrigger value="awards">Awards</TabsTrigger>
          <TabsTrigger value="budget">Budget</TabsTrigger>
          {c('view_finance') && <TabsTrigger value="reports">Reports</TabsTrigger>}
          {isSuperAdmin && <TabsTrigger value="access">Access</TabsTrigger>}
        </TabsList>

        <TabsContent value="overview"><Overview ev={ev} /></TabsContent>
        <TabsContent value="income"><EventTxns ev={ev} kind="income" /></TabsContent>
        <TabsContent value="expenses"><EventTxns ev={ev} kind="expense" /></TabsContent>
        <TabsContent value="sponsors">
          <SimpleCrud table="sponsors" title="Sponsor" filter={{ event_id: ev.id }} canEdit={c('manage_sponsors')} search={(r) => `${r.name} ${r.contact_person ?? ''}`}
            fields={[{ name: 'name', label: 'Sponsor name', required: true }, { name: 'contact_person', label: 'Contact person' }, { name: 'email', label: 'Email', type: 'email' },
              { name: 'phone', label: 'Phone' }, { name: 'package', label: 'Sponsorship package', hint: 'e.g. Gold, Silver, Prize sponsor' },
              { name: 'pledged_amount', label: 'Contribution amount (Rs.)', type: 'number', default: 0 }, { name: 'contribution_date', label: 'Contribution date', type: 'date' },
              { name: 'notes', label: 'Notes', type: 'textarea' }]}
            columns={[{ key: 'n', header: 'Sponsor', cell: (r) => <div><p className="font-medium">{r.name as string}</p><p className="text-xs text-stone-500">{[r.contact_person, r.phone, r.email].filter(Boolean).join(' · ')}</p></div> },
              { key: 'p', header: 'Package', cell: txt('package') },
              { key: 'a', header: 'Contribution', className: 'text-right', sortValue: (r) => Number(r.pledged_amount), cell: (r) => <span className="num">{money(r.pledged_amount as number)}</span> },
              { key: 'd', header: 'Date', cell: (r) => fmtDate(r.contribution_date as string) }]}
            emptyText="No sponsors yet. Record cash received from sponsors as Income → Sponsorship." />
        </TabsContent>
        <TabsContent value="signups"><EventSignups ev={ev} canManage={c('manage')} /></TabsContent>
        <TabsContent value="photos"><EventPhotos ev={ev} canManage={c('manage')} /></TabsContent>
        <TabsContent value="watermark"><WatermarkDesigner key={ev.id} ev={ev} canManage={c('manage')} /></TabsContent>
        <TabsContent value="participants">
          <SimpleCrud table="participants" title="Participant" filter={{ event_id: ev.id }} canEdit={c('manage_participants')} order="full_name"
            search={(r) => `${r.full_name} ${r.employee_no ?? ''} ${r.email ?? ''} ${r.contact_number ?? ''}`}
            toolbar={competitive && c('manage_participants') && <ParticipantTools ev={ev} />}
            fields={[{ name: 'full_name', label: 'Participant name', required: true },
              ...(competitive ? [{ name: 'employee_no', label: 'Employee number' }, { name: 'gender', label: 'Gender', type: 'select' as const, options: [{ value: 'male', label: 'Male' }, { value: 'female', label: 'Female' }] },
                { name: 'property_id', label: 'Property', type: 'select' as const, options: propOpts }] : []),
              { name: 'contact_number', label: 'Contact number' }, { name: 'email', label: 'Email', type: 'email' },
              { name: 'registration_date', label: 'Registration date', type: 'date', default: new Date().toISOString().slice(0, 10) },
              ...(competitive ? [{ name: 'team_id', label: 'Team / house', type: 'select' as const, options: teamOpts }] : []),
              { name: 'payment_status', label: 'Payment status', type: 'select', required: true, default: 'not_required', options: ['not_required', 'unpaid', 'paid', 'waived'].map((v) => ({ value: v, label: titleCase(v) })) },
              { name: 'participation_status', label: 'Participation status', type: 'select', required: true, default: 'registered', options: ['registered', 'confirmed', 'participated', 'withdrawn'].map((v) => ({ value: v, label: titleCase(v) })) },
              { name: 'notes', label: 'Notes', type: 'textarea' }]}
            columns={[{ key: 'n', header: 'Name', sortValue: (r) => r.full_name as string, cell: (r) => <div><p className="font-medium">{r.full_name as string}</p><p className="text-xs text-stone-500">{[r.employee_no, propOpts.find((p) => p.value === r.property_id)?.label, r.contact_number, r.email].filter(Boolean).join(' · ')}</p></div> },
              ...(competitive ? [{ key: 't', header: 'Team', cell: (r: R) => teamOpts.find((t) => t.value === r.team_id)?.label ?? '—' }] : []),
              { key: 'rd', header: 'Registered', cell: (r) => fmtDate(r.registration_date as string), hideOnMobile: true },
              { key: 'ps', header: 'Payment', cell: (r) => <StatusBadge status={r.payment_status as string} /> },
              { key: 'st', header: 'Status', cell: (r) => <StatusBadge status={r.participation_status as string} /> }]} />
        </TabsContent>
        <TabsContent value="teams">
          <SimpleCrud table="teams" title={ev.kind === 'sports' ? 'House' : 'Team'} filter={{ event_id: ev.id }} canEdit={c('manage')} order="name"
            toolbar={ev.kind === 'sports' && c('manage') && <SportsSetupButton ev={ev} />}
            fields={[{ name: 'name', label: 'Name', required: true }, { name: 'kind', label: 'Type', type: 'select', required: true, default: ev.kind === 'sports' ? 'house' : 'team', options: [{ value: 'team', label: 'Team' }, { value: 'house', label: 'House' }] },
              { name: 'colour', label: 'Colour', hint: 'e.g. #1d5637 or Green' }, { name: 'captain_name', label: 'Captain' },
              ...(ev.kind === 'sports' ? [{ name: 'vice_captain_name', label: 'Vice-captain' }, { name: 'sports_captain_name', label: 'Sports captain' }, { name: 'communication_name', label: 'Communication director' }] : []), { name: 'notes', label: 'Notes', type: 'textarea' }]}
            columns={[{ key: 'n', header: 'Team', cell: (r) => <span className="flex items-center gap-2">{r.colour ? <span className="size-3 rounded-full" style={{ background: r.colour as string }} /> : null}<b>{r.name as string}</b></span> },
              { key: 'k', header: 'Type', cell: (r) => titleCase(r.kind as string) }, { key: 'c', header: 'Captain', cell: txt('captain_name') },
              ...(ev.kind === 'sports' ? [{ key: 'v', header: 'Vice-captain', cell: txt('vice_captain_name'), hideOnMobile: true }, { key: 'sc', header: 'Sports captain', cell: txt('sports_captain_name'), hideOnMobile: true }, { key: 'cd', header: 'Communication director', cell: txt('communication_name'), hideOnMobile: true }] : [])]} />
        </TabsContent>
        <TabsContent value="games"><Games ev={ev} canManage={c('manage')} teamOpts={teamOpts} partOpts={partOpts} /></TabsContent>
        <TabsContent value="points"><PointsTable eventId={ev.id} /></TabsContent>
        <TabsContent value="activities">
          <SimpleCrud table="event_activities" title="Activity" filter={{ event_id: ev.id }} canEdit={c('manage')} order="starts_at"
            fields={[{ name: 'name', label: 'Activity name', required: true }, { name: 'coordinator', label: 'Activity coordinator' }, { name: 'starts_at', label: 'Date and time', type: 'datetime-local' },
              { name: 'budget', label: 'Budget (Rs.)', type: 'number', default: 0 },
              { name: 'status', label: 'Status', type: 'select', required: true, default: 'planned', options: ['planned', 'in_progress', 'completed', 'cancelled'].map((v) => ({ value: v, label: titleCase(v) })) },
              { name: 'description', label: 'Description', type: 'textarea' }]}
            columns={[{ key: 'n', header: 'Activity', cell: (r) => <div><p className="font-medium">{r.name as string}</p><p className="max-w-md truncate text-xs text-stone-500">{r.description as string}</p></div> },
              { key: 'c', header: 'Coordinator', cell: txt('coordinator') }, { key: 'd', header: 'When', cell: (r) => fmtDateTime(r.starts_at as string) },
              { key: 'b', header: 'Budget', className: 'text-right', cell: (r) => <span className="num">{money(r.budget as number)}</span> }, { key: 's', header: 'Status', cell: (r) => <StatusBadge status={r.status as string} /> }]} />
        </TabsContent>
        <TabsContent value="officials">
          <SimpleCrud table="event_officials" title="Official" filter={{ event_id: ev.id }} canEdit={c('manage')}
            fields={[{ name: 'name', label: 'Name', required: true }, { name: 'role', label: 'Role', type: 'select', required: true, default: 'coordinator', options: ['coordinator', 'judge', 'referee', 'volunteer'].map((v) => ({ value: v, label: titleCase(v) })) },
              { name: 'contact', label: 'Contact' }]}
            columns={[{ key: 'n', header: 'Name', cell: (r) => <b>{r.name as string}</b> }, { key: 'r', header: 'Role', cell: (r) => <Badge>{r.role as string}</Badge> }, { key: 'c', header: 'Contact', cell: txt('contact') }]} />
        </TabsContent>
        <TabsContent value="awards">
          <SimpleCrud table="awards" title="Award" filter={{ event_id: ev.id }} canEdit={c('manage')} toolbar={<CertificatesButton ev={ev} />}
            fields={[{ name: 'title', label: 'Award / certificate', required: true }, { name: 'recipient_name', label: 'Recipient', required: true },
              ...(competitive ? [{ name: 'recipient_team_id', label: 'Team', type: 'select' as const, options: teamOpts }] : []),
              { name: 'prize', label: 'Prize' }, { name: 'value', label: 'Prize value (Rs.)', type: 'number', default: 0 },
              { name: 'certificate_no', label: 'Certificate no.' }, { name: 'awarded_on', label: 'Awarded on', type: 'date' }]}
            columns={[{ key: 't', header: 'Award', cell: (r) => <b>{r.title as string}</b> }, { key: 'r', header: 'Recipient', cell: txt('recipient_name') },
              { key: 'p', header: 'Prize', cell: txt('prize') }, { key: 'v', header: 'Value', className: 'text-right', cell: (r) => <span className="num">{money(r.value as number)}</span> },
              { key: 'c', header: 'Certificate', cell: txt('certificate_no') }]} />
        </TabsContent>
        <TabsContent value="budget">
          <SimpleCrud table="event_budget_lines" title="Budget line" filter={{ event_id: ev.id }} canEdit={c('manage')}
            fields={[{ name: 'category', label: 'Category', required: true }, { name: 'amount', label: 'Amount (Rs.)', type: 'number', required: true }, { name: 'description', label: 'Description', type: 'textarea' }]}
            columns={[{ key: 'c', header: 'Category', cell: (r) => <b>{r.category as string}</b> }, { key: 'd', header: 'Description', cell: txt('description') },
              { key: 'a', header: 'Amount', className: 'text-right', cell: (r) => <span className="num">{money(r.amount as number)}</span> }]}
            toolbar={<span className="text-sm text-stone-500">Allocated budget: <b className="num">{money(ev.allocated_budget)}</b></span>}
            emptyText="Budget lines are a planning template and are copied when the event is duplicated." />
        </TabsContent>
        <TabsContent value="reports"><EventReports ev={ev} /></TabsContent>
        <TabsContent value="access"><EventAccessList eventId={ev.id} /></TabsContent>
      </Tabs>
      {editing && <EventDialog ev={ev} onClose={() => setEditing(false)} />}
    </div>
  )
}

function Overview({ ev }: { ev: EventRow }) {
  const { canEvent } = useAuth()
  const canFin = canEvent(ev, 'view_finance')
  const s = useQuery({ enabled: canFin, queryKey: ['event-summary', ev.id], queryFn: () => rpc<FinanceSummary>('finance_summary', { p_from: '2000-01-01', p_to: '2100-12-31', p_event: ev.id }) })
  const recent = useQuery({ queryKey: ['event-activity', ev.id], queryFn: async () =>
    unwrap(await supabase.from('event_activities').select('id,name,starts_at,status').eq('event_id', ev.id).order('starts_at', { ascending: true, nullsFirst: false }).limit(6)) })
  const counts = useQuery({ queryKey: ['event-counts', ev.id], queryFn: async () => {
    const [p, sp] = await Promise.all([
      supabase.from('participants').select('id', { count: 'exact', head: true }).eq('event_id', ev.id).neq('participation_status', 'withdrawn'),
      supabase.from('sponsors').select('id', { count: 'exact', head: true }).eq('event_id', ev.id)])
    return { participants: p.count ?? 0, sponsors: sp.count ?? 0 }
  } })
  const d = s.data
  return (
    <div className="space-y-4">
      {canFin && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          <StatCard label="Welfare income" value={d ? money(d.total_income) : '…'} icon={Wallet} hint={d && Number(d.merchandise.net_sales) > 0 ? `incl. ${money(d.merchandise.net_sales)} event merchandise` : 'Approved, excluding company funds'} />
          <StatCard label="Company funds" value={d ? money(d.company_funding ?? 0) : '…'} icon={Wallet} tone="blue" hint="Paid by the company; not income" />
          <StatCard label="Total expenses" value={d ? money(d.total_expenses) : '…'} icon={Wallet} tone="red"
            hint={d ? (d.welfare_cost != null && Number(d.company_funding) > 0 ? `${money(d.welfare_cost)} cost to welfare` : `${money(d.pending_expenses.amount)} pending approval`) : ''} />
          <StatCard label="Remaining budget" value={d ? money(d.remaining_budget) : '…'} icon={Wallet} tone={d && Number(d.remaining_budget) < 0 ? 'red' : 'gold'}
            hint={d?.budget_used_pct != null ? `${d.budget_used_pct}% of ${money(d.budget)} used` : `Budget ${money(ev.allocated_budget)}`} />
          <StatCard label={d && d.net_result >= 0 ? 'Surplus' : 'Deficit'} value={d ? money(d.net_result) : '…'} icon={Wallet} tone={d && d.net_result < 0 ? 'red' : 'green'} />
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <StatCard label="Participants" value={counts.data?.participants ?? '…'} icon={Users} tone="blue" />
        <StatCard label="Sponsors" value={counts.data?.sponsors ?? '…'} icon={Medal} tone="gold" hint={d ? `${money(d.sponsor_pledged)} pledged` : undefined} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card><CardHeader title="About" /><CardBody className="space-y-3 text-sm">
          {ev.banner_url && <img src={ev.banner_url} alt="" className="max-h-48 w-full rounded-lg object-cover" />}
          <p className="whitespace-pre-line text-stone-700">{ev.description || 'No description.'}</p>
          <p className="text-stone-500">Expected income: <b className="num">{money(ev.expected_income)}</b></p>
        </CardBody></Card>
        <Card><CardHeader title="Activities" />
          {!recent.data?.length ? <EmptyState title="No activities planned" /> : (
            <ul className="divide-y divide-stone-100">{recent.data.map((a) => (
              <li key={a.id} className="flex items-center justify-between px-5 py-2.5 text-sm"><span>{a.name}</span><span className="flex items-center gap-2 text-xs text-stone-500">{fmtDateTime(a.starts_at)}<StatusBadge status={a.status} /></span></li>))}</ul>)}
        </Card>
      </div>
    </div>
  )
}

function EventTxns({ ev, kind }: { ev: EventRow; kind: 'income' | 'expense' }) {
  const { canEvent } = useAuth()
  const q = useTransactions({ eventId: ev.id, kind })
  const [adding, setAdding] = useState(false)
  const [open, setOpen] = useState<Txn | null>(null)
  const canAdd = canEvent(ev, kind === 'income' ? 'record_income' : 'submit_expenses')
  return (
    <Card>
      <DataTable rows={q.data} columns={txnColumns()} loading={q.isLoading} error={q.error} rowKey={(t) => t.id} onRowClick={setOpen}
        search={(t) => `${t.txn_no} ${t.description} ${t.transaction_categories?.name} ${t.vendor ?? ''}`}
        toolbar={canAdd && <Button size="sm" onClick={() => setAdding(true)}><Plus />{kind === 'income' ? 'Add income' : 'Add expense'}</Button>}
        empty={<EmptyState title={`No ${kind} recorded for this event`} />} />
      {adding && <TransactionDialog kind={kind} eventId={ev.id} onClose={() => setAdding(false)} />}
      {open && <TransactionDetail txn={open} onClose={() => setOpen(null)} />}
    </Card>
  )
}

type Game = { id: string; name: string; kind: string; category: string | null; format: string; scheduled_at: string | null; venue: string | null; status: string; prize_details: string | null
  points_first: number; points_second: number; points_third: number; description: string | null; rules: string | null; max_entries: number | null }
function Games({ ev, canManage, teamOpts, partOpts }: { ev: EventRow; canManage: boolean; teamOpts: { value: string; label: string }[]; partOpts: { value: string; label: string }[] }) {
  const [open, setOpen] = useState<Game | null>(null)
  const isSports = ev.kind === 'sports'
  return (
    <>
      <SimpleCrud table="event_games" title={isSports ? 'Sport' : 'Game'} filter={{ event_id: ev.id }} fixed={{ kind: isSports ? 'sport' : 'game' }} canEdit={canManage} order="sort_order"
        search={(r) => `${r.name} ${r.category ?? ''}`}
        rowActions={(r) => [{ label: <><Trophy />Entries, fixtures & results</>, onSelect: () => setOpen(r as unknown as Game) }]}
        fields={[{ name: 'name', label: 'Name', required: true }, { name: 'category', label: 'Category', hint: isSports ? 'e.g. Athletics, Team sports, Indoor' : 'e.g. Traditional, Races, Fun' },
          { name: 'format', label: 'Format', type: 'select', required: true, default: 'individual', options: [{ value: 'individual', label: 'Individual' }, { value: 'team', label: 'Team' }] },
          { name: 'status', label: 'Status', type: 'select', required: true, default: 'planned', options: ['planned', 'open', 'in_progress', 'completed', 'cancelled'].map((v) => ({ value: v, label: titleCase(v) })) },
          { name: 'scheduled_at', label: 'Scheduled', type: 'datetime-local' }, { name: 'venue', label: 'Venue' }, { name: 'max_entries', label: 'Max entries', type: 'number', step: '1' },
          { name: 'prize_details', label: 'Prizes' }, { name: 'points_first', label: 'Points: 1st', type: 'number', default: 5 }, { name: 'points_second', label: 'Points: 2nd', type: 'number', default: 3 },
          { name: 'points_third', label: 'Points: 3rd', type: 'number', default: 1 },
          { name: 'points_participation', label: 'Points: taking part', type: 'number', default: 0, required: true, hint: 'Once per house, when the event has results' },
          { name: 'gender', label: 'Open to', type: 'select', options: [{ value: 'male', label: 'Men only' }, { value: 'female', label: 'Women only' }], hint: 'Leave empty for everyone' },
          { name: 'entries_per_house', label: 'People per house', type: 'number', step: '1', hint: 'For individual events' },
          { name: 'counts_to_limit', label: "Counts towards each person's individual event limit", type: 'checkbox' }, { name: 'description', label: 'Description', type: 'textarea' }, { name: 'rules', label: 'Rules', type: 'textarea' }]}
        columns={[{ key: 'n', header: 'Name', cell: (r) => <button className="text-left font-medium text-brand-800 hover:underline cursor-pointer" onClick={() => setOpen(r as unknown as Game)}>{r.name as string}</button> },
          { key: 'c', header: 'Category', cell: txt('category') }, { key: 'f', header: 'Format', cell: (r) => titleCase(r.format as string) },
          { key: 'w', header: 'When', cell: (r) => fmtDateTime(r.scheduled_at as string), hideOnMobile: true }, { key: 's', header: 'Status', cell: (r) => <StatusBadge status={r.status as string} /> }]} />
      {open && <GameDialog game={open} ev={ev} canManage={canManage} teamOpts={teamOpts} partOpts={partOpts} onClose={() => setOpen(null)} />}
    </>
  )
}

function GameDialog({ game, ev, canManage, teamOpts, partOpts, onClose }: { game: Game; ev: EventRow; canManage: boolean; teamOpts: { value: string; label: string }[]; partOpts: { value: string; label: string }[]; onClose: () => void }) {
  const { canEvent } = useAuth()
  const team = game.format === 'team'
  const name = (r: R, t: string, p: string) => (team ? teamOpts.find((x) => x.value === r[t]) : partOpts.find((x) => x.value === r[p]))?.label ?? '—'
  const [placing, setPlacing] = useState(false)
  // Only people or teams entered in this game can be placed, once there are entries
  const entered = useQuery({ queryKey: ['competition_entries', { game_id: game.id }, 'min'], queryFn: async () =>
    unwrap(await supabase.from('competition_entries').select('team_id,participant_id').eq('game_id', game.id).eq('status', 'registered')) })
  const all = team ? teamOpts : partOpts
  const inGame = new Set((entered.data ?? []).map((e) => (team ? e.team_id : e.participant_id)))
  const whoOpts = inGame.size ? all.filter((o) => inGame.has(o.value)) : all
  const record = useAction((f: Record<string, string>) => rpc('record_result', { p_game: game.id, p_place: Number(f.place), p_team: team ? f.who : null, p_participant: team ? null : f.who,
    p_score: f.score || null, p_prize: f.prize || null, p_remarks: null }), { success: 'Result recorded', invalidate: [['competition_results', { game_id: game.id }], ['points', ev.id]], onDone: () => setPlacing(false) })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={game.name} description={`${titleCase(game.format)} · ${game.category ?? ''} · 1st ${game.points_first} / 2nd ${game.points_second} / 3rd ${game.points_third} pts`} wide>
      <Tabs defaultValue="entries">
        <TabsList><TabsTrigger value="entries">Entries</TabsTrigger>{ev.kind === 'sports' && <><TabsTrigger value="race">Heats & final</TabsTrigger><TabsTrigger value="fixtures">Fixtures</TabsTrigger></>}<TabsTrigger value="results">Results & winners</TabsTrigger></TabsList>
        <TabsContent value="entries">
          <SimpleCrud table="competition_entries" title="Entry" filter={{ game_id: game.id }} canEdit={canEvent(ev, 'manage_participants')}
            fields={[{ name: team ? 'team_id' : 'participant_id', label: team ? 'Team' : 'Participant', type: 'select', required: true, options: team ? teamOpts : partOpts },
              ...(team ? [{ name: 'squad', label: 'Team members', type: 'textarea' as const, hint: 'Names of the runners or pullers' }] : []),
              { name: 'status', label: 'Status', type: 'select', required: true, default: 'registered', options: ['registered', 'withdrawn', 'disqualified'].map((v) => ({ value: v, label: titleCase(v) })) }]}
            columns={[{ key: 'w', header: team ? 'Team' : 'Participant', cell: (r) => <div>{name(r, 'team_id', 'participant_id')}{r.squad ? <p className="text-xs whitespace-pre-line text-stone-500">{r.squad as string}</p> : null}</div> }, { key: 's', header: 'Status', cell: (r) => <StatusBadge status={r.status as string} /> }]}
            emptyText={team ? 'Add teams under the Teams tab first.' : 'Register participants under the Participants tab first.'} />
        </TabsContent>
        <TabsContent value="race"><RaceTab gameId={game.id} eventId={ev.id} canManage={canManage} nameOf={(e) => name(e as unknown as R, 'team_id', 'participant_id')} /></TabsContent>
        <TabsContent value="fixtures">
          <SimpleCrud table="matches" title="Match" filter={{ game_id: game.id }} canEdit={canManage} order="scheduled_at"
            fields={[{ name: 'round', label: 'Round', hint: 'e.g. Heat 1, Semi-final, Final' },
              { name: team ? 'team_a_id' : 'participant_a_id', label: 'Side A', type: 'select', options: team ? teamOpts : partOpts },
              { name: team ? 'team_b_id' : 'participant_b_id', label: 'Side B', type: 'select', options: team ? teamOpts : partOpts },
              { name: 'scheduled_at', label: 'Date & time', type: 'datetime-local' }, { name: 'venue', label: 'Venue' },
              { name: 'status', label: 'Status', type: 'select', required: true, default: 'scheduled', options: ['scheduled', 'live', 'completed', 'postponed', 'cancelled'].map((v) => ({ value: v, label: titleCase(v) })) },
              { name: 'score_a', label: 'Score A' }, { name: 'score_b', label: 'Score B' },
              { name: team ? 'winner_team_id' : 'winner_participant_id', label: 'Winner', type: 'select', options: team ? teamOpts : partOpts }]}
            columns={[{ key: 'r', header: 'Round', cell: txt('round') },
              { key: 'm', header: 'Match', cell: (r) => <span>{name(r, 'team_a_id', 'participant_a_id')} <span className="text-stone-400">vs</span> {name(r, 'team_b_id', 'participant_b_id')}</span> },
              { key: 's', header: 'Score', cell: (r) => r.score_a || r.score_b ? `${r.score_a ?? '-'} : ${r.score_b ?? '-'}` : '—' },
              { key: 'w', header: 'Winner', cell: (r) => name(r, 'winner_team_id', 'winner_participant_id') },
              { key: 'd', header: 'When', cell: (r) => fmtDateTime(r.scheduled_at as string) }, { key: 'st', header: 'Status', cell: (r) => <StatusBadge status={r.status as string} /> }]} />
        </TabsContent>
        <TabsContent value="results">
          <SimpleCrud table="competition_results" title="Result" filter={{ game_id: game.id }} canEdit={canManage} allowAdd={false} order="place"
            toolbar={canManage && <Button size="sm" onClick={() => setPlacing(true)}><Medal />Record placing</Button>}
            fields={[{ name: 'place', label: 'Place', type: 'number', step: '1', required: true }, { name: 'points', label: 'Points', type: 'number' }, { name: 'score', label: 'Score / time' }, { name: 'prize', label: 'Prize' }]}
            columns={[{ key: 'p', header: 'Place', sortValue: (r) => r.place as number, cell: (r) => <Badge tone={r.place === 1 ? 'gold' : r.place === 2 ? 'neutral' : 'amber'}>#{r.place as number}</Badge> },
              { key: 'w', header: team ? 'Team' : 'Winner', cell: (r) => name(r, 'team_id', 'participant_id') }, { key: 's', header: 'Score', cell: txt('score') },
              { key: 'pt', header: 'Points', cell: (r) => String(r.points) }, { key: 'pz', header: 'Prize', cell: txt('prize') }]} />
          {placing && (
            <Dialog open onOpenChange={(o) => !o && setPlacing(false)} title="Record placing" footer={<><Button variant="outline" onClick={() => setPlacing(false)}>Cancel</Button><Button form="place-form" loading={record.isPending}>Save</Button></>}>
              <form id="place-form" className="space-y-3" onSubmit={(e) => { e.preventDefault(); record.mutate(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>) }}>
                <Field label="Place" required><Select name="place">{[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}</Select></Field>
                <Field label={team ? 'Team' : 'Participant'} required><Select name="who" required>{whoOpts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select></Field>
                <Field label="Score / time"><Input name="score" /></Field>
                <Field label="Prize"><Input name="prize" defaultValue={game.prize_details ?? ''} /></Field>
              </form>
            </Dialog>
          )}
        </TabsContent>
      </Tabs>
    </Dialog>
  )
}

function PointsTable({ eventId }: { eventId: string }) {
  const q = useQuery({ queryKey: ['points', eventId], queryFn: async () => unwrap(await supabase.from('event_points_table').select('*').eq('event_id', eventId).order('points', { ascending: false })) })
  type P = NonNullable<typeof q.data>[number]
  const cols: Column<P>[] = [
    { key: 'r', header: '#', cell: (p) => <b>{(q.data ?? []).indexOf(p) + 1}</b> },
    { key: 't', header: 'Team / house', cell: (p) => <span className="flex items-center gap-2">{p.colour && <span className="size-3 rounded-full" style={{ background: p.colour }} />}<b>{p.team_name}</b></span> },
    { key: 'g', header: '1st', cell: (p) => p.golds }, { key: 's', header: '2nd', cell: (p) => p.silvers }, { key: 'b', header: '3rd', cell: (p) => p.bronzes },
    { key: 'tp', header: 'Taking part', cell: (p) => p.participation },
    { key: 'p', header: 'Points', className: 'text-right', cell: (p) => <span className="num text-base font-semibold">{p.points}</span> },
  ]
  return <Card><CardHeader title="Points table" description="Team results, wins by each member, and points for taking part" /><DataTable rows={q.data} columns={cols} loading={q.isLoading} rowKey={(p) => p.team_id} empty={<EmptyState icon={Trophy} title="No team results yet" />} /></Card>
}

function EventReports({ ev }: { ev: EventRow }) {
  const { can } = useAuth()
  const org = useOrgName()
  const s = useQuery({ queryKey: ['event-summary', ev.id], queryFn: () => rpc<FinanceSummary>('finance_summary', { p_from: '2000-01-01', p_to: '2100-12-31', p_event: ev.id }) })
  const txns = useTransactions({ eventId: ev.id })
  const d = s.data
  async function run(kind: 'pdf' | 'xlsx', report: string) {
    try {
      const approved = (txns.data ?? []).filter((t) => t.status === 'approved')
      const txCols = [{ header: 'Txn', key: 'txn_no' }, { header: 'Date', key: 'date' }, { header: 'Category', key: 'cat', width: 22 }, { header: 'Description', key: 'description', width: 34 }, { header: 'Amount', key: 'amount', money: true }]
      const mapTx = (t: Txn) => ({ ...t, cat: t.transaction_categories?.name })
      const summary: [string, string][] = d ? [['Allocated budget', money(d.budget)], ['Expected income', money(d.expected_income)], ['Welfare income (approved)', money(d.total_income)],
        ['  of which event merchandise (net)', money(d.merchandise.net_sales)], ['Company funds (not income)', money(d.company_funding ?? 0)], ['Total expenses (approved)', money(d.total_expenses)], ['Cost to welfare after company funds', money(d.welfare_cost ?? d.total_expenses)], ['Remaining budget', money(d.remaining_budget)],
        ['Budget utilisation', d.budget_used_pct != null ? `${d.budget_used_pct}%` : 'n/a'], ['Surplus / (deficit)', money(d.net_result)], ['Pending expenses', money(d.pending_expenses.amount)]] : []
      let sections
      if (report === 'statement') sections = [{ heading: 'Welfare income', columns: txCols, rows: approved.filter((t) => t.kind === 'income' && !isCompanyFunds(t)).map(mapTx) },
        { heading: 'Company funds (not income)', columns: txCols, rows: approved.filter(isCompanyFunds).map(mapTx) }, { heading: 'Expenses', columns: txCols, rows: approved.filter((t) => t.kind === 'expense').map(mapTx) }]
      else if (report === 'income') sections = [{ heading: 'Income', columns: txCols, rows: (txns.data ?? []).filter((t) => t.kind === 'income').map((t) => ({ ...mapTx(t), description: `${t.description} [${t.status}]` })) }]
      else if (report === 'expense') sections = [{ heading: 'Expenses', columns: [...txCols, { header: 'Vendor', key: 'vendor' }, { header: 'Status', key: 'status' }], rows: (txns.data ?? []).filter((t) => t.kind === 'expense').map(mapTx) }]
      else if (report === 'sponsors') {
        const rows = unwrap(await supabase.from('sponsors').select('*').eq('event_id', ev.id))
        sections = [{ heading: 'Sponsors', columns: [{ header: 'Sponsor', key: 'name', width: 26 }, { header: 'Contact', key: 'contact_person' }, { header: 'Package', key: 'package' }, { header: 'Date', key: 'contribution_date' }, { header: 'Amount', key: 'pledged_amount', money: true }], rows }]
      } else {
        const rows = unwrap(await supabase.from('participants').select('*').eq('event_id', ev.id).order('full_name'))
        sections = [{ heading: 'Participants', columns: [{ header: 'Name', key: 'full_name', width: 26 }, { header: 'Contact', key: 'contact_number' }, { header: 'Email', key: 'email', width: 26 }, { header: 'Registered', key: 'registration_date' }, { header: 'Payment', key: 'payment_status' }, { header: 'Status', key: 'participation_status' }], rows }]
      }
      const title = `${ev.name}: ${({ statement: 'Financial statement', income: 'Income report', expense: 'Expense report', sponsors: 'Sponsor report', participants: 'Participant report' } as Record<string, string>)[report]}`
      if (kind === 'pdf') await exportPdf({ module: 'reports', title, orgName: org, subtitle: `${fmtDate(ev.start_date)} – ${fmtDate(ev.end_date)}`, summary: report === 'statement' ? summary : undefined, sections })
      else await exportExcel({ module: 'reports', title, summary: report === 'statement' ? summary : undefined, sections })
    } catch (e) { toast.error(errMsg(e)) }
  }
  const reports = [['statement', 'Profit / loss statement & budget utilisation'], ['income', 'Event income report'], ['expense', 'Event expense report'], ['sponsors', 'Sponsor report'], ['participants', 'Participant report']]
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card><CardHeader title="Budget vs actual" />
        <CardBody>{d && <GroupedBars height={240} data={[{ label: ev.name, budget: Number(d.budget), company: Number(d.company_funding ?? 0), expenses: Number(d.total_expenses), income: Number(d.total_income) }]}
          bars={EVENT_BARS} />}</CardBody></Card>
      <Card><CardHeader title="Download reports" description={can('reports', 'export') ? 'PDF or Excel' : 'You need Reports → Export permission to download'} />
        <ul className="divide-y divide-stone-100">{reports.map(([k, label]) => (
          <li key={k} className="flex items-center justify-between px-5 py-3 text-sm"><span>{label}</span>
            {can('reports', 'export') && <Dropdown trigger={<Button size="sm" variant="outline"><Download />Download</Button>} items={[{ label: 'PDF', onSelect: () => run('pdf', k!) }, { label: 'Excel', onSelect: () => run('xlsx', k!) }]} />}
          </li>))}</ul>
      </Card>
    </div>
  )
}

function EventAccessList({ eventId }: { eventId: string }) {
  const q = useQuery({ queryKey: ['event-access', eventId], queryFn: async () =>
    unwrap(await supabase.from('user_event_assignments').select('id, users!user_event_assignments_user_id_fkey(full_name, username), event_permissions(permission)').eq('event_id', eventId)) as unknown as
      { id: string; users: { full_name: string; username: string }; event_permissions: { permission: string }[] }[] })
  return (
    <Card><CardHeader title="People with event-specific access" description="Change these from Access Control → Event access or a user's profile." />
      {!q.data?.length ? <EmptyState title="No event-specific assignments" description="People with module-wide permissions can still access this event." /> : (
        <ul className="divide-y divide-stone-100">{q.data.map((a) => (
          <li key={a.id} className="px-5 py-3"><p className="text-sm font-medium">{a.users.full_name} <span className="text-stone-400">@{a.users.username}</span></p>
            <div className="mt-1 flex flex-wrap gap-1">{a.event_permissions.map((p) => <Badge key={p.permission} tone="green">{EVENT_PERMISSIONS.find((x) => x.key === p.permission)?.label ?? p.permission}</Badge>)}</div></li>))}</ul>)}
    </Card>
  )
}
