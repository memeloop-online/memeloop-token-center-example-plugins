import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
const read = directory => JSON.parse(readFileSync(`dist/${directory}/package-evidence.json`, 'utf8'));
const baseline = read('playground-unminified');
const candidate = read('playground');
assert.equal(baseline.minified, false);
assert.equal(candidate.minified, true);
for (const key of ['dependency_lock_sha256', 'source_revision', 'memeloop_revision', 'bundler', 'host_bindings']) assert.deepEqual(candidate[key], baseline[key], `${key} must use identical inputs`);
const licenses = evidence => evidence.bundled_package_licenses.map(({ bytes_in_module, ...license }) => license);
assert.deepEqual(licenses(candidate), licenses(baseline), 'license identities and notice files must be unchanged');
assert.ok(candidate.module_bytes < baseline.module_bytes, 'minification must reduce shipped module bytes');
const result = {
  baseline: { bytes: baseline.module_bytes, gzip_bytes: baseline.module_gzip_bytes, sha256: baseline.module_sha256 },
  candidate: { bytes: candidate.module_bytes, gzip_bytes: candidate.module_gzip_bytes, sha256: candidate.module_sha256 },
  reduction_bytes: baseline.module_bytes - candidate.module_bytes,
  reduction_percent: 100 * (baseline.module_bytes - candidate.module_bytes) / baseline.module_bytes,
  dependency_lock_sha256: candidate.dependency_lock_sha256,
  source_revision: candidate.source_revision,
};
writeFileSync('dist/playground/minification-comparison.json', JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 2));
