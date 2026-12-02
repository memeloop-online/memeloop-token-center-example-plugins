import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { runtime, baseURL } from './support/runtime.js';
const evidence = 'e2e-artifacts/playground-core';
mkdirSync(evidence, { recursive: true });
try {
  await runtime.start();
  const page = await runtime.requireBrowser().newPage();
  await page.addInitScript(() => localStorage.setItem('mtc-locale', 'en'));
  await page.goto(new URL('/operator?view=system-settings', baseURL).toString());
  const form = page.locator('form').filter({ has: page.locator('input[type="password"]') });
  await form.locator('input[type="password"]').fill(runtime.requireSeed().serviceCredential);
  const discovery = page.waitForResponse(r => new URL(r.url()).pathname === '/internal/v1/tenants');
  await form.locator('button[type="submit"]').click();
  assert.equal((await discovery).status(), 200);
  await page.getByText('文本模型', { exact: true }).first().click();
  await page.getByRole('checkbox', { name: 'Generate images', exact: true }).waitFor();
  writeFileSync(`${evidence}/host.json`, JSON.stringify({
    coreRevision: '4800fb800f41fb11339373cc943dfcd09274af1b',
    realCore: true, realOperator: true, actualPluginMounted: true,
    inferenceAcceptance: 'pending',
  }, null, 2));
} finally {
  await runtime.stop();
}
