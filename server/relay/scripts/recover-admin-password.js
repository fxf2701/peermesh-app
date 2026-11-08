#!/usr/bin/env node
"use strict";
const path = require("path");
const { hashPassword } = require("../src/admin_auth");
const { secret, newPassword, readCredential, writeCredential, parseFileArg } = require("../../admin-credential-tools");

function validateRelayHash(value) {
  const parts = value.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2_sha256" ||
      !/^[1-9][0-9]*$/.test(parts[1]) || !Number.isSafeInteger(Number(parts[1])) ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(parts[2]) ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(parts[3]) ||
      Buffer.from(parts[2], "base64").length !== 16 ||
      Buffer.from(parts[3], "base64").length !== 32) {
    throw new Error("credential is not a supported Relay admin credential");
  }
}

async function main() {
  const file = parseFileArg(process.argv.slice(2), path.resolve(__dirname, "../secrets/relay/admin_auth.json"));
  const previous = readCredential(file);
  validateRelayHash(previous.password_hash);
  console.log("Service: Relay Admin");
  console.log("Credential file: " + file);
  console.log("Username: " + previous.username);
  console.log("This operation replaces the password without requiring the old password.");
  const confirmation = await secret('Type RECOVER to continue: ');
  if (confirmation !== "RECOVER") throw new Error("recovery cancelled; credential unchanged");
  const password = await newPassword();
  writeCredential(file, {
    ...previous,
    username: previous.username,
    password_hash: hashPassword(password),
    updated_at: new Date().toISOString(),
  }, { createOnly: false });
  console.log("[OK] Relay admin credential recovered: " + file);
  console.log("[ACTION] Existing Relay sessions will be rejected when checked against the new credential.");
}
main().catch(error => { console.error("[ERROR] " + error.message); process.exitCode = 1; });
