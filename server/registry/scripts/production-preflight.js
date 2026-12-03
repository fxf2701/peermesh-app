#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const { spawnSync } = require("node:child_process");

function isPlaceholder(value) {
  const text = String(value ?? "").trim();
  return !text ||
    /^(change[-_ ]?me|replace[-_ ]?me|your[-_ ]?secret|example)$/i.test(text) ||
    /^change-me-/i.test(text);
}

function validHash(value) {
  const match = /^scrypt\$(\d+)\$(\d+)\$(\d+)\$([0-9a-f]{32})\$([0-9a-f]{64})$/i.exec(
    String(value ?? "")
  );
  if (!match) return false;
  return Number(match[1]) === 16384 &&
    Number(match[2]) === 8 &&
    Number(match[3]) === 1;
}

function validateCredentialMetadata(stat) {
  if (!stat.isFile() || stat.nlink !== 1) {
    throw new Error(
      "Admin credentials must be a regular, non-linked file"
    );
  }

  if (stat.uid !== 20001 || stat.gid !== 20001) {
    throw new Error(
      "Admin credentials must belong to UID/GID 20001:20001"
    );
  }

  if ((stat.mode & 0o777) !== 0o400) {
    throw new Error("Admin credentials permissions must be 0400");
  }
}

function readSecureCredential(filePath) {
  const path = require("node:path");
  const target = path.resolve(filePath);

  // Reject symlinked parent directories.
  let current = path.parse(target).root;
  const components = target.slice(current.length)
    .split(path.sep)
    .filter(Boolean);

  for (const component of components.slice(0, -1)) {
    current = path.join(current, component);
    if (!fs.lstatSync(current).isDirectory()) {
      throw new Error("Admin credentials parent is not a real directory");
    }
  }

  const flags = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW;
  const fd = fs.openSync(target, flags);

  try {
    const stat = fs.fstatSync(fd);

    validateCredentialMetadata(stat);

    return JSON.parse(fs.readFileSync(fd, "utf8"));
  } finally {
    fs.closeSync(fd);
  }
}

function validate(env, options = {}) {
  const errors = [];
  const filePath = options.hostCredentialFile;
  const fileMode = Boolean(env.REGISTRY_ADMIN_CREDENTIALS_FILE);

  const requireSecret = (name, value) => {
    if (isPlaceholder(value)) {
      errors.push(`${name} is missing or contains a placeholder`);
    }
  };

  requireSecret("REGISTRY_SHARED_SECRET", env.REGISTRY_SHARED_SECRET);

  if (!["1", "true"].includes(
    String(env.REGISTRY_REQUIRE_SIGNATURE ?? "").toLowerCase()
  )) {
    errors.push("REGISTRY_REQUIRE_SIGNATURE must be enabled");
  }

  if (["1", "true"].includes(
    String(env.REGISTRY_ADMIN_ALLOW_PLAINTEXT_PASSWORD ?? "").toLowerCase()
  )) {
    errors.push("plaintext Admin password mode is forbidden");
  }

  requireSecret(
    "REGISTRY_FEDERATION_SESSION_SIGNING_SECRET",
    env.REGISTRY_FEDERATION_SESSION_SIGNING_SECRET ||
      env.REGISTRY_SHARED_SECRET
  );
  requireSecret(
    "REGISTRY_CLIENT_ACCESS_GRANT_SIGNING_SECRET",
    env.REGISTRY_CLIENT_ACCESS_GRANT_SIGNING_SECRET ||
      env.REGISTRY_SHARED_SECRET
  );

  if (fileMode) {
    if (!filePath) {
      errors.push("Admin credentials path has no matching Compose mount");
    } else {
      try {
        const credential = readSecureCredential(filePath);

        if (!String(credential.username ?? "").trim()) {
          errors.push("Admin credentials username is missing");
        }

        if (!validHash(credential.password_hash)) {
          errors.push("Admin credentials password hash is invalid");
        }
      } catch {
        errors.push("Admin credentials file is missing, unreadable or invalid");
      }
    }
  } else if (!validHash(
    String(env.REGISTRY_ADMIN_PASSWORD_HASH ?? "").replace(/\$\$/g, "$")
  )) {
    errors.push("REGISTRY_ADMIN_PASSWORD_HASH is missing or invalid");
  }

  return errors;
}

function main() {
  const args = process.argv.slice(2);
  const fromStdin = args.length === 1 && args[0] === "--compose-json-stdin";
  let config;

  if (fromStdin) {
    try {
      config = JSON.parse(fs.readFileSync(0, "utf8"));
    } catch {
      throw new Error("Invalid Compose configuration JSON");
    }
  } else {
    const [composeFile, envFile] = args;
    if (args.length !== 2 || !composeFile || !envFile) {
      throw new Error("Expected Compose file and env file paths");
    }
    const result = spawnSync(
      "docker",
      ["compose", "--env-file", envFile, "-f", composeFile,
        "config", "--format", "json"],
      { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }
    );
    if (result.error || result.status !== 0) {
      throw new Error("Docker Compose configuration validation failed");
    }
    config = JSON.parse(result.stdout);
  }
  const service = config.services?.registry;
  if (!service) throw new Error("Registry service is missing");

  const env = service.environment || {};
  const credentialPath = env.REGISTRY_ADMIN_CREDENTIALS_FILE;
  let hostCredentialFile;

  if (credentialPath) {
    const mounts = service.volumes || [];
    const matching = mounts.filter(m =>
      m.type === "bind" &&
      (credentialPath === m.target ||
        credentialPath.startsWith(
          (m.target.endsWith("/") ? m.target : m.target + "/")
        ))
    );

    if (
      matching.length !== 1 ||
      matching[0].target !== credentialPath ||
      matching[0].read_only !== true
    ) {
      throw new Error(
        "Admin credentials require an exact read-only file bind mount"
      );
    }

    const mount = matching[0];
    if (fromStdin && mount.source !==
        "/opt/peermesh/secrets/registry-admin-credentials.json") {
      throw new Error("Unexpected production credentials bind source");
    }
    hostCredentialFile = require("node:path").resolve(mount.source);
  }

  const errors = validate(env, {
    hostCredentialFile,
  });
  if (errors.length) {
    for (const error of errors) {
      console.error(`[PREFLIGHT FAIL] ${error}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log("[PREFLIGHT PASS] Registry production configuration");
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(`[PREFLIGHT FAIL] ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = {
  validateCredentialMetadata, validate, validHash, isPlaceholder };
