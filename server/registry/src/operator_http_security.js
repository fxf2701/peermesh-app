const { isIP } = require('node:net');
const { createHash } = require('node:crypto');

function normalizeIp(value) {
  if (typeof value !== 'string' || value.includes('%') || !isIP(value)) return null;
  if (isIP(value) === 4) return value;
  const canonical = new URL(`http://[${value}]/`).hostname.slice(1, -1);
  const mapped = /^::ffff:([a-f0-9]{1,4}):([a-f0-9]{1,4})$/.exec(canonical);
  if (mapped) {
    const a = parseInt(mapped[1], 16), b = parseInt(mapped[2], 16);
    return [a >> 8, a & 255, b >> 8, b & 255].join('.');
  }
  // The zero IPv4-mapped address may be compressed differently by URL.
  return canonical === '::ffff:0:0' ? '0.0.0.0' : canonical;
}
function ipBucket(ip) {
  if (isIP(ip) === 4) return ip;
  const [left, right] = ip.split('::');
  const a = left ? left.split(':') : [], b = right ? right.split(':') : [];
  const groups = right === undefined ? a : [...a, ...Array(8 - a.length - b.length).fill('0'), ...b];
  return groups.slice(0, 4).map(x => x.padStart(4, '0')).join(':') + '::/64';
}
function singleHeader(req, name) {
  const values = [];
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    if (req.rawHeaders[i].toLowerCase() === name) values.push(req.rawHeaders[i+1]);
  }
  return values.length === 1 ? values[0] : null;
}
function loadOperatorHttpConfig(env = process.env) {
  const enabled = env.REGISTRY_OPERATOR_API_ENABLED || '0';
  if (!['0','1'].includes(enabled)) throw new Error('Invalid operator API enable flag');
  if (enabled === '0') return { enabled: false };
  const mode = env.REGISTRY_OPERATOR_INGRESS || 'proxy';
  const raw = env.REGISTRY_OPERATOR_ORIGIN || '';
  let origin;
  try { origin = new URL(raw); } catch { throw new Error('Operator origin required'); }
  if (origin.origin !== raw || origin.username || origin.password || origin.pathname !== '/') throw new Error('Invalid operator origin');
  if (mode === 'loopback') {
    if (!['test','development'].includes(env.NODE_ENV) || env.HOST !== '127.0.0.1' || origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' || Number(origin.port || 80) !== Number(env.PORT || 8080)) {
      throw new Error('Operator loopback mode requires isolated development/test listener');
    }
    return { enabled: true, mode, origin: raw, host: origin.host, secure: false, proxies: new Set() };
  }
  if (mode !== 'proxy' || origin.protocol !== 'https:') throw new Error('Operator API requires HTTPS proxy ingress');
  const proxies = (env.REGISTRY_OPERATOR_TRUSTED_PROXIES || '').split(',').map(x => normalizeIp(x.trim()));
  if (!proxies.length || proxies.some(x => !x || x === '0.0.0.0' || x === '::')) throw new Error('Explicit trusted proxy IPs required');
  return { enabled: true, mode, origin: raw, host: origin.host, secure: true, proxies: new Set(proxies) };
}
function sourceIp(req, config) {
  const peer = normalizeIp(req.socket.remoteAddress);
  if (singleHeader(req, 'host') !== config.host) return null;
  if (config.mode === 'loopback') return peer === '127.0.0.1' ? peer : null;
  if (!config.proxies.has(peer) || singleHeader(req, 'x-forwarded-proto') !== 'https') return null;
  // Exactly one overwritten address, never a caller-supplied chain.
  return normalizeIp(singleHeader(req, 'x-forwarded-for'));
}
function originAllowed(req, config, mutation) {
  const origin = singleHeader(req, 'origin');
  if (req.headers.origin !== undefined && origin !== config.origin) return false;
  if (req.headers['sec-fetch-site'] !== undefined && singleHeader(req, 'sec-fetch-site') !== 'same-origin') return false;
  return !mutation || (origin === config.origin && singleHeader(req, 'x-operator-request') === '1');
}
function rateKey(scope, value) {
  return createHash('sha256').update(`peermesh/operator/rate/v1\0${scope}\0${value}`).digest('hex');
}
module.exports = { normalizeIp, ipBucket, singleHeader, loadOperatorHttpConfig, sourceIp, originAllowed, rateKey };
