# App files (after the split)

`index.html` is now only the page shell. The program itself moved, unchanged, into 11 files in the `js/` folder, loaded in this order:

| File | Holds |
|---|---|
| 01-core.js | helpers, stock and payment caches, passwords, roles, saving on the device, sign-in, forms, dashboard, products |
| 02-sales-docs-reports-pos.js | company documents, quotations, sales report, import wizard, contacts, purchases, deliveries, POS discounts, returns |
| 03-accounting.js | accounting, periods, currencies, bank reconciliation, tax, budgets, fixed assets, custom fields |
| 04-warehouse-transfers.js | lots, expiry, put-away, waves, transfers between branches |
| 05-purchasing-operations-mfg.js | RFQs, approvals, operations and rules engine, manufacturing, quality, HR, CRM, companies |
| 06-oversell-projects-history-window.js | oversell control, warehouse steps, projects, insights, shortcuts, roles, device history window |
| 07-inventory-stock-overview.js | price rules, categories, inventory dashboard, stock overview and card, product master, warehouse layout, receiving |
| 08-counting-receiving.js | counting, receiving and related inventory phases |
| 09-inventory-reports.js | inventory reports and later phases |
| 10-recruitment-portal-store.js | recruitment, portal, online store links |
| 11-pos-sessions-sync-boot.js | POS sessions, cash control, cloud sync, start-up |

Why it is safe: the files are plain scripts (not modules), so every function and variable is shared exactly as before. Joined in order they are byte for byte the old script. `tests/split_integrity_test.py` checks the order, the offline cache list, that each file parses, that no top-level name is declared twice, and that the app starts without errors.

Uploading: put `index.html`, `sw.js` and the whole `js/` folder on GitHub. If `js/` is missing the app will not start. The offline cache version is now `aso-v2`, so phones pick up the new files on their next online visit.

Rolling back: the previous single-file `index.html` is in git history (commit before "Split index.html").
