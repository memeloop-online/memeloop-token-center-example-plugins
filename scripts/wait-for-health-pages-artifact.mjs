import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

export function artifactIsVisible({ artifacts, total_count }, expected) {
  if (!Array.isArray(artifacts) || !Number.isSafeInteger(total_count)) {
    throw new Error('Unexpected Actions artifact metadata response');
  }
  if (total_count === 0 && artifacts.length === 0) return false;
  if (total_count !== 1 || artifacts.length !== 1) {
    throw new Error(`Expected one artifact named ${expected.name}; found ${total_count}`);
  }
  const [artifact] = artifacts;
  if (artifact.name !== expected.name || String(artifact.id) !== expected.id || artifact.expired !== false
    || String(artifact.workflow_run?.id) !== expected.runId || artifact.workflow_run?.head_sha !== expected.sha) {
    throw new Error(`Artifact ${expected.name} does not match the upload ID, workflow run, SHA or retention state`);
  }
  return true;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_SHA, GH_TOKEN, PAGES_ARTIFACT, PAGES_ARTIFACT_ID } = process.env;
  if (!/^\d+$/.test(PAGES_ARTIFACT_ID ?? '')) throw new Error('Pages upload did not return an artifact ID');
  const expected = { name: PAGES_ARTIFACT, id: PAGES_ARTIFACT_ID, runId: GITHUB_RUN_ID, sha: GITHUB_SHA };
  const url = new URL(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}/artifacts`);
  url.searchParams.set('name', expected.name);
  const deadline = Date.now() + 60_000;
  let visible = false;
  while (Date.now() < deadline) {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${GH_TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      signal: AbortSignal.timeout(Math.min(5_000, Math.max(1, deadline - Date.now()))),
    });
    if (!response.ok) throw new Error(`Actions artifact metadata request failed with HTTP ${response.status}`);
    visible = artifactIsVisible(await response.json(), expected);
    if (visible) {
      console.log(`Confirmed Pages artifact ${expected.name} (ID ${expected.id})`);
      break;
    }
    await delay(Math.min(2_000, Math.max(0, deadline - Date.now())));
  }
  if (!visible) throw new Error(`Pages artifact ${expected.name} (ID ${expected.id}) was not visible within 60 seconds`);
}
