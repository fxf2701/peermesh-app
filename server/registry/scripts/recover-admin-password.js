#!/usr/bin/env node
"use strict";
const path = require("path");
const { randomBytes, scryptSync } = require("crypto");
const { secret, newPassword, readCredential, writeCredential, parseFileArg } = require("../../admin-credential-tools");

function validateRegistryHash(value) {
  const parts = value.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt" ||
      !/^[1-9][0-9]*$/.test(parts[1]) || !/^[1-9][0-9]*$/.test(parts[2]) ||
      !/^[1-9][0-9]*$/.test(parts[3]) ||
      !/^[0-9a-fA-F]{32}$/.test(parts[4]) || !/^[0-9a-fA-F]{64}$/.test(parts[5]) ||
      Number(parts[1]) !== 16384 || Number(parts[2]) !== 8 || Number(parts[3]) !== 1) {
    throw new Error("credential is not a supported Registry admin credential");
  }
}

async function main() {
  const file = parseFileArg(process.argv.slice(2), path.resolve(__dirname, "../config/admin_credentials.dev.json"));
  const previous = readCredential(file);
  validateRegistryHash(previous.password_hash);
  console.log("Service: Registry Admin");
  console.log("Credential file: " + file);
  console.log("Username: " + previous.username);
  console.log("This operation replaces the password without requiring the old password.");
  const confirmation = await secret('Type RECOVER to continue: ');
  if (confirmation !== "RECOVER") throw new Error("recovery cancelled; credential unchanged");
  const password = await newPassword();
  const salt = randomBytes(16);
  const N = 16384, r = 8, p = 1;
  const key = scryptSync(password, salt, 32, { N, r, p });
  const hash = ["scrypt", N, r, p, salt.toString("hex"), key.toString("hex")].join("$");
  writeCredential(file, { ...previous, username: previous.username, password_hash: hash }, { createOnly: false });
  console.log("[OK] Registry admin credential recovered: " + file);
  console.log("[ACTION REQUIRED] Restart only Registry to load the new credential and invalidate existing sessions.");
}
main().catch(error => { console.error("[ERROR] " + error.message); process.exitCode = 1; });
