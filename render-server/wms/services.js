// Domain services. They enforce permission, flag, audit and idempotency, and call the repository. No SQL here.
import { WmsError, fromDb } from './errors.js';
import { can, canRead } from './permissions.js';
import { classify } from './barcode.js';

const PERM_FOR_TYPE = { receipt: 'po.receive', transfer: 'xfer', adjust: 'stock.adjust', pick: 'do.pick', delivery: 'do.pick', load: 'do.pick', return: 'stock.move', vreturn: 'stock.move' };

export function makeServices(repo) {
  const inBranch = (u) => { if (!u.branch || u.branch === 'ALL') throw new WmsError('WMS_BRANCH_REQUIRED', 'Choose a branch (send the x-branch header)', 400); };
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
    async postMove(u, body, key) { inBranch(u);
      const type = body.type;
      guard(u, PERM_FOR_TYPE[type] || 'stock.move');
      if (type === 'sale' || type === 'opening' || type === 'cancel' || type === 'reversal') throw new WmsError('WMS_BAD_TYPE', type + ' moves are not posted through the warehouse API', 422);
      if (!key) throw new WmsError('WMS_NO_KEY', 'Send an Idempotency-Key header so a retry cannot post twice', 400);
      if (typeof body.product !== 'string' || typeof body.loc !== 'string' || typeof body.qty !== 'number' || !isFinite(body.qty)) throw new WmsError('WMS_BAD_REQUEST', 'product, loc (text) and qty (number) are required', 400);
      if (body.allowNegative) throw new WmsError('WMS_BAD_REQUEST', 'Negative stock cannot be allowed over the API', 400);
      return audited(u, 'post_move', 'move', () => repo.postMove({ key: u.id + ':' + key, actor: u.id, role: u.role, branch: u.branch, product: body.product, loc: body.loc, qty: body.qty,
        type, ref: String(body.ref || '').slice(0, 80), cost: +body.cost || 0, lot: String(body.lot || '').slice(0, 40), allowNegative: false }), { product: body.product, loc: body.loc, qty: body.qty, type });
    },
    // Warehouse and location management
    async locations(u) { inBranch(u); if (!canRead(u.role)) throw new WmsError('WMS_FORBIDDEN', 'Not allowed', 403); return repo.locations(u.branch); },
    async locationByCode(u, code) { inBranch(u);
      if (!canRead(u.role)) throw new WmsError('WMS_FORBIDDEN', 'Not allowed', 403);
      const l = await repo.locationByBarcode(u.branch, String(code || '').slice(0, 80)); if (!l) throw new WmsError('WMS_NO_LOCATION', 'No location matches that code', 404); return l;
    },
    async locationSave(u, id, body) { inBranch(u);
      guard(u, 'settings.edit');
      const data = {}; for (const k of ['name', 'type', 'parentId', 'capacity', 'barcode', 'pickSeq']) if (k in body) data[k] = body[k];
      return audited(u, id ? 'location_update' : 'location_create', 'location', () => repo.locationSave(u, id, data), { id });
    },
    async locationBlock(u, id, body) { inBranch(u);
      guard(u, 'putaway.edit');
      const blocked = body.blocked === true;
      return audited(u, 'location_block', 'location', () => repo.locationSave(u, id, { status: blocked ? 'blocked' : 'active', blockReason: blocked ? String(body.reason || '').slice(0, 120) : '' }), { id, blocked });
    },
    async locationRetire(u, id) { inBranch(u); guard(u, 'settings.edit'); return audited(u, 'location_retire', 'location', () => repo.locationRetire(u, id), { id }); },
    // Inbound
    async dockSave(u, id, body) { inBranch(u); guard(u, 'po.receive'); return audited(u, 'dock_save', 'dock', () => repo.dockSave(u, id, body.name, body.active), { id }); },
    async docks(u) { inBranch(u); if (!canRead(u.role)) throw new WmsError('WMS_FORBIDDEN', 'Not allowed', 403); return repo.docks(u.branch); },
    async asnCreate(u, body) { inBranch(u); guard(u, 'po.create'); return audited(u, 'asn_create', 'asn', () => repo.asnCreate(u, body), { po: body.po }); },
    async asnSchedule(u, id, body) { inBranch(u); guard(u, 'po.receive'); return audited(u, 'asn_schedule', 'asn', () => repo.asnSchedule(u, id, body.dock, body.start, body.end), { id }); },
    async asnStatus(u, id, status) { inBranch(u); guard(u, 'po.receive'); return audited(u, 'asn_' + status, 'asn', () => repo.asnStatus(u, id, status), { id }); },
    async asnList(u, status) { inBranch(u); if (!canRead(u.role)) throw new WmsError('WMS_FORBIDDEN', 'Not allowed', 403); return repo.asnList(u.branch, status); },
    async asnGet(u, id) { inBranch(u); if (!canRead(u.role)) throw new WmsError('WMS_FORBIDDEN', 'Not allowed', 403); const a = await repo.asnGet(u.branch, id); if (!a) throw new WmsError('WMS_NOT_FOUND', 'No such notice', 404); return a; },
    async openOrders(u) { inBranch(u); guard(u, 'po.receive'); return repo.openOrders(u.branch); },
    async receive(u, body, key) {
      inBranch(u); guard(u, 'po.receive');
      if (!key) throw new WmsError('WMS_NO_KEY', 'Send an Idempotency-Key header so a retry cannot receive twice', 400);
      if (typeof body.po !== 'string' || !Array.isArray(body.lines)) throw new WmsError('WMS_BAD_REQUEST', 'po (text) and lines (list) are required', 400);
      return audited(u, 'receive', 'grn', () => repo.receive(u, u.id + ':' + key, body), { po: body.po });
    },
    async putawaySuggest(u, product, qty) { inBranch(u); guard(u, 'putaway.edit'); return { product, loc: await repo.putawaySuggest(u.branch, product, +qty || 1) }; },
    async waiting(u) { inBranch(u); if (!canRead(u.role)) throw new WmsError('WMS_FORBIDDEN', 'Not allowed', 403); return repo.waiting(u.branch); },
    async putaway(u, body, key) {
      inBranch(u); guard(u, 'putaway.edit');
      if (!key) throw new WmsError('WMS_NO_KEY', 'Send an Idempotency-Key header', 400);
      if (typeof body.product !== 'string' || typeof body.to !== 'string' || typeof body.qty !== 'number') throw new WmsError('WMS_BAD_REQUEST', 'product, to (text) and qty (number) are required', 400);
      return audited(u, 'putaway', 'move', () => repo.putaway(u, u.id + ':' + key, body), { product: body.product, to: body.to, qty: body.qty });
    },
    async stock(u, query) { inBranch(u); if (!canRead(u.role)) throw new WmsError('WMS_FORBIDDEN', 'Not allowed', 403); return repo.onHand(u.branch, query); },
    async reconcile(u) { inBranch(u); guard(u, 'stock.adjust'); const d = await repo.reconcile(u.branch); return { ok: d.length === 0, differences: d }; },
    async audit(u, limit) { if (u.role !== 'admin' && u.role !== 'manager') throw new WmsError('WMS_FORBIDDEN', 'Not allowed', 403); return repo.auditList(limit); },
    scan: async (u, code) => { if (!canRead(u.role)) throw new WmsError('WMS_FORBIDDEN', 'Not allowed', 403); return classify(code); },
    async available(u, product) { inBranch(u);     // read-only available-to-promise (reservations arrive in Phase 5)
      if (!canRead(u.role)) throw new WmsError('WMS_FORBIDDEN', 'Not allowed', 403);
      const rows = await repo.onHand(u.branch, { product }); return { product, on_hand: rows.reduce((a, r) => a + r.qty, 0), reserved: 0, available: rows.reduce((a, r) => a + r.qty, 0), rows };
    },
  };
}
