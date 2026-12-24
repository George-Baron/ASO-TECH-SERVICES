# Stock overview (Inventory, Overview tab)

A read-only reference screen. It never changes stock.

**By product:** SKU, product, category, on hand, reserved (open delivery orders), available, incoming (open purchase orders, not yet received), quarantine, value at cost, status flags, and where the stock is (location and quantity).
**By location and lot:** one row per branch, location, product and lot or serial, with expiry date, quantity, value and status.

**Filters:** search (product, SKU, barcode, lot, location), branch (for users who can see all branches), location, category, status (Low, Out of stock, Negative, Over max, Quarantine, Damaged, Expired, Expiring soon, No flags).
**Export CSV:** exports every row of the current view, not just the 300 shown. Text that starts with = + - or @ is neutralised so it cannot run as a spreadsheet formula. Value columns appear only for people allowed to see cost.
**Check balances:** lists negative balances (location and lot), lot-tracked stock with no lot number, movements at an unknown location, movements booked to another branch than their location, and movements for an unknown product. For stock-versus-books use Inventory dashboard, Ledger check.

Limits: reserved and incoming are per product for the chosen branch, not per location. Locations have no zone or aisle field, so it shows the location name and type. Large lists show 300 rows at a time. Tested in the browser with test data only (tests/stock_overview_test.py, part of the release gate).
