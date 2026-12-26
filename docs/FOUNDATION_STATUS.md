# Shared foundation: status against section 7.8 acceptance criteria

Slices 1, 2 and 3 are built. This is still a start, not the whole foundation.

| Criterion | Status |
|---|---|
| Authentication works through the main frontend | Done for the server connection: the app signs in to Supabase, and the server verifies that token (`js/00-api.js`, `/erp/v1/me`). Tested with a real server and browser using a stub for Supabase's token check; **not tested against live Supabase.** |
| Server-side permissions work | Started: role checks on audit and numbering. The full permission model per module comes with each module migration. |
| Company and branch scoping | Started: `erp_company`, `profiles.company_id`, company-scoped audit and numbering, branch rule from the profile. Not yet applied to the old generic records. |
| RLS has been tested | Tested locally against the repository policies (24 probes pass, 3 gaps listed). Not tested on the live database. |
| Audit events are created | Done for the gateway (append-only table, `audit()` service). Existing modules do not write to it yet. |
| Approval workflows | **Built (slice 2), tested locally** (17 server tests, 12 browser checks): policies by module, entity, amount range and branch; sequential levels with approval limits; parallel steps with required counts; delegation; separation of duties; reject with reason, cancel, resubmit (new version); expiry and escalation by background job; append-only history; every action audited. **No business module calls it yet.** Each module will submit with a server-computed amount when it is migrated. |
| Notifications | **In-app built** (`erp_notification`, count, mark read, Inbox page). Email, SMS and push are not built: they need provider accounts, and nothing will claim delivery without the provider's confirmation. |
| Document numbering | Done (`/numbering/next`). Modules do not use it yet. |
| Attachments and documents | **Not started.** |
| Identity extras | **Partly built (slice 3):** sign-in history, automatic and manual lock (enforced on `/erp/v1` only), admin panel. **Not built:** MFA screen, session list, server-side password policy. Settings to switch on in Supabase: `docs/IDENTITY_SETTINGS.md`. |
| Existing WMS and manufacturing tests still pass | Yes (release gate). |
| Existing permission behaviour not broken | Yes (all existing browser and server tests pass). |

## Next slices
2. Done: approval workflow engine and in-app notifications.
3. Done in part: sign-in history and lock. Still to do: lock check in the WMS, manufacturing and report gateways, MFA screen, session list.
4. Document storage service.
5. Company scope on the old records and read rules by role (closes the gaps in `SECURITY_MATRIX.md`).
