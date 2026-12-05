import { describe, expect, it } from 'vitest';
import { decodeSnapshot, SnapshotDecodeError } from '../src/server/decodeSnapshot.js';
import { SnapshotService } from '../src/server/fetcher.js';
import { fixtureFetch, fixedNow } from './testUtils.js';

describe('published snapshot decoder', () => {
  it('accepts the normalized built-in source contracts', async () => {
    const setup = fixtureFetch();
    const snapshot = await new SnapshotService({
      fetch: setup.fetch,
      now: fixedNow,
      sleep: async () => undefined,
      policy: { timeoutMs: 250, retryDelayMs: [0, 0] },
    }).read();
    expect(decodeSnapshot(snapshot, fixedNow().getTime())).toEqual(snapshot);
  });

  it('retires the previous Radar endpoint while retaining other published records and freshness', async () => {
    const setup = fixtureFetch();
    const previous = await new SnapshotService({ fetch: setup.fetch, now: fixedNow }).read();
    Object.assign(previous.sources[0]!, {
      endpoint: 'https://codexradar.com/api/radar-insights',
      rows: [{ key: 'legacy', model: 'legacy', effort: 'medium', iq: 110 }],
    });
    const upgraded = decodeSnapshot(previous, fixedNow().getTime());
    expect(upgraded.sources[0]).toMatchObject({ status: 'error', sourceUpdatedAt: null, rows: [] });
    expect(upgraded.sources.slice(1)).toEqual(previous.sources.slice(1));
    const failed = fixtureFetch(undefined, undefined, { codexradar: 503, aixhan: 503, deepswe: 503, frontierphysics: 503 });
    const next = await new SnapshotService({ fetch: failed.fetch, now: fixedNow, initialSnapshot: upgraded,
      policy: { retries: 0 } }).read(true);
    expect(next.sources.map(source => source.status)).toEqual(['error', 'stale', 'stale', 'stale']);
    expect(next.sources.slice(1).map(source => [source.fetchedAt, source.sourceUpdatedAt, source.rows]))
      .toEqual(previous.sources.slice(1).map(source => [source.fetchedAt, source.sourceUpdatedAt, source.rows]));
  });

  it('rejects FrontierPhysics scores or audit dates in a failed collection', async () => {
    const setup = fixtureFetch();
    const snapshot = await new SnapshotService({ fetch: setup.fetch, now: fixedNow }).read();
    const frontier = snapshot.sources.find(source => source.id === 'frontierphysics')!;
    frontier.status = 'error';
    expect(() => decodeSnapshot(snapshot, fixedNow().getTime())).toThrow(SnapshotDecodeError);
    frontier.rows = [];
    expect(() => decodeSnapshot(snapshot, fixedNow().getTime())).toThrow(SnapshotDecodeError);
    frontier.sourceUpdatedAt = null;
    expect(decodeSnapshot(snapshot, fixedNow().getTime()).sources.at(-1)?.status).toBe('error');
  });

  it('rejects a row type assigned to the wrong source', async () => {
    const setup = fixtureFetch();
    const snapshot = await new SnapshotService({
      fetch: setup.fetch,
      now: fixedNow,
      sleep: async () => undefined,
      policy: { timeoutMs: 250, retryDelayMs: [0, 0] },
    }).read();
    const invalid = structuredClone(snapshot);
    invalid.sources[0]!.rows = invalid.sources[1]!.rows;
    expect(() => decodeSnapshot(invalid)).toThrow(SnapshotDecodeError);
  });
});
