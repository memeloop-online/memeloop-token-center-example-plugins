import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { SnapshotService } from '../dist/server/server/fetcher.js';
import { decodeSnapshot, SnapshotDecodeError } from '../dist/server/server/decodeSnapshot.js';
const actual = { sources: ['component-snapshot.json', 'component-frontier-snapshot.json'].flatMap(path => JSON.parse(readFileSync(path,'utf8')).sources) };
const fixtureFetch = async (url) => {
  const source = JSON.parse(readFileSync('component/sources.json','utf8')).sources.find(s => s.endpoint === String(url) || s.robotsUrl === String(url));
  assert(source);
  const robots = String(url).endsWith('robots.txt');
  const html = source.source === 'frontierphysics';
  return new Response(robots ? 'User-agent: *\nAllow: /\n' : readFileSync('test/fixtures/'+source.source+(html?'.html':'.json'),'utf8'),
    { headers: { 'content-type': robots ? 'text/plain' : html ? 'text/html' : 'application/json' } });
};
const reference = await new SnapshotService({fetch:fixtureFetch,now:()=>new Date('2026-12-05T11:42:00Z')}).read();
assert.equal(actual.sources.length,reference.sources.length);
for(let i=0;i<actual.sources.length;i++) {
  assert.equal(actual.sources[i].id,reference.sources[i].id);
  assert.deepEqual(actual.sources[i].rows,reference.sources[i].rows);
  assert.equal(actual.sources[i].sourceUpdatedAt,reference.sources[i].sourceUpdatedAt);
  assert.equal(actual.sources[i].fetchedAt,reference.sources[i].fetchedAt);
}
const scenarios = JSON.parse(readFileSync('component-scenarios.json', 'utf8'));
const partial = scenarios.filter(snapshot => snapshot.sources[1]?.id === 'deepswe'
  && snapshot.sources[1].error === 'invalid_payload');
assert(partial.length >= 2, 'expected malformed and oversized DeepSWE cases');
for (const snapshot of partial) {
  const now = Date.parse(snapshot.generatedAt);
  assert.deepEqual(decodeSnapshot(snapshot, now), snapshot);
  const failed = snapshot.sources[1];
  assert.equal(failed.fetchedAt, '');
  for (const patch of [{ status: 'ok' }, { sourceUpdatedAt: snapshot.generatedAt }, { rows: actual.sources[1].rows }]) {
    const invalid = { ...snapshot, sources: [{ ...failed, ...patch }] };
    assert.throws(() => decodeSnapshot(invalid, now), SnapshotDecodeError);
  }
}
const bytes=readFileSync('plugin.wasm');
assert.equal(bytes.subarray(0,8).toString('hex'),'0061736d0d000100');
writeFileSync('component-build.json',JSON.stringify({sha:process.env.GITHUB_SHA,wasm_sha256:'sha256:'+createHash('sha256').update(bytes).digest('hex'),size:bytes.length,host_revision:'48231e8409528d10072d2ca695ea4a2657dc17c7',actual_wasmtime:true,source_fixture_parity:true,bounds:JSON.parse(readFileSync('component-bounds.json','utf8'))},null,2)+'\n');
