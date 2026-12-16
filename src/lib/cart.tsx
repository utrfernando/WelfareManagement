import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'

/* The cart only stores variant ids and quantities. Prices shown are indicative:
   the database recalculates every price (public / member / promo) at checkout. */
export type CartLine = { variant_id: string; product_id: string; name: string; slug: string; size: string | null; colour: string | null; qty: number; unit_price: number; image_url: string | null }
type CartCtx = { lines: CartLine[]; count: number; subtotal: number; add: (l: CartLine) => void; setQty: (variant: string, qty: number) => void; remove: (variant: string) => void; clear: () => void }
const Ctx = createContext<CartCtx | null>(null)
const KEY = 'welfarehub-cart'

export function CartProvider({ children }: { children: ReactNode }) {
  const [lines, setLines] = useState<CartLine[]>(() => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') } catch { return [] } })
  useEffect(() => { localStorage.setItem(KEY, JSON.stringify(lines)) }, [lines])
  const value = useMemo<CartCtx>(() => ({
    lines,
    count: lines.reduce((s, l) => s + l.qty, 0),
    subtotal: lines.reduce((s, l) => s + l.qty * l.unit_price, 0),
    add: (l) => setLines((ls) => {
      const ex = ls.find((x) => x.variant_id === l.variant_id)
      return ex ? ls.map((x) => x.variant_id === l.variant_id ? { ...x, qty: Math.min(100, x.qty + l.qty) } : x) : [...ls, l]
    }),
    setQty: (v, q) => setLines((ls) => ls.map((x) => x.variant_id === v ? { ...x, qty: Math.max(1, Math.min(100, q)) } : x)),
    remove: (v) => setLines((ls) => ls.filter((x) => x.variant_id !== v)),
    clear: () => setLines([]),
  }), [lines])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
export function useCart() {
  const c = useContext(Ctx)
  if (!c) throw new Error('useCart outside CartProvider')
  return c
}
