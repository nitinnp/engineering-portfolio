import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server.js';
import { batch, summarize, decide, visible, evaluate, assign, ownerOf, ownedQueue, pendingByTeam } from './review.js';

test('all checks and whole-answer failures are counted separately', () => {
  assert.deepEqual(summarize({}), {
    passed: 13, total: 15, flagged: 2, Pending: 5, Reviewed: 0, Escalated: 0
  });
});

test('answer and citation errors land in separate queues', () => {
  assert.deepEqual(visible('Answer', 'All', {}).map(r => r.topic), ['Returns']);
  assert.deepEqual(visible('Source', 'All', {}).map(r => r.topic), ['Warranty']);
});

test('correctly declining an unknown question counts as a clean answer', () => {
  assert.ok(visible('Clean', 'All', {}).some(r => r.topic === 'Cancellation'));
  assert.deepEqual(evaluate(['Unknown', '', false], ['Unknown', '', true]), ['Handoff']);
});

test('reviewing a reply updates its queue without changing source scores', () => {
  const before = Object.freeze({});
  const reviewed = decide(before, batch[0].id, 'Reviewed');
  assert.equal(visible('Answer', 'Pending', reviewed).length, 0);
  assert.equal(visible('Answer', 'Reviewed', reviewed).length, 1);
  assert.equal(summarize(reviewed).passed, summarize(before).passed);
  assert.equal(summarize(before).Pending, 5);
});

test('repeated decisions, escalation and reopening do not double count', () => {
  const id = batch[1].id;
  const first = decide({}, id, 'Reviewed');
  const twice = decide(first, id, 'Reviewed');
  const sent = decide(twice, id, 'Escalated');
  assert.equal(summarize(twice).Reviewed, 1);
  assert.equal(summarize(sent).Reviewed, 0);
  assert.equal(summarize(sent).Escalated, 1);
  assert.deepEqual(summarize(decide(sent, id, 'Pending')), summarize({}));
});

test('invalid actions never enter the batch', () => {
  assert.throws(() => decide({}, 'missing', 'Reviewed'), /Unknown/);
  assert.throws(() => decide({}, batch[0].id, 'Delete'), /Unknown/);
});

test('the React view renders the synthetic queue and selected comparison', async () => {
  // Match the production UMD global while rendering without a browser.
  globalThis.React = React;
  try {
    const { App } = await import('./app.js');
    const html = renderToStaticMarkup(React.createElement(App));
    assert.match(html, /Synthetic data/);
    assert.match(html, /13 \/ 15/);
    assert.match(html, /60 days/);
    assert.match(html, /30 days/);
    assert.match(html, /Pending by team/);
    assert.match(html, /Assigned team/);
    assert.match(html, /Knowledge base/);
    assert.equal((html.match(/aria-pressed="true"/g) || []).length, 1);
  } finally {
    delete globalThis.React;
  }
});

test('a transfer moves one pending task and keeps the original score', () => {
  const desk = { decisions: {}, assignments: {} };
  const moved = assign(desk, 'QA-101', 'Policy');
  assert.equal(ownerOf(desk.assignments, 'QA-101'), 'Support');
  assert.deepEqual(pendingByTeam(moved), { Support: 4, Policy: 1, 'Knowledge base': 0 });
  assert.deepEqual(summarize(moved.decisions), summarize(desk.decisions));
});

test('handoff of a reviewed reply reopens it once for the specialist', () => {
  const desk = { decisions: { 'QA-102': 'Reviewed' }, assignments: {} };
  const moved = assign(desk, 'QA-102', 'Knowledge base');
  assert.deepEqual(ownedQueue(moved, 'Knowledge base', 'Source', 'Pending'), [batch[1]]);
  assert.equal(ownedQueue(moved, 'Support', 'Source').length, 0);
  assert.equal(summarize(moved.decisions).Reviewed, 0);
  assert.equal(ownedQueue(moved, 'All').length, 5);
});

test('selecting the same team leaves an escalation untouched', () => {
  const desk = { decisions: { 'QA-101': 'Escalated' }, assignments: { 'QA-101': 'Policy' } };
  assert.equal(assign(desk, 'QA-101', 'Policy'), desk);
  assert.deepEqual(ownedQueue(desk, 'Policy', 'Answer', 'Escalated'), [batch[0]]);
});

test('multiple transfers preserve exactly one current owner and reject unknown subjects', () => {
  const desk = { decisions: {}, assignments: {} };
  const moved = assign(assign(desk, 'QA-101', 'Policy'), 'QA-101', 'Knowledge base');
  assert.deepEqual(pendingByTeam(moved), { Support: 4, Policy: 0, 'Knowledge base': 1 });
  assert.throws(() => assign(moved, 'QA-101', 'Unknown'), /team/);
  assert.throws(() => assign(moved, 'QA-999', 'Policy'), /reply/);
});
