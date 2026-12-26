import { normalizeCodexRadar, CODEX_RADAR_SCHEMA } from './normalizers.js';
import { CODEX_RADAR_ENDPOINT } from './sources.js';
import type {
  AixHanRow,
  DeepSweRow,
  HealthIntelligenceSnapshot,
  SourceId,
  SourceMeta,
  SourceSnapshot,
} from '../shared/types.js';
import { isSourceId, type SourceRow } from '../shared/types.js';
import { MAX_SOURCES, maxSourceRows, MAX_CLOCK_SKEW_MS } from '../shared/limits.js';
import { scalarRow } from '../shared/rows.js';
import { refreshSourceStatus } from '../shared/freshness.js';

export class SnapshotDecodeError extends Error {
  constructor() {
    super('health intelligence response does not match schema version 1');
    this.name = 'SnapshotDecodeError';
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function text(value: unknown, max = 160): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max
    && !/[\u0000-\u001f\u007f]/u.test(value);
}

function nullableText(value: unknown, max = 160): value is string | null {
  return value === null || text(value, max);
}

function number(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function boundedNumber(value: unknown, min: number, max: number): value is number {
  return number(value) && value >= min && value <= max;
}

function nullableNumber(value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): value is number | null {
  return value === null || boundedNumber(value, min, max);
}

function date(value: unknown): value is string {
  return text(value, 80) && !Number.isNaN(Date.parse(value));
}

function sourceMeta(value: Record<string, unknown>, id: SourceId): value is Record<string, unknown> & SourceMeta {
  return value.id === id
    && text(value.label, 120)
    && publicUrl(value.pageUrl)
    && publicUrl(value.endpoint)
    && (value.status === 'ok' || value.status === 'stale' || value.status === 'error')
    && (date(value.fetchedAt) || (value.fetchedAt === '' && value.status === 'error'
      && text(value.error, 256) && value.sourceUpdatedAt === null
      && Array.isArray(value.rows) && value.rows.length === 0))
    && (value.sourceUpdatedAt === null || date(value.sourceUpdatedAt))
    && boundedNumber(value.maxObservationAgeSeconds, 1, Number.MAX_SAFE_INTEGER)
    && number(value.attempts) && Number.isInteger(value.attempts) && boundedNumber(value.attempts, 0, 12)
    && nullableText(value.error, 256);
}

function publicUrl(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.username === '' && url.password === ''
      && url.search === '' && url.hash === '' && !/[\u0000-\u0020\u007f\\]/u.test(value);
  } catch { return false; }
}

function validRadarRows(rows: SourceRow[], updated: unknown): boolean {
  const first = rows[0];
  if (!first || updated !== first.authorCompletedAt) return false;
  try {
    const { rows: canonical } = normalizeCodexRadar({
      schema: CODEX_RADAR_SCHEMA, protocol: first.protocol, publication_status: 'complete', all_graded: true,
      expected: rows.length, graded: rows.length, configurations: rows.length, round_id: first.roundId,
      author_test_interval: { started_at: first.authorStartedAt, completed_at: first.authorCompletedAt },
      score_snapshot_at: first.scoreSnapshotAt,
      rows: rows.map(row => ({ model: row.model, effort: row.effort,
        combined: { score: row.combinedScore }, pelican: { score: row.pelicanScore } })),
    });
    return rows.every((row, i) => Object.keys(row).length === Object.keys(canonical[i]!).length
      && Object.entries(canonical[i]!).every(([field, value]) => row[field] === value));
  } catch { return false; }
}

function deepSweRow(value: unknown): DeepSweRow | null {
  const row = record(value);
  if (!row || !text(row.key, 180) || !text(row.model) || !text(row.effort)
    || !boundedNumber(row.passRate, 0, 1)
    || !nullableNumber(row.passAt4, 0, 1)
    || !nullableNumber(row.averageCostUsd, 0, 1_000_000)
    || !nullableNumber(row.outputTokens)
    || !nullableNumber(row.agentSteps)
    || (row.samples !== null && (!number(row.samples) || !Number.isInteger(row.samples) || !boundedNumber(row.samples, 0, 1_000_000_000)))) return null;
  return row as unknown as DeepSweRow;
}

function aixHanRow(value: unknown): AixHanRow | null {
  const row = record(value);
  if (!row || !text(row.key, 180) || !text(row.name)
    || !nullableText(row.model) || !nullableText(row.providerType)
    || !['operational', 'degraded', 'error', 'unknown'].includes(String(row.status))
    || !nullableNumber(row.latencyMs, 0, 86_400_000)
    || !nullableNumber(row.pingLatencyMs, 0, 86_400_000)
    || !(row.checkedAt === null || date(row.checkedAt))
    || !nullableText(row.message)) return null;
  return row as unknown as AixHanRow;
}

function frontierPhysicsRow(value: unknown): SourceRow | null {
  const row = scalarRow(value);
  if (!row || Object.keys(row).length !== 7 || !text(row.model, 80) || !text(row.harness, 80)
    || ![row.model, row.harness].every(label => /^[\x20-\x7e]+$/.test(label) && !/[<>]/.test(label) && label.trim() === label)
    || row.key !== JSON.stringify([row.model, row.harness])
    || !boundedNumber(row.passRate, 0, 1) || !boundedNumber(row.confidenceHalfWidth, 0, 1)
    || !boundedNumber(row.scheduledRuns, 1, 99_999) || !Number.isInteger(row.scheduledRuns)
    || !boundedNumber(row.taskCount, 1, row.scheduledRuns) || !Number.isInteger(row.taskCount)) return null;
  return row;
}

const rowDecoders: Record<string, (value: unknown) => SourceRow | null> = {
  deepswe: deepSweRow, aixhan: aixHanRow, frontierphysics: frontierPhysicsRow,
};

function source(value: unknown): SourceSnapshot | null {
  const candidate = record(value);
  if (!candidate || typeof candidate.id !== 'string' || !isSourceId(candidate.id)
    || !sourceMeta(candidate, candidate.id) || !Array.isArray(candidate.rows) || candidate.rows.length > maxSourceRows(candidate.id)) return null;
  const id = candidate.id;
  // Keep other public records from an earlier Pages snapshot. Retire only
  // the incompatible Radar source and never seed the new endpoint with IQ.
  if (id === 'codexradar' && candidate.endpoint === 'https://codexradar.com/api/radar-insights') {
    return { ...candidate, id, endpoint: CODEX_RADAR_ENDPOINT, status: 'error',
      sourceUpdatedAt: null, rows: [], error: 'previous Codex Radar format retired' };
  }

  const decode = Object.hasOwn(rowDecoders, id) ? rowDecoders[id]! : scalarRow;
  const rows = candidate.rows.map((row) => scalarRow(row) && decode(row));
  if (rows.some((row) => row === null)) return null;
  if (id === 'codexradar' && (candidate.endpoint !== CODEX_RADAR_ENDPOINT
    || (candidate.status === 'error' ? rows.length !== 0 || candidate.sourceUpdatedAt !== null
      : !validRadarRows(rows as SourceRow[], candidate.sourceUpdatedAt)))) return null;
  if (id === 'frontierphysics' && candidate.status === 'error'
    && (candidate.sourceUpdatedAt !== null || rows.length !== 0)) return null;
  if (id === 'frontierphysics' && candidate.status !== 'error') {
    if (typeof candidate.sourceUpdatedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T00:00:00\.000Z$/.test(candidate.sourceUpdatedAt)
      || new Date(candidate.sourceUpdatedAt).toISOString() !== candidate.sourceUpdatedAt
      || rows.length === 0 || new Set(rows.map(row => row!.key)).size !== rows.length) return null;
    const first = rows[0]!;
    if (rows.some((row, i) => {
      const previous = rows[i - 1];
      return row!.scheduledRuns !== first.scheduledRuns || row!.taskCount !== first.taskCount
        || (previous && (Number(previous.passRate) < Number(row!.passRate)
          || (previous.passRate === row!.passRate && previous.key > row!.key)));
    })) return null;
  }
  return { ...candidate, id, rows } as unknown as SourceSnapshot;
}

export function decodeSnapshot(value: unknown, now = Date.now()): HealthIntelligenceSnapshot {
  const root = record(value);
  const rawSources = root?.sources;
  if (!root || root.schemaVersion !== 1 || !date(root.generatedAt)
    || Date.parse(root.generatedAt) > now + MAX_CLOCK_SKEW_MS
    || !Array.isArray(rawSources) || rawSources.length > MAX_SOURCES) throw new SnapshotDecodeError();
  const sources = rawSources.map(source);
  if (sources.some((entry) => entry === null)) throw new SnapshotDecodeError();
  if (new Set(sources.map((entry) => entry!.id)).size !== sources.length) throw new SnapshotDecodeError();
  return {
    schemaVersion: 1,
    generatedAt: root.generatedAt,
    sources: sources.map((entry) => refreshSourceStatus(entry!, now)),
  };
}
