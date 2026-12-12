set -e
P="psql -h /tmp -p 5444 -U pgt -v ON_ERROR_STOP=1 -q -X"
$P postgres -c "drop database if exists asot" -c "create database asot"
P="$P -d asot"
$P <<'SQL'
do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
create schema auth; create schema extensions; create extension pgcrypto with schema extensions;
create table auth.users(id uuid primary key, encrypted_password text, updated_at timestamptz);
create table auth.sessions(id serial, user_id uuid);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
grant usage on schema auth, public to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;
SQL
$P -f /home/claude/work/supabase_setup.sql
$P -f /home/claude/work/supabase_batch3.sql
$P -f /home/claude/work/supabase_batch3.sql
$P -f /home/claude/work/supabase_phase3.sql
$P -f /home/claude/work/supabase_phase3.sql   # idempotent
$P <<'SQL'
grant select,insert,update,delete on public.records, public.profiles, public.api_keys, public.webhooks, public.webhook_deliveries, public.ai_runs to authenticated;
insert into auth.users values ('00000000-0000-0000-0000-000000000001','x',now()),('00000000-0000-0000-0000-000000000002','x',now()),('00000000-0000-0000-0000-000000000003','x',now()),('00000000-0000-0000-0000-000000000004','x',now()),('00000000-0000-0000-0000-000000000005','x',now());
insert into auth.sessions(user_id) values ('00000000-0000-0000-0000-000000000002');
insert into public.profiles(id,username,name,role,branch_id) values
 ('00000000-0000-0000-0000-000000000001','boss','Boss','admin','ALL'),
 ('00000000-0000-0000-0000-000000000002','cash','Cashier','sales','ALL'),
 ('00000000-0000-0000-0000-000000000003','stock','Store','warehouse','B1'),
 ('00000000-0000-0000-0000-000000000004','acct','Acct','accounts','ALL'),
 ('00000000-0000-0000-0000-000000000005','mgr','Mgr','manager','ALL');
SQL
t(){ # name, sub, sql, expect(ok|fail)
 out=$(psql -h /tmp -p 5444 -U pgt -d asot -X -q -t -v ON_ERROR_STOP=1 -c "set role authenticated; set request.jwt.claim.sub='$2'; $3" 2>&1) && r=ok || r=fail
 if [ "$r" = "$4" ]; then echo "PASS $1"; else echo "FAIL $1 -> $r :: $out"; fi; }
A=00000000-0000-0000-0000-000000000001; C=00000000-0000-0000-0000-000000000002; W=00000000-0000-0000-0000-000000000003; X=00000000-0000-0000-0000-000000000004

M=00000000-0000-0000-0000-000000000005
q(){ psql -h /tmp -p 5444 -U pgt -d asot -X -q -t -A -c "$1"; }
chk(){ if [ "$2" = "$3" ]; then echo "PASS $1"; else echo "FAIL $1 -> got '$2' want '$3'"; fi; }
t "admin writes employees" $A "insert into records(coll,id,data,u) values('employees','e1','{\"name\":\"Ada\",\"salary\":1}',1),('payruns','py1','{\"month\":\"2026-11\"}',1)" ok
t "manager can write employees" $M "insert into records(coll,id,data,u) values('employees','e2','{\"name\":\"Bo\"}',1)" ok
t "cashier cannot write employees" $C "insert into records(coll,id,data,u) values('employees','e3','{}',1)" fail
t "warehouse cannot write payruns" $W "insert into records(coll,id,data,u) values('payruns','py2','{\"branchId\":\"B1\"}',1)" fail
t "accounts cannot write attend" $X "insert into records(coll,id,data,u) values('attend','a1','{}',1)" fail
t "cashier reads zero HR rows" $C "select 1/(case when (select count(*) from records where coll in ('employees','payruns','attend','leaves'))=0 then 1 else 0 end)" ok
t "warehouse reads zero HR rows" $W "select 1/(case when (select count(*) from records where coll='employees')=0 then 1 else 0 end)" ok
t "accounts reads zero HR rows" $X "select 1/(case when (select count(*) from records where coll='payruns')=0 then 1 else 0 end)" ok
t "manager reads HR rows" $M "select 1/(case when (select count(*) from records where coll='employees')=2 then 1 else 0 end)" ok
t "cashier cannot edit HR by update" $C "update records set data='{}',u=99 where coll='employees'" ok
chk "cashier update touched nothing" "$(q "select count(*) from records where coll='employees' and u=99")" 0
t "sales cannot write boms" $C "insert into records(coll,id,data,u) values('boms','b1','{}',1)" fail
t "sales cannot write mos" $C "insert into records(coll,id,data,u) values('mos','m1','{}',1)" fail
t "sales can write leads and comms" $C "insert into records(coll,id,data,u) values('leads','l1','{}',1),('comms','c1','{}',1)" ok
t "warehouse can write boms mos qcs ncrs" $W "insert into records(coll,id,data,u) values('boms','b2','{\"branchId\":\"B1\"}',1),('mos','m2','{\"branchId\":\"B1\"}',1),('qcs','q2','{\"branchId\":\"B1\"}',1),('ncrs','n2','{\"branchId\":\"B1\"}',1)" ok
t "warehouse cannot write leads" $W "insert into records(coll,id,data,u) values('leads','l2','{\"branchId\":\"B1\"}',1)" fail
t "accounts cannot write boms" $X "insert into records(coll,id,data,u) values('boms','b3','{}',1)" fail
t "manager can write boms" $M "insert into records(coll,id,data,u) values('boms','b4','{}',1)" ok
t "manager cannot write companies (admin only)" $M "insert into records(coll,id,data,u) values('companies','c1','{}',1)" fail
t "admin writes companies" $A "insert into records(coll,id,data,u) values('companies','c1','{\"name\":\"X\"}',1)" ok
t "old rules still hold: cashier cannot write po" $C "insert into records(coll,id,data,u) values('po','o9','{}',1)" fail
t "warehouse writes wtasks" $W "insert into records(coll,id,data,u) values('wtasks','wt1','{\"branchId\":\"B1\"}',1)" ok
t "sales cannot write wtasks" $C "insert into records(coll,id,data,u) values('wtasks','wt2','{}',1)" fail
t "accounts cannot write projects" $X "insert into records(coll,id,data,u) values('projects','pj1','{}',1)" fail
t "manager writes projects" $M "insert into records(coll,id,data,u) values('projects','pj2','{}',1)" ok
t "sales can log project time" $C "insert into records(coll,id,data,u) values('ptime','pt1','{\"branchId\":\"B1\"}',1)" ok
t "warehouse cannot log project time" $W "insert into records(coll,id,data,u) values('ptime','pt2','{}',1)" fail
t "anyone can save a view and register a device" $C "insert into records(coll,id,data,u) values('saved','sv1','{}',1),('devices','dv1','{\"branchId\":\"B1\"}',1)" ok
# api keys
KEY=$(psql -h /tmp -p 5444 -U pgt -d asot -X -q -t -A -c "set role authenticated; set request.jwt.claim.sub='$A'; select create_api_key('erp sync', array['sales','products'], true)")
chk "api key format" "$(echo $KEY | grep -cE '^asot_[0-9a-f]{48}$')" 1
chk "only hash stored" "$(q "select count(*) from api_keys where key_hash=encode(extensions.digest('$KEY','sha256'),'hex') and key_hash <> '$KEY'")" 1
t "cashier cannot create api key" $C "select create_api_key('x', array['sales'], false)" fail
t "HR collection key refused" $A "select create_api_key('x', array['employees'], false)" fail
t "write key on journals refused" $A "select create_api_key('x', array['journals'], true)" fail
t "read-only journals key ok" $A "select create_api_key('ro', array['journals'], false)" ok
t "cashier cannot read api_keys" $C "select 1/(case when (select count(*) from api_keys)=0 then 1 else 0 end)" ok
# webhooks
t "http webhook refused" $A "select create_webhook('http://x.test/h', array['*'])" fail
t "no events refused" $A "select create_webhook('https://x.test/h', array[]::text[])" fail
t "cashier cannot create webhook" $C "select create_webhook('https://x.test/h', array['*'])" fail
SEC=$(psql -h /tmp -p 5444 -U pgt -d asot -X -q -t -A -c "set role authenticated; set request.jwt.claim.sub='$A'; select create_webhook('https://x.test/sales', array['sales.created','sales.updated'])")
chk "webhook secret format" "$(echo $SEC | grep -cE '^whsec_[0-9a-f]{48}$')" 1
q "insert into webhooks(url,secret,events) values ('https://x.test/other', 's2', array['products.*'])" >/dev/null
q "delete from webhook_deliveries" >/dev/null
t "cashier creates a sale" $C "insert into records(coll,id,data,u) values('sales','sw1','{\"total\":9}',1)" ok
chk "sales.created queued once" "$(q "select count(*) from webhook_deliveries where event='sales.created'")" 1
t "sale updated" $C "update records set data='{\"total\":10}',u=2 where coll='sales' and id='sw1'" ok
chk "sales.updated queued" "$(q "select count(*) from webhook_deliveries where event='sales.updated'")" 1
t "identical resend queues nothing" $C "update records set data='{\"total\":10}',u=3 where coll='sales' and id='sw1'" ok
chk "still one updated event" "$(q "select count(*) from webhook_deliveries where event='sales.updated'")" 1
t "stale write queues nothing" $C "update records set data='{\"total\":1}',u=1 where coll='sales' and id='sw1'" ok
chk "still one updated event after stale" "$(q "select count(*) from webhook_deliveries where event='sales.updated'")" 1
t "product event goes to the products hook" $A "insert into records(coll,id,data,u) values('products','pw1','{\"name\":\"n\"}',1)" ok
chk "products hook got it" "$(q "select count(*) from webhook_deliveries d join webhooks w on w.id=d.webhook_id where w.url like '%other' and d.event='products.created'")" 1
chk "sales hook did not get product event" "$(q "select count(*) from webhook_deliveries d join webhooks w on w.id=d.webhook_id where w.url like '%sales' and d.event like 'products%'")" 0
t "HR write queues nothing" $M "insert into records(coll,id,data,u) values('employees','e9','{\"name\":\"Z\"}',1)" ok
chk "no HR events" "$(q "select count(*) from webhook_deliveries where event like 'employees%'")" 0
chk "payload carries the data" "$(q "select payload->'data'->>'total' from webhook_deliveries where event='sales.created'")" 9
# dispatcher
t "signed-in user cannot claim" $A "select * from claim_webhook_deliveries(5)" fail
t "signed-in user cannot finish" $A "select finish_webhook_delivery(1,true,200,'')" fail
chk "claim returns due rows" "$(q "select count(*) from claim_webhook_deliveries(10)")" 3
chk "claimed rows are leased (second claim empty)" "$(q "select count(*) from claim_webhook_deliveries(10)")" 0
ID=$(q "select id from webhook_deliveries where event='sales.created'")
q "select finish_webhook_delivery($ID,true,200,'')" >/dev/null
chk "success marks sent" "$(q "select status from webhook_deliveries where id=$ID")" sent
ID2=$(q "select id from webhook_deliveries where event='sales.updated'")
q "select finish_webhook_delivery($ID2,false,500,'HTTP 500')" >/dev/null
chk "failure retries later" "$(q "select status||':'||(next_try>now()+interval '1 minute')::text from webhook_deliveries where id=$ID2")" "pending:true"
q "update webhook_deliveries set attempts=6 where id=$ID2" >/dev/null
q "select finish_webhook_delivery($ID2,false,500,'HTTP 500')" >/dev/null
chk "six failures stop retrying" "$(q "select status from webhook_deliveries where id=$ID2")" failed
q "update webhooks set active=false" >/dev/null
q "update webhook_deliveries set status='pending',next_try=now()-interval '1 minute'" >/dev/null
chk "inactive hooks are not claimed" "$(q "select count(*) from claim_webhook_deliveries(10)")" 0
# ai facts
q "insert into records(coll,id,data,u) values ('products','a1','{\"name\":\"Oil\",\"sku\":\"OIL\",\"reorder\":10}',1),('products','a2','{\"name\":\"Rice\",\"sku\":\"RICE\",\"reorder\":5}',1),('products','a3','{\"name\":\"NoLevel\",\"sku\":\"NL\"}',1),
 ('moves','am1','{\"p\":\"a1\",\"q\":4}',1),('moves','am2','{\"p\":\"a1\",\"q\":-1}',1),('moves','am3','{\"p\":\"a2\",\"q\":50}',1)" >/dev/null
chk "facts list only low stock" "$(q "select string_agg(e->>'sku'||':'||(e->>'on_hand'),',') from jsonb_array_elements(ai_facts_inventory()->'low_stock') e")" "OIL:3"
t "user cannot call facts" $A "select ai_facts_inventory()" fail
t "ai_runs is admin read only" $C "select 1/(case when (select count(*) from ai_runs)=0 then 1 else 0 end)" ok
