import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Download, ExternalLink, ImagePlus, Trash2, Users } from 'lucide-react'
import { toast } from 'sonner'
import { publicUrl, supabase, unwrap, uploadFile } from '@/lib/supabase'
import { useAction } from '@/lib/hooks'
import { exportExcel } from '@/lib/export'
import { Button, Card, CardHeader, DataTable, EmptyState, Input, Notice, StatCard, useConfirm, type Column } from '@/components/ui'
import { errMsg, fmtDateTime } from '@/lib/utils'

type Rsvp = { id: string; full_name: string; department: string | null; contact: string | null; guests: number; note: string | null; created_at: string; properties: { name: string } | null }

/** Website sign-ups ("I'm coming") for one event. */
export function EventSignups({ ev, canManage }: { ev: { id: string; name: string; slug: string; is_public: boolean; rsvp_open?: boolean }; canManage: boolean }) {
  const confirm = useConfirm()
  const q = useQuery({ queryKey: ['rsvps', ev.id], queryFn: async () =>
    unwrap(await supabase.from('event_rsvps').select('*, properties(name)').eq('event_id', ev.id).order('created_at', { ascending: false })) as Rsvp[] })
  const remove = useAction(async (id: string) => unwrap(await supabase.from('event_rsvps').delete().eq('id', id).select('id')), { success: 'Removed', invalidate: [['rsvps', ev.id]] })
  const rows = q.data ?? []
  const guests = rows.reduce((s, r) => s + r.guests, 0)
  const byProp = [...rows.reduce((m, r) => m.set(r.properties?.name ?? 'Not given', (m.get(r.properties?.name ?? 'Not given') ?? 0) + 1 + r.guests), new Map<string, number>())].sort((a, b) => b[1] - a[1])
  const cols: Column<Rsvp>[] = [
    { key: 'n', header: 'Name', sortValue: (r) => r.full_name, cell: (r) => <div><p className="font-medium">{r.full_name}</p><p className="text-xs text-stone-500">{r.properties?.name}{r.department && ` · ${r.department}`}</p></div> },
    { key: 'g', header: 'Guests', className: 'text-right', sortValue: (r) => r.guests, cell: (r) => r.guests || '—' },
    { key: 'c', header: 'Contact', hideOnMobile: true, cell: (r) => <span className="text-xs">{r.contact ?? '—'}</span> },
    { key: 'note', header: 'Note', hideOnMobile: true, cell: (r) => <span className="text-xs">{r.note ?? ''}</span> },
    { key: 't', header: 'Signed up', hideOnMobile: true, sortValue: (r) => r.created_at, cell: (r) => <span className="text-xs">{fmtDateTime(r.created_at)}</span> },
    { key: 'a', header: '', className: 'text-right', cell: (r) => canManage && <Button size="icon" variant="ghost" aria-label={`Remove ${r.full_name}`} onClick={async () => {
      if (await confirm({ title: `Remove ${r.full_name}?`, description: 'They can sign up again from the website.', destructive: true, confirmLabel: 'Remove' })) remove.mutate(r.id)
    }}><Trash2 /></Button> },
  ]
  return (
    <div className="space-y-4">
      {!ev.rsvp_open && <Notice>Website sign-ups are {ev.is_public ? 'closed' : 'off because this event is not public'}. Edit the event and tick “Take sign-ups on the website” to open them.</Notice>}
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label="Total coming" value={rows.length + guests} hint={`${rows.length} people + ${guests} guests`} icon={Users} />
        <Card className="p-5 sm:col-span-2"><p className="text-sm font-semibold text-stone-500">By property</p>
          <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm">{byProp.length ? byProp.map(([p, n]) => <span key={p}><b>{n}</b> {p}</span>) : <span className="text-stone-400">No sign-ups yet</span>}</div></Card>
      </div>
      <Card>
        <CardHeader title="Sign-ups" action={<div className="flex gap-2">
          {ev.is_public && <Button size="sm" variant="outline" asChild><a href={`/events/${ev.slug}`} target="_blank" rel="noopener"><ExternalLink />Public page</a></Button>}
          <Button size="sm" variant="outline" disabled={!rows.length} onClick={() => exportExcel({ module: 'events', title: `${ev.name} sign-ups`, sections: [{ heading: 'Sign-ups', columns: [
            { header: 'Name', key: 'full_name', width: 26 }, { header: 'Property', key: 'property', width: 18 }, { header: 'Department', key: 'department' },
            { header: 'Guests', key: 'guests' }, { header: 'Contact', key: 'contact', width: 22 }, { header: 'Note', key: 'note', width: 30 }, { header: 'Signed up', key: 'created_at', width: 20 }],
            rows: rows.map((r) => ({ ...r, property: r.properties?.name ?? '', created_at: fmtDateTime(r.created_at) })) }] }).catch((e) => toast.error(errMsg(e)))}><Download />Excel</Button></div>} />
        <DataTable rows={rows} columns={cols} loading={q.isLoading} error={q.error} onRetry={q.refetch} rowKey={(r) => r.id}
          search={(r) => `${r.full_name} ${r.department ?? ''} ${r.properties?.name ?? ''}`} empty={<EmptyState icon={Users} title="No sign-ups yet" />} />
      </Card>
    </div>
  )
}

type Photo = { id: string; url: string; caption: string | null; sort_order: number }

/** Photo gallery shown on the public event page. */
export function EventPhotos({ ev, canManage }: { ev: { id: string; is_public: boolean }; canManage: boolean }) {
  const confirm = useConfirm()
  const [busy, setBusy] = useState<string | null>(null)
  const q = useQuery({ queryKey: ['event-photos', ev.id], queryFn: async () =>
    unwrap(await supabase.from('event_photos').select('*').eq('event_id', ev.id).order('sort_order').order('created_at')) as Photo[] })
  const remove = useAction(async (id: string) => unwrap(await supabase.from('event_photos').delete().eq('id', id).select('id')), { success: 'Photo removed', invalidate: [['event-photos', ev.id]] })
  const caption = useAction(async (a: { id: string; caption: string }) => unwrap(await supabase.from('event_photos').update({ caption: a.caption || null }).eq('id', a.id).select('id')), { invalidate: [['event-photos', ev.id]] })
  async function upload(files: FileList | null) {
    if (!files?.length) return
    const list = [...files]
    let ok = 0
    for (const [i, f] of list.entries()) {
      setBusy(`Uploading ${i + 1} of ${list.length}…`)
      try {
        const path = await uploadFile('event-banners', `gallery/${ev.id}`, f, 5)
        unwrap(await supabase.from('event_photos').insert({ event_id: ev.id, url: publicUrl('event-banners', path), sort_order: 100 + (q.data?.length ?? 0) + i }).select('id'))
        ok++
      } catch (e) { toast.error(`${f.name}: ${errMsg(e)}`) }
    }
    setBusy(null)
    if (ok) toast.success(`${ok} photo${ok > 1 ? 's' : ''} added`)
    void q.refetch()
  }
  const photos = q.data ?? []
  return (
    <Card>
      <CardHeader title="Photo gallery" description={ev.is_public ? 'Shown on the public event page.' : 'Make the event public to show these on the website.'}
        action={canManage && <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-full bg-ink px-4 text-sm font-semibold text-white hover:bg-brand-700">
          <ImagePlus className="size-4" />{busy ?? 'Add photos'}
          <input type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" disabled={!!busy} onChange={(e) => { void upload(e.target.files); e.target.value = '' }} />
        </label>} />
      {!photos.length ? <EmptyState icon={ImagePlus} title="No photos yet" description="JPG, PNG or WebP up to 5 MB each. You can pick several at once." /> : (
        <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-3 lg:grid-cols-4">
          {photos.map((p) => (
            <div key={p.id} className="space-y-1.5">
              <div className="relative aspect-square overflow-hidden rounded-xl bg-stone-100">
                <img src={p.url} alt={p.caption ?? ''} loading="lazy" className="h-full w-full object-cover" />
                {canManage && <button className="absolute right-1.5 top-1.5 rounded-full bg-white/90 p-1.5 text-red-600 hover:bg-white cursor-pointer" aria-label="Remove photo"
                  onClick={async () => { if (await confirm({ title: 'Remove this photo?', destructive: true, confirmLabel: 'Remove' })) remove.mutate(p.id) }}><Trash2 className="size-4" /></button>}
              </div>
              {canManage ? <Input defaultValue={p.caption ?? ''} placeholder="Caption (optional)" className="h-8 text-xs" maxLength={200}
                onBlur={(e) => { if (e.target.value !== (p.caption ?? '')) caption.mutate({ id: p.id, caption: e.target.value.trim() }) }} />
                : p.caption && <p className="text-xs text-stone-600">{p.caption}</p>}
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}
