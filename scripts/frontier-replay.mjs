import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { parseRobots } from '../dist/server/server/security.js';
import { FRONTIER_PAGE, FRONTIER_ROBOTS, normalizeFrontierPhysics } from '../dist/server/server/frontierPhysics.js';

const root = process.env.RUNNER_TEMP;
const hash = b => createHash('sha256').update(b).digest('hex');
const marker = 'data-chart="board" role="table" aria-label="Leaderboard: ';
const cap = 1_048_576;
async function fetchOne(dir, key) {
  const page = key === 'page';
  const start = Date.now();
  const response = await fetch(page ? FRONTIER_PAGE : FRONTIER_ROBOTS, {
    method: key === 'head' ? 'HEAD' : 'GET', redirect: 'error', signal: AbortSignal.timeout(30000),
    headers: { accept: page ? 'text/html' : 'text/plain', 'user-agent': 'mtc-health-intelligence/1.5.1 (public-readonly)' },
  });
  const headers = Object.fromEntries(['date', 'content-type','content-length','content-encoding','age','last-modified']
    .filter(k => response.headers.has(k)).map(k => [k,response.headers.get(k)]));
  let size = 0;
  const chunks = [];
  if (response.body) for await (const part of response.body) {
    size += part.length;
    assert(size <= cap, `body exceeds cap: ${size}`);
    chunks.push(part);
  }
  const body = Buffer.concat(chunks);
  const envelope = {status: response.status, headers};
  console.log({ key, ...envelope, bytes: size, elapsedMs: Date.now()-start });
  writeFileSync(join(dir, `${key}.headers`), JSON.stringify(envelope));
  writeFileSync(join(dir, `${key}.body`), body);
  return { ...envelope, body };
}
if (process.argv[2] === 'capture') {
  const sample = process.argv[3];
  const dir = join(root, sample);
  mkdirSync(dir, {recursive:true});
  const start = Date.now();
  const head = await fetchOne(dir, 'head');
  if (![404,410].includes(head.status) && !head.headers['content-type']?.includes('text/html')) {
    assert([200,405,501].includes(head.status));
    const robots = await fetchOne(dir, 'robots');
    if (![404,410].includes(robots.status)) {
      assert.equal(robots.status, 200);
      assert(robots.body.length <= 65536);
      assert(parseRobots(robots.body.toString(), FRONTIER_ROBOTS, '/frontierphysics').allowed);
    }
  }
  const { body, headers, status } = await fetchOne(dir, 'page');
  const startAt = body.indexOf(marker);
  const end = body.indexOf('</figure>', startAt)+9;
  const summary = { sample, status, headers, elapsedMs:Date.now()-start, bytes:body.length, sha256:hash(body),
    startAt, end, boardBytes:end-startAt, boardHash:hash(body.subarray(startAt,end)),
    rowMarkers:body.toString().split('<div class="lb-c" role="row"').length-1 };
  console.log(summary);
  writeFileSync(`frontier-${sample}.json`,JSON.stringify(summary,null,2));
} else {
  const evidence = [];
  for (const sample of ['first','second']) {
    const dir = join(root,sample);
    const path = join(dir,'page.body');
    const real = readFileSync(path);
    const {startAt,end} = JSON.parse(readFileSync(`frontier-${sample}.json`));
    const figure = real.subarray(startAt,end);
    const variants = { real };
    if (startAt >= 0 && end > startAt) {
      variants.figure = figure;
      variants.noSuffix = real.subarray(0,end);
      variants.noPrefix = real.subarray(startAt);
      variants.prefixCap = Buffer.concat([Buffer.alloc(cap-real.length,32),real]);
      variants.suffixCap = Buffer.concat([real,Buffer.alloc(cap-real.length,32)]);
    }
    for (const [variant, bytes] of Object.entries(variants)) {
      writeFileSync(path,bytes);
      let reference;
      try { reference = normalizeFrontierPhysics(bytes.toString()); } catch {}
      for (const build of ['current','legacy']) {
        const result = JSON.parse(execFileSync('target/release/health-host-harness',[dir],
          { env:{ ...process.env,DIAG_WASM:`${build}.wasm` } }));
        const {snapshot,...measurements} = result;
        const source = snapshot?.sources[0];
        let parity = false;
        if (source && reference) {
          try {
            assert.deepEqual(source.rows,reference.rows);
            assert.equal(source.sourceUpdatedAt,reference.sourceUpdatedAt);
            parity = true;
          } catch {}
        }
        const item = { sample,variant,build,bytes:bytes.length, ...measurements, parity,
          referenceRows:reference?.rows.length, rows:source?.rows.length, audit:source?.sourceUpdatedAt, status:source?.status };
        console.log(JSON.stringify(item));
        evidence.push(item);
      }
    }
    writeFileSync(path,real);
  }
  writeFileSync('frontier-results.json',JSON.stringify(evidence,null,2));
  assert(evidence.filter(x=>x.variant==='real' && x.build==='current').every(x=>x.parity && x.total<90_000_000));
}
