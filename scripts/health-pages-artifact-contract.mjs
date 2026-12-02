import assert from 'node:assert/strict';
import test from 'node:test';
import { artifactIsVisible } from './wait-for-health-pages-artifact.mjs';

// Shape observed in GitHub's workflow run artifacts response.
const expected = { sha: 'f1234de316f2540155259f4753b1885996d039ae', runId: '46901936652', id: '15617186557' };
expected.name = `github-pages-${expected.sha}-${expected.runId}-2`;
const artifact = { id: 15617186557, name: expected.name, expired: false,
  workflow_run: { id: 46901936652, head_sha: expected.sha, head_branch: 'master' } };
const metadata = (...artifacts) => ({ total_count: artifacts.length, artifacts });

test('waits for the current upload to become visible', () => {
  assert.equal(artifactIsVisible(metadata(), expected), false);
  assert.equal(artifactIsVisible(metadata(artifact), expected), true);
});
test('rejects duplicate names, including the observed old shared name collision', () => {
  const legacy = { ...artifact, name: 'github-pages' };
  assert.throws(() => artifactIsVisible(metadata(legacy, { ...legacy, id: 15612414898 }),
    { ...expected, name: legacy.name }), /found 2/);
});
test('requires the current attempt name, upload ID, run, SHA and retention state', () => {
  for (const other of [
    { name: expected.name.replace(/-2$/, '-1') }, { id: 15612414898 }, { expired: true },
    { workflow_run: { ...artifact.workflow_run, id: 1 } },
    { workflow_run: { ...artifact.workflow_run, head_sha: 'other' } },
  ]) assert.throws(() => artifactIsVisible(metadata({ ...artifact, ...other }), expected), /does not match/);
});
