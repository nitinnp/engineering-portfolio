/**
 * @typedef {{id:string, title:string, owner:string, window:string, risk:'High'|'Medium'|'Low',
 *   impact:string, rollback:string, done:string[], hold:boolean, approved:boolean,
 *   revision?:number, lastApproved?:number, invalidation?:string}} Change
 */

export const states = ['All', 'On hold', 'In review', 'Ready', 'Approved'];

/** @returns {Change[]} */
export function sampleChanges() {
  return [
    {
      id: 'CHG-042', title: 'Claims intake API', owner: 'Claims platform',
      window: 'Mon 12 · 19:00', risk: 'High', hold: false, approved: false,
      impact: 'Reject repeat submissions with the same request ID. A failed rollout could delay the creation of new claims.',
      rollback: 'Disable the duplicate check and compare queued requests with recorded claim IDs before replay.',
      done: ['scope', 'tests', 'rollback']
    },
    {
      id: 'CHG-043', title: 'Broker commission export', owner: 'Finance systems',
      window: 'Tue 13 · 20:30', risk: 'High', hold: true, approved: false,
      impact: 'Add adjustments to the nightly export. Finance needs to reconcile a difference in the control total.',
      rollback: 'Restore the prior export job and rerun the control totals before releasing the file.',
      done: ['scope', 'rollback']
    },
    {
      id: 'CHG-044', title: 'CRM territory rules', owner: 'Sales operations',
      window: 'Wed 14 · 18:00', risk: 'Medium', hold: false, approved: false,
      impact: 'Route new inquiries to regional teams and flag records with incomplete locations for manual review.',
      rollback: 'Restore the previous assignment rules and compare unresolved inquiries with the queue snapshot.',
      done: ['scope', 'tests', 'rollback']
    },
    {
      id: 'CHG-045', title: 'Document search filters', owner: 'Service tools',
      window: 'Thu 15 · 17:30', risk: 'Low', hold: false, approved: true, lastApproved: 1,
      impact: 'Let service agents limit results to documents attached during a chosen period.',
      rollback: 'Hide the date filter using the existing interface setting.',
      done: ['scope', 'tests', 'rollback']
    },
    {
      id: 'CHG-046', title: 'Policy renewal reminders', owner: 'Policy services',
      window: 'Fri 16 · 09:00', risk: 'Medium', hold: false, approved: false,
      impact: 'Schedule one reminder per eligible policy. Validate the exclusion of canceled policies before enabling.',
      rollback: 'Pause the scheduled task and audit the outgoing queue for duplicate notices.',
      done: ['scope']
    }
  ];
}

const baseline = [
  { key: 'scope', label: 'Scope and impact reviewed', owner: 'Product' },
  { key: 'tests', label: 'Regression checks passed', owner: 'Quality' },
  { key: 'rollback', label: 'Rollback plan verified', owner: 'Operations' }
];
const critical = { key: 'signoff', label: 'Independent risk review recorded', owner: 'Risk' };

/** @param {Change} change */
export function gates(change) {
  return change.risk === 'High' ? [...baseline, critical] : [...baseline];
}

/** @param {Change} change */
export function status(change) {
  if (change.hold) return 'On hold';
  if (gates(change).some(gate => !change.done.includes(gate.key))) return 'In review';
  return change.approved ? 'Approved' : 'Ready';
}

/** @param {Change[]} changes @param {string} filter */
export function selectChanges(changes, filter) {
  if (!states.includes(filter)) throw new Error('Unknown status filter');
  return changes.filter(item => filter === 'All' || status(item) === filter);
}

/**
 * Risk signs the completed evidence package, never an incomplete draft.
 * @param {Change} change
 * @param {string} key
 */
export function blocked(change, key) {
  return key === 'signoff' && !change.done.includes('signoff') &&
    baseline.some(gate => !change.done.includes(gate.key));
}

/** @param {Change} change */
export function nextOwners(change) {
  if (change.hold) return [change.owner];
  if (status(change) === 'Approved') return [];
  return [...gates(change).filter(gate => !change.done.includes(gate.key))
    .map(gate => gate.owner), 'Release manager'];
}

/** @param {Change} change @param {string} reason */
function revise(change, reason) {
  return {
    ...change, revision: (change.revision ?? 1) + 1, approved: false,
    invalidation: change.approved ? reason : change.invalidation
  };
}

/**
 * Any evidence change or new hold revokes a previous approval.
 * @param {Change} change
 * @param {'gate'|'hold'|'approve'} action
 * @param {string} [key]
 * @returns {Change}
 */
export function transition(change, action, key) {
  switch (action) {
    case 'gate': {
      const gate = gates(change).find(g => g.key === key);
      if (!gate) throw new Error('Unknown check');
      if (blocked(change, gate.key)) throw new Error('Independent review requires complete evidence');
      // Any baseline edit makes the previous independent signoff stale.
      const prior = gate.key === 'signoff' ? change.done : change.done.filter(k => k !== 'signoff');
      const done = prior.includes(gate.key)
        ? prior.filter(k => k !== gate.key)
        : [...prior, gate.key];
      return { ...revise(change, gate.owner + ' check changed'), done };
    }
    case 'hold':
      return { ...revise(change, 'Release placed on hold'), hold: !change.hold };
    case 'approve':
      if (status(change) !== 'Ready') throw new Error('Approval requires a ready change');
      return { ...change, approved: true, lastApproved: change.revision ?? 1,
        invalidation: undefined };
    default:
      throw new Error('Unknown action');
  }
}
