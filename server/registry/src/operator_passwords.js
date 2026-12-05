const { randomBytes, scrypt, timingSafeEqual } = require("node:crypto");
const { promisify } = require("node:util");

const derive = promisify(scrypt);
// Provisional work factor; benchmark on the intended Registry host before release.
const PARAMETERS = Object.freeze({ N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
const HASH_PREFIX = "scrypt$32768$8$3$";
const DUMMY_HASH = `${HASH_PREFIX}${"00".repeat(16)}$${"00".repeat(32)}`;

function validatePassword(password, { newPassword = true } = {}) {
  if (typeof password !== "string" || !password.isWellFormed() ||
      Buffer.byteLength(password, "utf8") > 512) return false;
  const length = [...password].length;
  return length >= (newPassword ? 15 : 1) && length <= 128;
}

function createPasswordService({ maxConcurrent = 2 } = {}) {
  if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > 4) {
    throw new Error("Invalid password hashing concurrency");
  }
  let inFlight = 0;
  async function run(password, salt) {
    if (inFlight >= maxConcurrent) {
      const error = new Error("Password service busy");
      error.code = "OPERATOR_AUTH_BUSY";
      throw error;
    }
    inFlight++;
    try {
      return await derive(password, salt, 32, PARAMETERS);
    } finally {
      inFlight--;
    }
  }
  return {
    async hash(password) {
      if (!validatePassword(password)) throw new Error("Invalid new password");
      const salt = randomBytes(16);
      const key = await run(password, salt);
      return `${HASH_PREFIX}${salt.toString("hex")}$${key.toString("hex")}`;
    },
    async verify(password, encoded) {
      if (!validatePassword(password, { newPassword: false })) return false;
      const match = typeof encoded === "string" &&
        /^scrypt\$32768\$8\$3\$([0-9a-f]{32})\$([0-9a-f]{64})$/.exec(encoded);
      if (!match) return false;
      const actual = await run(password, Buffer.from(match[1], "hex"));
      return timingSafeEqual(actual, Buffer.from(match[2], "hex"));
    },
  };
}

module.exports = { createPasswordService, validatePassword, DUMMY_HASH };
