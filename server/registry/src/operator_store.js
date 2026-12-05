// The store accepts only credential hashes/digests, never browser tokens or passwords.
function migrateOperatorSchema(db) {
  db.transaction(() => db.exec(`
    CREATE TABLE IF NOT EXISTS operator_accounts (
      operator_id TEXT PRIMARY KEY NOT NULL,
      username TEXT NOT NULL COLLATE NOCASE UNIQUE,
      password_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended')),
      auth_version INTEGER NOT NULL DEFAULT 1 CHECK(auth_version >= 1),
      recovery_generation INTEGER NOT NULL DEFAULT 1 CHECK(recovery_generation >= 1),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS operator_sessions (
      session_digest TEXT PRIMARY KEY NOT NULL,
      operator_id TEXT NOT NULL REFERENCES operator_accounts(operator_id) ON DELETE CASCADE,
      auth_version INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL CHECK(expires_at > created_at),
      revoked_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_operator_sessions_owner ON operator_sessions(operator_id);
    CREATE INDEX IF NOT EXISTS idx_operator_sessions_expiry ON operator_sessions(expires_at);
    CREATE TABLE IF NOT EXISTS operator_recovery_codes (
      code_id INTEGER PRIMARY KEY,
      operator_id TEXT NOT NULL REFERENCES operator_accounts(operator_id) ON DELETE CASCADE,
      code_digest TEXT NOT NULL,
      generation INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      consumed_at INTEGER,
      revoked_at INTEGER,
      UNIQUE(operator_id, code_digest)
    );
    CREATE INDEX IF NOT EXISTS idx_operator_recovery_owner ON operator_recovery_codes(operator_id, generation);
  `)).immediate();
}

function createOperatorStore(db) {
  const q = (sql) => db.prepare(sql);
  const byId = q("SELECT * FROM operator_accounts WHERE operator_id = ?");
  const byName = q("SELECT * FROM operator_accounts WHERE username = ?");
  const insertAccount = q(`INSERT INTO operator_accounts(operator_id, username, password_hash, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT(username) DO NOTHING`);
  const insertCode = q(`INSERT INTO operator_recovery_codes(operator_id, code_digest, generation, created_at) VALUES (?, ?, ?, ?)`);
  const insertSession = q(`INSERT INTO operator_sessions(session_digest, operator_id, auth_version, created_at, expires_at) VALUES (?, ?, ?, ?, ?)`);
  const getSession = q(`SELECT s.operator_id, a.username, s.auth_version, s.created_at, s.expires_at
    FROM operator_sessions s JOIN operator_accounts a ON a.operator_id = s.operator_id
    WHERE s.session_digest = ? AND s.revoked_at IS NULL AND s.expires_at > ?
      AND a.status = 'active' AND s.auth_version = a.auth_version`);
  const revokeSessions = q("UPDATE operator_sessions SET revoked_at = ? WHERE operator_id = ? AND revoked_at IS NULL");
  const revokeSession = q("UPDATE operator_sessions SET revoked_at = ? WHERE session_digest = ? AND revoked_at IS NULL");
  const activeSessionCount = q("SELECT count(*) AS n FROM operator_sessions WHERE operator_id = ? AND revoked_at IS NULL AND expires_at > ?");
  const activeCode = q(`SELECT code_id FROM operator_recovery_codes WHERE operator_id = ? AND code_digest = ?
    AND generation = ? AND consumed_at IS NULL AND revoked_at IS NULL`);
  const consumeCode = q("UPDATE operator_recovery_codes SET consumed_at = ? WHERE code_id = ? AND consumed_at IS NULL AND revoked_at IS NULL");
  const replacePassword = q("UPDATE operator_accounts SET password_hash = ?, auth_version = auth_version + 1, updated_at = ? WHERE operator_id = ?");
  const revokeCodes = q("UPDATE operator_recovery_codes SET revoked_at = ? WHERE operator_id = ? AND consumed_at IS NULL AND revoked_at IS NULL");
  const nextGeneration = q("UPDATE operator_accounts SET recovery_generation = recovery_generation + 1, updated_at = ? WHERE operator_id = ?");
  const updateStatus = q("UPDATE operator_accounts SET status = ?, auth_version = auth_version + 1, updated_at = ? WHERE operator_id = ?");
  const pruneSessions = q("DELETE FROM operator_sessions WHERE session_digest IN (SELECT session_digest FROM operator_sessions WHERE expires_at <= ? OR revoked_at IS NOT NULL LIMIT ?)");
  const pruneCodes = q("DELETE FROM operator_recovery_codes WHERE code_id IN (SELECT code_id FROM operator_recovery_codes WHERE (consumed_at IS NOT NULL AND consumed_at <= ?) OR (revoked_at IS NOT NULL AND revoked_at <= ?) LIMIT ?)");
  function current(id, version) {
    const account = byId.get(id);
    return account && account.status === "active" && account.auth_version === version ? account : null;
  }
  function atomic(fn) { return (...args) => db.transaction(fn).immediate(...args); }
  function addCodes(id, generation, digests, now) {
    if (!Array.isArray(digests) || digests.length !== 10 || new Set(digests).size !== 10 ||
        digests.some((d) => typeof d !== "string" || !/^[0-9a-f]{64}$/.test(d))) throw new Error("Invalid recovery digests");
    for (const d of digests) insertCode.run(id, d, generation, now);
  }
  return {
    findByUsername: (name) => byName.get(name) || null,
    findById: (id) => byId.get(id) || null,
    createAccount: atomic(({ id, username, passwordHash, digests, now }) => {
      if (!insertAccount.run(id, username, passwordHash, now, now).changes) return false;
      addCodes(id, 1, digests, now);
      return true;
    }),
    createSession: atomic(({ id, version, digest, now, expiresAt }) => {
      if (!current(id, version)) return false;
      if (activeSessionCount.get(id, now).n >= 10) return false;
      insertSession.run(digest, id, version, now, expiresAt);
      return true;
    }),
    getSession: (digest, now) => getSession.get(digest, now) || null,
    logout: (digest, now) => !!revokeSession.run(now, digest).changes,
    recoverPassword: atomic(({ id, version, generation, digest, passwordHash, now }) => {
      const account = current(id, version);
      if (!account || account.recovery_generation !== generation) return false;
      const code = activeCode.get(id, digest, generation);
      if (!code || !consumeCode.run(now, code.code_id).changes) return false;
      replacePassword.run(passwordHash, now, id);
      revokeSessions.run(now, id);
      return true;
    }),
    changePassword: atomic(({ id, version, session, passwordHash, now }) => {
      if (!current(id, version) || getSession.get(session, now)?.operator_id !== id) return false;
      replacePassword.run(passwordHash, now, id);
      revokeSessions.run(now, id);
      return true;
    }),
    regenerateCodes: atomic(({ id, version, generation, session, digests, now }) => {
      const account = current(id, version);
      if (!account || account.recovery_generation !== generation || getSession.get(session, now)?.operator_id !== id) return false;
      revokeCodes.run(now, id);
      nextGeneration.run(now, id);
      addCodes(id, generation + 1, digests, now);
      return true;
    }),
    setStatus: atomic((id, status, now) => {
      if (!["active", "suspended"].includes(status)) throw new Error("Invalid operator status");
      const account = byId.get(id);
      if (!account) return false;
      if (account.status !== status) {
        updateStatus.run(status, now, id);
        revokeSessions.run(now, id);
      }
      return true;
    }),
    // Called by a bounded maintenance job in E1-B, not on each HTTP request.
    prune: atomic((now, limit = 500) => {
      if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new Error("Invalid cleanup limit");
      return { sessions: pruneSessions.run(now, limit).changes,
        recoveryCodes: pruneCodes.run(now - 86400 * 30, now - 86400 * 30, limit).changes };
    }),
  };
}

module.exports = { migrateOperatorSchema, createOperatorStore };
