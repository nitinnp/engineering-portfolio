"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createViewer } = require("../viewer.cjs");
const viewer = "0x" + "a".repeat(40);
const deadline = 1767229200n; // 2026-01-01 01:00:00 UTC
const catalog = () => new Map([["brief", { published: true, body: "Contractor brief" }]]);

test("a lagging block cannot extend a preview past the exact server cutoff", async () => {
  let now = Number(deadline) - 1;
  const read = createViewer({ checkGrant: async () => [true, deadline] }, catalog(), () => now);
  assert.deepEqual(await read("brief", viewer),
    { status: "open", body: "Contractor brief", until: Number(deadline) });
  now++;
  assert.deepEqual(await read("brief", viewer), { status: "locked" });
});

test("a shortened grant or revocation replaces the previous result on the next read", async () => {
  let grant = [true, deadline];
  const read = createViewer({ checkGrant: async () => grant }, catalog(), () => Number(deadline) - 5);
  assert.equal((await read("brief", viewer)).status, "open");
  grant = [true, deadline - 10n];
  assert.deepEqual(await read("brief", viewer), { status: "locked" });
  grant = [false, deadline];
  assert.deepEqual(await read("brief", viewer), { status: "locked" });
});

test("a withdrawal during the registry read wins over an active grant", async () => {
  const files = catalog();
  const read = createViewer({ checkGrant: async () => {
    files.get("brief").published = false;
    return [true, deadline];
  } }, files, () => 1);
  assert.deepEqual(await read("brief", viewer), { status: "locked" });
});

test("malformed viewer identities and document slugs do not start a read", async () => {
  let calls = 0;
  const read = createViewer({ checkGrant: async () => { calls++; } }, catalog());
  for (const [id, address] of [["../brief", viewer], ["brief", "0x" + "0".repeat(40)],
                               ["brief", "contractor"], [null, viewer]]) {
    assert.deepEqual(await read(id, address), { status: "locked" });
  }
  assert.equal(calls, 0);
});

test("registry failures and unknown clocks never expose the preview", async () => {
  for (const grant of [async () => { throw new Error("offline"); }, async () => ["true", deadline],
                        async () => [true, "forever"], async () => null]) {
    const read = createViewer({ checkGrant: grant }, catalog(), () => 1);
    assert.deepEqual(await read("brief", viewer), { status: "unavailable" });
  }
  const read = createViewer({ checkGrant: async () => [true, deadline] }, catalog(), () => NaN);
  assert.deepEqual(await read("brief", viewer), { status: "unavailable" });
});
