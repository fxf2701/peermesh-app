'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const routes = {'/operator/login':'login','/operator/register':'register','/operator/recover':'recover','/operator':'overview','/operator/relays':'relays','/operator/account':'account'};
  const page = routes[location.pathname];
  const protectedPage = ['overview','relays','account'].includes(page);
  let csrf = null, busy = false, codes = null, afterCodes = null;
  const go = target => location.replace(target);
  const error = message => { $('error').textContent=message; $('error').hidden=!message; };
  const status = message => { $('status').textContent=message; };
  function show(name) {
    document.querySelectorAll('.panel').forEach(panel=>panel.hidden=panel.id!==name);
    $('nav').hidden=!protectedPage || (name==='codes'||name==='relay-challenge');
    status('');
  }
  function clearCodes() { codes=null; afterCodes=null; $('code-list').replaceChildren(); $('saved').checked=false; $('continue').disabled=true; }
  function renderCodes(values, next) {
    if (!Array.isArray(values) || values.length!==10 || !values.every(code=>typeof code==='string' && /^[A-F0-9]{8}(?:-[A-F0-9]{8}){3}$/.test(code))) throw new Error('invalid_response');
    clearCodes(); codes=values; afterCodes=next;
    for(const code of codes) { const li=document.createElement('li'); li.textContent=code; $('code-list').append(li); }
    show('codes'); $('codes').querySelector('h1').setAttribute('tabindex','-1'); $('codes').querySelector('h1').focus();
  }
  async function api(route, body, url='/operator/api/auth/'+route) {
    const headers={};
    if(body!==undefined) { headers['Content-Type']='application/json'; headers['X-Operator-Request']='1'; if(csrf) headers['X-CSRF-Token']=csrf; }
    const response=await fetch(url,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:JSON.stringify(body),credentials:'same-origin',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});
    const data=await response.json();
    if (!response.ok || data.ok!==true) { const err=new Error(data.error?.code || 'request_failed'); err.status=response.status; const retry=Number(response.headers.get('Retry-After')); err.retry=Number.isFinite(retry)&&retry>0?Math.ceil(retry):null; throw err; }
    return data;
  }
  function message(err) {
    const messages={invalid_input:'Check the input requirements and try again.',invalid_credentials:'The credentials could not be verified.',invalid_recovery:'The recovery credentials could not be verified.',registration_unavailable:'Registration is unavailable for this username.',authentication_required:'Your session has ended. Sign in again.',csrf_invalid:'Your session security token is no longer valid. Reload before trying again.',request_forbidden:'This request was rejected by the Registry security policy.',rate_limited:'Too many requests. Try again later.',authentication_busy:'Authentication is busy. Try again shortly.',body_timeout:'The request timed out.',not_found:'The record or feature is unavailable.',invalid_registration:'Check the hostname, profile and port. Reserved or example hostnames are not accepted.',invalid_cursor:'The list cursor is invalid. Refresh the list.',admission_closed:'Admission is closed. Existing registrations can still be viewed and cancelled.',request_replayed:'This attempt already exists. Return to the list; the challenge cannot be recovered.',duplicate_registration:'A pending registration already exists for this hostname and port.',registration_expired:'This registration has expired. Return to the list for the current state.',pending_limit:'The pending registration limit has been reached.',registration_capacity:'Registration capacity is temporarily exhausted.'};
    return (messages[err.message] || 'The result could not be confirmed. Do not repeatedly submit. Reload or sign in to check your account state.')+(err.retry?` Retry after ${err.retry} seconds.`:'');
  }
  async function init() {
    error(''); $('retry').hidden=true; status('Loading portal…');
    try {
      const data=await api('session');
      if(!pageActive)return;
      if(!protectedPage) return go('/operator');
      if(typeof data.csrf_token!=='string' || typeof data.operator?.username!=='string') throw new Error('invalid_response');
      csrf=data.csrf_token;
      document.querySelectorAll('[data-username]').forEach(node=>node.textContent=data.operator.username);
      show(page);
      if(page==='relays') await relayTask(()=>loadList([null],false));
    } catch(err) {
      if(!pageActive)return;
      if(err.status===401) { if(protectedPage) return go('/operator/login'); show(page); }
      else { status(''); error(message(err)); $('retry').hidden=false; }
    }
  }
  function setBusy(value) {
    busy=value;
    for(const control of document.querySelectorAll('form input, form button, #logout')) control.disabled=value;
    if(page==='relays') relayControls();
  }
  function validateNew(password, confirm) {
    if(password!==confirm) return 'Passwords do not match.';
    if(!password.isWellFormed() || [...password].length<8 || [...password].length>128 || new TextEncoder().encode(password).length>512) return 'Choose a password of 8–128 Unicode characters (maximum 512 UTF-8 bytes).';
    return null;
  }
  function bindForm(id, route, makeBody, success) {
    const form=$(id);
    form.addEventListener('submit',async event=>{
      event.preventDefault(); if(busy || codes) return;
      error(''); const values=Object.fromEntries(new FormData(form));
      const candidate=route==='register'?values.password:values.new_password;
      if(candidate!==undefined) { const problem=validateNew(candidate,values.confirm); if(problem) { error(problem); return; } }
      const body=makeBody(values); setBusy(true); status('Working…');
      try { const result=await api(route,body); form.reset(); success(result); }
      catch(err) { error(message(err)); if(err.message==='authentication_required') go('/operator/login'); }
      finally { for(const field of form.querySelectorAll('input[type=password], input[name=recovery_code]')) field.value=''; setBusy(false); status(''); }
    });
  }
  bindForm('login-form','login',v=>({username:v.username,password:v.password}),()=>go('/operator'));
  bindForm('register-form','register',v=>({username:v.username,password:v.password}),r=>renderCodes(r.recovery_codes,'/operator/login'));
  bindForm('recover-form','recover',v=>({username:v.username,recovery_code:v.recovery_code.trim(),new_password:v.new_password}),()=>go('/operator/login'));
  bindForm('password-form','password',v=>({current_password:v.current_password,new_password:v.new_password}),()=>go('/operator/login'));
  bindForm('rotate-form','recovery-codes/rotate',v=>({current_password:v.current_password}),r=>renderCodes(r.recovery_codes,'/operator/account'));
  $('logout').addEventListener('click',async()=>{
    if(busy||codes||relayBusy||challenge) return;
    setBusy(true); error(''); status('Signing out…');
    try { await api('logout',{}); csrf=null; go('/operator/login'); }
    catch(err) { if(err.status===401) go('/operator/login'); else error(message(err)); }
    finally { setBusy(false); status(''); }
  });
  // Registration state is page-local. The server owns lifecycle and admission decisions.
  const profileLabels={domain_https:'Domain + HTTPS',public_ip_https:'Public IP + HTTPS',public_ip_http:'Public IP + HTTP'};
  const stateLabels={pending_authorization:'Pending authorization',cancelled:'Cancelled',expired:'Expired'};
  const policyLabels={open:'Admission is open.',approval_required:'Registration is open; Admin approval will be required after verification.',closed:'Admission is closed. Existing registrations can still be viewed and cancelled.'};
  let relayBusy=false, pageActive=true, admission=null, cursors=[null], nextCursor=null, relayRow=null, challenge=null;
  const relayForm=$('relay-form');
  const node=(tag,text,cls)=>{const el=document.createElement(tag); if(text!==undefined) el.textContent=text; if(cls) el.className=cls; return el;};
  function validRow(row) {
    if (!row || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(row.id) || !Object.hasOwn(profileLabels,row.endpoint_profile) || !Object.hasOwn(stateLabels,row.state) || !Number.isInteger(row.public_port) || row.public_port<1 || row.public_port>65535 || ![row.created_at,row.updated_at,row.expires_at].every(t=>Number.isSafeInteger(t)&&t>=0&&t<=253402300799) || (row.endpoint_profile==='domain_https'?typeof row.hostname!=='string'||row.hostname.length>253:row.hostname!==null)) throw new Error('invalid_response');
    return row;
  }
  function relayControls() {
    const blocked=relayBusy || busy;
    for(const el of $('relays').querySelectorAll('button, input')) el.disabled=blocked;
    $('logout').disabled=blocked;
    $('relay-new').disabled=blocked || !admission || admission==='closed';
    $('relay-create').disabled=blocked || !admission || admission==='closed';
    $('relay-prev').disabled=blocked || cursors.length===1;
    $('relay-next').disabled=blocked || !nextCursor;
    $('relay-cancel').disabled=blocked || relayRow?.state!=='pending_authorization';
    relayForm.elements.hostname.disabled=blocked || relayForm.elements.endpoint_profile.value!=='domain_https';
  }
  function relayView(view,focus=true) {
    for(const v of ['list','form','detail']) $('relay-'+v+'-view').hidden=v!==view;
    $('relay-confirm').hidden=true;
    if(focus) { const heading=$('relay-'+view+'-view').querySelector('h2'); heading.setAttribute('tabindex','-1'); heading.focus(); }
    relayControls();
  }
  function setPolicy(mode) {
    if(!Object.hasOwn(policyLabels,mode)) throw new Error('invalid_response');
    admission=mode; $('relay-policy').textContent=policyLabels[mode]; relayControls();
  }
  function countdowns() {
    for(const el of document.querySelectorAll('[data-relay-expiry]')) {
      const seconds=Math.max(0,Number(el.dataset.relayExpiry)-Math.floor(Date.now()/1000));
      el.textContent=seconds===0?'Estimated deadline reached. Refresh for Registry status.':`Estimated time remaining: ${Math.floor(seconds/60)}m ${String(seconds%60).padStart(2,'0')}s`;
    }
  }
  function record(row,full=false) {
    const el=node(full?'div':'article',undefined,full?'relay-record':'card relay-record');
    el.append(node('h3',row.hostname || 'Public IP Relay'),node('p',`${profileLabels[row.endpoint_profile]} · Port ${row.public_port}`),node('p',stateLabels[row.state],'relay-state'));
    if(row.state==='pending_authorization') { const time=node('p',undefined,'muted'); time.dataset.relayExpiry=String(row.expires_at); el.append(time); }
    if(full) {const dl=node('dl'); for(const [key,value] of [['Registration ID',row.id],['Created',new Date(row.created_at*1000).toLocaleString()],['Expires',new Date(row.expires_at*1000).toLocaleString()],['Updated',new Date(row.updated_at*1000).toLocaleString()]]) dl.append(node('dt',key),node('dd',value)); el.append(dl);}
    else {const actions=node('div',undefined,'actions'), b=node('button','View details','secondary'); b.type='button'; b.dataset.registrationId=row.id; b.addEventListener('click',()=>openDetail(row.id)); actions.append(b);el.append(actions);}
    return el;
  }
  async function relayTask(fn) {
    if(relayBusy || busy || !pageActive) return;
    relayBusy=true; error(''); status('Working…'); relayControls();
    try { await fn(); }
    catch(err) { if(!pageActive)return; if(err.status===401) return go('/operator/login'); error(message(err)); }
    finally { if(pageActive) {relayBusy=false; relayControls(); status('');} }
  }
  async function loadList(stack,focus=true) {
    // On a failed refresh, keep the last displayed page but do not permit new creation until policy is known.
    admission=null; $('relay-policy').textContent='Checking admission policy…'; relayControls();
    const cursor=stack.at(-1);
    let data;
    try {data=await api('',undefined,'/operator/api/registrations'+(cursor?'?cursor='+encodeURIComponent(cursor):''));}
    catch(err){if(pageActive) $('relay-policy').textContent='Admission status unavailable. Refresh to check.'; throw err;}
    if(!pageActive) return;
    if(!Array.isArray(data.registrations)||data.registrations.length>50||!(data.next_cursor===null||typeof data.next_cursor==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(data.next_cursor))) { $('relay-policy').textContent='Invalid registration response. Refresh to check.'; throw new Error('invalid_response'); }
    const records=data.registrations.map(r=>record(validRow(r)));
    setPolicy(data.admission_mode); cursors=stack; nextCursor=data.next_cursor; relayRow=null;
    $('relay-list').replaceChildren(...records); $('relay-empty').hidden=records.length!==0;
    $('relay-pagination').hidden=stack.length===1&&!nextCursor; $('relay-page').textContent=`Page ${stack.length}`;
    relayView('list',focus); countdowns();
  }
  function renderDetail(row) {relayRow=validRow(row); $('relay-detail').replaceChildren(record(row,true)); relayView('detail'); countdowns();}
  function openDetail(id) {return relayTask(async()=>{const data=await api('',undefined,'/operator/api/registrations/'+id);if(pageActive) renderDetail(data.registration);});}
  function profileChanged(resetPort=false) {
    const profile=relayForm.elements.endpoint_profile.value, domain=profile==='domain_https';
    $('relay-host-label').hidden=!domain; $('relay-ip-note').hidden=domain; relayForm.elements.hostname.required=domain;
    if(!domain) relayForm.elements.hostname.value='';
    if(resetPort) relayForm.elements.public_port.value=profile==='public_ip_http'?'80':'443';
    relayControls();
  }
  function clearChallenge() {challenge=null; $('relay-secret').value=''; $('relay-challenge-detail').replaceChildren(); $('relay-copy-status').textContent=''; $('relay-ack').checked=false; $('relay-continue').disabled=true;}
  $('relay-new').addEventListener('click',()=>{if(relayBusy||busy||!admission||admission==='closed')return;error('');relayForm.reset();profileChanged();relayView('form');});
  $('relay-refresh').addEventListener('click',()=>relayTask(()=>loadList([null])));
  $('relay-prev').addEventListener('click',()=>relayTask(()=>loadList(cursors.slice(0,-1))));
  $('relay-next').addEventListener('click',()=>{if(nextCursor)relayTask(()=>loadList([...cursors,nextCursor]));});
  $('relay-form-back').addEventListener('click',()=>relayTask(()=>{relayForm.reset();relayView('list');return loadList([null]);}));
  $('relay-detail-back').addEventListener('click',()=>relayTask(()=>{relayView('list');return loadList(cursors);}));
  relayForm.addEventListener('change',event=>{if(event.target.name==='endpoint_profile')profileChanged(true);});
  relayForm.addEventListener('submit',event=>{
    event.preventDefault();if(relayBusy||busy||!admission||admission==='closed')return;
    const profile=relayForm.elements.endpoint_profile.value, port=Number(relayForm.elements.public_port.value);
    if(!Object.hasOwn(profileLabels,profile)||!Number.isInteger(port)||port<1||port>65535) {error('Choose a valid endpoint profile and port (1–65535).');return;}
    const host=relayForm.elements.hostname.value;
    if(profile==='domain_https'&&!/^[A-Za-z0-9.-]{1,254}$/.test(host)){error('Enter an ASCII hostname, not a URL or IP address.');return;}
    relayTask(async()=>{
      const body={client_request_id:crypto.randomUUID(),endpoint_profile:profile,public_port:port};if(profile==='domain_https')body.hostname=host;
      try {
        const result=await api('',body,'/operator/api/registrations');if(!pageActive)return;
        const row=validRow(result.registration);
        if(row.state!=='pending_authorization'||typeof result.challenge!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(result.challenge))throw new Error('invalid_response');
        clearChallenge(); challenge=result.challenge; $('relay-secret').value=challenge; $('relay-challenge-detail').replaceChildren(record(row,true));relayForm.reset();show('relay-challenge');countdowns();$('relay-challenge').querySelector('h1').setAttribute('tabindex','-1');$('relay-challenge').querySelector('h1').focus();
      }catch(err){
        if(pageActive){
          if(err.message==='admission_closed')setPolicy('closed');
          // Ambiguous outcome: do not offer another create until the operator checks the list.
          if(!err.status||err.status>=500||err.message==='request_replayed'){admission=null;$('relay-policy').textContent='Creation result uncertain. Return to the list and check before creating again.';}
        }
        throw err;
      }
    });
  });
  $('relay-cancel').addEventListener('click',()=>{if(!relayBusy&&relayRow?.state==='pending_authorization'){$('relay-confirm').hidden=false;$('relay-confirm-cancel').focus();}});
  $('relay-keep').addEventListener('click',()=>{$('relay-confirm').hidden=true;$('relay-cancel').focus();});
  $('relay-confirm-cancel').addEventListener('click',()=>{
    if(!relayRow||relayRow.state!=='pending_authorization')return;
    const id=relayRow.id;
    relayTask(async()=>{
      try{const data=await api('',{},'/operator/api/registrations/'+id+'/cancel');if(pageActive)renderDetail(data.registration);}
      catch(err){if(pageActive){$('relay-confirm').hidden=true;relayRow=null;relayControls();}throw err;}
    });
  });
  $('relay-select').addEventListener('click',()=>{if(challenge){$('relay-secret').focus();$('relay-secret').select();$('relay-copy-status').textContent='Selected. Use your device copy command.';}});
  $('relay-copy').addEventListener('click',async()=>{
    if(!challenge)return;const current=challenge;
    try{await navigator.clipboard.writeText(current);if(pageActive&&challenge===current)$('relay-copy-status').textContent='Copied. Keep it private.';}
    catch{if(pageActive&&challenge===current)$('relay-select').click();}
  });
  $('relay-ack').addEventListener('change',()=>{$('relay-continue').disabled=!challenge||!$('relay-ack').checked;});
  $('relay-continue').addEventListener('click',()=>{if(!challenge||!$('relay-ack').checked)return;clearChallenge();show('relays');relayView('list');relayTask(()=>loadList([null]));});
  const relayTimer=page==='relays'?setInterval(countdowns,1000):null;

  $('retry').addEventListener('click',init);
  $('saved').addEventListener('change',()=>{$('continue').disabled=!$('saved').checked;});
  $('continue').addEventListener('click',()=>{ if(!codes || !$('saved').checked) return; const next=afterCodes; clearCodes(); go(next); });
  $('download').addEventListener('click',()=>{
    if(!codes) return;
    const url=URL.createObjectURL(new Blob(['PeerMesh Operator recovery codes\nKeep offline. Each code is single-use.\n\n',codes.join('\n'),'\n'],{type:'text/plain'}));
    const link=document.createElement('a'); link.href=url; link.download='peermesh-operator-recovery-codes.txt'; document.body.append(link); link.click(); link.remove(); setTimeout(()=>URL.revokeObjectURL(url),1000);
  });
  addEventListener('beforeunload',event=>{ if((codes && !$('saved').checked) || (challenge && !$('relay-ack').checked)) { event.preventDefault(); event.returnValue=''; } });
  addEventListener('pagehide',()=>{ pageActive=false; clearInterval(relayTimer); clearChallenge(); clearCodes(); csrf=null; document.querySelectorAll('.panel').forEach(p=>p.hidden=true); $('nav').hidden=true; document.querySelectorAll('form').forEach(f=>f.reset()); });
  addEventListener('pageshow',event=>{if(event.persisted) location.reload();});
  // No secrets in local/session storage, URL, logs, or server-rendered HTML.
  init();
})();
