import { maxSourceRows } from '../shared/limits.js';
import type {
  AixHanRow,
  CodexRadarRow,
  DeepSweRow,
} from '../shared/types.js';

export interface NormalizedCodexRadar {
  readonly sourceUpdatedAt: string | null;
  readonly rows: CodexRadarRow[];
}

export interface NormalizedDeepSwe {
  readonly sourceUpdatedAt: string | null;
  readonly rows: DeepSweRow[];
}

export interface NormalizedAixHan {
  readonly sourceUpdatedAt: string | null;
  readonly rows: AixHanRow[];
}

export class InvalidPayloadError extends Error {
  readonly code = 'invalid_payload';

  constructor() {
    super('public source returned an unsupported data shape');
    this.name = 'InvalidPayloadError';
  }
}

const MAX_TEXT = 160;

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function array(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function requiredArray(value: unknown): readonly unknown[] {
  if (!Array.isArray(value)) throw new InvalidPayloadError();
  return value;
}

function text(value: unknown, fallback = ''): string {
  if (typeof value !== 'string') return fallback;
  return value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, MAX_TEXT);
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function nonNegativeInteger(value: unknown): number | null {
  const number = finiteNumber(value);
  return number === null || number < 0 ? null : Math.min(1_000_000_000, Math.floor(number));
}

function fraction(value: unknown): number | null {
  const number = finiteNumber(value);
  if (number === null) return null;
  const normalized = number > 1 ? number / 100 : number;
  return normalized >= 0 && normalized <= 1 ? normalized : null;
}

function isoDate(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 80) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function requiredText(value: unknown): string | null {
  const result = text(value);
  return result === '' ? null : result;
}

export const CODEX_RADAR_PROTOCOL = 'codex-four-weighted-150-v2';
export const CODEX_RADAR_SCHEMA = 'codex-four-task-results/1';
function radarToken(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 80 && /^[A-Za-z0-9._-]+$/.test(value);
}

function radarDate(value: unknown): string | null {
  if (typeof value !== 'string'
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
    || isoDate(value.slice(0, 10))?.slice(0, 10) !== value.slice(0, 10)
    || value.slice(11, 13) > '23') return null;
  const date = isoDate(value);
  return date?.length === 24 ? date : null;
}

export function normalizeCodexRadar(payload: unknown): NormalizedCodexRadar {
  const body = record(payload);
  if (!body || body.schema !== CODEX_RADAR_SCHEMA || body.protocol !== CODEX_RADAR_PROTOCOL
    || body.publication_status !== 'complete' || body.all_graded !== true
    || typeof body.expected !== 'number' || !Number.isSafeInteger(body.expected)
    || body.expected <= 0 || body.graded !== body.expected || !radarToken(body.round_id)) throw new InvalidPayloadError();
  const points = requiredArray(body.rows);
  if (points.length === 0 || points.length > maxSourceRows('codexradar')
    || body.configurations !== points.length) throw new InvalidPayloadError();
  const interval = record(body.author_test_interval);
  const authorStartedAt = radarDate(interval?.started_at);
  const authorCompletedAt = radarDate(interval?.completed_at);
  const scoreSnapshotAt = radarDate(body.score_snapshot_at);
  if (!authorStartedAt || !authorCompletedAt || !scoreSnapshotAt
    || authorStartedAt > authorCompletedAt || authorCompletedAt > scoreSnapshotAt) throw new InvalidPayloadError();
  const rows: CodexRadarRow[] = [];
  const keys = new Set<string>();
  for (const value of points) {
    const point = record(value);
    const model = point?.model;
    const effort = point?.effort;
    const combinedScore = finiteNumber(record(point?.combined)?.score);
    const pelicanScore = finiteNumber(record(point?.pelican)?.score);
    if (!radarToken(model) || !radarToken(effort) || combinedScore === null || combinedScore < 0 || combinedScore > 100
      || pelicanScore === null || pelicanScore < 0 || pelicanScore > 100) throw new InvalidPayloadError();
    const key = JSON.stringify([model, effort]);
    if (keys.has(key)) throw new InvalidPayloadError();
    keys.add(key);
    rows.push({ key, model, effort, combinedScore, pelicanScore, roundId: body.round_id,
      protocol: CODEX_RADAR_PROTOCOL, authorStartedAt, authorCompletedAt, scoreSnapshotAt });
  }
  rows.sort((left, right) => right.combinedScore - left.combinedScore
    || (left.key < right.key ? -1 : left.key > right.key ? 1 : 0));
  return { sourceUpdatedAt: authorCompletedAt, rows };
}

export function normalizeDeepSwe(payload: unknown): NormalizedDeepSwe {
  const body = record(payload);
  if (!body) throw new InvalidPayloadError();
  const rowValues = requiredArray(body.rows);
  // Never publish a pass-rate shortlist as the cost or Pass@4 leaderboard.
  if (rowValues.length > maxSourceRows('deepswe')) throw new InvalidPayloadError();
  const rows: DeepSweRow[] = [];
  for (const value of rowValues) {
    const row = record(value);
    const model = row ? requiredText(row.model) : null;
    const effort = row ? requiredText(row.reasoning_effort) ?? 'unspecified' : null;
    const passRate = row ? fraction(row.pass_rate) : null;
    if (!model || !effort || passRate === null) continue;
    const passAt4 = row ? fraction(row.pass_at_4) : null;
    const cost = row ? finiteNumber(row.mean_cost_usd) : null;
    const outputTokens = row ? finiteNumber(row.mean_output_tokens) : null;
    const agentSteps = row ? finiteNumber(row.mean_agent_steps) : null;
    const harness = row ? requiredText(row.harness) : null;
    const config = row ? requiredText(row.config) : null;
    rows.push({
      key: (config ?? [model, effort, harness].filter(Boolean).join(':')).slice(0, 180),
      model,
      effort,
      harness, config,
      provider: row ? requiredText(row.provider) : null,
      costBasis: row ? requiredText(row.cost_basis) : null,
      passRate,
      passAt4,
      averageCostUsd: cost !== null && cost >= 0 && cost <= 1_000_000 ? cost : null,
      outputTokens: outputTokens !== null && outputTokens >= 0 ? outputTokens : null,
      agentSteps: agentSteps !== null && agentSteps >= 0 ? agentSteps : null,
      samples: row ? nonNegativeInteger(row.n_attempted) : null,
    });
  }
  if (rowValues.length > 0 && rows.length === 0) throw new InvalidPayloadError();
  rows.sort((left, right) => right.passRate - left.passRate
    || (left.key < right.key ? -1 : left.key > right.key ? 1 : 0));
  return {
    sourceUpdatedAt: isoDate(body.generated_at),
    rows,
  };
}

function aixHanStatus(value: unknown): AixHanRow['status'] {
  const status = text(value).toLowerCase();
  if (status === 'operational' || status === 'degraded' || status === 'error') return status;
  return 'unknown';
}

export function normalizeAixHan(payload: unknown): NormalizedAixHan {
  const body = record(payload);
  if (!body) throw new InvalidPayloadError();
  const timelines = requiredArray(body.providerTimelines);
  const rows: AixHanRow[] = [];
  for (const value of timelines) {
    const timeline = record(value);
    if (!timeline) continue;
    const latest = record(timeline.latest);
    const timelineItems = [latest, ...array(timeline.items).map(record)]
      .filter((item): item is Record<string, unknown> => item !== null)
      .sort((left, right) => {
        const leftTime = Date.parse(isoDate(left.checkedAt) ?? '') || 0;
        const rightTime = Date.parse(isoDate(right.checkedAt) ?? '') || 0;
        return rightTime - leftTime;
    });
    const item = timelineItems[0];
    if (!item) continue;
    const name = requiredText(item.name) ?? requiredText(timeline.name);
    const status = requiredText(item.status);
    if (!name || !status) continue;
    const history: Record<string, string | number | null> = {};
    const seen = new Set<string>();
    for (const observation of timelineItems) {
      const at = isoDate(observation.checkedAt);
      if (!at || seen.has(at) || seen.size >= 6) continue;
      const index = seen.size;
      seen.add(at);
      const ms = finiteNumber(observation.latencyMs);
      history[`sample${index}At`] = at;
      history[`sample${index}Status`] = aixHanStatus(observation.status);
      history[`sample${index}LatencyMs`] = ms !== null && ms >= 0 && ms <= 86_400_000 ? ms : null;
    }
    const checkedAt = isoDate(item.checkedAt);
    const latency = finiteNumber(item.latencyMs);
    const pingLatency = finiteNumber(item.pingLatencyMs);
    rows.push({
      key: (requiredText(item.id) ?? name).slice(0, 180),
      name,
      model: requiredText(item.model),
      providerType: requiredText(item.type),
      status: aixHanStatus(status),
      latencyMs: latency !== null && latency >= 0 && latency <= 86_400_000 ? latency : null,
      pingLatencyMs: pingLatency !== null && pingLatency >= 0 && pingLatency <= 86_400_000 ? pingLatency : null,
      checkedAt,
      message: requiredText(item.message),
      ...history,
    });
  }
  if (timelines.length > 0 && rows.length === 0) throw new InvalidPayloadError();
  rows.sort((left, right) => {
    const rank: Record<AixHanRow['status'], number> = { error: 0, degraded: 1, unknown: 2, operational: 3 };
    return rank[left.status] - rank[right.status] || left.key.localeCompare(right.key);
  });
  const newest = rows
    .map((row) => row.checkedAt)
    .filter((value): value is string => value !== null)
    .sort()
    .at(-1) ?? null;
  return { sourceUpdatedAt: newest, rows: rows.slice(0, maxSourceRows('aixhan')) };
}
