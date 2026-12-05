const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Readable } = require('node:stream');
const path = require('node:path');
const { createOperatorHttp } = require('../src/operator_http');
const { sessionDigest } = require('../src/operator_recovery');
const { fixture, PASS } = require('./operator-portal-test-fixture');
const ROOT='/operator/api/registrations';
const AUTH='/operator/api/auth/';
const input=(profile='public_ip_https')=>({client_request_id:randomUUID(),endpoint_profile:profile,public_port:443});

test('registration routing and error mapping reuse operator security boundary without invoking store on rejected requests',async()=>{
  const token='a'.repeat(64), csrf='test-csrf', origin='https://registry.example.test', id=randomUUID();
  const config={enabled:true,mode:'proxy',origin,host:'registry.example.test',secure:true,proxies:new Set(['127.0.0.1'])};
  let calls=[], result={ok:true,registration:{id},challenge:'test-only-challenge'};
  const store={create:args=>{calls.push(['create',args]);return result;},list:(...args)=>{calls.push(['list',...args]);return {ok:true,registrations:[],next_cursor:null,admission_mode:'open'};},detail:(...args)=>{calls.push(['detail',...args]);return result;},cancel:(...args)=>{calls.push(['cancel',...args]);return result;}};
  const auth={authenticate:t=>t===token?{operator_id:'fixture',username:'fixture'}:null,verifyCsrf:(t,c)=>t===token&&c===csrf};
  const limits={consume:()=>({ok:true})};
  const handle=createOperatorHttp({config,auth,limits,registrations:store});
  async function call(url,{method='GET',body,headers={}}={}) {
    const h={host:config.host,origin,'x-forwarded-proto':'https','x-forwarded-for':'192.0.2.1','x-operator-request':'1',cookie:'registry_operator_session='+token,'x-csrf-token':csrf,'content-type':'application/json',...headers};
    const req=Readable.from(body===undefined?[]:[Buffer.from(JSON.stringify(body))]);
    Object.assign(req,{method,url,headers:h,rawHeaders:Object.entries(h).flat(),socket:{remoteAddress:'127.0.0.1'}});
    const response={headers:{},setHeader(k,v){this.headers[k.toLowerCase()]=v;},end(v){this.body=JSON.parse(v);}};
    assert.equal(await handle(req,response,new URL(url,'http://localhost').pathname),true);
    assert.equal(response.headers['cache-control'],'no-store');
    return response;
  }
  config.enabled=false; assert.equal((await call(ROOT)).statusCode,404); config.enabled=true;
  assert.equal((await call(ROOT,{headers:{cookie:''}})).statusCode,401);
  assert.equal((await call(ROOT,{headers:{origin:'https://wrong.test'}})).statusCode,403);
  assert.equal((await call(ROOT,{headers:{'x-forwarded-for':'192.0.2.1, 192.0.2.2'}})).statusCode,403);
  assert.equal((await call(ROOT,{method:'POST',body:input(),headers:{'x-csrf-token':'bad'}})).statusCode,403);
  assert.equal((await call(ROOT,{method:'POST',body:input(),headers:{'x-operator-request':'0'}})).statusCode,403);
  assert.equal((await call(ROOT,{method:'POST',body:input(),headers:{'content-type':'text/plain'}})).statusCode,415);
  assert.equal((await call(ROOT,{method:'POST',body:{large:'x'.repeat(5000)}})).statusCode,413);
  assert.equal((await call(ROOT+'?cursor=a&cursor=b')).statusCode,400);
  assert.equal((await call(ROOT+'/bad')).statusCode,404);
  assert.equal((await call(ROOT+'/'+id,{method:'POST',body:{}})).statusCode,405);
  assert.equal((await call(ROOT+'/'+id+'/cancel',{method:'POST',body:{owner_id:'other'}})).statusCode,400);
  assert.equal(calls.length,0);
  const data=input(); const created=await call(ROOT,{method:'POST',body:data});
  assert.equal(created.statusCode,201); assert.equal(created.body.challenge,result.challenge);
  assert.deepEqual(calls.pop(),['create',{sessionDigest:sessionDigest(token),sourceIp:'192.0.2.1',body:data}]);
  const detail=await call(ROOT+'/'+id); assert.equal(detail.statusCode,200); assert.ok(!Object.hasOwn(detail.body,'challenge'));
  const list=await call(ROOT+'?cursor=abc'); assert.equal(list.statusCode,200); assert.deepEqual(calls.pop(),['list',sessionDigest(token),'abc']);
  for (const [code,status] of [['unauthenticated',401],['invalid_registration',400],['not_found',404],['registration_expired',410],['admission_closed',409],['request_replayed',409],['duplicate_registration',409],['pending_limit',429],['registration_capacity',503],['rate_limited',429]]) {
    result={ok:false,code,retryAfter:60}; const r=await call(ROOT,{method:'POST',body:data}); assert.equal(r.statusCode,status,code);
    assert.equal(r.body.error.code,code==='unauthenticated'?'authentication_required':code);
    assert.equal(r.headers['retry-after'],[429,503].includes(status)?'60':undefined);
    assert.ok(!Object.hasOwn(r.body,'challenge'));
  }
});

test('actual Registry registration HTTP lifecycle, ownership, policy, digest redaction and restart', {timeout:60000},async()=>fixture(async({base,dir,start})=>{
  const {openDatabase}=require('../src/db');
  const {createRelayRegistrationStore}=require('../src/relay_registration_store');
  const {challengeDigest}=require('../src/relay_registration_validation');
  async function call(route,{body,session,headers={},method=body===undefined?'GET':'POST'}={}) {
    const r=await fetch(base+route,{method,headers:{origin:base,'X-Operator-Request':'1',...(body!==undefined?{'Content-Type':'application/json'}:{}),...(session?{cookie:session.cookie,'X-CSRF-Token':session.csrf}:{}),...headers},...(body!==undefined?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(5000)});
    return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0],cache:r.headers.get('cache-control'),retry:r.headers.get('retry-after')};
  }
  const expect=(r,status,code)=>{assert.equal(r.status,status,JSON.stringify(r.data));if(code)assert.equal(r.data.error.code,code);return r;};
  async function account(username) {
    expect(await call(AUTH+'register',{body:{username,password:PASS}}),201);
    const l=expect(await call(AUTH+'login',{body:{username,password:PASS}}),200);
    return {cookie:l.cookie,csrf:l.data.csrf_token};
  }
  await start(false); expect(await call(ROOT),404,'not_found');
  await start(true); expect(await call(ROOT),401,'authentication_required');
  const a=await account('registration.a'), b=await account('registration.b');
  const data={...input('domain_https'),hostname:'Relay.Operator-Demo.net.'};
  expect(await call(ROOT,{body:data,session:a,headers:{'X-CSRF-Token':'wrong'}}),403,'csrf_invalid');
  expect(await call(ROOT,{body:{...data,operator_id:'fake'},session:a}),400,'invalid_registration');
  const created=expect(await call(ROOT,{body:data,session:a}),201);
  assert.equal(created.cache,'no-store'); assert.equal(created.data.registration.hostname,'relay.operator-demo.net');
  const {registration,challenge}=created.data, detail=ROOT+'/'+registration.id;
  assert.match(challenge,/^[A-Za-z0-9_-]{43}$/);
  expect(await call(ROOT,{body:data,session:a}),409,'request_replayed');
  const list=expect(await call(ROOT,{session:a}),200).data; assert.equal(list.registrations.length,1); assert.equal(list.admission_mode,'open');
  assert.equal(expect(await call(ROOT,{session:b}),200).data.registrations.length,0);
  expect(await call(detail,{session:b}),404,'not_found');
  expect(await call(detail+'/cancel',{body:{},session:b}),404,'not_found');
  expect(await call(ROOT+'?cursor=bad',{session:a}),400,'invalid_cursor');
  assert.equal(expect(await call(detail,{session:a}),200).data.registration.id,registration.id);
  let db=openDatabase(path.join(dir,'registry.sqlite'));
  try {
    const row=db.prepare('SELECT challenge_digest FROM relay_registrations WHERE registration_id=?').get(registration.id);
    assert.equal(row.challenge_digest,challengeDigest(challenge));
    assert.ok(!JSON.stringify([list,db.prepare('SELECT * FROM registry_audit').all()]).includes(challenge));
    assert.ok(!JSON.stringify(list).includes(row.challenge_digest));
    assert.equal(db.prepare('SELECT count(*) AS n FROM relays').get().n,0);
    assert.equal(createRelayRegistrationStore(db).updatePolicy({mode:'closed',expectedRevision:1,actor:'fixture-admin',reason:'maintenance'}).ok,true);
  } finally {db.close();}
  expect(await call(ROOT,{body:input(),session:a}),409,'admission_closed');
  await start(true);
  assert.equal(expect(await call(ROOT,{session:a}),200).data.admission_mode,'closed');
  const cancelled=expect(await call(detail+'/cancel',{body:{},session:a}),200).data;
  assert.equal(cancelled.registration.state,'cancelled');assert.ok(!Object.hasOwn(cancelled,'challenge'));
  expect(await call(detail+'/cancel',{body:{},session:a}),200);
  db=openDatabase(path.join(dir,'registry.sqlite'));
  try {assert.equal(db.prepare('SELECT challenge_digest FROM relay_registrations WHERE registration_id=?').get(registration.id).challenge_digest,null);}
  finally {db.close();}
  expect(await call(AUTH+'logout',{body:{},session:a}),200);
  expect(await call(ROOT,{session:a}),401,'authentication_required');
}));
