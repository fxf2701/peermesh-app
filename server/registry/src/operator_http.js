const { sendJson } = require('./http');
const { normalizeUsername } = require('./operator_auth');
const { validatePassword } = require('./operator_passwords');
const { recoveryDigest, sessionDigest } = require('./operator_recovery');
const { sourceIp, originAllowed, singleHeader, ipBucket } = require('./operator_http_security');
const ROOT = '/operator/api/auth/';
const COOKIE = 'registry_operator_session';
const ROUTES = { register: ['username','password'], login: ['username','password'], logout: [], recover: ['username','recovery_code','new_password'], password: ['current_password','new_password'], 'recovery-codes/rotate': ['current_password'] };
function cookieToken(req) {
  const matches = (req.headers.cookie || '').split(';').map(s => s.trim()).filter(s => s.startsWith(COOKIE+'='));
  if (matches.length !== 1) return null;
  const token = matches[0].slice(COOKIE.length+1);
  return sessionDigest(token) ? token : null;
}
function cookie(res, config, token='', maxAge=0) {
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/operator; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${config.secure ? '; Secure' : ''}`);
}
function readJson(req, res) {
  return new Promise((resolve, reject) => {
    let done=false, bytes=0; const chunks=[];
    const finish = (err, value) => {
      if (done) return; done=true; clearTimeout(timer);
      req.removeListener('data', data); req.removeListener('end', end);
      req.removeListener('aborted', abort); req.removeListener('error', abort);
      if (err) {
        req.pause();
        // An aborted stream can emit an error after the aborted event.
        req.on('error', () => {});
        reject(err);
      } else resolve(value);
    };
    const fail = code => finish(Object.assign(new Error('Invalid operator request'), {code}));
    const data = chunk => { bytes+=chunk.length; if(bytes>4096) return fail('body_too_large'); chunks.push(chunk); };
    const end = () => { try { finish(null, JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)))); } catch { fail('invalid_input'); } };
    const abort = () => fail('invalid_input');
    const timer = setTimeout(()=>fail('body_timeout'),5000);
    req.on('data',data); req.on('end',end); req.on('aborted',abort); req.on('error',abort);
  });
}
function createOperatorHttp({ config, auth, limits, clock = () => Math.floor(Date.now()/1000) }) {
  return async function handle(req,res,path) {
    if (!path.startsWith('/operator/api/')) return false;
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Pragma','no-cache');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    // Close rejected requests with unread bodies instead of buffering them.
    res.setHeader('Connection','close');
    const fail = (status,code) => sendJson(res,status,{ok:false,error:{code}});
    const ok = (payload={}) => sendJson(res,200,{ok:true,...payload});
    const take = rules => {
      const result = limits.consume(rules,clock());
      if (!result.ok) { res.setHeader('Retry-After',String(result.retryAfter)); fail(429,'rate_limited'); }
      return result.ok;
    };
    try {
      const route = path.startsWith(ROOT) ? path.slice(ROOT.length) : '';
      if (!config.enabled || !(route === 'session' || Object.hasOwn(ROUTES,route)) || req.url !== path) { fail(404,'not_found'); return true; }
      const mutation = route !== 'session';
      if (req.method !== (mutation?'POST':'GET')) { res.setHeader('Allow',mutation?'POST':'GET'); fail(405,'method_not_allowed'); return true; }
      const ip = sourceIp(req,config);
      if (!ip || !originAllowed(req,config,mutation)) { fail(403,'request_forbidden'); return true; }
      const bucket=ipBucket(ip);
      if (!take([['global','all',120,60],['ip',bucket,30,60]])) return true;
      const token=cookieToken(req), active=auth.authenticate(token);
      if (!mutation) {
        if (!active) fail(401,'authentication_required');
        else ok({operator:{id:active.operator_id,username:active.username},expires_at:active.expires_at,csrf_token:auth.csrfForSession(token)});
        return true;
      }
      const protectedRoute=['logout','password','recovery-codes/rotate'].includes(route);
      if (protectedRoute && !active) { fail(401,'authentication_required'); return true; }
      if (protectedRoute && !auth.verifyCsrf(token,singleHeader(req,'x-csrf-token'))) { fail(403,'csrf_invalid'); return true; }
      // Anonymous endpoints also require exact Origin + custom header and JSON.
      // Existing authenticated sessions cannot be used to bypass session CSRF.
      if (active && !protectedRoute && !auth.verifyCsrf(token,singleHeader(req,'x-csrf-token'))) { fail(403,'csrf_invalid'); return true; }
      const contentType=singleHeader(req,'content-type');
      if (!contentType || !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(contentType) || req.headers['content-encoding'] !== undefined) { fail(415,'unsupported_media_type'); return true; }
      if (Number(req.headers['content-length'])>4096) { fail(413,'body_too_large'); return true; }
      const body=await readJson(req,res);
      if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length!==ROUTES[route].length || !ROUTES[route].every(k=>Object.hasOwn(body,k)&&typeof body[k]==='string')) { fail(400,'invalid_input'); return true; }
      const name=normalizeUsername(body.username);
      const validCurrent=p=>validatePassword(p,{newPassword:false});
      let result;
      if (route==='register') {
        if (!name || !validatePassword(body.password)) { fail(400,'invalid_input'); return true; }
        if (!take([['registration-global','all',60,3600],['registration-ip',bucket,3,3600]])) return true;
        result=await auth.register(name,body.password);
        if (!result.ok) fail(409,'registration_unavailable');
        else sendJson(res,201,{ok:true,operator:result.operator,recovery_codes:result.recoveryCodes});
      } else if (route==='login' || route==='recover') {
        if (!name || (route==='login' ? !validCurrent(body.password) : !recoveryDigest(body.recovery_code)||!validatePassword(body.new_password))) { fail(400,'invalid_input'); return true; }
        if (!take([[`${route}-ip`,bucket,15,900],[`${route}-username`,name,10,900]])) return true;
        if (route==='login') {
          result=await auth.login(name,body.password);
          if (!result.ok) fail(401,'invalid_credentials');
          else { if (active) auth.logout(token); cookie(res,config,result.token,Math.max(0,result.expiresAt-clock())); ok({operator:result.operator,csrf_token:result.csrf,expires_at:result.expiresAt}); }
        } else {
          result=await auth.recover(name,body.recovery_code,body.new_password);
          if (!result.ok) fail(401,'invalid_recovery');
          else { if(active && !auth.authenticate(token)) cookie(res,config); ok(); }
        }
      } else if (route==='logout') {
        auth.logout(token); cookie(res,config); ok();
      } else {
        if (!validCurrent(body.current_password) || (route==='password'&&!validatePassword(body.new_password))) { fail(400,'invalid_input'); return true; }
        if (!take([['sensitive-ip',bucket,15,900],['sensitive-account',active.operator_id,5,900]])) return true;
        result=route==='password' ? await auth.changePassword(token,body.current_password,body.new_password) : await auth.regenerateRecoveryCodes(token,body.current_password);
        if (!result.ok) fail(401,'invalid_credentials');
        else if (route==='password') { cookie(res,config); ok(); }
        else ok({recovery_codes:result.recoveryCodes});
      }
    } catch (err) {
      if (res.destroyed || res.headersSent) return true;
      if (err.code==='OPERATOR_AUTH_BUSY') { res.setHeader('Retry-After','2'); fail(503,'authentication_busy'); }
      else if (err.code==='body_too_large') fail(413,'body_too_large');
      else if (err.code==='body_timeout') fail(408,'body_timeout');
      else if (err.code==='invalid_input') fail(400,'invalid_input');
      else { console.error('operator_api_internal_error'); fail(500,'internal_error'); }
    }
    return true;
  };
}
module.exports={createOperatorHttp,cookieToken};
