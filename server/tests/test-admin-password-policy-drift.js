"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  MIN_ADMIN_PASSWORD_LENGTH,
} = require("../admin-password-policy");

test("Relay backend password minimum matches shared policy", () => {
  const relaySource = fs.readFileSync(
    path.resolve(__dirname, "../relay/src/routes_admin.js"),
    "utf8"
  );

  const match = relaySource.match(
    /const MIN_PASSWORD_LENGTH\s*=\s*(\d+)/
  );

  assert.ok(match, "Relay minimum password length must be declared");

  assert.equal(
    Number(match[1]),
    MIN_ADMIN_PASSWORD_LENGTH,
    "Relay password minimum must match shared policy"
  );
});
