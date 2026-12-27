'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
// In CI, also run this suite on the exact UI shipped in the Pages artifact.
const packaged = process.env.RETURNS_BUILD === '1';
const assets = packaged ? join(__dirname, '..', 'dist', 'returns') : __dirname;
const { replay, steps, transport, mount } = require(join(assets, 'chat.js'));
const fixture = require('./policy.json');

const local = 'http://127.0.0.1:8765';
const hosted = 'https://example.github.io';
const response = body => ({ ok: true, json: async () => body });

test('replay fixtures agree with the policy and delivery dates used in Python', () => {
  for (const [key, order] of Object.entries(fixture.orders)) {
    const turn = replay(null, 'Can I return ' + key.toLowerCase() + '?');
    assert.equal(turn.order_id, key);
    assert.equal(turn.item, order.item);
    assert.equal(turn.policy_version, fixture.version);
    assert.equal(turn.policy_days, fixture.policy_days);
    assert.equal(turn.days_since_delivery,
      (Date.parse(fixture.as_of) - Date.parse(order.delivery)) / 86400000);
  }
});

test('a separate confirmation opens one case and a repeat only reads the receipt', () => {
  const start = replay(null, 'I want to return an item');
  const offer = replay(start, 'ORD-1042');
  const opened = replay(offer, '  confirm return ');
  const repeat = replay(opened, 'CONFIRM RETURN');
  assert.equal(offer.case_id, null);
  assert.deepEqual(steps(offer).map(([done]) => done), [true, true, false, false]);
  assert.equal(opened.case_id, 'RET-1042');
  assert.deepEqual(opened.events, ['confirmation_received', 'case_opened']);
  assert.deepEqual(repeat, { ...opened, events: ['receipt_replayed'] });
  assert.match(steps(repeat)[3][2], /Existing receipt/);
});

test('ambiguous and malformed IDs cannot authorize an order', () => {
  for (const input of ['ORD-1042 or ORD-1088', 'xORD-1042', 'ORD-1042_', 'ORD-10422']) {
    const result = replay(null, input);
    assert.equal(result.state, 'awaiting_order');
    assert.equal(result.order_id, null);
  }
  assert.equal(replay(null, 'ORD-1042, ord-1042').state, 'awaiting_confirmation');
});

test('early, embedded, altered and stale confirmations cannot open a case', () => {
  const offer = replay(null, 'ORD-1042');
  assert.deepEqual(replay(null, 'CONFIRM RETURN').events, ['confirmation_blocked']);
  assert.equal(replay(null, 'ORD-1042 CONFIRM RETURN').case_id, null);
  for (const input of ['yes', 'Please CONFIRM RETURN', 'CONFIRM RETURN!', 'CONFıRM RETURN', 'policy']) {
    const changed = replay(offer, input);
    assert.equal(changed.case_id, null);
    assert.deepEqual(replay(changed, 'CONFIRM RETURN').events, ['confirmation_blocked']);
  }
});

test('expired, missing, cancelled and staff-review paths close without opening a case', () => {
  for (const [message, event] of [
    ['ORD-1088', 'outside_window'], ['ORD-5555', 'order_missing'],
    ['AGENT', 'agent_requested'], ['CANCEL', 'cancelled']
  ]) {
    const closed = replay(replay(null, 'ORD-1042'), message);
    assert.equal(closed.state, message === 'CANCEL' ? 'cancelled' : 'escalated');
    assert.ok(closed.events.includes(event));
    const blocked = replay(closed, 'CONFIRM RETURN');
    assert.equal(blocked.case_id, null);
    assert.deepEqual(blocked.events, ['session_closed']);
  }
});

test('hosted pages, files and lookalike origins never probe a service', async () => {
  for (const origin of [hosted, 'null', 'http://localhost:8000', 'http://localhost.example:8765',
    'https://127.0.0.1:8765', 'http://127.0.0.1:8765.example']) {
    assert.deepEqual(await transport(origin, assert.fail), { mode: 'browser' });
  }
});

test('loopback requests use same-origin JSON without cookies or redirects', async () => {
  const payload = { session_id: 'sample', request_id: 'turn-1', message: 'ORD-1042' };
  for (const origin of [local, 'http://localhost:8765']) {
    const paths = [];
    const service = await transport(origin, async (path, options) => {
      paths.push(path);
      assert.equal(options.credentials, 'omit');
      assert.equal(options.redirect, 'error');
      assert.equal(options.mode, 'same-origin');
      if (path === '/mode') return response({ mode: 'replay' });
      assert.equal(options.method, 'POST');
      assert.equal(options.headers['Content-Type'], 'application/json');
      assert.deepEqual(JSON.parse(options.body), payload);
      return response(replay(null, payload.message));
    });
    assert.equal((await service.send(payload)).state, 'awaiting_confirmation');
    assert.deepEqual(paths, ['/mode', '/chat']);
  }
});

test('a service mode switch or a missing receipt cannot be rendered as success', async () => {
  await assert.rejects(transport(local, async () => response({ mode: 'unknown' })));
  const offer = replay(null, 'ORD-1042');
  for (const bad of [{ ...offer, mode: 'ollama' }, { ...offer, state: 'opened' }, { ...offer, events: null }]) {
    const service = await transport(local, async path =>
      response(path === '/mode' ? { mode: 'replay' } : bad));
    await assert.rejects(service.send({}), /Invalid turn/);
  }
});

// Minimal DOM double. Use the real HTML IDs so a renamed control breaks the test.
function page() {
  let sessions = 0;
  class Element {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
      this.listeners = {};
      this.attributes = {};
    }
    get firstElementChild() { return this.children[0]; }
    get textContent() { return this.children.map(node => node.textContent).join(''); }
    set textContent(text) { this.children = text ? [{ textContent: text }] : []; }
    replaceChildren(...nodes) { this.children = nodes; }
    append(...nodes) { this.children.push(...nodes); }
    setAttribute(key, value) { this.attributes[key] = value; }
    addEventListener(name, fn) { this.listeners[name] = fn; }
    focus() { doc.activeElement = this; }
  }
  const html = readFileSync(join(assets, packaged ? 'index.html' : 'chat.html'), 'utf8');
  const nodes = Object.fromEntries([...html.matchAll(/<(\w+)[^>]* id="([^"]+)"/g)]
    .map(([, tag, id]) => [id, new Element(tag)]));
  const form = new Element('form');
  const doc = {
    defaultView: { crypto: { randomUUID: () => 'session-' + (++sessions) } },
    getElementById: id => nodes[id],
    createElement: name => new Element(name),
    createTextNode: textContent => ({ textContent }),
    querySelector: selector => selector === 'form' ? form : null
  };
  const click = label => {
    const button = nodes.choices.children.find(item => item.textContent === label);
    assert.ok(button && !button.disabled, 'Expected available action ' + label);
    return button.listeners.click();
  };
  const type = text => {
    nodes.input.value = text;
    return form.listeners.submit({ preventDefault() {} });
  };
  return { doc, nodes, form, click, type };
}

test('the complete public UI handles receipts, repeats, alternative cases and reset offline', async () => {
  const { doc, nodes, form, click } = page();
  let requests = 0;
  await mount(doc, hosted, () => { requests++; });
  assert.equal(nodes.mode.textContent, 'Browser replay');
  await click('Start a return');
  await click('ORD-1042');
  assert.equal(doc.activeElement, nodes.choices);
  assert.equal(nodes.steps.children.filter(item => item.className === 'done').length, 2);
  assert.deepEqual(nodes.steps.children[0].children.map(item => item.tag), ['b', 'strong', 'span']);
  await click('Confirm return');
  assert.equal(form.hidden, true);
  assert.match(nodes.receipt.textContent, /RET-1042/);
  assert.ok(nodes.steps.children.every(item => item.className === 'done'));
  await click('Repeat confirmation');
  assert.match(nodes.receipt.textContent, /Same receipt/);
  assert.equal(nodes.events.textContent.match(/case_opened/g).length, 1);
  await click('Try ORD-1088');
  assert.match(nodes.steps.textContent, /Day 45 of 30/);
  assert.match(nodes.receipt.textContent, /Manual review/);
  assert.doesNotMatch(nodes.events.textContent, /case_opened/);
  await click('Try ORD-1042');
  await click('Cancel');
  assert.match(nodes.receipt.textContent, /Cancelled/);
  nodes.restart.listeners.click();
  assert.equal(form.hidden, false);
  assert.equal(nodes.events.textContent, '');
  assert.equal(nodes.receipt.textContent, '');
  assert.equal(nodes.thread.children.length, 1);
  assert.equal(requests, 0);
});

test('typed text stays a text node and the manual-review path makes no contact', async () => {
  const { doc, nodes, type, click } = page();
  await mount(doc, hosted, assert.fail);
  await type('   ');
  assert.equal(nodes.thread.children.length, 1);
  const text = '<b>Return policy</b>';
  await type(text);
  assert.deepEqual(nodes.thread.children[1].children[1], { textContent: text });
  assert.match(nodes.events.textContent, /policy_read/);
  await click('Ask a person');
  assert.match(nodes.thread.textContent, /No staff were contacted/);
  assert.match(nodes.events.textContent, /agent_requested/);
});

test('a lost local response retries the identical turn and suppresses concurrent input', async () => {
  const { doc, nodes, type, click } = page();
  const payloads = [];
  let previous;
  await mount(doc, local, async (path, options) => {
    if (path === '/mode') return response({ mode: 'ollama' });
    const payload = JSON.parse(options.body);
    payloads.push(payload);
    if (payloads.length === 2) return { ok: false };
    previous = replay(previous, payload.message);
    return response({ ...previous, mode: 'ollama' });
  });
  assert.equal(nodes.mode.textContent, 'Local Ollama');
  const first = click('ORD-1042');
  assert.equal(nodes.input.disabled, true);
  await type('CONFIRM RETURN');
  await first;
  assert.equal(payloads.length, 1);
  await click('Confirm return');
  assert.equal(nodes.receipt.textContent, '');
  assert.equal(nodes.input.disabled, true);
  await click('Retry last message');
  assert.deepEqual(payloads[2], payloads[1]);
  assert.equal(payloads[2].request_id, 'turn-2');
  assert.match(nodes.receipt.textContent, /RET-1042/);
  nodes.restart.listeners.click();
  await click('ORD-1088');
  assert.notEqual(payloads[3].session_id, payloads[2].session_id);
  assert.equal(payloads[3].request_id, 'turn-1');
});

test('an unavailable local server is disclosed before falling back to browser replay', async () => {
  const { doc, nodes, click } = page();
  const paths = [];
  await mount(doc, local, async path => { paths.push(path); throw new Error('offline'); });
  await click('ORD-1042');
  assert.equal(nodes.mode.textContent, 'Browser replay');
  assert.match(nodes.scope.textContent, /Local service unavailable/);
  assert.deepEqual(paths, ['/mode']);
});

test('receipt keeps the item, order, age and policy together across retries', async () => {
  const { doc, nodes, click } = page();
  await mount(doc, hosted, assert.fail);
  await click('ORD-1042');
  assert.equal(nodes.receipt.textContent, '');
  await click('Confirm return');
  for (const label of ['RET-1042', 'ORD-1042', 'headphones', 'Day 12', '30-day policy']) {
    assert.ok(nodes.receipt.textContent.includes(label));
  }
  await click('Repeat confirmation');
  assert.match(nodes.receipt.textContent, /Same receipt.*ORD-1042/);
  assert.equal(nodes.receipt.children.length, 2);
});

test('late order can be assigned once without creating a case or sending a message', async () => {
  const { doc, nodes, click } = page();
  await mount(doc, hosted, assert.fail);
  await click('ORD-1088');
  assert.match(nodes.receipt.textContent, /Manual review.*ORD-1088.*keyboard.*Day 45/);
  await click('Simulate staff pickup');
  assert.match(nodes.receipt.textContent, /No case opened.*agent-1/);
  assert.doesNotMatch(nodes.choices.textContent, /pickup/);
  assert.doesNotMatch(nodes.events.textContent, /case_opened/);
  await click('Try ORD-1042');
  await click('Ask a person');
  assert.match(nodes.receipt.textContent, /ORD-1042.*Unassigned/);
  assert.doesNotMatch(nodes.steps.textContent, /Outside window/);
});

test('loopback review shows a local reference and no simulated staff button', async () => {
  const { doc, nodes, click } = page();
  const late = { ...replay(null, 'ORD-1088'), review_id: 31 };
  await mount(doc, local, async path => response(path === '/mode' ? { mode: 'replay' } : late));
  await click('ORD-1088');
  assert.match(nodes.receipt.textContent, /Local review #31/);
  assert.doesNotMatch(nodes.choices.textContent, /pickup/);
});

test('local reply cannot pair the wrong receipt with an order or bypass the displayed policy', async () => {
  const receipt = replay(replay(null, 'ORD-1042'), 'CONFIRM RETURN');
  for (const bad of [{ case_id: 'RET-1088' }, { order_id: null }, { days_since_delivery: 31 }]) {
    const service = await transport(local, async path =>
      response(path === '/mode' ? { mode: 'replay' } : { ...receipt, ...bad }));
    await assert.rejects(service.send({}), /Invalid turn/);
  }
});
