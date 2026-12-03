#!/usr/bin/env node
"use strict";
// Consume resolved Compose JSON through stdin. Never print the environment or
// raw exceptions: Compose's effective configuration contains credentials.
const fs = require("node:fs");
function check(condition, message) { if (!condition) throw new Error(message); }
function validate(c) {
  const relay = c.services?.relay, db = c.services?.postgres;
  check(relay && db, "Required Relay/PostgreSQL services missing");
  const e = relay.environment || {}, d = db.environment || {};
  const secret = (v) => typeof v === "string" && v.trim().length > 0 && !/CHANGE_ME/i.test(v);
  check(relay.user === "20002:20002", "Relay runtime must use UID/GID 20002:20002");
  check(String(e.PORT) === "8080" && e.NODE_ENV === "production", "Invalid runtime port or mode");
  check(e.ADMIN_AUTH_FILE === "/app/admin-secrets/admin_auth.json", "Invalid Admin credential path");
  check(e.DATA_DIR === "/app/data", "Invalid data directory");
  check(String(e.ALLOW_UNSIGNED_DEV_REQUESTS || "0") === "0" && secret(e.REQUEST_SIGNATURE_SECRET), "Production request signing configuration invalid");
  check(secret(d.POSTGRES_PASSWORD) && secret(e.DATABASE_URL), "Database credentials missing or placeholder");
  let url; try { url = new URL(e.DATABASE_URL); } catch { throw new Error("Invalid database URL"); }
  let password; try { password = decodeURIComponent(url.password); } catch { throw new Error("Invalid database URL encoding"); }
  check(["postgres:", "postgresql:"].includes(url.protocol) && url.hostname === "postgres" && (url.port || "5432") === "5432" && url.pathname === "/relay" && url.username === "postgres" && password === d.POSTGRES_PASSWORD, "Database URL does not match Compose PostgreSQL credentials");
  check(!db.ports?.length, "PostgreSQL must not publish a host port in the base stack");
  check(relay.ports?.length === 1 && Number(relay.ports[0].target) === 8080 && /^[0-9]+$/.test(String(relay.ports[0].published)) && Number(relay.ports[0].published) >= 1 && Number(relay.ports[0].published) <= 65535, "Invalid Relay host port mapping");
  for (const [flag, required] of [
    ["REGISTRY_HEARTBEAT_ENABLED", ["REGISTRY_URL", "REGISTRY_SHARED_SECRET"]],
    ["REGISTRY_FEDERATION_SESSIONS_ENABLED", ["REGISTRY_URL", "REGISTRY_SHARED_SECRET", "REGISTRY_FEDERATION_SESSION_SIGNING_SECRET"]],
    ["REGISTRY_CLIENT_ACCESS_GRANTS_ENABLED", ["REGISTRY_CLIENT_ACCESS_GRANT_SIGNING_SECRET"]],
    ["CLIENT_RELAY_SESSIONS_ENABLED", ["CLIENT_RELAY_SESSION_BINDING_SECRET"]],
  ]) {
    if (String(e[flag] || "0") === "1") for (const name of required) check(secret(e[name]), `Missing configuration: ${name}`);
  }
}
try {
  let config; try { config = JSON.parse(fs.readFileSync(0, "utf8")); } catch { throw new Error("Invalid Compose JSON"); }
  validate(config);
  console.log("[RELAY PREFLIGHT] Effective production configuration: PASS");
} catch (error) {
  // Only errors raised with fixed messages above may be shown.
  console.error("[RELAY PREFLIGHT] FAIL: " + (error instanceof TypeError ? "Invalid Compose structure" : error.message));
  process.exitCode = 1;
}
