// Inventory service (module 1, first migration slice).
// There is ONE stock ledger: records(coll='moves'), written only by wms_post_move. This service never writes stock any other way.
// It adds what the browser used to do on its own: availability, reservations for any module, approval-gated adjustments, valuation, history.
import { WmsError, fromDb } from '../wms/errors.js';
import { makeRepo } from '../wms/repository.js';
import { can } from '../wms/permissions.js';

const E = (c, m, s = 400) => new WmsError(c, m, s);
const text = (v, n) => (v == null ? '' : String(v).trim().slice(0, n));
const numv = (v) => { const n = Number(v); return Number.isFinite(n) ? n : NaN; };
const SELLABLE = ['bin', 'storage', 'shop'];
const RESERVE_ROLES = ['admin', 'manager', 'warehouse', 'sales', 'purchasing', 'accounts'];

export function makeInventory(pool, audit, approvals) {
  const q = (s, p, db = pool) => db.query(s, p);
  const repo = makeRepo(pool);
  const tx = async (fn) => { const c = await pool.connect(); try { await c.query('begin'); const o = await fn(c); await c.query('commit'); return o; } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { c.release(); } };
  const branchOf = (user, b) => {
    const want = text(b, 60);
    if (user.branch && user.branch !== 'ALL') { if (want && want !== user.branch) throw E('ERP_FORBIDDEN', 'You can only use your own branch', 403); return user.branch; }
    if (!want) throw E('ERP_BRANCH_REQUIRED', 'Choose a branch', 400);
    return want;
  };
  const wrap = async (fn) => { try { return await fn(); } catch (e) { throw fromDb(e); } };

  // where the stock of one product sits, bucketed. Sellable = bins, storage and shop floor; quarantine and damaged are held back; expired lots are not sellable.
  async function buckets(db, branch, product) {
    const { rows } = await q(`with oh as (select m.data->>'loc' as loc, coalesce(m.data->>'lot','') as lot, sum((m.data->>'q')::numeric) as q from records m where m.coll = 'moves' and m.branch_id = $1 and m.data->>'p' = $2 group by 1, 2 having sum((m.data->>'q')::numeric) <> 0)
      select oh.loc, oh.lot, oh.q::float8 as qty, l.data->>'type' as ltype, coalesce(l.data->>'status','active') as lstatus,
        coalesce((select lt.data->>'exp' from records lt where lt.coll = 'lots' and lt.data->>'p' = $2 and lt.data->>'no' = oh.lot limit 1), '') as exp
      from oh left join records l on l.coll = 'locations' and l.id = oh.loc`, [branch, product], db);
    const today = new Date().toISOString().slice(0, 10);
    const b = { on_hand: 0, sellable: 0, quarantined: 0, damaged: 0, expired: 0, other: 0 };
    for (const r of rows) {
      b.on_hand += r.qty;
      if (r.ltype === 'quarantine') b.quarantined += r.qty;
      else if (r.ltype === 'damaged') b.damaged += r.qty;
      else if (SELLABLE.includes(r.ltype) && r.lstatus === 'active') { if (r.exp && r.exp < today) b.expired += r.qty; else b.sellable += r.qty; }
      else b.other += r.qty;
    }
    return b;
  }
  async function heldAndReserved(db, user, branch, product) {
    const d = await q(`select coalesce(sum(r.qty),0)::float8 as held from public.wms_reservation r join public.records d on d.coll='dos' and d.id = r.do_id and d.data->>'status'='draft' where r.status='active' and r.branch_id = $1 and r.product = $2`, [branch, product], db);
    const g = await q(`select coalesce(sum(qty - consumed_qty),0)::float8 as reserved from erp_stock_reservation where company_id = $1 and branch_id = $2 and product = $3 and status = 'active' and (expires_at is null or expires_at > now())`, [user.company, branch, product], db);
    return { held_for_delivery_orders: d.rows[0].held, reserved: g.rows[0].reserved };
  }
  async function availabilityIn(db, user, branch, product) {
    const b = await buckets(db, branch, product); const h = await heldAndReserved(db, user, branch, product);
    return { product, branch, ...b, ...h, available: Math.max(0, b.sellable - h.held_for_delivery_orders - h.reserved) };
  }
  async function available(user, p) {
    const branch = branchOf(user, p.branch); const product = text(p.product, 120); if (!product) throw E('ERP_BAD_INPUT', 'product is required', 422);
    return availabilityIn(pool, user, branch, product);
  }

  async function reserve(ctx, b) {
    const user = ctx.user; if (!RESERVE_ROLES.includes(user.role)) throw E('ERP_FORBIDDEN', 'Your role cannot reserve stock', 403);
    const branch = branchOf(user, b.branch), product = text(b.product, 120), qty = numv(b.qty);
    const mod = text(b.source_module, 40), ent = text(b.source_entity, 60), ref = text(b.source_ref, 120), key = text(b.idempotency_key, 100) || null;
    if (!product || !(qty > 0) || !mod || !ent || !ref) throw E('ERP_BAD_INPUT', 'product, a positive qty, source_module, source_entity and source_ref are required', 422);
    const mins = b.expires_minutes == null ? null : Math.min(Math.max(parseInt(b.expires_minutes, 10) || 0, 1), 60 * 24 * 90);
    return wrap(() => tx(async (db) => {
      await q('select pg_advisory_xact_lock(hashtextextended($1, 0))', ['res|' + branch + '|' + product], db);
      if (key) { const o = (await q('select * from erp_stock_reservation where company_id = $1 and idem_key = $2', [user.company, key], db)).rows[0]; if (o) return { reservation: o, replayed: true }; }
      const pr = (await q(`select 1 from records where coll = 'products' and id = $1 and not coalesce((data->>'del')::boolean,false)`, [product], db)).rowCount; if (!pr) throw E('ERP_NOT_FOUND', 'Product not found', 404);
      const a = await availabilityIn(db, user, branch, product);
      if (qty > a.available) throw E('INV_INSUFFICIENT', `Only ${a.available} available (on hand ${a.on_hand}, on hold ${a.quarantined + a.damaged + a.expired}, already reserved ${a.reserved + a.held_for_delivery_orders})`, 409);
      const r = (await q(`insert into erp_stock_reservation(company_id,branch_id,product,qty,source_module,source_entity,source_ref,idem_key,expires_at,created_by,created_by_name) values ($1,$2,$3,$4,$5,$6,$7,$8, ${mins ? `now() + interval '${mins} minutes'` : 'null'}, $9,$10) returning *`, [user.company, branch, product, qty, mod, ent, ref, key, user.id, user.name || null], db)).rows[0];
      await audit(ctx, { module: 'inventory', entity: 'reservation', record: r.id, action: 'reserve', after: { product, qty, source: `${mod}/${ent}/${ref}` }, branch }, db);
      return { reservation: r, replayed: false, available_after: a.available - qty };
    }));
  }
  async function closeReservation(ctx, id, how, b = {}) {
    const user = ctx.user; if (!RESERVE_ROLES.includes(user.role)) throw E('ERP_FORBIDDEN', 'Your role cannot change reservations', 403);
    return tx(async (db) => {
      const r = (await q('select * from erp_stock_reservation where id::text = $1 and company_id = $2 for update', [id, user.company], db)).rows[0];
      if (!r || (user.branch !== 'ALL' && user.branch && r.branch_id !== user.branch)) throw E('ERP_NOT_FOUND', 'Reservation not found', 404);
      if (r.status !== 'active') throw E('INV_RES_STATE', `This reservation is already ${r.status}`, 409);
      let status = 'released', consumed = r.consumed_qty;
      if (how === 'consume') {
        const n = b.qty == null ? r.qty - r.consumed_qty : numv(b.qty);
        if (!(n > 0) || n > r.qty - r.consumed_qty + 1e-9) throw E('INV_OVER_CONSUME', `Only ${r.qty - r.consumed_qty} is left on this reservation`, 409);
        consumed = Number(r.consumed_qty) + n; status = consumed >= Number(r.qty) - 1e-9 ? 'consumed' : 'active';
      }
      await q('update erp_stock_reservation set status = $2, consumed_qty = $3, closed_at = case when $2 <> \'active\' then now() end where id = $1', [r.id, status, consumed], db);
      await audit(ctx, { module: 'inventory', entity: 'reservation', record: r.id, action: how, before: { status: r.status, consumed: r.consumed_qty }, after: { status, consumed }, branch: r.branch_id }, db);
      return { status, consumed_qty: consumed };
    });
  }
  async function reservations(user, p) {
    const w = ['company_id = $1'], a = [user.company];
    if (user.branch && user.branch !== 'ALL') { a.push(user.branch); w.push(`branch_id = $${a.length}`); } else if (p.branch) { a.push(text(p.branch, 60)); w.push(`branch_id = $${a.length}`); }
    for (const [k, col] of [['product', 'product'], ['status', 'status'], ['source_ref', 'source_ref'], ['source_module', 'source_module']]) if (p[k]) { a.push(text(p[k], 120)); w.push(`${col} = $${a.length}`); }
    return { rows: (await q(`select * from erp_stock_reservation where ${w.join(' and ')} order by created_at desc limit 300`, a)).rows };
  }

  // valuation: weighted average (SQL) or FIFO layers (computed from the ledger). Costed receipts only; in-branch transfers net to zero and are left out.
  async function avgCostOf(db, branch, product) {
    const { rows } = await q(`select case when sum((data->>'q')::numeric) filter (where (data->>'q')::numeric > 0 and coalesce((data->>'cost')::numeric,0) > 0) > 0
        then sum((data->>'q')::numeric * (data->>'cost')::numeric) filter (where (data->>'q')::numeric > 0 and coalesce((data->>'cost')::numeric,0) > 0) / sum((data->>'q')::numeric) filter (where (data->>'q')::numeric > 0 and coalesce((data->>'cost')::numeric,0) > 0) end::float8 as c
      from records where coll = 'moves' and branch_id = $1 and data->>'p' = $2 and data->>'type' <> 'transfer'`, [branch, product], db);
    return rows[0].c || 0;
  }
  async function valuation(user, p) {
    const branch = branchOf(user, p.branch); const method = p.method === 'fifo' ? 'fifo' : 'avg';
    if (!['admin', 'manager', 'accounts', 'warehouse', 'purchasing'].includes(user.role)) throw E('ERP_FORBIDDEN', 'Your role cannot see stock values', 403);
    if (method === 'avg') {
      const { rows } = await q(`with m as (select data->>'p' as p, (data->>'q')::numeric as q, coalesce((data->>'cost')::numeric,0) as c, data->>'type' as t from records where coll = 'moves' and branch_id = $1),
        oh as (select p, sum(q) as on_hand from m group by p having sum(q) <> 0),
        av as (select p, sum(q*c) filter (where q > 0 and c > 0 and t <> 'transfer') / nullif(sum(q) filter (where q > 0 and c > 0 and t <> 'transfer'), 0) as avg_cost from m group by p)
        select oh.p as product, pr.data->>'name' as name, oh.on_hand::float8, coalesce(av.avg_cost,0)::float8 as avg_cost, (oh.on_hand * coalesce(av.avg_cost,0))::float8 as value
        from oh left join av using (p) left join records pr on pr.coll = 'products' and pr.id = oh.p order by value desc limit 5000`, [branch]);
      return { method, branch, rows, total: rows.reduce((a, r) => a + r.value, 0) };
    }
    const { rows: mv } = await q(`select data->>'p' as p, (data->>'q')::numeric::float8 as q, coalesce((data->>'cost')::numeric,0)::float8 as c, (data->>'t')::bigint as t from records where coll = 'moves' and branch_id = $1 and data->>'type' <> 'transfer' order by (data->>'t')::bigint, id limit 200001`, [branch]);
    if (mv.length > 200000) throw E('INV_TOO_BIG', 'FIFO needs a narrower scope for this much history; use the average method', 422);
    const layers = new Map(); const onhand = new Map();
    for (const m of mv) {
      onhand.set(m.p, (onhand.get(m.p) || 0) + m.q); const L = layers.get(m.p) || []; layers.set(m.p, L);
      if (m.q > 0) L.push({ q: m.q, c: m.c });
      else { let need = -m.q; while (need > 1e-9 && L.length) { const x = L[0]; const t = Math.min(x.q, need); x.q -= t; need -= t; if (x.q <= 1e-9) L.shift(); } }
    }
    const out = []; for (const [pid, L] of layers) { const oh = onhand.get(pid) || 0; if (Math.abs(oh) < 1e-9) continue; const val = L.reduce((a, x) => a + x.q * x.c, 0); out.push({ product: pid, on_hand: oh, value: val, avg_cost: oh ? val / oh : 0 }); }
    out.sort((a, b) => b.value - a.value);
    return { method, branch, rows: out, total: out.reduce((a, r) => a + r.value, 0) };
  }

  // history of the ledger, paged
  async function moves(user, p) {
    const branch = branchOf(user, p.branch); const lim = Math.min(Math.max(parseInt(p.limit, 10) || 50, 1), 200), off = Math.max(parseInt(p.offset, 10) || 0, 0);
    const w = [`coll = 'moves'`, 'branch_id = $1'], a = [branch];
    for (const [k, f] of [['product', "data->>'p'"], ['loc', "data->>'loc'"], ['type', "data->>'type'"], ['ref', "data->>'ref'"]]) if (p[k]) { a.push(text(p[k], 120)); w.push(`${f} = $${a.length}`); }
    if (p.from) { a.push(text(p.from, 10)); w.push(`data->>'date' >= $${a.length}`); } if (p.to) { a.push(text(p.to, 10)); w.push(`data->>'date' <= $${a.length}`); }
    a.push(lim, off);
    const { rows } = await q(`select id, data->>'date' as date, data->>'p' as product, data->>'loc' as loc, (data->>'q')::float8 as qty, data->>'type' as type, data->>'ref' as ref, (data->>'cost')::float8 as cost, data->>'lot' as lot, data->>'by' as by from records where ${w.join(' and ')} order by (data->>'t')::bigint desc, id desc limit $${a.length - 1} offset $${a.length}`, a);
    return { rows, limit: lim, offset: off };
  }
  async function reconcile(user, p) { const branch = branchOf(user, p.branch); const d = await repo.reconcile(branch); return { ok: d.length === 0, differences: d, branch }; }

  // adjustments: posted at once, or held for approval when a policy asks for it (module inventory, entity adjustment)
  async function adjustCreate(ctx, b) {
    const user = ctx.user; if (!can(user.role, 'stock.adjust')) throw E('ERP_FORBIDDEN', 'Your role cannot adjust stock', 403);
    const branch = branchOf(user, b.branch), product = text(b.product, 120), loc = text(b.loc, 120), lot = text(b.lot, 60), qty = numv(b.qty), reason = text(b.reason, 300);
    if (!product || !loc || !(qty !== 0) || !Number.isFinite(qty)) throw E('ERP_BAD_INPUT', 'product, loc and a non-zero qty are required', 422);
    if (reason.length < 3) throw E('ERP_BAD_INPUT', 'Give a reason for the adjustment', 422);
    return wrap(() => tx(async (db) => {
      const lc = (await q(`select data from records where coll = 'locations' and id = $1 and branch_id = $2 and not coalesce((data->>'del')::boolean,false)`, [loc, branch], db)).rows[0]; if (!lc) throw E('ERP_NOT_FOUND', 'Location not found in this branch', 404);
      if (!(await q(`select 1 from records where coll = 'products' and id = $1 and not coalesce((data->>'del')::boolean,false)`, [product], db)).rowCount) throw E('ERP_NOT_FOUND', 'Product not found', 404);
      const cost = b.unit_cost == null ? await avgCostOf(db, branch, product) : numv(b.unit_cost); if (!(cost >= 0)) throw E('ERP_BAD_INPUT', 'unit_cost must be zero or more', 422);
      const adj = (await q('insert into erp_stock_adjustment(company_id,branch_id,product,loc,lot,qty,unit_cost,reason,created_by,created_by_name) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning *', [user.company, branch, product, loc, lot, qty, cost, reason, user.id, user.name || null], db)).rows[0];
      const ap = await approvals.submit(ctx, { module: 'inventory', entity: 'adjustment', record: adj.id, amount: Math.abs(qty) * cost, branch, payload: { product, loc, lot, qty, unit_cost: cost, reason }, reason }, db);
      await audit(ctx, { module: 'inventory', entity: 'adjustment', record: adj.id, action: 'request', after: { product, loc, qty, cost, reason, approval: ap.status }, branch, reason }, db);
      if (ap.required) { await q('update erp_stock_adjustment set approval_request = $2 where id = $1', [adj.id, ap.request.id], db); return { adjustment: { ...adj, approval_request: ap.request.id }, approval: { required: true, status: 'pending', request: ap.request.id } }; }
      return { adjustment: await applyIn(ctx, db, adj), approval: { required: false } };
    }));
  }
  async function applyIn(ctx, db, adj) {
    const user = ctx.user;
    const { rows } = await q('select public.wms_post_move($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) as r', ['adj-' + adj.id, user.id, user.role, adj.branch_id, adj.product, adj.loc, adj.qty, 'adjust', 'ADJ ' + String(adj.id).slice(0, 8), adj.unit_cost || 0, adj.lot || '', false], db);
    const mv = rows[0].r;
    const u = (await q(`update erp_stock_adjustment set status = 'applied', move_id = $2, applied_by = $3, applied_at = now() where id = $1 returning *`, [adj.id, mv.id, user.id], db)).rows[0];
    await audit(ctx, { module: 'inventory', entity: 'adjustment', record: adj.id, action: 'apply', after: { move: mv.id, on_hand: mv.on_hand }, branch: adj.branch_id }, db);
    return u;
  }
  async function adjustApply(ctx, id) {
    const user = ctx.user; if (!can(user.role, 'stock.adjust')) throw E('ERP_FORBIDDEN', 'Your role cannot adjust stock', 403);
    return wrap(() => tx(async (db) => {
      const adj = (await q('select * from erp_stock_adjustment where id::text = $1 and company_id = $2 for update', [id, user.company], db)).rows[0];
      if (!adj || (user.branch && user.branch !== 'ALL' && adj.branch_id !== user.branch)) throw E('ERP_NOT_FOUND', 'Adjustment not found', 404);
      if (adj.status !== 'pending_approval') throw E('INV_ADJ_STATE', `This adjustment is already ${adj.status}`, 409);
      const r = (await q('select status from erp_approval_request where id = $1', [adj.approval_request], db)).rows[0];
      if (!r || r.status !== 'approved') throw E('INV_NOT_APPROVED', `Approval is ${r ? r.status : 'missing'}; the adjustment cannot be applied`, 409);
      return { adjustment: await applyIn(ctx, db, adj) };
    }));
  }
  async function adjustments(user, p) {
    const w = ['a.company_id = $1'], a = [user.company];
    if (user.branch && user.branch !== 'ALL') { a.push(user.branch); w.push(`a.branch_id = $${a.length}`); } else if (p.branch) { a.push(text(p.branch, 60)); w.push(`a.branch_id = $${a.length}`); }
    if (p.status) { a.push(text(p.status, 30)); w.push(`a.status = $${a.length}`); }
    return { rows: (await q(`select a.id, a.branch_id, a.product, a.loc, a.lot, a.qty::float8, a.unit_cost::float8, a.reason, a.status, a.move_id, a.created_by_name, a.created_at, a.approval_request, r.status as approval_status from erp_stock_adjustment a left join erp_approval_request r on r.id = a.approval_request where ${w.join(' and ')} order by a.created_at desc limit 200`, a)).rows };
  }
  return { available, reserve, release: (c, id) => closeReservation(c, id, 'release'), consume: (c, id, b) => closeReservation(c, id, 'consume', b), reservations, valuation, moves, reconcile, adjustCreate, adjustApply, adjustments };
}
