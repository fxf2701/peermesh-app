#!/usr/bin/env node
"use strict";
// stdin: release template; stdout: generated dotenv. No secret logging.
const fs = require("node:fs");
const crypto = require("node:crypto");
const random = () => crypto.randomBytes(32).toString("hex");
try {
  const template = fs.readFileSync(0, "utf8");
  const values = new Map();
  for (const line of template.split(/\r?\n/)) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (!match || values.has(match[1])) throw new Error("Invalid or duplicate template assignment");
    values.set(match[1], match[2]);
  }
  const password = random();
  const identity = `relay-${crypto.randomUUID()}`;
  const generated = {
    POSTGRES_PASSWORD: password,
    DATABASE_URL: `postgres://postgres:${password}@postgres:5432/relay`,
    REQUEST_SIGNATURE_SECRET: random(), AUDIT_LOG_SECRET: random(),
    CLIENT_RELAY_SESSION_BINDING_SECRET: random(), BANLIST_IMPORT_HMAC_SECRET: random(),
    GF_SECURITY_ADMIN_PASSWORD: random(), RELAY_SELF_ID: identity, FEDERATION_SELF_ID: identity,
  };
  const defaults = {
    PORT: "8080", NODE_ENV: "production", SERVER_MODE: "community",
    REQUEST_SIGNATURE_REQUIRED: "1", ALLOW_UNSIGNED_DEV_REQUESTS: "0",
    REGISTRY_HEARTBEAT_ENABLED: "0", REGISTRY_FEDERATION_SESSIONS_ENABLED: "0",
    REGISTRY_CLIENT_ACCESS_GRANTS_ENABLED: "0", CLIENT_RELAY_SESSIONS_ENABLED: "0",
    REGISTRY_URL: "", REGISTRY_SHARED_SECRET: "", REGISTRY_FEDERATION_SESSION_SIGNING_SECRET: "",
    REGISTRY_CLIENT_ACCESS_GRANT_SIGNING_SECRET: "", REGISTRY_ADVERTISED_ENDPOINT: "",
    FEDERATION_PEERS: "", FEDERATION_SELF_URL: "", ADMIN_AUTH_FILE: "/app/admin-secrets/admin_auth.json",
  };
  for (const [key, expected] of Object.entries(defaults)) {
    if (values.get(key) !== expected) throw new Error(`Unsafe fresh-install template default: ${key}`);
  }
  for (const key of Object.keys(generated)) {
    const expected = key === "DATABASE_URL" ? "postgres://postgres:CHANGE_ME@postgres:5432/relay" : "CHANGE_ME";
    if (values.get(key) !== expected) throw new Error(`Expected template placeholder: ${key}`);
  }
  const output = template.split(/\r?\n/).map(line => {
    const key = line.split("=")[0];
    return Object.hasOwn(generated, key) ? `${key}=${generated[key]}` : line;
  }).join("\n");
  if (/CHANGE_ME/.test(output)) throw new Error("Unresolved template placeholder");
  process.stdout.write(output.endsWith("\n") ? output : `${output}\n`);
} catch (err) {
  console.error(`[GENERATE FAIL] ${err.message}`);
  process.exitCode = 1;
}
