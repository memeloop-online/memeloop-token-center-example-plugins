import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { runtime, baseURL } from './support/runtime.js';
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
  writeFileSync(`${evidence}/host.json`, JSON.stringify({
    coreRevision: '4800fb800f41fb11339373cc943dfcd09274af1b',
    realCore: true, realOperator: true, actualPluginMounted: true,
    textInference: true, imageInference: true, selectedBillingKey: true, archiveAndCancellationAcceptance: 'pending',
  }, null, 2));
} finally {
  await runtime.stop();
}
