import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Stamp } from 'lucide-react'
import { toast } from 'sonner'
import { supabase, unwrap } from '@/lib/supabase'
import { Button, Card, CardHeader, Checkbox, Field, Input, Notice, Select, useConfirm } from '@/components/ui'
import { errMsg } from '@/lib/utils'
import { DEFAULT_ORGANIZER, findOriginal, FONTS, loadTitleImage, reapplyWatermark, renderWatermarked, resolveDesign, toCanvas, uploadTitleImage, type WatermarkDesign } from '@/lib/watermark'

type Ev = { id: string; name: string; banner_url: string | null; watermark?: Partial<WatermarkDesign> | null }

/** Design the watermark burned into this event's photos and banner, with a live preview. */
export function WatermarkDesigner({ ev, canManage }: { ev: Ev; canManage: boolean }) {
  const qc = useQueryClient()
  const confirm = useConfirm()
  const [d, setD] = useState<WatermarkDesign>(() => resolveDesign(ev.watermark, ev.name))
  const [saving, setSaving] = useState(false)
  const [progress, setProgress] = useState<string | null>(null)
  const [titleBusy, setTitleBusy] = useState(false)
  async function onTitleImage(file?: File) {
    if (!file) return
    setTitleBusy(true)
    try { set('title_image', await uploadTitleImage(file)) } catch (e) { toast.error(errMsg(e)) } finally { setTitleBusy(false) }
  }
  const set = <K extends keyof WatermarkDesign>(k: K, v: WatermarkDesign[K]) => setD((x) => ({ ...x, [k]: v }))
  const canvasRef = useRef<HTMLCanvasElement>(null)

  const count = useQuery({ queryKey: ['event-photos-count', ev.id], queryFn: async () =>
    (await supabase.from('event_photos').select('id', { count: 'exact', head: true }).eq('event_id', ev.id)).count ?? 0 })
  // A clean photo of this event to preview on (falls back to a plain background).
  const sample = useQuery({ queryKey: ['wm-sample', ev.id], staleTime: Infinity, queryFn: async () => {
    const first = (await supabase.from('event_photos').select('id,url').eq('event_id', ev.id).order('sort_order').limit(1)).data?.[0]
    const known = first ? (await supabase.from('event_photo_originals').select('path').eq('photo_id', first.id).maybeSingle()).data?.path : undefined
    const src = first?.url ?? ev.banner_url
    if (!src) return null
    try { return (await findOriginal(src, known ?? (first ? undefined : ev.watermark?.banner_original))).blob } catch { return null }
  } })

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const el = canvasRef.current
      if (!el) return
      let img: { canvas: HTMLCanvasElement; w: number; h: number }
      if (sample.data) img = await toCanvas(sample.data, 1400)
      else {
        const c = document.createElement('canvas'); c.width = 1400; c.height = 900
        const g = c.getContext('2d')!; const grad = g.createLinearGradient(0, 0, 1400, 900)
        grad.addColorStop(0, '#7a1414'); grad.addColorStop(1, '#2b0d0d'); g.fillStyle = grad; g.fillRect(0, 0, 1400, 900)
        img = { canvas: c, w: 1400, h: 900 }
      }
      await document.fonts?.ready
      const titleImg = await loadTitleImage(d).catch(() => null)
      if (cancelled) return
      const copy = document.createElement('canvas') // the badge draws on the photo itself, so work on a copy
      copy.width = img.w; copy.height = img.h
      copy.getContext('2d')!.drawImage(img.canvas, 0, 0)
      const out = renderWatermarked(copy, d, titleImg)
      el.width = out.width; el.height = out.height
      el.getContext('2d')!.drawImage(out, 0, 0)
    })()
    return () => { cancelled = true }
  }, [d, sample.data])

  async function save(apply: boolean) {
    const n = (count.data ?? 0) + (ev.banner_url ? 1 : 0)
    if (apply && !(await confirm({ title: `Apply this watermark to ${n} image${n === 1 ? '' : 's'}?`, description: 'Each photo is made again from its original with the new design. It can take a few minutes; keep this page open.', confirmLabel: 'Apply' }))) return
    setSaving(true)
    try {
      const design = { ...d, banner_original: ev.watermark?.banner_original }
      unwrap(await supabase.from('events').update({ watermark: design }).eq('id', ev.id).select('id'))
      if (apply) {
        const r = await reapplyWatermark(ev, design, (done, total) => setProgress(`Applying ${done} of ${total}…`))
        if (r.failed.length) toast.error(`${r.failed.length} of ${r.total} could not be updated: ${r.failed[0]}`)
        else toast.success(`Watermark applied to ${r.total} image${r.total === 1 ? '' : 's'}`)
      } else toast.success('Watermark design saved. New photos will use it.')
      await qc.invalidateQueries({ queryKey: ['event', ev.id] })
      await qc.invalidateQueries({ queryKey: ['event-photos', ev.id] })
    } catch (e) { toast.error(errMsg(e)) } finally { setSaving(false); setProgress(null) }
  }

  return (
    <Card>
      <CardHeader title="Photo watermark" description="Burned into every photo and the banner of this event, so it stays on any copy someone downloads." />
      <div className="grid gap-6 p-5 pt-0 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-2">
          <canvas ref={canvasRef} className="w-full rounded-xl bg-stone-100" aria-label="Watermark preview" />
          <p className="text-xs text-stone-500">{sample.data ? 'Preview on a photo from this event.' : 'Preview. Add photos to see it on one of them.'}</p>
        </div>
        <fieldset disabled={!canManage || saving} className="space-y-3">
          <Checkbox label="Add a watermark to this event's photos" checked={d.enabled} onChange={(e) => set('enabled', e.currentTarget.checked)} />
          <Field label="Style"><Select value={d.style} onChange={(e) => set('style', e.target.value as WatermarkDesign['style'])}>
            <option value="bar">Footer bar under the photo (magazine style)</option><option value="badge">Corner badge on the photo</option></Select></Field>
          <Field label="Title picture" hint="Optional. A PNG with a transparent background, such as the title lettering from the event poster. It replaces the typed title.">
            {d.title_image ? (
              <div className="flex items-center gap-3">
                <img src={d.title_image} alt="Title picture" className="h-12 max-w-[200px] rounded bg-stone-800 object-contain p-1" />
                <Button type="button" size="sm" variant="outline" onClick={() => set('title_image', null)}>Use typed title</Button>
              </div>
            ) : <Input type="file" accept="image/png,image/webp" disabled={titleBusy} onChange={(e) => { void onTitleImage(e.target.files?.[0]); e.target.value = '' }} />}
          </Field>
          {!d.title_image && <Field label="Title" hint="The event name, or anything you like"><Input value={d.title} maxLength={80} onChange={(e) => set('title', e.target.value)} /></Field>}
          {d.style === 'bar' && <Field label="Photographer credit" hint="Leave empty for none"><Input value={d.photographer} maxLength={80} placeholder="Photography by: …" onChange={(e) => set('photographer', e.target.value)} /></Field>}
          <Field label={d.style === 'bar' ? 'Organizer line' : 'Second line'} hint="Leave empty for none">
            <Input value={d.line} maxLength={120} onChange={(e) => set('line', e.target.value)} />
            {d.line !== DEFAULT_ORGANIZER && <button type="button" className="mt-1 text-xs font-medium text-brand-700 hover:underline cursor-pointer" onClick={() => set('line', DEFAULT_ORGANIZER)}>Use “{DEFAULT_ORGANIZER}”</button>}
          </Field>
          <Field label="Font"><Select value={d.font} onChange={(e) => set('font', e.target.value as WatermarkDesign['font'])}>
            {Object.entries(FONTS).map(([k, f]) => <option key={k} value={k}>{f.label}</option>)}</Select></Field>
          {d.style === 'bar' ? (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Website" hint="Empty for none"><Input value={d.website} maxLength={60} onChange={(e) => set('website', e.target.value)} /></Field>
              <Field label="Box on the right" hint="Empty for none"><Input value={d.box_text} maxLength={40} onChange={(e) => set('box_text', e.target.value)} /></Field>
            </div>
          ) : <div className="grid grid-cols-2 gap-3">
            <Field label="Text colour"><Select value={d.color} onChange={(e) => set('color', e.target.value as WatermarkDesign['color'])}><option value="gold">Poster gold</option><option value="white">White</option></Select></Field>
            <Field label="Background"><Select value={d.background} onChange={(e) => set('background', e.target.value as WatermarkDesign['background'])}><option value="dark">Dark band</option><option value="light">Light band</option><option value="none">None (shadow)</option></Select></Field>
            <Field label="Position"><Select value={d.position} onChange={(e) => set('position', e.target.value as WatermarkDesign['position'])}>
              <option value="br">Bottom right</option><option value="bc">Bottom centre</option><option value="bl">Bottom left</option><option value="tr">Top right</option><option value="tl">Top left</option></Select></Field>
            <Field label="Size"><Select value={d.size} onChange={(e) => set('size', e.target.value as WatermarkDesign['size'])}><option value="s">Small</option><option value="m">Medium</option><option value="l">Large</option></Select></Field>
          </div>}
          <Checkbox label="Show the UGA Arena logo" checked={d.logo} onChange={(e) => set('logo', e.currentTarget.checked)} />
          {canManage ? (
            <div className="flex flex-wrap gap-2 pt-2">
              <Button onClick={() => save(true)} loading={saving && !!progress}><Stamp />{progress ?? `Save and apply to ${(count.data ?? 0) + (ev.banner_url ? 1 : 0)} images`}</Button>
              <Button variant="outline" onClick={() => save(false)} loading={saving && !progress}>Save for new photos only</Button>
            </div>
          ) : <Notice>Only people who manage this event can change its watermark.</Notice>}
        </fieldset>
      </div>
    </Card>
  )
}
