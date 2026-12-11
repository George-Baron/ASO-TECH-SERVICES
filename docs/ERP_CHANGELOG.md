# Changelog

Newest first. All changes are additive to the original app.

## Operations expansion (this phase)
- Operations page: command centre, tasks, approvals inbox, inventory intelligence, supplier scores, engine log
- Rules engine with autonomy levels 0 to 3, de-duplication, escalation, run history, audit entries
- Reorder recommendations with reasons, days of cover, stock-out date, branch transfer recommendations, dead and slow stock, ABC, cost-change and duplicate detection
- Supplier performance scoring
- Bell panel now includes tasks due
- New collections: `tasks`, `opsruns`
- Documentation set under `docs/`

## Import and export
- CSV export and import for purchase RFQs and orders, quotations and sales orders (draft delivery orders)

## Purchasing and inventory extras
- Barcode label printing (Code 128), supplier price comparison, purchase requests with approval, alerts panel

## Accounting checks
- Fixed asset disposal cannot be dated before posted depreciation
- Bank reconciliation cannot be finished with a non-zero difference

## Earlier phases
- Sales report with CSV and Excel download
- Phone layout fix
- Credit sales, quotations, receipt paper sizes, cloud restore, password reset, database role security, locked journals
- Statements, expenses, ledger, company details on documents, WhatsApp receipts, daily summary
- Offline sign-in, branch transfers, import wizard and opening balances
- Inventory pricing with pack variants, date-range CSV download and import, pack selection at the POS
- Fixes: bill VAT, discount stacking, return tax and costing; typed POS quantity, delivery cancel, invoice print
