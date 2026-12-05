const { randomUUID } = require('node:crypto');
const { createOperatorRateLimits } = require('./operator_rate_limits');
const { normalizeIp, ipBucket } = require('./operator_http_security');
const { isUuid, validateRegistration, generateChallenge, encodeCursor, decodeCursor } = require('./relay_registration_validation');

const LIMITS = Object.freeze({ ttl: 600, ownerPending: 3, globalPending: 1000, retained: 10000,
  ownerAttempts: 10, ipAttempts: 20, globalAttempts: 120, window: 3600, retention: 86400, batch: 100, page: 50 });
const MODES = Object.freeze(['open', 'approval_required', 'closed']);
const REASONS = Object.freeze(['maintenance', 'capacity', 'abuse_prevention', 'policy_review', 'reopen_admission', 'operational_change']);
const fail = (code, retryAfter) => retryAfter === undefined ? { ok: false, code } : { ok: false, code, retryAfter };

function migrateRelayRegistrationSchema(db) {
  db.transaction(() => db.exec(`
    CREATE TABLE IF NOT EXISTS relay_admission_policy (
      singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
      mode TEXT NOT NULL CHECK(mode IN ('open','approval_required','closed')),
      revision INTEGER NOT NULL CHECK(revision >= 1),
      updated_at INTEGER NOT NULL,
      updated_by TEXT NOT NULL
    );
    INSERT INTO relay_admission_policy(singleton,mode,revision,updated_at,updated_by)
      VALUES(1,'open',1,0,'system:migration') ON CONFLICT(singleton) DO NOTHING;
    CREATE TABLE IF NOT EXISTS relay_registrations (
      registration_id TEXT PRIMARY KEY NOT NULL,
      operator_id TEXT NOT NULL REFERENCES operator_accounts(operator_id) ON DELETE RESTRICT,
      endpoint_profile TEXT NOT NULL CHECK(endpoint_profile IN ('domain_https','public_ip_https','public_ip_http')),
      hostname TEXT,
      public_port INTEGER NOT NULL CHECK(typeof(public_port) = 'integer' AND public_port BETWEEN 1 AND 65535),
      client_request_id TEXT NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('pending_authorization','cancelled','expired')),
      challenge_digest TEXT UNIQUE,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL CHECK(expires_at > created_at),
      terminal_at INTEGER,
      admission_revision_at_creation INTEGER NOT NULL CHECK(admission_revision_at_creation >= 1),
      UNIQUE(operator_id, client_request_id),
      CHECK((endpoint_profile = 'domain_https' AND hostname IS NOT NULL) OR (endpoint_profile <> 'domain_https' AND hostname IS NULL)),
      CHECK((state = 'pending_authorization' AND terminal_at IS NULL AND challenge_digest IS NOT NULL AND length(challenge_digest) = 64 AND challenge_digest NOT GLOB '*[^0-9a-f]*')
        OR (state IN ('cancelled','expired') AND terminal_at IS NOT NULL AND challenge_digest IS NULL))
    );
    CREATE INDEX IF NOT EXISTS idx_relay_registration_owner_time ON relay_registrations(operator_id,created_at DESC,registration_id DESC);
    CREATE INDEX IF NOT EXISTS idx_relay_registration_expiry ON relay_registrations(state,expires_at);
    CREATE INDEX IF NOT EXISTS idx_relay_registration_owner_pending ON relay_registrations(operator_id,state,expires_at);
    CREATE INDEX IF NOT EXISTS idx_relay_registration_domain ON relay_registrations(operator_id,hostname,public_port,state,expires_at);
    CREATE INDEX IF NOT EXISTS idx_relay_registration_terminal ON relay_registrations(terminal_at) WHERE terminal_at IS NOT NULL;
  `)).immediate();
}

function createRelayRegistrationStore(db, { clock = () => Math.floor(Date.now()/1000) } = {}) {
  const q = sql => db.prepare(sql);
  const limits = createOperatorRateLimits(db);
  const session = q(`SELECT a.operator_id FROM operator_sessions s JOIN operator_accounts a ON a.operator_id=s.operator_id
    WHERE s.session_digest=? AND s.revoked_at IS NULL AND s.expires_at>? AND a.status='active' AND s.auth_version=a.auth_version`);
  const policy = q('SELECT mode,revision,updated_at,updated_by FROM relay_admission_policy WHERE singleton=1');
  const setPolicy = q('UPDATE relay_admission_policy SET mode=?,revision=revision+1,updated_at=?,updated_by=? WHERE singleton=1 AND revision=?');
  const byId = q('SELECT * FROM relay_registrations WHERE operator_id=? AND registration_id=?');
  const requestId = q('SELECT 1 FROM relay_registrations WHERE operator_id=? AND client_request_id=?');
  const duplicateDomain = q(`SELECT 1 FROM relay_registrations WHERE operator_id=? AND hostname=? AND public_port=? AND state='pending_authorization' AND expires_at>? LIMIT 1`);
  const countOwner = q(`SELECT count(*) AS n FROM relay_registrations WHERE operator_id=? AND state='pending_authorization' AND expires_at>?`);
  const countGlobal = q(`SELECT count(*) AS n FROM relay_registrations WHERE state='pending_authorization' AND expires_at>?`);
  const countAll = q('SELECT count(*) AS n FROM relay_registrations');
  const insert = q(`INSERT INTO relay_registrations(registration_id,operator_id,endpoint_profile,hostname,public_port,client_request_id,state,challenge_digest,created_at,updated_at,expires_at,admission_revision_at_creation)
    VALUES(?,?,?,?,?,?,'pending_authorization',?,?,?,?,?)`);
  const transition = q(`UPDATE relay_registrations SET state=?,challenge_digest=NULL,terminal_at=?,updated_at=? WHERE registration_id=? AND state='pending_authorization'`);
  const due = q(`SELECT registration_id,expires_at FROM relay_registrations WHERE state='pending_authorization' AND expires_at<=? ORDER BY expires_at,registration_id LIMIT ?`);
  const prune = q(`DELETE FROM relay_registrations WHERE registration_id IN (SELECT registration_id FROM relay_registrations WHERE terminal_at<=? ORDER BY terminal_at,registration_id LIMIT ?)`);
  const audit = q(`INSERT INTO registry_audit(actor,action,resource_type,resource_id,result,reason,created_at) VALUES(?,?,?,?,'success',?,?)`);
  const firstPage = q('SELECT * FROM relay_registrations WHERE operator_id=? ORDER BY created_at DESC,registration_id DESC LIMIT ?');
  const nextPage = q('SELECT * FROM relay_registrations WHERE operator_id=? AND (created_at,registration_id)<(?,?) ORDER BY created_at DESC,registration_id DESC LIMIT ?');
  function owner(digest, now) {
    return typeof digest === 'string' && /^[0-9a-f]{64}$/.test(digest) ? session.get(digest, now)?.operator_id : undefined;
  }
  function safe(row, now) {
    const expired = row.state === 'pending_authorization' && row.expires_at <= now;
    return { id: row.registration_id, endpoint_profile: row.endpoint_profile, hostname: row.hostname,
      public_port: row.public_port, state: expired ? 'expired' : row.state, created_at: row.created_at,
      expires_at: row.expires_at, updated_at: expired ? row.expires_at : row.updated_at };
  }
  function expire(row, now) {
    if (transition.run('expired', row.expires_at, row.expires_at, row.registration_id).changes)
      audit.run('system:registration-expiry', 'relay_registration_expired', 'relay_registration', row.registration_id, null, now);
  }
  function cleanup(now) {
    const rows = due.all(now, LIMITS.batch);
    for (const row of rows) expire(row, now);
    return { expired: rows.length, pruned: prune.run(now - LIMITS.retention, LIMITS.batch).changes };
  }
  const create = db.transaction((digest, id, data) => {
    const now = clock();
    if (owner(digest, now) !== id) return fail('unauthenticated');
    const p = policy.get();
    if (p.mode === 'closed') return fail('admission_closed');
    cleanup(now);
    if (requestId.get(id, data.client_request_id)) return fail('request_replayed');
    if (data.hostname && duplicateDomain.get(id, data.hostname, data.public_port, now)) return fail('duplicate_registration');
    if (countOwner.get(id, now).n >= LIMITS.ownerPending || countGlobal.get(now).n >= LIMITS.globalPending) return fail('pending_limit', 60);
    if (countAll.get().n >= LIMITS.retained) return fail('registration_capacity', 60);
    const registrationId = randomUUID();
    const secret = generateChallenge();
    insert.run(registrationId,id,data.endpoint_profile,data.hostname,data.public_port,data.client_request_id,secret.digest,now,now,now+LIMITS.ttl,p.revision);
    audit.run('operator:' + id,'relay_registration_created','relay_registration',registrationId,null,now);
    return { ok:true, registration:safe(byId.get(id, registrationId),now), challenge:secret.challenge };
  });
  const cancel = db.transaction((digest, registrationId) => {
    const now = clock(), id = owner(digest, now);
    if (!id) return fail('unauthenticated');
    if (!isUuid(registrationId)) return fail('not_found');
    const row = byId.get(id, registrationId);
    if (!row) return fail('not_found');
    if (row.state === 'expired' || (row.state === 'pending_authorization' && row.expires_at <= now)) {
      if (row.state === 'pending_authorization') expire(row, now);
      return fail('registration_expired');
    }
    if (row.state !== 'cancelled') {
      transition.run('cancelled',now,now,registrationId);
      audit.run('operator:' + id,'relay_registration_cancelled','relay_registration',registrationId,null,now);
    }
    return { ok:true, registration:safe(byId.get(id,registrationId),now) };
  });
  const updatePolicy = db.transaction(({ mode, expectedRevision, actor, reason }) => {
    // Trusted internal Admin caller only; E1-D.2 owns Admin authentication and ingress.
    if (!MODES.includes(mode) || !Number.isSafeInteger(expectedRevision) || expectedRevision < 1 ||
        typeof actor !== 'string' || !actor.length || actor.length > 128 || /[\x00-\x1f\x7f]/.test(actor) ||
        !REASONS.includes(reason)) return fail('invalid_policy');
    const current = policy.get();
    if (current.revision !== expectedRevision) return fail('revision_conflict');
    if (current.mode !== mode) {
      const now = clock(), auditActor = 'admin:' + actor;
      setPolicy.run(mode,now,auditActor,expectedRevision);
      // Persist only an allowlisted reason category, never arbitrary text.
      audit.run(auditActor,'relay_admission_policy_changed','relay_admission_policy','1',`${current.mode} -> ${mode}; reason=${reason}`,now);
    }
    return { ok:true, policy:policy.get() };
  });
  return {
    getPolicy: () => policy.get(),
    updatePolicy: args => updatePolicy.immediate(args),
    create: ({ sessionDigest, sourceIp, body }) => {
      const now = clock(), id = owner(sessionDigest, now);
      if (!id) return fail('unauthenticated');
      const data = validateRegistration(body), ip = normalizeIp(sourceIp);
      if (!data || !ip) return fail('invalid_registration');
      // Commit quotas separately: business conflicts and transactional failures cannot refund attempts.
      const budget = limits.consume([
        ['relay-registration-global','all',LIMITS.globalAttempts,LIMITS.window],
        ['relay-registration-ip',ipBucket(ip),LIMITS.ipAttempts,LIMITS.window],
        ['relay-registration-owner',id,LIMITS.ownerAttempts,LIMITS.window],
      ],now);
      if (!budget.ok) return fail('rate_limited',budget.retryAfter);
      return create.immediate(sessionDigest,id,data);
    },
    detail: (digest, registrationId) => {
      const now=clock(), id=owner(digest,now);
      if (!id) return fail('unauthenticated');
      const row = isUuid(registrationId) ? byId.get(id,registrationId) : null;
      return row ? { ok:true, registration:safe(row,now) } : fail('not_found');
    },
    list: (digest, cursor = null) => {
      const now=clock(), id=owner(digest,now);
      if (!id) return fail('unauthenticated');
      const pos = cursor === null ? null : decodeCursor(cursor);
      if (cursor !== null && !pos) return fail('invalid_cursor');
      const rows = pos ? nextPage.all(id,pos.created_at,pos.id,LIMITS.page+1) : firstPage.all(id,LIMITS.page+1);
      const registrations = rows.slice(0,LIMITS.page).map(row=>safe(row,now));
      return { ok:true, registrations, next_cursor:rows.length>LIMITS.page ? encodeCursor(registrations.at(-1)) : null, admission_mode:policy.get().mode };
    },
    cancel: (digest, registrationId) => cancel.immediate(digest,registrationId),
    cleanup: () => db.transaction(() => cleanup(clock())).immediate(),
  };
}
module.exports = { LIMITS, MODES, REASONS, migrateRelayRegistrationSchema, createRelayRegistrationStore };
