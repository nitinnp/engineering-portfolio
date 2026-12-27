/** Reconcile one complete, decoded ERC-20 event window. Amounts never use floats. */
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const UINT256 = 1n << 256n;

function requireValid(condition, message) {
  if (!condition) throw new Error(message);
}

function amount(raw) {
  requireValid(typeof raw === 'string' && /^(0|[1-9][0-9]{0,77})$/.test(raw),
    'Expected an unsigned base-unit integer string');
  const units = BigInt(raw);
  requireValid(units < UINT256, 'Amount exceeds uint256');
  return units;
}

function hex(value, digits) {
  requireValid(typeof value === 'string' && /^0x[0-9a-f]+$/i.test(value) &&
    value.length === digits + 2, 'Invalid address or hash');
  return value.toLowerCase();
}

function index(value) {
  requireValid(Number.isSafeInteger(value) && value >= 0, 'Invalid block or log index');
  return value;
}

export function format(units, decimals) {
  requireValid(Number.isInteger(decimals) && decimals >= 0 && decimals <= 255,
    'Invalid token decimals');
  const digits = (units < 0n ? -units : units).toString().padStart(decimals + 1, '0');
  const signed = units < 0n ? '-' : '';
  return signed + (decimals ? digits.slice(0, -decimals) + '.' + digits.slice(-decimals) : digits);
}

function decode(log, window) {
  requireValid(log?.event === 'Transfer' && log.chainId === window.chainId &&
    hex(log.token, 40) === window.token, 'Unexpected event, chain or token');
  requireValid(typeof log.removed === 'boolean' && [0, 1].includes(log.receiptStatus),
    'Invalid removal flag or receipt status');
  const block = index(log.block);
  requireValid(block >= window.start && block <= window.end, 'Block outside window');
  return {
    block, hash: hex(log.blockHash, 64), tx: hex(log.transactionHash, 64),
    logIndex: index(log.logIndex), from: hex(log.from, 40), to: hex(log.to, 40),
    units: amount(log.units), success: log.receiptStatus === 1
  };
}

export function reconcile(input) {
  const { chainId, start, end, decimals, logs } = input;
  requireValid(index(chainId) > 0 && index(start) <= index(end) && Array.isArray(logs),
    'Invalid chain, window or logs');
  const token = hex(input.token, 40);
  const wallet = hex(input.wallet, 40);
  requireValid(!/^0x0+$/.test(wallet) && !/^0x0+$/.test(token), 'Zero wallet or token');
  const opening = amount(input.openingUnits);
  const observed = amount(input.closingUnits);
  const render = value => format(value, decimals);
  const events = new Map();
  const heights = new Map();
  const removed = new Set();
  const deliveries = new Set();
  const ignored = { repeated: 0, removed: 0, failed: 0, unrelated: 0 };

  // logIndex is block-wide. A tombstone wins regardless of delivery order.
  for (const raw of logs) {
    const event = decode(raw, { chainId, start, end, token });
    requireValid(!heights.has(event.hash) || heights.get(event.hash) === event.block,
      'One block hash cannot identify several heights');
    heights.set(event.hash, event.block);
    const key = event.hash + '/' + event.logIndex;
    const previous = events.get(key);
    if (previous) {
      requireValid(Object.keys(event).every(field => previous[field] === event[field]),
        'Conflicting event identity');
    }
    const delivery = key + "/" + raw.removed;
    if (deliveries.has(delivery)) ignored.repeated++;
    deliveries.add(delivery);
    events.set(key, event);
    if (raw.removed) removed.add(key);
  }

  const canonical = new Map();
  const transactions = new Map();
  const active = [];
  for (const [key, event] of events) {
    if (removed.has(key)) { ignored.removed++; continue; }
    const known = canonical.get(event.block);
    requireValid(!known || known === event.hash, 'Ambiguous canonical block');
    canonical.set(event.block, event.hash);
    const previous = transactions.get(event.tx);
    requireValid(!previous || (previous.hash === event.hash && previous.success === event.success),
      'Conflicting transaction block or receipt status');
    transactions.set(event.tx, event);
    if (!event.success) { ignored.failed++; continue; }
    if (event.from !== wallet && event.to !== wallet) { ignored.unrelated++; continue; }
    active.push(event);
  }

  active.sort((a, b) => a.block - b.block || a.logIndex - b.logIndex);
  // Keep a separate evidence trail even if the removal arrived before the original.
  const orphaned = [...removed].map(key => events.get(key))
    .sort((a, b) => a.block - b.block || a.logIndex - b.logIndex || a.hash.localeCompare(b.hash))
    .map(event => ({
      block: event.block, logIndex: event.logIndex, transactionHash: event.tx,
      discardedHash: event.hash, activeHash: canonical.get(event.block) ?? null,
      amount: render(event.units)
    }));
  const totals = { incoming: 0n, outgoing: 0n, self: 0n };
  let balance = opening;
  const activity = active.map(event => {
    const direction = event.from === event.to ? 'self' :
      event.from === wallet ? 'outgoing' : 'incoming';
    totals[direction] += event.units;
    if (direction === 'incoming') balance += event.units;
    if (direction === 'outgoing') balance -= event.units;
    requireValid(balance >= 0n && balance < UINT256,
      'Impossible running balance at block ' + event.block + ', log ' + event.logIndex);
    return {
      block: event.block, logIndex: event.logIndex, transactionHash: event.tx,
      direction, amount: render(event.units), balance: render(balance)
    };
  });

  const difference = observed - balance;
  return {
    chainId, token, wallet, decimals, start, end, deliveries: logs.length,
    opening: render(opening), incoming: render(totals.incoming),
    outgoing: render(totals.outgoing), self: render(totals.self),
    net: render(balance - opening), calculatedClosing: render(balance),
    observedClosing: render(observed), difference: render(difference),
    matched: difference === 0n, differenceUnits: difference.toString(),
    decision: difference === 0n ? 'Reconciled' : 'Investigate difference',
    ignored, orphaned, activity
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const file = process.argv[2] ?? new URL('./fixture.json', import.meta.url);
    let input = '';
    if (file === '-') {
      process.stdin.setEncoding('utf8');
      for await (const chunk of process.stdin) input += chunk;
    } else {
      input = await readFile(file, 'utf8');
    }
    const report = reconcile(JSON.parse(input));
    console.log(JSON.stringify(report, null, 2));
    if (!report.matched) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
