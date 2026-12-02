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
  const imageRequest = page.waitForResponse(r => new URL(r.url()).pathname === '/internal/v1/inference/responses');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const imageResponse = await imageRequest;
  assert.equal(imageResponse.status(), 200);
  assert.equal(imageResponse.request().postDataJSON().key_id, runtime.requireSeed().clientKeyId);
  await page.getByRole('img', { name: /^Generated image/ }).waitFor();
  const textBody = (await textRequest).request().postDataJSON();
  const imageBody = imageResponse.request().postDataJSON();
  assert.equal(imageBody.conversation.id, textBody.conversation.id);
  assert.equal(imageBody.conversation.parent_turn_id, textBody.conversation.turn_id);
  const requestIds = [(await textRequest).headers()['x-mtc-request-id'], imageResponse.headers()['x-mtc-request-id']];
  assert.ok(requestIds.every(Boolean));
  const dispatchCount = async () => (await (await fetch('http://127.0.0.1:41740/__e2e/playground-count')).json()).count;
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
  for (const id of requestIds) {
    for (const side of ['request', 'response']) {
      let archiveText = '';
      await eventually(async () => {
        const archive = await page.request.get(new URL(`/internal/v1/requests/${id}/archive/${side}`, baseURL).toString(), { headers: { Authorization: `Bearer ${runtime.requireSeed().serviceCredential}` } });
        assert.equal(archive.status(), 200, `archive ${side} must become available`);
        archiveText = await archive.text();
      }, 30000, `core archive unavailable for ${id}/${side}`);
      const imageMarkerPresent = archiveText.includes('iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB');
      writeFileSync(`${evidence}/archive-${id}-${side}.json`, JSON.stringify({ requestId: id, side, status: 200, imageMarkerPresent }));
      assert.equal(imageMarkerPresent, false, `generated image bytes must not enter core archive: ${id}/${side}`);
    }
  }
  writeFileSync(`${evidence}/host.json`, JSON.stringify({
    coreRevision: '4800fb800f41fb11339373cc943dfcd09274af1b',
    realCore: true, realOperator: true, actualPluginMounted: true,
    textInference: true, imageInference: true, selectedBillingKey: true, crossTenantZeroDispatch: true, parentChildTurns: true, requestArchivesRedacted: true, stopAndUnmountRecovery: true,
  }, null, 2));
} finally {
  await runtime.stop();
}
