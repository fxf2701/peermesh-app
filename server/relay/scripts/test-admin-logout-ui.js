"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const js = fs.readFileSync(
  path.resolve(__dirname, "../src/public/admin/assets/admin.js"),
  "utf8"
);

const start = js.indexOf("let logoutPending = false;");
const end = js.indexOf("\nasync function checkSession()", start);

assert.ok(start >= 0 && end > start, "Logout implementation not found");

const logoutSource = js.slice(start, end);

let passed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`[PASS] ${name}`);
  } catch (error) {
    process.exitCode = 1;
    console.error(`[FAIL] ${name}: ${error.stack || error}`);
  }
}

function createHarness({
  response = { ok: true, status: 200 },
  menu = true,
  account = true,
  sessionStatus = false,
  deferred = false,
} = {}) {
  const requests = [];
  const redirects = [];

  const menuButton = menu ? { disabled: false } : null;
  const accountButton = account ? { disabled: false } : null;

  const accountStatus = account
    ? { textContent: "", style: {} }
    : null;

  const sessionStatusElement = sessionStatus
    ? { textContent: "", style: {} }
    : null;

  let resolveRequest;
  let rejectRequest;

  const pendingResponse = deferred
    ? new Promise((resolve, reject) => {
        resolveRequest = resolve;
        rejectRequest = reject;
      })
    : null;

  const context = vm.createContext({
    logoutBtn: menuButton,
    accountLogout: accountButton,
    accountStatus,
    sessionStatus: sessionStatusElement,

    setStatus(element, message, isError) {
      assert.ok(element, "setStatus received null");
      element.textContent = message;
      element.style.color = isError ? "#a12b2b" : "#4b443b";
    },

    async fetch(url, options) {
      requests.push({ url, options });
      if (deferred) return pendingResponse;
      if (response instanceof Error) throw response;
      return response;
    },

    window: {
      location: {
        replace(url) {
          redirects.push(url);
        },
      },
    },
  });

  vm.runInContext(
    `${logoutSource}\nthis.runLogout = logout;`,
    context
  );

  return {
    context,
    requests,
    redirects,
    menuButton,
    accountButton,
    accountStatus,
    sessionStatusElement,
    resolveRequest,
    rejectRequest,
    logout: () => context.runLogout(),
  };
}

async function main() {
  await test("Successful logout redirects to login", async () => {
    const h = createHarness();

    await h.logout();

    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0].url, "/admin/api/auth/logout");
    assert.equal(h.requests[0].options.method, "POST");
    assert.deepEqual(h.redirects, ["/admin/login"]);
  });

  await test("Dashboard without session-status does not throw", async () => {
    const h = createHarness({
      sessionStatus: false,
    });

    await h.logout();

    assert.deepEqual(h.redirects, ["/admin/login"]);
  });

  await test("HTTP failure preserves page and displays error", async () => {
    const h = createHarness({
      response: { ok: false, status: 500 },
    });

    await h.logout();

    assert.equal(h.redirects.length, 0);
    assert.equal(h.accountStatus.textContent, "Logout failed.");
    assert.equal(h.accountStatus.style.color, "#a12b2b");
  });

  await test("Network failure preserves page and displays error", async () => {
    const h = createHarness({
      response: new Error("Network unavailable"),
    });

    await h.logout();

    assert.equal(h.redirects.length, 0);
    assert.match(h.accountStatus.textContent, /Network error/);
  });

  await test("Duplicate logout is blocked while pending", async () => {
    const h = createHarness({ deferred: true });

    const first = h.logout();
    const second = h.logout();

    assert.equal(h.requests.length, 1);

    h.resolveRequest({ ok: true, status: 200 });

    await Promise.all([first, second]);

    assert.deepEqual(h.redirects, ["/admin/login"]);
  });

  await test("Both logout buttons disabled during request", async () => {
    const h = createHarness({ deferred: true });

    const operation = h.logout();

    assert.equal(h.menuButton.disabled, true);
    assert.equal(h.accountButton.disabled, true);

    h.resolveRequest({ ok: true, status: 200 });
    await operation;
  });

  await test("Buttons restored after HTTP failure", async () => {
    const h = createHarness({
      response: { ok: false, status: 500 },
    });

    await h.logout();

    assert.equal(h.menuButton.disabled, false);
    assert.equal(h.accountButton.disabled, false);
  });

  await test("Menu-only logout works", async () => {
    const h = createHarness({
      account: false,
      sessionStatus: true,
    });

    await h.logout();

    assert.deepEqual(h.redirects, ["/admin/login"]);
  });

  await test("Account-only logout works", async () => {
    const h = createHarness({
      menu: false,
    });

    await h.logout();

    assert.deepEqual(h.redirects, ["/admin/login"]);
  });

  await test("Both buttons are wired to logout handler", () => {
    assert.match(
      js,
      /logoutBtn\.addEventListener\("click", logout\)/
    );

    assert.match(
      js,
      /accountLogout\.addEventListener\("click", logout\)/
    );
  });

  console.log(`\nUX-02 regression: ${passed}/10 PASS`);

  if (passed !== 10) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
