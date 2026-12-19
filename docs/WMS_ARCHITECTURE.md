# ASO-TECH WMS: architecture and Phase 1 (foundation)

Approved decisions (Dec 19, 2026)
1. Warehouse operations (receive, put-away, reserve, pick, pack, dispatch, count, adjust, return) are posted only by the server, module by module, behind database flags. POS sales keep posting on the till and reconcile when synced.
2. `moves` (stored in `records`, coll `moves`) stays the single stock ledger. New `wms_` tables hold only what the ledger cannot: flags, idempotency keys, audit, and later reservations, scans, packages, ASN and commands. There is no second stock table.
3. The WMS API lives on the Render server (`/wms/v1/*`). It connects to the database directly, so every rule is checked in the server and again in the database function.
4. New WMS code lives in separate files. Old screens in `index.html` move only when a phase touches them.

## What Phase 1 added
| Piece | File |
|---|---|
| Database foundation | `supabase_wms_001_foundation.sql` (rollback: `..._down.sql`) |
| Posting function `wms_post_move` | same file; executable only by the server connection |
| Browser guard `wms_ledger_guard` | same file; does nothing until flag `ledger` is ON |
| API router, auth, services, repository, barcode | `render-server/wms/*.js` |
| Tests | `render-server/test/wms.test.mjs` (13 tests, real local Postgres) |

Layers: router (HTTP) -> auth middleware (Supabase token verified by Supabase; role, branch, active read from `profiles`) -> services (permission, flag, audit, idempotency) -> repository (the only SQL) -> `wms_post_move` (locks, rules, ledger row, audit, in one transaction).

## Rules enforced inside the database function
Idempotency key (a retry returns the first result), non-zero quantity, known move type, existing and live location, bins only (no zone/aisle/rack/shelf), same branch, existing product, per product+bin+lot lock so two people cannot take the same last unit, no negative stock. Failed attempts are written to `wms_audit` by the server; successful ones inside the same transaction.

## API (all need `Authorization: Bearer <Supabase access token>` except health)
- `GET /wms/v1/health`
- `GET /wms/v1/flags`, `POST /wms/v1/flags/<module>` `{enabled}` (admin only)
- `POST /wms/v1/moves` with header `Idempotency-Key` and body `{type, product, loc, qty, ref?, lot?, cost?}`
- `GET /wms/v1/stock?product=&loc=`, `GET /wms/v1/stock/reconcile`, `GET /wms/v1/available/<product>`
- `POST /wms/v1/scan` `{code}` (GS1-128, EAN/UPC check digits, plain text), `GET /wms/v1/audit` (admin, manager)
Errors: `{error, code}` with codes such as `WMS_NEGATIVE` (409), `WMS_CONTAINER` (422), `WMS_FORBIDDEN` (403).

## Server settings (Render)
`DATABASE_URL` (already a secret), `SUPABASE_URL` and `SUPABASE_ANON_KEY` (public values), optional `WMS_ALLOWED_ORIGIN` (your site address). Never put the service_role key anywhere. Use an always-on paid plan for live use, because a sleeping server makes the first scan slow.

## Switching on, and off
Apply `supabase_wms_001_foundation.sql` after files 01-10. All flags start OFF and the app behaves exactly as before. Turning `ledger` ON stops browsers inserting receipt, transfer, adjust, pick, delivery, load, return and vreturn moves; the old screens for these must be switched to the API first (a later phase does this screen by screen). To go back: set the flag OFF (instant), or run the down file (ledger rows already written remain).

## Known limits after Phase 1
- No screens use the API yet; the existing warehouse screens still post in the browser while the flag is OFF.
- Profiles with branch `ALL` (head office) cannot post through the API yet: the branch must match the location's branch exactly.
- Reservations return 0 reserved until Phase 5; the available figure is on hand.
- Tested on a local Postgres only, with a stubbed Supabase login. Not tested on the live project or on Render.
