import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { supabase, unwrap } from '@/lib/supabase'
import { useAuth } from '@/lib/auth'
import { Badge, Card, DataTable, Dialog, Input, PageHeader, Select, type Column } from '@/components/ui'
import { fmtDateTime, titleCase } from '@/lib/utils'

type Log = { id: number; action: string; entity_type: string | null; entity_id: string | null; summary: string | null; details: unknown; created_at: string; users: { full_name: string } | null }

export default function AuditLog() {
  const [f, setF] = useState({ entity: '', from: '', to: '' })
  const { viewProperty } = useAuth()
  const q = useQuery({ queryKey: ['audit', f, viewProperty], queryFn: async () => {
    let qb = supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(1000)
    // a property is selected in the header: only what that property's people did
    if (viewProperty) {
      const people = (unwrap(await supabase.from('users').select('id').eq('property_id', viewProperty)) as { id: string }[]).map((u) => u.id)
      if (!people.length) return [] as Log[]
      qb = qb.in('user_id', people)
    }
    if (f.entity) qb = qb.eq('entity_type', f.entity)
    if (f.from) qb = qb.gte('created_at', f.from)
    if (f.to) qb = qb.lte('created_at', f.to + 'T23:59:59')
    const rows = unwrap(await qb) as unknown as (Omit<Log, 'users'> & { user_id: string | null })[]
    // names are looked up separately: entries keep the id of people whose account was later deleted
    const ids = [...new Set(rows.map((r) => r.user_id).filter(Boolean))] as string[]
    const names = new Map<string, string>()
    for (let i = 0; i < ids.length; i += 200) {
      const us = unwrap(await supabase.from('users').select('id, full_name').in('id', ids.slice(i, i + 200))) as { id: string; full_name: string }[]
      us.forEach((u) => names.set(u.id, u.full_name))
    }
    return rows.map((r) => ({ ...r, users: r.user_id ? { full_name: names.get(r.user_id) ?? 'Deleted user' } : null })) as Log[]
  } })
  const [open, setOpen] = useState<Log | null>(null)
  const entities = ['users', 'system_roles', 'welfare_positions', 'welfare_members', 'committee_terms', 'committee_assignments', 'events', 'income_transactions', 'expense_transactions',
    'payments', 'order_refunds', 'products', 'sponsors', 'system_settings', 'user_event_assignments', 'super_admin_transfers']
  const cols: Column<Log>[] = [
    { key: 'w', header: 'When', cell: (l) => <span className="text-xs">{fmtDateTime(l.created_at)}</span> },
    { key: 'u', header: 'User', cell: (l) => l.users?.full_name ?? <span className="text-stone-400">System</span> },
    { key: 'a', header: 'Action', cell: (l) => <Badge tone={l.action.includes('permission') || l.action.includes('super_admin') ? 'gold' : l.action === 'delete' ? 'red' : 'neutral'}>{l.action}</Badge> },
    { key: 'e', header: 'Record', cell: (l) => <span className="text-xs">{titleCase(l.entity_type)}</span> },
    { key: 's', header: 'Summary', cell: (l) => <span className="text-sm">{l.summary ?? '—'}</span> },
  ]
  return (
    <div>
      <PageHeader title="Audit log" description="Tamper-proof: entries cannot be edited or deleted, even by the Super Admin through the app." />
      <Card>
        <DataTable rows={q.data} columns={cols} loading={q.isLoading} error={q.error} rowKey={(l) => String(l.id)} onRowClick={setOpen}
          search={(l) => `${l.action} ${l.summary ?? ''} ${l.users?.full_name ?? ''} ${l.entity_id ?? ''}`}
          toolbar={<>
            <Select className="w-auto" value={f.entity} onChange={(e) => setF({ ...f, entity: e.target.value })} aria-label="Record type"><option value="">All records</option>{entities.map((e) => <option key={e} value={e}>{titleCase(e)}</option>)}</Select>
            <Input type="date" className="w-auto" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} aria-label="From" />
            <Input type="date" className="w-auto" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} aria-label="To" />
          </>} />
      </Card>
      {open && <Dialog open onOpenChange={(o) => !o && setOpen(null)} title={`${open.action} · ${titleCase(open.entity_type)}`} description={`${fmtDateTime(open.created_at)} by ${open.users?.full_name ?? 'system'}`} wide>
        <pre className="max-h-[60vh] overflow-auto rounded-lg bg-stone-900 p-4 text-xs text-stone-100">{JSON.stringify({ entity_id: open.entity_id, summary: open.summary, details: open.details }, null, 2)}</pre>
      </Dialog>}
    </div>
  )
}
