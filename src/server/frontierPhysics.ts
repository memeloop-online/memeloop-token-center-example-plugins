import type { SourceRow } from '../shared/types.js';
import { FRONTIER_ROWS } from '../shared/limits.js';
import { InvalidPayloadError } from './normalizers.js';

export const FRONTIER_PAGE = 'https://www.benchflow.ai/frontierphysics';
export const FRONTIER_ROBOTS = 'https://www.benchflow.ai/robots.txt';
export const FRONTIER_LABEL = '前沿物理题评测';

const BOARD = 'data-chart="board" role="table" aria-label="Leaderboard: ';
const ROW = '<div class="lb-c" role="row"';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December'];

function required<T>(value: T | undefined | null): T {
  if (value == null) throw new InvalidPayloadError();
  return value;
}

function field(text: string, start: string, end: string): string {
  const pos = text.indexOf(start);
  if (pos < 0) throw new InvalidPayloadError();
  const finish = text.indexOf(end, pos + start.length);
  if (finish < 0) throw new InvalidPayloadError();
  return text.slice(pos + start.length, finish);
}

function count(input: string): number {
  if (!/^[1-9][0-9]{0,4}$/.test(input)) throw new InvalidPayloadError();
  return Number(input);
}

function percent(input: string): number {
  if (!/^[0-9]{1,3}(\.[0-9])?$/.test(input) || Number(input) > 100) throw new InvalidPayloadError();
  const [whole, decimal = '0'] = input.split('.');
  return (Number(whole) * 10 + Number(decimal)) / 1000;
}

function label(input: string): string {
  const value = input.replaceAll(/&(amp|quot|#x27|#39);/g, (_, entity: string) =>
    entity === 'amp' ? '&' : entity === 'quot' ? '"' : "'");
  if (!value || value.length > 80 || !/^[\x20-\x7e]+$/.test(value)
    || value.includes('<') || value.includes('>') || value !== value.trim()) throw new InvalidPayloadError();
  return value;
}

/** Consume the visible audited figure, independent of Next internals or SVG geometry. */
export function normalizeFrontierPhysics(payload: unknown): { sourceUpdatedAt: string; rows: SourceRow[] } {
  if (typeof payload !== 'string') throw new InvalidPayloadError();
  const figure = field(payload, BOARD, '</figure>');
  const title = required(/^([0-9]+) configurations, ([0-9]+) runs each, sorted by Overall; pass rates in percent"/.exec(figure));
  const expected = count(required(title[1]));
  const scheduledRuns = count(required(title[2]));
  const taskCount = count(field(figure, 'averaged over the <!-- -->', '<!-- --> tasks'));
  const audit = required(/^([1-9][0-9]?) ([A-Za-z]+) ([0-9]{4})$/.exec(field(figure, 'Audited <!-- -->', '<!-- -->. Overall')));
  const month = MONTHS.indexOf(required(audit[2])) + 1;
  const day = required(audit[1]).padStart(2, '0');
  const sourceUpdatedAt = `${audit[3]}-${String(month).padStart(2, '0')}-${day}T00:00:00.000Z`;
  const parsed = new Date(sourceUpdatedAt);
  if (month === 0 || Number.isNaN(parsed.getTime()) || parsed.toISOString() !== sourceUpdatedAt
    || expected > FRONTIER_ROWS || scheduledRuns < taskCount) throw new InvalidPayloadError();

  const rows = figure.split(ROW).slice(1).map(row => {
    const model = label(field(row, '<span class="nm">', '</span>'));
    const harness = label(field(row, '<span class="sr-only">, <!-- -->', '</span>'));
    const score = field(row, '<span class="lb-v" role="cell">', '</span></span>');
    const cells = required(/^([0-9.]+)<span class="sr-only"> <!-- -->± <!-- -->([0-9.]+)$/.exec(score));
    const passRate = percent(required(cells[1]));
    const confidenceHalfWidth = percent(required(cells[2]));
    const key = JSON.stringify([model, harness]);
    // JSON quotes and escapes are unambiguous; the generic row key budget is 180.
    if (key.length > 180) throw new InvalidPayloadError();
    return { key, model, harness, passRate, confidenceHalfWidth, scheduledRuns, taskCount };
  });
  if (rows.length !== expected || new Set(rows.map(row => row.key)).size !== expected) throw new InvalidPayloadError();
  rows.sort((a, b) => b.passRate - a.passRate || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return { sourceUpdatedAt, rows };
}
