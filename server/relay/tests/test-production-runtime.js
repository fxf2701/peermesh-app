#!/usr/bin/env node
"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const validator = path.resolve(__dirname, "../scripts/check-production-config.js");
const password = "synthetic-db-secret";
const sample = {
  services: {
    postgres: { environment: { POSTGRES_PASSWORD: password } },
    relay: {
      user: "20002:20002",
      environment: {
        PORT: "8080", NODE_ENV: "production", DATA_DIR: "/app/data",
        ADMIN_AUTH_FILE: "/app/admin-secrets/admin_auth.json",
        ALLOW_UNSIGNED_DEV_REQUESTS: "0", REQUEST_SIGNATURE_SECRET: "synthetic-request-secret",
        DATABASE_URL: `postgres://postgres:${password}@postgres:5432/relay`,
        REGISTRY_HEARTBEAT_ENABLED: "0", REGISTRY_FEDERATION_SESSIONS_ENABLED: "0",
        REGISTRY_CLIENT_ACCESS_GRANTS_ENABLED: "0", CLIENT_RELAY_SESSIONS_ENABLED: "0",
      },
      ports: [{ target: 8080, published: "18080", host_ip: "127.0.0.1" }],
    },
  },
};
function run(data) {
  return spawnSync(process.execPath, [validator], { input: JSON.stringify(data), encoding: "utf8" });
}
let result = run(sample);
assert.equal(result.status, 0, result.stderr);
assert.match(result.stdout, /configuration: PASS/);
const cases = [
  s => { s.services.relay.user = "0:0"; },
  s => { s.services.relay.environment.PORT = "18080"; },
  s => { s.services.relay.environment.NODE_ENV = "development"; },
  s => { s.services.relay.environment.DATA_DIR = "/tmp"; },
  s => { s.services.relay.environment.ADMIN_AUTH_FILE = "/wrong"; },
  s => { s.services.relay.environment.ALLOW_UNSIGNED_DEV_REQUESTS = "1"; },
  s => { s.services.relay.environment.REQUEST_SIGNATURE_SECRET = "CHANGE_ME"; },
  s => { s.services.postgres.environment.POSTGRES_PASSWORD = "different-secret"; },
  s => { s.services.relay.environment.DATABASE_URL = "invalid-secret-url"; },
  s => { s.services.postgres.ports = [{ target: 5432, published: "5432" }]; },
  s => { s.services.relay.ports[0].published = "0"; },
  s => { s.services.relay.ports[0].target = 18080; },
  s => { s.services.relay.environment.REGISTRY_HEARTBEAT_ENABLED = "1"; },
  s => { s.services.relay.environment.REGISTRY_FEDERATION_SESSIONS_ENABLED = "1"; },
  s => { s.services.relay.environment.REGISTRY_CLIENT_ACCESS_GRANTS_ENABLED = "1"; },
  s => { s.services.relay.environment.CLIENT_RELAY_SESSIONS_ENABLED = "1"; },
];
for (const change of cases) {
  const invalid = structuredClone(sample);
  change(invalid);
  result = run(invalid);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /\[RELAY PREFLIGHT\] FAIL:/);
  assert.equal(result.stdout, "");
  assert(!/synthetic-db-secret|synthetic-request-secret|different-secret|invalid-secret-url/.test(result.stderr));
}
const managed = structuredClone(sample);
Object.assign(managed.services.relay.environment, {
  REGISTRY_HEARTBEAT_ENABLED: "1", REGISTRY_FEDERATION_SESSIONS_ENABLED: "1",
  REGISTRY_CLIENT_ACCESS_GRANTS_ENABLED: "1", CLIENT_RELAY_SESSIONS_ENABLED: "1",
  REGISTRY_URL: "https://registry.example.test", REGISTRY_SHARED_SECRET: "synthetic-registry",
  REGISTRY_FEDERATION_SESSION_SIGNING_SECRET: "synthetic-federation",
  REGISTRY_CLIENT_ACCESS_GRANT_SIGNING_SECRET: "synthetic-client", CLIENT_RELAY_SESSION_BINDING_SECRET: "synthetic-binding",
});
assert.equal(run(managed).status, 0);
console.log(`[PASS] Effective Compose config: standalone and managed fixtures; ${cases.length} invalid cases rejected without secret logging`);
