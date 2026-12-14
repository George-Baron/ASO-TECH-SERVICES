
## Device history window (Dec 14, 2026)
- Settings → "Device history window" (admin, cloud only, off by default). Keeps N days (min 31, whole months) in full on this device; older stock moves, account entries, POS sales, points, audit and settled invoices/bills/orders are replaced by summaries (stock per product/place/lot, account totals per month). Everything stays in Supabase.
- Summary rows are never sent to Supabase; later pulls skip old rows; "Reload full history" restores. Bank-account and foreign-currency entries are never summarised. Runs only when everything is synced; downloads a backup first.
- Tested: stock, trial balance (all-time and month-aligned), AR/AP and points identical before/after; re-run changes nothing; reload round trip OK (tests/history_window_test.py).
- Limits: reports starting mid-month before the cut are incomplete on the device; head-office ('ALL') devices still pull everything; not tested on a live project or a real phone.
- Also: faster AR/AP (memoised paid/credited sums).
