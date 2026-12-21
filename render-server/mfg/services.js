// Manufacturing services: permission, input checks, failure audit. No SQL here.
import { createHash } from 'node:crypto';
import { WmsError, fromDb } from '../wms/errors.js';
import { can } from './permissions.js';
const hash = (o) => createHash('sha256').update(JSON.stringify(o)).digest('hex');
const KINDS = { plants: 'plant', workcentres: 'workcentre', machines: 'machine' };
export function makeMfgServices(repo) {
  const bad = (m) => new WmsError('MFG_BAD_INPUT', m, 422);
  const inBranch = (u) => { if (!u.branch || u.branch === 'ALL') throw new WmsError('WMS_BRANCH_REQUIRED', 'Choose a branch (send the x-branch header)', 400); };
  const guard = (u, perm) => { if (!can(u.role, perm)) throw new WmsError('WMS_FORBIDDEN', 'Your role (' + u.role + ') is not allowed to do this', 403); };
  const txt = (v, n, what) => { if (typeof v !== 'string' || !v.trim() || v.length > n) throw bad(what + ' is required (text up to ' + n + ' characters)'); return v; };
  const obj = (v, what) => { if (!v || typeof v !== 'object' || Array.isArray(v)) throw bad(what + ' must be an object'); return v; };
  const qty = (v) => { const n = +v; if (!(n > 0) || !isFinite(n) || n > 1e8) throw bad('quantity must be above zero'); return n; };
  const date = (v) => { if (v == null || v === '') return null; if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(Date.parse(v))) throw bad('date must look like 2026-12-31'); return v; };
  async function run(u, action, entity, fn, detail) {
    try { return await fn(); } catch (e) { const x = fromDb(e); try { await repo.audit({ actor: u.id, role: u.role, branch: u.branch, action, entity, ok: false, detail: { ...detail, error: x.message, code: x.code } }); } catch {} throw x; }
  }
  const view = (u) => { inBranch(u); guard(u, 'mfg.view'); };
  const edit = (u) => { inBranch(u); guard(u, 'mfg.edit'); };
  const approve = (u) => { inBranch(u); guard(u, 'mfg.approve'); };
  return {
    me: async (u) => ({ id: u.id, role: u.role, branch: u.branch, name: u.name, perms: ['mfg.view', 'mfg.edit', 'mfg.approve', 'mfg.config'].filter(p => can(u.role, p)) }),
    health: async () => ({ ok: true, schema: await repo.version() }),
    async list(u, kind) { view(u); if (!['plants', 'workcentres', 'machines', 'products', 'changes', 'boms', 'routings'].includes(kind)) throw new WmsError('MFG_NOT_FOUND', 'No such list', 404); return repo.list(kind, u.branch); },
    async audit(u) { view(u); if (!(u.role === 'admin' || u.role === 'manager' || u.role === 'auditor')) throw new WmsError('WMS_FORBIDDEN', 'Not allowed', 403); return repo.list('audit', u.branch); },
    async master(u, kind, id, body, key) { inBranch(u); guard(u, 'mfg.config'); obj(body, 'body'); txt(body.code, 20, 'code'); txt(body.name, 80, 'name');
      return run(u, kind + '.save', kind, () => repo.masterSave(key, hash([kind, id, body]), u, KINDS[kind], id, body), { id }); },
    async machineCheck(u, id) { view(u); return run(u, 'machine.check', 'machine', () => repo.machineCheck(u, id), { id }); },
    async productSave(u, product, body) { edit(u); txt(product, 80, 'product'); obj(body, 'body'); return run(u, 'product.save', 'product', () => repo.productSave(u, product, body), { product }); },
    async changeCreate(u, body, key) { edit(u); obj(body, 'body'); txt(body.product, 80, 'product'); txt(body.reason, 500, 'reason');
      return run(u, 'change.create', 'change', () => repo.changeCreate(key, hash(body), u, body), { product: body.product }); },
    async changeStep(u, id, step, body) { if (step === 'submit') edit(u); else if (step === 'implement' || step === 'approve' || step === 'reject') approve(u); else throw bad('unknown step');
      return run(u, 'change.' + step, 'change', () => repo.changeStep(u, id, step, body && body.comment), { id }); },
    async bomCreate(u, body, key) { edit(u); obj(body, 'body'); txt(body.product, 80, 'product'); txt(body.name, 120, 'name'); return run(u, 'bom.create', 'bom', () => repo.bomCreate(key, hash(body), u, body), { product: body.product }); },
    async bomGet(u, ver) { view(u); const r = await repo.bomVer(u.branch, ver); if (!r) throw new WmsError('MFG_NOT_FOUND', 'BOM version not found', 404); return r; },
    async bomDraft(u, id) { edit(u); return run(u, 'bom.draft', 'bom', () => repo.bomDraft(u, id), { id }); },
    async bomSave(u, ver, body) { edit(u); obj(body, 'body'); if (body.lines && !Array.isArray(body.lines)) throw bad('lines must be a list'); return run(u, 'bom.save', 'bom_ver', () => repo.bomSave(u, ver, body), { ver }); },
    async bomStep(u, ver, step, body) { if (step === 'submit') edit(u); else if (step === 'approve' || step === 'reject') approve(u); else throw bad('unknown step');
      return run(u, 'bom.' + step, 'bom_ver', () => repo.bomStep(u, ver, step, body && body.comment), { ver }); },
    async explode(u, product, q, d) { view(u); return run(u, 'bom.explode', 'bom', () => repo.explode(u, txt(product, 80, 'product'), qty(q), date(d)), { product }); },
    async whereUsed(u, product) { view(u); return repo.whereUsed(u, txt(product, 80, 'product')); },
    async compare(u, a, b) { view(u); return run(u, 'bom.compare', 'bom', () => repo.compare(u, txt(a, 80, 'a'), txt(b, 80, 'b')), {}); },
    async cost(u, product, q, d) { view(u); return run(u, 'bom.cost', 'bom', () => repo.cost(u, txt(product, 80, 'product'), qty(q), date(d)), { product }); },
    async routingCreate(u, body, key) { edit(u); obj(body, 'body'); txt(body.product, 80, 'product'); txt(body.name, 120, 'name'); return run(u, 'routing.create', 'routing', () => repo.routingCreate(key, hash(body), u, body), { product: body.product }); },
    async routingGet(u, ver) { view(u); const r = await repo.routingVer(u.branch, ver); if (!r) throw new WmsError('MFG_NOT_FOUND', 'Routing version not found', 404); return r; },
    async routingDraft(u, id) { edit(u); return run(u, 'routing.draft', 'routing', () => repo.routingDraft(u, id), { id }); },
    async routingSave(u, ver, body) { edit(u); obj(body, 'body'); if (body.ops && !Array.isArray(body.ops)) throw bad('ops must be a list'); return run(u, 'routing.save', 'routing_ver', () => repo.routingSave(u, ver, body), { ver }); },
    async routingStep(u, ver, step, body) { if (step === 'submit') edit(u); else if (step === 'approve' || step === 'reject') approve(u); else throw bad('unknown step');
      return run(u, 'routing.' + step, 'routing_ver', () => repo.routingStep(u, ver, step, body && body.comment), { ver }); },
    async routingCalc(u, product, q, d) { view(u); return run(u, 'routing.calc', 'routing', () => repo.routingCalc(u, txt(product, 80, 'product'), qty(q), date(d)), { product }); },
    async importLegacy(u) { inBranch(u); guard(u, 'mfg.config'); return run(u, 'import.legacy', 'bom', () => repo.importLegacy(u), {}); },
  };
}
