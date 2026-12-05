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
    $('nav').hidden=!protectedPage || name==='codes';
    status('');
  }
  function clearCodes() { codes=null; afterCodes=null; $('code-list').replaceChildren(); $('saved').checked=false; $('continue').disabled=true; }
  function renderCodes(values, next) {
    if (!Array.isArray(values) || values.length!==10 || !values.every(code=>typeof code==='string' && /^[A-F0-9]{8}(?:-[A-F0-9]{8}){3}$/.test(code))) throw new Error('invalid_response');
    clearCodes(); codes=values; afterCodes=next;
    for(const code of codes) { const li=document.createElement('li'); li.textContent=code; $('code-list').append(li); }
    show('codes'); $('codes').querySelector('h1').setAttribute('tabindex','-1'); $('codes').querySelector('h1').focus();
  }
  async function api(route, body) {
    const headers={};
    if(body!==undefined) { headers['Content-Type']='application/json'; headers['X-Operator-Request']='1'; if(csrf) headers['X-CSRF-Token']=csrf; }
    const response=await fetch('/operator/api/auth/'+route,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:JSON.stringify(body),credentials:'same-origin',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});
    const data=await response.json();
    if (!response.ok || data.ok!==true) { const err=new Error(data.error?.code || 'request_failed'); err.status=response.status; const retry=Number(response.headers.get('Retry-After')); err.retry=Number.isFinite(retry)&&retry>0?Math.ceil(retry):null; throw err; }
    return data;
  }
  function message(err) {
    const messages={invalid_input:'Check the input requirements and try again.',invalid_credentials:'The credentials could not be verified.',invalid_recovery:'The recovery credentials could not be verified.',registration_unavailable:'Registration is unavailable for this username.',authentication_required:'Your session has ended. Sign in again.',csrf_invalid:'Your session security token is no longer valid. Reload before trying again.',request_forbidden:'This request was rejected by the Registry security policy.',rate_limited:'Too many requests. Try again later.',authentication_busy:'Authentication is busy. Try again shortly.',body_timeout:'The request timed out.',not_found:'The operator feature is unavailable.'};
    return (messages[err.message] || 'The result could not be confirmed. Do not repeatedly submit. Reload or sign in to check your account state.')+(err.retry?` Retry after ${err.retry} seconds.`:'');
  }
  async function init() {
    error(''); $('retry').hidden=true; status('Loading portal…');
    try {
      const data=await api('session');
      if(!protectedPage) return go('/operator');
      if(typeof data.csrf_token!=='string' || typeof data.operator?.username!=='string') throw new Error('invalid_response');
      csrf=data.csrf_token;
      document.querySelectorAll('[data-username]').forEach(node=>node.textContent=data.operator.username);
      show(page);
    } catch(err) {
      if(err.status===401) { if(protectedPage) return go('/operator/login'); show(page); }
      else { status(''); error(message(err)); $('retry').hidden=false; }
    }
  }
  function setBusy(value) {
    busy=value;
    for(const control of document.querySelectorAll('form input, form button, #logout')) control.disabled=value;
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
    if(busy||codes) return;
    setBusy(true); error(''); status('Signing out…');
    try { await api('logout',{}); csrf=null; go('/operator/login'); }
    catch(err) { if(err.status===401) go('/operator/login'); else error(message(err)); }
    finally { setBusy(false); status(''); }
  });
  $('retry').addEventListener('click',init);
  $('saved').addEventListener('change',()=>{$('continue').disabled=!$('saved').checked;});
  $('continue').addEventListener('click',()=>{ if(!codes || !$('saved').checked) return; const next=afterCodes; clearCodes(); go(next); });
  $('download').addEventListener('click',()=>{
    if(!codes) return;
    const url=URL.createObjectURL(new Blob(['PeerMesh Operator recovery codes\nKeep offline. Each code is single-use.\n\n',codes.join('\n'),'\n'],{type:'text/plain'}));
    const link=document.createElement('a'); link.href=url; link.download='peermesh-operator-recovery-codes.txt'; document.body.append(link); link.click(); link.remove(); setTimeout(()=>URL.revokeObjectURL(url),1000);
  });
  addEventListener('beforeunload',event=>{ if(codes && !$('saved').checked) { event.preventDefault(); event.returnValue=''; } });
  addEventListener('pagehide',()=>{ clearCodes(); csrf=null; document.querySelectorAll('.panel').forEach(p=>p.hidden=true); $('nav').hidden=true; document.querySelectorAll('form').forEach(f=>f.reset()); });
  addEventListener('pageshow',event=>{if(event.persisted) location.reload();});
  // No secrets in local/session storage, URL, logs, or server-rendered HTML.
  init();
})();
