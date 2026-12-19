// Domain services. They enforce permission, flag, audit and idempotency, and call the repository. No SQL here.
import { WmsError, fromDb } from './errors.js';
import { can, canRead } from './permissions.js';
import { classify } from './barcode.js';

const PERM_FOR_TYPE = { receipt: 'po.receive', transfer: 'xfer', adjust: 'stock.adjust', pick: 'do.pick', delivery: 'do.pick', load: 'do.pick', return: 'stock.move', vreturn: 'stock.move' };

export function makeServices(repo) {
  const guard = (u, perm) => { if (!can(u.role, perm)) throw new WmsError('WMS_FORBIDDEN', 'Your role (' + u.role + ') is not allowed to do this', 403); };
  async function audited(u, action, entity, fn, detail) {
    try { const r = await fn(); return r; }
    catch (e) { const x = fromDb(e); try { await repo.audit({ actor: u.id, role: u.role, branch: u.branch, action, entity, ok: false, detail: { ...detail, error: x.message, code: x.code } }); } catch {} throw x; }
  }
  return {
    health: async () => ({ ok: true, schema: await repo.version() }),
    flags: async (u) => { if (!canRead(u.role)) throw new WmsError('WMS_FORBIDDEN', 'Not allowed', 403); return repo.flags(); },
    async setFlag(u, module, enabled) {
      if (u.role !== 'admin') throw new WmsError('WMS_FORBIDDEN', 'Only an administrator can switch a WMS module', 403);
      if (!(await repo.setFlag(module, enabled))) throw new WmsError('WMS_NOT_FOUND', 'No such module', 404);
      await repo.audit({ actor: u.id, role: u.role, branch: u.branch, action: 'set_flag', entity: 'flag', entityId: module, detail: { enabled: !!enabled } });
      return { module, enabled: !!enabled };
    },
    // Inventory transaction service: the single entry for warehouse stock changes.
    async postMove(u, body, key) {
      const type = body.type;
      guard(u, PERM_FOR_TYPE[type] || 'stock.move');
      if (type === 'sale' || type === 'opening' || type === 'cancel' || type === 'reversal') throw new WmsError('WMS_BAD_TYPE', type + ' moves are not posted through the warehouse API', 422);
      if (!key) throw new WmsError('WMS_NO_KEY', 'Send an Idempotency-Key header so a retry cannot post twice', 400);
      if (typeof body.product !== 'string' || typeof body.loc !== 'string' || typeof body.qty !== 'number' || !isFinite(body.qty)) throw new WmsError('WMS_BAD_REQUEST', 'product, loc (text) and qty (number) are required', 400);
      if (body.allowNegative) throw new WmsError('WMS_BAD_REQUEST', 'Negative stock cannot be allowed over the API', 400);
      return audited(u, 'post_move', 'move', () => repo.postMove({ key: u.id + ':' + key, actor: u.id, role: u.role, branch: u.branch, product: body.product, loc: body.loc, qty: body.qty,
        type, ref: String(body.ref || '').slice(0, 80), cost: +body.cost || 0, lot: String(body.lot || '').slice(0, 40), allowNegative: false }), { product: body.product, loc: body.loc, qty: body.qty, type });
    },
    async stock(u, query) { if (!canRead(u.role)) throw new WmsError('WMS_FORBIDDEN', 'Not allowed', 403); return repo.onHand(u.branch, query); },
    async reconcile(u) { guard(u, 'stock.adjust'); const d = await repo.reconcile(u.branch); return { ok: d.length === 0, differences: d }; },
    async audit(u, limit) { if (u.role !== 'admin' && u.role !== 'manager') throw new WmsError('WMS_FORBIDDEN', 'Not allowed', 403); return repo.auditList(limit); },
    scan: async (u, code) => { if (!canRead(u.role)) throw new WmsError('WMS_FORBIDDEN', 'Not allowed', 403); return classify(code); },
    async available(u, product) {     // read-only available-to-promise (reservations arrive in Phase 5)
      if (!canRead(u.role)) throw new WmsError('WMS_FORBIDDEN', 'Not allowed', 403);
      const rows = await repo.onHand(u.branch, { product }); return { product, on_hand: rows.reduce((a, r) => a + r.qty, 0), reserved: 0, available: rows.reduce((a, r) => a + r.qty, 0), rows };
    },
  };
}
