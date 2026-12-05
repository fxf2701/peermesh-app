const test = require('node:test');
const assert = require('node:assert/strict');
const {fixture,PASS}=require('./operator-portal-test-fixture');
test('portal routing, feature gate, CSP, session ownership and static asset allowlist', {timeout:30000}, async()=>fixture(async({base,start})=>{
  const get=(route,opts={})=>fetch(base+route,{redirect:'manual',...opts});
  await start(false);
  assert.equal((await get('/')).headers.get('location'),'/admin');
  for(const route of ['/operator','/operator/login','/operator/register','/operator/recover','/operator/relays','/operator/account','/operator/assets/portal.js']) assert.equal((await get(route)).status,404);
  await start(true);
  for(const route of ['/','/operator/login','/operator/register','/operator/recover','/operator/assets/portal.js','/operator/assets/portal.css']) {
    const r=await get(route);assert.equal(r.status,200,route);assert.equal(r.headers.get('cache-control'),'no-store');assert.match(r.headers.get('content-security-policy'),/frame-ancestors 'none'/);assert.equal(r.headers.get('x-content-type-options'),'nosniff');await r.text();
  }
  for(const route of ['/operator','/operator/relays','/operator/account']) {const r=await get(route);assert.equal(r.status,303);assert.equal(r.headers.get('location'),'/operator/login');}
  for(const route of ['/operator/assets/unknown.js','/operator/assets/%2e%2e%2fportal.html','/operator/login?next=evil','/operator/relays/any']) assert.equal((await get(route)).status,404);
  assert.equal((await get('/operator/login',{method:'POST'})).status,405);
  const badHost=await new Promise((resolve,reject)=>require('node:http').get(base+'/operator/login',{headers:{host:'wrong.example'}},r=>{r.resume();resolve(r.statusCode);}).on('error',reject));
  assert.equal(badHost,403);
  assert.equal((await get('/operator/login',{method:'HEAD'})).status,200);
  const post=(route,body)=>get('/operator/api/auth/'+route,{method:'POST',headers:{origin:base,'X-Operator-Request':'1','Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await post('register',{username:'test.operator',password:PASS})).status,201);
  const login=await post('login',{username:'test.operator',password:PASS});assert.equal(login.status,200);
  const cookie=login.headers.get('set-cookie').split(';')[0];
  for(const route of ['/operator','/operator/relays','/operator/account']) {const r=await get(route,{headers:{cookie}});assert.equal(r.status,200);const html=await r.text();assert.ok(!html.includes(cookie));
    if(route==='/operator/relays') {
      for(const id of ['relay-list','relay-form','relay-detail-view','relay-challenge','relay-secret','relay-confirm-cancel','relay-next','relay-prev']) assert.match(html,new RegExp('id="'+id+'"'));
      assert.match(html,/<input id="relay-secret" readonly autocomplete="off"[^>]*>/);
      assert.doesNotMatch(html,/<input id="relay-secret"[^>]*\svalue=/);
      assert.doesNotMatch(html,/No Relay data is loaded/);
    }
  }
  assert.match(await (await get('/')).text(),/Temporary Relay registration is available; verification and activation are not/);
  assert.equal((await get('/operator/login',{headers:{cookie}})).headers.get('location'),'/operator');
  assert.equal((await get('/admin')).status,200);
}));
