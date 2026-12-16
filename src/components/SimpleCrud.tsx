/* Generic table + form for simple child records protected by RLS
   (activities, teams, participants, sponsors, officials, awards, budget lines…). */
import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { MoreHorizontal, Plus } from 'lucide-react'
import { supabase, unwrap } from '@/lib/supabase'
import { useAction } from '@/lib/hooks'
import { Button, Card, Checkbox, DataTable, Dialog, Dropdown, Field, Input, Select, Textarea, useConfirm, type Column } from '@/components/ui'

export type FieldDef = {
  name: string; label: string; type?: 'text' | 'number' | 'date' | 'datetime-local' | 'email' | 'textarea' | 'select' | 'checkbox'
  required?: boolean; options?: { value: string; label: string }[]; hint?: string; default?: string | number | boolean; span?: boolean; step?: string
}

type Row = Record<string, unknown> & { id: string }

export function SimpleCrud({ table, title, select = '*', filter, order = 'created_at', fields, columns, canEdit, canDelete, search, toolbar, emptyText, fixed, rowActions, allowAdd = true }: {
  table: string; title?: string; select?: string; filter: Record<string, string>; order?: string; fields: FieldDef[]; columns: Column<Row>[]
  canEdit: boolean; canDelete?: boolean; search?: (r: Row) => string; toolbar?: ReactNode; emptyText?: string; fixed?: Record<string, unknown>; allowAdd?: boolean
  rowActions?: (r: Row) => { label: ReactNode; onSelect: () => void }[]
}) {
  const key = [table, filter]
  const confirm = useConfirm()
  const q = useQuery({ queryKey: key, queryFn: async () => {
    let qb = supabase.from(table).select(select)
    for (const [k, v] of Object.entries(filter)) qb = qb.eq(k, v)
    return unwrap(await qb.order(order, { ascending: order !== 'created_at' })) as unknown as Row[]
  } })
  const [editing, setEditing] = useState<Row | 'new' | null>(null)
  const del = useAction(async (id: string) => unwrap(await supabase.from(table).delete().eq('id', id).select('id')), { success: 'Deleted', invalidate: [key] })
  const save = useAction(async (data: Record<string, unknown>) => {
    if (editing && editing !== 'new') return unwrap(await supabase.from(table).update(data).eq('id', editing.id).select('id'))
    return unwrap(await supabase.from(table).insert({ ...filter, ...fixed, ...data }).select('id'))
  }, { success: 'Saved', invalidate: [key], onDone: () => setEditing(null) })

  const cols: Column<Row>[] = [...columns, ...(canEdit || rowActions ? [{
    key: '_a', header: '', className: 'text-right', cell: (r: Row) => (
      <Dropdown trigger={<Button size="icon" variant="ghost" aria-label="Actions"><MoreHorizontal /></Button>} items={[
        ...(rowActions?.(r) ?? []),
        ...(canEdit ? [{ label: 'Edit', onSelect: () => setEditing(r) }] : []),
        ...(canEdit && canDelete !== false ? [{ label: 'Delete', danger: true, onSelect: async () => { if (await confirm({ title: 'Delete this record?', destructive: true, confirmLabel: 'Delete' })) del.mutate(r.id) } }] : []),
      ]} />) }] : [])]

  function parse(form: HTMLFormElement) {
    const fd = new FormData(form)
    const out: Record<string, unknown> = {}
    for (const f of fields) {
      const v = fd.get(f.name)
      if (f.type === 'checkbox') out[f.name] = v === 'on'
      else if (v === null || v === '') out[f.name] = null
      else if (f.type === 'number') out[f.name] = Number(v)
      else if (f.type === 'datetime-local') out[f.name] = new Date(String(v)).toISOString()
      else out[f.name] = String(v).trim()
    }
    return out
  }
  const current = editing && editing !== 'new' ? editing : null
  const val = (f: FieldDef) => {
    const v = current?.[f.name] ?? f.default
    if (f.type === 'datetime-local' && typeof v === 'string') { const d = new Date(v); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16) }
    return v as string | number | undefined
  }

  return (
    <Card>
      <DataTable rows={q.data} columns={cols} loading={q.isLoading} error={q.error} onRetry={q.refetch} rowKey={(r) => r.id} search={search}
        toolbar={<>{toolbar}{canEdit && allowAdd && <Button size="sm" onClick={() => setEditing('new')}><Plus />Add{title ? ` ${title.toLowerCase()}` : ''}</Button>}</>}
        empty={<p className="px-5 py-10 text-center text-sm text-stone-500">{emptyText ?? 'No records yet.'}</p>} />
      {editing && (
        <Dialog open onOpenChange={(o) => !o && setEditing(null)} title={`${current ? 'Edit' : 'Add'} ${title?.toLowerCase() ?? 'record'}`} wide={fields.length > 5}
          footer={<><Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button><Button form={`crud-${table}`} loading={save.isPending}>Save</Button></>}>
          <form id={`crud-${table}`} className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(parse(e.currentTarget)) }}>
            {fields.map((f) => f.type === 'checkbox'
              ? <div key={f.name} className="sm:col-span-2"><Checkbox name={f.name} label={f.label} defaultChecked={Boolean(val(f))} /></div>
              : (
                <Field key={f.name} label={f.label} required={f.required} hint={f.hint} className={f.span || f.type === 'textarea' ? 'sm:col-span-2' : ''}>
                  {f.type === 'textarea' ? <Textarea name={f.name} defaultValue={(val(f) as string) ?? ''} required={f.required} rows={3} />
                    : f.type === 'select' ? <Select name={f.name} defaultValue={(val(f) as string) ?? ''} required={f.required}>
                        {!f.required && <option value="">—</option>}{f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select>
                    : <Input name={f.name} type={f.type ?? 'text'} step={f.step ?? (f.type === 'number' ? '0.01' : undefined)} defaultValue={val(f) ?? ''} required={f.required} />}
                </Field>
              ))}
          </form>
        </Dialog>
      )}
    </Card>
  )
}
