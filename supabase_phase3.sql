-- ASO-TECH SERVICES: phase 3 database upgrade (run AFTER supabase_setup.sql and supabase_batch3.sql)
-- Supabase dashboard -> SQL Editor -> New query -> paste everything -> Run. Safe to run more than once.
-- Adds: (1) HR/payroll data readable and writable only by admin and manager, plus write limits for the new
-- modules, (2) API keys, (3) webhooks with a delivery queue, (4) an AI agent run log and a facts function.
-- Nothing here deletes or rewrites existing data.

-- 1. Role limits for the new record types
create or replace function public.role_may_write(c text) returns boolean
  language sql stable as
$$
  select case public.my_role()
    when 'admin'      then true
    when 'manager'    then true
    when 'sales'      then c <> all (array['products','po','bills','vprices','accounts','periods','budgets','fxrates','fassets','bstmt','recs','putrules','waves','srules','sfields','counts','xfers',
                             'boms','mos','qcs','ncrs','companies','employees','attend','leaves','payruns','wtasks','projects','pcosts'])
    when 'warehouse'  then c <> all (array['sales','sessions','cashmoves','holds','points','partners','vprices','accounts','periods','budgets','fxrates','fassets','bstmt','recs','srules','sfields','quotes',
                             'leads','comms','companies','employees','attend','leaves','payruns','projects','ptime','pcosts'])
    when 'purchasing' then c <> all (array['sales','sessions','cashmoves','holds','points','dos','invoices','quotes','accounts','periods','budgets','fxrates','fassets','bstmt','recs','srules','sfields',
                             'boms','mos','qcs','ncrs','leads','comms','companies','employees','attend','leaves','payruns','wtasks','projects','pcosts'])
    when 'accounts'   then c <> all (array['products','po','dos','sales','sessions','cashmoves','holds','points','locations','putrules','waves','counts','xfers','quotes','srules','sfields',
                             'boms','mos','qcs','ncrs','leads','comms','companies','employees','attend','leaves','payruns','wtasks','projects','pcosts'])
    else false
  end
$$;
grant execute on function public.role_may_write(text) to authenticated;

drop policy if exists records_read on public.records;
create policy records_read on public.records for select to authenticated
  using (public.is_active()
    and (branch_id is null or public.my_branch() = 'ALL' or branch_id = public.my_branch())
    and (coll <> all (array['employees','attend','leaves','payruns']) or public.my_role() in ('admin','manager')));

drop policy if exists records_insert on public.records;
drop policy if exists records_update on public.records;
create policy records_insert on public.records for insert to authenticated
  with check (public.is_active() and public.role_may_write(coll)
    and (coll not in ('_settings','branches','companies') or public.is_admin())
    and (nullif(data ->> 'branchId','') is null or public.my_branch() = 'ALL' or data ->> 'branchId' = public.my_branch()));
create policy records_update on public.records for update to authenticated
  using (public.is_active() and (branch_id is null or public.my_branch() = 'ALL' or branch_id = public.my_branch())
    and (coll <> all (array['employees','attend','leaves','payruns']) or public.my_role() in ('admin','manager')))
  with check (public.is_active() and public.role_may_write(coll)
    and (coll not in ('_settings','branches','companies') or public.is_admin())
    and (nullif(data ->> 'branchId','') is null or public.my_branch() = 'ALL' or data ->> 'branchId' = public.my_branch()));

-- 2. API keys. The raw key is shown once, only its SHA-256 hash is stored. The API never exposes these collections.
create table if not exists public.api_keys (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  key_hash text not null unique,
  collections text[] not null,
  can_write boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  last_used timestamptz
);
alter table public.api_keys enable row level security;
drop policy if exists api_keys_admin on public.api_keys;
create policy api_keys_admin on public.api_keys for all to authenticated using (public.is_admin()) with check (public.is_admin());

create or replace function public.create_api_key(p_name text, p_collections text[], p_write boolean default false) returns text
  language plpgsql security definer set search_path = public, extensions as
$$
declare raw text;
begin
  if not public.is_admin() then raise exception 'Only an administrator can create API keys'; end if;
  if coalesce(trim(p_name),'') = '' then raise exception 'Give the key a name'; end if;
  if p_collections is null or cardinality(p_collections) = 0 then raise exception 'Choose at least one collection'; end if;
  if p_collections && array['employees','attend','leaves','payruns','users','_settings','sessions','audit'] then
    raise exception 'HR, payroll, users, settings, sessions and audit data cannot be opened through the API';
  end if;
  if p_write and p_collections && array['journals','moves'] then
    raise exception 'The API can read journals and stock moves but never write them';
  end if;
  raw := 'asot_' || encode(gen_random_bytes(24), 'hex');
  insert into public.api_keys(name, key_hash, collections, can_write) values (trim(p_name), encode(digest(raw, 'sha256'), 'hex'), p_collections, coalesce(p_write,false));
  return raw;
end $$;
revoke all on function public.create_api_key(text, text[], boolean) from public, anon;
grant execute on function public.create_api_key(text, text[], boolean) to authenticated;

-- 3. Webhooks: a queue filled by a trigger and drained by the webhook-dispatch function
create table if not exists public.webhooks (
  id uuid primary key default gen_random_uuid(),
  url text not null check (url ~ '^https://'),
  secret text not null,
  events text[] not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists public.webhook_deliveries (
  id bigserial primary key,
  webhook_id uuid not null references public.webhooks(id) on delete cascade,
  event text not null,
  payload jsonb not null,
  status text not null default 'pending' check (status in ('pending','sent','failed')),
  attempts int not null default 0,
  next_try timestamptz not null default now(),
  response_code int,
  last_error text,
  created_at timestamptz not null default now()
);
create index if not exists webhook_deliveries_due on public.webhook_deliveries(status, next_try);
alter table public.webhooks enable row level security;
alter table public.webhook_deliveries enable row level security;
drop policy if exists webhooks_admin on public.webhooks;
drop policy if exists webhook_deliveries_admin on public.webhook_deliveries;
create policy webhooks_admin on public.webhooks for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy webhook_deliveries_admin on public.webhook_deliveries for select to authenticated using (public.is_admin());

create or replace function public.create_webhook(p_url text, p_events text[]) returns text
  language plpgsql security definer set search_path = public, extensions as
$$
declare sec text;
begin
  if not public.is_admin() then raise exception 'Only an administrator can create webhooks'; end if;
  if p_url !~ '^https://' then raise exception 'The webhook address must start with https://'; end if;
  if p_events is null or cardinality(p_events) = 0 then raise exception 'Choose at least one event, for example sales.created or *'; end if;
  sec := 'whsec_' || encode(gen_random_bytes(24), 'hex');
  insert into public.webhooks(url, secret, events) values (p_url, sec, p_events);
  return sec;
end $$;
revoke all on function public.create_webhook(text, text[]) from public, anon;
grant execute on function public.create_webhook(text, text[]) to authenticated;

create or replace function public.enqueue_webhooks() returns trigger
  language plpgsql security definer set search_path = public as
$$
declare ev text;
begin
  if new.coll in ('employees','attend','leaves','payruns','users','_settings','sessions','audit') then return new; end if;
  if tg_op = 'UPDATE' and new.data is not distinct from old.data then return new; end if;   -- nothing changed: no event
  ev := new.coll || case tg_op when 'INSERT' then '.created' else '.updated' end;
  insert into public.webhook_deliveries(webhook_id, event, payload)
    select w.id, ev, jsonb_build_object('event', ev, 'collection', new.coll, 'id', new.id, 'data', new.data, 'at', now())
    from public.webhooks w
    where w.active and (ev = any(w.events) or (new.coll || '.*') = any(w.events) or '*' = any(w.events));
  return new;
end $$;
drop trigger if exists records_webhooks on public.records;
create trigger records_webhooks after insert or update on public.records
  for each row execute function public.enqueue_webhooks();

-- Dispatcher helpers: callable only with the service role (the dispatcher function), not by signed-in users
create or replace function public.claim_webhook_deliveries(n int default 20)
  returns table(id bigint, url text, secret text, event text, payload jsonb, attempts int)
  language plpgsql security definer set search_path = public as
$$
begin
  return query
  with c as (
    select d.id from public.webhook_deliveries d join public.webhooks w on w.id = d.webhook_id
    where d.status = 'pending' and d.next_try <= now() and w.active
    order by d.next_try limit n for update of d skip locked
  ), u as (
    update public.webhook_deliveries d set attempts = d.attempts + 1, next_try = now() + interval '5 minutes'
    from c where d.id = c.id returning d.id, d.webhook_id, d.event, d.payload, d.attempts
  )
  select u.id, w.url, w.secret, u.event, u.payload, u.attempts from u join public.webhooks w on w.id = u.webhook_id;
end $$;
create or replace function public.finish_webhook_delivery(p_id bigint, p_ok boolean, p_code int, p_err text) returns void
  language plpgsql security definer set search_path = public as
$$
begin
  update public.webhook_deliveries set
    status = case when p_ok then 'sent' when attempts >= 6 then 'failed' else 'pending' end,
    response_code = p_code, last_error = left(p_err, 300),
    next_try = case when p_ok or attempts >= 6 then next_try else now() + (power(2, attempts) || ' minutes')::interval end
  where id = p_id;
end $$;
revoke all on function public.claim_webhook_deliveries(int), public.finish_webhook_delivery(bigint, boolean, int, text) from public, anon, authenticated;

-- 4. AI agent: run log and a compact facts function (the agent never sees raw tables, only these facts)
create table if not exists public.ai_runs (
  id bigserial primary key,
  agent text not null,
  created_at timestamptz not null default now(),
  facts jsonb,
  proposals jsonb,
  created_tasks int not null default 0,
  model text,
  status text not null default 'ok',
  error text
);
alter table public.ai_runs enable row level security;
drop policy if exists ai_runs_admin on public.ai_runs;
create policy ai_runs_admin on public.ai_runs for select to authenticated using (public.is_admin());

create or replace function public.ai_facts_inventory() returns jsonb
  language sql stable security definer set search_path = public as
$$
  with stock as (select data ->> 'p' as p, sum((data ->> 'q')::numeric) as q from public.records where coll = 'moves' group by 1),
       prod as (select id, data ->> 'name' as name, data ->> 'sku' as sku, coalesce(nullif(data ->> 'reorder','')::numeric, 0) as reorder from public.records where coll = 'products'),
       low as (select prod.sku, prod.name, coalesce(stock.q, 0) as on_hand, prod.reorder as reorder_level
               from prod left join stock on stock.p = prod.id where prod.reorder > 0 and coalesce(stock.q, 0) <= prod.reorder
               order by coalesce(stock.q, 0) - prod.reorder limit 40)
  select jsonb_build_object('low_stock', coalesce((select jsonb_agg(to_jsonb(low)) from low), '[]'::jsonb))
$$;
revoke all on function public.ai_facts_inventory() from public, anon, authenticated;
