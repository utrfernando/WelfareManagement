/* Sports meet tools: house setup, importing people, heats and finals, certificates (migration 0038). */
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Award, Flag, Home, Shuffle, Timer, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { rpc, supabase, unwrap } from '@/lib/supabase'
import { useAction, useOrgName } from '@/lib/hooks'
import { readExcel } from '@/lib/export'
import { certificatesPdf } from '@/lib/certificates'
import { parseTime, showTime } from '@/lib/raceTime'
import { Button, Card, CardHeader, Checkbox, Dialog, Field, Input, Notice, Select, useConfirm } from '@/components/ui'
import { errMsg, fmtDate } from '@/lib/utils'
import type { EventRow } from '@/pages/admin/Events'

const childKeys = (eventId: string) => [['teams', { event_id: eventId }], ['participants', { event_id: eventId }], ['points', eventId]]

export function SportsSetupButton({ ev }: { ev: EventRow }) {
  const [open, setOpen] = useState(false)
  const run = useAction((f: FormData) => rpc<{ houses: number; games_added: number }>('setup_sports_meet', {
    p_event: ev.id, p_scheme: String(f.get('scheme')) || null, p_max_individual: Number(f.get('max')) || null, p_programme: f.get('programme') === 'on',
  }), { invalidate: [...childKeys(ev.id), ['event_games', { event_id: ev.id }], ['event', ev.id]],
    onDone: (r) => { toast.success(`${r.houses} houses ready, ${r.games_added} sports added`); setOpen(false) } })
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}><Flag />Set up sports meet</Button>
      {open && (
        <Dialog open onOpenChange={setOpen} title="Set up the sports meet"
          footer={<><Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button form="meet-setup" loading={run.isPending}>Set up</Button></>}>
          <form id="meet-setup" className="space-y-4" onSubmit={(e) => { e.preventDefault(); run.mutate(new FormData(e.currentTarget)) }}>
            <Field label="Houses" hint="Making houses replaces the current ones. This is refused once people or entries are in them.">
              <Select name="scheme" defaultValue="">
                <option value="">Keep the houses as they are</option>
                <option value="six">Six mixed houses (last two digits ÷ 6)</option>
                <option value="four">Four mixed houses (last two digits ÷ 4)</option>
                <option value="property">Seven property houses (villas together)</option>
              </Select>
            </Field>
            <Field label="Individual events allowed per person" hint="Relays, tug of war and fun events do not count. Leave empty for no limit.">
              <Input name="max" type="number" min={1} step={1} defaultValue={ev.max_individual_entries ?? 3} />
            </Field>
            <Checkbox name="programme" label="Add the sports meet programme (23 events with points, entry limits and times)" defaultChecked />
          </form>
        </Dialog>
      )}
    </>
  )
}

type ImportResult = { imported: number; without_house: number; errors: { row: number; name: string | null; error: string }[] }

export function ParticipantTools({ ev }: { ev: EventRow }) {
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<Record<string, string>[]>([])
  const [result, setResult] = useState<ImportResult | null>(null)
  const run = useAction(() => rpc<ImportResult>('import_participants', { p_event: ev.id, p_rows: rows.map((r) => ({
    full_name: r.full_name ?? r.name ?? r.employee_name, employee_no: r.employee_no ?? r.employee_number ?? r.employee_id ?? r.epf_no ?? r.epf_number,
    gender: r.gender, property: r.property, house: r.house, contact_number: r.contact_number ?? r.contact ?? r.phone, email: r.email,
  })) }), { invalidate: childKeys(ev.id), onDone: setResult })
  const assign = useAction(() => rpc<{ assigned: number; without_house: number }>('assign_houses', { p_event: ev.id }), { invalidate: childKeys(ev.id),
    onDone: (r) => toast.success(`${r.assigned} people put in houses${r.without_house ? `, ${r.without_house} still without one` : ''}`) })
  const close = () => { setOpen(false); setRows([]); setResult(null) }
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}><Upload />Import</Button>
      {ev.house_rule && <Button size="sm" variant="outline" loading={assign.isPending} onClick={() => assign.mutate()}><Home />Assign houses</Button>}
      {open && (
        <Dialog open onOpenChange={(o) => !o && close()} title="Import participants from Excel" wide
          footer={<><Button variant="outline" onClick={close}>Close</Button>{!result && <Button disabled={!rows.length} loading={run.isPending} onClick={() => run.mutate()}>Import {rows.length} people</Button>}</>}>
          <div className="space-y-4">
            <Notice>Use an .xlsx file whose first row has these headers: <b>full_name</b>, <b>employee_no</b>, gender, property, contact_number, email, house.
              Leave house empty to use the event&apos;s house rule. People already registered with the same employee number are skipped.</Notice>
            {ev.kind === 'sports' && !ev.house_rule && <Notice tone="warn">Houses are not set up yet, so people will be imported without one. Use “Set up sports meet” on the Teams &amp; houses tab first.</Notice>}
            <Input type="file" accept=".xlsx" aria-label="Excel file" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { try { setRows(await readExcel(f)); setResult(null) } catch (err) { toast.error(errMsg(err)) } } }} />
            {rows.length > 0 && !result && <p className="text-sm text-stone-600">{rows.length} people found.</p>}
            {result && (
              <div className="space-y-2 text-sm">
                <p className="font-medium text-brand-800">{result.imported} people imported{result.without_house > 0 && `, ${result.without_house} without a house`}.</p>
                {result.errors.length > 0 && <ul className="max-h-56 overflow-y-auto rounded-lg border border-red-200 bg-red-50 p-3 text-red-800">
                  {result.errors.map((e) => <li key={e.row}>Row {e.row + 1} ({e.name || '?'}): {e.error}</li>)}</ul>}
              </div>
            )}
          </div>
        </Dialog>
      )}
    </>
  )
}

type Lane = { id: string; round: 'heat' | 'final'; heat_no: number; lane: number; seconds: number | null
  competition_entries: { team_id: string | null; participant_id: string | null } | null }

export function RaceTab({ gameId, eventId, canManage, nameOf }: { gameId: string; eventId: string; canManage: boolean; nameOf: (e: { team_id: string | null; participant_id: string | null }) => string }) {
  const confirm = useConfirm()
  const [lanes, setLanes] = useState(8)
  const key = ['race_lanes', gameId]
  const q = useQuery({ queryKey: key, queryFn: async () => unwrap(await supabase.from('race_lanes').select('id,round,heat_no,lane,seconds,competition_entries(team_id,participant_id)')
    .eq('game_id', gameId).order('heat_no').order('lane')) as unknown as Lane[] })
  const results = useQuery({ queryKey: ['competition_results', { game_id: gameId }, 'count'], queryFn: async () =>
    (await supabase.from('competition_results').select('id', { count: 'exact', head: true }).eq('game_id', gameId)).count ?? 0 })
  const invalidate = [key, ['competition_results', { game_id: gameId }], ['points', eventId], ['event_games', { event_id: eventId }]]
  const draw = useAction((redraw: boolean) => rpc<{ entries: number; heats: number }>('draw_heats', { p_game: gameId, p_lanes: lanes, p_redraw: redraw }),
    { invalidate, onDone: (r) => toast.success(r.heats === 1 ? `Straight final drawn with ${r.entries} entries` : `${r.heats} heats drawn`) })
  const final = useAction(() => rpc<number>('draw_final', { p_game: gameId, p_lanes: lanes }), { invalidate, onDone: (n) => toast.success(`Final drawn with the fastest ${n}`) })
  const finish = useAction(() => rpc<number>('finish_race', { p_game: gameId }), { success: 'Results and points recorded', invalidate })
  const save = useAction((times: { id: string; seconds: number | null }[]) => rpc('record_times', { p_game: gameId, p_times: times }), { success: 'Times saved', invalidate })

  const rows = q.data ?? []
  const heats = rows.filter((r) => r.round === 'heat'), finals = rows.filter((r) => r.round === 'final')
  const timed = rows.some((r) => r.seconds != null), locked = !canManage || (results.data ?? 0) > 0
  const groups = [...[...new Set(heats.map((h) => h.heat_no))].map((n) => ({ key: `h${n}`, title: `Heat ${n}`, rows: heats.filter((h) => h.heat_no === n), locked: locked || finals.length > 0 })),
    ...(finals.length ? [{ key: 'final', title: 'Final', rows: finals, locked }] : [])]

  async function drawHeats() {
    if (rows.length && !(await confirm({ title: 'Draw again?', description: timed ? 'All lanes and recorded times for this race will be lost.' : 'The current lanes will be replaced.', destructive: true, confirmLabel: 'Draw again' }))) return
    draw.mutate(timed)
  }
  function submit(group: Lane[], form: HTMLFormElement) {
    const fd = new FormData(form), out: { id: string; seconds: number | null }[] = []
    for (const l of group) {
      const s = parseTime(String(fd.get(l.id) ?? ''))
      if (s === undefined) { toast.error(`Lane ${l.lane}: enter a time like 13.42 or 2:15.30`); return }
      out.push({ id: l.id, seconds: s })
    }
    save.mutate(out)
  }
  return (
    <div className="space-y-4">
      {!locked && (
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Lanes"><Input type="number" min={2} max={20} value={lanes} onChange={(e) => setLanes(Number(e.target.value))} className="w-24" /></Field>
          <Button variant="outline" loading={draw.isPending} onClick={drawHeats}><Shuffle />{rows.length ? 'Draw again' : 'Draw heats'}</Button>
          {heats.length > 0 && !finals.some((f) => f.seconds != null) && <Button variant="outline" loading={final.isPending} onClick={() => final.mutate()}><Timer />{finals.length ? 'Draw final again' : 'Draw final'}</Button>}
          {finals.some((f) => f.seconds != null) && <Button loading={finish.isPending} onClick={() => finish.mutate()}><Award />Record results</Button>}
        </div>
      )}
      {(results.data ?? 0) > 0 && <Notice>Results are recorded. To correct the race, delete the results first.</Notice>}
      {!rows.length && !q.isLoading && <p className="py-8 text-center text-sm text-stone-500">For races only. Add the entries, then draw heats. If everyone fits in one race, it becomes a straight final.</p>}
      {groups.map((g) => (
        <Card key={g.key + g.rows.map((r) => `${r.id}${r.seconds}`).join()}>
          <CardHeader title={g.title} description="Leave the time empty for anyone who did not start or finish" action={!g.locked && <Button size="sm" form={`race-${g.key}`} loading={save.isPending}>Save times</Button>} />
          <form id={`race-${g.key}`} className="divide-y divide-stone-100" onSubmit={(e) => { e.preventDefault(); submit(g.rows, e.currentTarget) }}>
            {g.rows.map((l) => (
              <div key={l.id} className="flex items-center gap-3 px-5 py-2 text-sm">
                <span className="num w-14 text-stone-500">Lane {l.lane}</span>
                <span className="min-w-0 flex-1 truncate font-medium">{l.competition_entries ? nameOf(l.competition_entries) : '—'}</span>
                {g.locked ? <span className="num">{showTime(l.seconds) || '—'}</span>
                  : <Input name={l.id} defaultValue={showTime(l.seconds)} placeholder="13.42" aria-label={`Lane ${l.lane} time`} className="w-28" />}
              </div>))}
          </form>
        </Card>
      ))}
    </div>
  )
}

export function CertificatesButton({ ev }: { ev: EventRow }) {
  const org = useOrgName()
  const [open, setOpen] = useState(false)
  const run = useAction(async (f: FormData) => {
    let qb = supabase.from('participants').select('full_name, team:teams(name)').eq('event_id', ev.id).neq('participation_status', 'withdrawn')
    if (f.get('who') === 'participated') qb = qb.eq('participation_status', 'participated')
    const people = unwrap(await qb.order('full_name')) as unknown as { full_name: string; team: { name: string } | null }[]
    if (!people.length) throw new Error('Nobody to print certificates for')
    await certificatesPdf({ orgName: String(f.get('org')).trim() || org, eventName: ev.name, date: fmtDate(ev.start_date), fileName: `certificates-${ev.slug}.pdf`,
      people: people.map((p) => ({ name: p.full_name, house: p.team?.name })) })
    return people.length
  }, { onDone: (n) => { toast.success(`${n} certificates downloaded`); setOpen(false) } })
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}><Award />Participation certificates</Button>
      {open && (
        <Dialog open onOpenChange={setOpen} title="Participation certificates" description="One PDF, one page per person"
          footer={<><Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button form="cert-form" loading={run.isPending}>Download PDF</Button></>}>
          <form id="cert-form" className="space-y-4" onSubmit={(e) => { e.preventDefault(); run.mutate(new FormData(e.currentTarget)) }}>
            <Field label="Who"><Select name="who"><option value="all">Everyone registered, except withdrawn</option><option value="participated">Only people marked “Participated”</option></Select></Field>
            <Field label="Organisation name at the top"><Input name="org" defaultValue={org} maxLength={80} /></Field>
          </form>
        </Dialog>
      )}
    </>
  )
}
