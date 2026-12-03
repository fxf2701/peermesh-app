#!/usr/bin/env node
"use strict";

const assert = require("node:assert/strict");

const {
  validateCredentialMetadata
} = require("./production-preflight");

const valid = {
  isFile: () => true,
  nlink: 1,
  uid: 20001,
  gid: 20001,
  mode: 0o100400
};

const cases = [
  {
    name: "valid dedicated runtime identity",
    stat: valid,
    expectedPass: true
  },
  {
    name: "legacy UID/GID 1000",
    stat: { ...valid, uid: 1000, gid: 1000 },
    expectedPass: false
  },
  {
    name: "root-owned credentials",
    stat: { ...valid, uid: 0, gid: 0 },
    expectedPass: false
  },
  {
    name: "wrong UID only",
    stat: { ...valid, uid: 1000 },
    expectedPass: false
  },
  {
    name: "wrong GID only",
    stat: { ...valid, gid: 1000 },
    expectedPass: false
  },
  {
    name: "writable owner mode 0600",
    stat: { ...valid, mode: 0o100600 },
    expectedPass: false
  },
  {
    name: "group-readable mode 0640",
    stat: { ...valid, mode: 0o100640 },
    expectedPass: false
  },
  {
    name: "world-readable mode 0644",
    stat: { ...valid, mode: 0o100644 },
    expectedPass: false
  },
  {
    name: "hard-linked credentials",
    stat: { ...valid, nlink: 2 },
    expectedPass: false
  },
  {
    name: "directory instead of regular file",
    stat: { ...valid, isFile: () => false },
    expectedPass: false
  },
  {
    name: "missing owner permissions",
    stat: { ...valid, mode: 0o100000 },
    expectedPass: false
  },
  {
    name: "owner executable mode 0700",
    stat: { ...valid, mode: 0o100700 },
    expectedPass: false
  }
];

for (const test of cases) {
  let error = null;

  try {
    validateCredentialMetadata(test.stat);
  } catch (caught) {
    error = caught;
  }

  const actualPass = error === null;

  assert.equal(
    actualPass,
    test.expectedPass,
    `${test.name}: unexpected validation result`
  );

  console.log(`PASS: ${test.name}`);
}

console.log(
  `C2.4-B4.2 metadata regression: ${cases.length}/${cases.length} PASS`
);
