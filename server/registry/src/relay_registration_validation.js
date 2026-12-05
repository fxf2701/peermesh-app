const { isIP } = require('node:net');
const { domainToASCII } = require('node:url');
const { createHash, randomBytes } = require('node:crypto');

const PROFILES = Object.freeze(['domain_https', 'public_ip_https', 'public_ip_http']);
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SPECIAL_SUFFIXES = ['localhost', 'local', 'internal', 'test', 'example', 'invalid', 'onion', 'alt', 'home.arpa', 'in-addr.arpa', 'ip6.arpa', 'example.com', 'example.net', 'example.org'];
function isUuid(value) { return typeof value === 'string' && UUID_V4.test(value); }
function normalizeHostname(value) {
  if (typeof value !== 'string' || value.length > 254 || !/^[A-Za-z0-9.-]+$/.test(value)) return null;
  const host = value.toLowerCase().replace(/\.$/, '');
  const labels = host.split('.');
  if (host.length > 253 || labels.length < 2 || labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return null;
  // WHATWG normalization detects alternate IPv4 spellings; IDN must be valid ASCII A-labels.
  if (isIP(host) || domainToASCII(host) !== host || SPECIAL_SUFFIXES.some(s => host === s || host.endsWith('.' + s))) return null;
  return host;
}
function validateRegistration(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(k => !['client_request_id', 'endpoint_profile', 'public_port', 'hostname'].includes(k)) ||
      !isUuid(body.client_request_id) || !PROFILES.includes(body.endpoint_profile) ||
      !Number.isInteger(body.public_port) || body.public_port < 1 || body.public_port > 65535) return null;
  const domain = body.endpoint_profile === 'domain_https';
  const hostname = domain ? normalizeHostname(body.hostname) : null;
  if (domain ? !hostname : Object.hasOwn(body, 'hostname')) return null;
  return { client_request_id: body.client_request_id, endpoint_profile: body.endpoint_profile, public_port: body.public_port, hostname };
}
function challengeDigest(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value) || Buffer.from(value, 'base64url').toString('base64url') !== value) return null;
  return createHash('sha256').update('peermesh/relay-registration/challenge/v1\0').update(value).digest('hex');
}
function generateChallenge() {
  const challenge = randomBytes(32).toString('base64url');
  return { challenge, digest: challengeDigest(challenge) };
}
function encodeCursor(row) { return Buffer.from(JSON.stringify([row.created_at, row.id])).toString('base64url'); }
function decodeCursor(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (!Array.isArray(decoded) || decoded.length !== 2 || !Number.isSafeInteger(decoded[0]) || decoded[0] < 0 || !isUuid(decoded[1])) return null;
    const result = { created_at: decoded[0], id: decoded[1] };
    return encodeCursor(result) === value ? result : null;
  } catch { return null; }
}
module.exports = { PROFILES, isUuid, normalizeHostname, validateRegistration, challengeDigest, generateChallenge, encodeCursor, decodeCursor };
