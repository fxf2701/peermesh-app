const test=require('node:test');
const assert=require('node:assert/strict');
const {Readable}=require('node:stream');
const {randomUUID}=require('node:crypto');
const path=require('node:path');
const {createAdminAdmissionHttp}=require('../src/admin_admission_http');
const {fixture,PASS}=require('./operator-portal-test-fixture');
const ROOT='/admin/api/admission-policy';
const REG='/operator/api/registrations';
const body=(mode='closed',expected_revision=1,reason='maintenance')=>({mode,expected_revision,reason});

test('admission route rejects unsafe ingress, cookies, CSRF, method, payload and expired session before mutation',async()=>{
  const config={enabled:true,mode:'proxy',origin:'https://registry.example.test',host:'registry.example.test',proxies:new Set(['127.0.0.1'])};
  let calls=0, live=true, rate=true, sessionReads=0, expireOnRead=false;
  const adminAuth={sessionForRequest:req=>{sessionReads++;return live&&!(expireOnRead&&sessionReads>1)&&req.headers.cookie==='registry_admin_session=fixture'?{username:'admin',sessionId:'fixture'}:null;},verifyCsrf:req=>req.headers['x-csrf-token']==='csrf'};
  const registrations={getPolicy:()=>({mode:'open',revision:1}),updatePolicy:args=>{calls++;assert.equal(args.actor,'admin');return {ok:true,policy:{mode:args.mode,revision:2}};}};
  const handle=createAdminAdmissionHttp({config,adminAuth,registrations,limits:{consume:()=>rate?{ok:true}:{ok:false,retryAfter:17}}});
  async function call({url=ROOT,method='POST',data=body(),headers={},peer='127.0.0.1',raw,normalizedPath}={}) {
    sessionReads=0;
    const h={host:config.host,origin:config.origin,'x-forwarded-proto':'https','x-forwarded-for':'192.0.2.1','x-admin-request':'1','x-csrf-token':'csrf',cookie:'registry_admin_session=fixture','content-type':'application/json',...headers};
    for(const k of Object.keys(h)) if(h[k]===undefined)delete h[k];
    const req=Readable.from(method==='GET'?[]:[Buffer.from(raw===undefined?JSON.stringify(data):raw)]);
    Object.assign(req,{method,url,headers:h,rawHeaders:Object.entries(h).flat(),socket:{remoteAddress:peer}});
    const res={headers:{},setHeader(k,v){this.headers[k.toLowerCase()]=v;},end(v){this.body=JSON.parse(v);}};
    assert.equal(await handle(req,res,normalizedPath||new URL(url,'http://localhost').pathname),true);
    assert.equal(res.headers['cache-control'],'no-store');return res;
  }
  config.enabled=false;assert.equal((await call()).statusCode,404);config.enabled=true;
  assert.equal((await call({url:ROOT+'?a=b'})).statusCode,404);
  assert.equal((await call({url:'/registry'+ROOT,normalizedPath:ROOT})).statusCode,404);
  assert.equal((await call({url:ROOT+'/extra'})).statusCode,404);
  assert.equal((await call({method:'PATCH'})).statusCode,405);
  for(const opts of [{peer:'192.0.2.2'},{headers:{host:'wrong.test'}},{headers:{'x-forwarded-proto':'http'}},{headers:{'x-forwarded-for':'192.0.2.1, 192.0.2.2'}},{headers:{origin:'https://wrong.test'}},{headers:{origin:undefined}},{headers:{'x-admin-request':undefined}},{headers:{'sec-fetch-site':'cross-site'}}]) assert.equal((await call(opts)).statusCode,403);
  for(const cookie of ['', 'registry_operator_session=fixture','registry_admin_session=fixture; registry_admin_session=fixture']) assert.equal((await call({headers:{cookie}})).statusCode,401);
  assert.equal((await call({headers:{'x-csrf-token':'bad'}})).statusCode,403);
  assert.equal((await call({headers:{'content-type':'text/plain'}})).statusCode,415);
  assert.equal((await call({data:{...body(),reason:'x'.repeat(5000)}})).statusCode,413);
  assert.equal((await call({raw:'{'})).statusCode,400);
  for(const data of [null,[],body('bad'),body('closed',0),body('closed',1,'arbitrary secret'),{...body(),actor:'fake'}]) assert.equal((await call({data})).statusCode,400);
  expireOnRead=true;assert.equal((await call()).statusCode,401);expireOnRead=false;
  rate=false;const limited=await call();assert.equal(limited.statusCode,429);assert.equal(limited.headers['retry-after'],'17');rate=true;
  assert.equal(calls,0);assert.equal((await call({method:'GET'})).body.data.mode,'open');
  assert.equal((await call()).body.data.mode,'closed');assert.equal(calls,1);
});

test('real Registry admin admission API, separate roles, mode enforcement, atomic audit, conflict and restart', {timeout:60000},async()=>fixture(async({base,dir,start})=>{
  const {openDatabase}=require('../src/db');
  async function call(route,{data,session,headers={},method=data===undefined?'GET':'POST'}={}) {
    const r=await fetch(base+route,{method,headers:{origin:base,'X-Admin-Request':'1','X-Operator-Request':'1',...(data!==undefined?{'Content-Type':'application/json'}:{}),...(session?{cookie:session.cookie,'X-CSRF-Token':session.csrf}:{}),...headers},...(data!==undefined?{body:JSON.stringify(data)}:{}),signal:AbortSignal.timeout(5000)});
    return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0],cache:r.headers.get('cache-control')};
  }
  const expect=(r,status,code)=>{assert.equal(r.status,status,JSON.stringify(r.data));if(code)assert.equal(r.data.error.code,code);return r;};
  async function loginAdmin(){const r=expect(await call('/admin/api/auth/login',{data:{username:'admin',password:'admin1234'}}),200);return {cookie:r.cookie,csrf:r.data.data.csrf_token};}
  await start(false);const legacy=await loginAdmin();expect(await call(ROOT,{session:legacy}),404,'not_found');
  expect(await call('/admin/api/policy',{session:legacy}),200);
  await start(true);let admin=await loginAdmin();expect(await call(ROOT),401,'unauthorized');
  expect(await call('/operator/api/auth/register',{data:{username:'admission.operator',password:PASS}}),201);
  const login=expect(await call('/operator/api/auth/login',{data:{username:'admission.operator',password:PASS}}),200);
  const op={cookie:login.cookie,csrf:login.data.csrf_token};
  expect(await call(ROOT,{session:op}),401,'unauthorized');expect(await call(ROOT,{session:op,data:body()}),401,'unauthorized');
  expect(await call(REG,{session:admin}),401,'authentication_required');
  const initial=expect(await call(ROOT,{session:admin}),200);assert.equal(initial.cache,'no-store');assert.equal(initial.data.data.mode,'open');assert.equal(initial.data.data.revision,1);
  expect(await call(ROOT,{session:admin,data:body(),headers:{'X-CSRF-Token':'bad'}}),403,'csrf_invalid');
  expect(await call(ROOT,{session:admin,data:body('closed',1,'do-not-log-this-secret')}),400,'invalid_policy');
  const outcomes=await Promise.all([call(ROOT,{session:admin,data:body()}),call(ROOT,{session:admin,data:body()})]);
  assert.deepEqual(outcomes.map(r=>r.status).sort(),[200,409]);
  assert.equal(expect(await call(ROOT,{session:admin,data:body('closed',2)}),200).data.data.revision,2);
  const request=()=>({client_request_id:randomUUID(),endpoint_profile:'public_ip_https',public_port:443});
  expect(await call(REG,{session:op,data:request()}),409,'admission_closed');
  assert.equal(expect(await call(REG,{session:op}),200).data.admission_mode,'closed');
  expect(await call(ROOT,{session:admin,data:body('approval_required',2,'policy_review')}),200);
  const reg=expect(await call(REG,{session:op,data:request()}),201).data.registration;
  expect(await call(ROOT,{session:admin,data:body('closed',3,'capacity')}),200);
  expect(await call(REG+'/'+reg.id+'/cancel',{session:op,data:{}}),200);
  await start(true);expect(await call(ROOT,{session:admin}),401,'unauthorized');admin=await loginAdmin();
  const current=expect(await call(ROOT,{session:admin}),200).data.data;assert.equal(current.mode,'closed');assert.equal(current.revision,4);
  expect(await call(ROOT,{session:admin,data:body('open',4,'reopen_admission')}),200);
  expect(await call(REG,{session:op,data:request()}),201);
  const db=openDatabase(path.join(dir,'registry.sqlite'));
  try {
    const audit=db.prepare("SELECT actor,reason FROM registry_audit WHERE action='relay_admission_policy_changed' ORDER BY rowid").all();
    assert.equal(audit.length,4);assert.ok(audit.every(a=>a.actor==='admin:admin'));
    assert.deepEqual(audit.map(a=>a.reason),['open -> closed; reason=maintenance','closed -> approval_required; reason=policy_review','approval_required -> closed; reason=capacity','closed -> open; reason=reopen_admission']);
    assert.equal(db.prepare('SELECT count(*) AS n FROM relays').get().n,0);
    assert.ok(!JSON.stringify(db.prepare('SELECT * FROM registry_audit').all()).includes('do-not-log-this-secret'));
  } finally{db.close();}
}));

test('Admission page feature gate, canonical ingress, Admin-only page and CSP', {timeout:30000}, async()=>fixture(async({base,start})=>{
  const get=(route,opts={})=>fetch(base+route,{redirect:'manual',...opts});
  await start(false);
  for(const route of ['/admin/admission','/admin/admission-script.js']) assert.equal((await get(route)).status,404);
  await start(true);
  const unauth=await get('/admin/admission');assert.equal(unauth.status,303);assert.equal(unauth.headers.get('location'),'/admin');
  const login=await get('/admin/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:'admin1234'})});
  assert.equal(login.status,200);const cookie=login.headers.get('set-cookie').split(';')[0];
  for(const route of ['/admin/admission','/admin/admission-script.js']){
    const r=await get(route,{headers:{cookie}});assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');assert.match(r.headers.get('content-security-policy'),/frame-ancestors 'none'/);assert.equal(r.headers.get('x-content-type-options'),'nosniff');
    const body=await r.text();assert.ok(!body.includes(cookie));
    if(route==='/admin/admission') {assert.match(body,/id="admission-fields"[^>]*disabled/);assert.match(body,/id="admission-save" disabled/);assert.match(body,/src="\/admin\/admission-script.js"/);}
  }
  assert.equal((await get('/admin/admission?x=1',{headers:{cookie}})).status,404);
  assert.equal((await get('/admin/admission',{method:'POST',headers:{cookie}})).status,405);
  assert.equal((await get('/admin/admission',{headers:{cookie:'registry_operator_session=fake'}})).status,303);
  assert.equal((await get('/admin/admission',{headers:{cookie:`${cookie}; ${cookie}`}})).status,303);
  const badHost=await new Promise((resolve,reject)=>require('node:http').get(base+'/admin/admission',{headers:{host:'wrong.example',cookie}},r=>{r.resume();resolve(r.statusCode);}).on('error',reject));assert.equal(badHost,403);
  assert.match(await (await get('/admin')).text(),/id="admission-link-panel" class="panel hidden"/);
}));

test('Development Admin credential hash is protected, durable and replaceable without plaintext persistence',()=>{
  const fs=require('node:fs'),os=require('node:os'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'pm-dev-admin-'));
  const {read,set}=require('./dev-admin-credential');const {createRegistryAdminAuth}=require('../src/admin_auth');
  const file=path.join(dir,'preview-admin.scrypt');const a='Local-Dev-only-A!',b='Local-Dev-only-B!';
  const auth=()=>createRegistryAdminAuth({adminUsername:'preview-admin',adminPasswordHash:read(file),adminSessionTtlSeconds:60});
  try {
    assert.notEqual(read(file),read(file));assert.equal(fs.existsSync(file),false);
    set(file,a);const before=read(file);assert.equal(fs.statSync(file).mode&0o777,0o600);assert.ok(!fs.readFileSync(file,'utf8').includes(a));
    assert.equal(read(file),before);assert.ok(auth().login('preview-admin',a));
    for(const invalid of ['short','a'.repeat(129),'a'.repeat(8)+'\n'])assert.throws(()=>set(file,invalid));assert.equal(read(file),before);
    set(file,b);assert.notEqual(read(file),before);assert.equal(auth().login('preview-admin',a),null);assert.ok(auth().login('preview-admin',b));
    assert.deepEqual(fs.readdirSync(dir),['preview-admin.scrypt']);
    fs.chmodSync(file,0o644);assert.throws(()=>read(file));fs.chmodSync(file,0o600);fs.writeFileSync(file,'broken');assert.throws(()=>read(file));
    fs.unlinkSync(file);fs.symlinkSync('/dev/null',file);assert.throws(()=>read(file));
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
