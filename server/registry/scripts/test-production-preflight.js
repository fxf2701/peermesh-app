#!/usr/bin/env node
"use strict";

if (process.getuid() !== 0) {
  console.error(
    "Run this regression suite as root in an isolated test environment"
  );
  process.exit(1);
}

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const preflight = path.resolve(__dirname, "production-preflight.js");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "registry-pdr-test-"));

const hash = "scrypt$16384$8$1$" +
  "a".repeat(32) + "$" + "b".repeat(64);

function run(name, overrides, expectedPass, fileMode = false) {
  const dir = fs.mkdtempSync(path.join(temp, "case-"));
  const envPath = path.join(dir, ".env");
  const composePath = path.join(dir, "compose.yml");
  const secretsDir = path.join(dir, "secrets");

  fs.mkdirSync(secretsDir);

  const env = {
    REGISTRY_SHARED_SECRET: "integration-test-secret",
    REGISTRY_REQUIRE_SIGNATURE: "1",
    REGISTRY_ADMIN_ALLOW_PLAINTEXT_PASSWORD: "0",
    REGISTRY_ADMIN_CREDENTIALS_FILE: fileMode
      ? "/run/peermesh-secrets/registry-admin-credentials.json" : "",
    REGISTRY_ADMIN_PASSWORD_HASH: fileMode ? "" : hash,
    REGISTRY_FEDERATION_SESSION_SIGNING_SECRET: "",
    REGISTRY_CLIENT_ACCESS_GRANT_SIGNING_SECRET: "",
    ...overrides
  };

  fs.writeFileSync(
    envPath,
    Object.entries(env).map(([key, value]) =>
      `${key}='${String(value)}'`
    ).join("\n") + "\n",
    { mode: 0o600 }
  );

  if (fileMode) {
    const credentialFile = path.join(
      secretsDir, "registry-admin-credentials.json"
    );

    fs.writeFileSync(
      credentialFile,
      JSON.stringify({ username: "admin", password_hash: hash }),
      { mode: 0o600 }
    );

    fs.chownSync(credentialFile, 20001, 20001);
    fs.chmodSync(credentialFile, 0o400);
  }

  fs.writeFileSync(composePath, `
services:
  registry:
    image: busybox
    env_file:
      - ./.env
    volumes:
      - ./secrets/registry-admin-credentials.json:/run/peermesh-secrets/registry-admin-credentials.json:ro
`);

  const result = spawnSync(
    process.execPath,
    [preflight, composePath, envPath],
    { encoding: "utf8" }
  );

  const passed = result.status === 0;
  assert.equal(
    passed, expectedPass,
    `${name}: ${result.stderr || result.stdout}`
  );
  console.log(`PASS: ${name}`);
}

try {
  run("valid hash-in-env", {}, true);
  run("missing shared secret", { REGISTRY_SHARED_SECRET: "" }, false);
  run("placeholder shared secret", {
    REGISTRY_SHARED_SECRET: "change-me"
  }, false);
  run("invalid password hash", {
    REGISTRY_ADMIN_PASSWORD_HASH: "scrypt$invalid"
  }, false);
  run("disabled request signatures", {
    REGISTRY_REQUIRE_SIGNATURE: "0"
  }, false);
  run("plaintext Admin mode", {
    REGISTRY_ADMIN_ALLOW_PLAINTEXT_PASSWORD: "1"
  }, false);
  run("placeholder federation secret", {
    REGISTRY_FEDERATION_SESSION_SIGNING_SECRET: "change-me"
  }, false);
  run("valid file-backed credentials", {}, true, true);
  run("missing file-backed credentials", {
    REGISTRY_ADMIN_CREDENTIALS_FILE:
      "/run/peermesh-secrets/missing.json"
  }, false, true);

  console.log("A2.2 Compose integration: 9/9 PASS");
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
