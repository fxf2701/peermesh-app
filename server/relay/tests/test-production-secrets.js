#!/usr/bin/env node
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const root = path.resolve(__dirname, "..");
const template = fs.readFileSync(path.join(root, ".env.example"), "utf8");
const script = path.join(root, "scripts/generate-production-secrets.js");
function run(input) { return spawnSync(process.execPath, [script], { input, encoding: "utf8" }); }
function generate() {
  const result = run(template);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert(!result.stdout.includes("CHANGE_ME"));
  return Object.fromEntries(result.stdout.split(/\r?\n/).filter(line => /^[A-Z][A-Z0-9_]*=/.test(line)).map(line => [line.slice(0,line.indexOf("=")),line.slice(line.indexOf("=")+1)]));
}
const a = generate(), b = generate();
const keys = ["POSTGRES_PASSWORD","REQUEST_SIGNATURE_SECRET","AUDIT_LOG_SECRET","CLIENT_RELAY_SESSION_BINDING_SECRET","BANLIST_IMPORT_HMAC_SECRET","GF_SECURITY_ADMIN_PASSWORD"];
for (const key of keys) { assert.match(a[key], /^[0-9a-f]{64}$/); assert.notEqual(a[key], b[key]); }
assert.equal(new Set(keys.map(k => a[k])).size, keys.length);
assert.equal(a.DATABASE_URL, `postgres://postgres:${a.POSTGRES_PASSWORD}@postgres:5432/relay`);
assert.match(a.RELAY_SELF_ID, /^relay-[0-9a-f-]{36}$/); assert.equal(a.FEDERATION_SELF_ID,a.RELAY_SELF_ID); assert.notEqual(a.RELAY_SELF_ID,b.RELAY_SELF_ID);
for (const key of ["REGISTRY_HEARTBEAT_ENABLED","REGISTRY_FEDERATION_SESSIONS_ENABLED","REGISTRY_CLIENT_ACCESS_GRANTS_ENABLED","CLIENT_RELAY_SESSIONS_ENABLED"]) assert.equal(a[key], "0");
for (const key of ["REGISTRY_URL","REGISTRY_SHARED_SECRET","REGISTRY_FEDERATION_SESSION_SIGNING_SECRET","REGISTRY_CLIENT_ACCESS_GRANT_SIGNING_SECRET","REGISTRY_ADVERTISED_ENDPOINT","FEDERATION_PEERS","FEDERATION_SELF_URL"]) assert.equal(a[key], "");
assert.equal(a.REQUEST_SIGNATURE_REQUIRED,"1"); assert.equal(a.NODE_ENV,"production");
for (const bad of [template.replace("REGISTRY_HEARTBEAT_ENABLED=0","REGISTRY_HEARTBEAT_ENABLED=1"),template+"\nPORT=8080\n",template.replace("POSTGRES_PASSWORD=CHANGE_ME","POSTGRES_PASSWORD=already_set")]) {const r=run(bad); assert.notEqual(r.status,0); assert.equal(r.stdout,"");}
console.log("[PASS] Local secrets, database URL, unique identity and standalone defaults");
console.log("[PASS] Unsafe template/duplicate assignments rejected without output");
