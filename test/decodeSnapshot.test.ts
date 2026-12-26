import { describe, expect, it } from 'vitest';
import { decodeSnapshot, SnapshotDecodeError } from '../src/server/decodeSnapshot.js';
import { SnapshotService } from '../src/server/fetcher.js';
import { InvalidPayloadError, normalizeDeepSwe } from '../src/server/normalizers.js';
import { SOURCE_SPECS } from '../src/server/sources.js';
import { DEEPSWE_ROWS, MAX_CLOCK_SKEW_MS } from '../src/shared/limits.js';
import { fixtureFetch, fixedNow } from './testUtils.js';

describe('published snapshot decoder', () => {
  it('keeps the whole DeepSWE board and its own generation time through collection and cache decode', async () => {
    const now = () => new Date('2026-12-26T09:37:06Z');
    const rows = Array.from({ length: 70 }, (_, i) => ({
      model: `model-${i}`, config: `config-${i}`, pass_rate: (70 - i) / 100, mean_cost_usd: 70 - i,
    }));
    const deepswe = { rows, generated_at: '2026-09-22T06:27:15.860279+00:00',
      latest_job: { finished_at: '2026-09-01T07:35:13Z' } };
    const snapshot = await new SnapshotService({
      fetch: fixtureFetch({ deepswe }).fetch, sources: [SOURCE_SPECS.deepswe!], now,
    }).read();
    const source = decodeSnapshot(snapshot, now().getTime()).sources[0]!;
    expect(source).toMatchObject({ status: 'stale', error: null, fetchedAt: now().toISOString(),
      sourceUpdatedAt: '2026-09-22T06:27:15.860Z' });
    expect(source.rows).toHaveLength(70);
    expect(source.rows.at(-1)).toMatchObject({ key: 'config-69', averageCostUsd: 1 });
    expect(normalizeDeepSwe({ ...deepswe, generated_at: null }).sourceUpdatedAt).toBeNull();
    const full = Array.from({ length: DEEPSWE_ROWS }, (_, i) => ({ model: `m${i}`, pass_rate: 0.5 }));
    const normalized = normalizeDeepSwe({ rows: full }).rows;
    expect(normalized).toHaveLength(DEEPSWE_ROWS);
    expect(() => normalizeDeepSwe({ rows: [...full, rows[0]] })).toThrow(InvalidPayloadError);
    expect(() => decodeSnapshot({ ...snapshot, sources: [{ ...source, rows: [...normalized, source.rows[0]] }] },
      now().getTime())).toThrow(SnapshotDecodeError);
  });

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

  it('rejects contradictory Radar times and marks a coherent future round stale', async () => {
    const now = fixedNow().getTime();
    const snapshot = await new SnapshotService({ fetch: fixtureFetch().fetch, now: fixedNow }).read();
    const radar = snapshot.sources.find(source => source.id === 'codexradar')!;
    const future = new Date(now + MAX_CLOCK_SKEW_MS + 1).toISOString();
    const scoreSnapshotAt = new Date(Date.parse(future) + 1).toISOString();
    const updated = { ...radar, sourceUpdatedAt: future };
    expect(() => decodeSnapshot({ ...snapshot, sources: [updated] }, now)).toThrow(SnapshotDecodeError);
    const coherent = { ...updated, rows: radar.rows.map(row => ({ ...row, authorCompletedAt: future, scoreSnapshotAt })) };
    expect(decodeSnapshot({ ...snapshot, sources: [coherent] }, now).sources[0]).toEqual({
      ...coherent, status: 'stale',
    });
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
