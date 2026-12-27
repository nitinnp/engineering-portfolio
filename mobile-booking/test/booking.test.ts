import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { initial, receipt, reduce, reserve, type Visit } from '../booking.ts';

const lost = { type: 'book', loseResponse: true } as const;
const ok = { type: 'book', loseResponse: false } as const;
const visit: Visit = { slot: '9:00 AM', requestId: 'A' };

test('Lost acknowledgement creates only one booking after three attempts', () => {
  const state = reduce(reduce(reduce(initial(), lost), lost), ok);
  assert.equal(state.attempts, 3);
  assert.equal(state.visits.length, 1);
  assert.equal(state.phase, 'confirmed');
});
test('Cannot change a pending request or resubmit after success', () => {
  const state = reduce(initial(), lost);
  assert.equal(reduce(state, { type: 'choose', slot: '2:00 PM' }), state);
  const confirmed = reduce(state, ok);
  assert.equal(reduce(confirmed, ok), confirmed);
});
test('Same request ID cannot change its payload', () => {
  assert.throws(() => reserve([visit], { ...visit, slot: '2:00 PM' }), /Conflicting/);
});
test('Competing request cannot take an occupied time', () => {
  assert.throws(() => reserve([visit], { ...visit, requestId: 'B' }), /unavailable/);
});
test('Selection and session reset', () => {
  const chosen = reduce(initial(), { type: 'choose', slot: '11:30 AM' });
  const booked = reduce(chosen, ok);
  assert.equal(booked.visits[0]?.slot, '11:30 AM');
  assert.deepEqual(reduce(booked, { type: 'reset' }), initial());
});

test('Do not offer an unconfirmed receipt when the reply was lost', () => {
  const pending = reduce(initial(), lost);
  assert.equal(receipt(pending), null);
  assert.equal(pending.visits.length, 1);
  assert.equal(pending.confirmedBy, null);
});

test('Retry receipt refers to the selected time and original visit ID', () => {
  const selected = reduce(initial(), { type: 'choose', slot: '11:30 AM' });
  const confirmed = reduce(reduce(selected, lost), ok);
  assert.deepEqual(receipt(confirmed), {
    requestId: 'VISIT-042', slot: '11:30 AM', confirmedBy: 'retry', attempts: 2
  });
});

test('Status lookup confirms a reserved visit without another write', () => {
  const pending = reduce(initial(), lost);
  const found = reduce(pending, { type: 'lookup' });
  assert.equal(found.visits, pending.visits);
  assert.equal(found.attempts, 1);
  assert.equal(found.lookups, 1);
  assert.equal(receipt(found)?.confirmedBy, 'lookup');
  assert.equal(reduce(found, ok), found);
});

test('Missing, mismatched and ambiguous records cannot produce a receipt', () => {
  const pending = reduce(initial(), lost);
  const original = pending.visits[0]!;
  for (const visits of [[], [visit], [original, original], [{ ...original, slot: '2:00 PM' as const }]]) {
    const checked = reduce({ ...pending, visits }, { type: 'lookup' });
    assert.equal(checked.phase, 'uncertain');
    assert.equal(checked.lookups, 1);
    assert.equal(receipt(checked), null);
    assert.equal(checked.visits, visits);
    assert.equal(reduce(checked, ok), checked);
  }
});

test('Lookup is inert until a reply goes missing and after confirmation', () => {
  const start = initial();
  assert.equal(reduce(start, { type: 'lookup' }), start);
  const success = reduce(start, ok);
  assert.equal(receipt(success)?.confirmedBy, 'booking');
  assert.equal(reduce(success, { type: 'lookup' }), success);
  assert.equal(receipt(reduce(success, { type: 'reset' })), null);
});
