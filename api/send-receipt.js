// When a payment is recorded, emails the paid invoice (PDF attached) to the buyer, from the organisation's own Microsoft 365
// mailbox through Microsoft Graph.
//
// It has no database key: it calls the database as the signed-in person whose token arrives with
// the request, and claim_receipt_email() (migration 0040) decides who may send, to which address,
// and that an automatic email goes out once. The invoice is drawn here from the database's
// figures; nothing in the email comes from the browser except a corrected address.
//
// Settings (Vercel > Project > Settings > Environment Variables; never in the code):
//   MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET   the Microsoft Entra app allowed to send
//   RECEIPT_FROM                                    the mailbox it sends from
// Who is copied, whether it sends automatically and the wording are set on the website (System settings > Payment emails).
// Until all four are set, nothing is sent and the website carries on as before.
import { buildInvoice, copyTo, emailText } from '../src/lib/receiptDoc.js'

export const config = { maxDuration: 30 }

const envUrl = (process.env.VITE_SUPABASE_URL || '').trim()
const envKey = (process.env.VITE_SUPABASE_PUBLISHABLE_KEY || '').trim()
const SUPABASE_URL = /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(envUrl) ? envUrl : 'https://ifytvyavdxgyiphavsgn.supabase.co'
const SUPABASE_KEY = envKey.startsWith('sb_publishable_') && envKey !== 'sb_publishable_xxx' ? envKey : 'sb_publishable_CB0e7hd9aORW-O-nwicAAQ_me8VbQxK'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const rs = (v) => `Rs. ${Number(v).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const title = (s) => String(s).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
const day = (d, month) => new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month, year: 'numeric', timeZone: 'Asia/Colombo' })
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

async function rpc(auth, fn, args) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: 'POST', signal: AbortSignal.timeout(8000),
    headers: { apikey: SUPABASE_KEY, authorization: auth, 'content-type': 'application/json' }, body: JSON.stringify(args) })
  const text = await res.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { /* not JSON */ }
  if (!res.ok) throw Object.assign(new Error(data?.message || 'The database did not answer'), { status: res.status === 401 || res.status === 403 ? res.status : 400 })
  return data
}

/** The website's payment email settings (who is copied, automatic sending, wording); standard ones if they can't be read. */
async function mailSettings(auth) {
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/system_settings?key=in.(receipt_cc,receipt_email)&select=key,value`, { signal: AbortSignal.timeout(8000), headers: { apikey: SUPABASE_KEY, authorization: auth } })
    if (!res.ok) throw new Error(String(res.status))
    return Object.fromEntries((await res.json()).map((s) => [s.key, s.value]))
  } catch (e) { console.error('send-receipt: could not read the email settings:', e.message); return {} }
}

/** The order's invoice number and date; the number is assigned now if it has none yet, and kept after that. */
async function invoiceOf(auth, order) {
  const no = await rpc(auth, 'issue_invoice', { p_order: order })
  const res = await fetch(`${SUPABASE_URL}/rest/v1/orders?id=eq.${order}&select=invoice_issued_at`, { signal: AbortSignal.timeout(8000), headers: { apikey: SUPABASE_KEY, authorization: auth } })
  const at = res.ok ? (await res.json())[0]?.invoice_issued_at : null
  if (!no || !at) throw new Error('The invoice number could not be read. Try again.')
  return { no, at }
}

/** The part of the order a sponsor pays (migration 0043), if any. */
async function sponsorOf(auth, order) {
  const s = (await rpc(auth, 'sponsor_shares', { p_order: order }))?.[0]
  return s ? { name: s.sponsor, amount: Number(s.amount) } : null
}

/** An error whose text is safe to show to staff; the details go to the Vercel log. */
const mailError = (shown, detail) => { console.error('send-receipt:', shown, detail); return new Error(shown) }

async function graphToken(env) {
  const res = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(env.tenant)}/oauth2/v2.0/token`, { method: 'POST', signal: AbortSignal.timeout(8000),
    body: new URLSearchParams({ client_id: env.client, client_secret: env.secret, scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' }) })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data.access_token) throw mailError('Microsoft refused the sign-in. Check MS_TENANT_ID, MS_CLIENT_ID and MS_CLIENT_SECRET (the secret may have expired).', data.error_codes ?? res.status)
  return data.access_token
}

async function sendMail(env, token, message) {
  const res = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(env.from)}/sendMail`, { method: 'POST', signal: AbortSignal.timeout(12000),
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ message, saveToSentItems: true }) })
  if (res.ok) return
  const code = (await res.json().catch(() => ({})))?.error?.code
  if (res.status === 403) throw mailError('Microsoft did not allow sending from this mailbox. Check the Mail.Send permission and its admin consent.', code)
  if (res.status === 404) throw mailError('The sending mailbox was not found. Check RECEIPT_FROM.', code)
  if (res.status === 429) throw mailError('Too many emails were sent just now. Try again in a few minutes.', code)
  throw mailError('The email could not be sent. Try again later.', code ?? res.status)
}

export function emailHtml(r, text = emailText()) {
  const para = (s) => esc(s).replace(/\r?\n/g, '<br>')
  const row = (k, v) => v ? `<tr><td style="padding:7px 16px 7px 0;color:#6b6f6c;white-space:nowrap;vertical-align:top">${esc(k)}</td><td style="padding:7px 0;color:#0d0f0e;font-weight:600">${v}</td></tr>` : ''
  const items = r.items.map((i) => `${esc([i.name, i.size && `Size ${i.size}`, i.colour].filter(Boolean).join(' · '))} × ${Number(i.qty)}`).join('<br>')
  return `<div style="background:#f6f7f5;padding:24px 12px;font-family:Segoe UI,Arial,sans-serif;font-size:14px;line-height:1.5;color:#0d0f0e">
<table role="presentation" align="center" cellpadding="0" cellspacing="0" style="width:100%;max-width:560px;background:#ffffff;border-top:5px solid #f9c22e">
<tr><td style="padding:28px 28px 8px">
<p style="margin:0 0 16px">Dear ${esc(r.customer)},</p>
<p style="margin:0 0 20px">${para(text.intro)}</p>
<div style="background:#0f7745;color:#ffffff;padding:14px 18px;margin:0 0 16px"><span style="font-size:12px">Amount received</span><br><span style="font-size:24px;font-weight:700">${esc(rs(r.amount))}</span></div>
<table role="presentation" cellpadding="0" cellspacing="0" style="font-size:14px">
${row('Invoice no', esc(r.invoice_no))}${row('Receipt no', esc(r.receipt_no))}${row('Order no', esc(r.order_no))}${row('Date paid', esc(day(r.paid_at, 'long')))}${row('Item', items)}${row('Payment method', esc(title(r.method)))}${row('Received by', esc(r.received_by))}
</table>
<p style="margin:20px 0 20px">${para(text.closing)}<br><strong>${esc(text.sign_off)}</strong></p>
</td></tr>
<tr><td style="padding:14px 28px;border-top:1px solid #e4e6e3;color:#6b6f6c;font-size:12px">This is an automatic email. If any detail is incorrect, please reply to it.</td></tr>
</table></div>`
}

const settings = () => ({ tenant: process.env.MS_TENANT_ID?.trim(), client: process.env.MS_CLIENT_ID?.trim(), secret: process.env.MS_CLIENT_SECRET?.trim(), from: process.env.RECEIPT_FROM?.trim() })

/** Tells the website whether emails are set up (so it can show the Email invoice button). */
export function GET() { return reply(200, { ready: Object.values(settings()).every(Boolean) }) }

export async function POST(request) {
  const env = settings()
  const auth = request.headers.get('authorization') || ''
  if (!/^Bearer [\w.-]+$/.test(auth)) return reply(401, { error: 'Please sign in again.' })
  if (!Object.values(env).every(Boolean)) return reply(503, { code: 'not_set_up', error: 'Invoice emails are not set up yet.' })

  const body = await request.json().catch(() => null)
  if (!UUID.test(body?.order_id ?? '')) return reply(400, { error: 'Order not found' })

  const mail = await mailSettings(auth)
  if (body.resend !== true && mail.receipt_email?.auto === false) return reply(200, { off: true })

  let r
  try {
    r = await rpc(auth, 'claim_receipt_email', { p_order: body.order_id, p_resend: body.resend === true, p_email: typeof body.email === 'string' ? body.email : null })
  } catch (e) { return reply(e.status ?? 502, { error: e.status ? e.message : 'The database did not answer. Try again.' }) }
  if (r.already) return reply(200, { already: true })

  const finish = (ok, error) => rpc(auth, 'finish_receipt_email', { p_id: r.id, p_ok: ok, p_error: error ?? null }).catch((e) => console.error('send-receipt: could not save the result:', e.message))
  try {
    const invoice = await invoiceOf(auth, body.order_id)
    r.invoice_no = invoice.no
    const sponsor = await sponsorOf(auth, body.order_id)
    const pdf = await buildInvoice({ orgName: r.org_name || 'UGA Arena', invoiceNo: invoice.no, orderNo: r.order_no, date: day(invoice.at, 'short'), customer: r.customer, department: r.department,
      email: r.email, seller: r.seller, total: Number(r.amount), sponsor, paid: { receiptNo: r.receipt_no, date: day(r.paid_at, 'short') },
      items: r.items.map((i) => ({ name: i.name, detail: [i.size && `Size ${i.size}`, i.colour].filter(Boolean).join(' · ') || undefined, qty: i.qty, unit: sponsor ? Number(i.unit) : Number(i.total) / Number(i.qty), total: sponsor ? Number(i.unit) * Number(i.qty) : Number(i.total) })) })
    await sendMail(env, await graphToken(env), {
      subject: `Invoice ${r.invoice_no} (paid) | Order ${r.order_no}`,
      body: { contentType: 'HTML', content: emailHtml(r, emailText(mail.receipt_email)) },
      toRecipients: [{ emailAddress: { address: r.email, name: r.customer } }],
      ccRecipients: copyTo(mail.receipt_cc, r.email).map((address) => ({ emailAddress: { address } })),
      attachments: [{ '@odata.type': '#microsoft.graph.fileAttachment', name: `invoice-${r.invoice_no}.pdf`, contentType: 'application/pdf', contentBytes: Buffer.from(pdf.output('arraybuffer')).toString('base64') }],
    })
  } catch (e) {
    const shown = e.name === 'TimeoutError' ? 'Microsoft took too long to answer. Check the Sent folder before sending again.' : e.name === 'Error' ? e.message : 'The email could not be sent. Try again later.'
    if (e.name !== 'Error') console.error('send-receipt:', e)
    await finish(false, shown)
    return reply(502, { error: shown, email: r.email })
  }
  await finish(true)
  return reply(200, { sent: true, email: r.email })
}
