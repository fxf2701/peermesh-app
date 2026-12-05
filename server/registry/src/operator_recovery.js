const { randomBytes, createHash, createHmac, timingSafeEqual } = require("node:crypto");

function digest(purpose, value) {
  return createHash("sha256").update(`peermesh/operator/${purpose}/v1\0`).update(value).digest("hex");
}

function recoveryDigest(code) {
  if (typeof code !== "string" || !/^[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{8}){3}$/.test(code)) return null;
  return digest("recovery", code.replace(/-/g, "").toLowerCase());
}

function generateRecoveryCodes() {
  const codes = Array.from({ length: 10 }, () => randomBytes(16).toString("hex").match(/.{8}/g).join("-").toUpperCase());
  return { codes, digests: codes.map(recoveryDigest) };
}

function sessionDigest(token) {
  if (typeof token !== "string" || !/^[0-9a-f]{64}$/.test(token)) return null;
  return digest("session", token);
}

function csrfToken(token) {
  if (!sessionDigest(token)) return null;
  // Derived from the browser's high-entropy session secret; not stored in SQLite.
  return createHmac("sha256", Buffer.from(token, "hex")).update("peermesh/operator/csrf/v1").digest("hex");
}

function verifyCsrf(token, supplied) {
  const expected = csrfToken(token);
  return !!expected && typeof supplied === "string" && /^[0-9a-f]{64}$/.test(supplied) &&
    timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(supplied, "hex"));
}

module.exports = { generateRecoveryCodes, recoveryDigest, sessionDigest, csrfToken, verifyCsrf };
