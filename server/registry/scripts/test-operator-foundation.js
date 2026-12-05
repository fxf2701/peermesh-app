const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { openDatabase } = require("../src/db");
const { createOperatorStore, migrateOperatorSchema } = require("../src/operator_store");
const { createRegistryAdminAuth } = require("../src/admin_auth");
const { createOperatorAuth } = require("../src/operator_auth");
const { sessionDigest, recoveryDigest } = require("../src/operator_recovery");

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pm-operator-test-"));
  const filename = path.join(dir, "registry.sqlite");
  const handles = [];
  let now = 1700000000;
  const open = () => {
    const db = openDatabase(filename);
    handles.push(db);
    const store = createOperatorStore(db);
    return { db, store, auth: createOperatorAuth(store, { clock: () => now }) };
  };
  t.after(() => { for (const db of handles) if (db.open) db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { open, tick: (seconds) => { now += seconds; }, now: () => now };
}
const p1 = "first long test passphrase";
const p2 = "second long test passphrase";
const p3 = "third long test passphrase";

test("additive, repeatable schema; existing Relay row preserved; account creation atomic", (t) => {
  const f = fixture(t);
  const { db, store } = f.open();
  db.prepare("INSERT INTO relays(relay_id,public_key,endpoint,last_seen,created_at,updated_at) VALUES(?,?,?,?,?,?)")
    .run("legacy", "legacy-key", "https://relay.test", 1, 1, 1);
  // Simulate an existing Registry without operator tables, then reopen normally.
  db.exec("DROP TABLE relay_registrations; DROP TABLE relay_admission_policy; DROP TABLE operator_sessions; DROP TABLE operator_recovery_codes; DROP TABLE operator_accounts;");
  db.close();
  const next = f.open();
  migrateOperatorSchema(next.db);
  assert.equal(next.db.prepare("SELECT public_key FROM relays WHERE relay_id='legacy'").get().public_key, "legacy-key");
  assert.throws(() => next.store.createAccount({ id: "rollback", username: "rollback", passwordHash: "test-fixture", digests: [], now: f.now() }));
  assert.equal(next.store.findById("rollback"), null);
  assert.deepEqual(next.db.prepare("PRAGMA foreign_key_check").all(), []);
});

test("account ownership, case-insensitive uniqueness, persistent sessions, CSRF, logout and expiry", async (t) => {
  const f = fixture(t);
  const { db, store, auth } = f.open();
  const reg = await auth.register("Alice", p1);
  assert.equal(reg.ok, true);
  assert.equal(reg.recoveryCodes.length, 10);
  assert.equal((await auth.register("ALICE", p2)).code, "username_unavailable");
  const bob = await auth.register("Bob", p1);
  assert.notEqual(reg.operator.id, bob.operator.id);
  const row = store.findByUsername("ALICE");
  assert.notEqual(row.password_hash, p1);
  assert.match(row.password_hash, /^scrypt\$/);
  const codeRows = db.prepare("SELECT code_digest FROM operator_recovery_codes WHERE operator_id=?").all(reg.operator.id);
  assert.deepEqual(new Set(codeRows.map(r => r.code_digest)), new Set(reg.recoveryCodes.map(recoveryDigest)));
  assert.equal((await auth.login("alice", "wrong")).ok, false);
  assert.equal((await auth.login("absent", p1)).ok, false);
  const login = await auth.login("ALICE", p1);
  assert.equal(login.ok, true);
  assert.equal(login.recoveryCodes, undefined);
  assert.equal(db.prepare("SELECT session_digest FROM operator_sessions").get().session_digest, sessionDigest(login.token));
  assert.equal(auth.verifyCsrf(login.token, login.csrf), true);
  assert.equal(auth.verifyCsrf(login.token, "0".repeat(64)), false);
  const admin = createRegistryAdminAuth({ adminUsername: "alice", adminAllowPlaintextPassword: true,
    adminPasswordPlaintext: p1, adminSessionTtlSeconds: 600 });
  const adminToken = admin.login("alice", p1);
  assert.ok(adminToken);
  assert.equal(auth.authenticate(adminToken), null);
  assert.equal(admin.sessionForRequest({ headers: { cookie: `registry_admin_session=${login.token}` } }), null);
  assert.equal(admin.sessionForRequest({ headers: { cookie: `registry_operator_session=${adminToken}` } }), null);
  assert.ok(admin.sessionForRequest({ headers: { cookie: `registry_admin_session=${adminToken}` } }));
  admin.logout({ headers: { cookie: `registry_admin_session=${adminToken}` } });
  db.close();
  const reopened = f.open();
  assert.equal(reopened.auth.authenticate(login.token).operator_id, reg.operator.id);
  assert.equal(reopened.auth.csrfForSession(login.token), login.csrf);
  assert.equal(reopened.auth.logout(login.token), true);
  assert.equal(reopened.auth.authenticate(login.token), null);
  const again = await reopened.auth.login("alice", p1);
  f.tick(8 * 3600);
  assert.equal(reopened.auth.authenticate(again.token), null);
  assert.equal(reopened.store.prune(f.now()).sessions, 2);
});

test("recovery is atomic across DB connections; old sessions invalidated; rotation rejects old codes", async (t) => {
  const f = fixture(t);
  const a = f.open();
  const b = f.open();
  const reg = await a.auth.register("owner", p1);
  const login = await a.auth.login("owner", p1);
  const code = reg.recoveryCodes[0];
  const outcomes = await Promise.all([a.auth.recover("owner", code, p2), b.auth.recover("owner", code, p3)]);
  assert.equal(outcomes.filter(x => x.ok).length, 1);
  const winner = outcomes[0].ok ? p2 : p3;
  assert.equal(b.auth.authenticate(login.token), null);
  assert.equal((await a.auth.recover("owner", code, p1)).ok, false);
  const current = await a.auth.login("owner", winner);
  assert.equal(current.ok, true);
  const rotated = await a.auth.regenerateRecoveryCodes(current.token, winner);
  assert.equal(rotated.ok, true);
  assert.equal((await a.auth.recover("owner", reg.recoveryCodes[1], p1)).ok, false);
  assert.equal((await a.auth.recover("owner", rotated.recoveryCodes[0], p1)).ok, true);
  assert.equal(a.auth.authenticate(current.token), null);
  assert.equal((await a.auth.login("owner", p1)).ok, true);
});

test("password change revokes all sessions; suspension blocks login/recovery and resume does not restore sessions", async (t) => {
  const f = fixture(t);
  const { auth, store } = f.open();
  const reg = await auth.register("owner", p1);
  const a = await auth.login("owner", p1);
  const b = await auth.login("owner", p1);
  assert.equal((await auth.changePassword(a.token, "wrong", p2)).ok, false);
  assert.equal((await auth.changePassword(a.token, p1, p2)).ok, true);
  assert.equal(auth.authenticate(a.token), null);
  assert.equal(auth.authenticate(b.token), null);
  const c = await auth.login("owner", p2);
  assert.equal(c.ok, true);
  store.setStatus(reg.operator.id, "suspended", f.now());
  assert.equal(auth.authenticate(c.token), null);
  assert.equal((await auth.login("owner", p2)).ok, false);
  assert.equal((await auth.recover("owner", reg.recoveryCodes[0], p1)).ok, false);
  store.setStatus(reg.operator.id, "active", f.now());
  assert.equal(auth.authenticate(c.token), null);
  assert.equal((await auth.login("owner", p2)).ok, true);
});
