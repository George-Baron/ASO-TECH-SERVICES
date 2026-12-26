// Run: node --test test/inventory.test.mjs   (needs local Postgres on 5444)
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execSync } from 'node:child_process';
process.env.DATABASE_URL = 'postgres://pgt@localhost:5444/asor_inv?host=/tmp'; process.env.PGSSL = 'off'; process.env.ERP_RATE_PER_MINUTE = '5000';
const dir = new URL('.', import.meta.url).pathname;
execSync(`bash ${dir}wms_setup_db.sh`, { stdio: 'ignore', env: { ...process.env, DBN: 'asor_inv' } });
const { pool, makeServer } = await import('../server.js');
const sql = (s, p) => pool.query(s, p);
const ID = { admin: '00000000-0000-0000-0000-0000000000a1', mgr: '00000000-0000-0000-0000-0000000000a2', whs: '00000000-0000-0000-0000-0000000000b1', sales: '00000000-0000-0000-0000-0000000000c1', b2: '00000000-0000-0000-0000-0000000000e1', other: '00000000-0000-0000-0000-0000000000d1' };
await sql('insert into auth.users(id) select unnest($1::uuid[])', [Object.values(ID)]);
await sql(`insert into erp_company(id,name) values ('CO2','Second')`);
await sql(`insert into profiles(id,username,name,role,branch_id,active,company_id) values ($1,'a','Admin','admin','ALL',true,'MAIN'),($2,'m','Mgr','manager','B1',true,'MAIN'),($3,'w','Whs','warehouse','B1',true,'MAIN'),($4,'s','Sales','sales','B1',true,'MAIN'),($5,'e','B2','warehouse','B2',true,'MAIN'),($6,'o','Other','admin','ALL',true,'CO2')`, [ID.admin, ID.mgr, ID.whs, ID.sales, ID.b2, ID.other]);
const rec = (coll, id, data) => sql('insert into records(coll,id,data,u) values ($1,$2,$3,1)', [coll, id, JSON.stringify(data)]);
await rec('branches', 'B1', { name: 'Main', kind: 'warehouse' }); await rec('branches', 'B2', { name: 'Shop 2', kind: 'shop' });
for (const [id, type] of [['BIN1', 'bin'], ['Q1', 'quarantine'], ['DMG1', 'damaged'], ['RCV1', 'receiving']]) await rec('locations', id, { name: id, type, branchId: 'B1' });
await rec('locations', 'BIN-B2', { name: 'BIN-B2', type: 'bin', branchId: 'B2' });
for (const id of ['P1', 'P2', 'P3']) await rec('products', id, { name: 'Product ' + id, sku: id });
const post = (key, product, loc, qty, type, cost = 0, lot = '', branch = 'B1') => sql('select public.wms_post_move($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)', [key, 'test', 'admin', branch, product, loc, qty, type, 'T', cost, lot, false]);
const srv = makeServer({ wmsVerify: async (t) => ID[t.replace(/^tok-/, '').replace(/-+$/, '')] || null });
await new Promise((r) => srv.listen(0, r)); const port = srv.address().port;
const call = (method, path, who, body) => new Promise((res, rej) => {
  const h = { 'content-type': 'application/json' }; if (who) h.authorization = 'Bearer tok-' + who + '-'.repeat(Math.max(0, 22 - who.length));
  const rq = http.request({ port, method, path, headers: h }, (r) => { let d = ''; r.on('data', (c) => d += c); r.on('end', () => { let b = d; try { b = JSON.parse(d); } catch {} res({ status: r.statusCode, body: b }); }); });
  rq.on('error', rej); if (body) rq.write(JSON.stringify(body)); rq.end();
});
test.after(async () => { srv.close(); await pool.end(); });
const I = '/erp/v1/inventory';
const av = async (p = 'P1', who = 'whs') => (await call('GET', `${I}/available?product=${p}&branch=B1`, who)).body;

test('acceptance scenario: receive, hold, reserve, dispatch, damaged return, history, valuation', async () => {
  await post('r1', 'P1', 'BIN1', 100, 'receipt', 10);
  let a = await av(); assert.equal(a.on_hand, 100); assert.equal(a.available, 100);
  await post('h1', 'P1', 'BIN1', -10, 'transfer'); await post('h2', 'P1', 'Q1', 10, 'transfer');       // 10 units on quality hold
  a = await av(); assert.equal(a.on_hand, 100); assert.equal(a.quarantined, 10); assert.equal(a.sellable, 90); assert.equal(a.available, 90);
  const r = await call('POST', `${I}/reservations`, 'sales', { product: 'P1', branch: 'B1', qty: 60, source_module: 'sales', source_entity: 'order', source_ref: 'SO-1', idempotency_key: 'so1-p1' });
  assert.equal(r.status, 201); assert.equal(r.body.available_after, 30);
  const again = await call('POST', `${I}/reservations`, 'sales', { product: 'P1', branch: 'B1', qty: 60, source_module: 'sales', source_entity: 'order', source_ref: 'SO-1', idempotency_key: 'so1-p1' });
  assert.equal(again.status, 200); assert.equal(again.body.replayed, true); assert.equal(again.body.reservation.id, r.body.reservation.id);
  a = await av(); assert.equal(a.available, 30); assert.equal(a.reserved, 60);
  const over = await call('POST', `${I}/reservations`, 'sales', { product: 'P1', branch: 'B1', qty: 40, source_module: 'sales', source_entity: 'order', source_ref: 'SO-2' });
  assert.equal(over.status, 409); assert.equal(over.body.code, 'INV_INSUFFICIENT');
  // dispatch 60: the delivery posts the stock out, the reservation is consumed
  await post('d1', 'P1', 'BIN1', -60, 'delivery');
  assert.equal((await call('POST', `${I}/reservations/${r.body.reservation.id}/consume`, 'whs', { qty: 60 })).body.status, 'consumed');
  await post('rt1', 'P1', 'DMG1', 5, 'return', 10);                                                       // 5 damaged units come back
  a = await av(); assert.equal(a.on_hand, 45); assert.equal(a.sellable, 30); assert.equal(a.quarantined, 10); assert.equal(a.damaged, 5); assert.equal(a.reserved, 0); assert.equal(a.available, 30);
  const h = (await call('GET', `${I}/moves?product=P1&branch=B1&limit=100`, 'whs')).body.rows; assert.equal(h.length, 5); assert.deepEqual(new Set(h.map((x) => x.type)), new Set(['receipt', 'transfer', 'delivery', 'return']));
  assert.equal((await call('GET', `${I}/moves?product=P1&branch=B1&type=delivery`, 'whs')).body.rows.length, 1);
  assert.equal((await call('GET', `${I}/reconcile?branch=B1`, 'whs')).body.ok, true);
  const v = (await call('GET', `${I}/valuation?branch=B1&method=avg`, 'mgr')).body; const p1 = v.rows.find((x) => x.product === 'P1'); assert.equal(p1.on_hand, 45); assert.equal(p1.avg_cost, 10); assert.equal(p1.value, 450);
  const f = (await call('GET', `${I}/valuation?branch=B1&method=fifo`, 'mgr')).body.rows.find((x) => x.product === 'P1'); assert.equal(f.value, 450);
});
test('FIFO and average give different, correct values when costs differ', async () => {
  await post('p2a', 'P2', 'BIN1', 10, 'receipt', 5); await post('p2b', 'P2', 'BIN1', 10, 'receipt', 15); await post('p2c', 'P2', 'BIN1', -10, 'delivery');
  const avg = (await call('GET', `${I}/valuation?branch=B1&method=avg`, 'accounts' in ID ? 'mgr' : 'mgr')).body.rows.find((x) => x.product === 'P2');
  const fifo = (await call('GET', `${I}/valuation?branch=B1&method=fifo`, 'mgr')).body.rows.find((x) => x.product === 'P2');
  assert.equal(avg.value, 100); assert.equal(fifo.value, 150);
  assert.equal((await call('GET', `${I}/valuation?branch=B1`, 'sales')).status, 403);
});
test('two people reserving the same stock at once: only what exists is promised', async () => {
  await post('p3a', 'P3', 'BIN1', 30, 'receipt', 1);
  const mk = (ref) => call('POST', `${I}/reservations`, 'sales', { product: 'P3', branch: 'B1', qty: 20, source_module: 'sales', source_entity: 'order', source_ref: ref });
  const rs = await Promise.all([mk('A'), mk('B'), mk('C')]);
  assert.deepEqual(rs.map((x) => x.status).sort(), [201, 409, 409]);
  assert.equal((await av('P3')).available, 10);
});
test('release, expiry and partial consumption give stock back or keep the remainder', async () => {
  const a0 = (await av('P3')).available; const base = (await av('P3')).reserved;
  const r = (await call('POST', `${I}/reservations`, 'sales', { product: 'P3', branch: 'B1', qty: 5, source_module: 'web', source_entity: 'cart', source_ref: 'W1', expires_minutes: 30 })).body.reservation;
  assert.equal((await av('P3')).available, a0 - 5);
  await sql(`update erp_stock_reservation set expires_at = now() - interval '1 minute' where id = $1`, [r.id]); assert.equal((await av('P3')).available, a0);   // expired holds stop counting
  const r2 = (await call('POST', `${I}/reservations`, 'sales', { product: 'P3', branch: 'B1', qty: 8, source_module: 'sales', source_entity: 'order', source_ref: 'W2' })).body.reservation;
  assert.equal((await call('POST', `${I}/reservations/${r2.id}/consume`, 'whs', { qty: 3 })).body.status, 'active');
  assert.equal((await call('POST', `${I}/reservations/${r2.id}/consume`, 'whs', { qty: 6 })).status, 409);
  assert.equal((await av('P3')).reserved, base + 5);
  assert.equal((await call('POST', `${I}/reservations/${r2.id}/release`, 'whs')).body.status, 'released');
  assert.equal((await call('POST', `${I}/reservations/${r2.id}/release`, 'whs')).status, 409);
  assert.equal((await av('P3')).reserved, base);
});
test('adjustments: direct when no policy, refused below zero, and held for approval when a policy asks', async () => {
  assert.equal((await call('POST', `${I}/adjustments`, 'sales', { branch: 'B1', product: 'P1', loc: 'BIN1', qty: 1, reason: 'count' })).status, 403);
  assert.equal((await call('POST', `${I}/adjustments`, 'whs', { branch: 'B1', product: 'P1', loc: 'BIN1', qty: 1, reason: '' })).status, 422);
  const before = (await av('P1')).on_hand;
  const d = await call('POST', `${I}/adjustments`, 'whs', { branch: 'B1', product: 'P1', loc: 'BIN1', qty: 3, reason: 'Found 3 in aisle' }); assert.equal(d.status, 201); assert.equal(d.body.adjustment.status, 'applied'); assert.equal((await av('P1')).on_hand, before + 3);
  const neg = await call('POST', `${I}/adjustments`, 'whs', { branch: 'B1', product: 'P1', loc: 'BIN1', qty: -9999, reason: 'bad' }); assert.equal(neg.status, 409); assert.equal(neg.body.code, 'WMS_NEGATIVE');
  assert.equal((await sql(`select count(*)::int c from erp_stock_adjustment where qty = -9999`)).rows[0].c, 0);                 // failed request leaves no half-made row
  await call('POST', '/erp/v1/approvals/policies', 'admin', { name: 'Big adjustments', module: 'inventory', entity: 'adjustment', min_amount: 100, steps: [{ level: 1, role: 'manager' }] });
  const p = await call('POST', `${I}/adjustments`, 'whs', { branch: 'B1', product: 'P1', loc: 'BIN1', qty: -20, reason: 'Water damage' });
  assert.equal(p.body.approval.required, true); assert.equal(p.body.adjustment.status, 'pending_approval'); const id = p.body.adjustment.id; const mid = (await av('P1')).on_hand;
  assert.equal(mid, before + 3);                                                                                      // nothing moved yet
  const early = await call('POST', `${I}/adjustments/${id}/apply`, 'whs'); assert.equal(early.status, 409); assert.equal(early.body.code, 'INV_NOT_APPROVED');
  assert.equal((await call('POST', `/erp/v1/approvals/${p.body.approval.request}/decide`, 'whs', { decision: 'approve' })).status, 403);   // maker cannot approve
  assert.equal((await call('POST', `/erp/v1/approvals/${p.body.approval.request}/decide`, 'mgr', { decision: 'approve' })).body.status, 'approved');
  assert.equal((await call('POST', `${I}/adjustments/${id}/apply`, 'whs')).body.adjustment.status, 'applied'); assert.equal((await av('P1')).on_hand, mid - 20);
  assert.equal((await call('POST', `${I}/adjustments/${id}/apply`, 'whs')).status, 409);                                // cannot apply twice
  assert.equal((await sql(`select count(*)::int c from records where coll='moves' and data->>'ref' = $1`, ['ADJ ' + id.slice(0, 8)])).rows[0].c, 1);
  const rej = await call('POST', `${I}/adjustments`, 'whs', { branch: 'B1', product: 'P1', loc: 'BIN1', qty: -15, reason: 'Theft?' });
  await call('POST', `/erp/v1/approvals/${rej.body.approval.request}/decide`, 'mgr', { decision: 'reject', comment: 'Recount first' });
  assert.equal((await call('POST', `${I}/adjustments/${rej.body.adjustment.id}/apply`, 'whs')).body.code, 'INV_NOT_APPROVED');
  const list = (await call('GET', `${I}/adjustments`, 'mgr')).body.rows; assert.ok(list.some((x) => x.status === 'applied') && list.some((x) => x.approval_status === 'rejected'));
});
test('branch and company isolation', async () => {
  assert.equal((await call('GET', `${I}/available?product=P1&branch=B1`, 'b2')).status, 403);
  assert.equal((await call('GET', `${I}/moves?branch=B1`, 'b2')).status, 403);
  assert.equal((await call('GET', `${I}/available?product=P1`, 'admin')).status, 400);                                  // head office must choose a branch
  assert.equal((await call('GET', `${I}/reservations`, 'b2')).body.rows.length, 0);
  assert.equal((await call('GET', `${I}/reservations?branch=B1`, 'other')).body.rows.length, 0);
  assert.equal((await call('GET', `${I}/available?product=P1&branch=B1`, null)).status, 401);
  assert.equal((await call('POST', `${I}/reservations`, 'b2', { product: 'P1', branch: 'B1', qty: 1, source_module: 'x', source_entity: 'y', source_ref: 'z' })).status, 403);
  assert.equal((await call('POST', `${I}/reservations`, 'sales', { product: 'NOPE', branch: 'B1', qty: 1, source_module: 'x', source_entity: 'y', source_ref: 'z' })).status, 404);
  const acts = (await sql(`select distinct action from erp_audit where module = 'inventory'`)).rows.map((r) => r.action); for (const k of ['reserve', 'consume', 'release', 'request', 'apply']) assert.ok(acts.includes(k), k);
});
