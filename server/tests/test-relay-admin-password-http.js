"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");

const { createAdminRouter } = require("../relay/src/routes_admin");
const { hashPassword } = require("../relay/src/admin_auth");

test("Relay Admin HTTP password boundaries and session invalidation", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "relay-admin-password-"));
  fs.chmodSync(dir, 0o700);

  const credential = path.join(dir, "admin_auth.json");
  const initialPassword = "InitialPass123!";
  const password7 = "abcdefg";
  const password8 = "abcdefgh";
  const password12 = "abcdefghijkl";

  fs.writeFileSync(
    credential,
    JSON.stringify({
      username: "admin",
      password_hash: hashPassword(initialPassword),
    }) + "\n",
    { mode: 0o600 }
  );

  const router = createAdminRouter({
    config: {
      adminAuthFile: credential,
      adminSessionTtlSeconds: 3600,
      adminSessionCookieName: "test_relay_admin_session",
      dataDir: dir,
    },
  });

  const server = http.createServer(async (req, res) => {
    try {
      const handled = await router.route(req, res);
      if (!handled && !res.writableEnded) {
        res.writeHead(404);
        res.end();
      }
    } catch (error) {
      if (!res.headersSent) {
        res.writeHead(500);
        res.end();
      } else {
        res.destroy();
      }
    }
  });

  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });

    const base = `http://127.0.0.1:${server.address().port}`;

    async function request(endpoint, payload, cookie) {
      const response = await fetch(base + endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(cookie ? { Cookie: cookie } : {}),
        },
        body: JSON.stringify(payload),
      });

      return {
        status: response.status,
        cookie: response.headers.get("set-cookie")?.split(";")[0] || "",
      };
    }

    async function login(password) {
      return request("/admin/api/auth/login", {
        username: "admin",
        password,
      });
    }

    async function change(cookie, currentPassword, newPassword) {
      return request(
        "/admin/api/auth/change-password",
        {
          current_password: currentPassword,
          new_password: newPassword,
        },
        cookie
      );
    }

    const firstLogin = await login(initialPassword);
    assert.equal(firstLogin.status, 200);
    assert.ok(firstLogin.cookie);

    const rejected7 = await change(
      firstLogin.cookie,
      initialPassword,
      password7
    );
    assert.equal(rejected7.status, 400);

    assert.equal((await login(initialPassword)).status, 200);

    const accepted8 = await change(
      firstLogin.cookie,
      initialPassword,
      password8
    );
    assert.equal(accepted8.status, 200);

    const oldSession = await change(
      firstLogin.cookie,
      initialPassword,
      password12
    );
    assert.equal(oldSession.status, 401);

    assert.equal((await login(initialPassword)).status, 401);

    const secondLogin = await login(password8);
    assert.equal(secondLogin.status, 200);

    const accepted12 = await change(
      secondLogin.cookie,
      password8,
      password12
    );
    assert.equal(accepted12.status, 200);

    assert.equal((await login(password8)).status, 401);
    assert.equal((await login(password12)).status, 200);

    const stat = fs.statSync(credential);
    assert.equal(stat.mode & 0o777, 0o600);
    assert.equal(stat.nlink, 1);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
