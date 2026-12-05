const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {fixture,stop,sleep,PASS,NEXT,FINAL}=require('./operator-portal-test-fixture');
async function wait(fn,label,ms=10000) {
  const end=Date.now()+ms;
  while(Date.now()<end) {if(await fn())return;await sleep(100);}
  throw Error('Browser timeout: '+label);
}
async function browser(dir,base,run) {
  const profile=path.join(dir,'chrome');fs.mkdirSync(profile);
  const child=spawn(process.env.CHROME_BIN||'/usr/bin/chromium',['--headless','--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--disable-background-networking','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1',`--user-data-dir=${profile}`,'about:blank'],{env:{PATH:process.env.PATH,HOME:dir,XDG_CONFIG_HOME:dir,XDG_CACHE_HOME:dir},stdio:['ignore','ignore','ignore']});
  let ws;
  try {
    const portFile=path.join(profile,'DevToolsActivePort');
    await wait(()=>{if(child.exitCode!==null)throw Error('Chromium exited early');return fs.existsSync(portFile)&&fs.readFileSync(portFile,'utf8').includes('\n');},'Chromium startup');
    const port=fs.readFileSync(portFile,'utf8').split('\n')[0];
    const targets=await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    ws=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true});});
    let seq=0;const pending=new Map();const faults=[];
    ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){const {resolve,reject,timer}=pending.get(m.id);clearTimeout(timer);pending.delete(m.id);if(m.error)reject(Error('CDP command failed'));else resolve(m.result);}else if(m.method==='Runtime.exceptionThrown')faults.push('browser JavaScript exception');else if(m.method==='Log.entryAdded'&&m.params.entry.source==='security'&&m.params.entry.level==='error')faults.push('browser security policy error');});
    const cdp=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;const timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout: '+method));},10000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));});
    await cdp('Runtime.enable');await cdp('Page.enable');await cdp('Log.enable');
    const evaluate=async expression=>{const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error('Browser evaluation failed');return r.result.value;};
    const visible=id=>evaluate(`Boolean(document.getElementById(${JSON.stringify(id)}) && !document.getElementById(${JSON.stringify(id)}).hidden)`);
    const page=async id=>wait(()=>visible(id),id);
    const nav=async route=>{const result=await cdp('Page.navigate',{url:base+route});if(result.errorText)throw Error('Browser navigation failed: '+result.errorText);};
    const submit=async(id,values)=>{await evaluate(`(()=>{const f=document.getElementById(${JSON.stringify(id)});for(const [k,v] of Object.entries(${JSON.stringify(values)})){const e=f.elements[k];if(e.type==='checkbox')e.checked=v;else e.value=v;}f.requestSubmit();})()`);};
    const click=id=>evaluate(`document.getElementById(${JSON.stringify(id)}).click()`);
    const save=async()=>{await page('codes');const count=await evaluate("document.querySelectorAll('#code-list li').length");assert.equal(count,10);assert.equal(await evaluate("document.getElementById('continue').disabled"),true);const code=await evaluate("document.querySelector('#code-list li').textContent");await click('saved');await click('continue');return code;};
    await run({cdp,evaluate,page,nav,submit,click,save,wait});
    assert.equal(faults.length,0,faults.join('; '));
  } finally {ws?.close();await stop(child);}
}
test('Chromium account journey, recovery acknowledgement, cookies, responsive layout and session invalidation',{timeout:90000},async()=>fixture(async({dir,base,start})=>{
  await start(true);
  await browser(dir,base,async({cdp,evaluate,page,nav,submit,click,save,wait})=>{
    await nav('/');await wait(()=>evaluate("document.title==='PeerMesh Registry'"),'landing');
    await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'));
    await nav('/operator/register');await page('register');
    await submit('register-form',{username:'browser.operator',password:'x'.repeat(7),confirm:'x'.repeat(7)});
    await wait(()=>evaluate("document.getElementById('error').textContent.includes('8–128 Unicode characters')"),'minimum password length');
    await submit('register-form',{username:'browser.operator',password:PASS,confirm:NEXT});
    await wait(()=>evaluate("!document.getElementById('error').hidden"),'password confirmation');
    await submit('register-form',{username:'browser.operator',password:PASS,confirm:PASS});
    const oldCode=await save();await page('login');
    assert.equal(await evaluate("localStorage.length + sessionStorage.length"),0);
    await submit('login-form',{username:'browser.operator',password:PASS});await page('overview');
    assert.equal(await evaluate("document.querySelector('[data-username]').textContent"),'browser.operator');
    assert.ok(!(await evaluate('document.cookie')).includes('registry_operator_session'));
    await nav('/operator/relays');await page('relays');
    await nav('/operator/account');await page('account');
    assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'));
    await submit('rotate-form',{current_password:PASS,ack:true});const newCode=await save();await page('account');
    assert.notEqual(oldCode,newCode);
    await submit('password-form',{current_password:PASS,new_password:'x'.repeat(7),confirm:'x'.repeat(7)});
    await wait(()=>evaluate("document.getElementById('error').textContent.includes('8–128 Unicode characters')"),'minimum changed password length');
    await submit('password-form',{current_password:PASS,new_password:NEXT,confirm:NEXT});await page('login');
    await submit('login-form',{username:'browser.operator',password:NEXT});await page('overview');
    await click('logout');await page('login');
    await nav('/operator/recover');await page('recover');
    await submit('recover-form',{username:'browser.operator',recovery_code:oldCode,new_password:FINAL,confirm:FINAL});
    await wait(()=>evaluate("!document.getElementById('error').hidden"),'old code rejected');
    await submit('recover-form',{username:'browser.operator',recovery_code:newCode,new_password:'x'.repeat(7),confirm:'x'.repeat(7)});
    await wait(()=>evaluate("document.getElementById('error').textContent.includes('8–128 Unicode characters')"),'minimum recovered password length');
    await submit('recover-form',{username:'browser.operator',recovery_code:newCode,new_password:FINAL,confirm:FINAL});await page('login');
    await submit('login-form',{username:'browser.operator',password:FINAL});await page('overview');
    await click('logout');await page('login');
    await nav('/operator/account');await page('login');
    assert.equal(await evaluate('localStorage.length + sessionStorage.length'),0);
  });
}));

test('Chromium owned registrations, three profiles, challenge lifecycle, cancellation, admission and paging',{timeout:90000},async()=>fixture(async({dir,base,start})=>{
  await start(true);
  await browser(dir,base,async({cdp,evaluate,page,nav,submit,click,save,wait})=>{
    const ready=()=>wait(()=>evaluate("!document.getElementById('relay-new').disabled"),'registration list loaded');
    const listCount=n=>wait(()=>evaluate(`document.querySelectorAll('#relay-list article').length===${n} && !document.getElementById('relay-list-view').hidden`),'registration list count');
    const selectProfile=profile=>evaluate(`document.querySelector('input[name=endpoint_profile][value="${profile}"]').click()`);
    const create=async(profile,port,hostname)=>{
      await click('relay-new');await selectProfile(profile);
      assert.equal(await evaluate("document.getElementById('relay-host-label').hidden"),profile!=='domain_https');
      assert.equal(await evaluate("document.getElementById('relay-form').elements.public_port.value"),profile==='public_ip_http'?'80':'443');
      await submit('relay-form',{public_port:String(port),...(hostname?{hostname}:{})});await page('relay-challenge');
      assert.equal(await evaluate("/^[A-Za-z0-9_-]{43}$/.test(document.getElementById('relay-secret').value)"),true);
      assert.equal(await evaluate("document.getElementById('relay-continue').disabled"),true);
      assert.equal(await evaluate("localStorage.length+sessionStorage.length"),0);
      await click('relay-select');assert.equal(await evaluate("document.getElementById('relay-secret').selectionEnd-document.getElementById('relay-secret').selectionStart"),43);
      await click('relay-ack');await click('relay-continue');await page('relays');await ready();
      assert.equal(await evaluate("document.getElementById('relay-secret').value.length"),0);
    };
    await nav('/operator/register');await page('register');await submit('register-form',{username:'relay.browser',password:PASS,confirm:PASS});await save();await page('login');await submit('login-form',{username:'relay.browser',password:PASS});await page('overview');
    await nav('/operator/relays');await page('relays');await ready();await listCount(0);
    await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'));
    await create('domain_https',8443,'relay.peer-browser.net');await listCount(1);
    await create('public_ip_https',443);await listCount(2);
    await create('public_ip_http',8080);await listCount(3);
    assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'));
    await click('relay-new');await selectProfile('public_ip_http');await submit('relay-form',{public_port:'8081'});
    await wait(()=>evaluate("document.getElementById('error').textContent.includes('pending registration limit')"),'pending quota');
    await click('relay-form-back');await ready();
    await evaluate("[...document.querySelectorAll('#relay-list article')].find(e=>e.textContent.includes('relay.peer-browser.net')).querySelector('button').click()");
    await wait(()=>evaluate("!document.getElementById('relay-detail-view').hidden"),'detail');
    await click('relay-cancel');await click('relay-keep');assert.ok(await evaluate("document.getElementById('relay-confirm').hidden"));
    await click('relay-cancel');await click('relay-confirm-cancel');await wait(()=>evaluate("document.querySelector('#relay-detail .relay-state').textContent==='Cancelled'"),'cancelled');
    assert.ok(await evaluate("document.getElementById('relay-cancel').disabled"));await click('relay-detail-back');await ready();
    // Simulate a successful server commit whose response is lost. Do not retry the mutation.
    await click('relay-new');await selectProfile('public_ip_http');
    await evaluate(`(()=>{const real=window.fetch.bind(window);window.createCalls=0;window.fetch=async(url,opts)=>{const r=await real(url,opts);if(url==='/operator/api/registrations'&&opts?.method==='POST'){window.createCalls++;window.fetch=real;await r.text();throw Error('simulated lost response');}return r;};})()`);
    await submit('relay-form',{public_port:'8082'});await wait(()=>evaluate("document.getElementById('error').textContent.includes('result could not be confirmed')"),'lost response');
    assert.equal(await evaluate("window.createCalls===1 && document.getElementById('relay-create').disabled"),true);
    await click('relay-form-back');await ready();await listCount(4);
    // Exercise keyset paging and logical expiry using only isolated test-fixture data.
    const {openDatabase}=require('../src/db');const {randomUUID}=require('node:crypto');const db=openDatabase(path.join(dir,'registry.sqlite'));
    try {
      const owner=db.prepare("SELECT operator_id FROM operator_accounts WHERE username='relay.browser'").get().operator_id;
      const now=Math.floor(Date.now()/1000);
      db.prepare("UPDATE relay_registrations SET created_at=?,expires_at=? WHERE operator_id=? AND public_port=8082").run(now-601,now-1,owner);
      const insert=db.prepare("INSERT INTO relay_registrations(registration_id,operator_id,endpoint_profile,public_port,client_request_id,state,created_at,updated_at,expires_at,terminal_at,admission_revision_at_creation) VALUES(?,?,'public_ip_http',80,?,'cancelled',?,?,?,?,1)");
      db.transaction(()=>{for(let i=0;i<50;i++)insert.run(randomUUID(),owner,randomUUID(),now-1000-i,now-900-i,now-400-i,now-900-i);
        const foreign=randomUUID();const passwordHash=db.prepare('SELECT password_hash FROM operator_accounts WHERE operator_id=?').get(owner).password_hash;
        db.prepare('INSERT INTO operator_accounts(operator_id,username,password_hash,created_at,updated_at) VALUES(?,?,?,?,?)').run(foreign,'foreign.fixture',passwordHash,now,now);
        insert.run(randomUUID(),foreign,randomUUID(),now-100,now-90,now+500,now-90);
      }).immediate();
    }finally{db.close();}
    await click('relay-refresh');await ready();await listCount(50);
    assert.ok(await evaluate("[...document.querySelectorAll('#relay-list .relay-state')].some(e=>e.textContent==='Expired')"));
    await click('relay-next');await ready();await listCount(4);await click('relay-prev');await ready();await listCount(50);
    // Real Admin API controls creation; the Operator browser never receives Admin credentials.
    const admin=await fetch(base+'/admin/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json',origin:base},body:JSON.stringify({username:'admin',password:'admin1234'})});assert.equal(admin.status,200);
    const auth=await admin.json();const cookie=admin.headers.get('set-cookie').split(';')[0];
    const change=async(mode,revision)=>{const r=await fetch(base+'/admin/api/admission-policy',{method:'POST',headers:{'Content-Type':'application/json',origin:base,cookie,'X-Admin-Request':'1','X-CSRF-Token':auth.data.csrf_token},body:JSON.stringify({mode,expected_revision:revision,reason:'policy_review'})});assert.equal(r.status,200);};
    await click('relay-new');await selectProfile('public_ip_http');await change('closed',1);await submit('relay-form',{public_port:'8084'});
    await wait(()=>evaluate("document.getElementById('error').textContent.includes('Admission is closed')"),'policy race');assert.ok(await evaluate("document.getElementById('relay-create').disabled"));
    await click('relay-form-back');await wait(()=>evaluate("document.getElementById('relay-policy').textContent.includes('Admission is closed') && !document.getElementById('relay-list-view').hidden"),'closed policy');
    assert.ok(await evaluate("document.getElementById('relay-new').disabled"));
    await change('approval_required',2);await click('relay-refresh');await ready();assert.ok(await evaluate("document.getElementById('relay-policy').textContent.includes('Admin approval')"));
    // Account ownership is also covered by the separate real HTTP integration suite.
    await click('logout');await page('login');
    assert.equal(await evaluate("localStorage.length+sessionStorage.length"),0);
  });
}));

test('Chromium Admin admission page, deliberate policy update, revision conflict and lost response',{timeout:90000},async()=>fixture(async({dir,base,start})=>{
  await start(true);
  await browser(dir,base,async({cdp,evaluate,nav,submit,click,wait})=>{
    const loaded=mode=>wait(()=>evaluate(`document.getElementById('admission-current')?.textContent===${JSON.stringify(mode)} && !document.getElementById('admission-fields').disabled`),'admission policy loaded');
    const choose=async(mode,reason)=>{
      await evaluate(`document.querySelector('input[name=mode][value="${mode}"]').click()`);
      await evaluate(`(()=>{const e=document.getElementById('admission-form').elements.reason;e.value=${JSON.stringify(reason)};e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      assert.equal(await evaluate("document.getElementById('admission-save').disabled"),true);
      await evaluate("document.getElementById('admission-form').elements.confirm.click()");
      assert.equal(await evaluate("document.getElementById('admission-save').disabled"),false);
    };
    await nav('/admin/admission');await wait(()=>evaluate("location.pathname==='/admin' && document.getElementById('login-form')!==null"),'Admin redirect');
    await submit('login-form',{username:'admin',password:'admin1234'});
    await wait(()=>evaluate("!document.getElementById('admission-link-panel').classList.contains('hidden') && !document.getElementById('app-panel').classList.contains('hidden')"),'admission dashboard link');
    await nav('/admin/admission');await loaded('Open');
    await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    assert.ok(await evaluate('document.documentElement.scrollWidth <= innerWidth'));
    assert.equal(await evaluate("document.getElementById('admission-save').disabled"),true);
    await choose('closed','maintenance');await click('admission-save');await loaded('Closed');
    assert.equal(await evaluate("document.getElementById('admission-revision').textContent"),'2');
    // Another authenticated update uses the current revision while the UI is stale.
    await choose('approval_required','policy_review');
    assert.equal(await evaluate(`(async()=>{const s=await(await fetch('/admin/api/auth/me')).json();return (await fetch('/admin/api/admission-policy',{method:'POST',headers:{'Content-Type':'application/json','X-Admin-Request':'1','X-CSRF-Token':s.data.csrf_token},body:JSON.stringify({mode:'open',expected_revision:2,reason:'reopen_admission'})})).status;})()`),200);
    await click('admission-save');await wait(()=>evaluate("document.getElementById('error').textContent.includes('Policy changed elsewhere')"),'revision conflict');
    assert.ok(await evaluate("document.getElementById('admission-fields').disabled"));
    await click('admission-refresh');await loaded('Open');
    await choose('approval_required','policy_review');
    await evaluate(`(()=>{const real=window.fetch.bind(window);window.admissionCalls=0;window.fetch=async(url,opts)=>{const r=await real(url,opts);if(url==='/admin/api/admission-policy'&&opts?.method==='POST'){window.admissionCalls++;window.fetch=real;await r.text();throw Error('simulated lost response');}return r;};})()`);
    await click('admission-save');await wait(()=>evaluate("document.getElementById('error').textContent.includes('could not be confirmed')"),'lost committed response');
    assert.equal(await evaluate("window.admissionCalls===1 && document.getElementById('admission-save').disabled"),true);
    await click('admission-refresh');await loaded('Approval required');
    await choose('open','reopen_admission');await click('admission-save');await loaded('Open');
    assert.equal(await evaluate("document.getElementById('admission-revision').textContent"),'5');
    await nav('/admin');await wait(()=>evaluate("!document.getElementById('logout-button').classList.contains('hidden')"),'Admin logged in');await click('logout-button');await wait(()=>evaluate("!document.getElementById('login-panel').classList.contains('hidden')"),'Admin logged out');
    await nav('/admin/admission');await wait(()=>evaluate("location.pathname==='/admin'"),'logged-out redirect');
  });
}));
