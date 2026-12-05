const test = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { createPasswordService, validatePassword, DUMMY_HASH } = require("../src/operator_passwords");
const { generateRecoveryCodes, recoveryDigest, sessionDigest, csrfToken, verifyCsrf } = require("../src/operator_recovery");
const { normalizeUsername } = require("../src/operator_auth");

test("username and password validation preserves exact passwords", () => {
  assert.equal(normalizeUsername("Alice-01"), "alice-01");
  for (const v of [null, {}, " ab", "éclair", "ab", "a".repeat(33)]) assert.equal(normalizeUsername(v), null);
  assert.equal(validatePassword("x".repeat(7)), false);
  assert.equal(validatePassword("x".repeat(8)), true);
  assert.equal(validatePassword("x".repeat(14)), true);
  assert.equal(validatePassword("😀".repeat(7)), false);
  assert.equal(validatePassword("😀".repeat(8)), true);
  assert.equal(validatePassword("x", { newPassword: false }), true);
  assert.equal(validatePassword("x".repeat(128)), true);
  assert.equal(validatePassword("x".repeat(129)), false);
  assert.equal(validatePassword("😀".repeat(128)), true);
  assert.equal(validatePassword("\ud800".repeat(8)), false);
});

test("async scrypt, unique salts, exact password, malformed hash and bounded concurrency", async () => {
  const svc = createPasswordService({ maxConcurrent: 1 });
  const password = "  a long test passphrase  ";
  let timerRan = false;
  const pending = svc.hash(password);
  await assert.rejects(svc.hash(password), { code: "OPERATOR_AUTH_BUSY" });
  await new Promise(resolve => setImmediate(() => { timerRan = true; resolve(); }));
  assert.equal(timerRan, true);
  const first = await pending;
  const second = await svc.hash(password);
  assert.notEqual(first, second);
  assert.equal(await svc.verify(password, first), true);
  assert.equal(await svc.verify(password.trim(), first), false);
  assert.equal(await svc.verify(password, "scrypt$999999999$8$3$00$00"), false);
  assert.equal(await svc.verify(password, DUMMY_HASH), false);
});

test("recovery and session secrets have distinct digests and CSRF binding", () => {
  const { codes, digests } = generateRecoveryCodes();
  assert.equal(codes.length, 10);
  assert.equal(new Set(codes).size, 10);
  assert.equal(new Set(digests).size, 10);
  for (let i = 0; i < 10; i++) {
    assert.match(codes[i], /^[A-F0-9]{8}(?:-[A-F0-9]{8}){3}$/);
    assert.equal(recoveryDigest(codes[i].toLowerCase()), digests[i]);
  }
  assert.equal(recoveryDigest("bad"), null);
  const a = randomBytes(32).toString("hex");
  const b = randomBytes(32).toString("hex");
  assert.notEqual(sessionDigest(a), a);
  assert.notEqual(csrfToken(a), sessionDigest(a));
  assert.equal(verifyCsrf(a, csrfToken(a)), true);
  assert.equal(verifyCsrf(b, csrfToken(a)), false);
  assert.equal(verifyCsrf(a, "bad"), false);
  assert.equal(sessionDigest("bad"), null);
});
