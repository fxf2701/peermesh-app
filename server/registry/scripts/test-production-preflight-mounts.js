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
const root = fs.mkdtempSync(
  path.join(os.tmpdir(), "registry-preflight-mount-")
);

const hash =
  "scrypt$16384$8$1$" +
  "a".repeat(32) +
  "$" +
  "b".repeat(64);

function run(name, volumeLines, expectedPass) {
  const dir = fs.mkdtempSync(path.join(root, "case-"));
  const secrets = path.join(dir, "secrets");
  const nested = path.join(dir, "nested");

  fs.mkdirSync(secrets);
  fs.mkdirSync(nested);

  fs.writeFileSync(
    path.join(secrets, "credentials.json"),
    JSON.stringify({ username: "admin", password_hash: hash }),
    { mode: 0o600 }
  );

  fs.writeFileSync(
    path.join(nested, "credentials.json"),
    JSON.stringify({ username: "admin", password_hash: hash }),
    { mode: 0o600 }
  );

  for (const credentialFile of [
    path.join(secrets, "credentials.json"),
    path.join(nested, "credentials.json")
  ]) {
    fs.chownSync(credentialFile, 20001, 20001);
    fs.chmodSync(credentialFile, 0o400);
  }

  const envFile = path.join(dir, ".env");
  const composeFile = path.join(dir, "compose.yml");

  fs.writeFileSync(envFile, [
    "REGISTRY_SHARED_SECRET=integration-test-secret",
    "REGISTRY_REQUIRE_SIGNATURE=1",
    "REGISTRY_ADMIN_ALLOW_PLAINTEXT_PASSWORD=0",
    "REGISTRY_ADMIN_CREDENTIALS_FILE=/run/secrets/credentials.json",
    "REGISTRY_FEDERATION_SESSION_SIGNING_SECRET=integration-test-federation",
    "REGISTRY_CLIENT_ACCESS_GRANT_SIGNING_SECRET=integration-test-client",
    ""
  ].join("\n"), { mode: 0o600 });

  fs.writeFileSync(composeFile, [
    "services:",
    "  registry:",
    "    image: busybox",
    "    env_file:",
    "      - ./.env",
    "    volumes:",
    ...volumeLines.map(line => `      - ${line}`),
    ""
  ].join("\n"));

  const result = spawnSync(
    process.execPath,
    [preflight, composeFile, envFile],
    { encoding: "utf8" }
  );

  const passed = result.status === 0;

  assert.equal(
    passed,
    expectedPass,
    `${name}: ${result.stderr || result.stdout}`
  );

  console.log(`PASS: ${name}`);
}

try {
  run(
    "read-only bind mount",
    ["./secrets/credentials.json:/run/secrets/credentials.json:ro"],
    true
  );

  run(
    "writable bind mount",
    ["./secrets/credentials.json:/run/secrets/credentials.json:rw"],
    false
  );

  run(
    "missing credentials bind mount",
    ["./nested/credentials.json:/run/other/credentials.json:ro"],
    false
  );

  run(
    "credentials mount target is unrelated",
    ["./secrets/credentials.json:/run/other/credentials.json:ro"],
    false
  );

  console.log("A3-H1 Compose mount integration: 4/4 PASS");
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
