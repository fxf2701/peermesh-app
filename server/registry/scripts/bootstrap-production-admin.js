#!/usr/bin/env node
"use strict";

const path = require("node:path");
const { randomBytes, scryptSync } = require("node:crypto");
const {
  newPassword,
  writeCredential,
} = require("../../admin-credential-tools");

async function main() {
  const args = process.argv.slice(2);

  if (
    args.length !== 2 ||
    args[0] !== "--file" ||
    !path.isAbsolute(args[1])
  ) {
    throw new Error(
      "usage: node bootstrap-production-admin.js --file /absolute/path/to/credential.json"
    );
  }

  const output = path.resolve(args[1]);

  const password = await newPassword();

  const N = 16384;
  const r = 8;
  const p = 1;

  const salt = randomBytes(16);
  const key = scryptSync(password, salt, 32, { N, r, p });

  const passwordHash = [
    "scrypt",
    N,
    r,
    p,
    salt.toString("hex"),
    key.toString("hex"),
  ].join("$");

  writeCredential(
    output,
    {
      username: "admin",
      password_hash: passwordHash,
    },
    { createOnly: true }
  );

  console.log(`[OK] Registry Admin credentials created: ${output}`);
  console.log("[NEXT] Configure the read-only credentials mount.");
}

main().catch((error) => {
  console.error(`[ERROR] ${error.message}`);
  process.exitCode = 1;
});
