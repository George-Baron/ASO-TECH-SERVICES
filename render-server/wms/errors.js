// Typed errors. Database messages start with a WMS_ code; they are mapped to HTTP statuses here.
export class WmsError extends Error {
  constructor(code, message, status = 400) { super(message); this.code = code; this.status = status; }
}
const MAP = { WMS_BAD_QTY: 422, WMS_BAD_TYPE: 422, WMS_NO_LOCATION: 404, WMS_NO_PRODUCT: 404, WMS_CONTAINER: 422, WMS_BRANCH: 403,
  WMS_NEGATIVE: 409, WMS_IN_PROGRESS: 409, WMS_SERVER_ONLY: 403, WMS_BRANCH_REQUIRED: 400, WMS_BLOCKED: 409, WMS_CAPACITY: 409, WMS_BAD_NAME: 422, WMS_BAD_STATUS: 422, WMS_BAD_CAPACITY: 422,
  WMS_BAD_PARENT: 422, WMS_DUPLICATE: 409, WMS_HAS_STOCK: 409, WMS_HAS_STOCK_HISTORY: 409, WMS_NOT_EMPTY: 409, WMS_SYSTEM_LOCATION: 403 };
export function fromDb(e) {
  const m = /^(WMS_[A-Z_]+):\s*(.*)$/s.exec(e && e.message || '');
  return m ? new WmsError(m[1], m[2], MAP[m[1]] || 400) : e;
}
