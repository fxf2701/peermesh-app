"use strict";

const MIN_ADMIN_PASSWORD_LENGTH = 8;

function validateAdminPassword(password) {
  if (typeof password !== "string") {
    return {
      ok: false,
      error: "password must be a string",
    };
  }

  if (password.length < MIN_ADMIN_PASSWORD_LENGTH) {
    return {
      ok: false,
      error: `password must contain at least ${MIN_ADMIN_PASSWORD_LENGTH} characters`,
    };
  }

  return { ok: true };
}

function assertAdminPassword(password) {
  const result = validateAdminPassword(password);
  if (!result.ok) {
    throw new Error(result.error);
  }
}

module.exports = {
  MIN_ADMIN_PASSWORD_LENGTH,
  validateAdminPassword,
  assertAdminPassword,
};
