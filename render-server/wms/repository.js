// Repository layer: the only place that contains SQL. Services never see a connection string.
export function makeRepo(pool) {
  const q = (sql, p) => pool.query(sql, p);
  return {
    async profile(id) { const { rows } = await q('select role, branch_id, active, name from public.profiles where id = $1', [id]); return rows[0] || null; },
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
    async location(id) { const { rows } = await q("select data from public.records where coll='locations' and id=$1", [id]); return rows[0] ? rows[0].data : null; },
  };
}
