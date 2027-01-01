/* Receipts and invoices for an order, shared by the Staff sales and Order detail screens. */
import { rpc, supabase, unwrap } from './supabase'
import { invoicePdf, receiptPdf } from './export'
import { fmtDate, titleCase } from './utils'

export type DocOrder = {
  id: string; order_no: string; customer_name: string; customer_email: string; department: string | null; total: number
  created_at: string; invoice_no: string | null; invoice_issued_at: string | null
  order_items: { product_name: string; size: string | null; colour: string | null; qty: number; unit_price: number; line_gross: number; line_total: number }[]
  payments: { status: string; method: string; amount: number; receipt_no: string | null; collected_at: string | null; verified_at: string | null; collector: { full_name: string } | null }[]
}
export const DOC_ORDER_SELECT = 'id, order_no, customer_name, customer_email, department, total, created_at, invoice_no, invoice_issued_at, order_items(product_name, size, colour, qty, unit_price, line_gross, line_total), payments(status, method, amount, receipt_no, collected_at, verified_at, collector:users!payments_collected_by_fkey(full_name))'

const items = (o: DocOrder) => o.order_items.map((i) => ({ name: i.product_name, detail: [i.size && `Size ${i.size}`, i.colour].filter(Boolean).join(' · ') || undefined, qty: i.qty, unit: Number(i.line_total) / i.qty, total: Number(i.line_total) }))
/** The items before the sponsor's part (and any discount) comes off. */
const fullPrice = (o: DocOrder) => items(o).map((i, n) => ({ ...i, unit: Number(o.order_items[n].unit_price), total: Number(o.order_items[n].line_gross) }))
export type SponsorShare = { order_id: string; order_no: string; customer_name: string; sponsor: string; amount: number; buyer_total: number; paid: boolean; paid_on: string | null; txn_no: string | null; txn_status: string | null }
/** Orders partly paid by a sponsor: all of them, or one. None until migration 0043 is run. */
export async function sponsorShares(order?: string): Promise<SponsorShare[]> {
  const { data, error } = await supabase.rpc('sponsor_shares', { p_order: order ?? null })
  if (error?.code === 'PGRST202') return []
  if (error) throw error
  return data as SponsorShare[]
}
export const verifiedPayment = (o: Pick<DocOrder, 'payments'>) => o.payments.find((p) => p.status === 'verified' && p.receipt_no)

export async function loadDocOrder(id: string) {
  return unwrap(await supabase.from('orders').select(DOC_ORDER_SELECT).eq('id', id).single()) as unknown as DocOrder
}

export async function printReceipt(o: DocOrder, orgName: string, seller?: string | null) {
  const p = verifiedPayment(o)
  if (!p) throw new Error('No payment has been recorded for this order yet')
  await receiptPdf({ orgName, receiptNo: p.receipt_no!, orderNo: o.order_no, date: fmtDate(p.collected_at ?? p.verified_at), customer: o.customer_name,
    department: o.department, email: o.customer_email, method: titleCase(p.method), amount: Number(p.amount), items: items(o), seller, receivedBy: p.collector?.full_name })
}

/** Assigns the invoice number on first print (kept for reprints), then downloads the PDF. */
export async function printInvoice(o: DocOrder, orgName: string, seller?: string | null) {
  const invoiceNo = o.invoice_no ?? await rpc<string>('issue_invoice', { p_order: o.id })
  const p = verifiedPayment(o)
  const share = (await sponsorShares(o.id))[0]
  await invoicePdf({ orgName, invoiceNo, orderNo: o.order_no, date: fmtDate(o.invoice_issued_at ?? new Date().toISOString()), customer: o.customer_name, email: o.customer_email,
    department: o.department, seller, total: Number(o.total), sponsor: share ? { name: share.sponsor, amount: Number(share.amount) } : null,
    items: share ? fullPrice(o) : items(o), paid: p ? { receiptNo: p.receipt_no!, date: fmtDate(p.collected_at ?? p.verified_at) } : null })
  return invoiceNo
}

/** The sponsor's own bill for its share. Its reference is the order number plus the sponsor's initials, so invoice numbers are not used up. */
export async function printSponsorBill(s: SponsorShare, orgName: string) {
  const o = await loadDocOrder(s.order_id)
  const initials = s.sponsor.split(/\s+/).map((w) => w.replace(/[^a-z0-9]/gi, '').charAt(0)).join('').toUpperCase() || 'S'
  await invoicePdf({ orgName, invoiceNo: `${s.order_no}-${initials}`, orderNo: s.order_no, date: fmtDate(new Date().toISOString()), billFor: s.customer_name,
    customer: s.sponsor === 'Head Office' ? 'Head Office (Uga Resorts)' : s.sponsor, total: Number(s.amount), sponsor: { name: s.customer_name, amount: Number(s.buyer_total) }, items: fullPrice(o),
    paid: s.paid && s.txn_status === 'approved' ? { receiptNo: s.txn_no!, date: fmtDate(s.paid_on) } : null })
}
