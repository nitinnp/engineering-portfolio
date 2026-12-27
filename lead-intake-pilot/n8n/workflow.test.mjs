import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const flow = JSON.parse(readFileSync(new URL('./workflow.json', import.meta.url), 'utf8'));
const nodes = new Map(flow.nodes.map(node => [node.name, node]));
const source = 'Five sample submissions';
const transform = 'Validate and deduplicate';
const branch = 'Needs human review?';

// Execute the repository's own exported source with the n8n input shape it uses.
// This harness is for trusted local fixtures. It is not a general workflow runner.
function execute(name, items) {
  const node = nodes.get(name);
  assert.equal(node.type, 'n8n-nodes-base.code');
  assert.equal(node.parameters.mode, 'runOnceForAllItems');
  const script = '(function () {\n' + node.parameters.jsCode + '\n})()';
  const result = runInNewContext(script, { $input: { all: () => structuredClone(items) } },
    { timeout: 1000, codeGeneration: { strings: false, wasm: false } });
  return structuredClone(result);
}

const sample = () => execute(source, [{ json: {} }]);
const classify = forms => execute(transform, forms.map(json => ({ json })));
const base = sample()[0].json;

test('workflow is manual, inactive and has only the two expected output branches', () => {
  assert.equal(flow.active, false);
  assert.equal(nodes.size, 6);
  assert.equal(new Set(flow.nodes.map(node => node.id)).size, 6);
  assert.equal(nodes.get('Run sample').type, 'n8n-nodes-base.manualTrigger');
  assert.equal(nodes.get(branch).type, 'n8n-nodes-base.if');
  for (const end of ['Inspect review queue', 'Inspect exceptions']) {
    assert.equal(nodes.get(end).type, 'n8n-nodes-base.noOp');
  }
  const edge = node => [{ node, type: 'main', index: 0 }];
  assert.deepEqual(flow.connections, {
    'Run sample': { main: [edge(source)] },
    [source]: { main: [edge(transform)] },
    [transform]: { main: [edge(branch)] },
    [branch]: { main: [edge('Inspect review queue'), edge('Inspect exceptions')] }
  });
  assert.ok(flow.nodes.every(node => !node.credentials));
});

test('exported IF predicate sends two submissions to review and three to exceptions', () => {
  const check = nodes.get(branch).parameters.conditions;
  assert.equal(check.conditions.length, 1);
  const [predicate] = check.conditions;
  assert.equal(predicate.leftValue, '={{ $json.route }}');
  assert.deepEqual(predicate.operator, { type: 'string', operation: 'equals' });
  assert.equal(predicate.rightValue, 'needs_review');
  const queues = {};
  const input = sample();
  assert.equal(input.length, 5);
  for (const { json } of execute(transform, input)) {
    const index = json.route === predicate.rightValue ? 0 : 1;
    const target = flow.connections[branch].main[index][0].node;
    (queues[target] ??= []).push(json.route);
  }
  assert.deepEqual(queues, {
    'Inspect review queue': ['needs_review', 'needs_review'],
    'Inspect exceptions': ['duplicate', 'conflict', 'invalid']
  });
});

test('item links survive fan-out and classification', () => {
  const input = sample();
  assert.ok(input.every(row => row.pairedItem.item === 0));
  const rows = execute(transform, input);
  assert.deepEqual(rows.map(row => row.pairedItem.item), [0, 1, 2, 3, 4]);
  assert.notEqual(rows[0].json.hint, rows[2].json.hint);
});

test('canonical IDs group retries and conflicts preserve the first payload', () => {
  const replay = { ...base, source_id: ' web-42 ', company: ' Sample Works  ' };
  const rows = classify([base, replay, { ...base, company: 'Changed' }, replay]);
  assert.deepEqual(rows.map(row => row.json.route), ['needs_review', 'duplicate', 'conflict', 'duplicate']);
  for (const { json } of rows.slice(1)) {
    assert.deepEqual(Object.keys(json).sort(), ['reason', 'route', 'source_id']);
  }
});

test('invalid fields and client approvals never reserve an ID or expose the original', () => {
  const bad = [null, { ...base, company: 5 }, { ...base, source_id: 'bad/id' },
    { ...base, state: 'approved' }, { ...base, inquiry: 'x'.repeat(501) },
    { ...base, last_name: '  ' }, { ...base, company: 'two\nlines' }];
  const rows = classify([...bad, base]);
  assert.equal(rows.pop().json.route, 'needs_review');
  assert.ok(rows.every(row => row.json.route === 'invalid' && !('company' in row.json)));
});

test('matching details under distinct source IDs remain independent', () => {
  const rows = classify([base, { ...base, source_id: 'WEB-75' }]);
  assert.deepEqual(rows.map(row => row.json.route), ['needs_review', 'needs_review']);
});

test('deduplication is batch-local and empty input produces no work', () => {
  assert.deepEqual(classify([]), []);
  for (let i = 0; i < 2; i++) assert.equal(classify([base])[0].json.route, 'needs_review');
});

test('a later conflict flags the first review item before routing', () => {
  const [first, , distinct] = execute(transform, sample());
  assert.equal(first.json.review_action, 'resolve_conflict');
  assert.equal(first.json.replay_count, 1);
  assert.equal(first.json.conflict_count, 1);
  assert.match(first.json.hint, /conflicting/);
  assert.equal(distinct.json.review_action, 'inspect');
  assert.equal(distinct.json.conflict_count, 0);
});

test('replaying the original after several conflicts never clears a hold', () => {
  const changed = { ...base, company: 'Another' };
  const [first] = classify([base, changed, { ...changed, last_name: 'Second' }, base]);
  assert.equal(first.json.review_action, 'resolve_conflict');
  assert.equal(first.json.conflict_count, 2);
  assert.equal(first.json.replay_count, 1);
  assert.equal(first.json.company, base.company);
  assert.equal(first.pairedItem.item, 0);
});

test('corrected form enters review once while the invalid row stays in exceptions', () => {
  const bad = sample()[4].json;
  const fixed = { ...bad, last_name: 'Example' };
  const rows = classify([bad, fixed, fixed]);
  assert.deepEqual(rows.map(row => row.json.route), ['invalid', 'needs_review', 'duplicate']);
  assert.equal(rows[1].json.review_action, 'inspect');
  assert.equal(rows[1].json.replay_count, 1);
  assert.equal(rows[1].json.conflict_count, 0);
  assert.equal(rows[1].pairedItem.item, 1);
});

test('a submitted review action cannot suppress conflict inspection', () => {
  const [first, injected] = classify([base, { ...base, review_action: 'approve' }]);
  assert.equal(injected.json.route, 'invalid');
  assert.equal(first.json.review_action, 'inspect');
  assert.equal(first.json.replay_count, 0);
});
