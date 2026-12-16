// Turns the "Umbrella Sales - Head Office" workbook into a one-off SQL import.
//   node scripts/import-umbrella-sheet.mjs "<path to .xlsx>" [--stock 200] [--cost 1271] [--taken 40]
// Writes supabase/imports/umbrella_head_office.sql: run it once in the Supabase SQL Editor
// AFTER migration 0009. It refuses to run twice.
import ExcelJS from 'exceljs'
import { mkdirSync, writeFileSync } from 'node:fs'

const file = process.argv[2]
if (!file) { console.error('Usage: node scripts/import-umbrella-sheet.mjs <file.xlsx> [--stock N] [--cost N]'); process.exit(1) }
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? Number(process.argv[i + 1]) : d }

const wb = new ExcelJS.Workbook()
await wb.xlsx.readFile(file)
const ws = wb.getWorksheet('Head Office')
if (!ws) throw new Error('Sheet "Head Office" not found')

const val = (c) => {
  const v = c.value
  if (!v || typeof v !== 'object' || v instanceof Date) return v
  if ('result' in v) return v.result                                  // formula
  if ('richText' in v) return v.richText.map((t) => t.text).join('')   // formatted text
  if ('text' in v) return typeof v.text === 'object' ? v.text.richText?.map((t) => t.text).join('') : v.text // hyperlink
  return String(v)
}
const text = (c) => { const v = val(c); return v == null ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim() }

// Unit price from the "Price" name (fallback: amount / qty on the first row)
let price = 2000
const rows = []
ws.eachRow((row, n) => {
  if (n < 6) return
  const no = val(row.getCell(1))
  const name = text(row.getCell(2))
  const qty = Number(val(row.getCell(5)))
  if (typeof no !== 'number' || !name || !qty) return
  const amount = Number(val(row.getCell(6)))
  if (amount && qty) price = amount / qty
  const paid = text(row.getCell(7)).toLowerCase() === 'paid'
  const handed = text(row.getCell(11)).toLowerCase() === 'yes'
  const r = {
    n: no, name, department: text(row.getCell(3)) || null, email: text(row.getCell(4)).toLowerCase(), qty,
    paid, method: text(row.getCell(8)) || null, paid_at: paid ? text(row.getCell(9)) || null : null,
    receipt: paid ? text(row.getCell(10)) || null : null, handed, remarks: text(row.getCell(12)) || null,
  }
  if (r.handed && !r.paid) throw new Error(`Row #${no} is handed over but not paid`)
  if (r.paid && !r.receipt) throw new Error(`Row #${no} is paid but has no receipt number`)
  if (r.paid && r.method && r.method.toLowerCase() !== 'cash') throw new Error(`Row #${no}: only cash payments are supported by this import`)
  rows.push(r)
})

const sold = rows.reduce((s, r) => s + r.qty, 0)
const stock = arg('--stock', 200)
const taken = arg('--taken', 40) // taken from the stores into the seller's hands
const cost = arg('--cost', 1271)
const json = JSON.stringify(rows)
if (json.includes('$rows$')) throw new Error('Unexpected text in the sheet')

const sql = `-- =====================================================================
-- One-off import: "${file.split(/[\\/]/).pop()}" (Head Office sheet)
-- ${rows.length} sales, ${sold} umbrellas, Rs. ${price} each, cost Rs. ${cost}, opening stock ${stock}.
-- Run ONCE in the Supabase SQL Editor after migration 0009. It refuses to run twice.
-- Paid rows keep their HO- receipt numbers; new office receipts continue after the highest.
-- =====================================================================
do $import$
declare
  v_rows  jsonb := $rows$${json}$rows$;
  v_price numeric := ${price};
  v_cost  numeric := ${cost};
  v_stock int := ${stock};
  v_taken int := ${taken};
  v_sa uuid; v_cat uuid; v_prod uuid; v_var uuid; v_cust uuid;
  r jsonb; v_order public.orders%rowtype; v_qty int; v_at timestamptz;
begin
  if exists (select 1 from public.orders where legacy_ref like 'HO-SHEET-%') then
    raise exception 'The umbrella sheet has already been imported';
  end if;
  select u.id into v_sa from public.users u join public.system_roles sr on sr.id = u.system_role_id
   where sr.key = 'super_admin' and u.status = 'active' limit 1;
  if v_sa is null then raise exception 'Create the Super Admin account first'; end if;

  insert into public.product_categories (name, slug, sort_order) values ('Umbrellas', 'umbrellas', 75) on conflict (slug) do nothing;
  select id into v_cat from public.product_categories where slug = 'umbrellas';
  select id into v_prod from public.products where code = 'UGA-UMBRELLA';
  if v_prod is null then
    insert into public.products (code, name, slug, category_id, description, purchase_cost, public_price, status, low_stock_threshold, created_by)
    values ('UGA-UMBRELLA', 'UGA Umbrella', 'uga-umbrella', v_cat, 'Official UGA umbrella.', v_cost, v_price, 'active', 5, v_sa)
    returning id into v_prod;
  end if;
  select id into v_var from public.product_variants where product_id = v_prod order by created_at limit 1;
  if v_var is null then
    insert into public.product_variants (product_id, sku) values (v_prod, 'UGA-UMB') returning id into v_var;
  end if;
  perform public._move_stock(v_var, 'stock_in', v_stock, 0, v_cost, null, 'Opening stock from the umbrella sales sheet');
  if to_regclass('public.counter_stock_issues') is not null and v_taken > 0 then
    insert into public.counter_stock_issues (variant_id, qty, note, created_by) values (v_var, v_taken, 'Taken from the stores before the system (umbrella sheet)', v_sa);
  end if;

  for r in select value from jsonb_array_elements(v_rows) loop
    v_qty := (r->>'qty')::int;
    v_at := coalesce((r->>'paid_at')::date::timestamptz + interval '12 hours', now());

    select id into v_cust from public.customers
     where lower(email) = r->>'email' and lower(full_name) = lower(r->>'name') and auth_user_id is null order by created_at limit 1;
    if v_cust is null then
      insert into public.customers (full_name, email, department, is_guest) values (r->>'name', r->>'email', r->>'department', true) returning id into v_cust;
    end if;

    insert into public.orders (customer_id, channel, status, confirmed_at, payment_method, price_basis, gross_total, discount_total, total,
                               customer_name, customer_email, department, notes, legacy_ref, created_at)
    values (v_cust, 'counter', 'confirmed', v_at, 'cash', 'public', v_price * v_qty, 0, v_price * v_qty,
            r->>'name', r->>'email', r->>'department', r->>'remarks', 'HO-SHEET-' || (r->>'n'), v_at)
    returning * into v_order;
    insert into public.order_items (order_id, variant_id, product_id, product_name, qty, list_price, unit_price, line_gross, line_discount, line_total)
    values (v_order.id, v_var, v_prod, 'UGA Umbrella', v_qty, v_price, v_price, v_price * v_qty, 0, v_price * v_qty);
    perform public._move_stock(v_var, 'reserve', 0, v_qty, null, v_order.id, 'Sale ' || v_order.order_no);
    insert into public.order_status_history (order_id, status, note, changed_by, created_at)
    values (v_order.id, 'confirmed', 'Imported from the umbrella sales sheet (#' || (r->>'n') || ')', v_sa, v_at);

    if (r->>'paid')::boolean then
      insert into public.payments (order_id, method, amount, status, collected_by, collected_at, verified_by, verified_at, receipt_no, remarks, created_at)
      values (v_order.id, 'cash', v_price * v_qty, 'verified', v_sa, v_at, v_sa, v_at, r->>'receipt', 'Imported from the umbrella sales sheet', v_at);
      perform set_config('welfarehub.order_rpc', 'on', true);
      update public.orders set payment_status = 'paid' where id = v_order.id;
      perform set_config('welfarehub.order_rpc', 'off', true);
      insert into public.order_status_history (order_id, status, note, changed_by, created_at)
      values (v_order.id, 'payment_verified', 'Cash collected · ' || (r->>'receipt'), v_sa, v_at);
    end if;

    if (r->>'handed')::boolean then
      perform public._move_stock(v_var, 'sale', -v_qty, -v_qty, v_cost, v_order.id, 'Handed over ' || v_order.order_no);
      perform set_config('welfarehub.order_rpc', 'on', true);
      update public.order_items set unit_cost = v_cost where order_id = v_order.id;
      update public.orders set status = 'delivered', delivered_at = v_at where id = v_order.id;
      perform set_config('welfarehub.order_rpc', 'off', true);
      insert into public.order_status_history (order_id, status, note, changed_by, created_at)
      values (v_order.id, 'delivered', 'Umbrella handed over', v_sa, v_at);
    end if;
  end loop;
  raise notice 'Imported % sales', jsonb_array_length(v_rows);
end $import$;
`
mkdirSync('supabase/imports', { recursive: true })
writeFileSync('supabase/imports/umbrella_head_office.sql', sql)
const paid = rows.filter((r) => r.paid)
console.log(`${rows.length} rows · ${sold} umbrellas · ${paid.length} paid (${paid.reduce((s, r) => s + r.qty, 0)} qty) · ${rows.filter((r) => r.handed).length} handed over · price ${price} · stock ${stock} · cost ${cost}`)
console.log('Wrote supabase/imports/umbrella_head_office.sql')
