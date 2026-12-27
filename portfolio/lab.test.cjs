'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { readFileSync } = require('node:fs');
const { labs, transition, ledger, mount, scenarios, walkthrough } = require('./lab.js');

const fixture = relative => JSON.parse(readFileSync(path.join(__dirname, '..', relative), 'utf8'));

function simulate(id) {
  const lab = labs[id];
  let state = Object.freeze({ ...lab.initial });
  return (key, value) => {
    if (key) state = Object.freeze(transition(lab, state, key, value));
    return { ...lab.view(state), state };
  };
}

test('intake blocks unapproved writes, recovers one lead and ignores a third attempt', () => {
  const step = simulate('lead-intake-pilot');
  assert.equal(step('sync').metrics['CRM writes'], 0);
  step('reject');
  assert.equal(step('approve').state.status, 'rejected');
  assert.equal(step('sync').metrics.Leads, 0);
  step('reset');
  step('approve');
  assert.equal(step('sync').state.status, 'held');
  assert.equal(step('sync').state.status, 'synced');
  assert.deepEqual(step('sync').metrics, { Inquiries: 1, 'CRM writes': 2, Leads: 1 });
  step('reset');
  step('lose', false);
  step('approve');
  assert.equal(step('sync').state.status, 'synced');
  assert.equal(step('sync').state.writes, 1);
});

test('booking locks the time after a lost reply and never duplicates the visit', () => {
  const step = simulate('mobile-booking');
  step('time', '2:00 PM');
  step('lose');
  step('time', '11:30 AM');
  step('lose');
  assert.equal(step('book').headline, 'Visit confirmed');
  assert.deepEqual(step('book').metrics, { Time: '2:00 PM', Requests: 3, Visits: 1 });
});

test('a mismatched suggestion cannot be approved or inherit a prior decision', () => {
  const step = simulate('ai-orchestration');
  assert.equal(step('approve').headline, 'Queue change staged');
  for (const queue of ['Unknown', 'Onboarding']) {
    step('queue', queue);
    assert.equal(step('approve').headline, 'Manual triage');
  }
  step('queue', 'Billing');
  step('hold');
  assert.equal(step('approve').headline, 'Change held');
  assert.equal(step().metrics['CRM writes'], 0);
});

test('the two signed commission errors cancel until only one is corrected', () => {
  const step = simulate('spring-commissions');
  assert.deepEqual(step().metrics, { 'Net paid': '$100.00', 'Net variance': '$0.00', Exceptions: 2 });
  assert.equal(step('paid', 125).metrics['Net variance'], '+$1.00');
  assert.equal(step('recovery', 25).metrics.Exceptions, 0);
  assert.equal(step('paid', 124).metrics['Net variance'], '−$1.00');
});

test('T004 conflicts hold both rows, a duplicate only one, and T003 rounds half up', () => {
  const step = simulate('databricks-commissions');
  assert.deepEqual(step().metrics, { Payable: 3, Exceptions: 7, 'Net commission': '$110.01' });
  assert.deepEqual(step('second', '$150').metrics, { Payable: 4, Exceptions: 6, 'Net commission': '$125.01' });
  assert.equal(step('second', 'Remove row').metrics.Exceptions, 5);
  assert.equal(step('half', false).metrics['Net commission'], '$125.00');
});

test('monitoring matches both stored reports and changes only the adjustable alert', () => {
  const step = simulate('mlops-delivery');
  for (const batch of ['Stable', 'Shifted']) {
    const report = fixture('mlops-delivery/' + batch.toLowerCase() + '.json');
    const { metrics } = step('batch', batch);
    assert.equal(metrics.Alerts, report.alerts.length);
    assert.equal(metrics['Flagged tickets'], Math.round(report.batch.flag_rate * report.size) + ' / 180');
  }
  assert.equal(step('threshold', 37).metrics.Alerts, 3);
  step('batch', 'Stable');
  assert.equal(step('threshold', 3).metrics.Alerts, 1);
});

test('approval, evidence changes and holds track the Angular release reducer', async () => {
  const lib = await import('../angular-release-planner/src/workflow.mjs');
  let example = lib.sampleChanges().find(item => item.id === 'CHG-042');
  const step = simulate('angular-release-planner');
  assert.equal(step('approve').state.approved, false);
  for (const [key, value, event, gate] of [
    ['review', true, 'gate', 'signoff'], ['approve', true, 'approve'],
    ['tests', false, 'gate', 'tests'], ['tests', true, 'gate', 'tests'], ['review', true, 'gate', 'signoff'],
    ['approve', true, 'approve'], ['hold', true, 'hold'], ['hold', false, 'hold']
  ]) {
    example = lib.transition(example, event, gate);
    const result = step(key, value);
    assert.equal(result.state.approved, example.approved);
    assert.equal(result.headline, lib.status(example) === 'Ready' ? 'Ready for approval' : lib.status(example));
  }
});

test('the reader alone has access until the exclusive deadline or revocation', () => {
  const step = simulate('evm-grants');
  assert.equal(step().headline, 'Access denied');
  assert.equal(step('grant').headline, 'Access allowed');
  assert.equal(step('user', 'Guest').headline, 'Access denied');
  step('user', 'Reader');
  assert.equal(step('time', '3599').headline, 'Access allowed');
  assert.equal(step('time', '3600').headline, 'Access denied');
  step('revoke');
  assert.equal(step('grant').state.granted, false);
  step('time', '0');
  step('grant');
  assert.equal(step('revoke').headline, 'Access denied');
});

test('support evaluation distinguishes field accuracy from fully passing responses', () => {
  const step = simulate('answer-quality');
  const reference = fixture('answer-quality/results.json').summary;
  assert.equal(step().metrics.Checks, reference.checks_passed + ' / ' + reference.checks_run);
  assert.equal(step().metrics['Fully correct'], reference.responses_passing_all_checks + ' / 5');
  assert.equal(step('days', '30 days').metrics.Checks, '14 / 15');
  assert.equal(step('source', 'DOC-3').metrics['To review'], 0);
  assert.equal(step('escalate', false).metrics['To review'], 1);
});

test('the first territorial match wins while unmapped personal leads require review', () => {
  const step = simulate('lead-routing');
  const reference = fixture('lead-routing/results.json');
  assert.equal(step().metrics['L-01'], reference.decisions[0].team);
  assert.equal(step().metrics.Routed, reference.summary.routed + ' / 5');
  assert.equal(step('order', 'NJ first').metrics['L-01'], 'NJ business');
  assert.equal(step('order', 'National first').metrics['L-01'], 'Business sales');
  assert.equal(step('state', 'TX').metrics['L-05'], 'Manual review');
  assert.equal(step('state', 'CA').metrics.Routed, '5 / 5');
});

test('credits stay separate from receipts, including split settlements', () => {
  const step = simulate('invoice-reconciliation');
  const expected = fixture('invoice-reconciliation/expected.json');
  const dollars = text => Number(text.replace(/[$,]/g, ''));
  assert.equal(dollars(step().metrics.Outstanding), Number(expected.outstanding));
  assert.equal(dollars(step().metrics.Credits), Number(expected.overpayments));
  assert.equal(step('split', false).metrics.Outstanding, '$1,560.00');
  step('paid', true);
  assert.equal(step('received', 950).metrics.Credits, '$80.00');
  assert.equal(step().metrics.Outstanding, '$150.00');
});

test('webhook replay checks both original identifiers against the sample ledger', () => {
  const events = fixture('webhook-retries/events.json').map(e => [e.event_id, e.payment_id, e.cents]);
  const reference = fixture('webhook-retries/expected.json');
  const result = ledger(events);
  assert.deepEqual(result.decisions, reference.deliveries.map(e => e.decision));
  assert.equal(result.total, reference.ledger_total_cents);
  assert.equal(ledger([...events, ['evt-71', 'pay-04', 1]]).decisions.at(-1), 'Review conflict');
  const step = simulate('webhook-retries');
  for (const [i, decision] of result.decisions.entries()) {
    assert.equal(step('deliveries', i + 1).headline, decision);
  }
  assert.deepEqual(step('replay').metrics, { Deliveries: 10, Payments: 3, 'Ledger total': '$265.00' });
  assert.equal(step('conflict', true).caution, true);
  assert.equal(step('replay').metrics['Ledger total'], '$265.00');
});

test('invalid keys, off-step values and malformed choices cannot change a simulation', () => {
  const step = simulate('invoice-reconciliation');
  const first = step().state;
  for (const [key, value] of [['__proto__', 1], ['paid', 'true'], ['received', 749],
    ['received', 1000], ['received', NaN]]) assert.equal(step(key, value).state, first);
  assert.equal(simulate('mobile-booking')('time', 'midnight').state.time, '9:00 AM');
});

// A small DOM double exercises mounting, event dispatch and reset without a browser.
class Element {
  constructor(tag) {
    this.tag = tag;
    this.dataset = {};
    this.children = [];
    this.listeners = {};
    this.ownerDocument = { createElement: name => new Element(name) };
  }
  setAttribute(key, value) { this[key] = value; }
  addEventListener(key, fn) { this.listeners[key] = fn; }
  append(...items) { this.children.push(...items); }
  replaceChildren(...items) { this.children = items; }
  all() { return [this, ...this.children.flatMap(item => item.all())]; }
}

test('all 20 labs replace previous controls, announce outcomes and reset in place', () => {
  const host = new Element('div');
  assert.equal(Object.keys(labs).length, 20);
  for (const [id, lab] of Object.entries(labs)) {
    mount(host, id);
    assert.equal(host.children.length, 1);
    const nodes = host.all();
    const status = nodes.find(node => node['aria-live'] === 'polite');
    assert.equal(status.children[0].textContent, lab.view(lab.initial).headline);
    const controls = nodes.filter(node => ['button', 'input', 'select'].includes(node.tag));
    assert.equal(controls.length, lab.fields.length + 3);
    for (const node of controls.slice(3)) {
      if (node.tag === 'select') node.value = node.children.at(-1).textContent;
      if (node.type === 'range') node.value = node.min;
      if (node.type === 'checkbox') node.checked = !node.checked;
      Object.values(node.listeners)[0]();
    }
    controls[0].listeners.click();
    assert.equal(status.children[0].textContent, lab.view(lab.initial).headline);
    assert.ok(controls.every(node => host.all().includes(node)));
  }
  mount(host, 'unknown');
  assert.equal(host.children.length, 0);
});

test('the catalog has one lab for each project including returns', () => {
  const folders = new Set(fixture('portfolio/catalog.json').map(project => project.folder));
  assert.deepEqual(new Set(Object.keys(labs)), folders);
});

test('a conflicting cent never changes the recorded claim or moves an adjuster backwards', () => {
  const step = simulate('java-claims-api');
  assert.deepEqual(step().metrics, { 'HTTP status': 201, Claim: 'Received', 'Amount on file': '$124.50' });
  for (const expected of ['Received', 'In review', 'Closed']) {
    if (expected !== 'Received') step('advance');
    assert.deepEqual(step('conflict').metrics,
      { 'HTTP status': 409, Claim: expected, 'Amount on file': '$124.50' });
    assert.deepEqual(step('retry').metrics,
      { 'HTTP status': 200, Claim: expected, 'Amount on file': '$124.50' });
  }
  assert.equal(step('advance').metrics.Claim, 'Closed');
});

test('Salesforce distinguishes ambiguous, created and updated Leads on one external ID', () => {
  const step = simulate('salesforce-integration');
  step('error', true);
  assert.deepEqual(step('run').metrics, { 'PATCH requests': 1, 'Saved leads': 0, 'HTTP status': 300 });
  assert.equal(step('run').metrics['HTTP status'], 201);
  assert.deepEqual(step('run').metrics, { 'PATCH requests': 3, 'Saved leads': 1, 'HTTP status': 204 });
  step('error', true);
  assert.deepEqual(step('run').metrics, { 'PATCH requests': 4, 'Saved leads': 1, 'HTTP status': 300 });
});

test('switching CRM operations clears the other run and a failed second page leaves no partial rows', () => {
  const step = simulate('salesforce-integration');
  step('run');
  step('task', 'Case sync');
  step('error', true);
  assert.deepEqual(step('run').metrics, { 'GET requests': 2, 'Saved cases': 0, 'Next window': 'Jan 1' });
  const recovered = step('run');
  assert.deepEqual(recovered.metrics, { 'GET requests': 4, 'Saved cases': 2, 'Next window': 'Jan 2' });
  assert.deepEqual(step('run').state, recovered.state);
  assert.equal(step('task', 'Lead upsert').metrics['Saved leads'], 0);
});

test('n8n separates identical deliveries, conflicting form IDs and incomplete submissions', () => {
  const step = simulate('lead-intake-pilot/n8n');
  assert.deepEqual(step().metrics, { Forms: 5, 'Human review': 2, Exceptions: 3 });
  assert.match(step().detail, /Duplicates 1 · Conflicts 1 · Invalid 1/);
  for (const [i, review] of [1, 1, 2, 2, 2].entries()) {
    const result = step('count', i + 1);
    assert.equal(result.metrics['Human review'], review);
    assert.equal(result.metrics.Exceptions, i + 1 - review);
  }
  step('distinct', true);
  assert.deepEqual(step('complete', true).metrics, { Forms: 5, 'Human review': 4, Exceptions: 1 });
  step('reset');
  step('count', 3);
  assert.equal(step('distinct', true).state.distinct, false);
  assert.equal(step('complete', true).state.complete, false);
});

test('review actions reproduce the React queue and never modify the 13 passed checks', async () => {
  const lib = await import('../react-operations/review.js');
  const step = simulate('react-operations');
  let source = {};
  assert.deepEqual(labs['react-operations'].fields[0].options, lib.batch.map(row => row.topic));
  for (const [index, key] of [[0, 'Escalated'], [1, 'Reviewed'], [1, 'Reviewed'], [4, 'Reviewed'], [0, 'Pending']]) {
    const row = lib.batch[index];
    step('topic', row.topic);
    source = lib.decide(source, row.id, key);
    const { Pending, Reviewed, Escalated, passed } = lib.summarize(source);
    assert.equal(passed, 13);
    assert.deepEqual(step(key).metrics, { Pending, Reviewed, Escalated });
  }
});

test('all document decisions match the Node projection across finality, viewer and staleness', async () => {
  const { compileSnapshot } = await import('../blockchain-access/access.mjs');
  const snapshot = fixture('blockchain-access/snapshot.json');
  const step = simulate('blockchain-access');
  const expected = { allowed: 200, denied: 404, unavailable: 503 };
  for (const finalized of [false, true]) {
    const check = compileSnapshot({ ...snapshot, finalizedBlock: snapshot.finalizedBlock + Number(finalized) });
    step('finalized', finalized);
    for (const file of snapshot.catalog) {
      const name = file.id[0].toUpperCase() + file.id.slice(1);
      assert.equal(step('file', name).state.file, name);
      for (const [viewer, address] of [['Analyst', snapshot.logs[0].viewer], ['Guest', '0x' + 'b'.repeat(40)]]) {
        step('viewer', viewer);
        for (const stale of [true, false]) {
          const actual = check(file.id, address, snapshot.observedAt + (stale ? 301 : 0));
          assert.equal(step('stale', stale).metrics['HTTP status'], expected[actual.status]);
        }
      }
    }
  }
});

test('wallet replay agrees with BigInt reconciliation and blocks a missing removal', async () => {
  const { reconcile } = await import('../crypto-ledger/ledger.mjs');
  const source = fixture('crypto-ledger/fixture.json');
  const step = simulate('crypto-ledger');
  for (const repeat of [false, true]) {
    const logs = repeat ? [...source.logs, source.logs[0]] : source.logs;
    step('repeat', repeat);
    for (const [offset, delta] of [['One unit lower', -1n], ['Exact', 0n], ['One unit higher', 1n]]) {
      const closingUnits = String(BigInt(source.closingUnits) + delta);
      const report = reconcile({ ...source, logs, closingUnits });
      const view = step('offset', offset);
      assert.equal(view.caution, !report.matched);
      assert.equal(view.metrics.Deliveries, report.deliveries);
      assert.equal(view.metrics.Entries, report.activity.length);
      assert.equal(view.metrics['Unit difference'], String(delta));
      assert.ok(view.detail.includes(report.calculatedClosing));
    }
  }
  assert.throws(() => reconcile({ ...source, logs: source.logs.filter(log => !log.removed) }), /Ambiguous/);
  assert.equal(step('removal', false).metrics.Entries, 'Held');
});

test('both attribution rules reconcile all six orders for every lookback from 1 to 45 days', () => {
  const data = fixture('marketing-attribution/fixture.json');
  const step = simulate('marketing-attribution');
  assert.deepEqual(step().metrics, { Search: '$180.00', Email: '$220.00', Unassigned: '$245.00' });
  const usd = cents => '$' + (cents / 100).toFixed(2);
  for (const model of ['First tagged', 'Last tagged']) {
    step('model', model);
    for (let days = 1; days <= 45; days++) {
      const totals = { Search: 0, Email: 0, Unassigned: 0 };
      for (const order of data.orders) {
        const eligible = data.visits.filter(visit => {
          const age = Date.parse(order.at) - Date.parse(visit.at);
          return visit.visitor === order.visitor && age >= 0 && age <= days * 86400000 &&
            visit.url.includes('utm_campaign=');
        }).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
        const url = eligible.at(model === 'First tagged' ? 0 : -1)?.url;
        const key = /utm_source=search/i.test(url) ? 'Search' : /utm_medium=email/i.test(url) ? 'Email' : 'Unassigned';
        totals[key] += order.gross_cents - order.refund_cents;
      }
      const view = step('days', days);
      for (const [key, cents] of Object.entries(totals)) assert.equal(view.metrics[key], usd(cents));
      assert.equal(totals.Search + totals.Email + totals.Unassigned, 64500);
    }
  }
});

test('every guided example can be repeated, stepped back and reset through the same inputs', () => {
  assert.deepEqual(Object.keys(scenarios).sort(), Object.keys(labs).sort());
  for (const [folder, lab] of Object.entries(labs)) {
    const host = new Element('div');
    mount(host, folder);
    const [reset, play, undo] = host.all().filter(el => el.tag === 'button');
    const live = host.all().find(el => el['aria-live']);
    const trace = host.all().find(el => el.tag === 'ol');
    const path = walkthrough(folder);
    assert.ok(path.length >= 3, folder);
    assert.equal(undo.disabled, true);
    for (let i = 0; i < 2; i++) {
      play.listeners.click();
      assert.equal(trace.children.length, path.length, folder);
      for (let j = path.length - 1; j >= 0; j--) {
        assert.ok(path[j].evidence, folder);
        assert.equal(live.children[0].textContent, path[j].headline);
        assert.equal(live.children.at(-1).textContent, path[j].evidence);
        assert.doesNotMatch(path[j].evidence, /undefined|NaN/);
        assert.equal(undo.disabled, j === 0);
        undo.listeners.click();
      }
    }
    play.listeners.click();
    reset.listeners.click();
    assert.ok(trace.hidden);
    assert.equal(live.children[0].textContent, lab.view(lab.initial).headline);
  }
});

test('the chat and the inline return retain one receipt, and confirmation of a late order stays disabled', () => {
  const step = simulate('returns-assistant');
  step('lookup');
  const first = step('confirm');
  assert.equal(first.metrics.Receipt, 'RET-1042');
  assert.deepEqual(step('confirm').metrics, first.metrics);
  step('order', 'ORD-1088');
  const late = step('lookup');
  assert.equal(late.headline, 'Manual review');
  assert.equal(step('confirm').state, late.state);
  assert.equal(late.metrics.Receipt, 'None');
});

test('a status lookup proves one write while keeping a confirmed slot immutable', () => {
  const go = simulate('mobile-booking');
  assert.equal(go('lookup').state.lookups, 0);
  go('lose');
  const found = go('lookup');
  assert.deepEqual(found.metrics, { Time: '9:00 AM', Requests: 1, Visits: 1 });
  assert.equal(found.state.lookups, 1);
  assert.equal(go('time', '2:00 PM').state, found.state);
  assert.equal(go('book').state, found.state);
});

test('corrected warranty and proposed queue have independent approvals', () => {
  const go = simulate('ai-orchestration');
  assert.equal(go('sign').state.correction, 'draft');
  assert.equal(go('repair').state.correction, 'held');
  go('approve');
  assert.equal(go('sign').state.correction, 'staged');
  const mismatch = go('queue', 'Unknown');
  assert.equal(mismatch.state.decision, 'pending');
  assert.equal(mismatch.state.correction, 'staged');
  assert.equal(mismatch.metrics['CRM writes'], 0);
});

test('the default review capacity agrees with the stored monitoring reports, independently of drift alerts', () => {
  const path = walkthrough('mlops-delivery');
  for (const row of path.slice(0, 3)) {
    const s = fixture('mlops-delivery/' + row.state.batch.toLowerCase() + '.json').staffing;
    assert.equal(row.evidence, s.flagged + ' flagged · ' + s.scheduled + ' scheduled · ' + s.overflow + ' overflow');
  }
  assert.match(path.at(-1).evidence, /0 overflow/);
  assert.equal(path.at(-1).headline, 'Pause new releases');
});

test('changing evidence revokes both approvals and requires a fresh risk decision after testing', () => {
  const go = simulate('angular-release-planner');
  go('review', true);
  go('approve');
  assert.equal(go('tests', false).metrics.Approval, 'Revoked');
  assert.equal(go('review', true).state.review, false);
  go('tests', true);
  assert.equal(go('approve').state.approved, false);
  go('review', true);
  assert.equal(go('approve').state.revoked, false);
});

test('payment removes an invoice draft and reopening cannot restore stale text', () => {
  const go = simulate('invoice-reconciliation');
  assert.equal(go('draft').state.draft, true);
  assert.equal(go('paid', true).state.draft, false);
  assert.equal(go('draft').state.draft, false);
  assert.equal(go('paid', false).state.draft, false);
  assert.match(walkthrough('invoice-reconciliation')[1].evidence, /Unsent.*1,250.*INV-104/);
});

test('replaying a commission file leaves broker totals alone, but a correction is a different input', () => {
  const go = simulate('databricks-commissions');
  const base = go().metrics;
  assert.deepEqual(go('replay').metrics, base);
  assert.equal(go('second', '$150').state.replay, false);
  assert.equal(go('replay').metrics['Net commission'], '$125.01');
});

test('handoff reopens one reply and leaves other owners intact', () => {
  const go = simulate('react-operations');
  go('Reviewed');
  assert.equal(go('team', 'Policy').metrics.Pending, 5);
  assert.equal(go('topic', 'Warranty').state.team, 'Support');
  go('team', 'Knowledge base');
  go('Escalated');
  assert.equal(go('topic', 'Returns').state.team, 'Policy');
  assert.equal(go('Reviewed').metrics.Escalated, 1);
});

test('the reader loses every trace of preview content in the current result at expiry', () => {
  const path = walkthrough('evm-grants');
  assert.match(path.at(-2).evidence, /Launch plan/);
  assert.match(path.at(-1).evidence, /Preview locked/);
  assert.doesNotMatch(path.at(-1).evidence, /Launch plan/);
});
