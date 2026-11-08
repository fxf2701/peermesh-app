"use strict";

const assert = require("node:assert/strict");
const {
  buildSessionCookie,
  buildClearCookie,
  getSessionId,
} = require("../src/admin_auth");
const {
  validateAdminSessionCookieName,
  resolveAdminSessionCookieName,
} = require("../src/admin_cookie_name");
const { loadConfig } = require("../src/config");

function test(name, fn) {
  fn();
  console.log(`[PASS] ${name}`);
}

test("default cookie name", () => {
  assert.equal(resolveAdminSessionCookieName(undefined), "admin_session");
  assert.match(
    buildSessionCookie({
      sessionId: "abc",
      maxAgeSeconds: 60,
      secure: false,
    }),
    /^admin_session=abc;/
  );
});

test("distinct Relay cookie names", () => {
  for (const name of [
    "relay_1_admin_session",
    "relay_2_admin_session",
  ]) {
    assert.equal(validateAdminSessionCookieName(name), name);
    assert.match(
      buildSessionCookie({
        sessionId: "abc",
        maxAgeSeconds: 60,
        secure: false,
        cookieName: name,
      }),
      new RegExp(`^${name}=abc;`)
    );
  }
});

test("reject invalid names", () => {
  for (const value of [
    "",
    " ",
    "admin session",
    "admin;session",
    "admin=session",
    "admin\r\nInjected: yes",
    null,
    123,
  ]) {
    assert.throws(
      () => validateAdminSessionCookieName(value),
      /Invalid ADMIN_SESSION_COOKIE_NAME/
    );
    assert.throws(
      () => resolveAdminSessionCookieName(value),
      /Invalid ADMIN_SESSION_COOKIE_NAME/
    );
  }
});

test("read only selected Relay cookie", () => {
  const req = {
    headers: {
      cookie:
        "relay_1_admin_session=session1; " +
        "relay_2_admin_session=session2",
    },
  };

  assert.equal(
    getSessionId(req, "relay_1_admin_session"),
    "session1"
  );
  assert.equal(
    getSessionId(req, "relay_2_admin_session"),
    "session2"
  );
  assert.equal(getSessionId(req), null);
});

test("logout clears only selected cookie name", () => {
  const first = buildClearCookie({
    secure: false,
    cookieName: "relay_1_admin_session",
  });
  const second = buildClearCookie({
    secure: false,
    cookieName: "relay_2_admin_session",
  });

  assert.match(first, /^relay_1_admin_session=;/);
  assert.match(second, /^relay_2_admin_session=;/);
  assert.match(first, /Max-Age=0/);
  assert.match(second, /Max-Age=0/);
  assert.doesNotMatch(first, /relay_2_admin_session/);
  assert.doesNotMatch(second, /relay_1_admin_session/);
});

test("cookie builders reject invalid names", () => {
  assert.throws(() => getSessionId(
    { headers: { cookie: "" } }, "bad;name"
  ));
  assert.throws(() => buildClearCookie({
    secure: false, cookieName: "bad;name"
  }));
  assert.throws(() => buildSessionCookie({
    sessionId: "abc",
    maxAgeSeconds: 60,
    secure: false,
    cookieName: "bad;name",
  }));
});

test("loadConfig rejects explicitly empty cookie name", () => {
  const original = process.env.ADMIN_SESSION_COOKIE_NAME;

  try {
    process.env.ADMIN_SESSION_COOKIE_NAME = "";
    assert.throws(
      () => loadConfig(),
      /Invalid ADMIN_SESSION_COOKIE_NAME/
    );

    process.env.ADMIN_SESSION_COOKIE_NAME = "relay_test_session";
    assert.equal(
      loadConfig().adminSessionCookieName,
      "relay_test_session"
    );
  } finally {
    if (original === undefined) {
      delete process.env.ADMIN_SESSION_COOKIE_NAME;
    } else {
      process.env.ADMIN_SESSION_COOKIE_NAME = original;
    }
  }
});

console.log("Admin session cookie regression tests: PASS");
