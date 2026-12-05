import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { SnapshotService } from './fetcher.js';
import { requireFreshRadarSnapshot } from './releaseRadar.js';
import { fetchPublishedSnapshot } from './publishedSnapshot.js';

const [outputArgument, mode] = process.argv.slice(2);
const output = resolve(outputArgument ?? 'site/api/health-intelligence.json');
if (mode !== undefined && mode !== '--signed-release') throw new Error('Unknown snapshot mode');

async function previousSnapshot() {
  try {
    return await fetchPublishedSnapshot();
  } catch {
    return undefined;
  }
}

const previous = await previousSnapshot();
if (previous && mode === '--signed-release') {
  // Refresh Radar from the network; retain fallback for the other sources.
  previous.sources = previous.sources.filter(source => source.id !== 'codexradar');
}
const snapshot = await new SnapshotService(previous ? { initialSnapshot: previous } : {}).read(true);

if (mode === '--signed-release') requireFreshRadarSnapshot(snapshot);

await mkdir(dirname(output), { recursive: true });
await writeFile(output, `${JSON.stringify(snapshot, null, 2)}\n`, { encoding: 'utf8', mode: 0o644 });
await writeFile(resolve(dirname(output), '..', '.nojekyll'), '', { encoding: 'utf8', mode: 0o644 });
process.stdout.write(`wrote ${snapshot.sources.length} sources to ${output}\n`);
