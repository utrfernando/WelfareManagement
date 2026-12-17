// Turns the property umbrella workbooks ("Umbrella Sales - Jungle Beach.xlsx" and the rest) into a
// one-off SQL import of staff sales bought by each property's employees.
//   node scripts/import-umbrella-property-sheets.mjs "<folder with the .xlsx files>"
// Writes supabase/imports/umbrella_properties.sql: run it once in the Supabase SQL Editor AFTER
// migrations 0024 and 0025. It refuses to run twice.
//
// Staff sales are a Head Office welfare project: every sale is Head Office's (money, cost, profit).
// The buyer's property is recorded only to show which property bought how many.
import ExcelJS from 'exceljs'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = process.argv[2]
if (!dir) { console.error('Usage: node scripts/import-umbrella-property-sheets.mjs <folder>'); process.exit(1) }

// workbook → property code; a row may name its own villa in brackets
const SHEETS = [
  { file: 'Umbrella Sales - Jungle Beach.xlsx', code: 'JB' },
  { file: 'Umbrella Sales - The Bay.xlsx', code: 'BAY' },
  { file: 'Umbrella Sales - Uga Ulagalla.xlsx', code: 'ULA' },
  { file: 'Umbrella Sales - Uga Villas.xlsx', code: 'PRAVA' }, // the Villas balance belongs to Prava; Riva/Halloowella rows say so
  { file: 'Umbrella Sales - Uga Ghiri.xlsx', code: 'GHIRI' },
  { file: 'Umbrella Sales - Uga Chena Huts.xlsx', code: 'CHENA' },
]
const VILLA = [[/\(\s*uga riva\s*\)/i, 'RIVA'], [/\(\s*uga halloowella\s*\)/i, 'HALL'], [/\(\s*uga prava\s*\)/i, 'PRAVA']]

const val = (c) => {
  const v = c.value
  if (!v || typeof v !== 'object' || v instanceof Date) return v
  if ('result' in v) return v.result
  if ('richText' in v) return v.richText.map((t) => t.text).join('')
  if ('text' in v) return typeof v.text === 'object' ? v.text.richText?.map((t) => t.text).join('') : v.text
  return null
}
const text = (c) => { const v = val(c); return v == null ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim() }

const rows = []
let price = 2000
for (const s of SHEETS) {
  const path = join(dir, s.file)
  if (!existsSync(path)) throw new Error(`Missing ${s.file}`)
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile(path)
  const ws = wb.worksheets[0]
  const prefix = text(ws.getRow(2).getCell(5)) || s.code
  ws.eachRow((row, n) => {
    if (n < 6) return
    const no = val(row.getCell(1))
    const rawName = text(row.getCell(2))
    const qty = Number(val(row.getCell(4)))
    if (typeof no !== 'number' || !rawName || !qty) return
    const amount = Number(val(row.getCell(5)))
    if (amount && qty) price = amount / qty
    const payment = text(row.getCell(6)).toLowerCase()
    const handed = text(row.getCell(10)).toLowerCase() === 'yes'
    if (payment === 'paid' || handed) throw new Error(`${s.file} row #${no} is paid or handed over: record it in the app instead`)
    const code = VILLA.find(([re]) => re.test(rawName))?.[1] ?? s.code
    // "Name (Uga Riva)" / "Name - email" / "Name - balance of ..." → Name
    const name = rawName.replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+-\s+.*$/, '').replace(/\s+/g, ' ').trim()
    const remarks = [rawName !== name ? `Sheet: ${rawName}` : '', text(row.getCell(11))].filter(Boolean).join(' · ') || null
    rows.push({ ref: `${prefix}-SHEET-${no}`, code, name, email: text(row.getCell(3)).toLowerCase(), qty, remarks })
  })
}

const byProp = rows.reduce((m, r) => ({ ...m, [r.code]: (m[r.code] ?? 0) + r.qty }), {})
const sold = rows.reduce((s, r) => s + r.qty, 0)
const json = JSON.stringify(rows)
if (json.includes('$rows$')) throw new Error('Unexpected text in the sheets')

const sql = `-- =====================================================================
-- One-off import: umbrella sales bought by property employees
-- ${rows.length} sales, ${sold} umbrellas at Rs. ${price}: ${Object.entries(byProp).map(([k, v]) => `${k} ${v}`).join(', ')}.
-- All unpaid and not handed over. Each sale is Head Office's (money, cost, profit); the buyer's
-- property is recorded for the breakdown only.
-- Run ONCE in the Supabase SQL Editor after migrations 0024 and 0025. It refuses to run twice.
-- =====================================================================
do $import$
declare
  v_rows  jsonb := $rows$${json}$rows$;
  v_price numeric := ${price};
  v_need  int := ${sold};
  v_sa uuid; v_ho uuid := public._head_office(); v_var uuid; v_prod uuid; v_cust uuid; v_buyer uuid;
  r jsonb; v_order public.orders%rowtype; v_qty int; v_free int;
begin
  if to_regclass('public.orders') is null or not exists (select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'orders' and column_name = 'buyer_property_id') then
    raise exception 'Run migration 0025 first';
  end if;
  if exists (select 1 from public.orders where legacy_ref in (select value->>'ref' from jsonb_array_elements(v_rows))) then
    raise exception 'The property umbrella sheets have already been imported';
  end if;
  select u.id into v_sa from public.users u join public.system_roles sr on sr.id = u.system_role_id
   where sr.key = 'super_admin' and u.status = 'active' order by u.created_at limit 1;
  if v_sa is null then raise exception 'No active Super Admin'; end if;
  select id into v_prod from public.products where code = 'UGA-UMBRELLA';
  select id into v_var from public.product_variants where product_id = v_prod order by created_at limit 1;
  if v_var is null then raise exception 'The UGA Umbrella product was not found (import the Head Office sheet first)'; end if;
  select stock_qty - reserved_qty into v_free from public.product_variants where id = v_var for update;
  if v_free < v_need then raise exception 'Only % umbrellas are free in the stores; this import needs %', v_free, v_need; end if;

  for r in select value from jsonb_array_elements(v_rows) loop
    v_qty := (r->>'qty')::int;
    select id into v_buyer from public.properties where code = r->>'code';
    if v_buyer is null then raise exception 'Unknown property %', r->>'code'; end if;

    select id into v_cust from public.customers
     where lower(email) = r->>'email' and lower(full_name) = lower(r->>'name') and auth_user_id is null order by created_at limit 1;
    if v_cust is null then
      insert into public.customers (full_name, email, department, is_guest)
      values (r->>'name', r->>'email', (select name from public.properties where id = v_buyer), true) returning id into v_cust;
    end if;

    insert into public.orders (customer_id, channel, status, confirmed_at, payment_method, price_basis, gross_total, discount_total, total,
                               customer_name, customer_email, department, notes, legacy_ref, property_id, buyer_property_id)
    values (v_cust, 'counter', 'confirmed', now(), 'cash', 'public', v_price * v_qty, 0, v_price * v_qty,
            r->>'name', r->>'email', (select name from public.properties where id = v_buyer), r->>'remarks', r->>'ref', v_ho, v_buyer)
    returning * into v_order;
    insert into public.order_items (order_id, variant_id, product_id, product_name, qty, list_price, unit_price, line_gross, line_discount, line_total)
    values (v_order.id, v_var, v_prod, 'UGA Umbrella', v_qty, v_price, v_price, v_price * v_qty, 0, v_price * v_qty);
    perform public._move_stock(v_var, 'reserve', 0, v_qty, null, v_order.id, 'Sale ' || v_order.order_no);
    insert into public.order_status_history (order_id, status, note, changed_by)
    values (v_order.id, 'confirmed', 'Imported from the ' || (select name from public.properties where id = v_buyer) || ' umbrella sheet (' || (r->>'ref') || ')', v_sa);
  end loop;
  raise notice 'Imported % staff sales (% umbrellas)', jsonb_array_length(v_rows), v_need;
end $import$;
`
mkdirSync('supabase/imports', { recursive: true })
writeFileSync('supabase/imports/umbrella_properties.sql', sql)
console.log(`${rows.length} sales · ${sold} umbrellas · ${Object.entries(byProp).map(([k, v]) => `${k} ${v}`).join(', ')} · price ${price}`)
for (const r of rows) console.log(`  ${r.ref.padEnd(14)} ${r.code.padEnd(6)} ${String(r.qty).padStart(2)}  ${r.name}${r.remarks ? `   [${r.remarks}]` : ''}`)
console.log('Wrote supabase/imports/umbrella_properties.sql')
