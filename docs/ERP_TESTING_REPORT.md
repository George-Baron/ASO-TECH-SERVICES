# Testing report

Method: the app is opened in a headless Chromium browser with the network blocked, signed in as an administrator, seeded with demo data (3 customers, 2 vendors, 12 products with pack variants, 37 POS sales, purchase orders, invoices, quotations, returns, expenses, a branch transfer), and driven by scripts that call the real functions and read the real state. Every script also checks that the books balance and that no page error occurred.

| Area | What was checked | Result |
|---|---|---|
| Money fixes | Bill VAT, combined discount, return tax and costing, delivery cancel | Pass |
| Pricing | Pack markups, import and export round trip, POS pack choice | Pass |
| Offline, transfers, import wizard | Offline sign-in verifier, send and receive transfers, all-or-nothing imports | Pass |
| Statements, expenses, ledger, branding | Totals against source documents | Pass |
| Credit sales, quotations, receipts, restore, password reset form | Credit limit, split payment, return reduces balance owed first, quotation to delivery order | Pass |
| Sales report | Totals equal source documents; role hides cost; CSV and Excel open and match the screen | Pass |
| Fixed assets | 1,000,000 cost, 100,000 salvage, 60 months = 15,000 a month; 7-month asset sums exactly; declining balance stops at salvage; post twice is idempotent; disposal gain and loss | Pass. One bug found and fixed (disposal before posted depreciation). |
| FX | Revaluation to the hand-calculated figure, idempotent | Pass |
| Bank reconciliation | Auto-match, post bank charge, finish, undo | Pass. One gap fixed (cannot finish with a difference). |
| Loyalty | Earn, redeem, cap, minimum, partial and full return | Pass |
| Labels | Four sample barcodes read back correctly by a barcode reader library | Pass |
| Price comparison, purchase requests, alerts | Cheapest highlighted; approve, reject, make RFQ; vendor missing is refused; alert counts | Pass |
| Export and import of RFQs, quotations, sales orders | Round trip counts; duplicate reference refused; bad rows refused with nothing loaded | Pass |
| Operations: intelligence | Reorder quantity 18 from 60 sales and 10 on hand; dead, slow, ABC, transfer quantity 43, cost change 40%, duplicates | Pass |
| Operations: supplier score | Hand-calculated 75 fill, 50 on time, 100 stability = 73 | Pass |
| Operations: engine | Levels 0 and 1 create nothing; level 2 creates one task and one request; second run creates none; no journals posted by the engine; evidence required to close; escalation once; level 3 makes a draft RFQ | Pass |
| Operations: roles | Purchasing user sees only own tasks and no engine controls | Pass |
| Button sweep | 310 clicks across every page and tab | 0 errors |
| Database rules | 25 checks on a local Postgres 16 with a mock auth schema (roles, locked journals, delete block, password reset) | Pass |

## Not tested

- The SQL files on a live Supabase project, and sync between two real devices
- Seven days of offline selling on a real phone
- Real receipt and label printers
- Large data volumes
- Any workflow in the brief that has not been built (see the module register)

## Phase 3 results

| Area | How it was tested | Result |
|---|---|---|
| Manufacturing | Browser script with hand-worked numbers: BOM cost 460; order of 4 costs 920 (components 800, scrap 100, labour 80, overhead 40); stock value rises by exactly 20; shortage blocks without any stock or journal change; weighted average after a second order 220; sub-order created once; cycle refused | Pass |
| Quality | 10 units of an inspected product go to quarantine (stock total unchanged, available 0); 7 accepted, 3 rejected need a reason; closing the report needs cause, corrective and preventive action; scrap journal 240 balanced; supplier rejection rate 30% | Pass |
| HR and payroll | Salary 300,000, 3 days off: deduction 30,000, pension 8% 21,600, tax 10% 24,840, net 223,560; part-month starter prorated; duplicate month refused; future month refused; preparer cannot verify when another HR manager exists; posted journal 6020 / 2300 / 2310 balanced; payment journal balanced | Pass |
| CRM | Lead logged, follow-up task created once, lost needs a reason, won creates a customer, customer history | Pass |
| Multi-company | Company figures equal the sum of its branches; the View selector filters sales and stock; group total | Pass |
| Database (local Postgres 16, 57 checks) | HR collections unreadable and unwritable for other roles, new module write limits, companies admin only, API key hashing and limits, webhook queue (events, no HR events, no duplicate on unchanged or stale writes), lease and retry, AI facts function | Pass |
| Server code logic (9 Node tests) | SHA-256 and HMAC known vectors, webhook signature tamper and replay, key permissions, retry back-off, AI answer validation (rejects bad priority, role, length, injection text), task shape | Pass |
| AI task in the app | A task in the exact shape the function writes shows in Operations, needs completion evidence, reaches the right role | Pass |
| Regression | Click sweep 316 clicks 0 errors; suites for money paths, ops engine, export/import | Pass |

### Not tested (be clear about this)

- The three Edge Functions (`api`, `webhook-dispatch`, `ai-agent`) were never run on a live Supabase project, and the AI agent never called a real model.
- Payroll uses percentages you enter. It is not a statutory tax calculation and has not been checked against any country's rules.
- The same earlier gaps remain: live Supabase sync between devices, seven days offline on a phone, real printers, large data volumes.
