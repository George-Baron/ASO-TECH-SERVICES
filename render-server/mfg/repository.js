// Manufacturing repository: only SQL lives here. Every write goes through a security-definer mfg_ function.
export function makeMfgRepo(pool) {
  const one = async (sql, p) => (await pool.query(sql, p)).rows[0];
  // Run a write once per idempotency key: same key + same request returns the stored result, a different request under that key is refused.
  async function once(key, scope, hash, sql, params) {
    if (!key) return (await one(sql, params)).r;
    const c = await pool.connect();
    try {
      await c.query('begin');
      const ins = await c.query('insert into public.wms_idempotency(key, scope, request_hash) values ($1,$2,$3) on conflict (key) do nothing returning key', [key, scope, hash]);
      if (!ins.rowCount) {
        const { rows } = await c.query('select request_hash, result from public.wms_idempotency where key = $1', [key]);
        await c.query('rollback');
        if (rows[0].request_hash !== hash) { const e = new Error('MFG_STATE: this Idempotency-Key was already used for a different request'); throw e; }
        if (rows[0].result) return rows[0].result;
        throw new Error('MFG_STATE: the first attempt with this key is still running');
      }
      const r = (await c.query(sql, params)).rows[0].r;
      await c.query('update public.wms_idempotency set result = $2 where key = $1', [key, r]);
      await c.query('commit'); return r;
    } catch (e) { try { await c.query('rollback'); } catch {} throw e; } finally { c.release(); }
  }
  const a = (u) => [u.id, u.role, u.branch];
  return {
    once,
    async version() { const r = await one('select coalesce(max(version),0)::int v from public.mfg_schema_version'); return r.v; },
    async list(kind, branch, f = {}) {
      const Q = {
        plants: 'select * from public.mfg_plant where branch_id=$1 order by code',
        workcentres: 'select * from public.mfg_workcentre where branch_id=$1 order by code',
        machines: 'select m.*, w.code as workcentre_code from public.mfg_machine m join public.mfg_workcentre w on w.id=m.workcentre_id where m.branch_id=$1 order by m.code',
        products: `select mp.*, p.data->>'name' as name, p.data->>'sku' as sku, (p.data->>'cost')::float8 as cost from public.mfg_product mp left join public.records p on p.coll='products' and p.id=mp.product_id where mp.branch_id=$1 order by name`,
        changes: 'select * from public.mfg_change where branch_id=$1 order by created_at desc limit 200',
        boms: `select b.*, (select jsonb_agg(jsonb_build_object('id',v.id,'ver',v.ver,'status',v.status,'eff_from',v.eff_from,'eff_to',v.eff_to,'maker',v.maker,'checker',v.checker,'imported',v.imported) order by v.ver) from public.mfg_bom_ver v where v.bom_id=b.id) as versions,
          (select p.data->>'name' from public.records p where p.coll='products' and p.id=b.product_id) as product_name from public.mfg_bom b where b.branch_id=$1 order by b.no`,
        routings: `select r.*, (select jsonb_agg(jsonb_build_object('id',v.id,'ver',v.ver,'status',v.status,'eff_from',v.eff_from,'eff_to',v.eff_to,'maker',v.maker,'checker',v.checker) order by v.ver) from public.mfg_routing_ver v where v.routing_id=r.id) as versions from public.mfg_routing r where r.branch_id=$1 order by r.no`,
        audit: 'select id, at, actor, role, action, entity, entity_id, detail, ok from public.mfg_audit where branch_id=$1 order by id desc limit 200',
      };
      return (await pool.query(Q[kind], [branch])).rows;
    },
    async bomVer(branch, id) { const r = await one('select public.mfg_bom_json(v.id) r from public.mfg_bom_ver v join public.mfg_bom b on b.id=v.bom_id where v.id=$1 and b.branch_id=$2', [id, branch]); return r && r.r; },
    async routingVer(branch, id) { const r = await one('select public.mfg_routing_json(v.id) r from public.mfg_routing_ver v join public.mfg_routing r2 on r2.id=v.routing_id where v.id=$1 and r2.branch_id=$2', [id, branch]); return r && r.r; },
    async productExists(id) { return !!(await one("select 1 x from public.records where coll='products' and id=$1", [id])); },
    masterSave: (key, hash, u, kind, id, d) => once(key, 'mfg.master', hash, 'select public.mfg_master_save($1,$2,$3,$4,$5,$6) r', [...a(u), kind, id, d]),
    machineCheck: async (u, id) => (await one('select public.mfg_machine_check($1,$2) r', [u.branch, id])).r,
    productSave: (u, product, d) => one('select public.mfg_product_save($1,$2,$3,$4,$5) r', [...a(u), product, d]).then(x => x.r),
    changeCreate: (key, hash, u, b) => once(key, 'mfg.change', hash, 'select public.mfg_change_create($1,$2,$3,$4,$5,$6,$7) r', [...a(u), b.product, b.kind, b.reason, b.patch || {}]),
    changeStep: (u, id, step, comment) => one('select public.mfg_change_step($1,$2,$3,$4,$5,$6) r', [...a(u), id, step, comment || null]).then(x => x.r),
    bomCreate: (key, hash, u, b) => once(key, 'mfg.bom', hash, 'select public.mfg_bom_create($1,$2,$3,$4,$5,$6) r', [...a(u), b.product, b.name, !!b.phantom]),
    bomDraft: (u, id) => one('select public.mfg_bom_draft($1,$2,$3,$4) r', [...a(u), id]).then(x => x.r),
    bomSave: (u, ver, b) => one('select public.mfg_bom_save($1,$2,$3,$4,$5,$6,$7) r', [...a(u), ver, b.head || {}, JSON.stringify(b.lines || []), JSON.stringify(b.outs || [])]).then(x => x.r),
    bomStep: (u, ver, step, comment) => one('select public.mfg_bom_step($1,$2,$3,$4,$5,$6) r', [...a(u), ver, step, comment || null]).then(x => x.r),
    explode: (u, product, qty, date) => one('select public.mfg_explode($1,$2,$3,$4::date) r', [u.branch, product, qty, date || null]).then(x => x.r),
    whereUsed: (u, product) => one('select public.mfg_where_used($1,$2) r', [u.branch, product]).then(x => x.r),
    compare: (u, a1, b1) => one('select public.mfg_bom_compare($1,$2,$3) r', [u.branch, a1, b1]).then(x => x.r),
    cost: (u, product, qty, date) => one('select public.mfg_cost($1,$2,$3,$4::date) r', [u.branch, product, qty, date || null]).then(x => x.r),
    routingCreate: (key, hash, u, b) => once(key, 'mfg.routing', hash, 'select public.mfg_routing_create($1,$2,$3,$4,$5) r', [...a(u), b.product, b.name]),
    routingDraft: (u, id) => one('select public.mfg_routing_draft($1,$2,$3,$4) r', [...a(u), id]).then(x => x.r),
    routingSave: (u, ver, b) => one('select public.mfg_routing_save($1,$2,$3,$4,$5,$6) r', [...a(u), ver, b.head || {}, JSON.stringify(b.ops || [])]).then(x => x.r),
    routingStep: (u, ver, step, comment) => one('select public.mfg_routing_step($1,$2,$3,$4,$5,$6) r', [...a(u), ver, step, comment || null]).then(x => x.r),
    routingCalc: (u, product, qty, date) => one('select public.mfg_routing_calc($1,$2,$3,$4::date) r', [u.branch, product, qty, date || null]).then(x => x.r),
    importLegacy: (u) => one('select public.mfg_import_legacy($1,$2,$3) r', a(u)).then(x => x.r),
    async audit(e) { await pool.query('insert into public.mfg_audit(actor, role, branch_id, action, entity, entity_id, detail, ok) values ($1,$2,$3,$4,$5,$6,$7,$8)', [e.actor, e.role, e.branch, e.action, e.entity || null, e.entityId || null, e.detail || {}, e.ok !== false]); },
  };
}
