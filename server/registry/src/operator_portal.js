const fs = require('node:fs');
const path = require('node:path');
const { sourceIp } = require('./operator_http_security');
const { cookieToken } = require('./operator_http');
const { sendJson } = require('./http');

const pages = new Set(['/operator', '/operator/login', '/operator/register', '/operator/recover', '/operator/relays', '/operator/account']);
const protectedPages = new Set(['/operator', '/operator/relays', '/operator/account']);
const assets = new Map([
  ['/operator/assets/portal.css', ['portal.css', 'text/css; charset=utf-8']],
  ['/operator/assets/portal.js', ['portal.js', 'application/javascript; charset=utf-8']],
]);
const root = path.join(__dirname, 'public', 'operator');
function createOperatorPortal({ config, auth }) {
  return function portal(req, res, pathname) {
    // Preserve the legacy root redirect while the feature is disabled.
    if (pathname === '/' && !config.enabled) return false;
    if (pathname !== '/' && pathname !== '/operator' && !pathname.startsWith('/operator/')) return false;
    if (pathname.startsWith('/operator/api/')) return false;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    const fail = (status, code) => { sendJson(res, status, {ok:false,error:{code}}); return true; };
    if (!config.enabled || req.url !== pathname || (!pages.has(pathname) && !assets.has(pathname) && pathname !== '/' && pathname !== '/operator/')) return fail(404, 'not_found');
    if (!sourceIp(req, config)) return fail(403, 'request_forbidden');
    if (!['GET','HEAD'].includes(req.method)) { res.setHeader('Allow','GET, HEAD'); res.setHeader('Connection','close'); return fail(405,'method_not_allowed'); }
    const redirect = target => { res.statusCode=303; res.setHeader('Location',target); res.end(); return true; };
    if (pathname === '/operator/') return redirect('/operator');
    if (pages.has(pathname)) {
      const active = auth.authenticate(cookieToken(req));
      if (protectedPages.has(pathname) && !active) return redirect('/operator/login');
      if (!protectedPages.has(pathname) && active) return redirect('/operator');
    }
    const [file,type] = assets.get(pathname) || [pathname === '/' ? 'landing.html' : 'portal.html', 'text/html; charset=utf-8'];
    const body = fs.readFileSync(path.join(root,file));
    res.statusCode=200;
    res.setHeader('Content-Type',type);
    res.setHeader('Content-Length',body.length);
    res.end(req.method === 'HEAD' ? undefined : body);
    return true;
  };
}
module.exports = { createOperatorPortal };
