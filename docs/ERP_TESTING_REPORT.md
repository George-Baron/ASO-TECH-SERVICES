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
