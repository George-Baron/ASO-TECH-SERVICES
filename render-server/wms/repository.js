// Repository layer: the only place that contains SQL. Services never see a connection string.
export function makeRepo(pool) {
  const q = (sql, p) => pool.query(sql, p);
  return {
    async profile(id) { const { rows } = await q('select role, branch_id, active, name from public.profiles where id = $1', [id]); return rows[0] || null; },
    async branchExists(id) { const { rows } = await q("select 1 from public.records where coll='branches' and id=$1 and not coalesce((data->>'del')::boolean,false)", [id]); return rows.length > 0; },
    async flag(module) { const { rows } = await q('select enabled, data from public.wms_flag where module = $1', [module]); return rows[0] || { enabled: false, data: {} }; },
    async flags() { const { rows } = await q('select module, enabled from public.wms_flag order by module'); return rows; },
    async setFlag(module, enabled) { const { rowCount } = await q('update public.wms_flag set enabled = $2, updated_at = now() where module = $1', [module, !!enabled]); return rowCount; },
    async postMove(a) {
      const { rows } = await q('select public.wms_post_move($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) as r',
        [a.key || null, a.actor, a.role, a.branch, a.product, a.loc, a.qty, a.type, a.ref || '', a.cost || 0, a.lot || '', !!a.allowNegative]);
      return rows[0].r;
    },
    async onHand(branch, { product, loc } = {}) {
      const { rows } = await q(`select product, loc, lot, qty::float8 as qty from public.wms_stock_on_hand
        where branch_id = $1 and qty <> 0 and ($2::text is null or product = $2) and ($3::text is null or loc = $3) order by product, loc, lot limit 1000`, [branch, product || null, loc || null]);
      return rows;
    },
    // Reconciliation: view total per product vs a straight sum of the ledger. Both must agree.
    async reconcile(branch) {
      const { rows } = await q(`with a as (select product, sum(qty) s from public.wms_stock_on_hand where branch_id = $1 group by 1),
        b as (select data->>'p' product, sum((data->>'q')::numeric) s from public.records where coll='moves' and branch_id = $1 group by 1)
        select coalesce(a.product,b.product) product, a.s::float8 as view_qty, b.s::float8 as ledger_qty from a full join b using (product)
        where a.s is distinct from b.s`, [branch]);
      return rows;
    },
    async audit(e) {
      await q('insert into public.wms_audit(actor, role, branch_id, action, entity, entity_id, detail, ok) values ($1,$2,$3,$4,$5,$6,$7,$8)',
        [e.actor || null, e.role || null, e.branch || null, e.action, e.entity || null, e.entityId || null, JSON.stringify(e.detail || {}), e.ok !== false]);
    },
    async auditList(limit = 100) { const { rows } = await q('select id, at, actor, role, action, entity, entity_id, ok, detail from public.wms_audit order by id desc limit $1', [Math.min(+limit || 100, 500)]); return rows; },
    async version() { const { rows } = await q('select max(version) v from public.wms_schema_version'); return rows[0].v; },
    async locationSave(u, id, data) {
      const { rows } = await q('select public.wms_location_save($1,$2,$3,$4,$5) as r', [u.id, u.role, u.branch, id || null, JSON.stringify(data)]); return rows[0].r; },
    async locationRetire(u, id) { const { rows } = await q('select public.wms_location_retire($1,$2,$3,$4) as r', [u.id, u.role, u.branch, id]); return rows[0].r; },
    async locations(branch) {
      const { rows } = await q(`select l.data as loc, coalesce(s.qty,0)::float8 as qty, coalesce(s.skus,0)::int as skus from public.records l
        left join (select loc, sum(qty) qty, count(distinct product) skus from public.wms_stock_on_hand where branch_id = $1 and qty <> 0 group by loc) s on s.loc = l.id
        where l.coll = 'locations' and l.branch_id = $1 and not coalesce((l.data->>'del')::boolean,false) order by l.data->>'name'`, [branch]);
      return rows.map((r) => ({ ...r.loc, onHand: r.qty, skus: r.skus }));
    },
    async locationByBarcode(branch, code) {
      const { rows } = await q(`select data from public.records where coll='locations' and branch_id=$1 and not coalesce((data->>'del')::boolean,false) and (data->>'barcode' = $2 or id = $2 or upper(data->>'name') = upper($2)) limit 2`, [branch, code]);
      return rows.length === 1 ? rows[0].data : null;
    },
    async dockSave(u, id, name, active) { const { rows } = await q('select public.wms_dock_save($1,$2,$3,$4,$5,$6) as r', [u.id, u.role, u.branch, id || null, name, active === undefined ? null : !!active]); return rows[0].r; },
    async docks(branch) { const { rows } = await q('select id, name, active from public.wms_dock where branch_id = $1 order by lower(name)', [branch]); return rows; },
    async asnCreate(u, b) { const { rows } = await q('select public.wms_asn_create($1,$2,$3,$4,$5,$6,$7,$8,$9) as r', [u.id, u.role, u.branch, b.po, b.ref || '', b.eta || null, b.carrier || '', b.vehicle || '', JSON.stringify(b.lines || [])]); return rows[0].r; },
    async asnSchedule(u, id, dock, start, end) { const { rows } = await q('select public.wms_asn_schedule($1,$2,$3,$4,$5,$6,$7) as r', [u.id, u.role, u.branch, id, dock, start, end]); return rows[0].r; },
    async asnStatus(u, id, status) { const { rows } = await q('select public.wms_asn_status($1,$2,$3,$4,$5) as r', [u.id, u.role, u.branch, id, status]); return rows[0].r; },
    async asnList(branch, status) {
      const { rows } = await q(`select public.wms_asn_json(id) as r from public.wms_asn where branch_id = $1 and ($2::text is null or status = $2) order by created_at desc limit 200`, [branch, status || null]); return rows.map((x) => x.r); },
    async asnGet(branch, id) { const { rows } = await q('select public.wms_asn_json(id) as r from public.wms_asn where id = $1 and branch_id = $2', [id, branch]); return rows[0] ? rows[0].r : null; },
    async openOrders(branch) {
      const { rows } = await q(`select id, data->>'no' as no, data->>'vendorId' as vendor, data->>'status' as status, data->'lines' as lines from public.records
        where coll = 'po' and branch_id = $1 and data->>'status' in ('confirmed','partial') and not coalesce((data->>'del')::boolean,false) order by data->>'no' limit 200`, [branch]); return rows; },
    async receive(u, key, b) {
      const { rows } = await q('select public.wms_receive($1,$2,$3,$4,$5,$6,$7,$8,$9) as r', [key, u.id, u.role, u.branch, b.po, b.asn || null, b.dn || '', JSON.stringify(b.header || {}), JSON.stringify(b.lines || [])]); return rows[0].r; },
    async putaway(u, key, b) {
      const { rows } = await q('select public.wms_putaway($1,$2,$3,$4,$5,$6,$7,$8,$9) as r', [key, u.id, u.role, u.branch, b.product, b.lot || '', b.qty, b.from || null, b.to]); return rows[0].r; },
    async putawaySuggest(branch, product, qty) { const { rows } = await q('select public.wms_putaway_suggest($1,$2,$3) as r', [branch, product, qty || 1]); return rows[0].r; },
    async waiting(branch) {   // stock still in the receiving bay
      const { rows } = await q(`select s.product, s.lot, s.qty::float8 as qty, s.loc from public.wms_stock_on_hand s join public.records l on l.coll = 'locations' and l.id = s.loc
        where s.branch_id = $1 and l.data->>'type' = 'receiving' and s.qty > 0 order by s.product, s.lot`, [branch]); return rows; },
    async location(id) { const { rows } = await q("select data from public.records where coll='locations' and id=$1", [id]); return rows[0] ? rows[0].data : null; },
  };
}
