-- Rolls back WMS migration 007. Moves already made stay in the ledger; open tasks and rules are dropped.
-- It also restores the 005/003 versions of wms_free, wms_reserve_inner and wms_putaway: re-run those function definitions (supabase_wms_003_inbound.sql, supabase_wms_005_picking.sql) afterwards.
drop function if exists public.wms_repl_cancel(text,text,text,text);
drop function if exists public.wms_repl_confirm(text,text,text,text,text,text,text,numeric);
drop function if exists public.wms_repl_generate(text,text,text);
drop function if exists public.wms_repl_rule_save(text,text,text,text,text,text,numeric,numeric,boolean);
drop function if exists public.wms_xdock_apply(text,text,text,text,text,text);
drop function if exists public.wms_xdock_plan(text);
drop table if exists public.wms_repl_task, public.wms_repl_rule;
delete from public.wms_schema_version where version = 7;
