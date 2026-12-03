"use strict";
const fs = require("node:fs");
const { randomBytes } = require("node:crypto");
let source = fs.readFileSync(0, "utf8");
const keys = [
  "REGISTRY_SHARED_SECRET",
  "REGISTRY_FEDERATION_SESSION_SIGNING_SECRET",
  "REGISTRY_CLIENT_ACCESS_GRANT_SIGNING_SECRET"
];
for (const key of keys) {
  const pattern = new RegExp(`^${key}=CHANGE_ME$`, "gm");
  if ([...source.matchAll(pattern)].length !== 1) {
    throw new Error(`Unexpected secret template: ${key}`);
  }
  source = source.replace(pattern, `${key}=${randomBytes(32).toString("hex")}`);
}
// stdout is redirected to a private temporary file by setup-production.sh.
process.stdout.write(source);
