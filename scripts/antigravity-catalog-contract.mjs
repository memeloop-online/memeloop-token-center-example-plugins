// Offline consumer contract only. No network, credentials or production signing.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
const root = process.env.MTC_CATALOG_PACKAGE
  ? pathToFileURL(`${process.env.MTC_CATALOG_PACKAGE.replace(/\/$/, '')}/`)
  : new URL('../plugin-sources/google-antigravity/', import.meta.url);
const bytes = readFileSync(new URL('catalog-wire.json', root));
const declaration = JSON.parse(bytes);
const manifest = JSON.parse(readFileSync(new URL('plugin.json', root)));
assert.equal(manifest.contributions.providers[0].config_schema.$defs['catalog-wire-asset'].const,
  `sha256:${createHash('sha256').update(bytes).digest('hex')}`);
// An exact allowlisted shape prevents undeclared network/credential extensions.
assert.deepEqual(declaration, {
  format_version: 1, provider: 'google-antigravity', operation: 'read_only_model_catalog',
  request: { method: 'POST', path: '/v1internal:fetchAvailableModels',
    origin: 'host_validated_account_base_url', authentication: 'host_account',
    body: { project: { $host_account: 'project_id' } } },
  response: { max_bytes: 1048576, object_pointer: '/models', max_entries_before_filter: 4096,
    ids: 'object_keys', nonempty: true, max_id_utf8_bytes: 200,
    contains_case_sensitive: 'image', protocol: 'generation' }
});
function project(bytes) {
  assert.ok(bytes.length <= declaration.response.max_bytes);
  const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  assert.ok(body && typeof body.models === 'object' && body.models !== null && !Array.isArray(body.models));
  const ids = Object.keys(body.models);
  assert.ok(ids.length <= declaration.response.max_entries_before_filter);
  return ids.filter(id => id.length && Buffer.byteLength(id) <= 200 && id.includes('image'))
    .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))).map(id => ({ id, protocol: 'generation' }));
}
const encode = value => Buffer.from(JSON.stringify(value));
assert.deepEqual(project(encode({ models: { 'gemini-image': {}, 'IMAGE': {}, text: {}, 'image😀': null } })),
  [{ id: 'gemini-image', protocol: 'generation' }, { id: 'image😀', protocol: 'generation' }]);
for (const value of [null, {}, { models: null }, { models: [] }, { models: 'image' }])
  assert.throws(() => project(encode(value)));
assert.throws(() => project(Buffer.from('{')));
assert.throws(() => project(Buffer.from([0xff])));
assert.throws(() => project(encode({ models: Object.fromEntries(Array.from({ length: 4097 }, (_, i) => [`text${i}`, {}])) })));
assert.equal(project(encode({ models: Object.fromEntries(Array.from({ length: 4096 }, (_, i) => [`text${i}`, {}])) })).length, 0);
assert.equal(project(encode({ models: { ['image' + 'a'.repeat(195)]: {}, ['image' + 'a'.repeat(196)]: {}, ['image' + '😀'.repeat(49)]: {} } })).length, 1);
const prefix = '{"models":{"image":{}},"padding":"';
const suffix = '"}';
const exact = Buffer.from(prefix + 'x'.repeat(1048576 - prefix.length - suffix.length) + suffix);
assert.equal(project(exact).length, 1);
assert.throws(() => project(Buffer.concat([exact, Buffer.from(' ')])));
assert.deepEqual(project(encode({ models: { 'image𐀀': {}, 'image\uE000': {} } })).map(x => x.id), ['image\uE000', 'image𐀀']);
assert.equal(manifest.version, '0.3.0');
// Approval identity contains both version and schema; a 0.2 grant is distinct.
const oldManifest = structuredClone(manifest);
oldManifest.version = '0.2.0';
delete oldManifest.contributions.providers[0].config_schema.$defs['catalog-wire-asset'];
assert.notEqual(JSON.stringify(oldManifest), JSON.stringify(manifest));
console.log('Catalog declaration digest, exact bounds and malformed offline fixtures passed');
