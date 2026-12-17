import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ImagePlus, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/lib/auth'
import { HeadOfficeOnly, useNotHeadOffice } from '@/components/Property'
import { publicUrl, supabase, unwrap, uploadFile } from '@/lib/supabase'
import { useAction, useEventsList } from '@/lib/hooks'
import { Badge, Button, Card, DataTable, Dialog, Field, Input, Notice, PageHeader, Select, StatusBadge, Tabs, TabsContent, TabsList, TabsTrigger, Textarea, type Column } from '@/components/ui'
import { SimpleCrud } from '@/components/SimpleCrud'
import { errMsg, money } from '@/lib/utils'

export type Product = {
  id: string; code: string; name: string; slug: string; category_id: string; description: string | null; purchase_cost: number; public_price: number
  member_price: number | null; promo_price: number | null; promo_start: string | null; promo_end: string | null; status: string; event_id: string | null
  low_stock_threshold: number; product_categories?: { name: string }; product_variants?: { stock_qty: number; reserved_qty: number }[]; product_images?: { id: string; url: string; sort_order: number }[]
}

export default function Products() {
  const { can } = useAuth()
  const elsewhere = useNotHeadOffice()  // merchandise is Head Office's
  const q = useQuery({ queryKey: ['products'], enabled: !elsewhere, queryFn: async () =>
    unwrap(await supabase.from('products').select('*, product_categories(name), product_variants(stock_qty, reserved_qty), product_images(id, url, sort_order)').order('name')) as Product[] })
  const [editing, setEditing] = useState<Product | 'new' | null>(null)
  const cols: Column<Product>[] = [
    { key: 'p', header: 'Product', sortValue: (p) => p.name, cell: (p) => (
      <div className="flex items-center gap-3">
        {p.product_images?.[0] ? <img src={p.product_images.sort((a, b) => a.sort_order - b.sort_order)[0]!.url} alt="" className="size-10 rounded object-cover" /> : <div className="size-10 rounded bg-stone-100" />}
        <div><p className="font-medium">{p.name}</p><p className="text-xs text-stone-500">{p.code} · {p.product_categories?.name}</p></div></div>) },
    { key: 'price', header: 'Prices', cell: (p) => <div className="num text-xs"><p>Public {money(p.public_price)}</p>{p.member_price && <p className="text-brand-700">Member {money(p.member_price)}</p>}{p.promo_price && <p className="text-gold-600">Promo {money(p.promo_price)}</p>}</div> },
    { key: 'cost', header: 'Avg. cost', hideOnMobile: true, cell: (p) => <span className="num text-xs">{money(p.purchase_cost)}</span> },
    { key: 'stock', header: 'Available', sortValue: (p) => (p.product_variants ?? []).reduce((s, v) => s + v.stock_qty - v.reserved_qty, 0), cell: (p) => {
      const a = (p.product_variants ?? []).reduce((s, v) => s + v.stock_qty - v.reserved_qty, 0)
      return <Badge tone={a <= p.low_stock_threshold ? 'red' : 'green'}>{a} in stock</Badge> } },
    { key: 's', header: 'Status', cell: (p) => <StatusBadge status={p.status} /> },
  ]
  if (elsewhere) return <div><PageHeader title="Products" description="Merchandise catalogue. Stock levels change only through Inventory movements and orders." /><HeadOfficeOnly name={elsewhere} what="Merchandise products" /></div>
  return (
    <div>
      <PageHeader title="Products" description="Merchandise catalogue. Stock levels change only through Inventory movements and orders."
        actions={can('merchandise', 'create') && <Button onClick={() => setEditing('new')}><Plus />New product</Button>} />
      <Card><DataTable rows={q.data} columns={cols} loading={q.isLoading} error={q.error} rowKey={(p) => p.id} onRowClick={can('merchandise', 'edit') ? setEditing : undefined}
        search={(p) => `${p.name} ${p.code} ${p.product_categories?.name}`} /></Card>
      {editing && <ProductDialog product={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  )
}

function ProductDialog({ product, onClose }: { product: Product | null; onClose: () => void }) {
  const cats = useQuery({ queryKey: ['product-cats'], queryFn: async () => unwrap(await supabase.from('product_categories').select('*').order('sort_order')) })
  const events = useEventsList()
  const [id, setId] = useState(product?.id ?? null)
  const save = useAction(async (f: Record<string, string>) => {
    const row = { code: f.code!.trim().toUpperCase(), name: f.name!.trim(), category_id: f.category_id, description: f.description || null,
      public_price: Number(f.public_price), member_price: f.member_price ? Number(f.member_price) : null, promo_price: f.promo_price ? Number(f.promo_price) : null,
      promo_start: f.promo_start || null, promo_end: f.promo_end || null, status: f.status, event_id: f.event_id || null, low_stock_threshold: Number(f.low_stock_threshold || 5) }
    if (row.member_price && row.member_price > row.public_price) throw new Error('Member price should not exceed the public price')
    if (id) { unwrap(await supabase.from('products').update(row).eq('id', id).select('id')); return id }
    const slug = row.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + row.code.toLowerCase()
    const r = unwrap(await supabase.from('products').insert({ ...row, slug }).select('id').single())
    unwrap(await supabase.from('product_variants').insert({ product_id: r.id, sku: `${row.code}-STD` }).select('id'))
    return r.id as string
  }, { success: 'Product saved', invalidate: [['products']], onDone: (newId) => { if (!id) { setId(newId); toast.info('Now add sizes/colours and images, then stock it in Inventory.') } else onClose() } })
  const p = product
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={p ? `Edit ${p.name}` : id ? 'Product created' : 'New product'} wide
      footer={<><Button variant="outline" onClick={onClose}>Close</Button><Button form="product-form" loading={save.isPending}>Save details</Button></>}>
      <Tabs defaultValue="details">
        <TabsList><TabsTrigger value="details">Details & pricing</TabsTrigger>{id && <TabsTrigger value="variants">Sizes & colours</TabsTrigger>}{id && <TabsTrigger value="images">Images</TabsTrigger>}</TabsList>
        <TabsContent value="details" forceMount className="data-[state=inactive]:hidden">
          <form id="product-form" className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>) }}>
            <Field label="Product name" required><Input name="name" defaultValue={p?.name} required /></Field>
            <Field label="Product code" required hint="A–Z, 0–9 and dashes"><Input name="code" defaultValue={p?.code} required pattern="[A-Za-z0-9\-]{2,30}" /></Field>
            <Field label="Category" required><Select key={cats.data ? 'ready' : 'loading'} name="category_id" defaultValue={p?.category_id} required>{(cats.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
            <Field label="Status"><Select name="status" defaultValue={p?.status ?? 'draft'}><option value="draft">Draft (hidden)</option><option value="active">Active (in store)</option><option value="archived">Archived</option></Select></Field>
            <Field label="Public price (Rs.)" required><Input name="public_price" type="number" step="0.01" min="0.01" defaultValue={p?.public_price} required /></Field>
            <Field label="Member price (Rs.)" hint="Blank = no member price. Only for verified members."><Input name="member_price" type="number" step="0.01" min="0.01" defaultValue={p?.member_price ?? ''} /></Field>
            <Field label="Promotional price (Rs.)" hint="Applies to everyone when cheaper"><Input name="promo_price" type="number" step="0.01" min="0.01" defaultValue={p?.promo_price ?? ''} /></Field>
            <div className="grid grid-cols-2 gap-2"><Field label="Promo from"><Input name="promo_start" type="date" defaultValue={p?.promo_start ?? ''} /></Field><Field label="Promo to"><Input name="promo_end" type="date" defaultValue={p?.promo_end ?? ''} /></Field></div>
            <Field label="Related event" hint="Sales show in that event's finances"><Select key={events.data ? 'ready' : 'loading'} name="event_id" defaultValue={p?.event_id ?? ''}><option value="">None</option>{(events.data ?? []).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select></Field>
            <Field label="Low-stock alert at"><Input name="low_stock_threshold" type="number" min={0} defaultValue={p?.low_stock_threshold ?? 5} /></Field>
            <Field label="Description" className="sm:col-span-2"><Textarea name="description" defaultValue={p?.description ?? ''} rows={3} /></Field>
            <div className="sm:col-span-2"><Notice>Purchase cost is tracked automatically as a weighted average each time you add stock in Inventory.</Notice></div>
          </form>
        </TabsContent>
        {id && <TabsContent value="variants">
          <SimpleCrud table="product_variants" title="Variant" filter={{ product_id: id }} canEdit order="sku"
            fields={[{ name: 'sku', label: 'SKU', required: true }, { name: 'size', label: 'Size', hint: 'XS, S, M, L, XL…' }, { name: 'colour', label: 'Colour' },
              { name: 'low_stock_threshold', label: 'Low-stock alert at', type: 'number', step: '1', hint: 'Blank = product default' }, { name: 'is_active', label: 'Available for sale', type: 'checkbox', default: true }]}
            columns={[{ key: 'sku', header: 'SKU', cell: (r) => <b>{r.sku as string}</b> }, { key: 'v', header: 'Variant', cell: (r) => [r.size, r.colour].filter(Boolean).join(' / ') || 'Standard' },
              { key: 'st', header: 'On hand', cell: (r) => String(r.stock_qty) }, { key: 'rs', header: 'Reserved', cell: (r) => String(r.reserved_qty) },
              { key: 'a', header: 'Active', cell: (r) => <StatusBadge status={r.is_active ? 'active' : 'inactive'} /> }]} />
        </TabsContent>}
        {id && <TabsContent value="images"><Images productId={id} /></TabsContent>}
      </Tabs>
    </Dialog>
  )
}

function Images({ productId }: { productId: string }) {
  const q = useQuery({ queryKey: ['product-images', productId], queryFn: async () => unwrap(await supabase.from('product_images').select('*').eq('product_id', productId).order('sort_order')) })
  const [busy, setBusy] = useState(false)
  const del = useAction(async (id: string) => unwrap(await supabase.from('product_images').delete().eq('id', id).select('id')), { invalidate: [['product-images', productId], ['products']] })
  async function add(files: FileList | null) {
    if (!files) return
    setBusy(true)
    try {
      for (const [i, f] of [...files].entries()) {
        const url = publicUrl('product-images', await uploadFile('product-images', productId, f))
        unwrap(await supabase.from('product_images').insert({ product_id: productId, url, sort_order: (q.data?.length ?? 0) + i }).select('id'))
      }
      await q.refetch()
    } catch (e) { toast.error(errMsg(e)) } finally { setBusy(false) }
  }
  return (
    <div className="space-y-3">
      <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border-2 border-dashed border-stone-300 p-6 text-sm text-stone-600 hover:bg-stone-50">
        <ImagePlus className="size-5" />{busy ? 'Uploading…' : 'Add images (JPG/PNG/WebP, max 5 MB each)'}
        <input type="file" accept="image/*" multiple className="sr-only" onChange={(e) => add(e.target.files)} disabled={busy} />
      </label>
      <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">{(q.data ?? []).map((img) => (
        <div key={img.id} className="group relative"><img src={img.url} alt="" className="aspect-square w-full rounded-lg object-cover" />
          <button onClick={() => del.mutate(img.id)} className="absolute right-1 top-1 rounded bg-white/90 p-1 text-red-600 opacity-0 group-hover:opacity-100 cursor-pointer" aria-label="Remove image"><Trash2 className="size-4" /></button></div>))}</div>
    </div>
  )
}
