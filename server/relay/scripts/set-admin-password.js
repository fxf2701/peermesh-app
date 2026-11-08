#!/usr/bin/env node
"use strict";
const path = require("path");
const { hashPassword } = require("../src/admin_auth");
const { secret, newPassword, readCredential, writeCredential, parseFileArg } = require("../../admin-credential-tools");
async function main() {
  const file = parseFileArg(process.argv.slice(2), path.resolve(__dirname, "../secrets/relay/admin_auth.json"));
  const previous = readCredential(file);
  const oldPassword = await secret("Current admin password: ");
  const { verifyPassword } = require("../src/admin_auth");
  if (!verifyPassword(oldPassword, previous.password_hash)) throw new Error("current password incorrect");
  const password = await newPassword();
  writeCredential(file, { username: previous.username, password_hash: hashPassword(password), updated_at: new Date().toISOString() }, { createOnly: false });
  console.log("[OK] Relay admin password updated: " + file);
}
main().catch(e => { console.error("[ERROR] " + e.message); process.exitCode = 1; });
