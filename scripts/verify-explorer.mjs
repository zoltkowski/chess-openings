import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { createExplorerClient, explorerOrigin, isCancellation, lichessCacheKey } from '../src/explorer.ts';

const fen = encodeURIComponent(new Chess().fen());
const old = 'https://explorer.lichess.ovh';
const url = explorerOrigin + '/lichess?fen=' + fen;
const slot = async () => true;

test('reuse legacy start position across board sides, preserving filters and player color', () => {
  const key = lichessCacheKey(old + '/lichess?color=black&speeds=rapid,blitz&fen=' + fen);
  assert.equal(key, lichessCacheKey(url.replace(/0%201$/, '4%203') + '&speeds=blitz,rapid'));
  assert.notEqual(key, lichessCacheKey(url));
  assert.notEqual(key, lichessCacheKey(url + '&speeds=rapid,blitz&since=2025-01'));
  const player = '/player?player=example&color=white&fen=' + fen;
  assert.equal(lichessCacheKey(old + player), lichessCacheKey(explorerOrigin + player));
  assert.notEqual(lichessCacheKey(old + player), lichessCacheKey(old + player.replace('white', 'black')));
});

test('missing or rejected credentials do not cause repeated requests', async t => {
  const signal = new AbortController().signal;
  const fetch = t.mock.method(globalThis, 'fetch', async (_, options) =>
    new Response(null, { status: options.headers.Authorization === 'Bearer valid' ? 200 : 401 }));
  await assert.rejects(createExplorerClient(' ').request(url, signal, slot), /Add a Lichess token/);
  const client = createExplorerClient('invalid');
  assert.equal((await client.request(url, signal, slot)).status, 401);
  await assert.rejects(client.request(url, signal, slot), /401/);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal((await createExplorerClient(' valid ').request(url, signal, slot)).status, 200);
});

test('navigation cancels queued and active requests without swallowing other errors', async t => {
  const client = createExplorerClient('test');
  const queued = new AbortController();
  const active = new AbortController();
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    active.abort();
    active.signal.throwIfAborted();
  });
  await assert.rejects(client.request(url, queued.signal, async () => {
    queued.abort();
    return true;
  }), error => isCancellation(error, queued.signal));
  assert.equal(fetch.mock.callCount(), 0);
  await assert.rejects(client.request(url, active.signal, slot), error => isCancellation(error, active.signal));
  assert.equal(isCancellation(new TypeError('network'), active.signal), false);
  assert.equal(isCancellation(active.signal.reason, new AbortController().signal), false);
  fetch.mock.mockImplementation(async () => { throw new TypeError('network'); });
  await assert.rejects(client.request(url, new AbortController().signal, slot), /network/);
  assert.equal(client.available, true);
});
