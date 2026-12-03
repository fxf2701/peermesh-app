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

const { validate } = require("./production-preflight");

const hash =
  "scrypt$16384$8$1$" +
  "a".repeat(32) +
  "$" +
  "b".repeat(64);

const env = {
  REGISTRY_SHARED_SECRET: "integration-test-secret",
  REGISTRY_REQUIRE_SIGNATURE: "1",
  REGISTRY_ADMIN_ALLOW_PLAINTEXT_PASSWORD: "0",
  REGISTRY_ADMIN_CREDENTIALS_FILE:
    "/run/peermesh-secrets/registry-admin-credentials.json",
  REGISTRY_FEDERATION_SESSION_SIGNING_SECRET: "",
  REGISTRY_CLIENT_ACCESS_GRANT_SIGNING_SECRET: "",
};

const root = fs.mkdtempSync(
  path.join(os.tmpdir(), "registry-preflight-fs-")
);

function writeCredential(file, mode = 0o400) {
  fs.writeFileSync(
    file,
    JSON.stringify({
      username: "admin",
      password_hash: hash,
    }),
    { mode }
  );
  fs.chownSync(file, 20001, 20001);
  fs.chmodSync(file, mode);
}

function run(name, setup, expectedPass) {
  const dir = fs.mkdtempSync(path.join(root, "case-"));
  const file = path.join(dir, "credentials.json");

  setup(file, dir);

  const errors = validate(env, {
    hostCredentialFile: file,
  });

  const actualPass = errors.length === 0;

  assert.equal(
    actualPass,
    expectedPass,
    `${name}: ${errors.join("; ")}`
  );

  console.log(`PASS: ${name}`);
}

try {
  run(
    "regular file 0600 rejected",
    file => writeCredential(file, 0o600),
    false
  );

  run(
    "regular file 0400",
    file => writeCredential(file, 0o400),
    true
  );

  run(
    "group-readable 0640",
    file => writeCredential(file, 0o640),
    false
  );

  run(
    "world-readable 0644",
    file => writeCredential(file, 0o644),
    false
  );

  run(
    "symlink credentials",
    (file, dir) => {
      const target = path.join(dir, "target.json");
      writeCredential(target);
      fs.symlinkSync(target, file);
    },
    false
  );

  run(
    "hard-linked credentials",
    (file, dir) => {
      const target = path.join(dir, "target.json");
      writeCredential(target);
      fs.linkSync(target, file);
    },
    false
  );

  run(
    "directory instead of file",
    file => fs.mkdirSync(file),
    false
  );

  run(
    "invalid credentials JSON",
    file => {
      fs.writeFileSync(file, "{invalid", { mode: 0o600 });
      fs.chownSync(file, 20001, 20001);
      fs.chmodSync(file, 0o400);
    },
    false
  );

  run(
    "owner-executable 0700",
    file => writeCredential(file, 0o700),
    false
  );

  run(
    "owner-write-only 0200",
    file => writeCredential(file, 0o200),
    false
  );

  run(
    "no permissions 0000",
    file => writeCredential(file, 0o000),
    false
  );

  function runPathCase(name, setup) {
    const dir = fs.mkdtempSync(path.join(root, "path-case-"));
    const { file } = setup(dir);

    const errors = validate(env, {
      hostCredentialFile: file,
    });

    assert.ok(
      errors.length > 0,
      `${name}: expected rejection`
    );

    console.log(`PASS: ${name}`);
  }

  runPathCase("symlink at mount root", dir => {
    const realRoot = path.join(dir, "real-secrets");
    const linkedRoot = path.join(dir, "linked-secrets");

    fs.mkdirSync(realRoot);
    writeCredential(path.join(realRoot, "credentials.json"));
    fs.symlinkSync(realRoot, linkedRoot);

    return {
      file: path.join(linkedRoot, "credentials.json"),
      mountRoot: linkedRoot,
    };
  });

  runPathCase("symlink in parent directory", dir => {
    const mountRoot = path.join(dir, "secrets");
    const realParent = path.join(mountRoot, "real");
    const linkedParent = path.join(mountRoot, "linked");

    fs.mkdirSync(mountRoot);
    fs.mkdirSync(realParent);
    writeCredential(path.join(realParent, "credentials.json"));
    fs.symlinkSync(realParent, linkedParent);

    return {
      file: path.join(linkedParent, "credentials.json"),
      mountRoot,
    };
  });

  run(
    "wrong credentials ownership",
    file => {
      writeCredential(file);
      fs.chownSync(file, 0, 0);
    },
    false
  );

  console.log("A3-H1 filesystem regression: 14/14 PASS");
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
