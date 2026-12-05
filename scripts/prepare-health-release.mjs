import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { requireFreshRadarSnapshot } from '../dist/server/server/releaseRadar.js';
import { decodeSnapshot } from '../dist/server/server/decodeSnapshot.js';

const LIMIT = 1_048_576;

export function releaseManifest(template, raw, now = Date.now(), manifestLimit = LIMIT) {
  // Use the decoder for contract validation, without recalculating the
  // collection status written by the release collector.
  decodeSnapshot(raw, now);
  const manifest = structuredClone(template);
  const endpoints = manifest.contributions.service_data;
  const sourceById = new Map(raw.sources.map(source => [source.id, source]));
  const expected = new Set(endpoints.flatMap(endpoint => endpoint.component_adapter.config.sources.map(source => source.source)));
  if (expected.size !== raw.sources.length) throw new Error('Snapshot source coverage does not match the package');
  const time = value => Number.isFinite(Date.parse(value)) && Date.parse(value) > 0 && Date.parse(value) <= now + 300_000;
  if (!time(raw.generatedAt)) throw new Error('Snapshot collection time is invalid');
  for (const endpoint of endpoints) {
    const specs = endpoint.component_adapter.config.sources;
    const sources = specs.map(spec => {
      const value = sourceById.get(spec.source);
      if (!value || value.label !== spec.label || value.endpoint !== spec.endpoint || value.pageUrl !== spec.pageUrl
        || value.maxObservationAgeSeconds !== spec.maxObservationAgeSeconds || !time(value.fetchedAt)) {
        throw new Error(`Unexpected snapshot source: ${spec.source}`);
      }
      return value;
    });
    // An explicit failure can coexist with usable sources. A source claiming
    // success without records is different from a recorded collection error.
    if (sources.some(source => source.status !== 'error' && source.rows.length === 0)
      || !sources.some(source => source.status !== 'error' && source.rows.length > 0)
      || (endpoint.id === 'frontierphysics' && !time(sources[0].sourceUpdatedAt))) {
      throw new Error(`No usable published records for ${endpoint.id}`);
    }
    endpoint.fallback = { schemaVersion: 1, generatedAt: raw.generatedAt, sources };
    if (Buffer.byteLength(JSON.stringify(endpoint.fallback)) > Math.min(LIMIT, endpoint.max_body_bytes)) {
      throw new Error(`Published fallback exceeds endpoint budget: ${endpoint.id}`);
    }
  }
  const output = JSON.stringify(manifest) + '\n';
  if (Buffer.byteLength(output) > manifestLimit) throw new Error('Published manifest exceeds installer budget');
  return output;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [template, snapshot, output] = process.argv.slice(2);
  if (!template || !snapshot || !output) throw new Error('Usage: prepare-health-release MANIFEST SNAPSHOT OUTPUT');
  const snapshotValue = JSON.parse(await readFile(snapshot));
  requireFreshRadarSnapshot(snapshotValue);
  await writeFile(output, releaseManifest(JSON.parse(await readFile(template)), snapshotValue));
}
