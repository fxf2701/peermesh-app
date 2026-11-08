#!/usr/bin/env node
"use strict";
const path = require("path");
const { hashPassword } = require("../src/admin_auth");
const { newPassword, writeCredential, parseFileArg } = require("../../admin-credential-tools");
async function main() {
  const file = parseFileArg(process.argv.slice(2), path.resolve(__dirname, "../secrets/relay/admin_auth.json"));
  const password = await newPassword();
  writeCredential(file, { username: "admin", password_hash: hashPassword(password) }, { createOnly: true });
  console.log("[OK] Relay admin credential created: " + file);
}
main().catch(e => { console.error("[ERROR] " + e.message); process.exitCode = 1; });
