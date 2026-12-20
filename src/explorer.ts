export const explorerOrigin = 'https://explorer.lichess.org';
const legacyOrigin = 'https://explorer.lichess.ovh';

export function isPlayerExplorerUrl(url: string) {
  return url.startsWith(explorerOrigin + '/player?') || url.startsWith(legacyOrigin + '/player?');
}

export function lichessCacheKey(url: string) {
  const parsed = new URL(url);
  if (parsed.origin === legacyOrigin) parsed.hostname = 'explorer.lichess.org';
  if (!isPlayerExplorerUrl(url)) {
    // Side of the repertoire is only a filter for player queries.
    parsed.searchParams.delete('color');
    const fen = parsed.searchParams.get('fen');
    if (fen) parsed.searchParams.set('fen', fen.split(' ').slice(0, 4).join(' ') + ' 0 1');
    for (const name of ['ratings', 'speeds']) {
      const values = parsed.searchParams.get(name);
      if (values) parsed.searchParams.set(name, values.split(',').sort().join(','));
    }
  }
  parsed.searchParams.sort();
  return parsed.href;
}

export function isCancellation(error: unknown, signal: AbortSignal) {
  return signal.aborted && (error === signal.reason || (error instanceof Error && error.name === 'AbortError'));
}

// Each credential gets its own client. Stop retrying a rejected token on every move.
export function createExplorerClient(credential: string) {
  const token = credential.trim();
  let rejected = false;
  return {
    get available() { return !!token && !rejected; },
    async request(url: string, signal: AbortSignal, waitForSlot: (signal: AbortSignal) => Promise<boolean>) {
      signal.throwIfAborted();
      if (!token) throw new Error('Add a Lichess token in the explorer filters.');
      if (new URL(url).origin !== explorerOrigin) throw new Error('Unexpected explorer origin');
      if (!rejected) {
        const allowed = await waitForSlot(signal);
        signal.throwIfAborted();
        if (!allowed) throw new Error('Lichess rate limit. Try again later.');
      }
      if (rejected) throw new Error('Lichess rejected the token (401).');
      const response = await fetch(url, { signal, headers: { Authorization: 'Bearer ' + token } });
      signal.throwIfAborted();
      if (response.status === 401) rejected = true;
      return response;
    },
  };
}
