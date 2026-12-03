#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const FILE =
  "/opt/peermesh/secrets/registry-admin-credentials.json";

const RUNTIME_UID = 20001;
const RUNTIME_GID = 20001;

function checkParents(file) {
  const parent = path.dirname(file);
  let current = "/";

  for (const part of parent.split("/").filter(Boolean)) {
    current = path.join(current, part);

    const stat = fs.lstatSync(current);

    if (!stat.isDirectory()) {
      throw new Error(
        `Unsafe credentials parent: ${current}`
      );
    }

    if (
      stat.uid !== 0 ||
      stat.gid !== 0 ||
      (stat.mode & 0o022) !== 0
    ) {
      throw new Error(
        `Unsafe credentials parent ownership or permissions: ${current}`
      );
    }
  }

  const stat = fs.lstatSync(parent);

  if ((stat.mode & 0o7777) !== 0o700) {
    throw new Error(
      "Secrets directory permissions must be 0700"
    );
  }
}

function isPending(stat) {
  return (
    stat.uid === 0 &&
    stat.gid === 0 &&
    (stat.mode & 0o7777) === 0o600
  );
}

function isFinalized(stat) {
  return (
    stat.uid === RUNTIME_UID &&
    stat.gid === RUNTIME_GID &&
    (stat.mode & 0o7777) === 0o400
  );
}

function checkCredential(stat) {
  if (!stat.isFile() || stat.nlink !== 1) {
    throw new Error(
      "Credentials must be a regular, non-linked file"
    );
  }
}

function main() {
  const args = process.argv.slice(2);

  if (
    args.length === 1 &&
    ["--help", "-h"].includes(args[0])
  ) {
    console.log(
      "Usage: sudo node finalize-production-admin.js"
    );
    console.log(`Credentials: ${FILE}`);
    return;
  }

  if (args.length !== 0) {
    throw new Error("Unexpected arguments");
  }

  if (process.getuid() !== 0) {
    throw new Error("Finalization requires root privileges");
  }

  checkParents(FILE);
  checkCredential(fs.lstatSync(FILE));

  const fd = fs.openSync(
    FILE,
    fs.constants.O_RDONLY |
    fs.constants.O_NOFOLLOW |
    fs.constants.O_NONBLOCK
  );

  try {
    const before = fs.fstatSync(fd);

    checkCredential(before);

    if (!isPending(before) && !isFinalized(before)) {
      throw new Error(
        "Unexpected credentials ownership or permissions"
      );
    }

    let credential;

    try {
      credential = JSON.parse(
        fs.readFileSync(fd, "utf8")
      );
    } catch {
      throw new Error("Invalid credentials JSON");
    }

    if (
      typeof credential?.username !== "string" ||
      !credential.username.trim()
    ) {
      throw new Error("Invalid credentials username");
    }

    const hashPattern =
      /^scrypt\$16384\$8\$1\$[0-9a-f]{32}\$[0-9a-f]{64}$/i;

    if (
      typeof credential.password_hash !== "string" ||
      !hashPattern.test(credential.password_hash)
    ) {
      throw new Error("Invalid credentials password hash");
    }

    if (isFinalized(before)) {
      console.log(
        "[FINALIZE PASS] Credentials already finalized"
      );
      return;
    }

    fs.fchmodSync(fd, 0o400);

    try {
      fs.fchownSync(fd, RUNTIME_UID, RUNTIME_GID);
    } catch (error) {
      fs.fchmodSync(fd, 0o600);
      throw error;
    }

    const after = fs.fstatSync(fd);

    checkCredential(after);

    if (!isFinalized(after)) {
      throw new Error(
        "Credentials metadata verification failed"
      );
    }

    fs.fsyncSync(fd);

    console.log("[FINALIZE PASS] Credentials finalized");
    console.log("[FINALIZE PASS] Owner: 20001:20001");
    console.log("[FINALIZE PASS] Permissions: 0400");
  } finally {
    fs.closeSync(fd);
  }
}

try {
  main();
} catch (error) {
  console.error(`[FINALIZE FAIL] ${error.message}`);
  process.exitCode = 1;
}
