// Typed errors. Database messages start with a WMS_ code; they are mapped to HTTP statuses here.
export class WmsError extends Error {
  constructor(code, message, status = 400) { super(message); this.code = code; this.status = status; }
}
const MAP = { WMS_BAD_QTY: 422, WMS_BAD_TYPE: 422, WMS_NO_LOCATION: 404, WMS_NO_PRODUCT: 404, WMS_CONTAINER: 422, WMS_BRANCH: 403,
  WMS_NEGATIVE: 409, WMS_IN_PROGRESS: 409, WMS_SERVER_ONLY: 403 };
export function fromDb(e) {
  const m = /^(WMS_[A-Z_]+):\s*(.*)$/s.exec(e && e.message || '');
  return m ? new WmsError(m[1], m[2], MAP[m[1]] || 400) : e;
}
