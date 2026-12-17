// End-to-end database test: applies supabase/setup.sql to an in-memory Postgres (PGlite)
// with small stand-ins for Supabase's auth/storage schemas, then walks through the main
// business flows as different users, checking permissions, approvals, stock and accounting.
//
//   npm run db:bundle && npm run test:db
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const root = join(import.meta.dirname, '..')
const db = new PGlite({ extensions: { pgcrypto } })
await db.exec(readFileSync(join(import.meta.dirname, 'supabase-stubs.sql'), 'utf8'))
await db.exec(readFileSync(join(root, 'setup.sql'), 'utf8'))

let passed = 0
const step = async (name, fn) => {
  try { await fn(); passed++; console.log(`  ✓ ${name}`) }
  catch (e) { console.error(`  ✗ ${name}\n    ${e.message}`); process.exitCode = 1 }
}

/** Run a query as a signed-in user (uid) or as an anonymous visitor (uid = null), like PostgREST does. */
async function as(uid, sql, params = []) {
  return db.transaction(async (tx) => {
    const claims = uid ? { sub: uid, role: 'authenticated', amr: [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) }] } : { role: 'anon' }
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)])
    await tx.exec(`set local role ${uid ? 'authenticated' : 'anon'}`)
    return (await tx.query(sql, params)).rows
  })
}
const one = async (uid, sql, params) => Object.values((await as(uid, sql, params))[0] ?? {})[0]
const rejects = async (p, re) => { try { await p } catch (e) { if (re) assert.match(e.message, re); return } throw new Error('expected an error but the call succeeded') }

async function signUp(email, meta) {
  return (await db.query(`insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`, [email, meta])).rows[0].id
}
const roleId = async (key) => (await db.query(`select id from system_roles where key = $1`, [key])).rows[0].id
const today = new Date().toISOString().slice(0, 10)

console.log('WelfareHub database scenario')

await step('a visitor can check a username before requesting a staff account', async () => {
  assert.equal(await one(null, `select username_available('newperson')`), true)
  assert.equal(await one(null, `select email_for_login('nobody')`), null)
})

// --- accounts & access --------------------------------------------------------------
const SA = await signUp('sa@test.lk', { account_type: 'staff', full_name: 'Super Admin', username: 'superadmin' })
const C = await signUp('coord@test.lk', { account_type: 'staff', full_name: 'Event Coordinator', username: 'coord' })
const T = await signUp('treasurer@test.lk', { account_type: 'staff', full_name: 'Finance Reviewer', username: 'fin' })
const X = await signUp('other@test.lk', { account_type: 'staff', full_name: 'Plain Staff', username: 'plain' })

await step('new staff sign-ups start pending with no access', async () => {
  assert.equal(await one(null, `select status from users where id = '${C}'`).catch(() => undefined), undefined) // anon sees nothing
  assert.equal((await db.query(`select status from users where id = $1`, [C])).rows[0].status, 'pending')
  assert.equal(await one(C, `select has_permission('dashboard','view')`), false)
})
await step('bootstrap the Super Admin from the SQL editor', async () => {
  await db.query(`select make_super_admin('sa@test.lk')`)
  assert.equal(await one(SA, `select is_super_admin()`), true)
})
await step('Super Admin activates users and assigns roles', async () => {
  await as(SA, `select admin_update_user($1,'Event Coordinator','coord',null,$2,null,'active')`, [C, await roleId('event_manager')])
  await as(SA, `select admin_update_user($1,'Finance Reviewer','fin',null,$2,null,'active')`, [T, await roleId('finance_manager')])
  await as(SA, `select admin_update_user($1,'Plain Staff','plain',null,$2,null,'active')`, [X, await roleId('staff')])
  assert.equal(await one(T, `select has_permission('financial_management','approve')`), true)
})
await step('nobody can raise their own access', async () => {
  await rejects(as(T, `select admin_update_user($1,'Finance Reviewer','fin',null,$2,null,'active')`, [T, await roleId('admin')]))
  await rejects(as(X, `update users set role_id = $2 where id = $1`, [X, await roleId('admin')]).then((r) => { if (!r.length) throw new Error('blocked') }))
})
await step('there can only be one Super Admin and it cannot be deactivated', async () => {
  await rejects(as(SA, `select admin_update_user($1,'Super Admin','superadmin',null,$2,null,'inactive')`, [SA, await roleId('super_admin')]))
  await rejects(db.query(`update users set role_id = $2 where id = $1`, [T, await roleId('super_admin')]))
})
await step('an inactive account loses all permissions', async () => {
  await as(SA, `select admin_update_user($1,'Plain Staff','plain',null,$2,null,'inactive')`, [X, await roleId('staff')])
  assert.equal(await one(X, `select has_permission('dashboard','view')`), false)
})

// --- members & committee positions --------------------------------------------------
let member
await step('welfare members and an annual committee give position-based access', async () => {
  member = await one(SA, `select upsert_member(null, '{"full_name":"Coord Person","employee_no":"E100","email":"coord@test.lk","status":"active"}'::jsonb)`)
  await as(SA, `select admin_update_user($1,'Event Coordinator','coord',null,$2,$3,'active')`, [C, await roleId('event_manager'), member])
  const term = await one(SA, `select upsert_committee_term(null,'Committee 2026/27',$1::date,($1::date + 365),null)`, [today])
  await as(SA, `select activate_committee_term($1)`, [term])
  assert.equal(await one(C, `select has_permission('members','create')`), false)
  const sec = (await db.query(`select id from welfare_positions where name = 'Secretary'`)).rows[0].id
  await as(SA, `select assign_committee_member($1,$2,$3)`, [term, sec, member])
  assert.equal(await one(C, `select has_permission('members','create')`), true)
  const access = await one(C, `select my_access()`)
  assert.equal(access.positions[0].position, 'Secretary')
})
await step('a member cannot appoint themselves to a position', async () => {
  const term = await one(SA, `select id from committee_terms where status = 'active'`)
  const pres = (await db.query(`select id from welfare_positions where name = 'President'`)).rows[0].id
  await rejects(as(C, `select assign_committee_member($1,$2,$3)`, [term, pres, member]))
})

// --- events -------------------------------------------------------------------------
const awurudu = (await db.query(`select id from events where name = 'Awurudu Uthsawaya 2027'`)).rows[0].id
const battle = (await db.query(`select id from events where name = 'UGA Battle 2027'`)).rows[0].id
const E = await signUp('events@test.lk', { account_type: 'staff', full_name: 'Awurudu Lead', username: 'awlead' })
await step('event coordinators manage only their own event and cannot approve its spending', async () => {
  await as(SA, `select admin_update_user($1,'Awurudu Lead','awlead',null,$2,null,'active')`, [E, await roleId('event_manager')])
  await as(SA, `update events set coordinator_id = $1 where id = $2`, [C, awurudu])
  await as(SA, `update events set coordinator_id = $1 where id = $2 returning id`, [E, awurudu])
  assert.equal(await one(E, `select has_event_permission($1,'manage')`, [awurudu]), true)
  assert.equal(await one(E, `select has_event_permission($1,'manage')`, [battle]), false)
  assert.equal(await one(E, `select has_event_permission($1,'approve_expenses')`, [awurudu]), false)
  assert.equal((await as(E, `select id from events where id = $1`, [battle])).length, 0)
})
await step('event-specific permissions can be granted to one event only', async () => {
  await as(SA, `select set_event_assignment($1,$2,array['view','record_income'],'Battle helper')`, [E, battle])
  assert.equal(await one(E, `select has_event_permission($1,'record_income')`, [battle]), true)
  assert.equal(await one(E, `select has_event_permission($1,'submit_expenses')`, [battle]), false)
})

// --- finance ------------------------------------------------------------------------
const cat = async (name) => (await db.query(`select id from transaction_categories where name = $1`, [name])).rows[0]?.id
  ?? (await db.query(`select id from transaction_categories where type = $1 and ledger = 'event' limit 1`, [name])).rows[0].id
let expense
await step('expense: submit → review → approve, with separation of duties', async () => {
  const expCat = await cat('expense')
  expense = await one(E, `select submit_expense($1::jsonb)`, [JSON.stringify({ category_id: expCat, event_id: awurudu, amount: 10000, expense_date: today,
    description: 'Prizes', vendor: 'Shop A', payment_method: 'cash', idempotency_key: crypto.randomUUID() })])
  await rejects(as(E, `select review_expense($1,'reviewed','ok')`, [expense]))      // own submission
  await rejects(as(SA, `select approve_expense($1,'approved','ok')`, [expense]), /review/i) // review required first
  await as(T, `select review_expense($1,'reviewed','checked')`, [expense])
  await rejects(as(T, `select approve_expense($1,'approved','ok')`, [expense]))     // reviewer ≠ approver
  await as(SA, `select approve_expense($1,'approved','approved')`, [expense])
  assert.equal(await one(SA, `select status from expense_transactions where id = $1`, [expense]), 'approved')
})
await step('approved transactions cannot be edited or deleted', async () => {
  await rejects(as(SA, `update expense_transactions set amount = 1 where id = $1 returning id`, [expense]).then((r) => { if (!r.length) throw new Error('blocked') }))
  await rejects(db.query(`delete from expense_transactions where id = $1`, [expense]))
})
await step('income is recorded with a duplicate guard', async () => {
  const incCat = await cat('income')
  const body = { category_id: incCat, event_id: awurudu, amount: 50000, txn_date: today, description: 'Sponsorship', payment_method: 'bank_transfer', reference: 'R1' }
  await as(SA, `select record_income($1::jsonb)`, [JSON.stringify({ ...body, idempotency_key: crypto.randomUUID() })])
  await rejects(as(SA, `select record_income($1::jsonb)`, [JSON.stringify({ ...body, idempotency_key: crypto.randomUUID() })]), /DUPLICATE/)
})

// --- merchandise ----------------------------------------------------------------------
let variant, orderNo, orderId
await step('admin creates a product and receives stock', async () => {
  const pc = (await db.query(`select id from product_categories limit 1`)).rows[0].id
  const [p] = await as(SA, `insert into products (code, name, slug, category_id, public_price, member_price, status) values ('TS-01','T-Shirt','t-shirt',$1,2500,2000,'active') returning id`, [pc])
  ;[{ id: variant }] = await as(SA, `insert into product_variants (product_id, sku, size) values ($1,'TS-01-M','M') returning id`, [p.id])
  await as(SA, `select adjust_stock($1,'stock_in',10,1000,'Supplier')`, [variant])
  await rejects(as(SA, `update product_variants set stock_qty = 999 where id = $1 returning id`, [variant]).then((r) => { if (!r.length) throw new Error('blocked') }))
})
await step('anonymous visitors see store prices but never cost prices', async () => {
  const rows = await as(null, `select * from store_products`)
  assert.equal(rows.length, 1)
  assert.equal('purchase_cost' in rows[0], false)
  await rejects(as(null, `select purchase_cost from products`))
})
await step('guest places a bank-transfer order; stock is reserved; prices come from the server', async () => {
  const r = await one(null, `select place_order($1::jsonb)`, [JSON.stringify({ customer: { full_name: 'Guest One', email: 'guest@test.lk', phone: '0771234567' },
    payment_method: 'bank_transfer', items: [{ variant_id: variant, qty: 2, unit_price: 1 }] })])
  orderNo = r.order_no; orderId = r.order_id
  assert.equal(Number(r.total), 5000)
  assert.equal(r.price_basis, 'public')
  const v = (await db.query(`select stock_qty, reserved_qty from product_variants where id = $1`, [variant])).rows[0]
  assert.deepEqual([v.stock_qty, v.reserved_qty], [10, 2])
})
await step('ordering more than is available is refused', async () => {
  await rejects(as(null, `select place_order($1::jsonb)`, [JSON.stringify({ customer: { full_name: 'Guest Two', email: 'g2@test.lk' }, payment_method: 'cash', items: [{ variant_id: variant, qty: 9 }] })]), /Only 8 left/)
})
await step('a claimed membership does not unlock member prices until verified', async () => {
  const cu = await signUp('buyer@test.lk', { account_type: 'customer', full_name: 'Buyer', member_claim: 'E100' })
  const r1 = await one(cu, `select place_order($1::jsonb)`, [JSON.stringify({ customer: { full_name: 'Buyer', email: 'buyer@test.lk' }, payment_method: 'cash', items: [{ variant_id: variant, qty: 1 }] })])
  assert.equal(Number(r1.total), 2500)
  const custId = (await db.query(`select id from customers where auth_user_id = $1`, [cu])).rows[0].id
  await as(SA, `select verify_customer_member($1,$2)`, [custId, member])
  const r2 = await one(cu, `select place_order($1::jsonb)`, [JSON.stringify({ customer: { full_name: 'Buyer', email: 'buyer@test.lk' }, payment_method: 'cash', items: [{ variant_id: variant, qty: 1 }] })])
  assert.equal(Number(r2.total), 2000)
  assert.equal(r2.price_basis, 'member')
  await one(cu, `select cancel_my_order($1,'buyer@test.lk','changed mind')`, [r1.order_no])
  await one(cu, `select cancel_my_order($1,'buyer@test.lk','changed mind')`, [r2.order_no])
  const v = (await db.query(`select reserved_qty from product_variants where id = $1`, [variant])).rows[0]
  assert.equal(v.reserved_qty, 2) // cancellations released their reservations
})
await step('bank transfer: slip upload → staff verification → receipt; never auto-confirmed', async () => {
  await as(null, `insert into storage.objects (bucket_id, name) values ('payment-slips', $1)`, [`${orderNo}/slip.png`])
  await rejects(as(null, `insert into storage.objects (bucket_id, name) values ('payment-slips', 'ORD-NOPE/slip.png')`))
  await as(null, `select submit_bank_transfer($1,'guest@test.lk','BANKREF1',$2)`, [orderNo, `${orderNo}/slip.png`])
  assert.equal((await db.query(`select payment_status from orders where id = $1`, [orderId])).rows[0].payment_status, 'pending_verification')
  await rejects(as(null, `select submit_bank_transfer($1,'guest@test.lk','BANKREF2',$2)`, [orderNo, `${orderNo}/slip.png`]))
  const pay = (await db.query(`select id from payments where order_id = $1`, [orderId])).rows[0].id
  await as(SA, `select verify_payment($1,'verified','seen in bank')`, [pay])
  const p = (await db.query(`select receipt_no, status from payments where id = $1`, [pay])).rows[0]
  assert.match(p.receipt_no, /^RCT-/)
  const t = await one(null, `select track_order($1,'guest@test.lk')`, [orderNo])
  assert.equal(t.payment_status, 'paid')
  assert.equal(await one(null, `select track_order($1,'wrong@test.lk')`, [orderNo]), null)
})
await step('delivery deducts stock and records cost of goods', async () => {
  await as(SA, `select update_order_status($1,'confirmed',null)`, [orderId])
  await as(SA, `select update_order_status($1,'delivered',null)`, [orderId])
  const v = (await db.query(`select stock_qty, reserved_qty from product_variants where id = $1`, [variant])).rows[0]
  assert.deepEqual([v.stock_qty, v.reserved_qty], [8, 0])
})

// --- admin-created logins and passwords -----------------------------------------------
await step('admins create ready-to-use logins and set passwords', async () => {
  const staffRole = (await db.query(`select id from system_roles where key = 'staff'`)).rows[0].id
  const id = await one(SA, `select admin_create_user('new.person@test.lk','Welcome2026x','New Person','new.person',null,$1,null,true)`, [staffRole])
  const u = (await db.query(`select status, must_change_password from users where id = $1`, [id])).rows[0]
  assert.deepEqual([u.status, u.must_change_password], ['active', true])
  const au = (await db.query(`select email_confirmed_at is not null ok, encrypted_password = extensions.crypt('Welcome2026x', encrypted_password) pw from auth.users where id = $1`, [id])).rows[0]
  assert.deepEqual([au.ok, au.pw], [true, true])
  assert.equal(Number((await db.query(`select count(*) n from auth.identities where user_id = $1`, [id])).rows[0].n), 1)
  await rejects(as(SA, `select admin_create_user('new.person@test.lk','Welcome2026x','Dup','dup.person',null,$1,null,true)`, [staffRole]), /already exists/)
  await rejects(as(SA, `select admin_create_user('x@test.lk','short1','X Y','xy.person',null,$1,null,true)`, [staffRole]), /at least 10/)
  await rejects(as(E, `select admin_create_user('y@test.lk','Welcome2026x','Y Z','yz.person',null,$1,null,true)`, [staffRole]))
  await as(SA, `select admin_set_password($1,'Another2026y',true)`, [id])
  assert.equal((await db.query(`select encrypted_password = extensions.crypt('Another2026y', encrypted_password) ok from auth.users where id = $1`, [id])).rows[0].ok, true)
  await rejects(as(E, `select admin_set_password($1,'Another2026y',true)`, [id]))
  await as(id, `select password_changed()`)
  assert.equal((await db.query(`select must_change_password m from users where id = $1`, [id])).rows[0].m, false)
  // change of login email
  await as(SA, `select admin_set_email($1,'Renamed.Person@Test.lk')`, [id])
  const emails = (await db.query(`select a.email ae, u.email ue, i.identity_data->>'email' ie from auth.users a join users u on u.id = a.id
    join auth.identities i on i.user_id = a.id where a.id = $1`, [id])).rows[0]
  assert.deepEqual([emails.ae, emails.ue, emails.ie], ['renamed.person@test.lk', 'renamed.person@test.lk', 'renamed.person@test.lk'])
  await rejects(as(SA, `select admin_set_email($1,'events@test.lk')`, [id]), /already uses/)
  await rejects(as(SA, `select admin_set_email($1,'not-an-email')`, [id]), /valid email/)
  await rejects(as(E, `select admin_set_email($1,'x2@test.lk')`, [id]))
  // permanent delete
  await rejects(as(SA, `select admin_delete_user($1,'wrong.name')`, [id]), /to confirm/)
  await rejects(as(E, `select admin_delete_user($1,'new.person')`, [id]))
  await rejects(as(SA, `select admin_delete_user($1,'x')`, [SA]), /own account/)
  const author = (await db.query(`select submitted_by from expense_transactions where submitted_by <> $1 limit 1`, [SA])).rows[0]?.submitted_by
  if (author) {
    const un = (await db.query(`select username from users where id = $1`, [author])).rows[0].username
    await rejects(as(SA, `select admin_delete_user($1,$2)`, [author, un]), /Deactivate it instead/)
    assert.equal(Number((await db.query(`select count(*) n from users where id = $1`, [author])).rows[0].n), 1)
  }
  await as(SA, `select admin_delete_user($1,'new.person')`, [id])
  assert.equal(Number((await db.query(`select (select count(*) from users where id = $1) + (select count(*) from auth.users where id = $1) + (select count(*) from auth.identities where user_id = $1) n`, [id])).rows[0].n), 0)
  assert.equal(Number((await db.query(`select count(*) n from audit_logs where action = 'user.deleted' and entity_id = $1`, [id])).rows[0].n), 1)
})

// --- reports --------------------------------------------------------------------------
await step('finance summary keeps ledgers separate and counts merchandise once', async () => {
  const s = await one(SA, `select finance_summary($1::date - 30, $1::date + 1, null)`, [today])
  assert.equal(Number(s.income.event), 50000)
  assert.equal(Number(s.expenses.event), 10000)
  assert.equal(Number(s.merchandise.net_sales), 5000)
  assert.equal(Number(s.merchandise.cogs), 2000)
  assert.equal(Number(s.merchandise.gross_profit), 3000)
  assert.equal(Number(s.total_income), 55000)
  assert.equal(Number(s.net_result), 45000)
  const ev = await one(SA, `select finance_summary($1::date - 30, $1::date + 1, $2)`, [today, awurudu])
  assert.equal(Number(ev.income.event), 50000)
})
await step('company funding is reported apart from welfare income', async () => {
  const grant = (await db.query(`select id from transaction_categories where name = 'Company Grant'`)).rows[0].id
  await as(SA, `select record_income($1::jsonb)`, [JSON.stringify({ category_id: grant, amount: 20000, txn_date: today, description: 'Company grant',
    payment_method: 'bank_transfer', idempotency_key: crypto.randomUUID() })])
  const s = await one(SA, `select finance_summary($1::date - 30, $1::date + 1, null)`, [today])
  assert.equal(Number(s.company_funding), 20000)
  assert.equal(Number(s.income.general), 0)
  assert.equal(Number(s.total_income), 55000)
  assert.equal(Number(s.net_result), 65000)
  const m = await as(SA, `select sum(income) i, sum(company) c from monthly_trend($1::date - 30, $1::date + 1)`, [today])
  assert.deepEqual([Number(m[0].i), Number(m[0].c)], [50000, 20000])
})
await step('refund reduces net merchandise sales', async () => {
  await as(SA, `select refund_order($1,1000,'cash','damaged')`, [orderId])
  const s = await one(SA, `select finance_summary($1::date - 30, $1::date + 1, null)`, [today])
  assert.equal(Number(s.merchandise.net_sales), 4000)
})
await step('people without finance permissions cannot read finance data', async () => {
  assert.equal((await as(E, `select * from income_transactions where event_id is distinct from $1`, [awurudu])).length, 0)
  await rejects(as(E, `select finance_summary(current_date - 30, current_date, null)`))
  assert.equal((await as(E, `select * from payments`)).length, 0)
})
await step('report and housekeeping functions run', async () => {
  await as(SA, `select dashboard_stats()`)
  await as(SA, `select monthly_trend(current_date - 365, current_date)`)
  await as(SA, `select event_financials(current_date - 365, current_date + 365)`)
  await as(SA, `select merchandise_performance(current_date - 365, current_date + 1)`)
  await as(SA, `select run_daily_checks()`)
  await as(SA, `select expire_unpaid_orders()`)
})

// --- staff (counter) sales, invoices, umbrella sheet import ----------------------------
const importFile = join(root, 'imports', 'umbrella_head_office.sql')
const umbVariant = async () => (await db.query(`select v.id, v.stock_qty, v.reserved_qty from product_variants v where v.sku = 'UGA-UMB'`)).rows[0]
if (existsSync(importFile)) {
  await step('umbrella sheet import: 66 sales, HO receipts kept, stock and handovers match the sheet', async () => {
    await db.exec(readFileSync(importFile, 'utf8'))
    const c = (await db.query(`select count(*)::int n, sum(i.qty)::int q,
        count(*) filter (where o.payment_status = 'paid')::int paid, sum(i.qty) filter (where o.status = 'delivered')::int handed
      from orders o join order_items i on i.order_id = o.id where o.channel = 'counter'`)).rows[0]
    assert.deepEqual([c.n, c.q, c.paid, c.handed], [66, 117, 21, 31])
    assert.equal((await db.query(`select count(*)::int n from payments where receipt_no ~ '^HO-'`)).rows[0].n, 21)
    const v = await umbVariant()
    assert.deepEqual([v.stock_qty, v.reserved_qty], [169, 86]) // 200 in - 31 handed over; 86 still owed to buyers → 83 unsold
    await rejects(db.exec(readFileSync(importFile, 'utf8')), /already been imported/)
  })
  await step('stock in hand: 40 taken from the stores - 31 handed over = 9; take/return limits', async () => {
    const v = await umbVariant()
    const cs = (await as(SA, `select * from counter_stock()`)).find((r) => r.variant_id === v.id)
    assert.deepEqual([cs.taken, cs.handed, cs.in_hand, cs.in_stores], [40, 31, 9, 160])
    await rejects(as(SA, `select take_from_stores($1, 161, null)`, [v.id]), /Only 160 left in the stores/)
    await rejects(as(SA, `select take_from_stores($1, -10, null)`, [v.id]), /only have 9 in hand/)
    await rejects(as(E, `select take_from_stores($1, 1, null)`, [v.id]))
    await rejects(as(SA, `insert into counter_stock_issues (variant_id, qty) values ($1, 5) returning id`, [v.id]))
    // a paid sale cannot be handed over beyond what is in hand
    await rejects(as(SA, `select create_counter_sale($1::jsonb)`, [JSON.stringify({ customer: { full_name: 'Big Buyer', email: 'bb@test.lk' }, items: [{ variant_id: v.id, qty: 10 }], paid: true, handed_over: true })]), /Only 9 .* in hand/)
    assert.equal(await one(SA, `select take_from_stores($1, 5, 'second batch')`, [v.id]), 14)
    assert.equal(await one(SA, `select take_from_stores($1, -4, 'returned')`, [v.id]), 10)
  })
  await step('staff record a sale at the counter: paid + handed over continues HO numbering', async () => {
    const v = await umbVariant()
    const r = await one(SA, `select create_counter_sale($1::jsonb)`, [JSON.stringify({ customer: { full_name: 'New Buyer', email: 'nb@test.lk', department: 'Finance' },
      items: [{ variant_id: v.id, qty: 2 }], paid: true, handed_over: true })])
    assert.equal(r.receipt_no, 'HO-022')
    assert.equal(Number(r.total), 4000)
    const after = await umbVariant()
    assert.deepEqual([after.stock_qty, after.reserved_qty], [167, 86])
    await rejects(as(E, `select create_counter_sale($1::jsonb)`, [JSON.stringify({ customer: { full_name: 'X Y', email: 'x@test.lk' }, items: [{ variant_id: v.id, qty: 1 }] })]))
    await rejects(as(SA, `select create_counter_sale($1::jsonb)`, [JSON.stringify({ customer: { full_name: 'X Y', email: 'x@test.lk' }, items: [{ variant_id: v.id, qty: 1 }], handed_over: true })]), /payment/)
  })
  await step('an unpaid counter sale gets an invoice, stays open, then is paid with the next HO receipt', async () => {
    const v = await umbVariant()
    const r = await one(SA, `select create_counter_sale($1::jsonb)`, [JSON.stringify({ customer: { full_name: 'Later Payer', email: 'lp@test.lk', department: 'Sales' }, items: [{ variant_id: v.id, qty: 1 }] })])
    const inv = await one(SA, `select issue_invoice($1)`, [r.order_id])
    assert.match(inv, /^INV-\d{4}-\d{6}$/)
    assert.equal(await one(SA, `select issue_invoice($1)`, [r.order_id]), inv) // reprint keeps the number
    await db.query(`set welfarehub.order_rpc = 'on'`); await db.query(`update orders set created_at = now() - interval '30 days' where id = $1`, [r.order_id]); await db.query(`set welfarehub.order_rpc = 'off'`)
    await as(SA, `select expire_unpaid_orders()`)
    assert.equal((await db.query(`select status from orders where id = $1`, [r.order_id])).rows[0].status, 'confirmed')
    assert.equal(await one(SA, `select record_cash_payment($1, 2000, null, null)`, [r.order_id]), 'HO-023')
  })
} else console.log('  - skipped umbrella import tests (run: node scripts/import-umbrella-sheet.mjs <file.xlsx>)')
await step('duplicating an event copies structure, never money', async () => {
  const copy = await one(SA, `select duplicate_event($1,'Awurudu Uthsawaya 2028','2028-04-15','2028-04-15')`, [awurudu])
  assert.equal(Number((await db.query(`select count(*) from income_transactions where event_id = $1`, [copy])).rows[0].count), 0)
  assert.equal(Number((await db.query(`select count(*) from expense_transactions where event_id = $1`, [copy])).rows[0].count), 0)
  assert.ok(Number((await db.query(`select count(*) from event_games where event_id = $1`, [copy])).rows[0].count) > 0)
})
await step('the Super Admin has full access: can review and approve their own expense', async () => {
  const own = await one(SA, `select submit_expense($1::jsonb)`, [JSON.stringify({ category_id: await cat('expense'), event_id: awurudu, amount: 2500, expense_date: today,
    description: 'Decorations', vendor: 'Shop B', payment_method: 'cash', idempotency_key: crypto.randomUUID() })])
  await as(SA, `select review_expense($1,'reviewed','checked')`, [own])
  await as(SA, `select approve_expense($1,'approved','ok')`, [own])
  assert.equal(await one(SA, `select status from expense_transactions where id = $1`, [own]), 'approved')
})
await step('Super Admin transfer is two-step', async () => {
  await as(SA, `select admin_update_user($1,'Finance Reviewer','fin',null,$2,null,'active')`, [T, await roleId('admin')])
  const id = await one(SA, `select initiate_sa_transfer($1)`, [T])
  assert.equal(await one(T, `select is_super_admin()`), false)
  await as(T, `select accept_sa_transfer($1)`, [id])
  assert.equal(await one(T, `select is_super_admin()`), true)
  assert.equal(await one(SA, `select is_super_admin()`), false)
})
await step('audit log records actions and cannot be altered', async () => {
  assert.ok(Number((await db.query(`select count(*) from audit_logs`)).rows[0].count) > 10)
  await rejects(db.query(`delete from audit_logs`))
  await rejects(db.query(`update audit_logs set summary = 'x'`))
})

// --- properties: each property runs its own welfare -------------------------------
// (after the transfer above, T is the Super Admin and SA is an administrator at Head Office)
const prop = async (code) => (await db.query(`select id from properties where code = $1`, [code])).rows[0].id
const HO = await prop('HO'), RIVA = await prop('RIVA')
let R, rivaExpense
await step('properties exist and everything recorded so far belongs to Head Office', async () => {
  assert.equal(Number((await db.query(`select count(*) from properties`)).rows[0].count), 9)
  assert.equal(Number((await db.query(`select count(*) from properties where kind = 'group'`)).rows[0].count), 0)
  for (const t of ['welfare_members', 'events', 'income_transactions', 'expense_transactions', 'committee_terms']) {
    assert.equal(Number((await db.query(`select count(*) from ${t} where property_id <> $1`, [HO])).rows[0].count), 0, t)
  }
})
await step('a property finance officer sees only their own property', async () => {
  R = await one(T, `select admin_create_user('riva.fin@test.lk','Riva-pass-2026!','Riva Finance','rivafin',null,$1,null,false,$2)`, [await roleId('finance_manager'), RIVA])
  const access = await one(R, `select my_access()`)
  assert.equal(access.property.code, 'RIVA')
  assert.deepEqual(access.properties.map((p) => p.code), ['RIVA'])
  assert.equal(Number(await one(R, `select count(*) from expense_transactions`)), 0)
  assert.equal(Number(await one(R, `select count(*) from income_transactions`)), 0)
  assert.equal(Number(await one(R, `select count(*) from users where id <> $1`, [R])), 0)
})
await step('a property records its own money, invisible to Head Office staff', async () => {
  rivaExpense = await one(R, `select submit_expense($1::jsonb)`, [JSON.stringify({ category_id: (await db.query(`select id from transaction_categories where type = 'expense' and ledger = 'general' and is_active limit 1`)).rows[0].id, amount: 4000, expense_date: today,
    description: 'Riva sports day snacks', payment_method: 'cash', idempotency_key: crypto.randomUUID() })])
  assert.equal(await one(T, `select property_id from expense_transactions where id = $1`, [rivaExpense]), RIVA)
  assert.equal(Number(await one(SA, `select count(*) from expense_transactions where id = $1`, [rivaExpense])), 0)
  assert.equal(Number(await one(T, `select count(*) from expense_transactions where id = $1`, [rivaExpense])), 1)
})
await step('reports cover your own property only', async () => {
  await rejects(as(R, `select finance_summary($1::date,$2::date,null,$3)`, ['2020-01-01', '2030-12-31', HO]), /another property/)
  const own = await one(R, `select finance_summary($1::date,$2::date)`, ['2020-01-01', '2030-12-31'])
  assert.equal(Number(own.pending_expenses.amount), 4000)
  const all = await one(T, `select finance_summary($1::date,$2::date)`, ['2020-01-01', '2030-12-31'])
  const ho = await one(T, `select finance_summary($1::date,$2::date,null,$3)`, ['2020-01-01', '2030-12-31', HO])
  assert.equal(Number(all.pending_expenses.amount) - Number(ho.pending_expenses.amount), 4000)
})
await step('a property cannot change another property\'s records', async () => {
  await rejects(as(R, `update expense_transactions set description = 'x' where property_id = $1 returning id`, [HO]).then((r) => { if (!r.length) throw new Error('blocked') }))
  await rejects(as(SA, `select upsert_member(null, $1::jsonb)`, [JSON.stringify({ full_name: 'Sneaky', property_id: RIVA })]), /own property/)
})
await step('each property has its own active committee', async () => {
  const hoTerm = await one(T, `select id from committee_terms where status = 'active' and property_id = $1`, [HO])
  const rivaTerm = await one(T, `select upsert_committee_term(null,'Committee 2026/27',$1::date,($1::date + 365),null,$2)`, [today, RIVA])
  await as(T, `select activate_committee_term($1)`, [rivaTerm])
  assert.equal(await one(T, `select status from committee_terms where id = $1`, [hoTerm]), 'active')
  assert.equal(await one(T, `select status from committee_terms where id = $1`, [rivaTerm]), 'active')
  assert.equal(Number(await one(SA, `select count(*) from committee_terms where id = $1`, [rivaTerm])), 0)
})
await step('property events stay with their own property', async () => {
  const copy = async (name, p) => (await db.query(`insert into events (name, category_id, start_date, end_date, property_id)
    select $1, category_id, start_date, end_date, $2 from events where id = $3 returning id`, [name, p, awurudu])).rows[0].id
  const riva = await copy('Riva Beach Cleanup', RIVA)
  assert.equal(await one(R, `select has_event_permission($1,'view')`, [riva]), true)
  assert.equal(await one(SA, `select has_event_permission($1,'view')`, [riva]), false)
  assert.equal((await one(null, `select property from public_events where id = $1`, [riva])) ?? 'not public', 'not public')
})
await step('only the Super Admin grants access to all properties', async () => {
  await rejects(as(SA, `select admin_set_user_property($1,$2,true)`, [R, RIVA]))
  await as(T, `select admin_set_user_property($1,$2,true)`, [SA, HO])
  assert.equal(Number(await one(SA, `select count(*) from expense_transactions where id = $1`, [rivaExpense])), 1)
  const acc = await one(SA, `select my_access()`); assert.equal(acc.properties.length, 9, JSON.stringify(acc.properties.map(p=>p.code)))
})

// --- several Super Admins ----------------------------------------------------------------
await step('a Super Admin can add and remove other Super Admins, never leaving none', async () => {
  // T is the Super Admin; SA is an administrator after the transfer above
  await rejects(as(SA, `select grant_super_admin($1)`, [SA]))
  await rejects(as(T, `select grant_super_admin($1)`, [X]), /active administrator/)
  await as(T, `select grant_super_admin($1)`, [SA])
  assert.equal(await one(SA, `select is_super_admin()`), true)
  assert.equal(await one(T, `select is_super_admin()`), true)
  await rejects(as(SA, `select admin_update_user($1,'Finance Reviewer','fin',null,$2,null,'inactive')`, [T, await roleId('super_admin')]), /deactivated/)
  await rejects(db.query(`update users set system_role_id = $2 where id = $1`, [X, await roleId('super_admin')]), /Super Admin/)
  await as(SA, `select revoke_super_admin($1)`, [T])
  assert.equal(await one(T, `select is_super_admin()`), false)
  await rejects(as(SA, `select revoke_super_admin($1)`, [SA]), /at least one/)
  await as(SA, `select grant_super_admin($1)`, [T]) // restore for the steps below
  await as(T, `select revoke_super_admin($1)`, [SA])
  assert.equal(await one(SA, `select is_super_admin()`), false)
})

// --- public website ----------------------------------------------------------------
await step('visitors sign up for an open public event, once per name', async () => {
  await db.query(`update events set is_public = true, rsvp_open = false, end_date = greatest(end_date, current_date) where id = $1`, [awurudu])
  await rejects(as(null, `select rsvp_event($1,'Nimal Perera','RIVA',null,null,1)`, [awurudu]), /closed/)
  await db.query(`update events set rsvp_open = true where id = $1`, [awurudu])
  const r = await one(null, `select rsvp_event($1,'Nimal  Perera','riva','Kitchen','077',2)`, [awurudu])
  assert.equal(r.going, 3)
  await rejects(as(null, `select rsvp_event($1,'nimal perera','RIVA',null,null,0)`, [awurudu]), /already/)
  await rejects(as(null, `select rsvp_event($1,'Someone','NOPE',null,null,0)`, [awurudu]), /property/)
  await rejects(as(null, `select rsvp_event($1,'Big Group','HO',null,null,9)`, [awurudu]), /5 guests/)
  assert.equal(await one(null, `select going from public_events where id = $1`, [awurudu]), 3)
  await rejects(as(null, `select * from event_rsvps`))
  assert.equal(Number(await one(T, `select count(*) from event_rsvps where event_id = $1`, [awurudu])), 1)
})
await step('event managers add gallery photos that visitors can see', async () => {
  await rejects(as(R, `insert into event_photos (event_id, url) values ($1, 'https://x/y.jpg')`, [awurudu]))
  await as(T, `insert into event_photos (event_id, url, caption) values ($1, 'https://x/y.jpg', 'Tug of war')`, [awurudu])
  assert.equal(await one(null, `select caption from public_event_photos where event_id = $1`, [awurudu]), 'Tug of war')
  assert.equal(await one(null, `select photo_count from public_events where id = $1`, [awurudu]), 1)
})
await step('the public committee page lists serving committees by property', async () => {
  const rows = await as(null, `select property, position, full_name from public_committee`)
  assert.ok(rows.some((r) => r.property === 'Head Office' && r.position === 'Secretary'))
  await rejects(as(null, `select * from welfare_members`).then((r) => { if (!r.length) throw new Error('hidden') }))
})
await step('notices: property committees post for their own property; visitors see current public ones', async () => {
  await as(T, `insert into notices (title, body, property_id) values ('Company-wide notice', 'Hello', null)`)
  await as(T, `insert into notices (title, property_id, is_public) values ('Committee only', $1, false)`, [HO])
  await as(T, `insert into notices (title, property_id, publish_from) values ('Not yet', $1, current_date + 3)`, [HO])
  await rejects(as(R, `insert into notices (title, property_id) values ('Riva posting for HO', $1)`, [HO]))
  const pub = (await as(null, `select title from public_notices`)).map((r) => r.title)
  assert.deepEqual(pub, ['Company-wide notice'])
  await rejects(as(null, `insert into notices (title) values ('spam')`))
})

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`)
