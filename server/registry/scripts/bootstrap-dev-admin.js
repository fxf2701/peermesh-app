#!/usr/bin/env node
"use strict";
const { assertAdminPassword } = require("../../admin-password-policy");

const fs = require("fs");
const path = require("path");
const { randomBytes, scryptSync } = require("crypto");
const readline = require("readline");
const { Writable } = require("stream");

const DEFAULT_OUTPUT = path.resolve(
  __dirname,
  "../config/admin_credentials.dev.json"
);

async function promptPassword(label) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error("interactive terminal required");
  }

  const mutedOutput = new Writable({
    write(chunk, encoding, callback) {
      callback();
    },
  });

  const rl = readline.createInterface({
    input: process.stdin,
    output: mutedOutput,
    terminal: true,
  });

  process.stdout.write(label);

  try {
    return await new Promise((resolve, reject) => {
      let settled = false;

      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        if (error) reject(error);
        else resolve(value);
      };

      rl.on("SIGINT", () => {
        finish(new Error("password input cancelled"));
      });

      rl.on("close", () => {
        finish(new Error("password input closed"));
      });

      rl.question("", (answer) => {
        finish(null, answer);
      });
    });
  } finally {
    rl.close();
    process.stdout.write("\n");
  }
}
async function main() {
  const output = path.resolve(
    process.argv[2] || DEFAULT_OUTPUT
  );

  if (fs.existsSync(output)) {
    throw new Error(`credential file already exists: ${output}`);
  }

  const username = "admin";

  const password = await promptPassword("Admin password: ");

  assertAdminPassword(password);

  const confirm = await promptPassword("Confirm password: ");

  if (password !== confirm) {
    throw new Error("password confirmation mismatch");
  }

  const salt = randomBytes(16);
  const N = 16384;
  const r = 8;
  const p = 1;

  const key = scryptSync(password, salt, 32, { N, r, p });

  const passwordHash = [
    "scrypt",
    N,
    r,
    p,
    salt.toString("hex"),
    key.toString("hex"),
  ].join("$");

  fs.mkdirSync(path.dirname(output), {
    recursive: true,
    mode: 0o700,
  });

  const temporary = path.join(
    path.dirname(output),
    `.${path.basename(output)}.${randomBytes(16).toString("hex")}.tmp`
  );

  let fd;
  let temporaryCreated = false;

  try {
    fd = fs.openSync(
      temporary,
      fs.constants.O_WRONLY |
        fs.constants.O_CREAT |
        fs.constants.O_EXCL |
        (fs.constants.O_NOFOLLOW || 0),
      0o600
    );

    temporaryCreated = true;

    fs.writeFileSync(
      fd,
      JSON.stringify(
        {
          username,
          password_hash: passwordHash,
        },
        null,
        2
      ) + "\n"
    );

    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;

    // Atomic publication without replacing an existing credential.
    fs.linkSync(temporary, output);
  } finally {
    if (fd !== undefined) {
      fs.closeSync(fd);
    }

    if (temporaryCreated) {
      fs.unlinkSync(temporary);
    }
  }

  console.log(`\n[OK] Credential created: ${output}`);
}

main().catch((error) => {
  console.error(`[ERROR] ${error.message}`);
  process.exitCode = 1;
});
