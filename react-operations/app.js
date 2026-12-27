import { batch, checks, statuses, summarize, decide,
  teams, ownerOf, assign, ownedQueue, pendingByTeam } from './review.js';

const { createElement: h, useState } = React;
const text = (tag, value, className) => h(tag, { className }, value);

function Metrics({ decisions }) {
  const counts = summarize(decisions);
  const metrics = [
    ['Checks passed', counts.passed + ' / ' + counts.total],
    ['Flagged replies', counts.flagged],
    ...statuses.map(key => [key, counts[key]])
  ];
  return h('section', { className: 'metrics', 'aria-label': 'Whole batch', 'aria-live': 'polite' },
    metrics.map(([label, number]) => h('div', { key: label },
      text('strong', number), text('span', label))));
}

function Filter({ label, options, value, set }) {
  return h('label', null, label, h('select', { value, onChange: e => set(e.target.value) },
    ['All', ...options].map(key => h('option', { key }, key))));
}

function Comparison({ row, status, update, owner, handoff }) {
  const display = (value, index) => index === 2 ? (value ? 'Refer' : 'Answer') : value || 'None';
  const note = row.issues.includes('Answer') ? 'Replace the return window with 30 days before release.'
    : row.issues.includes('Source') ? 'Keep the warranty period and cite DOC-3.'
    : row.actual[2] ? 'No approved answer exists. Referring the question to a person is correct.'
    : 'All three fields agree with the approved reference.';
  return h('article', { 'aria-label': 'Answer details' },
    h('div', { className: 'split' }, text('code', row.id + '  /  ' + row.topic),
      text('span', status, 'status ' + status)),
    text('h2', row.question),
    h('table', null,
      h('thead', null, h('tr', null, ['Field', 'Mock reply', 'Reference'].map(t => h('th', {key:t}, t)))),
      h('tbody', null, checks.map((check, i) => h('tr', { key: check },
        h('th', { scope: 'row' }, check),
        text('td', display(row.actual[i], i), row.issues.includes(check) ? 'fail' : ''),
        text('td', display(row.expected[i], i)))))),
    text('p', note, 'note'),
    h('div', { className: 'handoff' },
      h('label', null, 'Assigned team',
        h('select', { value: owner, onChange: e => handoff(e.target.value) },
          teams.map(team => h('option', { key: team }, team)))),
      text('small', 'Changing teams reopens this reply for review.')),
    h('div', { className: 'actions' }, ['Reviewed', 'Escalated', 'Pending'].map((key, i) =>
      h('button', { key, disabled: status === key, onClick: () => update(key) },
        ['Mark reviewed', 'Escalate', 'Reopen'][i]))));
}

export function App() {
  const [desk, setDesk] = useState({ decisions: {}, assignments: {} });
  const { decisions, assignments } = desk;
  const [team, setTeam] = useState('All');
  const [selected, select] = useState(batch[0].id);
  const [issue, setIssue] = useState('All');
  const [queue, setQueue] = useState('All');
  const [last, setLast] = useState('');
  const rows = ownedQueue(desk, team, issue, queue);
  const workloads = pendingByTeam(desk);
  const row = rows.find(item => item.id === selected) || rows[0];

  function update(value) {
    setDesk({ ...desk, decisions: decide(decisions, row.id, value) });
    select(row.id);
    setLast(row.topic + ' · ' + value);
  }

  function handoff(nextTeam) {
    setDesk(assign(desk, row.id, nextTeam));
    select(row.id);
    setTeam('All');
    setQueue('All');
    setLast(row.topic + ' moved to ' + nextTeam + ' · Pending');
  }

  function reset() {
    setDesk({ decisions: {}, assignments: {} });
    setTeam('All');
    select(batch[0].id);
    setIssue('All');
    setQueue('All');
    setLast('Demo reset');
  }

  return h(React.Fragment, null,
    h('header', null, h('div', { className: 'wrap' },
      h('div', { className: 'split' }, text('code', 'QUALITY OPERATIONS'), text('span', 'Demo • Synthetic data')),
      text('h1', 'AI answer review'),
      text('p', 'Check mock replies against approved facts. Decide which ones need a second look.'),
      h(Metrics, { decisions }))),
    h('div', { className: 'wrap' },
      h('section', { className: 'workload', 'aria-label': 'Pending by team', 'aria-live': 'polite' },
        text('b', 'Pending by team'),
        teams.map(team => h('span', { key: team }, team + ' ', h('strong', null, workloads[team])))),
      h('div', { className: 'filters' },
        h(Filter, { label: 'Team', options: teams, value: team, set: setTeam }),
        h(Filter, { label: 'Issue', options: [...checks, 'Clean'], value: issue, set: setIssue }),
        h(Filter, { label: 'Status', options: statuses, value: queue, set: setQueue }),
        h('span', { role: 'status' }, last),
        h('button', { onClick: reset }, 'Reset demo')),
      rows.length ? h('div', { className: 'workspace' },
        h('section', { className: 'list', 'aria-label': 'Replies' },
          h('div', { className: 'split listhead' }, text('b', 'Review queue'), text('code', rows.length + ' of ' + batch.length)),
          rows.map(item => h('button', { key: item.id, 'aria-pressed': item === row,
            onClick: () => select(item.id) },
            h('span', null, text('b', item.topic),
              text('small', ownerOf(assignments, item.id) + ' · ' + (decisions[item.id] || 'Pending'))),
            text('span', item.issues.length ? item.issues[0] + ' issue' : 'Passed',
              item.issues.length ? 'issue' : 'pass')))),
        h(Comparison, { row, status: decisions[row.id] || 'Pending', update,
          owner: ownerOf(assignments, row.id), handoff }))
        : h('article', null, text('h2', 'No replies match these filters.'),
          h('button', { onClick: () => { setTeam('All'); setIssue('All'); setQueue('All'); } }, 'Clear filters')),
      text('footer', 'Scores use fixed rules across all five replies. Decisions stay in this tab until you reload.')));
}

if (typeof document !== 'undefined') {
  ReactDOM.render(h(App), document.getElementById('root'));
}
