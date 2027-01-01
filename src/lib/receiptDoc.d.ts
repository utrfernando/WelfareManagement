import type { jsPDF } from 'jspdf'

export type DocItem = { name: string; detail?: string; qty: number; unit?: number; total: number }
export type ReceiptData = { orgName: string; receiptNo: string; orderNo: string; date: string; customer: string; method: string; amount: number
  items: DocItem[]; department?: string | null; email?: string | null; seller?: string | null; receivedBy?: string | null }

/** Draws the receipt: customer and office copies, or the customer's alone (copies: 1). */
export function buildReceipt(r: ReceiptData, opts?: { copies?: 1 | 2 }): Promise<jsPDF>
/** Addresses to copy from the receipt_cc setting, without repeats, bad entries or the buyer. */
export function copyTo(list: unknown, buyer: string): string[]
/** Writes text so none of it is lost (shrinks, then wraps at 9 pt spacing); returns the number of lines. */
export function fitText(doc: jsPDF, text: string, x: number, y: number, width: number, size: number, style?: 'normal' | 'bold', min?: number): number
