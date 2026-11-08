"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { writeCredential } = require("../admin-credential-tools");
const { saveAdminAuth } = require("../relay/src/admin_auth");

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "peermesh-auth-test-"));
  const file = path.join(dir, "admin_auth.json");

  fs.writeFileSync(
    file,
    JSON.stringify({
      username: "admin",
      password_hash: "test-hash-before"
    }),
    { mode: 0o600 }
  );

  fs.chmodSync(file, 0o600);

  return {
    dir,
    file,
    cleanup() {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
}

function metadata(file) {
  const stat = fs.lstatSync(file);
  return {
    uid: stat.uid,
    gid: stat.gid,
    mode: stat.mode & 0o777,
    nlink: stat.nlink
  };
}

test("CLI writer preserves credential ownership", () => {
  const f = fixture();

  try {
    const before = metadata(f.file);

    writeCredential(
      f.file,
      {
        username: "admin",
        password_hash: "test-hash-after"
      },
      { createOnly: false }
    );

    const after = metadata(f.file);

    assert.equal(after.uid, before.uid);
    assert.equal(after.gid, before.gid);
    assert.equal(after.mode, 0o600);
    assert.equal(after.nlink, 1);
  } finally {
    f.cleanup();
  }
});

test("Relay writer preserves credential ownership", () => {
  const f = fixture();

  try {
    const before = metadata(f.file);

    const result = saveAdminAuth({
      config: { adminAuthFile: f.file },
      username: "admin",
      passwordHash: "test-hash-after"
    });

    assert.equal(result.ok, true);

    const after = metadata(f.file);

    assert.equal(after.uid, before.uid);
    assert.equal(after.gid, before.gid);
    assert.equal(after.mode, 0o600);
    assert.equal(after.nlink, 1);
  } finally {
    f.cleanup();
  }
});

test("CLI writer rejects symlink destination", () => {
  const f = fixture();

  try {
    const target = path.join(f.dir, "target.json");
    const link = path.join(f.dir, "linked.json");

    fs.writeFileSync(target, "protected");
    fs.symlinkSync(target, link);

    assert.throws(() => {
      writeCredential(
        link,
        { username: "admin", password_hash: "changed" },
        { createOnly: false }
      );
    });

    assert.equal(fs.readFileSync(target, "utf8"), "protected");
  } finally {
    f.cleanup();
  }
});

test("CLI writer rejects hard-linked destination", () => {
  const f = fixture();

  try {
    const link = path.join(f.dir, "hardlink.json");
    fs.linkSync(f.file, link);

    assert.throws(() => {
      writeCredential(
        f.file,
        { username: "admin", password_hash: "changed" },
        { createOnly: false }
      );
    });
  } finally {
    f.cleanup();
  }
});

test("CLI writer rejects invalid credential JSON", () => {
  const f = fixture();

  try {
    fs.writeFileSync(f.file, "{invalid-json");

    assert.throws(() => {
      writeCredential(
        f.file,
        { username: "admin", password_hash: "changed" },
        { createOnly: false }
      );
    });

    assert.equal(fs.readFileSync(f.file, "utf8"), "{invalid-json");
  } finally {
    f.cleanup();
  }
});

test("CLI writer preserves non-root ownership when executed as root", {
  skip: process.getuid?.() !== 0 ? "requires root" : false
}, () => {
  const f = fixture();

  try {
    fs.chownSync(f.file, 1000, 1000);

    const before = metadata(f.file);

    writeCredential(
      f.file,
      {
        username: "admin",
        password_hash: "test-hash-after"
      },
      { createOnly: false }
    );

    const after = metadata(f.file);

    assert.deepEqual(
      { uid: after.uid, gid: after.gid, mode: after.mode },
      { uid: before.uid, gid: before.gid, mode: 0o600 }
    );
  } finally {
    f.cleanup();
  }
});

test("Relay writer preserves non-root ownership when executed as root", {
  skip: process.getuid?.() !== 0 ? "requires root" : false
}, () => {
  const f = fixture();

  try {
    fs.chownSync(f.file, 1000, 1000);

    const before = metadata(f.file);

    const result = saveAdminAuth({
      config: { adminAuthFile: f.file },
      username: "admin",
      passwordHash: "test-hash-after"
    });

    assert.equal(result.ok, true);

    const after = metadata(f.file);

    assert.deepEqual(
      { uid: after.uid, gid: after.gid, mode: after.mode },
      { uid: before.uid, gid: before.gid, mode: 0o600 }
    );
  } finally {
    f.cleanup();
  }
});

test("Relay writer fails closed when ownership cannot be preserved", {
  skip: process.getuid?.() !== 0 ? "requires root" : false
}, () => {
  const f = fixture();
  const originalFchown = fs.fchownSync;

  try {
    fs.chownSync(f.file, 1000, 1000);

    const before = fs.readFileSync(f.file, "utf8");

    fs.fchownSync = () => {
      const err = new Error("simulated ownership failure");
      err.code = "EPERM";
      throw err;
    };

    const result = saveAdminAuth({
      config: { adminAuthFile: f.file },
      username: "admin",
      passwordHash: "test-hash-after"
    });

    assert.equal(result.ok, false);
    assert.equal(result.error, "auth_write_failed");
    assert.equal(fs.readFileSync(f.file, "utf8"), before);
    assert.deepEqual(
      fs.readdirSync(f.dir).sort(),
      ["admin_auth.json"]
    );
  } finally {
    fs.fchownSync = originalFchown;
    f.cleanup();
  }
});

test("CLI writer fails closed when ownership cannot be preserved", {
  skip: process.getuid?.() !== 0 ? "requires root" : false
}, () => {
  const f = fixture();
  const originalFchown = fs.fchownSync;

  try {
    fs.chownSync(f.file, 1000, 1000);

    const before = fs.readFileSync(f.file, "utf8");

    fs.fchownSync = () => {
      const err = new Error("simulated ownership failure");
      err.code = "EPERM";
      throw err;
    };

    assert.throws(() => {
      writeCredential(
        f.file,
        { username: "admin", password_hash: "test-hash-after" },
        { createOnly: false }
      );
    }, { code: "EPERM" });

    assert.equal(fs.readFileSync(f.file, "utf8"), before);
    assert.deepEqual(
      fs.readdirSync(f.dir).sort(),
      ["admin_auth.json"]
    );
  } finally {
    fs.fchownSync = originalFchown;
    f.cleanup();
  }
});

test("Relay writer rejects destination replacement before rename", () => {
  const f = fixture();
  const originalFsync = fs.fsyncSync;
  let replaced = false;

  try {
    fs.fsyncSync = (fd) => {
      if (!replaced) {
        const stat = fs.fstatSync(fd);

        if (stat.isFile() && stat.size > 0) {
          const replacement = path.join(f.dir, "replacement.json");
          fs.writeFileSync(
            replacement,
            JSON.stringify({
              username: "admin",
              password_hash: "replacement-hash"
            }),
            { mode: 0o600 }
          );
          fs.renameSync(replacement, f.file);
          replaced = true;
        }
      }

      return originalFsync(fd);
    };

    const result = saveAdminAuth({
      config: { adminAuthFile: f.file },
      username: "admin",
      passwordHash: "test-hash-after"
    });

    assert.equal(replaced, true);
    assert.equal(result.ok, false);
    assert.equal(result.error, "auth_file_changed");

    const stored = JSON.parse(fs.readFileSync(f.file, "utf8"));
    assert.equal(stored.password_hash, "replacement-hash");
  } finally {
    fs.fsyncSync = originalFsync;
    f.cleanup();
  }
});
