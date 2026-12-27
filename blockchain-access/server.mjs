import { readFileSync, realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { compileSnapshot } from './access.mjs';

// The profiles are public test selectors. They provide no proof of wallet ownership.
const profiles = new Map([
  ['analyst', '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'],
  ['guest', '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb']
]);

export const DEMO_TIME = 1767225600;
export const fixtureURL = new URL('./snapshot.json', import.meta.url);

function reply(response, status, payload, extra = {}) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extra
  });
  response.end(JSON.stringify(payload) + '\n');
}

// Only the trusted publisher receives the controls. HTTP clients receive a GET handler.
export function createPublishingDesk(snapshot, clock = () => DEMO_TIME) {
  const readContent = compileSnapshot(snapshot);
  const known = new Set(snapshot.catalog.map(item => item.id));
  const holds = new Map();

  function withdraw(id) {
    if (!known.has(id)) throw new Error('Unknown document');
    const receipt = Object.freeze({ id });
    holds.set(id, receipt);
    return receipt;
  }

  function restore(receipt) {
    if (!receipt || !holds.has(receipt.id) || holds.get(receipt.id) !== receipt) {
      throw new Error('Current withdrawal receipt required');
    }
    holds.delete(receipt.id);
  }

  function handler(request, response) {
    if (request.method !== 'GET') {
      return reply(response, 405, { error: 'method_not_allowed' }, { Allow: 'GET' });
    }
    const path = /^\/v1\/content\/([a-z][a-z0-9-]{0,47})$/.exec(request.url);
    const wallet = profiles.get(request.headers['x-demo-viewer']);
    if (!wallet) return reply(response, 403, { error: 'unknown_demo_viewer' });

    const result = path ? readContent(path[1], wallet, clock()) : null;
    if (result?.status === 'unavailable') {
      return reply(response, 503, { error: 'snapshot_unavailable' });
    }
    if (result?.status !== 'allowed' || holds.has(result.item.id)) {
      return reply(response, 404, { error: 'not_found' });
    }
    return reply(response, 200, result.item);
  }
  return Object.freeze({ handler, withdraw, restore });
}

export function createHandler(snapshot, clock) {
  return createPublishingDesk(snapshot, clock).handler;
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  const snapshot = JSON.parse(readFileSync(fixtureURL, 'utf8'));
  const server = createServer(createHandler(snapshot));
  server.listen(8787, '127.0.0.1', () => {
    console.log('Offline simulation at http://127.0.0.1:8787 with a fixed clock and public test viewers.');
  });
}
