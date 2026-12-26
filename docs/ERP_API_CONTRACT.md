# Server API contract: `/erp/v1` (shared foundation, slice 1)

Base address: `server` (or `wms`) in `config.js`, the same Render server. Browser client: `js/00-api.js` (`API.get`, `API.post`, `API.me`, `API.nextNumber`, `API.audit`).

Common rules
- Header `Authorization: Bearer <Supabase access token>`. The server verifies it with Supabase; user, role, company and branch come from the `profiles` table.
- Header `X-Request-Id` (8 to 64 letters, digits, `_`, `-`): optional; returned on every response and written to the audit log. Errors are `{ "error", "code", "request_id" }`.
- Header `Idempotency-Key` on changes: same key and same body returns the first answer (`replayed: true`); same key with a different body is 409.
- Rate limit: 240 requests a minute per user per server instance (setting `ERP_RATE_PER_MINUTE`), 429 with `Retry-After`.
- The client retries GET only (3 tries), has a 20 s timeout, refreshes the session once on 401, and reports `SESSION_EXPIRED`, `TIMEOUT`, `NETWORK`.

| Endpoint | Method | Who | Request | Response | Errors | Audit |
|---|---|---|---|---|---|---|
| `/health` | GET | anyone | none | `{ok, api, time}` | | no |
| `/me` | GET | any active user | none | user (id, name, role, branch, company), company, server time | 401, 403 | no |
| `/audit` | GET | admin, manager, auditor | filters: module, entity, record, action, user, from, to, limit (max 200), offset | rows, limit, offset; own company only, own branch for branch users | 403 | no |
| `/numbering/next` | POST | admin, manager, purchasing, warehouse, sales, accounts | `{key (2 to 20 capitals), prefix?, perBranch?, branch?, period?, width?}` | `{number}` such as `INV-00001` or `GRN-2026-12-00001` | 400, 403, 409, 422 | yes (`foundation/numbering/next`) |

Existing APIs, unchanged: `/wms/v1`, `/mfg/v1`, `/report/v1`, `/api`, `/jobs/*`.
