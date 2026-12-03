"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const readline = require("readline");
const { Writable } = require("stream");
const { assertAdminPassword } = require("./admin-password-policy");

async function secret(label) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error("interactive terminal required");
  const muted = new Writable({ write(_chunk, _encoding, cb) { cb(); } });
  const rl = readline.createInterface({ input: process.stdin, output: muted, terminal: true });
  process.stdout.write(label);
  try {
    return await new Promise((resolve, reject) => {
      let done = false;
      const finish = (error, value) => {
        if (done) return;
        done = true;
        error ? reject(error) : resolve(value);
      };
      rl.on("SIGINT", () => finish(new Error("cancelled")));
      rl.on("close", () => finish(new Error("input closed")));
      rl.question("", (answer) => finish(null, answer));
    });
  } finally { rl.close(); process.stdout.write("\n"); }
}
async function newPassword() {
  const password = await secret("New admin password: ");
  assertAdminPassword(password);
  if (password !== await secret("Confirm new password: ")) throw new Error("password confirmation mismatch");
  return password;
}
function readCredential(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1) throw new Error("credential must be a regular, non-linked file");
  const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  if (typeof parsed.username !== "string" || !parsed.username || typeof parsed.password_hash !== "string") {
    throw new Error("invalid credential format");
  }
  return parsed;
}
function writeCredential(file, payload, { createOnly }) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (createOnly && fs.existsSync(file)) throw new Error("credential already exists: " + file);
  let originalStat = null;
  if (!createOnly) {
    readCredential(file);
    originalStat = fs.lstatSync(file);
    if (!originalStat.isFile() || originalStat.nlink !== 1) {
      throw new Error("unsafe credential file");
    }
  }
  const tmp = path.join(dir, `.${path.basename(file)}.${crypto.randomBytes(16).toString("hex")}.tmp`);
  let fd;
  try {
    fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW || 0), 0o600);
    fs.writeFileSync(fd, JSON.stringify(payload, null, 2) + "\n");
    if (originalStat) {
      const temporaryStat = fs.fstatSync(fd);
      if (
        temporaryStat.uid !== originalStat.uid ||
        temporaryStat.gid !== originalStat.gid
      ) {
        fs.fchownSync(fd, originalStat.uid, originalStat.gid);
      }
      // Finalized Registry credentials are read-only to their owner.
      // Keep the existing 0600 behavior for other credential files.
      fs.fchmodSync(fd, (originalStat.mode & 0o7777) === 0o400 ? 0o400 : 0o600);
    }
    fs.fsyncSync(fd);
    fs.closeSync(fd); fd = undefined;
    if (createOnly) fs.linkSync(tmp, file);
    else {
      readCredential(file);
      const currentStat = fs.lstatSync(file);
      if (
        !currentStat.isFile() ||
        currentStat.nlink !== 1 ||
        currentStat.dev !== originalStat.dev ||
        currentStat.ino !== originalStat.ino
      ) {
        throw new Error("credential changed during update");
      }
      fs.renameSync(tmp, file);
    }
    const dirfd = fs.openSync(dir, fs.constants.O_RDONLY);
    try { fs.fsyncSync(dirfd); } finally { fs.closeSync(dirfd); }
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    try { fs.unlinkSync(tmp); } catch (e) { if (e.code !== "ENOENT") throw e; }
  }
}
function parseFileArg(argv, defaultFile) {
  if (argv.length === 0) return defaultFile;
  if (argv.length === 2 && argv[0] === "--file" && argv[1]) return path.resolve(argv[1]);
  throw new Error("usage: script [--file /absolute/path/to/credential.json] (no password arguments)");
}
module.exports = { secret, newPassword, readCredential, writeCredential, parseFileArg };
