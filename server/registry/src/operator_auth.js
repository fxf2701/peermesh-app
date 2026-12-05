const { randomUUID, randomBytes } = require("node:crypto");
const { createPasswordService, validatePassword, DUMMY_HASH } = require("./operator_passwords");
const { generateRecoveryCodes, recoveryDigest, sessionDigest, csrfToken, verifyCsrf } = require("./operator_recovery");

function normalizeUsername(value) {
  return typeof value === "string" && /^[a-zA-Z0-9_.-]{3,32}$/.test(value) ? value.toLowerCase() : null;
}

// Internal service only. E1-B must enforce request limits, CSRF/origin checks,
// cookie handling, public error mapping, and no-store responses before routing it.
function createOperatorAuth(store, { passwords = createPasswordService(), clock = () => Math.floor(Date.now() / 1000) } = {}) {
  function session(token) {
    const digest = sessionDigest(token);
    return digest ? store.getSession(digest, clock()) : null;
  }
  async function checkPassword(account, password) {
    const ok = await passwords.verify(password, account?.password_hash || DUMMY_HASH);
    return !!account && account.status === "active" && ok;
  }
  return {
    async register(username, password) {
      username = normalizeUsername(username);
      if (!username || !validatePassword(password)) return { ok: false, code: "invalid_input" };
      const passwordHash = await passwords.hash(password);
      const id = randomUUID();
      const { codes, digests } = generateRecoveryCodes();
      if (!store.createAccount({ id, username, passwordHash, digests, now: clock() })) return { ok: false, code: "username_unavailable" };
      return { ok: true, operator: { id, username }, recoveryCodes: codes };
    },
    async login(username, password) {
      const name = normalizeUsername(username);
      const account = name && store.findByUsername(name);
      if (!await checkPassword(account, password)) return { ok: false, code: "invalid_credentials" };
      const token = randomBytes(32).toString("hex");
      const now = clock();
      const expiresAt = now + 8 * 3600;
      if (!store.createSession({ id: account.operator_id, version: account.auth_version, digest: sessionDigest(token), now, expiresAt })) {
        return { ok: false, code: "session_unavailable" };
      }
      return { ok: true, token, csrf: csrfToken(token), expiresAt, operator: { id: account.operator_id, username: account.username } };
    },
    authenticate(token) { return session(token); },
    csrfForSession(token) { return session(token) ? csrfToken(token) : null; },
    verifyCsrf(token, supplied) { return !!session(token) && verifyCsrf(token, supplied); },
    logout(token) {
      const digest = sessionDigest(token);
      return !!digest && store.logout(digest, clock());
    },
    async recover(username, code, newPassword) {
      const name = normalizeUsername(username);
      const digest = recoveryDigest(code);
      if (!name || !digest || !validatePassword(newPassword)) return { ok: false, code: "invalid_input" };
      const account = store.findByUsername(name);
      // Perform the KDF for well-formed requests even when the account/code is wrong.
      // The API must rate-limit these operations before invoking the service.
      const passwordHash = await passwords.hash(newPassword);
      if (!account || account.status !== "active" || !store.recoverPassword({ id: account.operator_id,
        version: account.auth_version, generation: account.recovery_generation, digest, passwordHash, now: clock() })) {
        return { ok: false, code: "invalid_recovery" };
      }
      return { ok: true };
    },
    async changePassword(token, currentPassword, newPassword) {
      const active = session(token);
      if (!active || !validatePassword(newPassword)) return { ok: false, code: "invalid_input" };
      const account = store.findById(active.operator_id);
      if (!await checkPassword(account, currentPassword)) return { ok: false, code: "invalid_credentials" };
      const passwordHash = await passwords.hash(newPassword);
      return store.changePassword({ id: account.operator_id, version: active.auth_version, session: sessionDigest(token), passwordHash, now: clock() })
        ? { ok: true } : { ok: false, code: "session_unavailable" };
    },
    async regenerateRecoveryCodes(token, password) {
      const active = session(token);
      if (!active) return { ok: false, code: "invalid_credentials" };
      const account = store.findById(active.operator_id);
      if (!await checkPassword(account, password)) return { ok: false, code: "invalid_credentials" };
      const { codes, digests } = generateRecoveryCodes();
      return store.regenerateCodes({ id: account.operator_id, version: active.auth_version, generation: account.recovery_generation,
        session: sessionDigest(token), digests, now: clock() }) ? { ok: true, recoveryCodes: codes } : { ok: false, code: "session_unavailable" };
    },
  };
}

module.exports = { createOperatorAuth, normalizeUsername };
