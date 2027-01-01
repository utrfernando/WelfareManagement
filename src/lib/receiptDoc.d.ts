import type { jsPDF } from 'jspdf'

export type DocItem = { name: string; detail?: string; qty: number; unit?: number; total: number }
export type ReceiptData = { orgName: string; receiptNo: string; orderNo: string; date: string; customer: string; method: string; amount: number
  items: DocItem[]; department?: string | null; email?: string | null; seller?: string | null; receivedBy?: string | null }

/** Draws the receipt: customer and office copies. */
export function buildReceipt(r: ReceiptData): Promise<jsPDF>
export type InvoiceData = { orgName: string; invoiceNo: string; orderNo: string; date: string; customer: string; email?: string | null; department?: string | null
  seller?: string | null; items: DocItem[]; total: number; sponsor?: { name: string; amount: number } | null; paid?: { receiptNo: string; date: string } | null
  /** Set on a sponsor's bill: who the order is for. `sponsor.amount` is then the buyer's part. */
  billFor?: string }

/** Draws the invoice: amount due, or settled when it is paid. */
export function buildInvoice(r: InvoiceData): Promise<jsPDF>
/** Addresses to copy from the receipt_cc setting, without repeats, bad entries or the buyer. */
export function copyTo(list: unknown, buyer: string): string[]
/** Wording of the payment email from the receipt_email setting, with the standard text for empty parts. */
export function emailText(v: unknown): { intro: string; closing: string; sign_off: string }
/** Writes text so none of it is lost (shrinks, then wraps at 9 pt spacing); returns the number of lines. */
export function fitText(doc: jsPDF, text: string, x: number, y: number, width: number, size: number, style?: 'normal' | 'bold', min?: number): number
