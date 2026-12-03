"use strict";

const fs = require("node:fs");

const file = process.argv[2];

function fail(reason) {
  console.error(`[RELAY PREFLIGHT] FAIL: ${reason}`);
  process.exit(1);
}

if (!file) fail("Credentials path was not provided.");

let stat;
let credentials;

try {
  stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) {
    fail("Credentials must be a regular file without symlinks or hard links.");
  }

  credentials = JSON.parse(fs.readFileSync(file, "utf8"));
} catch {
  fail("Credentials file is missing, unreadable or invalid JSON.");
}

if (
  !credentials ||
  typeof credentials !== "object" ||
  Array.isArray(credentials) ||
  typeof credentials.username !== "string" ||
  !credentials.username.trim() ||
  typeof credentials.password_hash !== "string"
) {
  fail("Invalid credentials structure.");
}

const parts = credentials.password_hash.split("$");

if (parts.length !== 4 || parts[0] !== "pbkdf2_sha256") {
  fail("Unsupported password hash format.");
}

const iterations = Number(parts[1]);
const salt = parts[2];
const encodedHash = parts[3];

const validBase64 = (value) =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length % 4 === 0 &&
  /^[A-Za-z0-9+/]+={0,2}$/.test(value) &&
  Buffer.from(value, "base64").toString("base64") === value;

if (
  !Number.isSafeInteger(iterations) ||
  iterations < 150000 ||
  !validBase64(salt) ||
  !validBase64(encodedHash) ||
  Buffer.from(encodedHash, "base64").length !== 32
) {
  fail("Invalid PBKDF2-SHA256 parameters.");
}

console.log("[RELAY PREFLIGHT] Credentials structure: PASS");
