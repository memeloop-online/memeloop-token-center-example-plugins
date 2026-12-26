import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { MAX_SOURCES, FRONTIER_ROWS, DEEPSWE_ROWS, MAX_CLOCK_SKEW_MS } from '../src/shared/limits.js';

const url = new URL('../ui/health-intelligence.mjs', import.meta.url).href;
const schema = JSON.parse(readFileSync(new URL('../schemas-health-intelligence.json', import.meta.url), 'utf8'));
const manifest = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8'));

describe('signed operator UI module', () => {
  it('keeps host failure-cache freshness and endpoint identity in the presentation contract', async () => {
    const module = await import(url);
    const data = { sources: [{ id: 'radar', status: 'ok', rows: [] }] };
    const provenance = { plugin_id: 'mtc-health-intelligence', endpoint_id: 'health-intelligence', freshness: 'stale' };
    expect(module.runtimeSnapshot({ data, partial: true, provenance }).sources[0].status).toBe('stale');
    expect(data.sources[0]?.status).toBe('ok');
    expect(module.runtimeSnapshot({ data, partial: true, provenance: { ...provenance, freshness: 'unavailable' } }).sources[0].status).toBe('error');
    expect(() => module.runtimeSnapshot({ data, provenance: { ...provenance, plugin_id: 'other' } })).toThrow();
    expect(() => module.runtimeSnapshot({ data, provenance: { ...provenance, endpoint_id: 'other' } })).toThrow();
    expect(module.runtimeSnapshot({ data, partial: false, provenance }).sources[0].status).toBe('stale');
    expect(module.runtimeSnapshot({ data, partial: false, provenance: { ...provenance, freshness: 'unavailable' } }).sources[0].status).toBe('error');
  });
  it('keeps successful sources fresh when another source fails in a partial network result', async () => {
    const module = await import(url);
    const now = Date.now();
    const data = { sources: [{ id: 'deepswe', status: 'ok', rows: [] }, { id: 'aixhan', status: 'error', rows: [] }] };
    const provenance = { plugin_id: 'mtc-health-intelligence', endpoint_id: 'health-intelligence',
      source: 'network', fetched_at: now, freshness: 'fresh' };
    expect(module.runtimeSnapshot({ data, partial: true, provenance }, now)).toBe(data);
    expect(module.runtimeSnapshot({ data, partial: true, provenance: { ...provenance, freshness: undefined } }, now)).toBe(data);
    expect(module.runtimeSnapshot({ data, partial: true, provenance: { ...provenance, freshness: 'stale' } }, now).sources[0].status).toBe('stale');
  });

  it('renders network and cache responses from the pinned host without a freshness field', async () => {
    const module = await import(url);
    const now = Date.parse('2026-09-19T00:00:00Z');
    const data = { schemaVersion: 1, generatedAt: new Date(now).toISOString(), sources: [{
      ...manifest.contributions.service_data[0].fallback.sources[0],
      status: 'ok', fetchedAt: new Date(now).toISOString(), sourceUpdatedAt: null,
      rows: [{ key: 'model:medium', model: 'Model', effort: 'medium', iq: 100 }],
    }] };
    for (const source of ['network', 'cache']) {
      const response = { data, partial: false, provenance: {
        plugin_id: 'mtc-health-intelligence', endpoint_id: 'health-intelligence',
        origin: 'https://memeloop-online.github.io', fetched_at: now - 60_000, source,
      } };
      expect(module.runtimeSnapshot(response, now)).toBe(data);
      expect(module.runtimeSnapshot({ ...response, provenance: { ...response.provenance,
        fetched_at: now - 21 * 60_000 } }, now).sources[0].status).toBe('stale');
      expect(module.runtimeSnapshot({ ...response, provenance: { ...response.provenance,
        freshness: 'stale' } }, now).sources[0].status).toBe('stale');
    }
  });
  it('preserves records and collection time in the pinned host partial stale-cache response', async () => {
    const module = await import(url);
    const now = Date.parse('2026-09-19T00:00:00Z');
    const data = { schemaVersion: 1, generatedAt: new Date(now).toISOString(), sources: [{
      ...manifest.contributions.service_data[0].fallback.sources[0],
      status: 'ok', fetchedAt: new Date(now - 60_000).toISOString(), sourceUpdatedAt: null,
      rows: [{ key: 'model:medium', model: 'Model', effort: 'medium', iq: 100 }],
    }] };
    const response = { data, partial: true, provenance: {
      plugin_id: 'mtc-health-intelligence', endpoint_id: 'health-intelligence',
      origin: 'https://memeloop-online.github.io', fetched_at: now - 60_000, source: 'stale_cache',
    } };
    const result = module.runtimeSnapshot(response, now);
    expect(result.sources[0].status).toBe('stale');
    expect(result.sources[0].rows).toEqual(data.sources[0]?.rows);
    expect(result.sources[0].fetchedAt).toBe(data.sources[0]?.fetchedAt);
    expect(data.sources[0]?.status).toBe('ok');
    expect(module.runtimeSnapshot({ ...response, partial: false }, now).sources[0].status).toBe('stale');
    expect(module.runtimeSnapshot({ ...response, provenance: { ...response.provenance,
      source: 'cache' } }, now).sources[0].status).toBe('stale');
  });
  it('renders the pinned host fallback response using the declared manifest fallback', async () => {
    const module = await import(url);
    const now = Date.parse('2026-09-19T00:00:00Z');
    const response = { data: manifest.contributions.service_data[0].fallback, partial: true, provenance: {
      plugin_id: 'mtc-health-intelligence', endpoint_id: 'health-intelligence',
      origin: 'https://memeloop-online.github.io', fetched_at: now, source: 'fallback',
    } };
    const result = module.runtimeSnapshot(response, now);
    expect(result.generatedAt).toBeNull();
    expect(result.sources.every((source: { fetchedAt: unknown; sourceUpdatedAt: unknown }) => source.fetchedAt === null && source.sourceUpdatedAt === null)).toBe(true);
    expect(response.data.generatedAt).toBe('1970-01-01T00:00:00.000Z');
    expect(result.sources.map((source: { id: string }) => source.id)).toEqual(['codexradar', 'aixhan']);
    expect(result.sources.every((source: { status: string; rows: unknown[] }) => source.status === 'error' && source.rows.length === 0)).toBe(true);
  });
  it('preserves source dates in a published fallback without claiming live freshness', async () => {
    const module = await import(url);
    const data = structuredClone(manifest.contributions.service_data[1].fallback);
    data.generatedAt = '2026-11-24T00:00:00Z';
    Object.assign(data.sources[0], { status: 'stale', rows: [{ key: 'model', passRate: 0.1 }],
      fetchedAt: '2026-11-24T00:00:00Z', sourceUpdatedAt: '2026-11-23T00:00:00Z' });
    const now = Date.parse('2026-12-02T00:00:00Z');
    const result = module.runtimeSnapshot({ data, provenance: {
      plugin_id: 'mtc-health-intelligence', endpoint_id: 'frontierphysics', source: 'fallback',
      fetched_at: 0, freshness: 'unavailable',
    } }, now, 'frontierphysics');
    expect(result.publishedSnapshot).toBe(true);
    expect(result.sources[0]).toEqual(data.sources[0]);
  });

  it('validates the three endpoint envelopes independently', async () => {
    const module = await import(url);
    const fallback = manifest.contributions.service_data[1].fallback;
    const provenance = { plugin_id: 'mtc-health-intelligence', endpoint_id: 'frontierphysics', freshness: 'unavailable' };
    const envelope = { data: fallback, provenance };
    expect(module.runtimeSnapshot(envelope, Date.now(), 'frontierphysics').sources.map((source: { id: string }) => source.id))
      .toEqual(['frontierphysics']);
    expect(() => module.runtimeSnapshot(envelope)).toThrow();
    const swe = { data: manifest.contributions.service_data[2].fallback, provenance: { ...provenance, endpoint_id: 'deepswe' } };
    expect(module.runtimeSnapshot(swe, Date.now(), 'deepswe').sources[0].id).toBe('deepswe');
    expect(() => module.runtimeSnapshot({ ...swe, data: fallback }, Date.now(), 'deepswe')).toThrow();
    expect(() => module.runtimeSnapshot(swe)).toThrow();
  });

  it('activates using host React and Fluent and exposes the manifest component', async () => {
    const module = await import(url);
    const componentPackage = module.activateOperatorUi({
      React: {}, Fluent: { makeStyles: () => () => ({}), tokens: {} },
      defineOperatorUiPackage: (value: unknown) => value,
    });
    expect(componentPackage.pluginId).toBe('mtc-health-intelligence');
    expect(componentPackage.compatiblePluginVersions).toContain('1.1.0');
    expect(componentPackage.compatiblePluginVersions).toContain('1.5.2');
    expect(typeof componentPackage.components['health-intelligence']).toBe('function');
  });

  it.each([
    ['zh-CN', ['正常', '降级', '异常', '未知'], '未知'],
    ['en-US', ['Operational', 'Degraded', 'Error', 'Unknown'], 'Unknown'],
  ])('renders localized model statuses and safe unknown values for %s', async (locale, labels, unknownLabel) => {
    const module = await import(url);
    const statuses = ['operational', 'degraded', 'error', 'unknown',
      'pending', 'ok', '__proto__', 'constructor', '', null, undefined, 42, false, {}];
    const snapshot = { sources: [{
      id: 'aixhan', label: 'CDK 模型健康', status: 'ok',
      fetchedAt: new Date().toISOString(), rows: statuses.map((status) => ({ status })),
    }, {
      id: 'deepswe', label: 'DeepSWE 工程能力', status: 'ok',
      fetchedAt: new Date().toISOString(), rows: [{ model: 'unknown', samples: 7, message: null }],
    }] };
    const tableCell = 'dd';
    const cells: unknown[] = [];
    let stateIndex = 0;
    const componentPackage = module.activateOperatorUi({
      React: {
        createElement: (type: unknown, _props: unknown, ...children: unknown[]) => {
          if (type === tableCell) cells.push(...children);
          return { type, children };
        },
        useEffect: () => {},
        useMemo: (factory: () => unknown) => factory(),
        useState: (initial: unknown) => {
          const value = stateIndex++ === 0 ? { "health-intelligence": { snapshot } }
            : initial === true ? false : typeof initial === 'function' ? initial() : initial;
          return [value, () => {}];
        },
      },
      Fluent: {
        makeStyles: () => () => ({}), mergeClasses: () => '', tokens: {}, TableCell: tableCell,
      },
      defineOperatorUiPackage: (value: unknown) => value,
    });
    componentPackage.components['health-intelligence']({ locale, api: {} });
    expect(cells).toEqual([
      ...labels, ...statuses.slice(4).map(() => unknownLabel),
      'unknown', '7', '—',
    ]);
  });

  it('separates old source publications, expired collection caches and unknown observation dates', async () => {
    const module = await import(url);
    const now = Date.parse('2026-11-04T20:30:00Z');
    const base = { status: 'ok', fetchedAt: new Date(now).toISOString(), sourceUpdatedAt: null, maxObservationAgeSeconds: 2592000 };
    expect(module.freshnessReason(base, now)).toBe('sourceUnknown');
    expect(module.freshnessReason({ ...base, sourceUpdatedAt: '2026-09-22T06:27:15.860Z' }, now)).toBe('sourceOld');
    expect(module.freshnessReason({ ...base, fetchedAt: '2026-11-04T19:00:00Z', sourceUpdatedAt: '2026-09-22T06:27:15.860Z' }, now)).toBe('stale');
    expect(module.freshnessReason({ ...base, sourceUpdatedAt: '2026-11-04T20:29:00Z' }, now)).toBe('ok');
  });

  it.each(['en-US', 'zh-CN'])('marks an older DeepSWE leaderboard without calling it a collection or cache issue for %s', async (locale) => {
    const module = await import(url);
    const badgeType = 'badge';
    const badges: unknown[] = [];
    const now = Date.now();
    const snapshot = { generatedAt: new Date(now).toISOString(), sources: [{
      id: 'deepswe', label: 'DeepSWE', status: 'ok',
      fetchedAt: new Date(now).toISOString(),
      sourceUpdatedAt: new Date(now - 25 * 86_400_000).toISOString(),
      maxObservationAgeSeconds: 14 * 86_400,
      rows: [{ key: 'cfg', model: 'Model', passRate: 0.5 }],
    }] };
    let stateIndex = 0;
    const componentPackage = module.activateOperatorUi({
      React: {
        createElement: (type: unknown, _props: unknown, ...children: unknown[]) => {
          if (type === badgeType) badges.push(...children);
          return { type, children };
        },
        useEffect: () => {},
        useMemo: (factory: () => unknown) => factory(),
        useState: (initial: unknown) => {
          const value = stateIndex++ === 0 ? { 'health-intelligence': { snapshot } }
            : initial === true ? false : typeof initial === 'function' ? initial() : initial;
          return [value, () => {}];
        },
      },
      Fluent: {
        makeStyles: () => () => ({}), mergeClasses: () => '', tokens: {}, Badge: badgeType,
      },
      defineOperatorUiPackage: (value: unknown) => value,
    });
    componentPackage.components['health-intelligence']({ locale, api: {} });
    const expected = locale === 'zh-CN' ? '榜单较早' : 'Older leaderboard';
    expect(badges).toContain(expected);
    expect(badges).not.toContain('Collection failed');
    expect(badges).not.toContain('Cached result');
  });

  it('charts source values in their own units and leaves missing observations as gaps', async () => {
    const module = await import(url);
    const option = module.comparisonOption({ rows: [{ model: '<img>', effort: 'high', passRate: 0.741 }, { model: 'missing', passRate: null }] }, 'passRate', 'Pass rate', { compact: true });
    expect(option.series[0].data).toEqual([74.1]);
    expect(option.tooltip.renderMode).toBe('richText');
    expect(option.xAxis.splitNumber).toBe(2);
    expect(option.xAxis.axisLabel.hideOverlap).toBe(true);
    const cost = module.comparisonOption({ rows: [{ model: 'm', averageCostUsd: 4.429117203539823 }] }, 'averageCostUsd', 'USD');
    expect(cost.series[0].data[0]).toBe(4.429117203539823);
    expect(cost.series[0].label.formatter({ value: 4.429117203539823 })).toBe('4.4291');
    const radar = { id: 'codexradar', endpoint: 'https://codexradar.com/data/codex-four-task-results.json',
      rows: [{ model: 'gpt-6-astra', effort: 'high', protocol: 'codex-four-weighted-150-v2',
        combinedScore: 69, pelicanScore: 100 }] };
    const combined = module.comparisonOption(radar, 'combinedScore', 'Combined task score', { compact: true });
    const pelican = module.comparisonOption(radar, 'pelicanScore', 'Pelican task score', { compact: true });
    expect(combined.series[0].data).toEqual([69]);
    expect(pelican.series[0].data).toEqual([100]);
    expect(combined.xAxis.max).toBe(100);
    expect(pelican.xAxis.max).toBe(100);
    expect(combined.yAxis.axisLabel.formatter('', 0)).toBe('gpt-6-astra\nhigh');
    expect(module.rankedRows({ ...radar, endpoint: 'https://codexradar.com/api/radar-insights' }, 'combinedScore')).toEqual([]);
    const latency = module.comparisonOption({ rows: [] }, 'latencyMs', 'ms');
    expect(latency.xAxis.axisLabel.formatter(2000)).toBe('2k');
    const history = module.historyOption({ sample0At: '2026-11-04T20:29:00Z', sample0LatencyMs: null,
      sample1At: '2026-11-04T20:24:00Z', sample1LatencyMs: 1234 }, 'Response start');
    expect(history.series[0].data).toEqual([[Date.parse('2026-11-04T20:24:00Z'), 1234], [Date.parse('2026-11-04T20:29:00Z'), null]]);
    expect(history.series[0].connectNulls).toBe(false);
  });

  it('ranks the selected metric before showing the first twelve configurations', async () => {
    const module = await import(url);
    const rows = Array.from({ length: 33 }, (_, index) => ({ key: String(index), passRate: index / 100 }));
    const source = { id: 'frontierphysics', rows };
    const option = module.comparisonOption(source, 'passRate', 'Audited pass rate');
    expect(module.rankedRows(source, 'passRate')).toHaveLength(33);
    expect(option.series[0].data).toHaveLength(12);
    expect(option.series[0].data[0]).toBe(32);
    expect(option.xAxis.min).toBe(0);
    expect(option.xAxis.max).toBe(100);
    expect(module.comparisonOption(source, 'unsupportedMetric', 'Unknown')).toBeNull();
  });

  it('ranks every returned DeepSWE configuration by the selected metric before charting the first twelve', async () => {
    const module = await import(url);
    const rows = Array.from({ length: 70 }, (_, index) => ({
      key: `cfg-${index}`, model: `Model ${index}`, harness: 'mini-swe-agent', config: `cfg-${index}`,
      passRate: index / 100, passAt4: Math.min(1, (index + 1) / 70),
      averageCostUsd: index === 69 ? 0.5 : index + 1,
    }));
    const source = { id: 'deepswe', rows };
    expect(module.rankedRows(source, 'passRate')).toHaveLength(70);
    const ranked = module.rankedRows(source, 'averageCostUsd');
    expect(ranked).toHaveLength(70);
    expect(ranked[0].key).toBe('cfg-69');
    const option = module.comparisonOption(source, 'averageCostUsd', 'Avg cost (USD)');
    expect(option.series[0].data).toHaveLength(12);
    expect(option.series[0].data[0]).toBe(0.5);
    expect(option.yAxis.data[0]).toContain('Model 69');
    const passRate = module.comparisonOption(source, 'passRate', 'Pass rate');
    expect(passRate.series[0].data).toHaveLength(12);
    expect(passRate.series[0].data[0]).toBeCloseTo(69);
  });

  it('wraps complete source labels and formats tooltip values without changing chart data', async () => {
    const module = await import(url);
    const row = { model: 'a-model-with-a-long-complete-name', effort: 'xhigh',
      harness: 'mini-swe-agent', config: 'long-configuration-without-spaces', passRate: 0.7411504424778761 };
    const chart = module.comparisonOption({ rows: [row] }, 'passRate', 'Pass rate', { compact: true });
    const tooltip = chart.tooltip.formatter([{ dataIndex: 0, value: chart.series[0].data[0] }]);
    expect(tooltip.replaceAll('\n', '')).toContain(row.model);
    expect(tooltip.replaceAll('\n', '')).toContain(row.config);
    expect(tooltip).toContain('74.12%');
    expect(tooltip.split('\n').every((line: string) => Array.from(line).length <= 18)).toBe(true);
    expect(module.metricTooltip('ms').formatter({ seriesName: 'Latency', value: 0 })).toContain('0 ms');
    expect(module.metricTooltip('USD').formatter({ value: 0.0007 })).toContain('0.0007 USD');
    const history = module.metricTooltip('ms', (item: { seriesName: string }) => item.seriesName, true).formatter([
      { seriesName: 'first', value: [0, 1234.6] }, { seriesName: 'missing', value: [0, null] },
    ]);
    expect(history).toContain('1,235 ms');
    expect(history).toContain('missing');
    expect(history).toContain('—');
    expect(history.replaceAll('\n', '')).toContain('1970-01-01T00:00:00.000Z');
    const literal = module.metricTooltip('IQ').formatter({ seriesName: '{style|text}', value: 100 });
    expect(literal).not.toMatch(/\{([a-zA-Z0-9_]+)\|([^}]*)\}/g);
    expect(literal.replaceAll('\u200b', '')).toContain('{style|text}');
  });

  it('accepts source HTTPS links and rejects executable or credential-bearing URLs', async () => {
    const module = await import(url);
    const pattern = new RegExp(schema.$defs.source.properties.pageUrl.pattern);
    for (const value of ['https://codexradar.com/', 'https://cdk.aixhan.com/model-health']) {
      expect(module.safeSourceHref(value)).toBe(value);
      expect(pattern.test(value)).toBe(true);
    }
    for (const value of [
      'javascript:alert(1)', 'data:text/html,test', '//host.test/path', 'http://host.test/',
      'https://user:secret@host.test/', 'https://host.test/?tracking=yes', 'https://host.test/#fragment',
      'https://host.test/\\evil', 'https://host.test/\npath',
    ]) {
      expect(module.safeSourceHref(value)).toBeNull();
      expect(pattern.test(value)).toBe(false);
    }
  });

  it('shares source, row, and clock-skew limits with the collector contract', async () => {
    const module = await import(url);
    expect(module.MAX_SOURCES).toBe(MAX_SOURCES);
    expect(schema.properties.sources.maxItems).toBe(MAX_SOURCES);
    expect(module.MAX_ROWS).toBe(DEEPSWE_ROWS);
    expect(module.MAX_CLOCK_SKEW_MS).toBe(MAX_CLOCK_SKEW_MS);
    expect(module.snapshotSources({ sources: Array(MAX_SOURCES).fill({}) })).toHaveLength(MAX_SOURCES);
    expect(() => module.snapshotSources({ sources: Array(MAX_SOURCES + 1).fill({}) })).toThrow();
    const radarRows = Array.from({ length: DEEPSWE_ROWS }, (_, index) => ({
      key: String(index), protocol: 'codex-four-weighted-150-v2', combinedScore: index % 101,
    }));
    const radar = { id: 'codexradar', endpoint: 'https://codexradar.com/data/codex-four-task-results.json', rows: radarRows };
    expect(module.rankedRows(radar, 'combinedScore')).toHaveLength(FRONTIER_ROWS);
    expect(module.rankedRows({ id: 'frontierphysics', rows: Array.from({ length: DEEPSWE_ROWS },
      (_, index) => ({ key: String(index), passRate: (index % 100) / 100 })) }, 'passRate')).toHaveLength(FRONTIER_ROWS);
    expect(module.rankedRows({ id: 'aixhan', rows: Array.from({ length: 30 },
      (_, index) => ({ key: String(index), latencyMs: index + 1 })) }, 'latencyMs')).toHaveLength(24);
    const now = Date.parse('2026-09-19T00:00:00Z');
    expect(module.isRuntimeStale({ fetchedAt: new Date(now + MAX_CLOCK_SKEW_MS + 1).toISOString(),
      sourceUpdatedAt: null, maxObservationAgeSeconds: 60 }, now)).toBe(true);
    expect(module.isRuntimeStale({ fetchedAt: new Date(now).toISOString(),
      sourceUpdatedAt: new Date(now + MAX_CLOCK_SKEW_MS + 1).toISOString(), maxObservationAgeSeconds: 60 }, now)).toBe(true);
  });
});
