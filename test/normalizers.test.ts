import { describe, expect, it } from 'vitest';
import { InvalidPayloadError, normalizeAixHan, normalizeCodexRadar, normalizeDeepSwe } from '../src/server/normalizers.js';
import { fixture } from './testUtils.js';

describe('public source normalizers', () => {
  it('reads the published score fields and author interval verbatim to milliseconds', () => {
    const result = normalizeCodexRadar(fixture('codexradar.json'));
    expect(result.sourceUpdatedAt).toBe('2026-12-05T11:37:57.132Z');
    expect(result.rows).toHaveLength(46);
    expect(result.rows.find(row => row.model === 'gpt-6.2-sol' && row.effort === 'low')).toEqual({
      key: '["gpt-6.2-sol","low"]', model: 'gpt-6.2-sol', effort: 'low', combinedScore: 69,
      pelicanScore: 80, roundId: 'codex-four-repeat-oauth-20261205', protocol: 'codex-four-weighted-150-v2',
      authorStartedAt: '2026-12-05T05:59:43.138Z', authorCompletedAt: '2026-12-05T11:37:57.132Z',
      scoreSnapshotAt: '2026-12-05T11:38:06.252Z',
    });
  });

  const invalidRounds: [string, (round: Record<string, unknown> & { rows: Record<string, unknown>[] }) => void][] = [
    ['wrong schema', round => { round.schema = 'other'; }],
    ['wrong protocol', round => { round.protocol = 'other'; }],
    ['draft', round => { round.publication_status = 'pending'; }],
    ['ungraded', round => { round.all_graded = false; }],
    ['missing grade', round => { round.graded = 183; }],
    ['configuration count mismatch', round => { round.configurations = 47; }],
    ['duplicate configuration', round => { round.rows[1] = round.rows[0]!; }],
    ['missing score', round => { delete round.rows[0]!.pelican; }],
    ['malformed date', round => { round.score_snapshot_at = '2026-02-31T00:00:00Z'; }],
    ['out of range score', round => { round.rows[0]!.combined = { score: 150 }; }],
    ['unsafe label', round => { round.rows[0]!.model = '<img>'; }],
    ['over row limit', round => {
      round.rows = Array.from({ length: 65 }, (_, i) => ({ ...round.rows[0], model: `model-${i}` }));
      round.configurations = round.rows.length;
    }],
  ];
  it.each(invalidRounds)('rejects the entire Codex Radar round: %s', (_label, mutate) => {
    const round = fixture('codexradar.json') as Parameters<typeof mutate>[0];
    mutate(round);
    expect(() => normalizeCodexRadar(round)).toThrow(InvalidPayloadError);
  });

  it('normalizes DeepSWE rates and efficiency metrics', () => {
    const result = normalizeDeepSwe(fixture('deepswe.json'));
    expect(result.sourceUpdatedAt).toBe('2026-09-03T22:24:37.984Z');
    expect(result.rows[0]).toMatchObject({ model: 'gpt-6-astra', passRate: 0.7411504424778761, samples: 452 });
    expect(result.rows[0]?.averageCostUsd).toBeCloseTo(6.5237);
  });

  it('selects the newest AixHan provider check and maps its public status', () => {
    const result = normalizeAixHan(fixture('aixhan.json'));
    expect(result.rows[0]).toMatchObject({ name: 'Example Team pool', status: 'degraded', latencyMs: 33824 });
    expect(result.rows[0]?.checkedAt).toBe('2026-09-07T07:43:22.000Z');
    expect(result.sourceUpdatedAt).toBe('2026-09-07T07:43:22.000Z');
  });

  it('preserves a published DeepSWE row when the source does not specify reasoning effort', () => {
    const result = normalizeDeepSwe({ generated_at: '2026-09-22T06:27:15.860279+00:00', rows: [
      { model: 'kimi-k2-7-code', reasoning_effort: null, pass_rate: 0.3053097345132743, n_attempted: 452 },
    ] });
    expect(result.rows[0]).toMatchObject({ model: 'kimi-k2-7-code', effort: 'unspecified', passRate: 0.3053097345132743 });
    expect(result.sourceUpdatedAt).toBe('2026-09-22T06:27:15.860Z');
  });

  it('keeps distinct benchmark configurations and their published cost basis', () => {
    const result = normalizeDeepSwe({ rows: [
      { model: 'same', reasoning_effort: 'high', pass_rate: 0.8, harness: 'harness-a', config: 'run-a', provider: 'source-a', cost_basis: 'Published USD estimate' },
      { model: 'same', reasoning_effort: 'high', pass_rate: 0.7, harness: 'harness-b', config: 'run-b' },
    ] });
    expect(result.rows.map(row => row.key)).toEqual(['run-a', 'run-b']);
    expect(result.rows[0]).toMatchObject({ harness: 'harness-a', provider: 'source-a', costBasis: 'Published USD estimate' });
  });

  it('preserves bounded, ordered actual health checks without inventing missing latency', () => {
    const result = normalizeAixHan({ providerTimelines: [{ latest: {
      id: 'p', name: 'Provider', status: 'error', checkedAt: '2026-11-04T20:29:00Z', latencyMs: null,
    }, items: Array.from({ length: 9 }, (_, index) => ({
      id: 'p', name: 'Provider', status: 'operational', checkedAt: `2026-11-04T20:${String(29 - index).padStart(2, '0')}:00Z`, latencyMs: 1234,
    })) }] });
    const row = result.rows[0]!;
    expect(row.sample0At).toBe('2026-11-04T20:29:00.000Z');
    expect(row.sample0LatencyMs).toBeNull();
    expect(row.sample0Status).toBe('error');
    expect(row.sample5At).toBe('2026-11-04T20:24:00.000Z');
    expect(row).not.toHaveProperty('sample6At');
    expect(Object.keys(row).length).toBeLessThanOrEqual(32);
  });

  it('accepts explicit empty source collections', () => {
    expect(normalizeDeepSwe({ rows: [] }).rows).toEqual([]);
    expect(normalizeAixHan({ providerTimelines: [] }).rows).toEqual([]);
  });

  it('rejects a missing expected source collection', () => {
    expect(() => normalizeCodexRadar({})).toThrow(InvalidPayloadError);
    expect(() => normalizeDeepSwe({})).toThrow(InvalidPayloadError);
    expect(() => normalizeAixHan({})).toThrow(InvalidPayloadError);
  });

  it('rejects non-empty source collections with no valid rows', () => {
    expect(() => normalizeCodexRadar({ comprehensive_points: [{ model: 'missing-fields' }] })).toThrow(InvalidPayloadError);
    expect(() => normalizeDeepSwe({ rows: [{ model: 'missing-fields' }] })).toThrow(InvalidPayloadError);
    expect(() => normalizeAixHan({ providerTimelines: [{ items: [{ name: 'missing-status' }] }] })).toThrow(InvalidPayloadError);
  });
});
