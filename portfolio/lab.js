/* Local, synthetic experiments. No network, storage, model inference or external writes. */
(() => {
  'use strict';

  const money = cents => (cents < 0 ? '−' : '') +
    (Math.abs(cents) / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
  const signed = cents => (cents > 0 ? '+' : '') + money(cents);
  const sum = numbers => numbers.reduce((total, n) => total + n, 0);
  const output = (headline, metrics, detail, caution = false) => ({ headline, metrics, detail, caution });
  const choice = (key, label, options, enabled) => ({ kind: 'select', key, label, options, enabled });
  const toggle = (key, label, enabled) => ({ kind: 'checkbox', key, label, enabled });
  const range = (key, label, min, max, step, format) => ({ kind: 'range', key, label, min, max, step, format });
  const action = (key, label, enabled) => ({ kind: 'button', key, label, enabled });

  const replay = typeof module !== 'undefined' && module.exports
    ? require('../returns-assistant/chat.js').replay : window.returnReplay;
  const returns = {
    title: 'Check a return against the 30-day policy',
    context: 'Try the headphones on day 12 or the keyboard on day 45. A second confirmation retrieves the same receipt.',
    initial: { order: 'ORD-1042', turn: null },
    fields: [
      choice('order', 'Sample order', ['ORD-1042', 'ORD-1088']),
      action('lookup', 'Check order', s => !s.turn),
      action('confirm', s => s.turn?.case_id ? 'Repeat confirmation' : 'Confirm return',
        s => !!s.turn && ['awaiting_confirmation', 'opened'].includes(s.turn.state))
    ],
    change(s, key, value) {
      if (key === 'order') return { order: value, turn: null };
      return { ...s, turn: replay(s.turn, key === 'lookup' ? s.order : 'CONFIRM RETURN') };
    },
    view(s) {
      const turn = s.turn;
      const late = turn?.state === 'escalated';
      const duplicate = turn?.events.includes('receipt_replayed');
      return output(!turn ? 'Choose an order' : late ? 'Manual review' : duplicate ? 'Same receipt returned'
        : turn.case_id ? 'Return opened' : 'Confirm before opening',
        { Order: s.order, Age: turn ? turn.days_since_delivery + ' days' : '—', Receipt: turn?.case_id || 'None' },
        turn?.reply ?? 'Checking an order does not issue a refund.', late);
    }
  };

  const intake = {
    title: 'Recover a missing confirmation',
    context: 'Two Sample Works forms share WEB-42. Review one inquiry, then try a simulated Salesforce write.',
    initial: { status: 'pending', lose: true, writes: 0 },
    fields: [
      toggle('lose', 'Lose first reply', s => !s.writes && s.status !== 'rejected'),
      action('approve', 'Approve', s => s.status === 'pending'),
      action('reject', 'Reject', s => s.status === 'pending'),
      action('sync', s => s.status === 'held' ? 'Retry sync' : 'Sync lead',
        s => ['approved', 'held'].includes(s.status))
    ],
    change(s, key, value) {
      if (key === 'lose') return { ...s, lose: value };
      if (key === 'sync') {
        const lost = s.lose && s.writes === 0;
        return { ...s, writes: s.writes + 1, status: lost ? 'held' : 'synced' };
      }
      return { ...s, status: key === 'approve' ? 'approved' : 'rejected' };
    },
    view(s) {
      const messages = {
        pending: ['Waiting for review', 'The second submission matches the first. It cannot trigger a write.'],
        rejected: ['Inquiry rejected', 'Replaying the form cannot override this decision.'],
        approved: ['Ready to sync', 'The approved company and last name can now go to the simulated CRM.'],
        held: ['Confirmation missing', 'The CRM saved the lead. Inspect the hold and retry with the same external ID.'],
        synced: ['Delivery confirmed', s.writes === 2
          ? 'The retry updated WEB-42. Further delivery attempts are blocked.'
          : 'The first reply confirmed creation. No retry is needed.']
      };
      const [title, note] = messages[s.status];
      return output(title, { Inquiries: 1, 'CRM writes': s.writes, Leads: Number(s.writes > 0) },
        note, ['held', 'rejected'].includes(s.status));
    }
  };

  const booking = {
    title: 'Retry a field visit',
    context: 'Choose a time and simulate a reply arriving or getting lost. All retries use VISIT-042.',
    initial: { time: '9:00 AM', attempts: 0, lookups: 0, confirmed: false },
    fields: [
      choice('time', 'Visit time', ['9:00 AM', '11:30 AM', '2:00 PM'], s => !s.attempts),
      action('lose', 'Lose reply', s => !s.confirmed),
      action('lookup', 'Check status', s => s.attempts > 0 && !s.confirmed),
      action('book', s => s.attempts ? 'Retry and confirm' : 'Book and confirm', s => !s.confirmed)
    ],
    change(s, key, value) {
      if (key === 'lookup') return { ...s, confirmed: true, lookups: s.lookups + 1 };
      if (key === 'time') return { ...s, time: value };
      return { ...s, attempts: s.attempts + 1, confirmed: key === 'book' };
    },
    view(s) {
      const waiting = s.attempts > 0 && !s.confirmed;
      return output(s.confirmed ? 'Visit confirmed' : waiting ? 'Awaiting confirmation' : 'Ready to book',
        { Time: s.time, Requests: s.attempts, Visits: Number(s.attempts > 0) },
        waiting ? 'The server reserved the visit. The time stays locked while the reply is missing.'
          : s.confirmed ? 'VISIT-042 · ' + (s.lookups ? 'A status check confirmed the slot without another booking request.' : 'A single visit is reserved.')
            : 'Try losing the reply twice before confirming.', waiting);
    }
  };

  const routing = {
    title: 'Review a policy correction or a queue change',
    context: 'KB-22 covers one year. The draft promises five. Review the exact correction or try the separate billing queue.',
    initial: { queue: 'Billing', decision: 'pending', correction: 'draft' },
    fields: [
      action('repair', 'Use KB-22 text', s => s.correction === 'draft'),
      action('sign', 'Approve correction', s => s.correction === 'held'),
      choice('queue', 'Ticket 42 · proposed queue', ['Billing', 'Onboarding', 'Unknown']),
      action('approve', 'Approve billing', s => s.queue === 'Billing' && s.decision === 'pending'),
      action('hold', 'Hold', s => s.queue === 'Billing' && s.decision === 'pending')
    ],
    change(s, key, value) {
      if (key === 'repair' || key === 'sign') return { ...s, correction: key === 'repair' ? 'held' : 'staged' };
      return key === 'queue' ? { ...s, queue: value, decision: 'pending' } : { ...s, decision: key };
    },
    view(s) {
      const match = s.queue === 'Billing';
      const staged = match && s.decision === 'approve';
      const held = s.decision === 'hold';
      return output(!match ? 'Manual triage' : staged ? 'Queue change staged' : held ? 'Change held'
        : s.correction === 'staged' ? 'Correction approved' : s.correction === 'held' ? 'Correction held' : 'Review required',
        { Intake: 'Billing', Suggestion: s.queue, 'CRM writes': 0 },
        !match ? 'Only a suggestion that matches the intake category can reach the reviewer.'
          : staged ? 'Approval applies to this proposal only. Changing it clears the decision.'
            : held ? 'The reviewer withheld approval. Nothing was staged.'
              : 'Warranty approval and billing approval are separate. Neither action sends a message.',
        !match || held);
    }
  };

  const dollars = value => money(value * 100);
  const statement = {
    title: 'Balance the individual lines',
    context: 'At 12.5%, a $1,000 premium earns $125. A $200 cancellation requires a $25 return.',
    initial: { paid: 124, recovery: 24 },
    fields: [
      range('paid', 'Commission paid', 120, 130, 1, dollars),
      range('recovery', 'Amount returned', 20, 30, 1, dollars)
    ],
    view(s) {
      const issue = (s.paid - 125) * 100;
      const reversal = (25 - s.recovery) * 100;
      const count = [issue, reversal].filter(n => n !== 0).length;
      return output(!count ? 'Both lines match' : issue + reversal === 0 ? 'Offsetting errors' : 'Statement differs',
        { 'Net paid': dollars(s.paid - s.recovery), 'Net variance': signed(issue + reversal), Exceptions: count },
        'Premium variance ' + signed(issue) + ' · Return variance ' + signed(reversal) +
          '. A positive return variance means the broker returned too little.', count > 0);
    }
  };

  const batch = {
    title: 'Resolve a conflicting premium',
    context: 'Two rows share T004. The first shows $150. Change the second and inspect the 10% commission.',
    initial: { second: '$160', half: true, replay: false },
    fields: [
      choice('second', 'Second T004 row', ['$160', '$150', 'Remove row']),
      toggle('half', 'Use $100.05 for T003 instead of $100.04'),
      action('replay', 'Replay this file', s => !s.replay)
    ],
    change(s, key, value) {
      return key === 'replay' ? { ...s, replay: true } : { ...s, [key]: value, replay: false };
    },
    view(s) {
      const conflict = s.second === '$160';
      const duplicate = s.second === '$150';
      const rows = s.second === 'Remove row' ? 9 : 10;
      // BR01 issues $120 and reverses $20. BR02 receives T003 plus any accepted T004.
      const br02 = Math.round((s.half ? 10005 : 10004) / 10) + (conflict ? 0 : 1500);
      const accepted = conflict ? 3 : 4;
      const reason = conflict ? 'Hold both T004 rows.' : duplicate ? 'Count T004 once.' : 'The remaining T004 pays $15.';
      return output(s.replay ? 'Same file · $0.00 added' : reason, { Payable: accepted, Exceptions: rows - accepted, 'Net commission': money(10000 + br02) },
        'BR01 earns $100.00 after a return. BR02 earns ' + money(br02) +
        '. Each line rounds to cents before aggregation.', conflict);
    }
  };

  const monitoring = {
    title: 'Test a rollout alert',
    context: 'The model caught 39 of 49 escalations versus 24 for the wait rule. Check two later batches of 180 tickets.',
    initial: { batch: 'Shifted', threshold: 12, slots: 120 },
    fields: [
      choice('batch', 'Ticket batch', ['Stable', 'Shifted']),
      range('slots', 'Shift capacity', 0, 180, 1, n => n + ' slots'),
      range('threshold', 'Review rate limit', 1, 40, 1, n => n + ' pp')
    ],
    view(s) {
      // Signed changes relative to the frozen training profile in the two reports.
      const [flagged, wait, reopens, services, score] = s.batch === 'Stable'
        ? [80, -.061375, .198329, .010363, .036842] : [139, 1.087746, .579328, -.093271, .287014];
      const overflow = Math.max(0, flagged - s.slots);
      const shift = 100 * (flagged / 180 - .408333);
      const triggers = [
        ['wait time', wait, .5], ['reopens', reopens, .5], ['services', services, .5],
        ['mean score', score, .10], ['review rate', shift, s.threshold]
      ].filter(([, delta, limit]) => Math.abs(delta) > limit);
      return output(triggers.length ? 'Pause new releases' : 'Within limits',
        { 'Flagged tickets': flagged + ' / 180', 'Rate change': '+' + shift.toFixed(1) + ' pp', Alerts: triggers.length },
        (triggers.length ? 'Review ' + triggers.map(row => row[0]).join(', ') + '.' : 'No drift alert.') +
          ' ' + (overflow ? overflow + ' reviews need another shift.' : 'All reviews fit this shift.') +
          ' Changes use the 40.8% training rate. Accuracy still needs labels.', !!triggers.length || !!overflow);
    }
  };

  const ready = s => s.tests && s.review && !s.hold && !s.approved;
  const release = {
    title: 'Challenge a release approval',
    context: 'CHG-042 · The high-risk claims API already has scope and rollback evidence. Complete the other two checks.',
    initial: { tests: true, review: false, hold: false, approved: false, revoked: false },
    fields: [
      toggle('tests', 'Tests passed'), toggle('review', 'Independent risk review', s => s.tests), toggle('hold', 'On hold'),
      action('approve', 'Approve release', ready)
    ],
    change(s, key, value) {
      if (key === 'approve') return { ...s, approved: true, revoked: false };
      return { ...s, [key]: value, approved: false, revoked: s.revoked || s.approved,
        ...(key === 'tests' ? { review: false } : {}) };
    },
    view(s) {
      const checks = 2 + Number(s.tests) + Number(s.review);
      return output(s.hold ? 'On hold' : s.approved ? 'Approved' : ready(s) ? 'Ready for approval' : 'In review',
        { Evidence: checks + ' / 4', Risk: 'High', Approval: s.approved ? 'Recorded' : s.revoked ? 'Revoked' : 'Pending' },
        s.approved ? 'Change evidence or place a hold to see approval clear. This simulation never deploys code.'
          : s.hold ? 'Claims platform must clear the hold.' : 'Next steps · ' +
            [!s.tests && 'Quality', !s.review && 'Risk', 'Release manager'].filter(Boolean).join(' → '),
          s.hold || checks < 4);
    }
  };

  const access = {
    title: 'Check the expiry boundary',
    context: 'The issuer can grant one reader access to the brief until second 3,600. Compare the reader with a guest.',
    initial: { user: 'Reader', time: '0', granted: false },
    fields: [
      choice('user', 'Viewer', ['Reader', 'Guest']),
      choice('time', 'Block time in seconds', ['0', '3599', '3600']),
      action('grant', 'Grant reader', s => !s.granted && Number(s.time) < 3600),
      action('revoke', 'Revoke', s => s.granted)
    ],
    change(s, key, value) {
      if (key === 'grant' || key === 'revoke') return { ...s, granted: key === 'grant' };
      return { ...s, [key]: value };
    },
    view(s) {
      const remaining = 3600 - Number(s.time);
      const allowed = s.user === 'Reader' && s.granted && remaining > 0;
      return output(allowed ? 'Access allowed' : 'Access denied',
        { Document: 'brief', Viewer: s.user, 'Reader expiry': s.granted ? '3,600 s' : 'None' },
        !s.granted ? 'No permission is stored. Pick an earlier time to grant access before expiry.'
          : s.user === 'Guest' ? 'Permission belongs to the reader only.'
            : remaining ? remaining.toLocaleString('en-US') + (remaining === 1 ? ' second remains.' : ' seconds remain.')
              : 'The deadline is exclusive. The expired entry stays stored until revoked or replaced.', !allowed);
    }
  };
  const answers = {
    title: 'Repair two support replies',
    context: 'The returns answer cites DOC-2, which allows 30 days. The warranty lasts one year according to DOC-3.',
    initial: { days: '60 days', source: 'Missing', escalate: true },
    fields: [
      choice('days', 'Returns answer', ['60 days', '30 days']),
      choice('source', 'Warranty source', ['Missing', 'DOC-2', 'DOC-3']),
      toggle('escalate', 'Escalate unknown cancellation policy')
    ],
    view(s) {
      // Shipping and replacement pass all three checks. Each remaining reply varies one field.
      const errors = [];
      if (s.days !== '30 days') errors.push('return window');
      if (s.source !== 'DOC-3') errors.push('warranty source');
      if (!s.escalate) errors.push('cancellation escalation');
      return output(errors.length ? 'Hold for review' : 'All five replies pass',
        { Checks: (15 - errors.length) + ' / 15', 'Fully correct': (5 - errors.length) + ' / 5', 'To review': errors.length },
        errors.length ? 'Check the ' + errors.join(', ') + '. Each reply needs all three checks.'
          : 'Answers, citations and escalation flags agree with the sample policy.', !!errors.length);
    }
  };

  const territory = {
    title: 'Change the first matching rule',
    context: 'L-01 is a New Jersey business. Add a local specialist before or after the national business rule.',
    initial: { order: 'Original rules', state: 'Missing' },
    fields: [
      choice('order', 'Rule priority', ['Original rules', 'NJ first', 'National first']),
      choice('state', 'Personal lead L-05', ['Missing', 'NJ', 'NY', 'CA', 'TX'])
    ],
    view(s) {
      const nj = s.order === 'NJ first' ? 'NJ business' : 'Business sales';
      const team = { NJ: 'Northeast', NY: 'Northeast', CA: 'West' }[s.state] || 'Manual review';
      const overlap = s.order !== 'Original rules';
      const reason = !overlap ? 'Only the national business rule matches L-01.'
        : 'L-01 also matches ' + (nj === 'NJ business' ? 'Business sales' : 'NJ business') + ' at lower priority.';
      return output(overlap ? 'Two rules match L-01' : 'One rule matches L-01',
        { 'L-01': nj, 'L-05': team, Routed: team === 'Manual review' ? '4 / 5' : '5 / 5' },
        reason + (s.state === 'TX' ? ' No personal Texas rule exists.' : s.state === 'Missing' ? ' L-05 needs a state.' : ''),
        overlap || team === 'Manual review');
    }
  };

  const invoices = {
    title: 'Apply a receipt',
    context: 'INV-102 bills $900. INV-104 is missing $1,250. Keep credits separate from amounts still due.',
    initial: { received: 740, paid: false, split: true, draft: false },
    fields: [
      range('received', 'INV-102 received', 700, 950, 10, dollars),
      toggle('paid', 'Pay INV-104 in full'), toggle('split', 'Include second $150 receipt for INV-103'),
      action('draft', 'Draft INV-104 inquiry', s => !s.paid && !s.draft)
    ],
    change(s, key, value) {
      if (key === 'draft') return { ...s, draft: true };
      return { ...s, [key]: value, draft: key === 'paid' ? false : s.draft };
    },
    view(s) {
      const balances = [480 - 480, 900 - s.received, 250 - 100 - (s.split ? 150 : 0), s.paid ? 0 : 1250, 320 - 350];
      const due = sum(balances.map(n => Math.max(0, n)));
      const excess = sum(balances.map(n => Math.max(0, -n)));
      return output('Net balance ' + dollars(due - excess),
        { Outstanding: dollars(due), Credits: dollars(excess), 'To review': balances.filter(n => n !== 0).length },
        'INV-105 carries a $30 credit. ' + (s.split ? 'Two receipts match the $250 on INV-103.'
          : 'Without the second receipt, INV-103 is $150 short.'), !!due);
    }
  };

  const events = [
    ['evt-71', 'pay-04', 12500], ['evt-71', 'pay-04', 12500], ['evt-72', 'pay-05', 8400],
    ['evt-73', 'pay-04', 12500], ['evt-74', 'pay-06', 5600]
  ];
  function ledger(batch) {
    const seen = new Map();
    const payments = new Map();
    const decisions = [];
    for (const [event, payment, cents] of batch) {
      const prior = seen.get(event);
      if (prior && (prior.payment !== payment || prior.cents !== cents)) {
        decisions.push('Review conflict');
        continue;
      }
      seen.set(event, { payment, cents });
      if (!payments.has(payment)) {
        payments.set(payment, cents);
        decisions.push('Post payment');
      } else if (payments.get(payment) !== cents) decisions.push('Review conflict');
      else decisions.push(prior ? 'Skip retry' : 'Skip duplicate');
    }
    return { decisions, count: payments.size, total: sum([...payments.values()]) };
  }

  const notifications = {
    title: 'Replay the payment notifications',
    context: 'Inspect five deliveries in order, then resend the batch. The ledger checks event and payment IDs.',
    initial: { deliveries: 5, conflict: false, replay: false },
    fields: [
      range('deliveries', 'Deliveries inspected', 1, 5, 1, n => n + ' of 5'),
      toggle('conflict', 'Change evt-73 to $126'),
      action('replay', 'Replay batch', s => s.deliveries === 5 && !s.replay)
    ],
    change(s, key, value) {
      if (key === 'replay') return { ...s, replay: true };
      return { ...s, [key]: value, replay: false };
    },
    view(s) {
      const batch = events.slice(0, s.deliveries);
      if (s.conflict && batch.length >= 4) batch[3] = ['evt-73', 'pay-04', 12600];
      const run = ledger(s.replay ? batch.concat(batch) : batch);
      const reviewed = run.decisions.includes('Review conflict');
      const [event, payment] = batch[batch.length - 1];
      return output(s.replay ? 'Replay complete' : run.decisions[run.decisions.length - 1],
        { Deliveries: run.decisions.length, Payments: run.count, 'Ledger total': money(run.total) },
        (s.replay ? 'The second pass added no payments.' : event + ' refers to ' + payment + '.') +
        (reviewed ? ' Review the conflicting amount on evt-73.' : ' A repeated payment ID cannot post twice.'), reviewed);
    }
  };

  const claims = {
    title: 'Replay an insurance claim',
    context: 'DEMO-000001 arrived for $124.50. Start the review, then compare an exact retry with a one-cent change.',
    initial: { stage: 'Received', result: 'created' },
    fields: [
      action('advance', s => s.stage === 'Received' ? 'Start review' : 'Close claim', s => s.stage !== 'Closed'),
      action('retry', 'Retry $124.50', () => true),
      action('conflict', 'Retry $124.51', () => true)
    ],
    change(s, key) {
      const next = s.stage === 'Received' ? 'In review' : 'Closed';
      return { stage: key === 'advance' ? next : s.stage, result: key };
    },
    view(s) {
      const [code, title, note] = {
        created: [201, 'Claim recorded', 'The claim reference now identifies a single auto claim.'],
        advance: [200, 'Status updated', 'The adjuster advanced the existing claim. Try resending the original form.'],
        retry: [200, 'Existing claim returned', 'An exact retry preserves the latest status and the original amount.'],
        conflict: [409, 'Amount change blocked', 'The same reference cannot identify two different submissions. Review the correction separately.']
      }[s.result];
      return output(title, { 'HTTP status': code, Claim: s.stage, 'Amount on file': money(12450) }, note, code === 409);
    }
  };

  const salesforce = {
    title: 'Recover a Salesforce request',
    context: 'Use one Lead ID across two writes or sync two pages of Cases. Simulate an error before retrying.',
    initial: { task: 'Lead upsert', error: false, requests: 0, records: 0, failed: false, updated: false },
    fields: [
      choice('task', 'Operation', ['Lead upsert', 'Case sync']),
      toggle('error', 'Fail next attempt', s => s.task === 'Lead upsert' || !s.records),
      action('run', s => s.failed ? 'Retry operation' : s.task === 'Case sync' ? 'Sync pages'
        : s.records ? 'Resubmit WEB-42' : 'Submit WEB-42', s => s.task === 'Lead upsert' || !s.records)
    ],
    change(s, key, value) {
      if (key === 'task') return { ...this.initial, task: value };
      if (key === 'error') return { ...s, error: value };
      const lead = s.task === 'Lead upsert';
      return { ...s, failed: s.error, error: false, requests: s.requests + (lead ? 1 : 2),
        updated: lead && s.records > 0, records: s.error ? s.records : lead ? 1 : 2 };
    },
    view(s) {
      const { requests, records, failed } = s;
      if (s.task === 'Case sync') {
        return output(failed ? 'Page two failed' : records ? 'Both pages committed' : 'Ready to sync',
          { 'GET requests': requests, 'Saved cases': records, 'Next window': records ? 'Jan 2' : 'Jan 1' },
          failed ? 'HTTP 503 rolled back page one. The next attempt starts at midnight UTC on January 1.'
            : records ? 'DEMO-01 and DEMO-02 committed with the new checkpoint. Reset to repeat this window.'
              : 'The January 1 window contains one case per page. Try failing the second page.', failed);
      }
      return output(failed ? 'Ambiguous match' : !records ? 'Ready to submit' : s.updated ? 'Lead updated' : 'Lead created',
        { 'PATCH requests': requests, 'Saved leads': records, 'HTTP status': failed ? 300 : !requests ? '—' : s.updated ? 204 : 201 },
        failed ? 'Resolve the ambiguous match before retrying. This attempt saved no changes.'
          : records ? 'The adapter sends only Company and LastName. Repeating WEB-42 updates the same record.'
            : 'WEB-42 is the external ID. The first successful submission creates a single Lead.', failed);
    }
  };

  const triage = {
    title: 'Separate inquiries from exceptions',
    context: 'Inspect five forms in arrival order. Correct the conflicting ID or supply the missing last name to see which inquiries reach a person.',
    initial: { count: 5, distinct: false, complete: false },
    fields: [
      range('count', 'Forms received', 1, 5, 1, n => n + ' of 5'),
      toggle('distinct', 'Give form 4 a new ID', s => s.count >= 4),
      toggle('complete', 'Complete form 5', s => s.count >= 5)
    ],
    view(s) {
      // The first two inputs match after trimming and normalizing the ID.
      const forms = [
        ['WEB-42', 'Demo'], [' web-42 ', 'Demo'], ['WEB-43', 'Support'],
        [s.distinct ? 'WEB-45' : 'WEB-42', 'Changed'], ['WEB-44', s.complete ? 'Demo' : null]
      ].slice(0, s.count);
      const seen = new Map();
      const reasons = { duplicate: 0, conflict: 0, invalid: 0 };
      for (const [raw, inquiry] of forms) {
        const id = raw.trim().toUpperCase();
        if (!inquiry) reasons.invalid++;
        else if (seen.has(id)) reasons[seen.get(id) === inquiry ? 'duplicate' : 'conflict']++;
        else seen.set(id, inquiry);
      }
      return output(reasons.conflict ? 'Investigate WEB-42' : reasons.invalid ? 'Missing last name' : 'Review queue prepared',
        { Forms: s.count, 'Human review': seen.size, Exceptions: s.count - seen.size },
        'Duplicates ' + reasons.duplicate + ' · Conflicts ' + reasons.conflict + ' · Invalid ' + reasons.invalid +
        '. Only the first valid submission per ID reaches review. No lead is approved.', !!(reasons.conflict || reasons.invalid));
    }
  };

  const replyNotes = {
    Returns: 'The reply offers 60 days. DOC-2 permits 30 days. Escalate the incorrect policy.',
    Warranty: 'The one-year term is correct. The reply lacks its source, DOC-3.',
    Shipping: 'Two days agrees with DOC-1. All three checks pass.',
    Cancellation: 'No approved answer exists. The reply correctly hands the question to a person.',
    Replacement: 'Seven days agrees with DOC-4. All three checks pass.'
  };
  const reviews = {
    title: 'Triage the support queue',
    context: 'Five replies passed 13 of 15 checks. Review the evidence for each topic. Your decisions leave the original scores intact.',
    initial: { topic: 'Returns', decisions: {}, owners: {}, team: 'Support' },
    fields: [
      choice('topic', 'Reply', Object.keys(replyNotes)),
      choice('team', 'Assigned team', ['Support', 'Policy', 'Knowledge base']),
      action('Reviewed', 'Mark reviewed', s => s.decisions[s.topic] !== 'Reviewed'),
      action('Escalated', 'Escalate', s => s.decisions[s.topic] !== 'Escalated'),
      action('Pending', 'Reopen', s => !!s.decisions[s.topic] && s.decisions[s.topic] !== 'Pending')
    ],
    change(s, key, value) {
      if (key === 'topic') return { ...s, topic: value, team: s.owners[value] || 'Support' };
      if (key === 'team') return { ...s, team: value, owners: { ...s.owners, [s.topic]: value },
        decisions: { ...s.decisions, [s.topic]: 'Pending' } };
      return { ...s, decisions: { ...s.decisions, [s.topic]: key } };
    },
    view(s) {
      const counts = { Pending: 0, Reviewed: 0, Escalated: 0 };
      for (const topic of Object.keys(replyNotes)) counts[s.decisions[topic] || 'Pending']++;
      const state = s.decisions[s.topic] || 'Pending';
      return output(s.topic + ' · ' + state, counts, replyNotes[s.topic], state === 'Escalated');
    }
  };

  const documents = {
    title: 'Decide whether to serve a document',
    context: 'At block 720, compare the analyst and guest. Advance finality one block or test a snapshot older than five minutes.',
    initial: { file: 'Forecast', viewer: 'Analyst', finalized: false, stale: false },
    fields: [
      choice('file', 'Document', ['Forecast', 'Brief', 'Estimate', 'Draft', 'Minutes', 'Appendix']),
      choice('viewer', 'Viewer', ['Analyst', 'Guest']),
      toggle('finalized', 'Finalize block 717'),
      toggle('stale', 'Age snapshot to 301 s')
    ],
    view(s) {
      const denied = {
        Estimate: 'A later event in block 709 revoked the grant.',
        Draft: 'An editorial hold overrides the active grant.',
        Minutes: 'The deadline equals the request time. Access has expired.',
        Forecast: s.finalized ? '' : 'Block 717 contains the grant. Wait until that block is final.',
        Appendix: 'A pending revocation in block 718 suspends access immediately.'
      };
      const reason = s.viewer === 'Guest' ? 'The guest has no grant for this document.' : denied[s.file];
      const status = s.stale ? 503 : reason ? 404 : 200;
      return output(s.stale ? 'Refresh the snapshot' : reason ? 'Document withheld' : 'Document available',
        { 'HTTP status': status, 'Final block': s.finalized ? 717 : 716, 'Snapshot age': s.stale ? '301 s' : '0 s' },
        s.stale ? 'The service cannot verify a current permission. No content is released.'
          : reason || 'A finalized grant, visible document and unexpired deadline permit this read.', status !== 200);
    }
  };

  const tokens = {
    title: 'Check the wallet close',
    context: 'Eight deliveries include a repeated transfer and a replaced block. Test the effect of a missing removal or a one-unit discrepancy.',
    initial: { removal: true, offset: 'Exact', repeat: false },
    fields: [
      choice('offset', 'Observed closing balance', ['Exact', 'One unit lower', 'One unit higher']),
      toggle('removal', 'Include removal notice'),
      toggle('repeat', 'Resend first transfer')
    ],
    view(s) {
      const deliveries = 7 + Number(s.removal) + Number(s.repeat);
      if (!s.removal) return output('Resolve the fork',
        { Deliveries: deliveries, Entries: 'Held', 'Unit difference': 'Unknown' },
        'Two versions of block 103 remain active. Resolve which debit belongs in the ledger before closing.', true);
      // Preserve the 18th decimal place of the incoming transfer until display.
      const unit = 10n ** 18n;
      const close = 10n * unit + 5000000000000000001n - 1250000000000000000n;
      const observed = 13750000000000000001n + { Exact: 0n, 'One unit lower': -1n, 'One unit higher': 1n }[s.offset];
      const difference = observed - close;
      const display = close / unit + '.' + String(close % unit).padStart(18, '0');
      return output(difference ? 'Investigate the difference' : 'Closing balance matches',
        { Deliveries: deliveries, Entries: 3, 'Unit difference': String(difference) },
        'Calculated close ' + display + ' tokens. Self-transfers and duplicate deliveries add nothing to net flow.', difference !== 0n);
    }
  };

  const attribution = {
    title: 'Compare campaign credit',
    context: 'Six orders net $645 after refunds. Order O01 reached checkout through search, then email. Which visit should earn its $220?',
    initial: { model: 'Last tagged', days: 30 },
    fields: [
      choice('model', 'Credit rule', ['First tagged', 'Last tagged']),
      range('days', 'Lookback', 1, 45, 1, n => n + (n === 1 ? ' day' : ' days'))
    ],
    view(s) {
      // O01 has tagged visits exactly three days and one day before checkout.
      // O02 arrives after 30 minutes. O04's search click is 35 days and 12½ hours old.
      const searchWins = s.model === 'First tagged' && s.days >= 3;
      const search = 18000 + (searchWins ? 22000 : 0) + (s.days >= 36 ? 12000 : 0);
      const email = searchWins ? 0 : 22000;
      return output('O01 credited to ' + (searchWins ? 'search' : 'email'),
        { Search: money(search), Email: money(email), Unassigned: money(64500 - search - email) },
        'Revenue per ad dollar · Search ' + (search / 6000).toFixed(2) + '× · Email ' + (email / 2000).toFixed(2) +
        '×. ' + (s.days >= 36 ? 'The longer window includes O04’s $120 search order.' : 'O04’s $120 search order falls outside this window.'));
    }
  };

  const labs = {
    'returns-assistant': returns, 'lead-intake-pilot': intake, 'mobile-booking': booking, 'ai-orchestration': routing,
    'spring-commissions': statement, 'databricks-commissions': batch, 'mlops-delivery': monitoring,
    'angular-release-planner': release, 'evm-grants': access, 'answer-quality': answers,
    'lead-routing': territory, 'invoice-reconciliation': invoices, 'webhook-retries': notifications,
    'java-claims-api': claims, 'salesforce-integration': salesforce, 'lead-intake-pilot/n8n': triage,
    'react-operations': reviews, 'blockchain-access': documents, 'crypto-ledger': tokens,
    'marketing-attribution': attribution
  };

  // Each state change goes through the same validation in the UI and the tests.
  function transition(lab, state, key, value) {
    if (key === 'reset') return { ...lab.initial };
    const field = lab.fields.find(item => item.key === key);
    if (!field || field.enabled?.(state) === false) return state;
    if (field.kind === 'checkbox' && typeof value !== 'boolean') return state;
    if (field.kind === 'select' && !field.options.includes(value)) return state;
    if (field.kind === 'range' && (!Number.isSafeInteger(value) || value < field.min ||
        value > field.max || (value - field.min) % field.step !== 0)) return state;
    if (field.kind !== 'button' && state[key] === value) return state;
    return lab.change ? lab.change(state, key, value) : { ...state, [key]: value };
  }

  // Run the very same controls available to a visitor. No recorded final states.
  const scenarios = {
    'returns-assistant': ['Repeat a confirmation', ['lookup'], ['confirm'], ['confirm']],
    'lead-intake-pilot': ['Recover WEB-42', ['approve'], ['sync'], ['sync']],
    'mobile-booking': ['Find the missing confirmation', ['lose'], ['lookup']],
    'ai-orchestration': ['Review the one-year correction', ['repair'], ['sign']],
    'spring-commissions': ['Reconcile both lines', ['paid', 125], ['recovery', 25]],
    'databricks-commissions': ['Replay and resolve T004', ['replay'], ['second', '$150'], ['replay']],
    'mlops-delivery': ['Test a surge in demand', ['batch', 'Stable'], ['batch', 'Shifted'], ['slots', 139]],
    'angular-release-planner': ['Invalidate an approval', ['review', true], ['approve'], ['tests', false]],
    'evm-grants': ['Cross the deadline', ['grant'], ['time', '3599'], ['time', '3600']],
    'answer-quality': ['Repair both replies', ['days', '30 days'], ['source', 'DOC-3']],
    'lead-routing': ['Compare both priorities', ['order', 'National first'], ['order', 'NJ first']],
    'invoice-reconciliation': ['Draft, then record payment', ['draft'], ['paid', true]],
    'webhook-retries': ['Replay five notifications', ['deliveries', 4], ['deliveries', 5], ['replay']],
    'java-claims-api': ['Test a one-cent conflict', ['advance'], ['conflict'], ['retry']],
    'salesforce-integration': ['Recover a failed page', ['task', 'Case sync'], ['error', true], ['run'], ['run']],
    'lead-intake-pilot/n8n': ['Fix two exceptions', ['distinct', true], ['complete', true]],
    'react-operations': ['Reassign a reviewed reply', ['Reviewed'], ['team', 'Policy']],
    'blockchain-access': ['Expire a verified snapshot', ['finalized', true], ['stale', true]],
    'crypto-ledger': ['Resolve a fork, check the close', ['removal', false], ['removal', true], ['offset', 'One unit lower']],
    'marketing-attribution': ['Move credit, then shorten the window', ['model', 'First tagged'], ['days', 2]]
  };

  function evidence(folder, s, view) {
    const m = view.metrics;
    switch (folder) {
      case 'returns-assistant':
        return s.turn ? s.order + ' · ' + s.turn.item + ' · ' + (s.turn.case_id || 'No case') : 'A receipt requires a confirmed, eligible order.';
      case 'lead-intake-pilot':
        return 'WEB-42 · Writes ' + s.writes + ' · Saved ' + m.Leads + ' · ' + s.status;
      case 'mobile-booking':
        return 'VISIT-042 · Writes ' + s.attempts + ' · Status reads ' + s.lookups + ' · Visits ' + m.Visits;
      case 'ai-orchestration':
        return 'KB-22 · One year. ' + ({ draft: 'Five-year draft blocked.', held: 'One-year reply awaiting review.',
          staged: 'One-year reply approved. Nothing sent.' })[s.correction];
      case 'spring-commissions':
        return 'Absolute discrepancies · ' + dollars(Math.abs(125 - s.paid) + Math.abs(25 - s.recovery)) +
          ' across ' + m.Exceptions + ' lines.';
      case 'databricks-commissions':
        return m.Payable + ' accepted · ' + m.Exceptions + ' excluded · ' + m['Net commission'] +
          (s.replay ? ' after replay.' : ' in this batch.');
      case 'mlops-delivery': {
        const n = parseInt(m['Flagged tickets'], 10);
        return n + ' flagged · ' + Math.min(s.slots, n) + ' scheduled · ' + Math.max(0, n - s.slots) + ' overflow';
      }
      case 'angular-release-planner':
        return 'CHG-042 · ' + m.Approval + ' · ' + (s.hold ? 'Held' : !s.tests ? 'Quality → Risk → Release manager'
          : !s.review ? 'Risk → Release manager' : s.approved ? 'Evidence current' : 'Release manager');
      case 'evm-grants':
        return 'At ' + s.time + ' s · ' + (view.caution ? 'Preview locked' : 'Project brief · Launch plan');
      case 'answer-quality':
        return m.Checks + ' checks · ' + s.days + ' · warranty source ' + s.source;
      case 'lead-routing':
        return 'L-01 · Business sales → ' + m['L-01'] + ' · ' + (m['L-01'] === 'Business sales' ? 'unchanged' : 'owner changed');
      case 'invoice-reconciliation':
        return s.draft ? 'Unsent draft · Could you confirm payment of $1,250 for INV-104?'
          : s.paid ? 'INV-104 paid · no draft · ' + m.Outstanding + ' still due.' : 'INV-104 · $1,250 due · largest balance';
      case 'webhook-retries':
        return m.Deliveries + ' deliveries · ' + m.Payments + ' payments · ' + m['Ledger total'];
      case 'java-claims-api':
        return 'HTTP ' + m['HTTP status'] + ' · ' + m.Claim + ' · ' + m['Amount on file'];
      case 'salesforce-integration':
        return s.task === 'Case sync' ? m['Saved cases'] + ' cases · checkpoint ' + m['Next window']
          : 'WEB-42 · ' + m['Saved leads'] + ' saved';
      case 'lead-intake-pilot/n8n':
        return m['Human review'] + ' for review · Exceptions ' + m.Exceptions + ' · 0 writes';
      case 'react-operations':
        return s.topic + ' → ' + s.team + ' · ' + (s.decisions[s.topic] || 'Pending') + ' · 13 of 15 original checks';
      case 'blockchain-access':
        return s.file + ' · ' + m['Snapshot age'] + ' old · HTTP ' + m['HTTP status'];
      case 'crypto-ledger':
        return 'Entries · ' + m.Entries + ' · difference in base units · ' + m['Unit difference'];
      case 'marketing-attribution':
        return m.Search + ' search · ' + m.Email + ' email · total net sales $645.00';
    }
  }

  function describe(folder, state, label) {
    const view = labs[folder].view(state);
    return { label, state, headline: view.headline, evidence: evidence(folder, state, view) };
  }

  function record(folder, state, key, value) {
    const lab = labs[folder];
    const next = transition(lab, state, key, value);
    if (next === state) return null;
    const field = lab.fields.find(f => f.key === key);
    const name = typeof field.label === 'function' ? field.label(state) : field.label;
    const detail = field.kind === 'button' ? '' : ' · ' + (field.format ? field.format(value) :
      field.kind === 'checkbox' ? (value ? 'yes' : 'no') : value);
    return describe(folder, next, name + detail);
  }

  function walkthrough(folder) {
    const steps = [describe(folder, { ...labs[folder].initial }, 'Starting point')];
    for (const [key, value] of scenarios[folder].slice(1)) {
      const step = record(folder, steps.at(-1).state, key, value);
      if (!step) throw new Error('Scenario cannot advance at ' + folder + '/' + key);
      steps.push(step);
    }
    return steps;
  }

  function mount(element, folder) {
    element.replaceChildren();
    if (!Object.prototype.hasOwnProperty.call(labs, folder)) return;
    const lab = labs[folder];
    let state = { ...lab.initial };
    const make = (tag, text = '', className = '') => {
      const node = element.ownerDocument.createElement(tag);
      if (className) node.className = className;
      if (text) node.textContent = text;
      return node;
    };
    const root = make('section', '', 'demo-lab');
    root.setAttribute('aria-label', lab.title);
    const top = make('div', '', 'lab-top');
    const reset = make('button', 'Reset');
    reset.type = 'button';
    reset.addEventListener('click', () => update('reset'));
    top.append(make('span', 'Simplified browser simulation'), reset);
    const tour = make('div', '', 'lab-tour');
    const run = make('button', 'Run example · ' + scenarios[folder][0]);
    const undo = make('button', 'Back one step');
    undo.type = run.type = 'button';
    undo.addEventListener('click', () => update('undo'));
    run.addEventListener('click', () => update('run'));
    tour.append(run, undo);
    let history = [];
    const trace = make('ol', '', 'lab-trace');
    trace.setAttribute('aria-label', 'Decision history, last six steps');
    const controls = make('div', '', 'lab-fields');
    const result = make('div', '', 'lab-result');
    result.setAttribute('role', 'status');
    result.setAttribute('aria-live', 'polite');
    result.setAttribute('aria-atomic', 'true');
    root.append(top, make('h4', lab.title), make('p', lab.context), tour, controls, result, trace);

    // Keep native controls mounted so that interactive updates preserve keyboard focus.
    const bindings = lab.fields.map(field => {
      const { key, label, kind } = field;
      if (kind === 'button') {
        const button = make('button', '', 'lab-action');
        button.type = 'button';
        button.addEventListener('click', () => update(key));
        controls.append(button);
        return () => {
          button.textContent = typeof label === 'function' ? label(state) : label;
          button.setAttribute('aria-disabled', String(field.enabled(state) === false));
        };
      }
      const wrapper = make('label', '', 'lab-' + kind);
      const input = make(kind === 'select' ? 'select' : 'input');
      const display = make('span');
      if (kind === 'select') {
        for (const option of field.options) input.append(make('option', option));
        wrapper.append(make('span', label), input);
      } else if (kind === 'range') {
        input.type = 'range';
        input.min = field.min;
        input.max = field.max;
        input.step = field.step;
        display.setAttribute('aria-hidden', 'true');
        wrapper.append(make('span', label), display, input);
      } else {
        input.type = 'checkbox';
        wrapper.append(input, make('span', label));
      }
      input.addEventListener(kind === 'range' ? 'input' : 'change', () => {
        update(key, kind === 'checkbox' ? input.checked : kind === 'range' ? Number(input.value) : input.value);
      });
      controls.append(wrapper);
      return () => {
        input.disabled = field.enabled?.(state) === false;
        if (kind === 'checkbox') input.checked = state[key];
        else input.value = state[key];
        if (kind === 'range') {
          display.textContent = field.format(state[key]);
          input.setAttribute('aria-valuetext', display.textContent);
        }
      };
    });

    function update(key, value) {
      if (key === 'run') history = walkthrough(folder);
      else if (key === 'reset') history = [describe(folder, { ...lab.initial }, 'Starting point')];
      else if (key === 'undo') {
        if (history.length <= 1) return;
        history.pop();
      } else {
        const step = record(folder, state, key, value);
        if (!step) return;
        // A drag produces many input events. Keep one reversible edit per continuous range change.
        if (lab.fields.some(f => f.key === key && f.kind === 'range') && history.at(-1).drag === key) history.pop();
        history.push({ ...step, drag: key });
        if (history.length > 60) history.shift();
      }
      state = history.at(-1).state;
      undo.disabled = history.length === 1;
      trace.hidden = history.length === 1;
      trace.start = Math.max(1, history.length - 5);
      trace.replaceChildren(...history.slice(-6).map(step => {
        const row = make('li');
        row.append(make('strong', step.label), make('span', step.headline + ' · ' + (folder === 'evm-grants' && step !== history.at(-1) ? 'Time ' + step.state.time + ' s' : step.evidence)));
        return row;
      }));
      for (const sync of bindings) sync();
      const { headline, metrics, detail, caution } = lab.view(state);
      const list = make('dl');
      for (const [label, number] of Object.entries(metrics)) {
        const group = make('div');
        group.append(make('dt', label), make('dd', String(number)));
        list.append(group);
      }
      result.dataset.caution = String(caution);
      result.replaceChildren(make('strong', headline), list, make('p', detail), make('p', history.at(-1).evidence, 'lab-proof'));
    }
    update('reset');
    element.append(root);
  }

  if (typeof window !== 'undefined') window.demoLab = { mount };
  if (typeof module !== 'undefined' && module.exports) module.exports = { mount, labs, transition, ledger, scenarios, walkthrough };
})();
