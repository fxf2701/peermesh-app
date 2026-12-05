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
