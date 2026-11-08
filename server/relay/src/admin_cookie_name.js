"use strict";

const DEFAULT_ADMIN_SESSION_COOKIE_NAME = "admin_session";

// Conservative subset of valid HTTP cookie-name tokens.
const COOKIE_NAME_PATTERN = /^[A-Za-z0-9_-]+$/;

function validateAdminSessionCookieName(value) {
  if (
    typeof value !== "string" ||
    !COOKIE_NAME_PATTERN.test(value)
  ) {
    throw new Error("Invalid ADMIN_SESSION_COOKIE_NAME");
  }
  return value;
}

function resolveAdminSessionCookieName(value) {
  return validateAdminSessionCookieName(
    value === undefined
      ? DEFAULT_ADMIN_SESSION_COOKIE_NAME
      : value
  );
}

module.exports = {
  DEFAULT_ADMIN_SESSION_COOKIE_NAME,
  validateAdminSessionCookieName,
  resolveAdminSessionCookieName,
};
