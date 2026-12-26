import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { requireFreshRadarSnapshot } from '../dist/server/server/releaseRadar.js';
import { releaseManifest } from './prepare-health-release.mjs';

const json = path => JSON.parse(readFileSync(path));
const template = json('plugin.json');
const observed = Date.parse('2026-12-05T11:44:00Z');
const primary = json('component-snapshot.json');
const frontier = json('component-frontier-snapshot.json');
const partial = structuredClone(primary.sources[0]);
Object.assign(partial, { status: 'error', rows: [], sourceUpdatedAt: null, error: 'public source returned HTTP 502' });
const raw = { ...primary, sources: [partial, ...primary.sources.slice(1), ...frontier.sources] };

test('splits one collection into independently signed fallbacks and preserves a 502', () => {
  const bytes = releaseManifest(template, raw, observed);
  const endpoints = JSON.parse(bytes).contributions.service_data;
  assert.deepEqual(endpoints[0].fallback.sources, [raw.sources[0], raw.sources[2]]);
  assert.deepEqual(endpoints[2].fallback.sources, [raw.sources[1]]);
  assert.deepEqual(endpoints[1].fallback.sources, raw.sources.slice(3));
  assert.equal(endpoints[1].fallback.sources[0].rows.length, 33);
});

test('preserves the complete Codex Radar round for fixed-host browser acceptance', () => {
  // Exercise the real Wasm output at the observed DeepSWE board size, not
  // just the four-row unit fixture, in the disposable browser host.
  const board = json('component-scenarios.json').find(snapshot =>
    snapshot.sources[1]?.id === 'deepswe' && snapshot.sources[1].rows.length === 70)?.sources[1];
  assert(board);
  const full = { ...raw, sources: [primary.sources[0], board, primary.sources[2], ...frontier.sources] };
  requireFreshRadarSnapshot(full, observed);
  const bytes = releaseManifest(template, full, observed);
  const radar = JSON.parse(bytes).contributions.service_data[0].fallback.sources[0];
  assert.deepEqual(radar, primary.sources[0]);
  assert.equal(radar.rows.length, 46);
  assert.deepEqual(JSON.parse(bytes).contributions.service_data[2].fallback.sources[0], board);
  writeFileSync('component-release-manifest.json', bytes);
});

test('blocks publication when the FrontierPhysics leaderboard is empty', () => {
  const missing = structuredClone(raw);
  Object.assign(missing.sources[3], { status: 'error', rows: [], sourceUpdatedAt: null });
  assert.throws(() => releaseManifest(template, missing, observed), /No usable published records for frontierphysics/);
});

test('rejects a nonempty leaderboard without valid models and metrics', () => {
  const invalid = structuredClone(raw);
  invalid.sources[3].rows = [{ key: 'missing-model-and-metric' }];
  assert.throws(() => releaseManifest(template, invalid, observed));
});

test('blocks an oversized endpoint or signed manifest', () => {
  const limited = structuredClone(template);
  limited.contributions.service_data[1].max_body_bytes = 512;
  assert.throws(() => releaseManifest(limited, raw, observed), /exceeds endpoint budget: frontierphysics/);
  const tooLarge = structuredClone(template);
  tooLarge.padding = 'x'.repeat(1_048_576);
  assert.throws(() => releaseManifest(tooLarge, raw, observed), /exceeds installer budget/);
});


test('requires live official Radar results only for signed release preparation', () => {
  assert.throws(() => requireFreshRadarSnapshot(raw, observed), /requires a fresh, completed Codex Radar round/);
  const success = { ...raw, sources: [...primary.sources, ...frontier.sources] };
  for (const patch of [
    { status: 'stale' },
    { fetchedAt: '2026-12-05T11:00:00Z' },
    { attempts: 0 },
    { endpoint: 'https://codexradar.com/api/radar-insights' },
    { error: 'HTTP 502' },
    { rows: [] },
  ]) {
    const candidate = structuredClone(success);
    Object.assign(candidate.sources[0], patch);
    assert.throws(() => requireFreshRadarSnapshot(candidate, observed));
  }
});
