const { sendJson } = require('./http');
const { readJson } = require('./operator_http');
const { sourceIp, singleHeader, ipBucket } = require('./operator_http_security');
const { MODES, REASONS } = require('./relay_registration_store');
const ROOT = '/admin/api/admission-policy';

function createAdminAdmissionHttp({ config, adminAuth, registrations, limits, clock = () => Math.floor(Date.now()/1000) }) {
  return async function handle(req, res, path) {
    if (path !== ROOT && !path.startsWith(ROOT+'/')) return false;
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Pragma','no-cache');
    res.setHeader('Connection','close');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'");
    const fail = (status,code) => sendJson(res,status,{ok:false,error:{code}});
    const ok = policy => sendJson(res,200,{ok:true,data:policy});
    function session() {
      const cookie = singleHeader(req,'cookie');
      if (!cookie || cookie.split(';').filter(v=>/^registry_admin_session=/.test(v.trim())).length!==1) return null;
      return adminAuth.sessionForRequest(req);
    }
    try {
      if (!config.enabled || path!==ROOT || req.url!==ROOT) { fail(404,'not_found'); return true; }
      if (!['GET','POST'].includes(req.method)) { res.setHeader('Allow','GET, POST'); fail(405,'method_not_allowed'); return true; }
      const mutation=req.method==='POST', ip=sourceIp(req,config), origin=singleHeader(req,'origin');
      if (!ip || (req.headers.origin!==undefined && origin!==config.origin) ||
          (req.headers['sec-fetch-site']!==undefined && singleHeader(req,'sec-fetch-site')!=='same-origin') ||
          (mutation && (origin!==config.origin || singleHeader(req,'x-admin-request')!=='1'))) {
        fail(403,'request_forbidden'); return true;
      }
      const active=session();
      if (!active) { fail(401,'unauthorized'); return true; }
      const csrf=()=>singleHeader(req,'x-csrf-token') && adminAuth.verifyCsrf(req,active);
      if (mutation && !csrf()) { fail(403,'csrf_invalid'); return true; }
      const rules=[['admission-admin-global','all',60,60],['admission-admin-ip',ipBucket(ip),30,60]];
      if (mutation) rules.push(['admission-admin-mutation','all',20,60]);
      const budget=limits.consume(rules,clock());
      if (!budget.ok) { res.setHeader('Retry-After',String(budget.retryAfter)); fail(429,'rate_limited'); return true; }
      if (!mutation) { ok(registrations.getPolicy()); return true; }
      const contentType=singleHeader(req,'content-type');
      if (!contentType || !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(contentType) || req.headers['content-encoding']!==undefined) { fail(415,'unsupported_media_type'); return true; }
      if (Number(req.headers['content-length'])>4096) { fail(413,'body_too_large'); return true; }
      const body=await readJson(req,res);
      if (!body || typeof body!=='object' || Array.isArray(body) || Object.keys(body).length!==3 ||
          !['mode','expected_revision','reason'].every(k=>Object.hasOwn(body,k)) ||
          !MODES.includes(body.mode) || !Number.isSafeInteger(body.expected_revision) || body.expected_revision<1 || !REASONS.includes(body.reason)) {
        fail(400,'invalid_policy'); return true;
      }
      // Recheck after the asynchronous body read: logout or expiration can race it.
      const current=session();
      if (!current || current.sessionId!==active.sessionId) { fail(401,'unauthorized'); return true; }
      if (!csrf()) { fail(403,'csrf_invalid'); return true; }
      const result=registrations.updatePolicy({mode:body.mode,expectedRevision:body.expected_revision,actor:current.username,reason:body.reason});
      if (result.ok) ok(result.policy);
      else if (result.code==='revision_conflict') fail(409,'revision_conflict');
      else if (result.code==='invalid_policy') fail(400,'invalid_policy');
      else fail(500,'internal_error');
    } catch(err) {
      if (res.destroyed || res.headersSent) return true;
      if (err.code==='body_too_large') fail(413,'body_too_large');
      else if (err.code==='body_timeout') fail(408,'body_timeout');
      else if (err.code==='invalid_input') fail(400,'invalid_input');
      else { console.error('admin_admission_internal_error'); fail(500,'internal_error'); }
    }
    return true;
  };
}
module.exports={createAdminAdmissionHttp};
