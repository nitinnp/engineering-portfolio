/** Replay a complete, predecoded event snapshot from a single simulated chain. */
const CHAIN_ID = 31337;
const CONTRACT = '0x1111111111111111111111111111111111111111';
const MAX_AGE_SECONDS = 300;

const uint = value => Number.isSafeInteger(value) && value >= 0;
const isId = value => typeof value === 'string' && /^[a-z][a-z0-9-]{0,47}$/.test(value);
const isAddress = value => typeof value === 'string' &&
  /^0x[0-9a-fA-F]{40}$/.test(value) && !/^0x0{40}$/.test(value);
const keyOf = (id, wallet) => id + '/' + wallet.toLowerCase();

function requireValid(condition, reason) {
  if (!condition) throw new Error('Invalid snapshot. ' + reason);
}

function decode(log, head) {
  requireValid(log && uint(log.blockNumber) && log.blockNumber <= head &&
    uint(log.logIndex), 'Invalid log position');
  requireValid(isAddress(log.address) && log.address.toLowerCase() === CONTRACT,
    'Unexpected emitter');
  requireValid(log.removed === false, 'Unconfirmed canonical history');
  requireValid(isId(log.contentId) && isAddress(log.viewer), 'Invalid event subject');
  const grant = log.name === 'AccessGranted';
  requireValid(grant || log.name === 'AccessRevoked', 'Unsupported event');
  requireValid(grant ? uint(log.expiresAt) && log.expiresAt > 0 : log.expiresAt === undefined,
    'Invalid expiry');
  return {
    block: log.blockNumber,
    index: log.logIndex,
    subject: keyOf(log.contentId, log.viewer),
    expiry: grant ? log.expiresAt : null
  };
}

/**
 * Build one immutable read view. A complete snapshot allows missing grants
 * to mean denied. Callers must discard an invalid view instead of serving it.
 */
export function compileSnapshot(snapshot) {
  requireValid(snapshot?.chainId === CHAIN_ID, 'Unsupported chain');
  const { headBlock, finalizedBlock, observedAt, logs, catalog } = snapshot;
  requireValid(uint(headBlock) && uint(finalizedBlock) && finalizedBlock <= headBlock &&
    uint(observedAt), 'Invalid watermark');
  requireValid(Array.isArray(logs) && Array.isArray(catalog), 'Missing snapshot data');

  const items = new Map();
  for (const item of catalog) {
    requireValid(item && isId(item.id) && !items.has(item.id) &&
      typeof item.hidden === 'boolean' && typeof item.title === 'string' &&
      typeof item.body === 'string', 'Invalid or duplicate content');
    const { id, title, body, hidden } = item;
    // Content stays outside the event stream. Hidden items never enter the read view.
    items.set(id, hidden ? null : Object.freeze({ id, title, body }));
  }

  const events = logs.map(log => decode(log, headBlock))
    .sort((a, b) => a.block - b.block || a.index - b.index);
  const grants = new Map();
  let previous;
  for (const event of events) {
    if (event.block === previous?.block && event.index === previous.index) {
      requireValid(event.subject === previous.subject && event.expiry === previous.expiry,
        'Conflicting log position');
      continue; // Same decoded log delivered twice.
    }
    previous = event;
    if (event.expiry === null) {
      // Even a pending revoke puts a hold on an existing permission.
      grants.delete(event.subject);
    } else if (event.block <= finalizedBlock) {
      grants.set(event.subject, event.expiry);
    } else if (grants.has(event.subject)) {
      // A pending replacement can restrict an old grant, never extend or create one.
      grants.set(event.subject, Math.min(grants.get(event.subject), event.expiry));
    }
  }

  return function readContent(id, wallet, now) {
    if (!uint(now) || now < observedAt || now - observedAt > MAX_AGE_SECONDS) {
      return { status: 'unavailable' };
    }
    if (isId(id) && isAddress(wallet)) {
      const expiry = grants.get(keyOf(id, wallet));
      const item = items.get(id);
      if (item && expiry !== undefined && now < expiry) {
        return { status: 'allowed', item };
      }
    }
    return { status: 'denied' };
  };
}
