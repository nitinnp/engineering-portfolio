import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { reconcile, format } from './ledger.mjs';

const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const fixture = read('fixture.json');
const [first, , self, old, removal, replacement] = fixture.logs;

test('sample preserves the final base unit and excludes failed and unrelated transfers', () => {
  const report = reconcile(fixture);
  assert.deepEqual(report, read('expected.json'));
  assert.equal(report.calculatedClosing, '13.750000000000000001');
  assert.deepEqual(report.ignored, { repeated: 1, removed: 1, failed: 1, unrelated: 1 });
  assert.deepEqual(report.activity.map(row => row.direction), ['incoming', 'self', 'outgoing']);
  assert.equal(report.activity[0].balance, report.activity[1].balance);
});

test('removal delivered first still cancels the orphan', () => {
  assert.deepEqual(reconcile({ ...fixture, logs: [...fixture.logs].reverse() }), reconcile(fixture));
  assert.equal(reconcile({ ...fixture, logs: [removal] }).activity.length, 0);
});

test('unresolved fork fails rather than double counting', () => {
  assert.throws(() => reconcile({ ...fixture, logs: [old, replacement] }), /Ambiguous/);
});

test('orphan audit identifies the discarded debit and surviving block without a second posting', () => {
  const report = reconcile({ ...fixture, logs: [removal, ...fixture.logs] });
  assert.equal(report.orphaned.length, 1);
  const [orphan] = report.orphaned;
  assert.equal(orphan.amount, '2.000000000000000000');
  assert.equal(orphan.discardedHash, old.blockHash);
  assert.equal(orphan.activeHash, replacement.blockHash);
  assert.equal(report.decision, 'Reconciled');
  assert.equal(report.differenceUnits, '0');
  assert.equal(reconcile({ ...fixture, logs: [removal] }).orphaned[0].activeHash, null);
});

test('a one-unit discrepancy requires investigation even at eighteen decimals', () => {
  const report = reconcile({ ...fixture, closingUnits: String(BigInt(fixture.closingUnits) + 1n) });
  assert.equal(report.differenceUnits, '1');
  assert.equal(report.decision, 'Investigate difference');
});

test('a matching final balance cannot conceal an earlier negative balance', () => {
  const debit = { ...first, from: first.to, to: first.from, units: '1' };
  const credit = { ...self, from: first.from, units: '1' };
  assert.throws(() => reconcile({ ...fixture, openingUnits: '0', closingUnits: '0',
    logs: [credit, debit] }), /Impossible running balance at block 101, log 0/);
});

test('a canonical transfer cannot exceed the maximum token balance', () => {
  assert.throws(() => reconcile({ ...fixture, openingUnits: String((1n << 256n) - 1n),
    logs: [first] }), /Impossible running balance/);
});

test('a block hash cannot be reused at another height', () => {
  assert.throws(() => reconcile({ ...fixture, logs: [first, { ...self, blockHash: first.blockHash }] }),
    /several heights/);
});

test('one transaction can be re-included only after its original block was removed', () => {
  const replay = { ...replacement, transactionHash: old.transactionHash };
  assert.throws(() => reconcile({ ...fixture, logs: [first, { ...replay, transactionHash: first.transactionHash }] }),
    /Conflicting transaction/);
  const report = reconcile({ ...fixture, logs: [old, removal, replay] });
  assert.equal(report.activity.length, 1);
  assert.equal(report.activity[0].amount, '1.250000000000000000');
});

test('one transaction cannot have both a failed and successful receipt', () => {
  const failed = { ...first, logIndex: 1, receiptStatus: 0 };
  assert.throws(() => reconcile({ ...fixture, logs: [first, failed] }), /Conflicting transaction/);
});

test('same position cannot change its payload', () => {
  assert.throws(() => reconcile({ ...fixture, logs: [first, { ...first, units: '3' }] }), /Conflicting/);
});

test('two logs in a transaction stay distinct and sort by index', () => {
  const second = { ...first, logIndex: 1, units: '0' };
  const report = reconcile({ ...fixture, logs: [second, first] });
  assert.deepEqual(report.activity.map(row => row.logIndex), [0, 1]);
});

test('self transfer ignores case and has zero net change', () => {
  const report = reconcile({ ...fixture, logs: [{ ...self, from: self.from.toUpperCase() }] });
  assert.equal(report.calculatedClosing, report.opening);
});

test('amounts support 0, 6 and 18 decimals without Number conversion', () => {
  assert.equal(format(17n, 0), '17');
  assert.equal(format(-1n, 6), '-0.000001');
  assert.equal(format(1n, 18), '0.000000000000000001');
  assert.throws(() => format(1n, 256), /decimals/);
  for (const value of [12, '-1', '1.01', '01', (1n << 256n).toString()]) {
    assert.throws(() => reconcile({ ...fixture, openingUnits: value }));
  }
});

test('reject a foreign chain or token and malformed metadata', () => {
  for (const change of [{ chainId: 1 }, { token: first.from }, { event: 'Approval' },
    { block: 100 }, { removed: 'true' }, { receiptStatus: 2 }, { logIndex: -1 }]) {
    assert.throws(() => reconcile({ ...fixture, logs: [{ ...first, ...change }] }));
  }
});

test('CLI separates one-unit mismatch from malformed input', () => {
  const run = input => spawnSync(process.execPath, [
    fileURLToPath(new URL('./ledger.mjs', import.meta.url)), '-'
  ], { input: JSON.stringify(input), encoding: 'utf8' });
  const mismatch = run({ ...fixture, closingUnits: '13750000000000000000' });
  assert.equal(mismatch.status, 1);
  assert.equal(JSON.parse(mismatch.stdout).difference, '-0.000000000000000001');
  assert.equal(run({}).status, 2);
});
