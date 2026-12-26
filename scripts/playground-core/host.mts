import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { runtime, baseURL, eventually } from './support/runtime.js';
const evidence = 'e2e-artifacts/playground-core';
mkdirSync(evidence, { recursive: true });
try {
  await runtime.start();
  const page = await runtime.requireBrowser().newPage();
  await page.addInitScript(() => localStorage.setItem('mtc-locale', 'en'));
  page.on('pageerror', error => console.error('Browser exception:', error.message));
  page.on('response', response => { if (response.status() >= 400) console.error('HTTP failure:', response.status(), new URL(response.url()).pathname); });
  await page.goto(new URL('/operator?view=system-settings', baseURL).toString());
  writeFileSync(`${evidence}/document.json`, JSON.stringify({ title: await page.title(), scripts: await page.locator('script[src]').evaluateAll(items => items.map(item => item.getAttribute('src'))) }));
  const form = page.locator('form.operator-credential[aria-busy="false"]');
  await form.locator('input[name="credential"]').fill(runtime.requireSeed().serviceCredential);
  const discovery = page.waitForResponse(r => new URL(r.url()).pathname === '/internal/v1/tenants');
  await form.locator('button[type="submit"]').click();
  assert.equal((await discovery).status(), 200);
  await page.getByText('文本模型', { exact: true }).first().click();
  await page.getByRole('checkbox', { name: 'Generate images', exact: true }).waitFor();
  await page.getByRole('combobox', { name: 'Model', exact: true }).click();
  await page.getByRole('option', { name: /browser-e2e-model.*openai/ }).click();
  await page.locator('#mtp-key').selectOption(runtime.requireSeed().clientKeyId);
  await page.getByRole('checkbox', { name: 'Allow assistant product tools', exact: true }).uncheck();
  await page.getByRole('textbox', { name: 'Type a message', exact: true }).fill('Plain text production host fixture');
  const textRequest = page.waitForResponse(r => new URL(r.url()).pathname === '/internal/v1/inference/chat/completions');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  assert.equal((await textRequest).status(), 200);
  await page.getByRole('button', { name: 'Send', exact: true }).waitFor();
  await page.getByRole('checkbox', { name: 'Generate images', exact: true }).check();
  await page.getByRole('textbox', { name: 'Type a message', exact: true }).fill('Generate a synthetic pixel');
  const dispatchCount = async () => (await (await fetch('http://127.0.0.1:41740/__e2e/playground-count')).json()).count;
  const beforeImage = await dispatchCount();
  const imageRequest = page.waitForResponse(r => new URL(r.url()).pathname === '/internal/v1/inference/responses');
  const imageWire = imageRequest.then(async response => ({ response, bytes: await response.body() }));
  void imageWire.catch(() => {});
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const imageResponse = await imageRequest;
  assert.equal(imageResponse.status(), 200);
  assert.equal(imageResponse.request().postDataJSON().key_id, runtime.requireSeed().clientKeyId);
  const { bytes: clientSse } = await imageWire;
  const generatedImage = page.getByRole('img', { name: /^Generated image/ });
  await generatedImage.waitFor();
  assert.equal(await generatedImage.count(), 1);
  assert.deepEqual(await generatedImage.evaluate(async image => { await (image as HTMLImageElement).decode(); return [(image as HTMLImageElement).naturalWidth, (image as HTMLImageElement).naturalHeight]; }), [1, 1]);
  assert.equal(await dispatchCount(), beforeImage + 1, 'image turn dispatches exactly once');
  const textBody = (await textRequest).request().postDataJSON();
  const imageBody = imageResponse.request().postDataJSON();
  assert.equal(imageBody.conversation.id, textBody.conversation.id);
  assert.equal(imageBody.conversation.parent_turn_id, textBody.conversation.turn_id);
  const requestIds = [(await textRequest).headers()['x-mtc-request-id'], imageResponse.headers()['x-mtc-request-id']];
  assert.ok(requestIds.every(Boolean));
  const before = await dispatchCount();
  const denied = await page.request.post(new URL('/internal/v1/inference/responses?tenant_external_id=default', baseURL).toString(), {
    headers: { Authorization: `Bearer ${runtime.requireSeed().serviceCredential}` },
    data: imageBody,
  });
  writeFileSync(`${evidence}/tenant-denial.json`, JSON.stringify({status: denied.status()}));
  assert.ok([403,404].includes(denied.status()), `foreign tenant inference must be denied: HTTP ${denied.status()}`);
  assert.equal(await dispatchCount(), before);
  for (const action of ['stop', 'unmount']) {
    const count = await dispatchCount();
    await page.getByRole('textbox', { name: 'Type a message', exact: true }).fill('PLAYGROUND_HOLD');
    const firstFrame = page.waitForResponse(r => new URL(r.url()).pathname === '/internal/v1/inference/responses');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    assert.equal((await firstFrame).status(), 200);
    if (action === 'stop') await page.getByRole('button', { name: 'Stop', exact: true }).click();
    else {
      await page.goto(new URL('/operator?view=system-settings', baseURL).toString());
      await page.getByText('文本模型', { exact: true }).first().click();
      await page.getByRole('combobox', { name: 'Model', exact: true }).click();
      await page.getByRole('option', { name: /browser-e2e-model.*openai/ }).click();
      await page.locator('#mtp-key').selectOption(runtime.requireSeed().clientKeyId);
      await page.getByRole('checkbox', { name: 'Allow assistant product tools', exact: true }).uncheck();
      await page.getByRole('checkbox', { name: 'Generate images', exact: true }).check();
    }
    assert.equal(await dispatchCount(), count + 1, 'cancellation must not redispatch');
    await page.getByRole('textbox', { name: 'Type a message', exact: true }).fill('Generate a recovery pixel');
    const recovery = page.waitForResponse(r => new URL(r.url()).pathname === '/internal/v1/inference/responses');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    assert.equal((await recovery).status(), 200);
    await page.getByRole('button', { name: 'Send', exact: true }).waitFor();
    assert.equal(await dispatchCount(), count + 2);
    writeFileSync(`${evidence}/cancellation-${action}.json`, JSON.stringify({firstFrame: true, cancelledWithoutRedispatch: true, recoveryCompleted: true}));
  }
  // Exercise the pinned host navigation bridge, not a test implementation of api.navigate.
  await page.goto(new URL('/operator?view=generations', baseURL).toString());
  await page.getByRole('button', { name: 'Generate images', exact: true }).click();
  const imageToggle = page.getByRole('checkbox', { name: 'Generate images', exact: true });
  await imageToggle.waitFor();
  assert.equal(await imageToggle.isChecked(), true, 'generation entry passes image intent');
  assert.equal(await page.getByRole('checkbox', { name: 'Allow assistant product tools', exact: true }).isChecked(), false);
  await page.getByRole('combobox', { name: 'Model', exact: true }).click();
  await page.getByRole('listbox').getByRole('option', { name: /browser-e2e-model.*openai/ }).click();
  const globalHeaders = { Authorization: `Bearer ${process.env.MTC_E2E_SERVICE_TOKEN}` };
  const createReader = async (tenant: string, scopes: string[]) => {
    const response = await page.request.post(new URL('/internal/v1/service-tokens', baseURL).toString(), { headers: globalHeaders, data: { name: `Isolated archive reader ${tenant} ${scopes.join('-')}`, tenant_external_id: tenant, scopes } });
    writeFileSync(`${evidence}/reader-${tenant}.json`, JSON.stringify({path:'/internal/v1/service-tokens', role:'synthetic-global-bootstrap', tenant, scopes, status:response.status()}));
    assert.equal(response.status(), 201);
    return (await response.json()).token;
  };
  const noScope = await createReader('browser-e2e-tenant', ['keys:read']);
  const foreignReader = await createReader('default', ['requests:read']);
  const failures: string[] = [];
  const outcomes: Array<Record<string, unknown>> = [];
  const verify = async (label: string, run: () => Promise<void>) => {
    try { await run(); outcomes.push({label, outcome:'passed'}); }
    catch (error) { const message = String(error); failures.push(`${label}: ${message}`); outcomes.push({label, outcome:'failed', message}); }
    writeFileSync(`${evidence}/outcomes.json`, JSON.stringify(outcomes, null, 2));
  };
  for (const id of requestIds) {
    const headers = { Authorization: `Bearer ${runtime.requireSeed().serviceCredential}` };
    await verify(`session-and-usage-${id}`, async () => { await eventually(async () => {
      const detailResponse = await page.request.get(new URL(`/internal/v1/requests/${id}`, baseURL).toString(), { headers });
      assert.equal(detailResponse.status(), 200);
      const detail = await detailResponse.json();
      writeFileSync(`${evidence}/request-${id}.json`, JSON.stringify({requestId:id, credentialIdentity:detail.credential_identity, usage:detail.usage, sessionContext:detail.session_context}));
      assert.equal(detail.credential_identity?.key_id, runtime.requireSeed().clientKeyId);
      assert.ok(detail.input_tokens > 0 && detail.output_tokens > 0);
      assert.ok(detail.session_context?.session_id, 'real request must link a session');
      const session = await page.request.get(new URL(`/internal/v1/sessions/${detail.session_context.session_id}?key_id=${runtime.requireSeed().clientKeyId}&tenant_external_id=browser-e2e-tenant`, baseURL).toString(), { headers });
      assert.equal(session.status(), 200);
      assert.ok(!(await session.text()).includes('iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB'));
    }, 30000, `real session and usage unavailable for ${id}`); });
    for (const side of ['request', 'response']) {
      const path = `/internal/v1/requests/${id}/archive/${side}`;
      await verify(`raw-${id}-${side}`, async () => {
      let raw: Buffer = Buffer.alloc(0);
      await eventually(async () => {
        const archive = await page.request.get(new URL(path, baseURL).toString(), { headers });
        assert.equal(archive.status(), 200);
        raw = await archive.body();
      }, 30000, `core raw archive unavailable for ${id}/${side}`);
      if (side === 'request') assert.ok(JSON.parse(raw.toString()).model);
      if (id === requestIds[1] && side === 'response') assert.deepEqual(raw, clientSse, 'authorized raw SSE must equal client wire bytes');
      });
      for (const credential of [noScope, foreignReader]) {
        await verify(`access-${id}-${side}-${credential === noScope ? 'no-scope' : 'foreign'}`, async () => {
        const deniedArchive = await page.request.get(new URL(path, baseURL).toString(), { headers: { Authorization: `Bearer ${credential}` } });
        outcomes.push({path, role: credential === noScope ? 'missing-requests-read' : 'foreign-tenant', status:deniedArchive.status()});
        assert.ok([403,404].includes(deniedArchive.status()), `archive access must be denied: ${deniedArchive.status()}`);
        });
      }
      await verify(`self-access-${id}-${side}`, async () => {
      const deniedSelf = await page.request.get(new URL(`/self/v1/requests/${id}/archive/${side}`, baseURL).toString(), { headers: { Authorization: `Bearer ${runtime.requireSeed().otherClientCredential}` } });
      outcomes.push({path:`/self/v1/requests/${id}/archive/${side}`, role:'other-billing-key', status:deniedSelf.status()});
      assert.ok([403,404].includes(deniedSelf.status()));
      writeFileSync(`${evidence}/archive-${id}-${side}.json`, JSON.stringify({ requestId: id, side, authorizedRaw: true, negativeAccessChecks: true }));
      });
    }
  }
  assert.deepEqual(failures, [], 'all independent required contracts must pass');
  writeFileSync(`${evidence}/host.json`, JSON.stringify({
    coreRevision: '4800fb800f41fb11339373cc943dfcd09274af1b',
    realCore: true, realOperator: true, actualPluginMounted: true, generationEntryContext: true,
    textInference: true, imageInference: true, selectedBillingKey: true, crossTenantZeroDispatch: true, parentChildTurns: true, authorizedRawExact: true, archiveAccessIsolated: true, sessionAndUsageVerified: true, stopAndUnmountRecovery: true,
  }, null, 2));
} finally {
  await runtime.stop();
}
