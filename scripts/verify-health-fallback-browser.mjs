import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';

const origin = 'http://127.0.0.1:18080';
const headers = { Authorization: `Bearer ${process.env.MTC_SERVICE_TOKEN}` };
const tenant = 'published-snapshot-ci';
const base = '/internal/v1/plugins/mtc-health-intelligence/data/';
const manifest = JSON.parse(readFileSync('component-release-manifest.json'));
const request = (path, options = {}) => fetch(origin + path, { ...options, headers: { ...headers, ...options.headers } });

const active = await request('/internal/v1/plugin-runtime/publish', {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'published-fallback-ci' },
  body: JSON.stringify({ inventory_id: tenant, expected_revision: 0 }),
});
assert.equal(active.status, 200);
const { revision } = await active.json();
assert.ok(revision > 0);

const response = await request('/internal/v1/tenant-management', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ external_id: tenant }),
});
assert.equal(response.status, 201);

// Control refreshes its serving revision separately from scheduled collection.
await assert.doesNotReject(async () => {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const catalog = await request('/internal/v1/plugins');
    assert.equal(catalog.status, 200, 'read the control plugin catalog');
    if ((await catalog.json()).some(plugin => plugin.id === manifest.id && plugin.version === manifest.version)) return;
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error('published revision did not become visible in the control catalog');
});
for (const endpoint of manifest.contributions.service_data) {
  const result = await request(base + endpoint.id);
  assert.equal(result.status, 200, `read published fallback for ${endpoint.id}`);
  const body = await result.json();
  assert.equal(body.partial, true);
  assert.equal(body.provenance.endpoint_id, endpoint.id);
  assert.equal(body.provenance.source, 'fallback');
  assert.equal(body.provenance.freshness, 'unavailable');
  assert.equal(body.provenance.fetched_at, 0);
  assert.deepEqual(body.data, endpoint.fallback);
}

const browser = await chromium.launch({ args: ['--no-sandbox'] });
try {
  for (const width of [1280, 390, 320]) {
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(token => localStorage.setItem('mtc.operator.service-credential.v1', token), process.env.MTC_SERVICE_TOKEN);
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.goto(origin + '/operator?view=plugin--mtc-health-intelligence--health-intelligence');
    for (const label of ['DeepSWE 工程能力', '前沿物理题评测']) {
      const card = page.locator('section').filter({ has: page.getByRole('heading', { name: label, exact: true }) }).last();
      await card.getByText('发布时快照', { exact: true }).waitFor();
      const swe = label === 'DeepSWE 工程能力';
      await card.getByText(swe ? /榜单生成时间:/ : /来源更新时间:/).waitFor();
      assert.doesNotMatch(await card.innerText(), /1970|采集正常/);
      if (swe) {
        await card.getByText(/最近采集:/).waitFor();
        await card.getByText('前 12 / 共 70 条有效配置', { exact: true }).waitFor();
        const metric = card.getByRole('combobox', { name: `${label} 图表指标` });
        assert.equal(await metric.inputValue(), 'passRate');
        await metric.selectOption('averageCostUsd');
        assert.equal(await metric.inputValue(), 'averageCostUsd');
        await card.locator('canvas').first().waitFor();
        const records = card.getByText('查看全部 70 条配置', { exact: true });
        await records.click();
        await card.getByText('synthetic-69', { exact: true }).first().waitFor();
        assert.equal(await card.locator('article').count(), 70);
        assert(await card.evaluate(el => el.scrollWidth <= el.clientWidth + 1), `DeepSWE overflows at ${width}px`);
        await records.click();
        await card.screenshot({ path: `health-published-snapshot-${width}-deepswe.png` });
      }
    }
    const radar = page.locator('section').filter({
      has: page.getByRole('heading', { name: 'Codex Radar 模型能力', exact: true }),
    }).last();
    const radarSelect = radar.getByRole('combobox', { name: 'Codex Radar 模型能力 图表指标' });
    await radar.getByText('发布时快照', { exact: true }).waitFor();
    await radarSelect.waitFor({ state: 'visible' });
    assert.equal(await radarSelect.inputValue(), 'combinedScore');
    assert.equal(await radarSelect.locator('option:checked').textContent(), '组合任务得分');
    await radar.locator('canvas').first().waitFor();
    if (width === 320) {
      await radarSelect.focus();
      assert.equal(await radarSelect.evaluate(select => document.activeElement === select), true);
      await page.keyboard.press('ArrowDown');
    } else {
      await radarSelect.selectOption('pelicanScore');
    }
    assert.equal(await radarSelect.inputValue(), 'pelicanScore');
    assert.equal(await radarSelect.locator('option:checked').textContent(), '鹈鹕任务得分');
    await radar.getByText('前 12 / 共 46 条有效记录').waitFor();
    await radar.getByText('查看全部 46 条记录', { exact: true }).click();
    const radarRecord = radar.locator('article').filter({ has: page.getByText('gpt-6.2-sol', { exact: true }) })
      .filter({ has: page.getByText('low', { exact: true }) });
    await radarRecord.getByText('69', { exact: true }).waitFor();
    await radarRecord.getByText('80', { exact: true }).waitFor();
    assert.doesNotMatch(await radar.innerText(), /综合 IQ|软件 IQ|视觉 IQ/);
    const bounds = await radar.evaluate(el => ({ scroll: el.scrollWidth, width: el.clientWidth }));
    assert.ok(bounds.scroll <= bounds.width + 1, `Codex Radar overflows at ${width}px: ${JSON.stringify(bounds)}`);
    await radar.getByText('查看全部 46 条记录', { exact: true }).click();
    await radar.screenshot({ path: `health-published-snapshot-${width}-radar.png` });
    const healthCard = page.locator('section').filter({
      has: page.getByRole('heading', { name: 'CDK 模型健康', exact: true }),
    }).last();
    for (const name of ['CDK 模型健康 图表指标', '选择探测提供方']) {
      const select = healthCard.getByRole('combobox', { name, exact: true });
      await select.waitFor();
      const { input, icon, key } = await select.evaluate(element => {
        if (element.localName !== 'select') return {};
        const arrow = element.closest('.fui-Select')?.querySelector('.fui-Select__icon svg');
        return {
          input: element.getBoundingClientRect().toJSON(),
          icon: arrow?.getBoundingClientRect().toJSON(),
          key: element.selectedIndex < element.options.length - 1 ? 'ArrowDown' : 'ArrowUp',
        };
      });
      assert.ok(input && icon?.width > 0 && icon.height > 0, name + ' has a native select and a visible Fluent arrow');
      assert.ok(icon.left >= input.left && icon.right <= input.right &&
        icon.top >= input.top && icon.bottom <= input.bottom, name + ' arrow stays inside the select');

      await select.focus();
      await page.keyboard.press('Shift+Tab');
      assert.equal(await select.evaluate(element => element === document.activeElement), false);
      await page.keyboard.press('Tab');
      assert.equal(await select.evaluate(element => element === document.activeElement), true);
      const before = await select.inputValue();
      await page.keyboard.press(key);
      const after = await select.inputValue();
      assert.notEqual(after, before, name + ' changes with the arrow key');
      console.log(JSON.stringify({ width, name, input, icon, key, before, after }));
    }
    await healthCard.screenshot({ path: 'health-published-snapshot-' + width + '-controls.png' });
    await page.getByText('查看全部 33 条记录', { exact: true }).click();
    await page.getByText('Synthetic model 32', { exact: true }).first().waitFor();
    await page.locator('canvas').first().waitFor();
    await page.screenshot({ path: `health-published-snapshot-${width}.png`, fullPage: true });
    const documentBounds = await page.evaluate(() => ({
      width: document.documentElement.clientWidth,
      scroll: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    }));
    assert.ok(documentBounds.scroll <= documentBounds.width + 1,
      `Document overflows at ${width}px: ${JSON.stringify(documentBounds)}`);
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  await browser.close();
}

console.log(`Worker disabled: revision ${revision} served all three manifest fallbacks; Chromium passed at 1280 px, 390 px, and 320 px.`);
