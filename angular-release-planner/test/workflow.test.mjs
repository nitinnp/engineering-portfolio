import test from 'node:test';
import assert from 'node:assert/strict';
import { blocked, nextOwners, gates, sampleChanges, selectChanges, status, transition } from '../src/workflow.mjs';

test('queue contains distinct changes and all four states', () => {
  const rows = sampleChanges();
  assert.equal(new Set(rows.map(r => r.id)).size, rows.length);
  assert.deepEqual(rows.map(status), ['In review', 'On hold', 'Ready', 'Approved', 'In review']);
});

test('high risk needs a fourth, independent check', () => {
  const [high, , medium] = sampleChanges();
  assert.equal(gates(high).length, 4);
  assert.equal(gates(medium).length, 3);
  assert.equal(status(transition(high, 'gate', 'signoff')), 'Ready');
  assert.equal(high.done.length, 3);
});

test('missing evidence or a hold blocks approval', () => {
  const [high, , ready] = sampleChanges();
  assert.throws(() => transition(high, 'approve'), /ready/);
  const held = transition(ready, 'hold');
  assert.equal(status(held), 'On hold');
  assert.throws(() => transition(held, 'approve'), /ready/);
});

test('restoring evidence does not restore approval', () => {
  const approved = transition(sampleChanges()[2], 'approve');
  assert.equal(status(approved), 'Approved');
  const pending = transition(approved, 'gate', 'tests');
  assert.equal(status(pending), 'In review');
  assert.equal(status(transition(pending, 'gate', 'tests')), 'Ready');
});

test('clearing a hold also requires fresh approval', () => {
  const approved = sampleChanges()[3];
  assert.equal(status(transition(transition(approved, 'hold'), 'hold')), 'Ready');
  assert.throws(() => transition(approved, 'approve'));
});

test('filters preserve order and leave the queue untouched', () => {
  const queue = sampleChanges();
  assert.deepEqual(selectChanges(queue, 'In review').map(c => c.id), ['CHG-042', 'CHG-046']);
  assert.equal(selectChanges(queue, 'All').length, 5);
  assert.equal(selectChanges([], 'Ready').length, 0);
});

test('unexpected inputs fail explicitly', () => {
  const queue = sampleChanges();
  assert.throws(() => transition(queue[2], 'gate', 'signoff'));
  assert.throws(() => transition(queue[2], 'invalid'));
  assert.throws(() => selectChanges(queue, 'unknown'));
});

test('editing a high-risk approval withdraws both permissions and names the next owners', () => {
  const ready = transition(sampleChanges()[0], 'gate', 'signoff');
  const approved = transition(ready, 'approve');
  const changed = transition(approved, 'gate', 'tests');
  assert.equal(changed.lastApproved, 2);
  assert.equal(changed.revision, 3);
  assert.equal(changed.invalidation, 'Quality check changed');
  assert.deepEqual(changed.done, ['scope', 'rollback']);
  assert.deepEqual(nextOwners(changed), ['Quality', 'Risk', 'Release manager']);
  assert.deepEqual(nextOwners(approved), []);
});

test('risk cannot sign incomplete evidence in the interface or domain', () => {
  const changed = transition(sampleChanges()[0], 'gate', 'rollback');
  assert.ok(blocked(changed, 'signoff'));
  assert.throws(() => transition(changed, 'gate', 'signoff'), /complete evidence/);
  assert.equal(blocked(changed, 'rollback'), false);
});

test('restoring tests still requires an independent signoff and a fresh decision', () => {
  const signed = transition(sampleChanges()[0], 'gate', 'signoff');
  const changed = transition(transition(signed, 'approve'), 'gate', 'tests');
  const fixed = transition(changed, 'gate', 'tests');
  assert.deepEqual(nextOwners(fixed), ['Risk', 'Release manager']);
  assert.throws(() => transition(fixed, 'approve'), /ready/);
  const ready = transition(fixed, 'gate', 'signoff');
  assert.deepEqual(nextOwners(ready), ['Release manager']);
  const approved = transition(ready, 'approve');
  assert.equal(approved.lastApproved, 5);
  assert.equal(approved.invalidation, undefined);
  assert.equal(status(approved), 'Approved');
});

test('a hold routes to the owning team and the previous approval stays withdrawn', () => {
  const held = transition(sampleChanges()[3], 'hold');
  assert.deepEqual(nextOwners(held), ['Service tools']);
  const released = transition(held, 'hold');
  assert.equal(released.invalidation, 'Release placed on hold');
  assert.deepEqual(nextOwners(released), ['Release manager']);
});
