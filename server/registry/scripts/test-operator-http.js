const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createServer } = require('node:net');
const { request } = require('node:http');
const { openDatabase } = require('../src/db');
const { createOperatorRateLimits } = require('../src/operator_rate_limits');
const { loadOperatorHttpConfig, normalizeIp, ipBucket, sourceIp, originAllowed } = require('../src/operator_http_security');
const P = '/operator/api/auth/';
// Exact minimum-length test-only credentials.
const PASS = 'TestA!01';
const NEXT = 'TestB!02';
const FINAL = 'TestC!03';
const ADMIN_HASH = 'scrypt$16384$8$1$c880d2df7323d9fdfc95083fd301508c$2b4a5142d0b35d012e7df68ae6e8f368d81bf48af40f8cb594fe7ad379cd9ca2';
const proxyEnv = { REGISTRY_OPERATOR_API_ENABLED:'1', REGISTRY_OPERATOR_ORIGIN:'https://registry.example.test', REGISTRY_OPERATOR_TRUSTED_PROXIES:'127.0.0.1' };
function fakeRequest(headers, peer='127.0.0.1') {
  const rawHeaders=Object.entries(headers).flatMap(([k,v])=>[k,v]);
  return { headers, rawHeaders, socket:{remoteAddress:peer} };
}
test('explicit ingress config, normalized IPs, exact origin and single trusted forwarding hop', () => {
  assert.deepEqual(loadOperatorHttpConfig({}),{enabled:false});
  assert.throws(()=>loadOperatorHttpConfig({...proxyEnv,REGISTRY_OPERATOR_ORIGIN:'http://registry.example.test'}));
  assert.throws(()=>loadOperatorHttpConfig({...proxyEnv,REGISTRY_OPERATOR_TRUSTED_PROXIES:'0.0.0.0'}));
  assert.throws(()=>loadOperatorHttpConfig({...proxyEnv,REGISTRY_OPERATOR_INGRESS:'loopback',REGISTRY_OPERATOR_ORIGIN:'http://127.0.0.1:8080',NODE_ENV:'production',HOST:'127.0.0.1'}));
  const config=loadOperatorHttpConfig(proxyEnv);
  const headers={host:'registry.example.test','x-forwarded-proto':'https','x-forwarded-for':'::ffff:192.0.2.5',origin:config.origin,'x-operator-request':'1'};
  assert.equal(sourceIp(fakeRequest(headers),config),'192.0.2.5');
  assert.equal(sourceIp(fakeRequest(headers,'192.0.2.99'),config),null);
  assert.equal(sourceIp(fakeRequest({...headers,'x-forwarded-for':'192.0.2.5, 192.0.2.9'}),config),null);
  const duplicate=fakeRequest(headers); duplicate.rawHeaders.push('X-Forwarded-For','192.0.2.7');
  assert.equal(sourceIp(duplicate,config),null);
  assert.equal(sourceIp(fakeRequest({...headers,'x-forwarded-proto':'http'}),config),null);
  assert.equal(sourceIp(fakeRequest({...headers,host:'other.example.test'}),config),null);
  assert.equal(originAllowed(fakeRequest(headers),config,true),true);
  assert.equal(originAllowed(fakeRequest({...headers,origin:'https://evil.example.test'}),config,true),false);
  assert.equal(originAllowed(fakeRequest({...headers,'sec-fetch-site':'same-site'}),config,true),false);
  assert.equal(normalizeIp('::ffff:c000:205'),'192.0.2.5');
  assert.equal(normalizeIp('fe80::1%eth0'),null);
  assert.equal(ipBucket(normalizeIp('2001:db8:1:2::100')),ipBucket(normalizeIp('2001:0db8:0001:0002::200')));
  assert.notEqual(ipBucket(normalizeIp('2001:db8:1:2::100')),ipBucket(normalizeIp('2001:db8:1:3::100')));
  const local=loadOperatorHttpConfig({REGISTRY_OPERATOR_API_ENABLED:'1',REGISTRY_OPERATOR_INGRESS:'loopback',REGISTRY_OPERATOR_ORIGIN:'http://127.0.0.1:8080',NODE_ENV:'test',HOST:'127.0.0.1',PORT:'8080'});
  assert.equal(sourceIp(fakeRequest({host:local.host,'x-forwarded-for':'192.0.2.5'}),local),'127.0.0.1');
});
test('durable quota counts, cross-connection limits, expiry and cleanup', () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pm-operator-quota-'));
  let a,b;
  try {
    const file=path.join(dir,'registry.sqlite');
    a=openDatabase(file); b=openDatabase(file);
    const x=createOperatorRateLimits(a), y=createOperatorRateLimits(b);
    const rule=[['login','someone',2,60]];
    assert.equal(x.consume(rule,100).ok,true); assert.equal(y.consume(rule,101).ok,true);
    a.close(); a=null;
    assert.deepEqual(y.consume(rule,102),{ok:false,retryAfter:58});
    a=openDatabase(file);
    assert.equal(createOperatorRateLimits(a).consume(rule,159).ok,false);
    assert.equal(y.consume(rule,160).ok,true);
    assert.equal(y.prune(220),1);
  } finally { a?.close(); b?.close(); fs.rmSync(dir,{recursive:true,force:true}); }
});
async function freePort() {
  const server=createServer(); server.listen(0,'127.0.0.1'); await once(server,'listening');
  const port=server.address().port; await new Promise(resolve=>server.close(resolve)); return port;
}
async function stop(child) {
  if (!child || child.exitCode!==null || child.signalCode!==null) return;
  const exited=once(child,'exit'); child.kill('SIGTERM');
  const kill=setTimeout(()=>child.kill('SIGKILL'),3000); try { await exited; } finally { clearTimeout(kill); }
}
async function start(file, port, extra) {
  const env={PATH:process.env.PATH,HOME:os.tmpdir(),NODE_ENV:'test',HOST:'127.0.0.1',PORT:String(port),REGISTRY_DB_PATH:file,REGISTRY_ADMIN_USERNAME:'admin',REGISTRY_ADMIN_PASSWORD_HASH:ADMIN_HASH,...extra};
  const child=spawn(process.execPath,[path.join(__dirname,'../src/index.js')],{env,stdio:['ignore','ignore','pipe']});
  let stderr=''; child.stderr.on('data',chunk=>{ if(stderr.length<8192) stderr+=chunk; });
  const base=`http://127.0.0.1:${port}`;
  try {
    for(let i=0;i<100;i++) {
      if(child.exitCode!==null) throw new Error(`Registry startup failed: ${stderr}`);
      try { if((await fetch(base+'/healthz',{signal:AbortSignal.timeout(500)})).ok) return child; } catch {}
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    throw new Error(`Registry startup timed out: ${stderr}`);
  } catch(err) { await stop(child); throw err; }
}
test('HTTP lifecycle, default-off gate, CSRF, cookies, admin isolation, persistent sessions and quotas', {timeout:60000}, async () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pm-operator-http-'));
  const file=path.join(dir,'registry.sqlite'), port=await freePort();
  const base=`http://127.0.0.1:${port}`;
  const origin=proxyEnv.REGISTRY_OPERATOR_ORIGIN;
  let child;
  const ip='192.0.2.10';
  async function req(route,{body,method=body===undefined?'GET':'POST',cookie,csrf,headers={},address=ip,raw}={}) {
    const h={Host:'registry.example.test','X-Forwarded-Proto':'https','X-Forwarded-For':address,Origin:origin,'X-Operator-Request':'1',...(body!==undefined||raw!==undefined?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{}),...(csrf?{'X-CSRF-Token':csrf}:{}),...headers};
    const payload=raw??(body===undefined?undefined:JSON.stringify(body));
    if(payload!==undefined) h['Content-Length']=Buffer.byteLength(payload);
    return new Promise((resolve,reject)=>{
      const r=request(base+route,{method,headers:h},res=>{
        const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>{
          try {resolve({status:res.statusCode,data:JSON.parse(Buffer.concat(chunks)),cookie:res.headers['set-cookie']?.[0]??null,cache:res.headers['cache-control'],retry:res.headers['retry-after']});} catch(e){reject(e);}
        });res.on('error',reject);
      });r.on('error',reject);r.setTimeout(10000,()=>r.destroy(new Error('request timed out')));r.end(payload);
    });
  }
  const call=(route,opts)=>req(P+route,opts);
  const expect=(r,status,code)=>{ assert.equal(r.status,status,JSON.stringify(r.data)); if(code)assert.equal(r.data.error.code,code); return r; };
  const credentials={username:'Operator.One',password:PASS};
  const login=async(password=PASS)=>expect(await call('login',{body:{username:'OPERATOR.ONE',password}}),200);
  try {
    child=await start(file,port,{});
    expect(await call('register',{body:credentials}),404,'not_found');
    await stop(child); child=await start(file,port,proxyEnv);
    expect(await call('register',{body:credentials,headers:{Origin:'https://evil.example.test'}}),403,'request_forbidden');
    expect(await call('register',{body:credentials,headers:{'X-Operator-Request':'0'}}),403,'request_forbidden');
    expect(await call('register',{body:credentials,headers:{'X-Forwarded-Proto':'http'}}),403,'request_forbidden');
    expect(await call('register',{body:credentials,headers:{'X-Forwarded-For':'192.0.2.10, 192.0.2.11'}}),403,'request_forbidden');
    expect(await call('register',{body:credentials,headers:{'Content-Type':'text/plain'}}),415,'unsupported_media_type');
    expect(await call('register',{method:'POST',raw:'x'.repeat(5000)}),413,'body_too_large');
    expect(await call('register',{method:'POST',raw:'{'}),400,'invalid_input');
    expect(await call('register',{address:'192.0.2.13',body:{...credentials,password:'x'.repeat(7)}}),400,'invalid_input');
    const reg=expect(await call('register',{body:credentials}),201);
    assert.equal(reg.cache,'no-store'); assert.equal(reg.cookie,null); assert.equal(reg.data.recovery_codes.length,10);
    const code=reg.data.recovery_codes[0];
    expect(await call('register',{body:{username:'operator.one',password:PASS}}),409,'registration_unavailable');
    const unknown=expect(await call('login',{body:{username:'unknown.user',password:PASS}}),401,'invalid_credentials');
    const bad=expect(await call('login',{body:{username:'operator.one',password:'wrong password'}}),401,'invalid_credentials');
    assert.deepEqual(unknown.data,bad.data);
    const l=await login();
    assert.match(l.cookie,/; Secure/); assert.match(l.cookie,/; HttpOnly/); assert.match(l.cookie,/; SameSite=Strict/); assert.match(l.cookie,/; Path=\/operator;/);
    assert.equal(l.data.token,undefined); assert.equal(l.cache,'no-store');
    const cookie=l.cookie.split(';')[0], csrf=l.data.csrf_token;
    expect(await call('session',{cookie}),200);
    expect(await call('session',{cookie:cookie+'; '+cookie}),401,'authentication_required');
    expect(await call('logout',{body:{},cookie}),403,'csrf_invalid');
    expect(await call('logout',{body:{},cookie,csrf:'0'.repeat(64)}),403,'csrf_invalid');
    const admin=expect(await req('/admin/api/auth/login',{body:{username:'admin',password:'admin1234'}}),200);
    expect(await call('session',{cookie:admin.cookie.split(';')[0]}),401,'authentication_required');
    expect(await req('/admin/api/auth/me',{cookie}),401);
    await stop(child); child=await start(file,port,proxyEnv);
    assert.equal(expect(await call('session',{cookie}),200).data.csrf_token,csrf);
    expect(await call('recovery-codes/rotate',{body:{current_password:'wrong password'},cookie,csrf}),401,'invalid_credentials');
    const rotated=expect(await call('recovery-codes/rotate',{body:{current_password:PASS},cookie,csrf}),200);
    assert.equal(rotated.data.recovery_codes.length,10);
    expect(await call('recover',{body:{username:'operator.one',recovery_code:code,new_password:NEXT}}),401,'invalid_recovery');
    expect(await call('recover',{address:'192.0.2.13',body:{username:'operator.one',recovery_code:rotated.data.recovery_codes[0],new_password:'x'.repeat(7)}}),400,'invalid_input');
    expect(await call('recover',{body:{username:'operator.one',recovery_code:rotated.data.recovery_codes[0],new_password:NEXT}}),200);
    expect(await call('session',{cookie}),401,'authentication_required');
    expect(await call('recover',{body:{username:'operator.one',recovery_code:rotated.data.recovery_codes[0],new_password:FINAL}}),401,'invalid_recovery');
    const next=await login(NEXT); const nextCookie=next.cookie.split(';')[0];
    expect(await call('password',{address:'192.0.2.13',body:{current_password:NEXT,new_password:'x'.repeat(7)},cookie:nextCookie,csrf:next.data.csrf_token}),400,'invalid_input');
    expect(await call('password',{body:{current_password:NEXT,new_password:FINAL},cookie:nextCookie,csrf:next.data.csrf_token}),200);
    expect(await call('session',{cookie:nextCookie}),401,'authentication_required');
    const final=expect(await call('login',{address:'192.0.2.11',body:{username:'operator.one',password:FINAL}}),200);
    const finalCookie=final.cookie.split(';')[0];
    const out=expect(await call('logout',{address:'192.0.2.11',body:{},cookie:finalCookie,csrf:final.data.csrf_token}),200);
    assert.match(out.cookie,/Max-Age=0/);
    expect(await call('session',{address:'192.0.2.11',cookie:finalCookie}),401,'authentication_required');
    // A third distinct address verifies rate limiting across actual server restarts.
    for(let i=0;i<3;i++) expect(await call('register',{address:'192.0.2.12',body:{username:'quota.user',password:PASS}}),i===0?201:409);
    let limited=expect(await call('register',{address:'192.0.2.12',body:{username:'another.user',password:PASS}}),429,'rate_limited');
    assert.ok(Number(limited.retry)>0);
    await stop(child); child=await start(file,port,proxyEnv);
    limited=expect(await call('register',{address:'192.0.2.12',body:{username:'another.user',password:PASS}}),429,'rate_limited');
    assert.ok(Number(limited.retry)>0);
  } finally { await stop(child); fs.rmSync(dir,{recursive:true,force:true}); }
});
