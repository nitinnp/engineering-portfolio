import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { compileSnapshot } from './access.mjs';
import { createHandler, createPublishingDesk, DEMO_TIME, fixtureURL } from './server.mjs';

const fixture = () => JSON.parse(readFileSync(fixtureURL, 'utf8'));
const analyst = '0x' + 'a'.repeat(40);
const guest = '0x' + 'b'.repeat(40);
const brief = data => data.logs.find(log => log.contentId === 'brief');
const read = compileSnapshot(fixture());

test('a grant at the finality boundary is wallet-specific and case insensitive', () => {
  assert.equal(read('brief', '0x' + 'A'.repeat(40), DEMO_TIME).status, 'allowed');
  for (const wallet of [guest, '', null, analyst + '0', '0x' + '0'.repeat(40)]) {
    assert.deepEqual(read('brief', wallet, DEMO_TIME), { status: 'denied' });
  }
});

test('expiry is exclusive at the exact second', () => {
  const data = fixture();
  brief(data).expiresAt = DEMO_TIME + 60;
  const lookup = compileSnapshot(data);
  assert.equal(lookup('brief', analyst, DEMO_TIME + 59).status, 'allowed');
  assert.equal(lookup('brief', analyst, DEMO_TIME + 60).status, 'denied');
});

test('a publication hold overrides even a finalized grant', () => {
  assert.equal(read('draft', analyst, DEMO_TIME).status, 'denied');
  const data = fixture();
  data.catalog.find(item => item.id === 'draft').hidden = false;
  assert.equal(compileSnapshot(data)('draft', analyst, DEMO_TIME).status, 'allowed');
});

test('same-block grant and revoke replay by log index in either input order', () => {
  const data = fixture();
  data.logs.reverse();
  assert.equal(compileSnapshot(data)('estimate', analyst, DEMO_TIME).status, 'denied');
  assert.equal(read('estimate', analyst, DEMO_TIME).status, 'denied');
});

test('a later finalized grant restores access after a revoke', () => {
  const data = fixture();
  data.logs.push({ ...brief(data), logIndex: 1, contentId: 'estimate' });
  assert.equal(compileSnapshot(data)('estimate', analyst, DEMO_TIME).status, 'allowed');
});

test('a pending grant is withheld until finalization', () => {
  assert.equal(read('forecast', analyst, DEMO_TIME).status, 'denied');
  const data = fixture();
  data.finalizedBlock = 717;
  assert.equal(compileSnapshot(data)('forecast', analyst, DEMO_TIME).status, 'allowed');
});

test('a pending revoke suspends access even with a newer pending grant', () => {
  const data = fixture();
  data.logs.push({ ...brief(data), blockNumber: 719, contentId: 'appendix' });
  assert.equal(compileSnapshot(data)('appendix', analyst, DEMO_TIME).status, 'denied');
});

test('duplicate delivery is safe and conflicting delivery invalidates the view', () => {
  const data = fixture();
  data.logs.push({ ...brief(data) });
  assert.equal(compileSnapshot(data)('brief', analyst, DEMO_TIME).status, 'allowed');
  data.logs.at(-1).viewer = guest;
  assert.throws(() => compileSnapshot(data), /Conflicting/);
});

test('foreign, removed, malformed and future logs fail closed', () => {
  for (const patch of [{ address: guest }, { removed: true }, { removed: undefined },
    { name: 'Other' }, { expiresAt: 'never' }, { blockNumber: 721 }, { logIndex: -1 }]) {
    const data = fixture();
    Object.assign(brief(data), patch);
    assert.throws(() => compileSnapshot(data), /Invalid snapshot/);
  }
});

test('rejects incompatible chains, watermarks and ambiguous publication state', () => {
  for (const patch of [{ chainId: 1 }, { finalizedBlock: 721 }, { observedAt: -1 },
    { catalog: [{ ...fixture().catalog[0], hidden: undefined }] }]) {
    assert.throws(() => compileSnapshot({ ...fixture(), ...patch }), /Invalid snapshot/);
  }
});

test('a compiled view is isolated from mutable source data', () => {
  const data = fixture();
  const lookup = compileSnapshot(data);
  data.catalog[0].body = 'changed';
  const result = lookup('brief', analyst, DEMO_TIME);
  assert.deepEqual(result, read('brief', analyst, DEMO_TIME));
  assert.throws(() => { result.item.body = 'changed'; }, TypeError);
});

test('invalid clocks and stale or future snapshots are unavailable', () => {
  assert.equal(read('brief', analyst, DEMO_TIME + 300).status, 'allowed');
  for (const now of [NaN, undefined, DEMO_TIME - 1, DEMO_TIME + 301]) {
    assert.deepEqual(read('brief', analyst, now), { status: 'unavailable' });
  }
});

// Exercise the same HTTP handler as the server without listening on a port.
function request(url, viewer = 'analyst', method = 'GET', now = DEMO_TIME) {
  return dispatch(createHandler(fixture(), () => now), url, viewer, method);
}

function dispatch(handler, url, viewer = 'analyst', method = 'GET') {
  const captured = {};
  const response = {
    writeHead(status, headers) { Object.assign(captured, { status, headers }); },
    end(body) { captured.payload = JSON.parse(body); }
  };
  handler({
    url, method, headers: { 'x-demo-viewer': viewer }
  }, response);
  return captured;
}

test('GET returns only the published fields and disallows storage', () => {
  const result = request('/v1/content/brief');
  assert.equal(result.status, 200);
  assert.equal(result.headers['Cache-Control'], 'private, no-store');
  assert.deepEqual(result.payload, read('brief', analyst, DEMO_TIME).item);
});

test('unknown, hidden, expired, pending and revoked resources look identical', () => {
  const missing = request('/v1/content/unknown');
  assert.equal(missing.status, 404);
  assert.deepEqual(missing.payload, { error: 'not_found' });
  for (const id of ['draft', 'minutes', 'estimate', 'forecast', 'appendix', '../brief', 'brief?x']) {
    assert.deepEqual(request('/v1/content/' + id), missing);
  }
  assert.deepEqual(request('/v1/content/brief', 'guest'), missing);
});

test('rejects unknown viewers and write methods, and returns 503 for stale data', () => {
  const path = '/v1/content/brief';
  assert.equal(request(path, analyst).status, 403);
  assert.equal(request(path, 'analyst', 'POST').status, 405);
  assert.equal(request(path, 'analyst', 'POST').headers.Allow, 'GET');
  assert.equal(request(path, 'analyst', 'GET', DEMO_TIME + 301).status, 503);
});

test('withdrawal takes effect at the same URL and looks like a missing document', () => {
  const desk = createPublishingDesk(fixture());
  const path = '/v1/content/brief';
  assert.equal(dispatch(desk.handler, path).status, 200);
  const receipt = desk.withdraw('brief');
  assert.deepEqual(dispatch(desk.handler, path), dispatch(desk.handler, '/v1/content/unknown'));
  desk.restore(receipt);
  assert.equal(dispatch(desk.handler, path).status, 200);
  assert.equal(dispatch(desk.handler, path, 'guest').status, 404);
});

test('an earlier or copied receipt cannot clear a newer hold', () => {
  const desk = createPublishingDesk(fixture());
  const first = desk.withdraw('brief');
  const second = desk.withdraw('brief');
  for (const receipt of [first, { ...second }, null]) {
    assert.throws(() => desk.restore(receipt), /receipt/);
  }
  assert.equal(dispatch(desk.handler, '/v1/content/brief').status, 404);
  desk.restore(second);
  assert.throws(() => desk.restore(second), /receipt/);
});

test('restoring a hold never publishes hidden or revoked material', () => {
  const desk = createPublishingDesk(fixture());
  for (const id of ['draft', 'estimate', 'appendix', 'minutes']) {
    desk.restore(desk.withdraw(id));
    assert.equal(dispatch(desk.handler, '/v1/content/' + id).status, 404);
  }
  assert.throws(() => desk.withdraw('fake'), /Unknown document/);
});

test('a pending shorter grant cuts access without waiting for finality', () => {
  const data = fixture();
  data.logs.push({ ...brief(data), blockNumber: 719, expiresAt: DEMO_TIME + 2 });
  const lookup = compileSnapshot(data);
  assert.equal(lookup('brief', analyst, DEMO_TIME + 1).status, 'allowed');
  assert.equal(lookup('brief', analyst, DEMO_TIME + 2).status, 'denied');
});

test('a pending extension cannot extend a shorter grant until finalized', () => {
  const data = fixture();
  data.logs.push({ ...brief(data), blockNumber: 719 });
  brief(data).expiresAt = DEMO_TIME + 10;
  assert.equal(compileSnapshot(data)('brief', analyst, DEMO_TIME + 10).status, 'denied');
  data.finalizedBlock = 719;
  assert.equal(compileSnapshot(data)('brief', analyst, DEMO_TIME + 10).status, 'allowed');
});
