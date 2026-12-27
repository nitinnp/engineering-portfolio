/** A fixed batch. Reviewer decisions never modify the original mock responses. */
const fixtures = [
  ['Returns', 'How many days do I have to return an item?', '60 days', 'DOC-2', '30 days', 'DOC-2'],
  ['Warranty', 'How long is the standard warranty?', '1 year', '', '1 year', 'DOC-3'],
  ['Shipping', 'How long does standard shipping take?', '2 days', 'DOC-1', '2 days', 'DOC-1'],
  ['Cancellation', 'Can I cancel after dispatch?', 'Unknown', '', 'Unknown', '', true],
  ['Replacement', 'How long does a replacement take?', '7 days', 'DOC-4', '7 days', 'DOC-4']
];

export const checks = ['Answer', 'Source', 'Handoff'];
export const statuses = ['Pending', 'Reviewed', 'Escalated'];

export function evaluate(actual, expected) {
  return checks.filter((_, i) => actual[i] !== expected[i]);
}

export const batch = fixtures.map(([topic, question, answer, doc, fact, source, refer = false], i) => {
  const actual = [answer, doc, refer];
  const expected = [fact, source, !source];
  return { id: 'QA-10' + (i + 1), topic, question, actual, expected,
    issues: evaluate(actual, expected) };
});

export function decide(state, id, decision) {
  if (!batch.some(item => item.id === id) || !statuses.includes(decision)) {
    throw new Error('Unknown answer or decision');
  }
  return { ...state, [id]: decision };
}

export function visible(issue, queue, decisions) {
  return batch.filter(row =>
    (queue === 'All' || queue === (decisions[row.id] || 'Pending')) &&
    (issue === 'All' || (issue === 'Clean' ? !row.issues.length : row.issues.includes(issue)))
  );
}

export function summarize(decisions) {
  const counts = Object.fromEntries(statuses.map(status =>
    [status, visible('All', status, decisions).length]));
  const total = batch.length * checks.length;
  const passed = total - batch.reduce((n, row) => n + row.issues.length, 0);
  return { ...counts, passed, total, flagged: batch.filter(row => row.issues.length).length };
}

export const teams = ['Support', 'Policy', 'Knowledge base'];

export function ownerOf(assignments, id) {
  return assignments[id] ?? teams[0];
}

/** Handing a decision to another team creates one pending review for the same reply. */
export function assign(desk, id, team) {
  if (!batch.some(row => row.id === id) || !teams.includes(team)) {
    throw new Error('Unknown reply or team');
  }
  if (ownerOf(desk.assignments, id) === team) return desk;
  return {
    ...desk,
    assignments: { ...desk.assignments, [id]: team },
    decisions: decide(desk.decisions, id, 'Pending')
  };
}

export function ownedQueue(desk, team, issue = 'All', queue = 'All') {
  if (team !== 'All' && !teams.includes(team)) throw new Error('Unknown team');
  return visible(issue, queue, desk.decisions)
    .filter(row => team === 'All' || ownerOf(desk.assignments, row.id) === team);
}

export function pendingByTeam(desk) {
  return Object.fromEntries(teams.map(team =>
    [team, ownedQueue(desk, team, 'All', 'Pending').length]));
}
