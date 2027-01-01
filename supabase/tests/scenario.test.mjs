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

await step('username sign-in lookups are limited per internet address; email sign-in never is', async () => {
  const lookup = (ip, id) => db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', '{"role":"anon"}', true), set_config('request.headers', $1, true)`, [JSON.stringify({ 'x-forwarded-for': `${ip}, 10.0.0.1` })])
    await tx.exec(`set local role anon`)
    return Object.values((await tx.query(`select email_for_login($1)`, [id])).rows[0])[0]
  })
  for (let i = 0; i < 10; i++) await lookup('203.0.113.7', `guess${i}`)
  await rejects(lookup('203.0.113.7', 'guess10'), /Too many sign-in attempts/)
  assert.equal(await lookup('203.0.113.7', 'Someone@Test.lk'), 'someone@test.lk')   // email: no lookup, no limit
  assert.equal(await lookup('198.51.100.9', 'guess11'), null)                         // another address is unaffected
  await rejects(as(null, `select count(*) from login_lookups`))                        // the log is private
})

await step('visitors read public settings but not who changed them', async () => {
  assert.ok((await as(null, `select key, value, is_public from system_settings`)).length > 0)
  await rejects(as(null, `select updated_by from system_settings`), /permission denied/)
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
  const shown = await one(T, `insert into event_photos (event_id, url, caption) values ($1, 'https://x/y.jpg', 'Tug of war') returning id`, [awurudu])
  await as(T, `insert into event_photos (event_id, url, caption) values ($1, 'https://x/private.jpg', 'Not for the website')`, [awurudu])
  // new photos start hidden; the committee chooses which ones visitors see
  assert.equal(Number(await one(null, `select count(*) from public_event_photos where event_id = $1`, [awurudu])), 0)
  await as(T, `update event_photos set is_public = true where id = $1`, [shown])
  assert.deepEqual((await as(null, `select caption from public_event_photos where event_id = $1`, [awurudu])).map((r) => r.caption), ['Tug of war'])
  assert.equal(await one(null, `select photo_count from public_events where id = $1`, [awurudu]), 1)
  assert.equal(Number(await one(T, `select count(*) from event_photos where event_id = $1`, [awurudu])), 2) // managers still see both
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

// --- smoke test: every area works property by property, and the Super Admin manages all ---
// RA runs Uga Riva's welfare (Welfare Admin), GF is Uga Ghiri's finance manager, HF is Head Office's.
const GHIRI = await prop('GHIRI')
const cnt = async (uid, sql, params) => Number(await one(uid, sql, params))
const blockedWrite = (p) => rejects(p.then((r) => { if (!r.length) throw new Error('blocked') }))
let RA, GF, HF, rivaMember, rivaEvent, hoMember
await step('property accounts: each property has its own administrators and staff', async () => {
  await rejects(as(SA, `select admin_create_user('x@riva.lk','Riva-pass-2026!','Riva Admin','rivaadmin0',null,$1,null,false,$2)`, [await roleId('admin'), RIVA]), /administrator|Super Admin|own property/i)
  RA = await one(T, `select admin_create_user('admin@riva.lk','Riva-pass-2026!','Riva Admin','rivaadmin',null,$1,null,false,$2)`, [await roleId('admin'), RIVA])
  GF = await one(T, `select admin_create_user('fin@ghiri.lk','Ghiri-pass-2026!','Ghiri Finance','ghirifin',null,$1,null,false,$2)`, [await roleId('finance_manager'), GHIRI])
  HF = await one(T, `select admin_create_user('fin@ho.lk','Head-pass-2026!','HO Finance','hofin',null,$1,null,false,$2)`, [await roleId('finance_manager'), HO])
  assert.equal((await one(RA, `select my_access()`)).property.code, 'RIVA')
  // a property admin creates staff for their own property only
  const s = await one(RA, `select admin_create_user('cashier@riva.lk','Riva-pass-2026!','Riva Cashier','rivacash',null,$1,null,true,null)`, [await roleId('sales_staff')])
  assert.equal(await one(T, `select p.code from users u join properties p on p.id = u.property_id where u.id = $1`, [s]), 'RIVA')
  await rejects(as(RA, `select admin_create_user('sneak@ho.lk','Riva-pass-2026!','Sneak','sneakho',null,$1,null,true,$2)`, [await roleId('staff'), HO]), /own property/)
  await rejects(as(RA, `select admin_update_user($1,'Plain Staff','plain',null,$2,null,'inactive')`, [X, await roleId('staff')]), /another property/)
  await rejects(as(RA, `select admin_set_user_property($1,$2,false)`, [s, HO]))
  // nobody at a property sees another property's people
  assert.equal(await cnt(RA, `select count(*) from users where property_id <> $1`, [RIVA]), 0)
  assert.equal(await cnt(GF, `select count(*) from users where property_id <> $1 and id <> $2`, [GHIRI, GF]), 0)
})
await step('members: each property keeps its own member list', async () => {
  rivaMember = await one(RA, `select upsert_member(null, '{"full_name":"Kasun Riva","employee_id":"R001"}'::jsonb)`)
  assert.equal(await one(T, `select property_id from welfare_members where id = $1`, [rivaMember]), RIVA)
  hoMember = await one(T, `select id from welfare_members where property_id = $1 limit 1`, [HO])
  assert.equal(await cnt(RA, `select count(*) from welfare_members where property_id <> $1`, [RIVA]), 0)
  assert.equal(await cnt(SA, `select count(*) from welfare_members where id = $1`, [rivaMember]), 1) // SA has all-properties access
  assert.equal(await cnt(C, `select count(*) from welfare_members where id = $1`, [rivaMember]), 0)  // Head Office committee member
  await rejects(as(RA, `select upsert_member($1, '{"full_name":"Renamed"}'::jsonb)`, [hoMember]), /another property|not found/i)
  await rejects(as(RA, `select upsert_member(null, $1::jsonb)`, [JSON.stringify({ full_name: 'Planted', property_id: HO })]), /own property/)
})
await step('committees: each property appoints its own committee', async () => {
  const rivaTerm = await one(T, `select id from committee_terms where status = 'active' and property_id = $1`, [RIVA])
  const hoTerm = await one(T, `select id from committee_terms where status = 'active' and property_id = $1`, [HO])
  const pres = (await db.query(`select id from welfare_positions where name = 'President'`)).rows[0].id
  await as(RA, `select assign_committee_member($1,$2,$3)`, [rivaTerm, pres, rivaMember])
  await rejects(as(RA, `select assign_committee_member($1,$2,$3)`, [hoTerm, pres, rivaMember]), /another property/)
  await rejects(as(T, `select assign_committee_member($1,$2,$3)`, [rivaTerm, pres, hoMember]), /members of this property/)
  const appt = await one(T, `select id from committee_assignments where term_id = $1 and is_active limit 1`, [hoTerm])
  await rejects(as(RA, `select remove_committee_member($1)`, [appt]), /another property/)
  await rejects(as(RA, `select upsert_committee_term(null,'Riva for HO',$1::date,($1::date + 365),null,$2)`, [today, HO]))
  assert.equal(await cnt(RA, `select count(*) from committee_terms where property_id <> $1`, [RIVA]), 0)
  assert.equal(await cnt(RA, `select count(*) from committee_assignments a join committee_terms t on t.id = a.term_id where t.property_id <> $1`, [RIVA]), 0)
  const rows = await as(null, `select property_code, position, full_name from public_committee where property_code = 'RIVA'`)
  assert.ok(rows.some((r) => r.full_name === 'Kasun Riva' && r.position === 'President'), JSON.stringify(rows))
})
await step('events: each property runs and sees only its own events', async () => {
  const catId = (await db.query(`select category_id from events where id = $1`, [awurudu])).rows[0].category_id
  rivaEvent = (await as(RA, `insert into events (name, category_id, start_date, end_date) values ('Riva Sports Day', $1, current_date + 10, current_date + 10) returning id, property_id`, [catId]))[0]
  assert.equal(rivaEvent.property_id, RIVA); rivaEvent = rivaEvent.id
  await rejects(as(RA, `insert into events (name, category_id, start_date, end_date, property_id) values ('Planted', $1, current_date, current_date, $2) returning id`, [catId, HO]))
  await blockedWrite(as(RA, `update events set name = 'Hijacked' where id = $1 returning id`, [awurudu]))
  assert.equal(await cnt(RA, `select count(*) from events where property_id <> $1`, [RIVA]), 0)
  assert.equal(await cnt(GF, `select count(*) from events where id = $1`, [rivaEvent]), 0)
  assert.equal(await cnt(HF, `select count(*) from events where id = $1`, [rivaEvent]), 0)
  // the public site shows each property's public events under that property
  await as(RA, `update events set is_public = true, rsvp_open = true where id = $1`, [rivaEvent])
  assert.equal(await one(null, `select property_code from public_events where id = $1`, [rivaEvent]), 'RIVA')
  await one(null, `select rsvp_event($1,'Saman Riva','RIVA',null,null,0)`, [rivaEvent])
  assert.equal(await cnt(RA, `select count(*) from event_rsvps where event_id = $1`, [rivaEvent]), 1)
  assert.equal(await cnt(RA, `select count(*) from event_rsvps where event_id = $1`, [awurudu]), 0)  // HO sign-ups stay private
  assert.equal(await cnt(HF, `select count(*) from event_rsvps where event_id = $1`, [rivaEvent]), 0)
  await rejects(as(RA, `insert into event_photos (event_id, url) values ($1, 'https://x/z.jpg')`, [awurudu]))
  await as(RA, `insert into event_photos (event_id, url) values ($1, 'https://x/riva.jpg')`, [rivaEvent])
})
await step('money: income and expenses stay with their property, approvals too', async () => {
  const incCat = (await db.query(`select id from transaction_categories where type = 'income' and ledger = 'general' and is_active limit 1`)).rows[0].id
  const inc = await one(R, `select record_income($1::jsonb)`, [JSON.stringify({ category_id: incCat, amount: 7500, txn_date: today, description: 'Riva raffle', payment_method: 'cash', idempotency_key: crypto.randomUUID() })])
  assert.equal(await one(T, `select property_id from income_transactions where id = $1`, [inc]), RIVA)
  await rejects(as(R, `select record_income($1::jsonb)`, [JSON.stringify({ category_id: incCat, amount: 1, txn_date: today, description: 'For HO', payment_method: 'cash', property_id: HO, idempotency_key: crypto.randomUUID() })]), /own property/)
  // event money takes the event's property
  await rejects(as(RA, `select record_income($1::jsonb)`, [JSON.stringify({ category_id: incCat, amount: 5, txn_date: today, description: 'x', payment_method: 'cash', idempotency_key: crypto.randomUUID() })]), /income_transactions.create/) // welfare admins don't record money
  const evInc = await one(R, `select record_income($1::jsonb)`, [JSON.stringify({ category_id: await cat('income'), event_id: rivaEvent, amount: 3000, txn_date: today, description: 'Entry fees', payment_method: 'cash', idempotency_key: crypto.randomUUID() })])
  assert.equal(await one(T, `select property_id from income_transactions where id = $1`, [evInc]), RIVA)
  assert.equal(await cnt(HF, `select count(*) from income_transactions where id in ($1, $2)`, [inc, evInc]), 0)
  assert.equal(await cnt(GF, `select count(*) from income_transactions where id in ($1, $2)`, [inc, evInc]), 0)
  // Head Office and Ghiri cannot review or approve Riva's spending; Riva and the Super Admin can
  await rejects(as(HF, `select review_expense($1,'reviewed','ok')`, [rivaExpense]))
  await rejects(as(GF, `select review_expense($1,'reviewed','ok')`, [rivaExpense]))
  await rejects(as(RA, `select review_expense($1,'reviewed','checked')`, [rivaExpense]))           // welfare admins don't review money
  const R2 = await one(T, `select admin_create_user('acct@riva.lk','Riva-pass-2026!','Riva Accounts','rivaacct',null,$1,null,false,$2)`, [await roleId('finance_manager'), RIVA])
  await as(R2, `select review_expense($1,'reviewed','checked')`, [rivaExpense])                       // a second Riva finance person reviews
  await rejects(as(HF, `select approve_expense($1,'approved','ok')`, [rivaExpense]))
  await as(T, `select approve_expense($1,'approved','ok')`, [rivaExpense])
  assert.equal(await one(T, `select status from expense_transactions where id = $1`, [rivaExpense]), 'approved')
})
await step('reports and dashboard: each property sees its own figures; the Super Admin sees each and all', async () => {
  const d = ['2020-01-01', '2030-12-31']
  for (const [fn, extra] of [['finance_summary', ',null'], ['monthly_trend', ''], ['event_financials', ''], ['merchandise_performance', '']]) {
    const q = fn === 'finance_summary' ? `select ${fn}($1::date,$2::date${extra},$3)` : `select * from ${fn}($1::date,$2::date,$3)`
    await rejects(as(R, q, [...d, HO]), /another property/)
    await rejects(as(HF, q, [...d, RIVA]), /another property/)
    await as(T, q, [...d, RIVA]); await as(T, q, [...d, GHIRI])
  }
  await rejects(as(RA, `select dashboard_stats($1)`, [HO]), /another property/)
  const riva = await one(T, `select finance_summary($1::date,$2::date,null,$3)`, [...d, RIVA])
  const own = await one(R, `select finance_summary($1::date,$2::date)`, d)
  assert.deepEqual({ ...own, property_id: null }, { ...riva, property_id: null })
  const ghiri = await one(T, `select finance_summary($1::date,$2::date,null,$3)`, [...d, GHIRI])
  assert.equal(Number(ghiri.pending_expenses.amount), 0)
  const evs = await as(R, `select name, property from event_financials($1::date,$2::date)`, d)
  assert.ok(evs.length > 0 && evs.every((e) => e.property === 'Uga Riva'), JSON.stringify(evs))
  const all = await as(T, `select property from event_financials($1::date,$2::date)`, d)
  assert.ok(new Set(all.map((e) => e.property)).size >= 2)
})
await step('notices: each property posts its own; only all-property staff post company-wide', async () => {
  await as(RA, `insert into notices (title, property_id) values ('Riva cricket practice', $1)`, [RIVA])
  await rejects(as(RA, `insert into notices (title, property_id) values ('Riva for everyone', null)`))
  await blockedWrite(as(RA, `update notices set title = 'Hijacked' where title = 'Company-wide notice' returning id`))
  await blockedWrite(as(RA, `delete from notices where title = 'Company-wide notice' returning id`))
  const pub = await as(null, `select title, property_code from public_notices`)
  assert.ok(pub.some((n) => n.title === 'Riva cricket practice' && n.property_code === 'RIVA'), JSON.stringify(pub))
  await as(T, `insert into notices (title, property_id) values ('Ghiri staff meeting', $1)`, [GHIRI]) // Super Admin posts for any property
})
await step('shared lists and settings are changed only by all-property staff', async () => {
  const pres = (await db.query(`select id, name, description, reports_to, sort_order, max_holders from welfare_positions where name = 'President'`)).rows[0]
  await rejects(as(RA, `select reorder_positions(array[$1]::uuid[])`, [pres.id]), /every property/)
  await rejects(as(RA, `select update_setting('org_name', '"Riva Arena"'::jsonb)`), /every property|Permission/)
  await rejects(as(R, `select upsert_transaction_category(null,'income','Riva-only','general',true)`), /every property|Permission/)
  await as(T, `select reorder_positions(array[$1]::uuid[])`, [pres.id])
  await as(T, `select upsert_transaction_category(null,'income','Shared new category','general',true)`)
})
await step('audit log: property staff see their own property\'s activity only', async () => {
  const seen = await as(RA, `select distinct u.property_id from audit_logs l join users u on u.id = l.user_id`)
  assert.ok(seen.every((r) => r.property_id === RIVA), JSON.stringify(seen))
  assert.ok(await cnt(T, `select count(*) from audit_logs l join users u on u.id = l.user_id where u.property_id = $1`, [RIVA]) > 0)
})
await step('the Super Admin manages every property directly', async () => {
  const m = await one(T, `select upsert_member(null, $1::jsonb)`, [JSON.stringify({ full_name: 'Ghiri Member', property_id: GHIRI })])
  assert.equal(await one(T, `select property_id from welfare_members where id = $1`, [m]), GHIRI)
  assert.equal(await cnt(GF, `select count(*) from welfare_members where id = $1`, [m]), 0) // finance has no member access
  const catId = (await db.query(`select category_id from events where id = $1`, [awurudu])).rows[0].category_id
  const ev = (await as(T, `insert into events (name, category_id, start_date, end_date, property_id) values ('Ghiri Walk', $1, current_date + 5, current_date + 5, $2) returning id`, [catId, GHIRI]))[0].id
  assert.equal(await cnt(RA, `select count(*) from events where id = $1`, [ev]), 0)
  await as(T, `update events set name = 'Riva Sports Day 2027' where id = $1`, [rivaEvent])
  const term = await one(T, `select upsert_committee_term(null,'Ghiri Committee',$1::date,($1::date + 365),null,$2)`, [today, GHIRI])
  await as(T, `select activate_committee_term($1)`, [term])
  assert.equal(await cnt(T, `select count(*) from committee_terms where status = 'active'`), 3) // HO, Riva, Ghiri each have one
  const acc = await one(T, `select my_access()`)
  assert.equal(acc.properties.length, 9)
  assert.ok(acc.all_properties)
})

await step('staff sales are a Head Office project: the money is Head Office\'s whoever records the sale', async () => {
  const v = (await db.query(`select v.id from product_variants v join products p on p.id = v.product_id
    where v.is_active and p.status <> 'archived' and v.stock_qty - v.reserved_qty > 2 limit 1`)).rows[0]
  assert.ok(v, 'a product with stock')
  // someone based at Riva who can see every property records a staff sale
  const multi = await one(T, `select admin_create_user('multi@riva.lk','Riva-pass-2026!','Riva Multi','rivamulti',null,$1,null,false,$2)`, [await roleId('admin'), RIVA])
  await as(T, `select admin_set_user_property($1,$2,true)`, [multi, RIVA])
  await as(multi, `select take_from_stores($1, 1, 'for a sale')`, [v.id])
  assert.equal(await one(T, `select property_id from counter_stock_issues where created_by = $1 order by created_at desc limit 1`, [multi]), HO)
  const sale = await one(multi, `select create_counter_sale($1::jsonb)`, [JSON.stringify({ customer: { full_name: 'Riva Buyer', email: 'rb@test.lk', department: 'Riva' }, items: [{ variant_id: v.id, qty: 1 }] })])
  assert.equal(await one(T, `select property_id from orders where id = $1`, [sale.order_id]), HO)
  await rejects(as(T, `update orders set property_id = $1 where id = $2 returning id`, [RIVA, sale.order_id]).then(async () => {
    if (await one(T, `select property_id from orders where id = $1`, [sale.order_id]) !== HO) throw new Error('moved')
    throw new Error('stayed at Head Office')
  }), /stayed at Head Office/)
  // Riva-only staff cannot record Head Office's staff sales
  await rejects(as(RA, `select create_counter_sale($1::jsonb)`, [JSON.stringify({ customer: { full_name: 'X Y', email: 'xy@test.lk' }, items: [{ variant_id: v.id, qty: 1 }] })]), /Head Office welfare project|Permission/)
  assert.equal(Number((await db.query(`select count(*) from orders where channel = 'counter' and property_id <> $1`, [HO])).rows[0].count), 0)
  assert.equal(Number((await db.query(`select count(*) from counter_stock_issues where property_id <> $1`, [HO])).rows[0].count), 0)
})
await step('staff sales record the buyer\'s property for the breakdown; the sale stays Head Office\'s', async () => {
  const v = (await db.query(`select v.id from product_variants v join products p on p.id = v.product_id
    where v.is_active and p.status <> 'archived' and v.stock_qty - v.reserved_qty > 2 limit 1`)).rows[0]
  const sale = await one(T, `select create_staff_sale($1::jsonb)`, [JSON.stringify({ customer: { full_name: 'Riva Chef', email: 'chef@riva.lk' }, items: [{ variant_id: v.id, qty: 1 }], buyer_property_id: RIVA })])
  const o = (await db.query(`select property_id, buyer_property_id from orders where id = $1`, [sale.order_id])).rows[0]
  assert.deepEqual([o.property_id, o.buyer_property_id], [HO, RIVA])
  const plain = await one(T, `select create_staff_sale($1::jsonb)`, [JSON.stringify({ customer: { full_name: 'HO Person', email: 'ho@test.lk' }, items: [{ variant_id: v.id, qty: 1 }] })])
  assert.equal(await one(T, `select buyer_property_id from orders where id = $1`, [plain.order_id]), HO)
  await as(T, `select set_staff_sale_buyer($1, $2)`, [plain.order_id, GHIRI])
  assert.deepEqual(Object.values((await db.query(`select property_id, buyer_property_id from orders where id = $1`, [plain.order_id])).rows[0]), [HO, GHIRI])
  await rejects(as(E, `select set_staff_sale_buyer($1, $2)`, [plain.order_id, RIVA]))
  await rejects(as(T, `select create_staff_sale($1::jsonb)`, [JSON.stringify({ customer: { full_name: 'X Y', email: 'xy@test.lk' }, items: [{ variant_id: v.id, qty: 1 }], buyer_property_id: crypto.randomUUID() })]), /buyer's property/)
})
await step('every property sees all staff sales (a Head Office project), and cannot change them', async () => {
  const v = (await db.query(`select v.id from product_variants v join products p on p.id = v.product_id
    where v.is_active and p.status <> 'archived' and v.stock_qty - v.reserved_qty > 2 limit 1`)).rows[0]
  const rivaSale = await one(T, `select create_staff_sale($1::jsonb)`, [JSON.stringify({ customer: { full_name: 'Riva Driver', email: 'driver@riva.lk' }, items: [{ variant_id: v.id, qty: 2 }], buyer_property_id: RIVA })])
  const hoSale = await one(T, `select create_staff_sale($1::jsonb)`, [JSON.stringify({ customer: { full_name: 'HO Clerk', email: 'clerk@ho.lk' }, items: [{ variant_id: v.id, qty: 1 }] })])
  // R: Riva finance officer (orders + payments view)
  assert.equal(await cnt(R, `select count(*) from orders where id = $1`, [rivaSale.order_id]), 1)
  assert.equal(await cnt(R, `select count(*) from orders where id = $1`, [hoSale.order_id]), 1)
  assert.equal(await cnt(R, `select count(*) from orders where channel = 'counter'`), Number((await db.query(`select count(*) n from orders where channel = 'counter'`)).rows[0].n))
  await blockedWrite(as(R, `update orders set notes = 'x' where id = $1 returning id`, [hoSale.order_id]))
  assert.equal(await cnt(R, `select coalesce(sum(qty), 0) from order_items where order_id = $1`, [rivaSale.order_id]), 2)
  assert.equal(await cnt(R, `select count(*) from orders where channel = 'online' and property_id <> $1`, [RIVA]), 0) // shop orders unchanged
  await blockedWrite(as(R, `update orders set notes = 'x' where id = $1 returning id`, [rivaSale.order_id]))
  await rejects(as(R, `select set_staff_sale_buyer($1, $2)`, [rivaSale.order_id, GHIRI]))
  await as(T, `select record_cash_payment($1, $2, null, null)`, [rivaSale.order_id, rivaSale.total])
  assert.equal(await cnt(R, `select count(*) from payments where order_id = $1`, [rivaSale.order_id]), 1)
  // the money is still Head Office's: Riva's figures do not include it
  assert.equal(Number((await one(R, `select finance_summary($1::date,$2::date)`, ['2020-01-01', '2030-12-31'])).merchandise?.net_sales ?? 0), 0)
})
await step('stock taken from the stores records which property it is for, and stays Head Office\'s', async () => {
  const v = (await db.query(`select v.id from product_variants v join products p on p.id = v.product_id
    where v.is_active and p.status <> 'archived' and v.stock_qty - public._counter_in_hand(v.id) > 5 limit 1`)).rows[0]
  const before = Number((await db.query(`select public._property_in_hand($1, $2) n`, [v.id, RIVA])).rows[0].n)
  assert.equal(Number(await one(T, `select take_from_stores($1, 3, 'for Riva staff', $2)`, [v.id, RIVA])), before + 3)
  const row = (await db.query(`select property_id, for_property_id from counter_stock_issues where note = 'for Riva staff'`)).rows[0]
  assert.equal(row.for_property_id, RIVA)
  assert.equal(row.property_id, HO)
  await as(T, `select take_from_stores($1, -1, 'back from Riva', null)`, [v.id])
  assert.equal((await db.query(`select for_property_id from counter_stock_issues where note = 'back from Riva'`)).rows[0].for_property_id, HO)
  await rejects(as(T, `select take_from_stores($1, 1, null, $2)`, [v.id, crypto.randomUUID()]), /Choose which property/)
  await rejects(as(E, `select take_from_stores($1, 1, null, $2)`, [v.id, RIVA]))
  // every property sees every batch (Head Office's own and other properties'), read only
  await as(T, `select take_from_stores($1, 2, 'for Ghiri staff', $2)`, [v.id, GHIRI])
  const seen = (await as(R, `select note, qty from counter_stock_issues order by created_at`)).map((r) => r.note)
  assert.ok(seen.includes('for Riva staff') && seen.includes('for Ghiri staff') && seen.includes('back from Riva'))
  await rejects(as(R, `select take_from_stores($1, 1, null, $2)`, [v.id, RIVA]))
})
await step('a property sales person sells to their own staff from what Head Office sent; the money stays Head Office\'s', async () => {
  const v = (await db.query(`select v.id from product_variants v join products p on p.id = v.product_id
    where v.is_active and p.status <> 'archived' and v.stock_qty - v.reserved_qty > 1 and v.stock_qty - public._counter_in_hand(v.id) > 1 limit 1`)).rows[0]
  assert.ok(v, 'a product with stock')
  const seller = await one(T, `select admin_create_user('sales@ghiri.lk','Ghiri-pass-2026!','Ghiri Seller','ghirisales',null,$1,null,false,$2)`, [await roleId('sales_staff'), GHIRI])
  // start with nothing at Ghiri: Ghiri gives back what it still has
  const has = Number(await one(seller, `select coalesce(sum(in_hand), 0) from property_counter_stock($1) where variant_id = $2`, [GHIRI, v.id]))
  if (has > 0) await as(T, `select take_from_stores($1, $2, 'Ghiri gives back', $3)`, [v.id, -has, GHIRI])
  // asks for another property's buyer: the sale is still for the seller's own property, and Head Office's
  const sale = await one(seller, `select create_staff_sale($1::jsonb)`, [JSON.stringify({ customer: { full_name: 'Ghiri Cook', email: 'cook@ghiri.lk' }, items: [{ variant_id: v.id, qty: 1 }], buyer_property_id: RIVA, paid: true })])
  const o = (await db.query(`select property_id, buyer_property_id, payment_status from orders where id = $1`, [sale.order_id])).rows[0]
  assert.deepEqual([o.property_id, o.buyer_property_id, o.payment_status], [HO, GHIRI, 'paid'])
  assert.match(sale.receipt_no, /^HO-\d+$/)
  // can only hand over what Head Office sent to Ghiri
  await rejects(as(seller, `select update_order_status($1, 'delivered', 'Handed over')`, [sale.order_id]), /received from Head Office/)
  await as(T, `select take_from_stores($1, 1, 'one more for Ghiri', $2)`, [v.id, GHIRI])
  await as(seller, `select update_order_status($1, 'delivered', 'Handed over')`, [sale.order_id])
  assert.equal(await one(T, `select status from orders where id = $1`, [sale.order_id]), 'delivered')
  assert.equal(Number(await one(seller, `select in_hand from property_counter_stock($1) where variant_id = $2`, [GHIRI, v.id])), 0)
  // cannot touch another property's staff sales, nor take stock from the Head Office store
  const rivaSale = await one(T, `select create_staff_sale($1::jsonb)`, [JSON.stringify({ customer: { full_name: 'Riva Guard', email: 'guard@riva.lk' }, items: [{ variant_id: v.id, qty: 1 }], buyer_property_id: RIVA })])
  await rejects(as(seller, `select record_cash_payment($1, $2, null, null)`, [rivaSale.order_id, rivaSale.total]), /another property/)
  await rejects(as(seller, `select set_staff_sale_buyer($1, $2)`, [rivaSale.order_id, GHIRI]), /another property/)
  await rejects(as(seller, `select set_staff_sale_buyer($1, $2)`, [sale.order_id, RIVA]), /own property/)
  await rejects(as(seller, `select take_from_stores($1, 1, null, $2)`, [v.id, GHIRI]), /Head Office welfare project/)
  await rejects(as(seller, `select create_counter_sale($1::jsonb)`, [JSON.stringify({ customer: { full_name: 'X Y', email: 'xy@test.lk' }, items: [{ variant_id: v.id, qty: 1 }] })]), /Head Office welfare project/)
  // every staff sale is still filed under Head Office
  assert.equal(Number((await db.query(`select count(*) from orders where channel = 'counter' and property_id <> $1`, [HO])).rows[0].count), 0)
  // the Orders count shows the seller their own property's open staff sales, not Head Office's or Riva's
  // (the Riva sale above is still open: it must not count for Ghiri)
  const ghiriOpen = Number((await db.query(`select count(*) from orders where status not in ('delivered','cancelled')
    and (property_id = $1 or (channel = 'counter' and buyer_property_id = $1))`, [GHIRI])).rows[0].count)
  assert.equal(Number((await one(seller, `select dashboard_stats(null)`)).open_orders), ghiriOpen)
  const setStatus = (s) => db.transaction(async (tx) => {  // test-only: skip the order-workflow guard to reopen the sale
    await tx.exec(`set local session_replication_role = replica`)
    await tx.query(`update orders set status = $2 where id = $1`, [sale.order_id, s])
  })
  await setStatus('pending')  // Ghiri's own sale open again
  assert.equal(Number((await one(seller, `select dashboard_stats(null)`)).open_orders), ghiriOpen + 1)
  await setStatus('delivered')
  assert.ok(Number((await one(T, `select dashboard_stats(null)`)).open_orders) > ghiriOpen, 'Head Office still sees every open order')
})
const propImport = join(import.meta.dirname, '..', 'imports', 'umbrella_properties.sql')
if (existsSync(propImport)) {
  await step('the property umbrella sheets import as Head Office sales with their buyers\' properties, once', async () => {
    if (!(await db.query(`select 1 from products where code = 'UGA-UMBRELLA'`)).rows.length) {
      const cat = (await db.query(`select id from product_categories limit 1`)).rows[0].id
      const p = (await db.query(`insert into products (code, name, slug, category_id, purchase_cost, public_price, status) values ('UGA-UMBRELLA','UGA Umbrella','uga-umbrella',$1,1271,2000,'active') returning id`, [cat])).rows[0].id
      const vv = (await db.query(`insert into product_variants (product_id, sku) values ($1, 'UGA-UMB') returning id`, [p])).rows[0].id
      await db.query(`select _move_stock($1, 'stock_in', 200, 0, 1271, null, 'test stock')`, [vv])
    }
    await db.exec(readFileSync(propImport, 'utf8'))
    const rows = (await db.query(`select p.code, sum(i.qty)::int q, bool_and(o.property_id = $1) ho from orders o join order_items i on i.order_id = o.id
      join properties p on p.id = o.buyer_property_id where o.legacy_ref ~ '^(JB|TB|UL|UV|GH|CH)-SHEET-' group by p.code order by p.code`, [HO])).rows
    assert.deepEqual(Object.fromEntries(rows.map((r) => [r.code, r.q])), { BAY: 6, CHENA: 2, GHIRI: 1, HALL: 2, JB: 8, PRAVA: 18, RIVA: 6, ULA: 5 })
    assert.ok(rows.every((r) => r.ho), 'every imported sale belongs to Head Office')
    await rejects(db.exec(readFileSync(propImport, 'utf8')), /already been imported/)
  })
}

await step('event statuses follow the calendar: ongoing on the day, completed after, cancelled untouched', async () => {
  const cat = (await db.query(`select id from event_categories where kind = 'general' limit 1`)).rows[0].id
  const add = async (name, from, to, status = 'planning') => (await db.query(
    `insert into events (name, category_id, start_date, end_date, status) values ($1, $2, current_date + $3::int, current_date + $4::int, $5) returning id, status`,
    [name, cat, from, to, status])).rows[0]
  const statusOf = async (id) => (await db.query(`select status from events where id = $1`, [id])).rows[0].status
  // Saving sets the right status straight away (dates far enough from today that time zones do not matter).
  assert.equal((await add('Held last week', -7, -6, 'upcoming')).status, 'completed')
  const now = await add('Running now', -2, 2, 'upcoming')
  assert.equal(now.status, 'ongoing')
  const later = await add('Next month', 30, 30, 'planning')
  assert.equal(later.status, 'planning')                                   // before the event, people choose planning/upcoming
  assert.equal((await add('Called off', -7, -7, 'cancelled')).status, 'cancelled')
  // A party held yesterday that was saved before this rule existed: the daily refresh completes it.
  const stale = await add('Stale party', 30, 30, 'upcoming')
  await db.query(`alter table events disable trigger events_status_by_date`)
  await db.query(`update events set start_date = current_date - 5, end_date = current_date - 5 where id = $1`, [stale.id])
  await db.query(`alter table events enable trigger events_status_by_date`)
  assert.equal(await statusOf(stale.id), 'upcoming')
  assert.ok(await one(null, `select refresh_event_statuses()`) >= 1)        // anyone may run it; it only fixes dates
  assert.equal(await statusOf(stale.id), 'completed')
  assert.equal(await one(null, `select refresh_event_statuses()`), 0)       // nothing left to change
  // Moving an event's dates into the future puts it back to upcoming.
  await db.query(`update events set start_date = current_date + 40, end_date = current_date + 40 where id = $1`, [now.id])
  assert.equal(await statusOf(now.id), 'upcoming')
})

await step('an event can ask its own sign-up questions, hide guests and close by itself', async () => {
  const cat = (await db.query(`select id from event_categories where kind = 'general' limit 1`)).rows[0].id
  const form = { title: 'Apply', guests: false, questions: [
    { key: 'gender', label: 'Gender', type: 'choice', options: ['Female', 'Male'], required: true },
    { key: 'joined', label: 'Date you joined', type: 'date', required: true },
    { key: 'epf', label: 'EPF number', type: 'text' }] }
  const ev = (await db.query(`insert into events (name, category_id, start_date, end_date, is_public, rsvp_open, rsvp_form)
    values ('Archery', $1, current_date + 20, current_date + 20, true, true, $2) returning id`, [cat, JSON.stringify(form)])).rows[0].id
  const signUp = (name, answers, guests = 0) => as(null, `select rsvp_event($1, $2, null, null, null, $3, null, $4::jsonb)`, [ev, name, guests, JSON.stringify(answers)])
  await rejects(signUp('Nimal Perera', { joined: '2024-01-05' }), /Please answer: Gender/)
  await rejects(signUp('Nimal Perera', { gender: 'Other', joined: '2024-01-05' }), /Choose an option for: Gender/)
  await rejects(signUp('Nimal Perera', { gender: 'Male', joined: 'last year' }), /Enter a date/)
  await rejects(signUp('Nimal Perera', { gender: 'Male', joined: '2024-01-05' }, 2), /does not take guests/)
  await signUp('Nimal Perera', { gender: 'Male', joined: '2024-01-05', epf: ' 1234 ', extra: 'ignored' })
  const a = (await db.query(`select answers from event_rsvps where event_id = $1`, [ev])).rows[0].answers
  assert.deepEqual(a, { gender: 'Male', joined: '2024-01-05', epf: '1234' })          // only its own questions, trimmed
  assert.equal(await one(null, `select rsvp_form->>'title' from public_events where id = $1`, [ev]), 'Apply')
  await rejects(as(null, `select answers from event_rsvps`))                           // visitors never see answers
  // the old call without answers still works for events with no questions
  const plain = (await db.query(`insert into events (name, category_id, start_date, end_date, is_public, rsvp_open) values ('Party', $1, current_date + 5, current_date + 5, true, true) returning id`, [cat])).rows[0].id
  await as(null, `select rsvp_event($1, 'Kamala Silva', null, null, null, 1, null)`, [plain])
  // a closing time in the past shuts sign-ups
  await db.query(`update events set rsvp_form = rsvp_form || '{"closes_at":"2000-01-01T00:00:00Z"}' where id = $1`, [ev])
  assert.equal(await one(null, `select rsvp_open from public_events where id = $1`, [ev]), false)
  await rejects(signUp('Late Person', { gender: 'Female', joined: '2023-02-02' }), /closed/)
})

await step('sports meet: houses, limits, heats, and individual wins count for the house', async () => {
  const cat = (await db.query(`select id from event_categories where kind = 'sports' limit 1`)).rows[0].id
  const mk = async (name) => (await db.query(`insert into events (name, category_id, start_date, end_date, is_public) values ($1, $2, current_date + 60, current_date + 60, true) returning id`, [name, cat])).rows[0].id
  const ev = await mk('Sports Meet')
  await rejects(as(X, `select setup_sports_meet($1, 'six', 3, true)`, [ev]))                 // needs event management
  const setup = await one(SA, `select setup_sports_meet($1, 'six', 3, true)`, [ev])
  assert.deepEqual(setup, { houses: 6, games_added: 23 })
  assert.equal((await one(SA, `select setup_sports_meet($1, null, 3, true)`, [ev])).games_added, 0)   // running it again adds nothing
  assert.equal((await db.query(`select to_char(scheduled_at at time zone 'Asia/Colombo', 'HH24:MI') t from event_games where event_id = $1 and name = '100 m (men)'`, [ev])).rows[0].t, '08:30')

  // the proposal's own example: 10437 ends in 37, 37 / 6 leaves 1, so House 2
  const people = Array.from({ length: 24 }, (_, i) => ({ full_name: `Runner ${i}`, employee_no: String(10400 + i), gender: 'Male', property: i % 2 ? 'Uga Bay' : 'jungle beach' }))
  const imp = await one(SA, `select import_participants($1, $2::jsonb)`, [ev, JSON.stringify([...people,
    { full_name: 'Example Person', employee_no: '10437', gender: 'F' }, { full_name: 'Example Again', employee_no: '10437' },
    { full_name: 'Lost Person', employee_no: '1', property: 'Uga Nowhere' }, { full_name: 'No Number' }])])
  assert.equal(imp.imported, 26); assert.equal(imp.without_house, 1)
  assert.deepEqual(imp.errors.map((e) => e.row), [26, 27])
  const ppl = (await db.query(`select p.id, p.full_name, t.house_no, t.id team from participants p left join teams t on t.id = p.team_id where p.event_id = $1`, [ev])).rows
  const who = (n) => ppl.find((p) => p.full_name === n)
  assert.equal(who('Example Person').house_no, 2)
  assert.equal(who('Runner 0').house_no, 1); assert.equal(who('Runner 5').house_no, 6)
  await rejects(as(SA, `select setup_sports_meet($1, 'four', 3, false)`, [ev]), /cannot be replaced/)

  const game = async (n) => (await db.query(`select id from event_games where event_id = $1 and name = $2`, [ev, n])).rows[0].id
  const enter = (g, p) => as(SA, `insert into competition_entries (game_id, participant_id) values ($1, $2) returning id`, [g, p.id])
  const g100 = await game('100 m (men)')
  for (let i = 0; i < 18; i++) await enter(g100, who(`Runner ${i}`))                         // 3 per house, 6 houses
  await rejects(enter(g100, who('Runner 18')), /House 1 already has 3 entries/)
  await rejects(enter(g100, who('Example Person')), /only for men/)
  await rejects(enter(await game('Long jump (men)'), who('No Number')), /no house/)
  for (const n of ['200 m (men)', '400 m (men)']) await enter(await game(n), who('Runner 0'))
  await rejects(enter(await game('800 m (men)'), who('Runner 0')), /already in 3 individual events/)
  await enter(await game('Sack race'), who('Runner 0'))                                       // fun events do not count
  const other = await mk('Another Meet')
  await as(SA, `select setup_sports_meet($1, 'property', null, true)`, [other])
  const og = (await db.query(`select id from event_games where event_id = $1 and name = 'Sack race'`, [other])).rows[0].id
  await rejects(enter(og, who('Runner 1')), /not registered for this event/)
  const v = await one(SA, `select import_participants($1, '[{"full_name":"Villa One","property":"Uga Riva"},{"full_name":"Bay One","property":"The Bay"}]'::jsonb)`, [other])
  assert.equal(v.without_house, 0)
  assert.deepEqual((await db.query(`select t.name from participants p join teams t on t.id = p.team_id where p.event_id = $1 order by 1`, [other])).rows.map((r) => r.name), ['Uga Bay', 'Uga Villas'])

  // heats: 18 runners in 8 lanes make 3 heats of 6, one runner from each house in every heat
  const pts = async (h) => Number((await as(SA, `select points from event_points_table where event_id = $1 and team_name = $2`, [ev, h]))[0].points)
  assert.equal(await pts('House 1'), 0)
  assert.deepEqual(await one(SA, `select draw_heats($1, 8)`, [g100]), { entries: 18, heats: 3 })
  const spread = (await db.query(`select l.heat_no, count(*)::int n, count(distinct p.team_id)::int h from race_lanes l join competition_entries e on e.id = l.entry_id join participants p on p.id = e.participant_id where l.game_id = $1 group by 1 order by 1`, [g100])).rows
  assert.deepEqual(spread.map((r) => [r.n, r.h]), [[6, 6], [6, 6], [6, 6]])
  await rejects(as(SA, `select draw_final($1, 8)`, [g100]), /Heat 1 has no times/)
  const lanes = async (round) => (await db.query(`select l.id, l.lane, p.full_name from race_lanes l join competition_entries e on e.id = l.entry_id join participants p on p.id = e.participant_id where l.game_id = $1 and l.round = $2`, [g100, round])).rows
  const time = (rows, add) => JSON.stringify(rows.map((r) => ({ id: r.id, seconds: add + Number(r.full_name.split(' ')[1]) / 10 })))
  await rejects(as(X, `select record_times($1, $2::jsonb)`, [g100, time(await lanes('heat'), 12)]))
  await rejects(as(SA, `update race_lanes set seconds = 1 where game_id = $1`, [g100]), /permission denied/)
  await as(SA, `select record_times($1, $2::jsonb)`, [g100, time(await lanes('heat'), 12)])
  await rejects(as(SA, `select draw_heats($1, 8)`, [g100]), /already recorded/)
  assert.equal(await one(SA, `select draw_final($1, 8)`, [g100]), 8)
  const final = await lanes('final')
  assert.deepEqual(final.map((r) => r.full_name).sort(), Array.from({ length: 8 }, (_, i) => `Runner ${i}`))
  assert.equal(final.find((r) => r.full_name === 'Runner 0').lane, 4)
  await rejects(as(SA, `select finish_race($1)`, [g100]), /Enter the times/)
  await as(SA, `select record_times($1, $2::jsonb)`, [g100, time(final, 11.5)])
  assert.equal(await one(SA, `select finish_race($1)`, [g100]), 8)
  await rejects(as(SA, `select finish_race($1)`, [g100]), /already recorded/)
  // 1st 5, 2nd 3, 3rd 1, plus 1 for each house that entered (once, not once per runner)
  assert.deepEqual([await pts('House 1'), await pts('House 2'), await pts('House 3'), await pts('House 4')], [6, 4, 2, 1])

  // a team event adds to the same total, and the public scoreboard agrees
  const relay = await game('4 x 100 m relay (men)')
  await as(SA, `insert into competition_entries (game_id, team_id, squad) values ($1, $2, 'A, B, C, D')`, [relay, who('Runner 3').team])
  await as(SA, `select record_result($1, 1, $2, null, '52.10 s', null, null)`, [relay, who('Runner 3').team])
  await rejects(as(SA, `select record_result($1, 2, $2, null, null, null, null)`, [relay, who('Runner 3').team]), /already has a place/)
  const pub = await as(null, `select team_name, points, golds, participation from public_event_standings where event_id = $1 order by points desc`, [ev])
  assert.equal(pub.length, 6)
  assert.deepEqual([pub[0].team_name, Number(pub[0].points), pub[0].golds, Number(pub[0].participation)], ['House 4', 12, 1, 2])
  const win = (await as(null, `select winner, house, score from public_event_results where event_id = $1 and place = 1 and game = '100 m (men)'`, [ev]))[0]
  assert.deepEqual(win, { winner: 'Runner 0', house: 'House 1', score: '11.50 s' })

  // next year's copy keeps the houses and limits but no people or results
  const copy = await one(SA, `select duplicate_event($1, 'Next Meet', current_date + 400, current_date + 400)`, [ev])
  const c = (await db.query(`select house_rule, max_individual_entries m, (select count(*)::int from teams where event_id = e.id and house_no is not null) h,
    (select entries_per_house from event_games where event_id = e.id and name = '100 m (men)') ph from events e where id = $1`, [copy])).rows[0]
  assert.deepEqual(c, { house_rule: 'number', m: 3, h: 6, ph: 3 })
})

await step('budget lines show planned, spent and waiting, and warn before an approval goes over', async () => {
  const [boss, ev, other] = [T, awurudu, battle]                                              // T is the Super Admin by now
  await db.query(`update events set allocated_budget = 200000 where id = $1`, [ev])
  const line = async (e, name, amount) => (await as(boss, `insert into event_budget_lines (event_id, category, amount) values ($1, $2, $3) returning id`, [e, name, amount]))[0].id
  const lunch = await line(ev, 'Test lunch', 10000), tents = await line(ev, 'Test tents', 5000), foreign = await line(other, 'Test cones', 100)
  const expCat = await cat('expense')
  const spend = (uid, amount, budget_line_id) => one(uid, `select submit_expense($1::jsonb)`, [JSON.stringify({ category_id: expCat, event_id: ev, amount, budget_line_id, expense_date: today,
    description: 'Budget test', vendor: crypto.randomUUID(), payment_method: 'cash', idempotency_key: crypto.randomUUID() })])
  const approve = async (id) => { await as(boss, `select review_expense($1,'reviewed','ok')`, [id]); await as(boss, `select approve_expense($1,'approved','ok')`, [id]) }
  const row = async (id) => { const r = (await as(boss, `select * from event_budget_status($1)`, [ev])).find((x) => x.line_id === id); return r && [Number(r.planned), Number(r.spent), Number(r.waiting)] }
  const check = (id) => one(boss, `select expense_budget_check($1)`, [id])
  const loose = (await row(null)) ?? [0, 0, 0]
  await rejects(spend(boss, 100, foreign), /same event/)
  const a = await spend(boss, 8000, lunch)
  assert.deepEqual(await row(lunch), [10000, 0, 8000])
  assert.equal(Number((await check(a)).line_over), 0)
  await approve(a)
  assert.deepEqual(await row(lunch), [10000, 8000, 0])
  const b = await spend(boss, 3500, null)
  assert.equal((await row(null))[2], loose[2] + 3500)
  assert.equal((await check(b)).line, null); assert.equal((await check(b)).has_lines, true)
  await as(boss, `select set_expense_budget_line($1, $2)`, [b, lunch])
  const c = await check(b)
  assert.deepEqual([c.line, Number(c.line_spent), Number(c.line_over)], ['Test lunch', 8000, 1500])
  await approve(b)                                                                            // over budget warns, it does not block
  assert.deepEqual(await row(lunch), [10000, 11500, 0])
  await rejects(as(boss, `select set_expense_budget_line($1, $2)`, [b, tents]), /already decided/)
  await rejects(as(boss, `delete from event_budget_lines where id = $1`, [lunch]))              // it has expenses
  // correcting 3500 to 1000: only the difference is waiting, and the check leaves out the replaced amount
  const fix = await one(boss, `select submit_correction('expense', $1, '{"amount":"1000"}'::jsonb, 'Wrong amount')`, [b])
  assert.deepEqual(await row(lunch), [10000, 11500, -2500])
  assert.equal(Number((await check(fix)).line_over), 0)
  await approve(fix)
  assert.deepEqual(await row(lunch), [10000, 9000, 0])
  const move = await one(boss, `select submit_correction('expense', $1, $2::jsonb, 'Wrong line')`, [fix, JSON.stringify({ budget_line_id: tents })])
  await approve(move)
  assert.deepEqual([await row(lunch), await row(tents)], [[10000, 8000, 0], [5000, 1000, 0]])
  // the whole event over its budget
  const big = await spend(boss, 500000, tents)
  assert.ok(Number((await check(big)).event_over) > 0)
  // people without a finance role on the event see none of this
  await rejects(as(X, `select * from event_budget_status($1)`, [ev]), /Permission denied/)
  await rejects(as(X, `select expense_budget_check($1)`, [big]), /Permission denied/)
  await rejects(as(X, `select set_expense_budget_line($1, null)`, [big]), /Permission denied/)
  assert.ok(Number((await db.query(`select count(*) from audit_logs where entity_type = 'event_budget_lines'`)).rows[0].count) >= 3)
})

await step('a receipt is emailed once, by people who take payments, and a wrong address can be corrected', async () => {
  const boss = T                                                                                // T is the Super Admin by now
  const vid = (await db.query(`select v.id from product_variants v join products p on p.id = v.product_id
    where v.is_active and p.status = 'active' limit 1`)).rows[0].id
  await db.query(`select _move_stock($1, 'stock_in', 10, 0, 100, null, 'Test stock')`, [vid])
  const sale = (paid) => one(boss, `select create_staff_sale($1::jsonb)`, [JSON.stringify({ customer: { full_name: 'Receipt Buyer', email: 'buyer@typo.lk', department: 'IT' }, items: [{ variant_id: vid, qty: 1 }], paid })])
  const claim = (uid, id, resend = false, email = null) => one(uid, `select claim_receipt_email($1, $2, $3)`, [id, resend, email])
  const unpaid = await sale(false), r = await sale(true)
  await rejects(claim(boss, unpaid.order_id), /No payment has been recorded/)
  await rejects(claim(X, r.order_id), /Permission denied/)
  await rejects(claim(null, r.order_id))
  const a = await claim(boss, r.order_id)
  assert.equal(a.email, 'buyer@typo.lk'); assert.equal(a.receipt_no, r.receipt_no); assert.equal(a.items.length, 1); assert.ok(a.seller && a.org_name && a.received_by)
  assert.deepEqual(await claim(boss, r.order_id), { already: true })                            // a second click while it is on its way
  await rejects(as(X, `select finish_receipt_email($1, true)`, [a.id]), /Nothing to finish/)
  await as(boss, `select finish_receipt_email($1, false, 'mailbox unavailable')`, [a.id])
  const b = await claim(boss, r.order_id)                                                       // a failed one may go again
  await as(boss, `select finish_receipt_email($1, true)`, [b.id])
  await rejects(as(boss, `select finish_receipt_email($1, true)`, [b.id]), /Nothing to finish/)
  assert.deepEqual(await claim(boss, r.order_id), { already: true })
  await rejects(claim(boss, r.order_id, true, 'not an email'), /valid email/)
  const c = await claim(boss, r.order_id, true, ' Buyer@Right.lk ')
  assert.equal(c.email, 'buyer@right.lk')
  assert.equal((await db.query(`select customer_email from orders where id = $1`, [r.order_id])).rows[0].customer_email, 'buyer@right.lk')
  await claim(boss, r.order_id, true); await claim(boss, r.order_id, true)
  await rejects(claim(boss, r.order_id, true), /several times/)
  assert.deepEqual((await db.query(`select status from order_status_history where order_id = $1 and status in ('receipt_emailed','email_corrected') order by id`, [r.order_id])).rows.map((x) => x.status), ['receipt_emailed', 'email_corrected'])
  await rejects(as(boss, `insert into receipt_emails (order_id, payment_id, receipt_no, email) select order_id, payment_id, 'X', 'x@x.lk' from receipt_emails limit 1`))
  assert.equal((await as(X, `select * from receipt_emails`)).length, 0)
})

await step('the people copied on receipts are set by administrators and hidden from visitors', async () => {
  await as(T, `select update_setting('receipt_cc', '"one@test.lk, two@test.lk"')`)
  assert.equal(await one(T, `select value #>> '{}' from system_settings where key = 'receipt_cc'`), 'one@test.lk, two@test.lk')
  await rejects(as(X, `select update_setting('receipt_cc', '""')`), /Permission denied/)
  assert.equal((await as(null, `select value from system_settings where key = 'receipt_cc'`)).length, 0)
})

await step('administrators manage the payment emails on the website, and nothing else in the settings', async () => {
  const save = (uid, cc, auto = true, intro = '', sign = '') => as(uid, `select update_email_settings($1, $2, $3, '', $4)`, [cc, auto, intro, sign])
  const A = await one(T, `select admin_create_user('mailadmin@test.lk','Mail-pass-2026!','Mail Admin','mailadmin',null,$1,null,false,$2)`, [await roleId('admin'), RIVA])
  await db.query(`update users set all_properties = true where id = $1`, [A])
  await save(A, ' One@test.lk; two@test.lk, one@test.lk ', false, '  Hello  ', 'The team')
  assert.equal(await one(T, `select value #>> '{}' from system_settings where key = 'receipt_cc'`), 'one@test.lk, two@test.lk')
  assert.deepEqual(await one(T, `select value from system_settings where key = 'receipt_email'`), { auto: false, intro: 'Hello', closing: '', sign_off: 'The team' })
  await rejects(save(A, 'one@test.lk, nonsense'), /Not a valid email address: nonsense/)
  await rejects(save(A, Array.from({ length: 11 }, (_, i) => `p${i}@test.lk`).join(',')), /At most 10/)
  await rejects(save(A, '', true, 'x'.repeat(501)), /too long/)
  await rejects(as(A, `select update_setting('receipt_cc', '""')`), /Permission denied/)
  await rejects(save(X, ''), /only administrators/)
  await rejects(save(RA, ''), /every property/)
  await rejects(save(null, ''), /permission denied/i)
  assert.equal((await as(null, `select value from system_settings where key = 'receipt_email'`)).length, 0)
  await save(T, '')
  assert.equal(await one(T, `select value #>> '{}' from system_settings where key = 'receipt_cc'`), '')
})

await step('a sponsor pays part of an order, and its share stays owed until it pays', async () => {
  const vid = (await db.query(`select v.id from product_variants v join products p on p.id = v.product_id where v.is_active and p.status = 'active' limit 1`)).rows[0].id
  await db.query(`select _move_stock($1, 'stock_in', 20, 0, 100, null, 'Test stock')`, [vid])
  const sale = await one(T, `select create_staff_sale($1::jsonb)`, [JSON.stringify({ customer: { full_name: 'Sponsored Hotel', email: 'hotel@test.lk', department: 'IT' }, items: [{ variant_id: vid, qty: 7 }], paid: false })])
  const id = sale.order_id, order = async () => (await db.query(`select total::float, gross_total::float gross, discount_total::float off, payment_status from orders where id = $1`, [id])).rows[0]
  const line = async () => (await db.query(`select line_total::float t, line_discount::float d from order_items where order_id = $1`, [id])).rows[0]
  const share = async (uid = T) => (await as(uid, `select * from sponsor_shares($1)`, [id]))[0]
  const balance = async () => Number(await one(T, `select finance_summary('2020-01-01', '2100-01-01') ->> 'cash_balance'`))
  const split = (uid, buyer, name = 'Head Office') => as(uid, `select set_order_sponsor($1, $2, $3)`, [id, name, buyer])
  const full = (await order()).total, cost = Number(await one(T, `select order_cost($1)`, [id]))
  assert.ok(cost > 0 && cost < full)
  await rejects(split(X, cost), /Permission denied/); await rejects(split(RA, cost), /Permission denied|not found/)
  await rejects(split(T, 0), /more than zero/); await rejects(split(T, full), /less than/); await rejects(split(T, cost, 'x'), /2 to 40/)
  await rejects(as(T, `select record_sponsor_payment($1, current_date, 'cash')`, [id]), /no sponsor/)
  await split(T, cost)
  assert.deepEqual(await order(), { total: cost, gross: full, off: full - cost, payment_status: 'unpaid' })
  assert.deepEqual(await line(), { t: cost, d: full - cost })
  await rejects(split(T, 1), /already has a sponsor/)
  await as(T, `select remove_order_sponsor($1)`, [id])
  assert.deepEqual([await order(), await line()], [{ total: full, gross: full, off: 0, payment_status: 'unpaid' }, { t: full, d: 0 }])
  await split(T, cost)
  // the buyer pays only their part; the sponsor still owes the rest
  const before = await balance()
  await rejects(as(T, `select record_cash_payment($1, $2, now(), null)`, [id, full]), /must equal/)
  await as(T, `select record_cash_payment($1, $2, now(), null)`, [id, cost])
  assert.ok(Math.abs(await balance() - before - cost) < 0.001)
  let s = await share(); assert.deepEqual([Number(s.amount), Number(s.buyer_total), s.paid], [full - cost, cost, false])
  await rejects(as(T, `select remove_order_sponsor($1)`, [id]), /already recorded/)
  await rejects(as(X, `select record_sponsor_payment($1, current_date, 'cash')`, [id]), /Permission denied/)
  await as(T, `select record_sponsor_payment($1, current_date, 'bank_transfer', 'TRF-1')`, [id])
  s = await share(); assert.deepEqual([s.paid, s.txn_status], [true, 'approved'])
  assert.equal(Number(await one(T, `select sum(i.amount) from income_transactions i join transaction_categories c on c.id = i.category_id where c.name = 'Company Sponsorship' and c.is_company_funding`)), full - cost)
  assert.ok(Math.abs(await balance() - before - full) < 0.001)                                                  // all of it, counted once
  await rejects(as(T, `select record_sponsor_payment($1, current_date, 'cash')`, [id]), /already recorded/)
  await rejects(as(X, `select * from sponsor_shares()`), /Permission denied/)
  await rejects(as(null, `select * from sponsor_shares()`), /permission denied/i)
  await rejects(as(T, `select * from order_sponsorships`), /permission denied/i)
})

await step('a staff sale email can be corrected, alone or on all sales of the buyer', async () => {
  const vid = (await db.query(`select v.id from product_variants v join products p on p.id = v.product_id where v.is_active and p.status = 'active' limit 1`)).rows[0].id
  await db.query(`select _move_stock($1, 'stock_in', 20, 0, 100, null, 'Test stock')`, [vid])
  const sell = async (name) => (await one(T, `select create_staff_sale($1::jsonb)`, [JSON.stringify({ customer: { full_name: name, email: 'typo@wrng.lk', department: 'IT' }, items: [{ variant_id: vid, qty: 1 }], paid: false })])).order_id
  const a = await sell('Typo Buyer'), b = await sell('Typo Buyer'), other = await sell('Someone Else')
  const mail = async (id) => (await db.query(`select customer_email e from orders where id = $1`, [id])).rows[0].e
  const cust = async () => (await db.query(`select c.email e from customers c join orders o on o.customer_id = c.id where o.id = $1`, [a])).rows[0].e
  const set = (uid, id, email, all = false) => one(uid, `select set_sale_email($1, $2, $3)`, [id, email, all])
  await rejects(set(X, a, 'x@right.lk'), /Permission denied/)
  await rejects(as(null, `select set_sale_email($1, 'x@right.lk', false)`, [a]), /permission denied/i)
  for (const bad of ['', 'nope', 'a@b', 'a b@c.lk', 'a@c.lk,b@c.lk']) await rejects(set(T, a, bad), /valid email/)
  assert.equal(await set(T, a, ' Typo@WRNG.lk '), 0)
  assert.equal(await set(T, a, 'One@Right.lk'), 1)                                         // this sale only
  assert.deepEqual([await mail(a), await mail(b), await cust()], ['one@right.lk', 'typo@wrng.lk', 'typo@wrng.lk'])
  assert.equal(await set(T, a, 'typo@wrng.lk'), 1)
  assert.equal(await set(T, a, 'all@right.lk', true), 2)                                    // every sale of this buyer
  assert.deepEqual([await mail(a), await mail(b), await cust(), await mail(other)], ['all@right.lk', 'all@right.lk', 'all@right.lk', 'typo@wrng.lk'])
  assert.equal((await db.query(`select count(*)::int n from order_status_history where order_id = $1 and status = 'email_corrected'`, [b])).rows[0].n, 1)
  const online = (await db.query(`select id from orders where channel = 'online' limit 1`)).rows[0]
  if (online) await rejects(set(T, online.id, 'x@right.lk'), /belongs to the customer/)
})

await step('Head Office hand, properties and stores are counted separately (0045)', async () => {
  const v = (await db.query(`select v.id, v.stock_qty from product_variants v join products p on p.id = v.product_id
    where v.is_active and p.status <> 'archived' and v.stock_qty - v.reserved_qty > 12 and v.stock_qty - public._counter_in_hand(v.id) > 20 limit 1`)).rows[0]
  assert.ok(v, 'a product with stock')
  const cs = async () => (await as(T, `select * from counter_stock()`)).find((r) => r.variant_id === v.id)
  const adds = (r, stock) => assert.equal(r.in_hand + r.at_properties + r.in_stores, stock)
  const take = (n, p) => one(T, `select take_from_stores($1, $2, 'split test', $3)`, [v.id, n, p])
  const hand0 = (await cs())?.in_hand ?? 0
  if (hand0 !== 0) await take(-hand0, HO)
  const a = await cs() ?? { in_hand: 0, at_properties: 0, in_stores: v.stock_qty }
  const riva = Number((await db.query(`select public._property_in_hand($1, $2) n`, [v.id, RIVA])).rows[0].n)
  if (riva < 0) await take(-riva, RIVA)
  const base = (await cs()) ?? a
  await take(4, RIVA)                                                              // sent to a property: off the stores, not in our hand
  const b = await cs(); adds(b, v.stock_qty)
  assert.deepEqual([b.in_hand, b.at_properties - base.at_properties, base.in_stores - b.in_stores], [0, 4, 4])
  await rejects(take(-1, HO), /only have 0 in hand/)
  const has = Math.max(riva, 0) + 4
  await rejects(take(-(has + 1), RIVA), /only has \d+ to return/)
  // Head Office hands a Riva buyer's order over from Riva's batch, then from its own hand, and never beyond both
  const sell = (qty) => one(T, `select create_staff_sale($1::jsonb)`, [JSON.stringify({ customer: { full_name: 'Split Buyer', email: 'split@riva.lk' }, items: [{ variant_id: v.id, qty }], buyer_property_id: RIVA, paid: true, handed_over: true })])
  await rejects(sell(has + 1), /in hand/)
  assert.equal(await take(2, HO), 2)
  await sell(has + 1)
  const c = await cs(); adds(c, v.stock_qty - has - 1)
  assert.deepEqual([c.in_hand, c.at_properties], [1, base.at_properties - Math.max(riva, 0)])
  // first run keeps the figure people read as their hand, and takes the properties' batches off the stores; a second run changes nothing
  await take(3, GHIRI)
  const old = Number((await db.query(`select public._counter_in_hand($1) n`, [v.id])).rows[0].n)
  const sql = readFileSync(new URL('../migrations/0045_hand_properties_stores.sql', import.meta.url), 'utf8')
  await db.exec('drop function public._office_in_hand(uuid)')
  await db.exec(sql)
  const d = await cs(); adds(d, v.stock_qty - has - 1)
  assert.equal(d.in_hand, old)
  await db.exec(sql)
  assert.deepEqual(await cs(), d)
})

await step('members collect money together: who paid, who still owes, and one income entry per payment', async () => {
  const add = (n, p = HO) => one(T, `select upsert_member(null, $1::jsonb)`, [JSON.stringify({ full_name: n, email: n.toLowerCase().replace(/ /g, '.') + '@fund.lk', status: 'active', membership_start: '2026-04-01', property_id: p })])
  for (const n of ['Fund One', 'Fund Two', 'Fund Three']) await add(n)
  await add('Fund Riva', RIVA)
  const id = async (n) => (await db.query(`select id from welfare_members where full_name = $1`, [n])).rows[0].id
  const [a, b, c, riva] = [await id('Fund One'), await id('Fund Two'), await id('Fund Three'), await id('Fund Riva')]
  const save = (uid, cid, members, amount = 700, name = 'Test gift') => one(uid, `select save_member_collection($1, $2, $3, 1000, $4, $5)`, [cid, name, amount, members, HO])
  const pay = (uid, members, amount = null) => one(uid, `select record_member_payments($1, $2, current_date, 'cash', $3)`, [cid, members, amount])
  const balance = async () => Number(await one(T, `select finance_summary('2020-01-01', '2100-01-01') ->> 'cash_balance'`))
  await rejects(save(X, null, [a]), /Permission denied/); await rejects(save(T, null, []), /Choose who/); await rejects(save(T, null, [a], 0), /amount/); await rejects(save(T, null, [a, riva]), /members of this property/)
  const cid = await save(T, null, [a, b])
  await rejects(save(T, null, [a], 700, 'test GIFT'), /already a collection/)
  const fund = async () => (await one(T, `select member_funds()`)).find((x) => x.id === cid)
  const owes = async () => Object.fromEntries((await fund()).people.map((p) => [p.name, p.due - p.paid]))
  assert.deepEqual(await owes(), { 'Fund One': 700, 'Fund Two': 700 })
  await save(T, cid, [a, b, c], 800); await save(T, cid, [a, b, c])
  const before = await balance()
  await rejects(pay(X, [a]), /Permission denied/); await rejects(pay(T, [riva]), /not in this collection/); await rejects(pay(T, [a, b], 100), /one person/); await rejects(pay(T, [a], 701), /owes Rs. 700/)
  const inc = await pay(T, [a, b])                                                          // two people, one entry
  assert.equal(Number((await db.query(`select amount from income_transactions where txn_no = $1`, [inc])).rows[0].amount), 1400)
  await pay(T, [c], 300)
  assert.deepEqual(await owes(), { 'Fund One': 0, 'Fund Three': 400, 'Fund Two': 0 })
  assert.ok(Math.abs(await balance() - before - 1700) < 0.001)
  await rejects(pay(T, [a]), /already paid/)
  await rejects(save(T, cid, [b, c]), /Already paid, so they cannot be taken off: Fund One/)
  await save(T, cid, [a, b, c], 900)                                                        // people who paid keep their amount
  assert.deepEqual((await fund()).people.map((p) => p.due), [700, 700, 700])
  await pay(T, [c])
  assert.deepEqual(await owes(), { 'Fund One': 0, 'Fund Three': 0, 'Fund Two': 0 })
  assert.ok(!(await one(R, `select member_funds()`).catch(() => [])).some((x) => x.id === cid))   // another property does not see it
  await rejects(as(X, `select member_funds()`), /Permission denied/)
  await rejects(as(null, `select member_funds()`), /permission denied/i)
  await rejects(as(T, `select * from member_collection_payments`), /permission denied/i)
})

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`)
