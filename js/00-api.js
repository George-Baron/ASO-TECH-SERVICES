/* ============ server connection: the one API client every server-backed screen uses ============
   Base address comes from config.js (server, or wms: the same Render server). The sign-in token comes from the live Supabase session and is never stored by this file.
   The server derives user, role, company and branch from that token; nothing sent from here is trusted for identity. */
const API=(()=>{
 const cfg=()=>window.ASO_CONFIG||{},base=()=>String(cfg().server||cfg().wms||'').replace(/\/$/,'');
 const rid=()=>(window.crypto&&crypto.randomUUID?crypto.randomUUID():'r'+Date.now().toString(36)+Math.random().toString(36).slice(2,10));
 const sleep=ms=>new Promise(r=>setTimeout(r,ms));
 let tokenFn=null,expired=false;
 const A={
  version:'erp/v1',timeoutMs:20000,
  configured:()=>!!base(),
  get expired(){return expired},
  setTokenProvider(f){tokenFn=f},
  async token(refresh){
   if(tokenFn)return tokenFn(refresh);
   const c=(typeof SB!=='undefined'&&SB&&SB.auth)?SB.auth:null;if(!c)return '';
   if(refresh){const r=await c.refreshSession();return r&&r.data&&r.data.session?r.data.session.access_token:''}
   const s=await c.getSession();return s&&s.data&&s.data.session?s.data.session.access_token:''},
  /* request(method, path, body, opts): opts.idempotencyKey, opts.timeoutMs, opts.raw. GET is retried on network errors and 502/503/504; changes are never retried automatically. */
  async request(method,path,body,opts={}){
   if(!base())throw A.err('NOT_CONFIGURED','The server address is not set in config.js',0,'');
   const rq=opts.requestId||rid(),tries=method==='GET'?3:1;let lastErr=null,refreshed=false;
   for(let i=0;i<tries;i++){
    const ctl=new AbortController(),to=setTimeout(()=>ctl.abort(),opts.timeoutMs||A.timeoutMs);
    try{
     const tk=await A.token(false);
     const h={'x-request-id':rq,'x-source':'web'};if(tk)h.authorization='Bearer '+tk;if(body!==undefined)h['content-type']='application/json';if(opts.idempotencyKey)h['idempotency-key']=opts.idempotencyKey;
     if(opts.branch)h['x-branch']=opts.branch;
     const r=await fetch(base()+'/'+A.version+path,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body),signal:ctl.signal});
     clearTimeout(to);
     if(r.status===401&&!refreshed){refreshed=true;let nt='';try{nt=await A.token(true)}catch(e){}if(nt){i--;continue}expired=true;throw A.err('SESSION_EXPIRED','Your session has ended. Please sign in again.',401,rq)}
     if([502,503,504].includes(r.status)&&i<tries-1){await sleep(400*(i+1));continue}
     if(opts.raw&&r.ok)return r;
     let j=null;try{j=await r.json()}catch(e){}
     if(!r.ok)throw A.err((j&&j.code)||'HTTP_'+r.status,(j&&j.error)||'The server refused the request ('+r.status+')',r.status,(j&&j.request_id)||r.headers.get('x-request-id')||rq,r.headers.get('retry-after'));
     expired=false;return j;
    }catch(e){clearTimeout(to);
     if(e&&e.api)throw e;
     lastErr=e&&e.name==='AbortError'?A.err('TIMEOUT','The server took too long to answer',0,rq):A.err('NETWORK','Cannot reach the server. Check the internet connection.',0,rq);
     if(i<tries-1){await sleep(400*(i+1));continue}}
   }
   throw lastErr||A.err('NETWORK','Cannot reach the server',0,rq)},
  err(code,message,status,requestId,retryAfter){const e=new Error(message);e.api=true;e.code=code;e.status=status;e.requestId=requestId||'';if(retryAfter)e.retryAfter=+retryAfter;return e},
  get:(p,o)=>A.request('GET',p,undefined,o),
  post:(p,b,o)=>A.request('POST',p,b===undefined?{}:b,o),
  me:()=>A.get('/me'),
  health:()=>A.get('/health'),
  nextNumber:(key,o={},idem)=>A.post('/numbering/next',Object.assign({key},o),{idempotencyKey:idem||('num-'+rid())}),
  audit:(q={})=>A.get('/audit?'+new URLSearchParams(q).toString()),
  approvals:(q={})=>A.get('/approvals?'+new URLSearchParams(q).toString()),
  approval:id=>A.get('/approvals/'+id),
  approvalSubmit:b=>A.post('/approvals',b),
  approvalDecide:(id,decision,comment)=>A.post('/approvals/'+id+'/decide',{decision,comment}),
  approvalCancel:(id,comment)=>A.post('/approvals/'+id+'/cancel',{comment}),
  approvalResubmit:(id,b={})=>A.post('/approvals/'+id+'/resubmit',b),
  approvalCheck:(module,entity,record)=>A.get('/approvals/check?'+new URLSearchParams({module,entity,record}).toString()),
  notifications:(q={})=>A.get('/notifications?'+new URLSearchParams(q).toString()),
  notifCount:()=>A.get('/notifications/count'),
  notifRead:b=>A.post('/notifications/read',b)
 };
 return A})();
/* Settings panel: lets an administrator see that the app reaches the server, and which identity the server sees */
const srvPanel=()=>`<div class="pn"><h3>Server connection</h3><p class="mu">Business rules, permissions and the audit log run on the server. This checks that this device can reach it and shows who the server believes you are.</p>
 <p class="mu">Server address: <b>${API.configured()?esc((window.ASO_CONFIG.server||window.ASO_CONFIG.wms||'')):'not set in config.js'}</b></p>
 <div class="tb"><button class="b2" id="srv_chk" onclick="srvCheck()"${API.configured()?'':' disabled'}>Check server connection</button></div><div id="srv_out" class="mu" role="status" style="margin-top:8px"></div></div>`;
async function srvCheck(){const o=document.getElementById('srv_out');if(!o)return;o.textContent='Checking…';
 try{const t0=Date.now(),h=await API.health(),m=await API.me();
  o.innerHTML='Connected ('+(Date.now()-t0)+' ms). The server sees you as <b>'+esc(m.user.name||'')+'</b>, role <b>'+esc(m.user.role)+'</b>, branch <b>'+esc(m.user.branch)+'</b>, company <b>'+esc(m.company.name||m.user.company)+'</b>. Request '+esc(m.request_id)+'.'}
 catch(e){o.innerHTML='<span style="color:var(--red,#b42318)">Not connected: '+esc(e.message)+(e.requestId?' (request '+esc(e.requestId)+')':'')+'</span>'}}
