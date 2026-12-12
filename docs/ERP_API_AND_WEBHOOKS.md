# API, webhooks and AI planner: setup

Status: written and logic-tested, **not yet run on a live Supabase project**. Do the steps on a test project first.

## 0. Database
Run `supabase_phase3.sql` in the Supabase SQL Editor (after `supabase_setup.sql` and `supabase_batch3.sql`). Safe to run twice.
Rollback: `drop trigger records_webhooks on public.records;` then drop the new tables and functions. Nothing existing is changed except the read/insert/update policies and `role_may_write` (re-run `supabase_batch3.sql` to restore the old versions).

## 1. Deploy the functions
Install the Supabase CLI, link your project, then from the repository root:
```
supabase functions deploy api --no-verify-jwt
supabase functions deploy webhook-dispatch --no-verify-jwt
supabase functions deploy ai-agent --no-verify-jwt
supabase secrets set CRON_SECRET=<a long random text>
supabase secrets set ANTHROPIC_API_KEY=<your key>     # only for the AI planner
```
The service-role key is provided to the functions by Supabase itself. Never put it in `index.html` or `config.js`.

## 2. API keys
Signed in as the administrator, run in the SQL editor (or call as an RPC):
```
select create_api_key('accounting sync', array['sales','products','invoices'], false);
```
The key is shown once. Only its hash is stored. Use `true` as the third argument to allow writes (never allowed for `journals`, `moves`). HR, payroll, users, settings, sessions and audit can never be opened.
```
curl -H "Authorization: Bearer asot_..." "https://<project>.supabase.co/functions/v1/api/sales?limit=100&since=0"
curl -X PUT -H "Authorization: Bearer asot_..." -d '{"name":"Widget"}' ".../api/products/<id>"
```
Revoke a key: `update api_keys set active=false where name='accounting sync';`

## 3. Webhooks
```
select create_webhook('https://your-server.example/hook', array['sales.created','invoices.*']);
```
Returns the signing secret (shown once). Events look like `sales.created`, `po.updated`, or `*`. Schedule the dispatcher every minute:
```
curl -X POST -H "x-cron-secret: <CRON_SECRET>" https://<project>.supabase.co/functions/v1/webhook-dispatch
```
Each delivery carries `X-ASOT-Signature: t=<unix seconds>,v1=<hex>` where v1 = HMAC-SHA256(secret, `${t}.${body}`). Reject if the time is more than 5 minutes old. Failed deliveries retry after 2, 4, 8, 16, 32 minutes, then stop (status `failed`, visible in `webhook_deliveries`).

## 4. AI planner
```
curl -X POST -H "x-cron-secret: <CRON_SECRET>" -d '{"agent":"inventory"}' https://<project>.supabase.co/functions/v1/ai-agent
```
It reads low-stock facts, asks the model for up to 8 suggestions, validates them strictly, and creates tasks (kind `ai`) that appear in Operations. It cannot post journals, pay, confirm orders or change stock. Every run is recorded in `ai_runs`.

## Tests
`node --test supabase/functions/_shared/lib.test.mjs`
