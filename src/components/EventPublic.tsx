import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check, Download, ExternalLink, Eye, EyeOff, ImagePlus, Trash2, Users } from 'lucide-react'
import { toast } from 'sonner'
import { supabase, unwrap } from '@/lib/supabase'
import { useAction } from '@/lib/hooks'
import { removeFiles, resolveDesign, shownPath, uploadGalleryPhoto, type WatermarkDesign } from '@/lib/watermark'
import { showAnswer, type RsvpForm } from '@/lib/rsvpForm'
import { exportExcel } from '@/lib/export'
import { Button, Card, CardHeader, DataTable, EmptyState, Input, Notice, StatCard, useConfirm, type Column } from '@/components/ui'
import { cn, errMsg, fmtDateTime } from '@/lib/utils'

type Rsvp = { id: string; full_name: string; department: string | null; contact: string | null; guests: number; note: string | null; created_at: string; properties: { name: string } | null; answers: Record<string, string> | null }

/** Website sign-ups ("I'm coming") for one event, with the answers to its own questions. */
export function EventSignups({ ev, canManage }: { ev: { id: string; name: string; slug: string; is_public: boolean; rsvp_open?: boolean; rsvp_form?: RsvpForm | null }; canManage: boolean }) {
  const questions = ev.rsvp_form?.questions ?? []
  const guestsAsked = ev.rsvp_form?.guests !== false
  const closed = !!ev.rsvp_form?.closes_at && new Date(ev.rsvp_form.closes_at) <= new Date()
  const confirm = useConfirm()
  const q = useQuery({ queryKey: ['rsvps', ev.id], queryFn: async () =>
    unwrap(await supabase.from('event_rsvps').select('*, properties(name)').eq('event_id', ev.id).order('created_at', { ascending: false })) as Rsvp[] })
  const remove = useAction(async (id: string) => unwrap(await supabase.from('event_rsvps').delete().eq('id', id).select('id')), { success: 'Removed', invalidate: [['rsvps', ev.id]] })
  const rows = q.data ?? []
  const guests = rows.reduce((s, r) => s + r.guests, 0)
  const byProp = [...rows.reduce((m, r) => m.set(r.properties?.name ?? 'Not given', (m.get(r.properties?.name ?? 'Not given') ?? 0) + 1 + r.guests), new Map<string, number>())].sort((a, b) => b[1] - a[1])
  const cols: Column<Rsvp>[] = [
    { key: 'n', header: 'Name', sortValue: (r) => r.full_name, cell: (r) => <div><p className="font-medium">{r.full_name}</p><p className="text-xs text-stone-500">{r.properties?.name}{r.department && ` · ${r.department}`}</p></div> },
    ...(guestsAsked ? [{ key: 'g', header: 'Guests', className: 'text-right', sortValue: (r: Rsvp) => r.guests, cell: (r: Rsvp) => r.guests || '—' }] : []),
    ...questions.map((q): Column<Rsvp> => ({ key: `q_${q.key}`, header: q.label, sortValue: (r) => r.answers?.[q.key] ?? '', cell: (r) => <span className="text-xs">{showAnswer(q, r.answers?.[q.key]) || '—'}</span> })),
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
      {ev.rsvp_open && closed && <Notice>Sign-ups closed on {fmtDateTime(ev.rsvp_form!.closes_at!)}. Edit the event to change the closing time.</Notice>}
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label={guestsAsked ? 'Total coming' : 'Signed up'} value={rows.length + guests} hint={guestsAsked ? `${rows.length} people + ${guests} guests` : undefined} icon={Users} />
        <Card className="p-5 sm:col-span-2"><p className="text-sm font-semibold text-stone-500">By property</p>
          <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm">{byProp.length ? byProp.map(([p, n]) => <span key={p}><b>{n}</b> {p}</span>) : <span className="text-stone-400">No sign-ups yet</span>}</div></Card>
      </div>
      {rows.length > 0 && questions.some((q) => q.type === 'choice') && (
        <Card className="p-5">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {questions.filter((q) => q.type === 'choice').map((q) => (
              <div key={q.key}><p className="text-sm font-semibold text-stone-500">{q.label}</p>
                <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  {(q.options ?? []).map((o) => <span key={o}><b>{rows.filter((r) => r.answers?.[q.key] === o).length}</b> {o}</span>)}
                </div></div>
            ))}
          </div>
        </Card>
      )}
      <Card>
        <CardHeader title="Sign-ups" action={<div className="flex gap-2">
          {ev.is_public && <Button size="sm" variant="outline" asChild><a href={`/events/${ev.slug}`} target="_blank" rel="noopener"><ExternalLink />Public page</a></Button>}
          <Button size="sm" variant="outline" disabled={!rows.length} onClick={() => exportExcel({ module: 'events', title: `${ev.name} sign-ups`, sections: [{ heading: 'Sign-ups', columns: [
            { header: 'Name', key: 'full_name', width: 26 }, { header: 'Property', key: 'property', width: 18 }, { header: 'Department', key: 'department' },
            ...(guestsAsked ? [{ header: 'Guests', key: 'guests' }] : []),
            ...questions.map((q) => ({ header: q.label, key: `q_${q.key}`, width: 20 })),
            { header: 'Contact', key: 'contact', width: 22 }, { header: 'Note', key: 'note', width: 30 }, { header: 'Signed up', key: 'created_at', width: 20 }],
            rows: rows.map((r) => ({ ...r, property: r.properties?.name ?? '', created_at: fmtDateTime(r.created_at),
              ...Object.fromEntries(questions.map((q) => [`q_${q.key}`, showAnswer(q, r.answers?.[q.key])])) })) }] }).catch((e) => toast.error(errMsg(e)))}><Download />Excel</Button></div>} />
        <DataTable rows={rows} columns={cols} loading={q.isLoading} error={q.error} onRetry={q.refetch} rowKey={(r) => r.id}
          search={(r) => `${r.full_name} ${r.department ?? ''} ${r.properties?.name ?? ''}`} empty={<EmptyState icon={Users} title="No sign-ups yet" />} />
      </Card>
    </div>
  )
}

type Photo = { id: string; url: string; caption: string | null; sort_order: number; is_public: boolean }
type View = 'all' | 'public' | 'hidden'

/** Photo gallery of an event. Committee members choose which photos visitors see on the website. */
export function EventPhotos({ ev, canManage }: { ev: { id: string; name: string; is_public: boolean; watermark?: Partial<WatermarkDesign> | null }; canManage: boolean }) {
  const confirm = useConfirm()
  const [busy, setBusy] = useState<string | null>(null)
  const [view, setView] = useState<View>('all')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const q = useQuery({ queryKey: ['event-photos', ev.id], queryFn: async () =>
    unwrap(await supabase.from('event_photos').select('*').eq('event_id', ev.id).order('sort_order').order('created_at')) as Photo[] })
  const done = () => { setSelected(new Set()); void q.refetch() }
  const setPublic = useAction(async (a: { ids: string[]; value: boolean }) => unwrap(await supabase.from('event_photos').update({ is_public: a.value }).in('id', a.ids).select('id')),
    { invalidate: [['event-photos', ev.id]], onDone: done })
  const remove = useAction(async (ids: string[]) => {
    // Note the files first (the originals' list goes with the rows), then delete the files too.
    const shown = (q.data ?? []).filter((p) => ids.includes(p.id)).map((p) => shownPath(p.url))
    const originals = ((await supabase.from('event_photo_originals').select('path').in('photo_id', ids)).data ?? []).map((o) => o.path as string)
    const r = unwrap(await supabase.from('event_photos').delete().in('id', ids).select('id'))
    await removeFiles([...shown, ...originals])
    return r
  },
    { success: 'Removed', invalidate: [['event-photos', ev.id]], onDone: done })
  const caption = useAction(async (a: { id: string; caption: string }) => unwrap(await supabase.from('event_photos').update({ caption: a.caption || null }).eq('id', a.id).select('id')), { invalidate: [['event-photos', ev.id]] })
  async function upload(files: FileList | null) {
    if (!files?.length) return
    const list = [...files]
    let ok = 0
    for (const [i, f] of list.entries()) {
      setBusy(`Uploading ${i + 1} of ${list.length}…`)
      try {
        const up = await uploadGalleryPhoto(ev.id, f, resolveDesign(ev.watermark, ev.name))
        const row = unwrap(await supabase.from('event_photos').insert({ event_id: ev.id, url: up.url, sort_order: 100 + (q.data?.length ?? 0) + i }).select('id').single()) as { id: string }
        await supabase.from('event_photo_originals').insert({ photo_id: row.id, event_id: ev.id, path: up.original }) // kept so a new design can be re-applied
        ok++
      } catch (e) { toast.error(`${f.name}: ${errMsg(e)}`) }
    }
    setBusy(null)
    if (ok) toast.success(`${ok} photo${ok > 1 ? 's' : ''} added. They are hidden until you choose to show them on the website.`)
    void q.refetch()
  }
  const photos = q.data ?? []
  const onSite = photos.filter((p) => p.is_public).length
  const shown = photos.filter((p) => view === 'all' || (view === 'public') === p.is_public)
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const ids = [...selected]
  const working = setPublic.isPending || remove.isPending
  return (
    <Card>
      <CardHeader title="Photo gallery"
        description={!photos.length ? 'Photos you add start hidden; choose which ones visitors see.'
          : `${onSite} of ${photos.length} shown on the website${ev.is_public ? '' : ' once the event is made public'}. Tap the badge on a photo to show or hide it.`}
        action={canManage && <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-full bg-ink px-4 text-sm font-semibold text-white hover:bg-brand-700">
          <ImagePlus className="size-4" />{busy ?? 'Add photos'}
          <input type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" disabled={!!busy} onChange={(e) => { void upload(e.target.files); e.target.value = '' }} />
        </label>} />
      {!photos.length ? <EmptyState icon={ImagePlus} title="No photos yet" description="JPG, PNG or WebP up to 25 MB each. You can pick several at once. Every photo gets this event's watermark (Watermark tab)." /> : (
        <>
          <div className="flex flex-wrap items-center gap-2 border-b border-stone-100 px-4 pb-3">
            {([['all', `All ${photos.length}`], ['public', `On website ${onSite}`], ['hidden', `Hidden ${photos.length - onSite}`]] as const).map(([k, label]) => (
              <button key={k} onClick={() => setView(k)} className={cn('rounded-full px-3 py-1.5 text-xs font-semibold cursor-pointer', view === k ? 'bg-ink text-white' : 'bg-stone-100 text-stone-700 hover:bg-stone-200')}>{label}</button>
            ))}
            {canManage && (
              <div className="ml-auto flex flex-wrap items-center gap-2">
                {selected.size > 0 ? (
                  <>
                    <span className="text-xs font-semibold text-stone-600">{selected.size} selected</span>
                    <Button size="sm" disabled={working} onClick={() => setPublic.mutate({ ids, value: true })}><Eye />Show on website</Button>
                    <Button size="sm" variant="outline" disabled={working} onClick={() => setPublic.mutate({ ids, value: false })}><EyeOff />Hide</Button>
                    <Button size="sm" variant="ghost" className="text-red-600" disabled={working}
                      onClick={async () => { if (await confirm({ title: `Delete ${selected.size} photo${selected.size > 1 ? 's' : ''}?`, description: 'They are removed from the gallery for good.', destructive: true, confirmLabel: 'Delete' })) remove.mutate(ids) }}><Trash2 />Delete</Button>
                    <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>
                  </>
                ) : <Button size="sm" variant="outline" onClick={() => setSelected(new Set(shown.map((p) => p.id)))}>Select all {shown.length}</Button>}
              </div>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-3 lg:grid-cols-4">
            {shown.map((p) => {
              const sel = selected.has(p.id)
              return (
                <div key={p.id} className="space-y-1.5">
                  <div className={cn('relative aspect-square overflow-hidden rounded-xl bg-stone-100 ring-offset-2', sel && 'ring-2 ring-brand-700')}>
                    <img src={p.url} alt={p.caption ?? ''} loading="lazy" onClick={() => canManage && toggle(p.id)}
                      className={cn('h-full w-full object-cover transition', canManage && 'cursor-pointer', !p.is_public && 'opacity-45 grayscale')} />
                    {canManage && (
                      <button onClick={() => toggle(p.id)} aria-label={sel ? 'Unselect photo' : 'Select photo'}
                        className={cn('absolute left-1.5 top-1.5 flex size-6 items-center justify-center rounded-md border-2 cursor-pointer', sel ? 'border-brand-700 bg-brand-700 text-white' : 'border-white bg-black/20 text-transparent hover:bg-black/40')}>
                        <Check className="size-4" />
                      </button>
                    )}
                    <button disabled={!canManage || working} onClick={() => setPublic.mutate({ ids: [p.id], value: !p.is_public })}
                      title={canManage ? (p.is_public ? 'Shown on the website: tap to hide' : 'Hidden: tap to show on the website') : undefined}
                      className={cn('absolute bottom-1.5 left-1.5 inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-semibold shadow-sm',
                        canManage && 'cursor-pointer', p.is_public ? 'bg-brand-700 text-white' : 'bg-white/95 text-stone-700')}>
                      {p.is_public ? <><Eye className="size-3.5" />On website</> : <><EyeOff className="size-3.5" />Hidden</>}
                    </button>
                    {canManage && <button className="absolute right-1.5 top-1.5 rounded-full bg-white/90 p-1.5 text-red-600 hover:bg-white cursor-pointer" aria-label="Remove photo"
                      onClick={async () => { if (await confirm({ title: 'Remove this photo?', destructive: true, confirmLabel: 'Remove' })) remove.mutate([p.id]) }}><Trash2 className="size-4" /></button>}
                  </div>
                  {canManage ? <Input defaultValue={p.caption ?? ''} placeholder="Caption (optional)" className="h-8 text-xs" maxLength={200}
                    onBlur={(e) => { if (e.target.value !== (p.caption ?? '')) caption.mutate({ id: p.id, caption: e.target.value.trim() }) }} />
                    : p.caption && <p className="text-xs text-stone-600">{p.caption}</p>}
                </div>
              )
            })}
            {!shown.length && <p className="col-span-full py-10 text-center text-sm text-stone-500">No photos here.</p>}
          </div>
        </>
      )}
    </Card>
  )
}
