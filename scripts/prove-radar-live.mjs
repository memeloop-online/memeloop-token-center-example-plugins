import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SnapshotService } from '../dist/server/server/fetcher.js';
import { CODEX_RADAR_ENDPOINT, SOURCE_SPECS } from '../dist/server/server/sources.js';

const LIMIT = 1_048_576;
const INITIAL_PUBLIC_SHA = '0cac8477e2b3387683600e8684d9069d3ff8396829796843e1981973aa6003b9';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const [step, directory] = process.argv.slice(2);
assert(directory);

const feeds = ['codexradar', 'deepswe', 'aixhan'];
async function capture(id) {
  const spec = SOURCE_SPECS[id];
  let responseBytes;
  let responseHeaders;
  const service = new SnapshotService({
    sources: [spec],
    policy: { retries: 0, bodyCapBytes: LIMIT },
    fetch: async (url, init) => {
      const response = await fetch(url, init);
      if (String(url) !== spec.endpoint || !response.ok) return response;
      assert(response.body);
      const reader = response.body.getReader();
      const chunks = [];
      let size = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > LIMIT) {
            await reader.cancel();
            throw new Error(`${id} live response exceeds the unchanged host cap`);
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      responseBytes = Buffer.concat(chunks, size);
      responseHeaders = { 'content-type': response.headers.get('content-type'), date: response.headers.get('date') };
      return new Response(responseBytes, { status: response.status, headers: response.headers });
    },
  });
  const [source] = (await service.read(true)).sources;
  assert(source?.error === null && source.rows.length, `${id}: ${source?.error ?? 'no rows'}`);
  assert(responseBytes?.length && responseBytes.length <= LIMIT);
  assert(Number.isFinite(Date.parse(responseHeaders.date)), 'The live response must carry its HTTP collection date');
  await writeFile(join(directory, `${id}.body`), responseBytes, { mode: 0o600 });
  await writeFile(join(directory, `${id}.headers`), JSON.stringify(responseHeaders));
  await writeFile(join(directory, `${id}.json`), JSON.stringify({
    source, responseSha256: sha256(responseBytes), responseBytes: responseBytes.length,
  }));
}
if (step === 'fetch') {
  await mkdir(directory, { recursive: true });
  await Promise.all(feeds.map(capture));
} else if (step === 'compare') {
  const readJson = async file => JSON.parse(await readFile(join(directory, file), 'utf8'));
  const node = await readJson('codexradar.json');
  const guest = await readJson('guest.json');
  const headers = await readJson('codexradar.headers');
  for (const id of feeds) {
    const expected = await readJson(`${id}.json`);
    const actual = guest.feeds[id];
    assert.equal(actual.responseSha256, expected.responseSha256);
    assert.equal(actual.rows, expected.source.rows.length);
    assert.equal(actual.sourceUpdatedAt, expected.source.sourceUpdatedAt);
    assert.equal(actual.status, expected.source.status);
  }
  assert.equal(guest.responseSha256, node.responseSha256);
  assert.equal(guest.responseBytes, node.responseBytes);
  assert.equal(guest.source.status, 'ok');
  assert.equal(guest.source.endpoint, CODEX_RADAR_ENDPOINT);
  assert.equal(guest.source.fetchedAt, new Date(headers.date).toISOString());
  assert.equal(guest.source.sourceUpdatedAt, node.source.sourceUpdatedAt);
  assert.deepEqual(guest.source.rows, node.source.rows);
  const evidence = {
    commit: process.env.GITHUB_SHA,
    source: CODEX_RADAR_ENDPOINT,
    responseSha256: guest.responseSha256,
    responseBytes: guest.responseBytes,
    matchesInitialPublicReceipt: guest.responseSha256 === INITIAL_PUBLIC_SHA,
    nodeCollectedAt: node.source.fetchedAt,
    guestHttpDate: guest.source.fetchedAt,
    sourceUpdatedAt: guest.source.sourceUpdatedAt,
    roundId: guest.source.rows[0].roundId,
    rows: guest.source.rows.length,
    canonicalRowsSha256: sha256(JSON.stringify(guest.source.rows)),
    nodeGuestRowAndTimeParity: true,
    limits: guest.limits,
    feeds: guest.feeds,
  };
  if (evidence.matchesInitialPublicReceipt) {
    assert.equal(evidence.responseBytes, 158_692);
    assert.equal(evidence.rows, 46);
    assert.equal(evidence.sourceUpdatedAt, '2026-12-05T11:37:57.132Z');
  }
  await writeFile('codexradar-live-evidence.json', JSON.stringify(evidence, null, 2) + '\n');
  console.log(JSON.stringify(evidence));
} else throw new Error('Expected fetch or compare');
