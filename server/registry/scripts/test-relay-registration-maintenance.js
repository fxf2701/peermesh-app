const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const Database = require('better-sqlite3');
const { fixture, sleep, PASS } = require('./operator-portal-test-fixture');

// Exercise the actual 60-second runtime timer, not store.cleanup() or a read API's
// logical expiry. All timestamp edits are confined to a disposable test DB.
test('runtime maintenance expires and prunes registrations with feature gate disabled',
  { timeout: 100000 }, async () => fixture(async ({ base, dir, start }) => {
    await start(true);
    const root = '/operator/api/registrations';
    const auth = '/operator/api/auth/';
    let cookie, csrf;
    async function post(route, body, status) {
      const response = await fetch(base + route, {
        method: 'POST', headers: { origin: base, 'Content-Type': 'application/json',
          'X-Operator-Request': '1', ...(cookie ? { cookie, 'X-CSRF-Token': csrf } : {}) },
        body: JSON.stringify(body), signal: AbortSignal.timeout(5000)
      });
      // Do not print response bodies (create returns a secret).
      assert.equal(response.status, status, route);
      return { response, data: await response.json() };
    }
    await post(auth + 'register', { username: 'maintenance.fixture', password: PASS }, 201);
    const login = await post(auth + 'login', { username: 'maintenance.fixture', password: PASS }, 200);
    cookie = login.response.headers.get('set-cookie').split(';')[0];
    csrf = login.data.csrf_token;
    async function create() {
      return (await post(root, { client_request_id: randomUUID(),
        endpoint_profile: 'public_ip_https', public_port: 443 }, 201)).data.registration.id;
    }
    const due = await create(), old = await create(), live = await create();
    await post(root + '/' + old + '/cancel', {}, 200);
    const file = path.join(dir, 'registry.sqlite');
    const now = Math.floor(Date.now() / 1000);
    const db = new Database(file, { fileMustExist: true });
    try {
      db.transaction(() => {
        assert.equal(db.prepare('UPDATE relay_registrations SET created_at=?,updated_at=?,expires_at=? WHERE registration_id=? AND state=\'pending_authorization\'')
          .run(now - 601, now - 601, now - 1, due).changes, 1);
        assert.equal(db.prepare('UPDATE relay_registrations SET created_at=?,updated_at=?,expires_at=?,terminal_at=? WHERE registration_id=? AND state=\'cancelled\'')
          .run(now - 87010, now - 86410, now - 86410, now - 86410, old).changes, 1);
      }).immediate();
    } finally { db.close(); }
    // No create/cancel or cleanup call after fixture timestamps are set.
    // Restart with public feature off; the maintenance timer must still run.
    await start(false);
    const read = new Database(file, { readonly: true, fileMustExist: true });
    try {
      const row = read.prepare('SELECT state,challenge_digest IS NULL AS digest_cleared,terminal_at,expires_at FROM relay_registrations WHERE registration_id=?');
      const audit = read.prepare("SELECT count(*) AS n FROM registry_audit WHERE resource_id=? AND action=?");
      assert.equal(row.get(due).state, 'pending_authorization');
      assert.equal(row.get(due).digest_cleared, 0);
      assert.equal(row.get(old).state, 'cancelled');
      assert.equal(audit.get(due, 'relay_registration_expired').n, 0);
      const deadline = Date.now() + 75000;
      while (Date.now() < deadline) {
        if (row.get(due)?.state === 'expired' && !row.get(old)) break;
        await sleep(500);
      }
      const expired = row.get(due);
      assert.equal(expired?.state, 'expired', 'runtime timer did not persist expiry');
      assert.equal(expired.digest_cleared, 1);
      assert.equal(expired.terminal_at, expired.expires_at);
      assert.equal(row.get(old), undefined, 'runtime timer did not prune retained terminal record');
      assert.equal(audit.get(due, 'relay_registration_expired').n, 1);
      assert.equal(audit.get(old, 'relay_registration_cancelled').n, 1, 'pruning must retain audit');
      assert.equal(row.get(live).state, 'pending_authorization');
      assert.equal(row.get(live).digest_cleared, 0);
      assert.equal(read.prepare('SELECT count(*) AS n FROM relays').get().n, 0);
      assert.equal(read.prepare('SELECT count(*) AS n FROM operator_accounts').get().n, 1);
      assert.equal(read.pragma('quick_check', { simple: true }), 'ok');
      assert.equal((await fetch(base + '/healthz', { signal: AbortSignal.timeout(5000) })).status, 200);
    } finally { read.close(); }
  }));
