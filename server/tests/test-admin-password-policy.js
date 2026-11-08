"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  MIN_ADMIN_PASSWORD_LENGTH,
  validateAdminPassword,
  assertAdminPassword,
} = require("../admin-password-policy");

test("minimum admin password length is 8", () => {
  assert.equal(MIN_ADMIN_PASSWORD_LENGTH, 8);
});

for (const [length, accepted] of [
  [0, false],
  [7, false],
  [8, true],
  [12, true],
]) {
  test(`password length ${length} is ${accepted ? "accepted" : "rejected"}`, () => {
    const password = "x".repeat(length);
    assert.equal(validateAdminPassword(password).ok, accepted);

    if (accepted) {
      assert.doesNotThrow(() => assertAdminPassword(password));
    } else {
      assert.throws(
        () => assertAdminPassword(password),
        /at least 8 characters/
      );
    }
  });
}

test("non-string passwords are rejected", () => {
  for (const value of [null, undefined, 12345678, {}, []]) {
    assert.equal(validateAdminPassword(value).ok, false);
    assert.throws(() => assertAdminPassword(value));
  }
});
