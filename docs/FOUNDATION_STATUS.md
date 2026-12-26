# Shared foundation: status against section 7.8 acceptance criteria

Slice 1 (this build) is a start, not the whole foundation.

| Criterion | Status |
|---|---|
| Authentication works through the main frontend | Done for the server connection: the app signs in to Supabase, and the server verifies that token (`js/00-api.js`, `/erp/v1/me`). Tested with a real server and browser using a stub for Supabase's token check; **not tested against live Supabase.** |
| Server-side permissions work | Started: role checks on audit and numbering. The full permission model per module comes with each module migration. |
| Company and branch scoping | Started: `erp_company`, `profiles.company_id`, company-scoped audit and numbering, branch rule from the profile. Not yet applied to the old generic records. |
| RLS has been tested | Tested locally against the repository policies (24 probes pass, 3 gaps listed). Not tested on the live database. |
| Audit events are created | Done for the gateway (append-only table, `audit()` service). Existing modules do not write to it yet. |
| Approval workflows | **Not started** (next slice). |
| Notifications | **Not started** (next slice). In-app, email, SMS need provider accounts. |
| Document numbering | Done (`/numbering/next`). Modules do not use it yet. |
| Attachments and documents | **Not started.** |
| Identity extras: lockout, password policy, MFA, login history, session list | **Not started.** Several are Supabase Auth settings the owner must switch on. |
| Existing WMS and manufacturing tests still pass | Yes (release gate). |
| Existing permission behaviour not broken | Yes (all existing browser and server tests pass). |

## Next slices
2. Approval workflow engine and notification service (in-app first).
3. Identity: login history, session list, lockout, deactivation checks on every request, password policy where the server controls it.
4. Document storage service.
5. Company scope on the old records and read rules by role (closes the gaps in `SECURITY_MATRIX.md`).
