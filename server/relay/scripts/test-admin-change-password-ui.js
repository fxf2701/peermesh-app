"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../src/public/admin");
const html = fs.readFileSync(path.join(root, "dashboard.html"), "utf8");
const css = fs.readFileSync(path.join(root, "assets/admin.css"), "utf8");
const js = fs.readFileSync(path.join(root, "assets/admin.js"), "utf8");

let passed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`[PASS] ${name}`);
  } catch (error) {
    console.error(`[FAIL] ${name}: ${error.message}`);
    process.exitCode = 1;
  }
}

function extractFunction(name, nextMarker) {
  const start = js.indexOf(`async function ${name}(`);
  const end = js.indexOf(nextMarker, start);
  assert.ok(start >= 0 && end > start, `Cannot extract ${name}`);
  return js.slice(start, end);
}

const submitSource = extractFunction(
  "submitPasswordChange",
  "\nif (passwordDialog) {"
);

function harness({ current = "old-password", next = "new-password-123",
                   confirm = next, responses = [] } = {}) {
  const calls = [];
  const redirects = [];
  const elements = {
    passwordDialog: {
      open: true,
      close() { this.open = false; },
    },
    passwordCurrent: { value: current, focus() {} },
    passwordNew: { value: next, focus() {} },
    passwordConfirm: { value: confirm, focus() {} },
    passwordSubmit: { disabled: false, textContent: "Update Password" },
    passwordCancel: { disabled: false },
    passwordDialogStatus: { textContent: "", isError: false },
    accountStatus: { textContent: "" },
  };

  const context = vm.createContext({
    ...elements,
    passwordRequestPending: false,
    setStatus(el, message, isError) {
      el.textContent = message;
      el.isError = Boolean(isError);
    },
    resetPasswordDialog() {
      elements.passwordCurrent.value = "";
      elements.passwordNew.value = "";
      elements.passwordConfirm.value = "";
    },
    showToast() {},
    window: {
      location: {
        set href(value) { redirects.push(value); },
      },
    },
    async fetch(url, options) {
      calls.push({ url, options });
      const response = responses.shift();
      if (response instanceof Error) throw response;
      return response || { ok: true, status: 200 };
    },
  });

  vm.runInContext(`${submitSource}\nthis.submit = submitPasswordChange;`, context);

  return {
    calls,
    redirects,
    elements,
    context,
    submit: () => context.submit({ preventDefault() {} }),
  };
}

async function main() {
  await test("HTML contains native dialog and three password inputs", () => {
    assert.match(html, /<dialog\b[^>]*id="change-password-dialog"/);
    for (const id of ["password-current", "password-new", "password-confirm"]) {
      assert.match(html, new RegExp(`id="${id}"[^>]*type="password"`));
    }
    assert.match(html, /id="password-show"/);
    assert.match(html, /id="password-dialog-status"/);
  });

  await test("Dialog has backdrop styling", () => {
    assert.match(css, /\.password-dialog::backdrop/);
  });

  await test("Change password no longer uses prompt", () => {
    const start = js.indexOf("function changePassword()");
    const end = js.indexOf("async function submitPasswordChange(", start);
    assert.ok(start >= 0 && end > start);
    assert.doesNotMatch(js.slice(start, end), /window\.prompt\s*\(/);
  });

  await test("Rejects missing current password without API request", async () => {
    const h = harness({ current: "" });
    await h.submit();
    assert.equal(h.calls.length, 0);
    assert.match(h.elements.passwordDialogStatus.textContent, /current password/i);
  });

  await test("Rejects short new password without API request", async () => {
    const h = harness({ next: "short", confirm: "short" });
    await h.submit();
    assert.equal(h.calls.length, 0);
    assert.match(h.elements.passwordDialogStatus.textContent, /8 characters/i);
  });

  await test("Rejects confirmation mismatch without API request", async () => {
    const h = harness({ confirm: "different-password" });
    await h.submit();
    assert.equal(h.calls.length, 0);
    assert.match(h.elements.passwordDialogStatus.textContent, /do not match/i);
  });

  await test("Sends only current and new passwords to expected API", async () => {
    const h = harness();
    await h.submit();
    assert.equal(h.calls.length, 1);
    assert.equal(h.calls[0].url, "/admin/api/auth/change-password");
    assert.equal(h.calls[0].options.method, "POST");
    const payload = JSON.parse(h.calls[0].options.body);
    assert.equal(payload.current_password, "old-password");
    assert.equal(payload.new_password, "new-password-123");
    assert.deepEqual(Object.keys(payload).sort(), [
      "current_password", "new_password"
    ]);
  });

  await test("Successful update clears form and redirects to login", async () => {
    const h = harness();
    await h.submit();
    assert.equal(h.elements.passwordDialog.open, false);
    assert.equal(h.elements.passwordCurrent.value, "");
    assert.equal(h.elements.passwordNew.value, "");
    assert.equal(h.elements.passwordConfirm.value, "");
    assert.deepEqual(h.redirects, ["/admin/login"]);
  });

  await test("Wrong current password keeps valid session and dialog open", async () => {
    const h = harness({
      responses: [
        { ok: false, status: 401 },
        { ok: true, status: 200 },
      ],
    });
    await h.submit();
    assert.equal(h.calls.length, 2);
    assert.equal(h.calls[1].url, "/admin/api/auth/me");
    assert.equal(h.elements.passwordDialog.open, true);
    assert.equal(h.redirects.length, 0);
    assert.match(h.elements.passwordDialogStatus.textContent, /incorrect/i);
  });

  await test("Expired session redirects to login", async () => {
    const h = harness({
      responses: [
        { ok: false, status: 401 },
        { ok: false, status: 401 },
      ],
    });
    await h.submit();
    assert.deepEqual(h.redirects, ["/admin/login"]);
    assert.equal(h.elements.passwordDialog.open, false);
  });

  await test("Server failure preserves dialog and permits retry", async () => {
    const h = harness({
      responses: [{ ok: false, status: 500 }],
    });
    await h.submit();
    assert.equal(h.elements.passwordDialog.open, true);
    assert.equal(h.elements.passwordSubmit.disabled, false);
    assert.equal(h.elements.passwordCancel.disabled, false);
    assert.equal(h.elements.passwordDialogStatus.isError, true);
  });

  await test("Network failure preserves dialog and permits retry", async () => {
    const h = harness({
      responses: [new Error("Connection refused")],
    });
    await h.submit();
    assert.equal(h.elements.passwordDialog.open, true);
    assert.equal(h.elements.passwordSubmit.disabled, false);
    assert.match(h.elements.passwordDialogStatus.textContent, /network error/i);
  });

  await test("Pending request cannot be submitted twice", async () => {
    const h = harness();
    vm.runInContext("passwordRequestPending = true", h.context);
    await h.submit();
    assert.equal(h.calls.length, 0);
  });

  await test("Cancel, Escape, and visibility handlers are wired", () => {
    assert.match(js, /passwordCancel\.addEventListener\("click", closePasswordDialog\)/);
    assert.match(js, /passwordDialog\.addEventListener\("cancel"/);
    assert.match(js, /passwordDialog\.addEventListener\("close", resetPasswordDialog\)/);
    assert.match(js, /passwordShow\.addEventListener\("change"/);
    assert.match(js, /passwordForm\.addEventListener\("submit", submitPasswordChange\)/);
  });

  console.log(`\nUX-01 regression: ${passed}/14 PASS`);
  if (passed !== 14) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
