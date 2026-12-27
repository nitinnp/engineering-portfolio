"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const solc = require("solc");
const { createViewer } = require("../viewer.cjs");
const ganache = require("ganache");
const { BrowserProvider, ContractFactory, ZeroAddress } = require("ethers");

function compile() {
  const file = "GrantRegistry.sol";
  const content = fs.readFileSync(path.join(__dirname, "..", "contracts", file), "utf8");
  const result = JSON.parse(solc.compile(JSON.stringify({
    language: "Solidity",
    sources: { [file]: { content } },
    settings: {
      evmVersion: "shanghai",
      outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } },
    },
  })));
  const errors = (result.errors || []).filter(issue => issue.severity === "error");
  assert.deepEqual(errors, [], errors.map(e => e.formattedMessage).join("\n"));
  return result.contracts[file].GrantRegistry;
}

async function expectError(call, name) {
  await assert.rejects(call, error =>
    error.code === "CALL_EXCEPTION" && error.revert?.name === name
  );
}

async function mined(transaction) {
  const receipt = await (await transaction).wait();
  assert.equal(receipt.status, 1);
  assert.equal(receipt.logs.length, 1);
  return receipt.logs[0];
}

test("GrantRegistry on an isolated EVM", async t => {
  const compiled = compile();
  const local = ganache.provider({
    chain: { chainId: 31337, hardfork: "shanghai", time: new Date("2026-01-01T00:00:00Z") },
    miner: { timestampIncrement: 0 },
    wallet: { totalAccounts: 3 },
    logging: { quiet: true },
  });
  const provider = new BrowserProvider(local, undefined, { cacheTimeout: -1 });
  provider.pollingInterval = 50;
  t.after(async () => {
    provider.destroy();
    await local.disconnect();
  });

  const issuer = await provider.getSigner(0);
  const reader = await provider.getSigner(1);
  const viewer = await reader.getAddress();
  const guest = await (await provider.getSigner(2)).getAddress();
  const factory = new ContractFactory(compiled.abi, "0x" + compiled.evm.bytecode.object, issuer);
  const registry = await factory.deploy();
  await registry.waitForDeployment();
  const now = (await provider.getBlock("latest")).timestamp;
  const expiry = now + 3600;
  let requestTime = now;
  const preview = createViewer(registry, new Map([
    ["brief", { published: true, body: "Contractor brief" }]
  ]), () => requestTime);

  await t.test("deployer is issuer and access starts closed", async () => {
    assert.equal(await registry.issuer(), await issuer.getAddress());
    assert.equal(await registry.hasAccess("brief", viewer), false);
  });

  await t.test("invalid subjects and nonfuture deadlines revert", async () => {
    for (const id of ["", "Draft", "-draft", "two words", "a".repeat(49)]) {
      await expectError(registry.grant.staticCall(id, viewer, expiry), "InvalidContentId");
    }
    await expectError(registry.grant.staticCall("brief", ZeroAddress, expiry), "InvalidViewer");
    await expectError(registry.grant.staticCall("brief", viewer, now), "InvalidExpiry");
    await expectError(registry.grant.staticCall("brief", viewer, now - 1), "InvalidExpiry");
  });

  await t.test("grant is scoped by viewer and document and emits a decodable event", async () => {
    const log = await mined(registry.grant("brief", viewer, expiry));
    assert.equal(log.fragment.name, "AccessGranted");
    assert.deepEqual([...log.args], ["brief", viewer, BigInt(expiry)]);
    assert.equal(await registry.hasAccess("brief", viewer), true);
    assert.equal(await registry.hasAccess("brief", guest), false);
    assert.equal(await registry.hasAccess("draft", viewer), false);
  });

  await t.test("the reader releases published content only to the granted viewer", async () => {
    assert.deepEqual(await preview("brief", viewer),
      { status: "open", body: "Contractor brief", until: expiry });
    assert.deepEqual(await preview("brief", guest), { status: "locked" });
  });

  await t.test("a viewer cannot grant or revoke access", async () => {
    const viewerContract = registry.connect(reader);
    await expectError(viewerContract.grant.staticCall("brief", guest, expiry), "IssuerOnly");
    await expectError(viewerContract.revoke.staticCall("brief", viewer), "IssuerOnly");
    assert.equal(await registry.hasAccess("brief", viewer), true);
  });

  await t.test("revocation clears the deadline and a duplicate revoke fails", async () => {
    const log = await mined(registry.revoke("brief", viewer));
    assert.equal(log.fragment.name, "AccessRevoked");
    assert.deepEqual([...log.args], ["brief", viewer]);
    assert.equal(await registry.expiresAt("brief", viewer), 0n);
    assert.deepEqual(await preview("brief", viewer), { status: "locked" });
    assert.equal(await registry.hasAccess("brief", viewer), false);
    await expectError(registry.revoke.staticCall("brief", viewer), "NoGrant");
  });

  await t.test("a new grant can be shortened and expires at the exact boundary", async () => {
    await mined(registry.grant("brief", viewer, expiry + 600));
    await mined(registry.grant("brief", viewer, expiry));
    assert.equal(await registry.expiresAt("brief", viewer), BigInt(expiry));
    for (const timestamp of [expiry - 1, expiry]) {
      await local.request({ method: "evm_mine", params: [timestamp] });
      assert.equal((await provider.getBlock("latest")).timestamp, timestamp);
      assert.equal(await registry.hasAccess("brief", viewer), timestamp < expiry);
      requestTime = timestamp;
      assert.deepEqual(await preview("brief", viewer), timestamp === expiry
        ? { status: "locked" }
        : { status: "open", body: "Contractor brief", until: expiry });
    }
  });
});
