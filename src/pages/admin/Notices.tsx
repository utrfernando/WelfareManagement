import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Megaphone, Pencil, Pin, Plus, Trash2 } from 'lucide-react'
import { supabase, unwrap } from '@/lib/supabase'
import { useAuth } from '@/lib/auth'
import { useAction } from '@/lib/hooks'
import { Badge, Button, Card, Checkbox, Dialog, EmptyState, Field, Input, LoadingBlock, PageHeader, Select, Textarea, useConfirm } from '@/components/ui'
import { PropertyBadge } from '@/components/Property'
import { fmtDate, today } from '@/lib/utils'

type Notice = { id: string; title: string; body: string | null; link_url: string | null; link_label: string | null; property_id: string | null
  is_public: boolean; pinned: boolean; publish_from: string; publish_until: string | null; created_at: string }

const status = (n: Notice) => n.publish_from > today() ? 'scheduled' : n.publish_until && n.publish_until < today() ? 'expired' : 'live'

export default function Notices() {
  const { can, viewProperty } = useAuth()
  const confirm = useConfirm()
  const [edit, setEdit] = useState<Notice | 'new' | null>(null)
  const q = useQuery({ queryKey: ['notices'], queryFn: async () => unwrap(await supabase.from('notices').select('*').order('pinned', { ascending: false }).order('publish_from', { ascending: false })) as Notice[] })
  const remove = useAction(async (id: string) => unwrap(await supabase.from('notices').delete().eq('id', id).select('id')), { success: 'Notice deleted', invalidate: [['notices']] })
  const rows = (q.data ?? []).filter((n) => !viewProperty || n.property_id === viewProperty || !n.property_id)
  const canEdit = can('committees', 'edit')
  return (
    <div className="space-y-6">
      <PageHeader title="Notice board" description="Short announcements shown on the website's home page, such as dress codes, deadlines and reminders."
        actions={canEdit && <Button onClick={() => setEdit('new')}><Plus />New notice</Button>} />
      {q.isLoading ? <LoadingBlock /> : !rows.length ? <Card><EmptyState icon={Megaphone} title="No notices yet" description="Post one to show it on the home page." /></Card> : (
        <div className="grid gap-3 md:grid-cols-2">
          {rows.map((n) => {
            const s = status(n)
            return (
              <Card key={n.id} className="p-5">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={s === 'live' ? 'green' : s === 'scheduled' ? 'blue' : undefined}>{s}</Badge>
                      {n.pinned && <Badge tone="gold"><Pin className="mr-1 size-3" />pinned</Badge>}
                      {!n.is_public && <Badge>committee only</Badge>}
                      {n.property_id ? <PropertyBadge id={n.property_id} /> : <Badge tone="blue">all properties</Badge>}
                    </div>
                    <p className="mt-2 font-semibold text-ink">{n.title}</p>
                    {n.body && <p className="mt-1 line-clamp-3 text-sm whitespace-pre-line text-stone-600">{n.body}</p>}
                    <p className="mt-2 text-xs text-stone-500">From {fmtDate(n.publish_from)}{n.publish_until ? ` to ${fmtDate(n.publish_until)}` : ''}</p>
                  </div>
                  {canEdit && <div className="flex gap-1">
                    <Button size="icon" variant="ghost" aria-label="Edit" onClick={() => setEdit(n)}><Pencil /></Button>
                    <Button size="icon" variant="ghost" aria-label="Delete" onClick={async () => { if (await confirm({ title: `Delete “${n.title}”?`, destructive: true, confirmLabel: 'Delete' })) remove.mutate(n.id) }}><Trash2 /></Button>
                  </div>}
                </div>
              </Card>
            )
          })}
        </div>
      )}
      {edit && <NoticeDialog notice={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </div>
  )
}

function NoticeDialog({ notice, onClose }: { notice: Notice | null; onClose: () => void }) {
  const { properties, defaultProperty, access } = useAuth()
  const allScope = !!access?.all_properties
  const save = useAction(async (f: Record<string, string>) => {
    const row = { title: f.title!.trim(), body: f.body?.trim() || null, link_url: f.link_url?.trim() || null, link_label: f.link_label?.trim() || null,
      property_id: f.property_id || null, is_public: f.is_public === 'on', pinned: f.pinned === 'on', publish_from: f.publish_from, publish_until: f.publish_until || null }
    if (notice) unwrap(await supabase.from('notices').update(row).eq('id', notice.id).select('id').single())
    else unwrap(await supabase.from('notices').insert(row).select('id').single())
  }, { success: 'Notice saved', invalidate: [['notices'], ['public-notices']], onDone: onClose })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={notice ? 'Edit notice' : 'New notice'} wide
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button form="notice-form" loading={save.isPending}>Save</Button></>}>
      <form id="notice-form" className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>) }}>
        <Field label="Title" required className="sm:col-span-2"><Input name="title" defaultValue={notice?.title} required minLength={3} maxLength={120} /></Field>
        <Field label="Message" className="sm:col-span-2"><Textarea name="body" defaultValue={notice?.body ?? ''} rows={4} maxLength={2000} /></Field>
        <Field label="For">
          <Select name="property_id" defaultValue={notice ? notice.property_id ?? '' : defaultProperty ?? ''}>
            {allScope && <option value="">All properties</option>}
            {properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        </Field>
        <div />
        <Field label="Show from" required><Input type="date" name="publish_from" defaultValue={notice?.publish_from ?? today()} required /></Field>
        <Field label="Show until" hint="Leave empty to keep it up"><Input type="date" name="publish_until" defaultValue={notice?.publish_until ?? ''} /></Field>
        <Field label="Link (optional)" hint="A web address, or a page such as /events"><Input name="link_url" defaultValue={notice?.link_url ?? ''} pattern="(https?://|/).*" /></Field>
        <Field label="Link text"><Input name="link_label" defaultValue={notice?.link_label ?? ''} maxLength={40} placeholder="Read more" /></Field>
        <div className="flex flex-wrap gap-6 sm:col-span-2">
          <Checkbox name="is_public" label="Show on the public website" defaultChecked={notice?.is_public ?? true} />
          <Checkbox name="pinned" label="Pin to the top" defaultChecked={notice?.pinned} />
        </div>
      </form>
    </Dialog>
  )
}
