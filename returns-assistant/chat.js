/* The public page runs entirely in this tab. Only the Python loopback server can receive turns. */
(() => {
  'use strict';

  const orders = new Map([
    ['ORD-1042', { item: 'headphones', age: 12 }],
    ['ORD-1088', { item: 'keyboard', age: 45 }]
  ]);
  const confirmed = 'CONFIRM RETURN';
  const terminal = state => ['opened', 'escalated', 'cancelled'].includes(state);
  const ask = 'Please enter one order ID, such as ORD-1042.';
  const dayLimit = 30;

  // A separate simulation of the published fixtures. This never invokes a model or creates a real case.
  function replay(previous, message) {
    const text = message.trim();
    const command = text.toUpperCase();
    const reply = (state, answer, events, key = null, caseId = null) => ({
      state, reply: answer, events, order_id: key, case_id: caseId,
      item: orders.get(key)?.item ?? null, days_since_delivery: orders.get(key)?.age ?? null,
      policy_days: dayLimit, policy_version: 'RET-30-v1', mode: 'replay'
    });
    const prompt = (answer, event) => reply('awaiting_order', answer + ' ' + ask, [event]);
    const escalate = (reason, event, key = null) => reply('escalated',
      reason + ' A person would need to review this. No staff were contacted.',
      [...(key ? ['order_found'] : []), event, 'escalated'], key);

    if (terminal(previous?.state)) {
      return { ...previous, events: [previous.case_id ? 'receipt_replayed' : 'session_closed'] };
    }
    if (command === 'CANCEL') return reply('cancelled', 'Cancelled. This chat opened no return.', ['cancelled']);
    if (command === confirmed && /^[a-z ]+$/i.test(text)) {
      const key = previous?.order_id;
      const order = orders.get(key);
      if (previous?.state !== 'awaiting_confirmation' || !order || order.age > dayLimit) {
        return prompt('Check an order before confirming.', 'confirmation_blocked');
      }
      const receipt = 'RET-' + key.slice(4);
      return reply('opened', 'Return case ' + receipt + ' for ' + key +
        ' is open. No refund or shipment was initiated.', ['confirmation_received', 'case_opened'], key, receipt);
    }
    const matches = new Set((text.match(/(?<![a-z0-9_-])ORD-[0-9]{4}(?![a-z0-9_-])/gi) || [])
      .map(key => key.toUpperCase()));
    if (matches.size > 1) return prompt('I found multiple orders.', 'ambiguous_order');
    if (/\b(human|agent|person|representative)\b/i.test(text)) {
      return escalate('You requested help.', 'agent_requested', previous?.order_id ?? null);
    }
    if (/\b(policy|window|deadline)\b|how long/i.test(text)) {
      return prompt('Returns are eligible through day 30 after delivery.', 'policy_read');
    }
    if (!matches.size) return prompt('I can check a return or explain the policy.', 'order_requested');

    const [key] = matches;
    const order = orders.get(key);
    if (!order) return escalate('I could not find that sample order.', 'order_missing');
    if (order.age > dayLimit) {
      return escalate(key + ' arrived ' + order.age + ' days ago, outside the 30-day window.',
        'outside_window', key);
    }
    return reply('awaiting_confirmation',
      key + ' · ' + order.item + ' arrived ' + order.age + ' days ago. Eligible under the 30-day policy. ' +
      'Type CONFIRM RETURN to open a case or CANCEL.', ['order_found', 'eligible', 'confirmation_requested'], key);
  }

  function foundOrderWithinWindow(turn) {
    return !!turn?.order_id && Number.isInteger(turn.days_since_delivery) && turn.days_since_delivery >= 0 &&
      Number.isInteger(turn.policy_days) && turn.days_since_delivery <= turn.policy_days;
  }

  function steps(turn) {
    const closed = turn?.state === 'cancelled';
    const referred = turn?.state === 'escalated';
    const eligible = turn?.state === 'awaiting_confirmation' || turn?.state === 'opened';
    const within = foundOrderWithinWindow(turn);
    const found = !!turn?.order_id;
    const opened = turn?.state === 'opened';
    const replayed = turn?.events.includes('receipt_replayed');
    const assessed = found && turn.days_since_delivery >= 0;
    const age = assessed ? 'Day ' + turn.days_since_delivery + ' of ' + turn.policy_days : '';
    return [
      [found, 'Find the order', found ? turn.order_id + ' · ' + turn.item
        : referred ? 'Manual review requested' : closed ? 'Conversation closed' : 'Waiting for one order ID'],
      [assessed, 'Check the policy', within ? age + ' · Eligible'
        : assessed ? age + ' · Outside window' : (turn?.policy_days ?? dayLimit) + ' days after delivery'],
      [opened, 'Ask for confirmation', opened ? 'Customer confirmed' : eligible ? 'Waiting for your decision'
        : closed ? 'Cancelled' : referred ? 'No approval requested' : 'Only for eligible orders'],
      [opened, 'Open one case', opened ? (replayed ? 'Existing receipt returned' : 'Case recorded')
        : referred ? 'Needs a person to review' : 'No case opened']
    ];
  }

  // Only the exact local development origin can opt into HTTP. Never probe a hosted page.
  async function transport(origin, request) {
    if (!['http://127.0.0.1:8765', 'http://localhost:8765'].includes(origin)) return { mode: 'browser' };
    async function json(path, options, timeout) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeout);
      try {
        const response = await request(path, {
          ...options, signal: controller.signal, redirect: 'error', mode: 'same-origin',
          cache: 'no-store', credentials: 'omit'
        });
        if (!response.ok) throw new Error('Service unavailable');
        return await response.json();
      } finally {
        clearTimeout(timer);
      }
    }
    const { mode } = await json('/mode', {}, 3500);
    if (!['ollama', 'replay'].includes(mode)) throw new Error('Unknown mode');
    return {
      mode,
      async send(payload) {
        const turn = await json('/chat', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
        }, 26000);
        if (turn.mode !== mode || !Array.isArray(turn.events) || typeof turn.reply !== 'string' ||
            !(terminal(turn.state) || ['awaiting_order', 'awaiting_confirmation'].includes(turn.state)) ||
            (turn.state === 'opened') !== !!turn.case_id) throw new Error('Invalid turn');
        if (turn.state === 'opened' && (
          !foundOrderWithinWindow(turn) || !/^ORD-[0-9]{4}$/.test(turn.order_id) ||
          turn.case_id !== 'RET-' + turn.order_id.slice(4) || !turn.item
        )) throw new Error('Invalid turn');
        return turn;
      }
    };
  }

  const suggestions = {
    start: [['Start a return', 'I want to return an item'], ['ORD-1042'], ['ORD-1088'], ['Return policy']],
    awaiting_order: [['ORD-1042'], ['ORD-1088'], ['Ask a person', 'AGENT'], ['Cancel', 'CANCEL']],
    awaiting_confirmation: [['Confirm return', confirmed], ['Cancel', 'CANCEL'], ['Ask a person', 'AGENT']],
    opened: [['Repeat confirmation', confirmed]]
  };

  function mount(doc, origin, request) {
    const get = id => doc.getElementById(id);
    const form = doc.querySelector('form');
    const input = get('input');
    const thread = get('thread');
    const choices = get('choices');
    const events = get('events');
    choices.setAttribute('role', 'group');
    choices.setAttribute('tabindex', '-1');
    const make = (name, text = '') => {
      const node = doc.createElement(name);
      node.textContent = text;
      return node;
    };
    let service, turn, session, pending, busy = false;
    let sequence = 0;
    let claimed = false;

    function bubble(text, mine = false) {
      const message = make('p');
      const speaker = make('span', mine ? 'You. ' : 'Assistant. ');
      speaker.className = 'speaker';
      if (mine) message.className = 'mine';
      message.append(speaker, doc.createTextNode(text));
      thread.append(message);
      thread.scrollTop = thread.scrollHeight;
    }

    function chip(label, action) {
      const button = make('button', label);
      button.type = 'button';
      button.addEventListener('click', action);
      choices.append(button);
    }

    function update() {
      const state = turn?.state || 'start';
      get('steps').replaceChildren(...steps(turn).map(([done, title, description], i) => {
        const line = make('li');
        if (done) line.className = 'done';
        line.append(make('b', String(i + 1)), make('strong', title), make('span', description));
        return line;
      }));
      const receipt = get('receipt');
      receipt.replaceChildren();
      receipt.setAttribute('data-state', state);
      if (terminal(state)) {
        const headline = turn.case_id || (state === 'cancelled' ? 'Cancelled' : 'Manual review');
        const detail = turn.case_id
          ? (turn.events.includes('receipt_replayed') ? 'Same receipt, one case' : 'One case opened')
          : 'No case opened';
        const info = make('div');
        info.append(make('strong', headline), make('span', detail));
        receipt.append(info);
        if (turn.order_id) {
          const summary = make('div');
          summary.append(make('b', turn.order_id + ' · ' + turn.item),
            make('span', turn.days_since_delivery < 0 ? 'Awaiting delivery'
              : 'Day ' + turn.days_since_delivery + ' · ' + turn.policy_days + '-day policy'));
          receipt.append(summary);
        }
        if (state === 'escalated') {
          receipt.append(make('small', service.send
            ? (turn.review_id ? 'Local review #' + turn.review_id : 'Review needed')
            : claimed ? 'Assigned to agent-1 in this simulation' : 'Unassigned · Browser simulation'));
        }
      }

      choices.replaceChildren();
      for (const [label, message = label] of suggestions[state] || []) {
        chip(label, () => submit(message, true));
      }
      if (state === 'escalated' && !service.send && !claimed) {
        chip('Simulate staff pickup', () => {
          claimed = true;
          events.append(make('li', 'Demo · review_claimed'));
          update();
          choices.firstElementChild?.focus({ preventScroll: true });
        });
      }
      if (terminal(state)) {
        const next = state === 'opened' ? 'ORD-1088' : 'ORD-1042';
        chip('Try ' + next, () => { reset(); return submit(next, true); });
      }
      form.hidden = terminal(state);
    }

    function lock(value) {
      busy = value;
      get('restart').disabled = value;
      get('send').disabled = input.disabled = value || !!pending;
      get('send').textContent = value ? 'Checking…' : 'Send ↑';
      for (const button of choices.children) button.disabled = value;
      thread.setAttribute('aria-busy', String(value));
    }

    function reset() {
      if (busy) return;
      session = service.send ? doc.defaultView.crypto.randomUUID() : null;
      pending = turn = null;
      claimed = false;
      sequence = 0;
      input.value = '';
      events.replaceChildren();
      thread.replaceChildren();
      bubble('I can check a sample return. Try ORD-1042 for headphones or ORD-1088 for a keyboard.');
      update();
      lock(false);
    }

    async function submit(raw, fromChoice) {
      const message = raw.trim();
      if (busy || !message || (pending && pending.message !== message)) return;
      if (!pending) {
        pending = { session_id: session, message, request_id: 'turn-' + (++sequence) };
        input.value = '';
        bubble(message, true);
      }
      lock(true);
      try {
        turn = service.send ? await service.send(pending) : replay(turn, message);
        pending = null;
        bubble(turn.reply);
        for (const event of turn.events) events.append(make('li', sequence + ' · ' + event));
        events.scrollTop = events.scrollHeight;
        update();
      } catch {
        bubble('I could not verify the local reply. Retry this same turn to check the outcome.');
        choices.replaceChildren();
        chip('Retry last message', () => submit(message, true));
      } finally {
        lock(false);
        // A held Enter on a suggestion must never activate the new confirmation button.
        const target = pending || form.hidden ? choices.firstElementChild : fromChoice ? choices : input;
        target?.focus({ preventScroll: true });
      }
    }

    form.addEventListener('submit', event => {
      event.preventDefault();
      if (!form.hidden && !pending) return submit(input.value, false);
    });
    get('restart').addEventListener('click', () => {
      reset();
      choices.firstElementChild?.focus({ preventScroll: true });
    });

    async function start() {
      lock(true);
      try {
        service = await transport(origin, request);
      } catch {
        service = { mode: 'browser', unavailable: true };
      }
      const [label, note] = {
        browser: ['Browser replay', 'Scripted sample orders run in this tab. No language model, server writes or refunds.'],
        replay: ['Local replay', 'Keyword rules and SQLite run on this computer. No language model or refunds.'],
        ollama: ['Local Ollama', 'Ollama suggests an intent for free text. Python checks eligibility and saves cases in SQLite. No refunds.']
      }[service.mode];
      get('mode').textContent = label;
      get('scope').textContent = (service.unavailable ? 'Local service unavailable. ' : '') + note;
      lock(false);
      reset();
    }
    return start();
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { replay, steps, transport, mount };
  else if (document.currentScript?.hasAttribute('data-replay-only')) window.returnReplay = replay;
  else mount(document, window.location.origin, (...args) => window.fetch(...args));
})();
