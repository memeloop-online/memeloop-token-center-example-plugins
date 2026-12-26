import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { normalizeDeepSwe } from '../dist/server/server/normalizers.js';
import { DEEPSWE_ROWS } from '../dist/server/shared/limits.js';
import { rankedRows } from '../ui/health-intelligence.mjs';

const root = process.argv[2];
const read = async (dir, name) => JSON.parse(await readFile(join(dir, name), 'utf8'));
const live = await read(root, 'guest.json');
const published = await readFile(join(root, 'deepswe.body'), 'utf8');
const board = JSON.parse(published);
const count = board.rows.length;
assert(count > 0 && count === live.deepswe.rows.length);
assert.equal(DEEPSWE_ROWS, 128);

async function runGuest(target, bytes) {
  const dir = join(root, `growth-${target}`);
  await mkdir(dir);
  for (const name of ['codexradar.body', 'aixhan.body', 'codexradar.headers', 'aixhan.headers', 'deepswe.headers']) {
    await copyFile(join(root, name), join(dir, name));
  }
  await writeFile(join(dir, 'deepswe.body'), bytes, { mode: 0o600 });
  execFileSync('target/release/health-host-harness', [dir], { stdio: 'inherit' });
  const result = await read(dir, 'guest.json');
  for (const id of ['codexradar', 'aixhan']) assert.deepEqual(result.feeds[id], live.feeds[id]);
  assert.deepEqual(result.source, live.source);
  assert.deepEqual(result.aixhan, live.aixhan);
  assert.equal(result.feeds.deepswe.responseSha256, createHash('sha256').update(bytes).digest('hex'));
  assert.deepEqual(Object.keys(result.limits).sort(), ['deepswe', 'health-intelligence']);
  for (const limit of Object.values(result.limits)) {
    assert.equal(limit.fuel, 100_000_000);
    assert.equal(limit.bodyBytes, 1_048_576);
    assert.equal(limit.memoryBytes, 32 * 1024 * 1024);
    assert.equal(limit.timeoutMillis, 30_000);
  }
  return result;
}

// Grow only the benchmark in a temporary directory. Preserve every published
// configuration, including its original score, cost basis and effort. Clone
// whole rows (including unconsumed arrays) rather than a compact projection.
async function replay(target) {
  const rows = [...board.rows];
  while (rows.length < target) {
    const original = board.rows[(rows.length - count) % count];
    const suffix = `-synthetic-${rows.length}`;
    rows.push({ ...original, config: original.config + suffix, model: original.model + suffix });
  }
  const input = { ...board, rows };
  // Keep original formatting/number literals. The current artifact ends in
  // the rows array; verify the insertion instead of guessing after a change.
  const end = published.lastIndexOf(']');
  const additions = rows.slice(count).map(row =>
    ',\n    ' + JSON.stringify(row, null, 2).replaceAll('\n', '\n    ')).join('');
  const bytes = Buffer.from(published.slice(0, end) + additions + published.slice(end));
  assert.deepEqual(JSON.parse(bytes), input);
  const { deepswe: swe, limits } = await runGuest(target, bytes);
  for (const field of ['status', 'sourceUpdatedAt', 'fetchedAt', 'error']) {
    assert.equal(swe[field], live.deepswe[field]);
  }
  const expected = normalizeDeepSwe(input);
  assert.equal(swe.rows.length, rows.length);
  assert.deepEqual(swe.rows.map(row => row.key), expected.rows.map(row => row.key));
  const byKey = new Map(swe.rows.map(row => [row.key, row]));
  assert.equal(byKey.size, rows.length);
  for (const row of live.deepswe.rows) assert.deepEqual(byKey.get(row.key), row);
  for (const field of ['passRate', 'passAt4', 'averageCostUsd']) {
    const ranking = records => rankedRows({ id: 'deepswe', rows: records }, field).map(row => row.key);
    assert.deepEqual(ranking(swe.rows), ranking(expected.rows));
  }
  return { target, actualConfigurations: count, syntheticConfigurations: rows.length - count,
    testedConfigurations: swe.rows.length, inputBytes: bytes.length, sourceUpdatedAt: swe.sourceUpdatedAt,
    unchangedPublishedRows: true, rankingsMatch: true, limits,
    remainingFuel: Math.min(...Object.values(limits).map(limit => limit.fuel - limit.totalFuel)) };
}
// A non-object first row exercises the former full-tree retry. Both live
// companions must still refresh when the board is over the row limit.
async function oversizedBoard() {
  const size = 1_048_576;
  const prefix = '{"rows":[null';
  const objects = Math.floor((size - prefix.length - 2) / 3);
  const bytes = Buffer.from((prefix + ',{}'.repeat(objects) + ']}').padEnd(size));
  const { deepswe, deepsweError, limits } = await runGuest('oversized', bytes);
  assert.equal(deepswe, null);
  assert.equal(deepsweError, 'invalid_payload');
  return { objects, inputBytes: bytes.length, error: deepsweError, companionOutputsUnchanged: true, limits };
}

const evidence = { commit: process.env.GITHUB_SHA, liveFeeds: live.feeds, liveLimits: live.limits,
  minimumRemainingFuel: 10_000_000, growth: [] };
for (const target of [80, 96, DEEPSWE_ROWS]) {
  try {
    const result = await replay(target);
    console.log(JSON.stringify(result));
    evidence.growth.push(result);
  } catch (error) {
    console.error(`Growth replay failed at ${target} configurations`, error);
    evidence.growth.push({ target, failed: true });
  }
}
try {
  evidence.oversized = await oversizedBoard();
  console.log(JSON.stringify(evidence.oversized));
} finally {
  await writeFile('health-growth-evidence.json', JSON.stringify(evidence, null, 2) + '\n');
}
assert(evidence.growth.every(item => item.remainingFuel >= evidence.minimumRemainingFuel),
  'Every growth case must pass with at least 10% fuel remaining per endpoint');
