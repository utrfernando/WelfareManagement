import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Search } from 'lucide-react'
import { supabase, unwrap } from '@/lib/supabase'
import { useAuth } from '@/lib/auth'
import { EmptyState, Input, LoadingBlock, Notice, Select } from '@/components/ui'
import { cn } from '@/lib/utils'
import { ProductCard, useDisplayPrice, useStoreProducts } from './shared'

export default function Shop() {
  const products = useStoreProducts()
  const cats = useQuery({ queryKey: ['store-cats'], queryFn: async () => unwrap(await supabase.from('store_categories').select('*').order('sort_order')) as { id: string; name: string; slug: string }[] })
  const [params, setParams] = useSearchParams()
  const cat = params.get('category') ?? ''
  const [q, setQ] = useState('')
  const [sort, setSort] = useState('name')
  const price = useDisplayPrice()
  const { customer } = useAuth()
  const list = (products.data ?? []).filter((p) => (!cat || p.category_slug === cat) && (!q || `${p.name} ${p.description ?? ''} ${p.code}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => sort === 'price' ? price(a) - price(b) : sort === '-price' ? price(b) - price(a) : a.name.localeCompare(b.name))
  return (
    <div className="mx-auto max-w-7xl px-4 pt-6 pb-20 sm:px-8">
      <h1 className="font-display text-[44px] leading-[0.95] font-extrabold text-ink sm:text-[64px]">Merchandise</h1>
      <p className="mt-3 text-lg text-stone-600">Official UGA Arena merchandise. All prices in LKR.</p>
      {customer?.member_claim && !customer.member_verified_at && <div className="mt-4"><Notice>Your membership is awaiting verification by the welfare committee. Member prices apply once verified.</Notice></div>}
      {customer?.member_verified_at && <div className="mt-4"><Notice>You are a verified member: member prices are shown where available.</Notice></div>}
      <div className="mt-10 flex flex-wrap gap-2">
        {[{ slug: '', name: 'All' }, ...(cats.data ?? [])].map((c) => (
          <button key={c.slug} onClick={() => setParams((p) => { if (c.slug) p.set('category', c.slug); else p.delete('category'); return p })}
            className={cn('h-10 rounded-full px-4 text-sm font-semibold transition-colors cursor-pointer', cat === c.slug ? 'bg-ink text-white' : 'bg-white text-ink hover:bg-ink/10')}>{c.name}</button>
        ))}
      </div>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative sm:w-80"><Search className="absolute left-3.5 top-3 size-4 text-stone-500" /><Input className="rounded-full border-transparent pl-10" placeholder="Search products" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search products" /></div>
        <Select className="w-auto rounded-full border-transparent sm:ml-auto" value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort"><option value="name">Name</option><option value="price">Price: low to high</option><option value="-price">Price: high to low</option></Select>
      </div>
      <div className="mt-10">
        {products.isLoading ? <LoadingBlock rows={6} /> : !list.length ? <div className="rounded-[24px] bg-white"><EmptyState title="No products found" description="Try another category or search term." /></div> : (
          <div className="grid grid-cols-2 gap-x-4 gap-y-8 md:grid-cols-3 lg:grid-cols-4">{list.map((p) => <ProductCard key={p.id} p={p} />)}</div>
        )}
      </div>
    </div>
  )
}
