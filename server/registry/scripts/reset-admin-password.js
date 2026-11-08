#!/usr/bin/env node
"use strict";
const path = require("path");
const { randomBytes, scryptSync, timingSafeEqual } = require("crypto");
const { secret, newPassword, readCredential, writeCredential, parseFileArg } = require("../../admin-credential-tools");
const { parsePasswordHash } = require("../src/admin_auth");
async function main() {
  const file = parseFileArg(process.argv.slice(2), path.resolve(__dirname, "../config/admin_credentials.dev.json"));
  const previous = readCredential(file);
  const parsed = parsePasswordHash(previous.password_hash);
  const oldPassword = await secret("Current admin password: ");
  const oldKey = scryptSync(oldPassword, parsed.salt, parsed.key.length, parsed.params);
  if (oldKey.length !== parsed.key.length || !timingSafeEqual(oldKey, parsed.key)) throw new Error("current password incorrect");
  const password = await newPassword();
  const salt = randomBytes(16), N = 16384, r = 8, p = 1;
  const key = scryptSync(password, salt, 32, { N, r, p });
  const hash = ["scrypt", N, r, p, salt.toString("hex"), key.toString("hex")].join("$");
  writeCredential(file, { username: previous.username, password_hash: hash }, { createOnly: false });
  console.log("[OK] Registry admin password updated: " + file);
  console.log("[ACTION REQUIRED] Restart Registry to load the new credential and invalidate existing sessions.");
}
main().catch(e => { console.error("[ERROR] " + e.message); process.exitCode = 1; });
