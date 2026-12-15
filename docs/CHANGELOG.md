
## Device history window (Dec 14, 2026)
- Settings → "Device history window" (admin, cloud only, off by default). Keeps N days (min 31, whole months) in full on this device; older stock moves, account entries, POS sales, points, audit and settled invoices/bills/orders are replaced by summaries (stock per product/place/lot, account totals per month). Everything stays in Supabase.
- Summary rows are never sent to Supabase; later pulls skip old rows; "Reload full history" restores. Bank-account and foreign-currency entries are never summarised. Runs only when everything is synced; downloads a backup first.
- Tested: stock, trial balance (all-time and month-aligned), AR/AP and points identical before/after; re-run changes nothing; reload round trip OK (tests/history_window_test.py).
- Limits: reports starting mid-month before the cut are incomplete on the device; head-office ('ALL') devices still pull everything; not tested on a live project or a real phone.
- Also: faster AR/AP (memoised paid/credited sums).

## Price rules (Dec 15, 2026)
- Settings → "Price rules": pricelists per customer, quantity breaks and dated promotions (percent off or fixed price; all products, a category or one product; minimum quantity; date range). Lowest matching price wins and never raises a price. Used by the POS, delivery orders and quotations. Pack prices are unchanged; manual line discounts stack on top. Tested in tests/price_rules_test.py (13 checks) and all regression suites unchanged.
- Correction to earlier comparison: bank reconciliation with CSV import and auto-match, aged AR/AP, budgets, fixed assets, FX revaluation, landed cost, reorder rules, approvals and expenses already existed.

## Inventory (Dec 15, 2026)
- Categories and subcategories, archive, safe delete (only products with no transactions), tick-to-select and mass edit (tests/inventory_test.py).
- Inventory dashboard tab with drill-down on every card: stock, value, available, reserved, incoming, quarantine, damaged, expired, near expiry, low, out, over, negative, fast/slow/non-moving, pending work, turnover and DIO (tests/inventory_dashboard_test.py, 15 checks).
- docs/INVENTORY_AUDIT_AND_PLAN.md: audit against the EIMS specification and the phased plan.
