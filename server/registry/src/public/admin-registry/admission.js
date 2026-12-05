'use strict';
(() => {
  const byId = id => document.getElementById(id);
  const form = byId('admission-form'), fields = byId('admission-fields');
  const refresh = byId('admission-refresh'), save = byId('admission-save');
  const labels = {open:'Open', approval_required:'Approval required', closed:'Closed'};
  let policy = null, csrf = '', busy = false;
  const message = (text, error = false) => {
    byId('status').textContent = error ? '' : text;
    byId('error').textContent = error ? text : '';
    byId('error').hidden = !error;
  };
  const clear = () => {
    policy = null; csrf = ''; form.reset();
    byId('admission-current').textContent = 'Unknown — refresh required';
    for (const id of ['admission-revision','admission-actor','admission-updated']) byId(id).textContent = '—';
  };
  const sync = () => {
    const changed = !!policy && !!form.elements.mode.value && form.elements.mode.value !== policy.mode;
    fields.disabled = busy || !policy || !csrf;
    refresh.disabled = busy;
    byId('admission-proposal').hidden = !changed;
    byId('admission-confirm-label').hidden = !changed;
    byId('admission-transition').textContent = changed ? `${labels[policy.mode]} → ${labels[form.elements.mode.value]}` : '';
    save.disabled = fields.disabled || !changed || !form.elements.reason.value || !form.elements.confirm.checked;
  };
  const request = async (url, options = {}) => {
    const res = await fetch(url, {credentials:'same-origin', cache:'no-store', redirect:'error', ...options, signal:AbortSignal.timeout(12000)});
    if (res.status === 401) { location.replace('/admin'); throw Error('authentication_required'); }
    const data = await res.json();
    if (!res.ok || data.ok !== true) {
      const err = Error('request_failed'); err.status = res.status; err.retry = res.headers.get('Retry-After'); throw err;
    }
    return data.data;
  };
  const show = data => {
    if (!data || !Object.hasOwn(labels,data.mode) || !Number.isSafeInteger(data.revision) || data.revision < 1 || typeof data.updated_by !== 'string' || !Number.isSafeInteger(data.updated_at) || data.updated_at < 0) throw Error('invalid_response');
    policy = data; form.reset(); form.elements.mode.value = data.mode;
    byId('admission-current').textContent = labels[data.mode];
    byId('admission-revision').textContent = String(data.revision);
    byId('admission-actor').textContent = data.updated_by;
    byId('admission-updated').textContent = data.updated_at ? new Date(data.updated_at*1000).toLocaleString() : 'Initial policy';
  };
  const failure = (err, mutation) => {
    clear();
    if (err.message === 'authentication_required') { message('Admin session expired. Sign in again.',true); return; }
    if (err.status === 409) { message('Policy changed elsewhere. Refresh and review the latest revision before submitting again.',true); return; }
    if (err.status === 429) { const retry = /^\d+$/.test(err.retry || '') ? ` Retry after ${err.retry} seconds.` : ''; message(`Rate limit reached.${retry} Refresh before submitting again.`,true); return; }
    if (err.status === 403 || err.status === 404) { message('Admission access is unavailable. Check your Admin session, feature gate and canonical Registry origin.',true); return; }
    message(mutation ? 'The update result could not be confirmed. Refresh to inspect the current policy; no automatic retry was made.' : 'Unable to load policy. Refresh to retry.',true);
  };
  const load = async () => {
    if (busy) return;
    busy = true; clear(); sync(); message('Loading policy…');
    try {
      const session = await request('/admin/api/auth/me');
      if (!session || typeof session.csrf_token !== 'string' || !session.csrf_token) throw Error('invalid_session');
      csrf = session.csrf_token;
      show(await request('/admin/api/admission-policy'));
      message('Policy loaded.');
    } catch (err) { failure(err,false); }
    finally { busy = false; sync(); }
  };
  form.addEventListener('change', event => {
    if (event.target.name !== 'confirm') form.elements.confirm.checked = false;
    sync();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || save.disabled || !policy || !csrf) return;
    const body = {mode:form.elements.mode.value, expected_revision:policy.revision, reason:form.elements.reason.value};
    busy = true; sync(); message('Saving policy…');
    try {
      show(await request('/admin/api/admission-policy',{method:'POST',headers:{'Content-Type':'application/json','X-Admin-Request':'1','X-CSRF-Token':csrf},body:JSON.stringify(body)}));
      message('Policy saved.');
    } catch (err) { failure(err,true); }
    finally { busy = false; sync(); }
  });
  refresh.addEventListener('click',load);
  window.addEventListener('pagehide',()=>{clear();sync();});
  window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
  load();
})();
