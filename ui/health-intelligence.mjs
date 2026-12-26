const PLUGIN_ID = 'mtc-health-intelligence';
const RADAR_ENDPOINT = 'https://codexradar.com/data/codex-four-task-results.json';
const RADAR_PROTOCOL = 'codex-four-weighted-150-v2';
const PLUGIN_VERSIONS = ['1.1.0', '1.2.0', '1.2.1', '1.3.0', '1.3.1', '1.3.2', '1.4.0', '1.4.1', '1.4.2', '1.4.3', '1.5.0', '1.5.1', '1.5.2'];
const COMPONENT_ID = 'health-intelligence';
const ENDPOINT_ID = 'health-intelligence';
const DEEPSWE_ENDPOINT = 'deepswe';
const FRONTIER_ENDPOINT = 'frontierphysics';
const TICK_INTERVAL_MS = 30 * 1000;
const STALE_FETCH_AGE_MS = 20 * 60 * 1000;
export const MAX_SOURCES = 64;
export const MAX_ROWS = 128;
const STANDARD_MAX_ROWS = 64;
const DEFAULT_SOURCE_ROWS = 24;
export const MAX_CLOCK_SKEW_MS = 5 * 60_000;

export function safeSourceHref(value) {
  if (typeof value !== 'string' || /[\u0000-\u0020\u007f\\]/u.test(value)) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.username === '' && url.password === ''
      && url.search === '' && url.hash === '' ? url.href : null;
  } catch { return null; }
}

export function snapshotSources(value) {
  if (!value || !Array.isArray(value.sources) || value.sources.length > MAX_SOURCES) {
    throw new Error('Health data needs a valid source list');
  }
  return value.sources;
}

export function runtimeSnapshot(response, now = Date.now(), endpointId = ENDPOINT_ID) {
  const provenance = response && response.provenance;
  if (!provenance || provenance.plugin_id !== PLUGIN_ID || provenance.endpoint_id !== endpointId) {
    throw new Error('Health data could not be verified');
  }
  let freshness = provenance.freshness;
  if (freshness === undefined) {
    const fetched = provenance.fetched_at;
    freshness = provenance.source === 'fallback' ? 'unavailable'
      : (response.partial && !response.data?.sources?.some(source => source.status === 'error')) || provenance.source === 'stale_cache'
        || !Number.isFinite(fetched) || fetched > now + MAX_CLOCK_SKEW_MS
        || now - fetched > STALE_FETCH_AGE_MS ? 'stale' : 'fresh';
  }
  if (!['fresh', 'stale', 'unavailable'].includes(freshness)) {
    throw new Error('Health data could not be verified');
  }
  const data = response.data;
  const sources = snapshotSources(data);
  if ([FRONTIER_ENDPOINT, DEEPSWE_ENDPOINT].includes(endpointId) && (sources.length !== 1 || sources[0]?.id !== endpointId)) {
    throw new Error('Health data could not be verified');
  }
  const isPublished = freshness === 'unavailable' && provenance.source === 'fallback'
    && Number.isFinite(Date.parse(data.generatedAt)) && Date.parse(data.generatedAt) > 0
    && Date.parse(data.generatedAt) <= now + MAX_CLOCK_SKEW_MS
    && sources.some(source => source.status !== 'error' && source.rows?.length > 0);
  if (isPublished) return { ...data, publishedSnapshot: true };
  if (freshness === 'fresh') return data;
  return { ...data, collectionStale: true, ...(freshness === 'unavailable' ? { generatedAt: null } : {}), sources: sources.map((source) => ({ ...source,
    ...(freshness === 'unavailable' ? { fetchedAt: null, sourceUpdatedAt: null } : {}),
    status: source.status === 'error' || freshness === 'unavailable' ? 'error' : 'stale',
  })) };
}

const STRINGS = {
  title: { en: 'Model health & intelligence', zh: '模型健康与能力' },
  refresh: { en: 'Refresh', zh: '刷新' },
  refreshing: { en: 'Refreshing…', zh: '刷新中…' },
  loading: { en: 'Loading health data…', zh: '正在加载健康数据…' },
  loadFailed: { en: 'Health data failed to load', zh: '健康数据加载失败' },
  tryAgain: { en: 'Try again', zh: '重试' },
  published: { en: 'Published snapshot', zh: '发布时快照' },
  openPage: { en: 'Open source page', zh: '打开来源页面' },
  fetchedAt: { en: 'Fetched', zh: '最近采集' },
  sourceUpdatedAt: { en: 'Source updated', zh: '来源更新时间' },
  leaderboardUpdatedAt: { en: 'Leaderboard generated', zh: '榜单生成时间' },
  emptyRows: { en: 'No source records available', zh: '暂无来源记录' },
  records: { en: 'records', zh: '记录' },
  configurations: { en: 'configurations', zh: '配置' },
  emptySources: { en: 'Awaiting source data', zh: '等待来源数据' },
  updated: { en: 'Updated', zh: '更新于' },
  unavailable: { en: 'Collection failed. The system will retry automatically.', zh: '本次采集失败，系统将自动重试。' },
  refreshHelp: { en: 'Refresh reloads collected results; each source publishes on its own schedule. Public benchmarks and third-party probes provide reference data.', zh: '刷新读取最近采集结果；来源按各自周期发布。公开评测与第三方探测用于辅助比较。' },
  retryHelp: { en: 'Please retry. If the issue persists, check the plugin service status.', zh: '请重试；若问题持续，请检查插件服务状态。' },
  ok: { en: 'Collected', zh: '采集正常' },
  stale: { en: 'Cached result', zh: '缓存待刷新' },
  error: { en: 'Error', zh: '异常' },
  operational: { en: 'Operational', zh: '正常' },
  degraded: { en: 'Degraded', zh: '降级' },
  unknown: { en: 'Unknown', zh: '未知' },
  sourceError: { en: 'Collection failed', zh: '采集失败' },
  sourceOld: { en: 'Older source observations', zh: '来源更新较早' },
  leaderboardOld: { en: 'Older leaderboard', zh: '榜单较早' },
  sourceUnknown: { en: 'Source time not provided', zh: '更新时间待提供' },
  sourceOldHelp: { en: 'Collection succeeded. The source still publishes these older observations.', zh: '已取得来源数据；来源当前发布的时间较早。' },
  leaderboardOldHelp: { en: 'Collection succeeded. The published leaderboard was generated earlier.', zh: '已取得榜单数据；来源当前发布的榜单生成时间较早。' },
  cachedHelp: { en: 'Showing a cached result. Collection has not produced a newer snapshot yet.', zh: '正在显示缓存结果，尚未取得新的采集快照。' },
  missingHelp: { en: 'Source update time awaits publication. Collection time is shown separately.', zh: '来源更新时间待提供，采集时间单独展示。' },
  noChart: { en: 'Open the records below for every value.', zh: '展开下方记录可查看完整数值。' },
  noMetric: { en: 'No valid values for this metric', zh: '此指标暂无有效数值' },
  history: { en: 'Recent response-start observations', zh: '近期开始响应耗时' },
  historyHelp: { en: 'Up to six actual checks per provider. Missing values appear as gaps.', zh: '每个提供方最多展示最近 6 次实际检查；缺失值以断点显示。' },
  scopeHealth: { en: 'Third-party provider checks. Latency measures the wait until the upstream begins responding.', zh: '第三方提供方探测；耗时为上游开始响应前的等待时间。' },
  scopeRadar: { en: 'Published scores from the same completed Codex Radar round, on a 0–100 scale.', zh: '来自 Codex Radar 同一已完成轮次的公开得分，满分均为 100。' },
  scopeSwe: { en: 'Single-attempt pass rate counts individual attempts; Pass@4 counts tasks passed within four attempts. Costs are in USD; see records for the pricing basis.', zh: '单次通过率统计一次尝试；Pass@4 统计四次尝试内通过率。成本单位为美元，计价依据见记录。' },
  scopeFrontier: { en: 'Audited pass rate across frontier physics research tasks, by model and harness. Infrastructure failures are excluded from scoring.', zh: '前沿物理研究任务的审计通过率，按模型和评测工具区分。基础设施故障不计分。' },
  probes: { en: 'Service probes', zh: '服务探测' },
  benchmarks: { en: 'Model benchmarks', zh: '模型评测' },
  noScores: { en: 'No verified scores yet', zh: '暂无可核验成绩' },
  higher: { en: 'Higher is better', zh: '越高越好' },
  lower: { en: 'Lower is better', zh: '越低越好' },
  yes: { en: 'Yes', zh: '是' },
  no: { en: 'No', zh: '否' },
};

const COLUMN_LABELS = {
  key: { en: 'Key', zh: '标识' },
  model: { en: 'Model', zh: '模型' },
  name: { en: 'Name', zh: '名称' },
  effort: { en: 'Effort', zh: '推理档位' },
  combinedScore: { en: 'Combined task score', zh: '组合任务得分' },
  pelicanScore: { en: 'Pelican task score', zh: '鹈鹕任务得分' },
  roundId: { en: 'Round', zh: '评测轮次' },
  protocol: { en: 'Scoring protocol', zh: '评分协议' },
  authorStartedAt: { en: 'Test started', zh: '测试开始' },
  authorCompletedAt: { en: 'Test completed', zh: '测试结束' },
  scoreSnapshotAt: { en: 'Score snapshot', zh: '得分快照时间' },
  passRate: { en: 'Single-attempt pass rate', zh: '单次通过率' },
  confidenceHalfWidth: { en: '95% interval (± percentage points)', zh: '95% 区间（± 百分点）' },
  scheduledRuns: { en: 'Scheduled runs', zh: '计划运行次数' },
  taskCount: { en: 'Physics tasks', zh: '物理任务数' },
  passAt4: { en: 'Pass within four attempts (Pass@4)', zh: '四次内通过率（Pass@4）' },
  averageCostUsd: { en: 'Avg cost (USD)', zh: '平均成本 (USD)' },
  outputTokens: { en: 'Output tokens', zh: '输出词元' },
  agentSteps: { en: 'Agent steps', zh: '代理步骤' },
  harness: { en: 'Harness', zh: '评测脚手架' },
  provider: { en: 'Provider', zh: '提供方' },
  config: { en: 'Configuration', zh: '评测配置' },
  costBasis: { en: 'Source cost basis', zh: '来源计价依据' },
  providerType: { en: 'Provider type', zh: '提供方类型' },
  status: { en: 'Status', zh: '状态' },
  latencyMs: { en: 'Response start (ms)', zh: '开始响应耗时 (ms)' },
  pingLatencyMs: { en: 'Ping (ms)', zh: 'Ping (ms)' },
  checkedAt: { en: 'Checked at', zh: '检查时间' },
  message: { en: 'Message', zh: '消息' },
};

const RADAR_RECORD_FIELDS = ['model', 'effort', 'combinedScore', 'pelicanScore'];
const DATE_COLUMNS = new Set(['checkedAt', 'authorStartedAt', 'authorCompletedAt', 'scoreSnapshotAt']);
const METRICS = {
  combinedScore: { unit: '/ 100', direction: 'higher', precision: 2, max: 100 },
  pelicanScore: { unit: '/ 100', direction: 'higher', precision: 2, max: 100 },
  passRate: { unit: '%', direction: 'higher', precision: 1 },
  passAt4: { unit: '%', direction: 'higher', precision: 1 },
  confidenceHalfWidth: { unit: '%', precision: 1 },
  averageCostUsd: { unit: 'USD', direction: 'lower', precision: 4 },
  latencyMs: { unit: 'ms', direction: 'lower', precision: 0 },
  pingLatencyMs: { unit: 'ms', direction: 'lower', precision: 0 },
};
const SOURCE_VIEW = {
  aixhan: { scope: 'scopeHealth', fields: ['latencyMs', 'pingLatencyMs', 'status'], kind: 'probes' },
  codexradar: { scope: 'scopeRadar', fields: ['combinedScore', 'pelicanScore'], kind: 'benchmarks' },
  deepswe: { scope: 'scopeSwe', fields: ['passRate', 'passAt4', 'averageCostUsd'], kind: 'benchmarks' },
  frontierphysics: { scope: 'scopeFrontier', fields: ['passRate'], kind: 'benchmarks', dateOnly: true },
};
const sourceView = id => Object.hasOwn(SOURCE_VIEW, id) ? SOURCE_VIEW[id] : undefined;
const metric = field => Object.hasOwn(METRICS, field) ? METRICS[field] : undefined;
function sourceRows(source) {
  if (!Array.isArray(source.rows)) return [];
  if (source.id === 'codexradar') {
    return source.endpoint === RADAR_ENDPOINT && source.rows.every(row => row?.protocol === RADAR_PROTOCOL)
      ? source.rows.slice(0, STANDARD_MAX_ROWS) : [];
  }
  if (source.id === 'deepswe') return source.rows.slice(0, MAX_ROWS);
  return source.rows.slice(0, source.id === 'frontierphysics' ? STANDARD_MAX_ROWS : DEFAULT_SOURCE_ROWS);
}
const rankingLabel = row => [row.name || row.model || row.key, row.effort, row.harness].filter(Boolean).join(' · ');

export function rankedRows(source, field) {
  const metadata = metric(field);
  if (!metadata) return [];
  return sourceRows(source).filter(row => typeof row?.[field] === 'number' && Number.isFinite(row[field])
    && row[field] >= (metadata.min ?? 0) && row[field] <= (metadata.max ?? (metadata.unit === '%' ? 1 : Infinity)))
    .sort((a, b) => (metadata.direction === 'lower' ? a[field] - b[field] : b[field] - a[field])
      || (source.id === 'codexradar' ? (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
        : String(a.key ?? rankingLabel(a)).localeCompare(String(b.key ?? rankingLabel(b)))));
}

function columnsOf(rows) {
  const columns = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
    for (const key of Object.keys(row)) {
      if (key !== 'key' && !/^sample[0-5](At|Status|LatencyMs)$/.test(key) && !columns.includes(key)) columns.push(key);
    }
  }
  return columns;
}

export function freshnessReason(source, now = Date.now()) {
  if (!source || source.status === 'error') return 'error';
  if (source.collectionStale) return 'stale';
  const fetched = Date.parse(source.fetchedAt);
  if (!Number.isFinite(fetched) || fetched > now + MAX_CLOCK_SKEW_MS
      || now - fetched > STALE_FETCH_AGE_MS) return 'stale';
  const observed = source.sourceUpdatedAt == null ? null : Date.parse(source.sourceUpdatedAt);
  if (observed !== null && (!Number.isFinite(observed) || observed > now + MAX_CLOCK_SKEW_MS)) return 'sourceUnknown';
  const maxAge = Number(source.maxObservationAgeSeconds);
  if (observed !== null && Number.isFinite(maxAge) && maxAge > 0 && now - observed > maxAge * 1000) return 'sourceOld';
  if (source.status === 'stale') return 'stale';
  return observed === null ? 'sourceUnknown' : 'ok';
}

export function isRuntimeStale(source, now) {
  return ['stale', 'sourceOld'].includes(freshnessReason(source, now))
    || (source?.sourceUpdatedAt != null && !Number.isFinite(Date.parse(source.sourceUpdatedAt)))
    || Date.parse(source?.sourceUpdatedAt) > now + MAX_CLOCK_SKEW_MS;
}

// Canvas tooltips keep source text readable within narrow chart containers.
function tooltipLines(value) {
  return String(value ?? '').split('\n').flatMap(line => {
    const characters = Array.from(line);
    return characters.length ? Array.from({ length: Math.ceil(characters.length / 18) },
      (_, index) => characters.slice(index * 18, (index + 1) * 18).join('')) : [''];
  // A zero-width separator keeps literal braces out of ECharts rich-text syntax.
  }).join('\n').replaceAll('{', '{\u200b');
}

export function metricTooltip(unit, labelFor, timeSeries = false) {
  return { trigger: 'axis', renderMode: 'richText', confine: true,
    textStyle: { fontSize: 12, lineHeight: 17 },
    formatter: parameters => {
      const items = Array.isArray(parameters) ? parameters : [parameters];
      return items.filter(Boolean).map(item => {
        const raw = Array.isArray(item.value) ? item.value[1] : item.value;
        const value = typeof raw === 'number' && Number.isFinite(raw)
          ? `${new Intl.NumberFormat('en', { maximumFractionDigits: unit === 'ms' || unit === 'Providers' || unit === '提供方数' ? 0 : unit === 'USD' ? 4 : 2 }).format(raw)}${unit === '%' ? '%' : ` ${unit}`}`
          : '—';
        const at = timeSeries && Array.isArray(item.value) && Number.isFinite(item.value[0])
          ? new Date(item.value[0]).toISOString() : '';
        return [tooltipLines(labelFor?.(item) ?? item.seriesName ?? item.name), at && tooltipLines(at),
          tooltipLines(value)].filter(Boolean).join('\n');
      }).join('\n\n');
    },
  };
}

export function comparisonOption(source, field, title, { compact = false, detailFor } = {}) {
  const metadata = metric(field);
  if (!metadata) return null;
  const { unit, precision } = metadata;
  const rows = rankedRows(source, field).slice(0, 12);
  const percent = unit === '%';
  const minimum = Math.min(0, ...rows.map(row => row[field]));
  const maximum = Math.max(0, ...rows.map(row => row[field]));
  const valueLabel = new Intl.NumberFormat('en', { maximumFractionDigits: precision });
  const statusColor = { operational: '#27845e', degraded: '#b77a19', error: '#c34e4e', unknown: '#7b8593' };
  return {
    animation: false, aria: { enabled: true },
    tooltip: { ...metricTooltip(unit, item => {
      const row = rows[item.dataIndex];
      return row ? [row.name || row.model || row.key, row.effort, row.harness, row.config, detailFor?.(row)].filter(Boolean).join('\n') : item.name;
    }), triggerOn: 'mousemove|click' },
    grid: { left: 6, right: 44, top: 26, bottom: 8, containLabel: true },
    xAxis: { type: 'value', min: minimum, name: unit, nameLocation: 'middle', nameGap: 18,
      position: 'top', splitNumber: compact ? 2 : 4, ...(percent || metadata.max === 100 ? { max: 100 } : minimum < 0 && maximum === 0 ? { max: 0 } : {}), axisLabel: {
        hideOverlap: true, formatter: value => percent ? `${value}%`
          : unit === 'ms' && Math.abs(value) >= 1000 ? `${Math.round(value / 100) / 10}k` : String(value),
      } },
    yAxis: { type: 'category', inverse: true, data: rows.map(rankingLabel),
      axisLabel: { width: compact ? 78 : 135,
        overflow: 'truncate', fontSize: 11, ...(source.id === 'codexradar' ? {
          formatter: (name, index) => {
            const { model, effort } = rows[index] ?? {};
            return model && effort ? `${model}\n${effort}` : name;
          },
        } : {}) } },
    series: [{ type: 'bar', name: title, barMaxWidth: 16, itemStyle: { borderRadius: [0, 3, 3, 0] },
      data: rows.map(row => source.id === 'aixhan' ? { value: row[field],
        itemStyle: { color: statusColor[row.status] || statusColor.unknown } }
        : percent ? row[field] * 100 : row[field]),
      label: { show: true, position: minimum < 0 ? 'inside' : 'right', fontSize: 10,
        formatter: item => valueLabel.format(item.value) + (percent ? '%' : '') } }],
  };
}

export function historyOption(row, title) {
  const data = [];
  for (let index = 5; index >= 0; index--) {
    const at = Date.parse(row?.[`sample${index}At`]);
    if (!Number.isFinite(at)) continue;
    const value = row[`sample${index}LatencyMs`];
    data.push([at, typeof value === 'number' && Number.isFinite(value) ? value : null]);
  }
  return { animation: false, aria: { enabled: true },
    tooltip: metricTooltip('ms', () => [row?.name || row?.model, title].filter(Boolean).join('\n'), true),
    grid: { left: 8, right: 18, top: 32, bottom: 12, containLabel: true },
    xAxis: { type: 'time', axisLabel: { hideOverlap: true } },
    yAxis: { type: 'value', name: 'ms', min: 0 },
    series: [{ type: 'line', name: title, data, connectNulls: false, showSymbol: true }],
  };
}

export function activateOperatorUi(host) {
  const React = host.React;
  const Fluent = host.Fluent;
  const { createElement: h, useEffect, useMemo, useState } = React;
  const {
    Badge,
    Button,
    Caption1,
    Link,
    Spinner,
    Select,
    Text,
    makeStyles,
    mergeClasses,
    tokens,
  } = Fluent;

  const useStyles = makeStyles({
    root: {
      display: 'flex',
      flexDirection: 'column',
      gap: tokens.spacingVerticalL,
    },
    section: { display: 'grid', gap: tokens.spacingVerticalS, minWidth: 0 },
    metricControl: { display: 'grid', gap: tokens.spacingVerticalXXS, justifyItems: 'start', minWidth: 0 },
    metricLabel: {
      '@container (max-width: 480px)': { display: 'grid', gap: tokens.spacingVerticalXXS, width: '100%' },
    },
    header: {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: tokens.spacingHorizontalM,
      flexWrap: 'wrap',
    },
    headerMeta: {
      display: 'flex',
      alignItems: 'center',
      gap: tokens.spacingHorizontalM,
      flexWrap: 'wrap',
    },
    grid: {
      display: 'grid',
      gap: tokens.spacingHorizontalL,
      gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 520px), 1fr))',
    },
    gridCompact: {
      gridTemplateColumns: 'minmax(0, 1fr)',
      gap: tokens.spacingHorizontalM,
    },
    card: {
      display: 'flex',
      flexDirection: 'column',
      gap: tokens.spacingVerticalM,
      padding: tokens.spacingHorizontalL,
      minWidth: 0,
      overflowWrap: 'anywhere',
      containerType: 'inline-size',
      border: `1px solid ${tokens.colorNeutralStroke2}`,
      borderRadius: tokens.borderRadiusLarge,
      backgroundColor: tokens.colorNeutralBackground1,
    },
    cardHeader: {
      display: 'flex',
      alignItems: 'center',
      gap: tokens.spacingHorizontalS,
      flexWrap: 'wrap',
    },
    meta: {
      display: 'flex',
      flexDirection: 'column',
      gap: tokens.spacingVerticalXXS,
      color: tokens.colorNeutralForeground3,
    },
    records: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: tokens.spacingHorizontalM },
    record: { minWidth: 0, overflowWrap: 'anywhere', padding: tokens.spacingHorizontalM, border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium },
    values: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: tokens.spacingHorizontalS, margin: 0 },
    value: { margin: 0, overflowWrap: 'anywhere' },
    chart: { width: '100%', minWidth: 0 },
    select: { maxWidth: '100%', minWidth: 0, color: tokens.colorNeutralForeground1, backgroundColor: tokens.colorNeutralBackground1 },

    center: {
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      gap: tokens.spacingVerticalM,
      padding: tokens.spacingVerticalXXXL,
      textAlign: 'center',
    },
  });

  const BADGE_COLORS = { published: 'informative', ok: 'success', stale: 'warning', sourceOld: 'informative', sourceUnknown: 'subtle', error: 'danger' };

  function HealthIntelligence(props) {
    const styles = useStyles();
    const locale = String(props.locale || '').toLowerCase();
    const lang = locale.startsWith('zh') ? 'zh' : 'en';
    const dateLocale = lang === 'zh' ? 'zh-CN' : 'en-US';
    const text = (pair) => pair[lang];

    const [loads, setLoads] = useState({});
    const primary = loads[ENDPOINT_ID];
    const swe = loads[DEEPSWE_ENDPOINT];
    const frontier = loads[FRONTIER_ENDPOINT];
    const endpoints = [primary, swe, frontier];
    const snapshots = endpoints.map(entry => entry?.snapshot).filter(Boolean);
    const refreshing = endpoints.some(entry => entry?.loading);
    const [reloadKey, setReloadKey] = useState(0);
    const [metrics, setMetrics] = useState({});
    const [healthKey, setHealthKey] = useState('');
    const [now, setNow] = useState(() => Date.now());

    useEffect(() => {
      const timer = setInterval(() => setNow(Date.now()), TICK_INTERVAL_MS);
      return () => clearInterval(timer);
    }, []);

    useEffect(() => {
      const controller = new AbortController();
      let active = true;
      for (const endpoint of [ENDPOINT_ID, DEEPSWE_ENDPOINT, FRONTIER_ENDPOINT]) {
        const update = patch => {
          if (active) setLoads(current => ({ ...current, [endpoint]: { ...current[endpoint], ...patch } }));
        };
        update({ loading: true, failure: null });
        Promise.resolve().then(() => active ? props.api.loadServiceData(endpoint, controller.signal) : null).then((response) => {
          if (!active) return;
          const data = runtimeSnapshot(response, Date.now(), endpoint);
          const captured = data.generatedAt === null || data.publishedSnapshot ? null : response.provenance?.fetched_at;
          update({ snapshot: { ...data, collectionFetchedAt: typeof captured === 'number' && Number.isFinite(captured)
            && captured > 0 && captured <= Date.now() + MAX_CLOCK_SKEW_MS ? new Date(captured).toISOString() : null },
            loading: false, failure: null });
        }).catch((reason) => {
          if (active && reason?.name !== 'AbortError') update({ failure: reason || new Error(), loading: false });
        });
      }
      return () => {
        active = false;
        controller.abort();
      };
    }, [props.api, reloadKey]);

    const formats = useMemo(() => ({
      civilDate: new Intl.DateTimeFormat(dateLocale, { dateStyle: 'medium', timeZone: 'UTC' }),
      date: new Intl.DateTimeFormat(dateLocale, { dateStyle: 'medium', timeStyle: 'medium' }),
      number: new Intl.NumberFormat(dateLocale),
      percent: new Intl.NumberFormat(dateLocale, { style: 'percent', maximumFractionDigits: 1 }),
      currency: new Intl.NumberFormat(dateLocale, { style: 'currency', currency: 'USD', maximumFractionDigits: METRICS.averageCostUsd.precision }),
    }), [dateLocale]);

    const formatDate = (value, dateOnly = false) => {
      const time = Date.parse(value);
      return Number.isFinite(time) && time > 0 ? (dateOnly ? formats.civilDate : formats.date).format(new Date(time)) : '—';
    };

    const formatCell = (column, value) => {
      if (column === 'status') {
        const status = ['operational', 'degraded', 'error', 'unknown'].includes(value) ? value : 'unknown';
        return text(STRINGS[status]);
      }
      if (value === null || value === undefined || value === '') return '—';
      if (column === 'effort' && value === 'unspecified') return lang === 'zh' ? '未注明' : 'Unspecified';
      if (DATE_COLUMNS.has(column)) return formatDate(value);
      if (typeof value === 'number') {
        if (column === 'confidenceHalfWidth') return `± ${formats.number.format(Number((value * 100).toFixed(METRICS.confidenceHalfWidth.precision)))}`;
        if (metric(column)?.unit === '%') return formats.percent.format(value);
        if (metric(column)?.unit === 'USD') return formats.currency.format(value);
        return formats.number.format(value);
      }
      if (typeof value === 'boolean') return text(value ? STRINGS.yes : STRINGS.no);
      return String(value);
    };

    const columnLabel = (column, sourceId) => {
      if (sourceId === 'frontierphysics' && column === 'passRate') return lang === 'zh' ? '审计通过率' : 'Audited pass rate';
      const entry = COLUMN_LABELS[column];
      return entry ? text(entry) : column;
    };

    const reload = () => setReloadKey((value) => value + 1);

    const title = text(STRINGS.title);
    const refreshButton = h(Button, {
      appearance: 'primary',
      size: props.compact ? 'small' : 'medium',
      disabled: refreshing,
      onClick: reload,
    }, refreshing ? text(STRINGS.refreshing) : text(STRINGS.refresh));

    const sources = new Map();
    for (const endpoint of endpoints) {
      const snapshot = endpoint?.snapshot;
      if (!snapshot) continue;
      for (const source of snapshotSources(snapshot)) sources.set(source.id, { source, snapshot, loadFailed: Boolean(endpoint?.failure) });
    }
    const groupUpdatedAt = snapshots.filter(snapshot => !snapshot.publishedSnapshot).map(snapshot => snapshot.generatedAt).filter(Boolean).sort().at(-1);
    const frontierLabel = lang === 'zh' ? '前沿物理题评测' : 'FrontierPhysics';
    const endpointState = (entry, label) => entry?.failure && !entry?.snapshot
      ? h('div', { className: styles.card, role: 'status' },
          h(Text, { weight: 'semibold' }, label),
          h(Caption1, null, text(STRINGS.loadFailed)))
      : !entry?.snapshot ? h('div', { className: styles.card, role: 'status' },
          h(Spinner, { size: 'small', label })) : null;

    const rowNoun = (source) => text(source.id === 'deepswe' ? STRINGS.configurations : STRINGS.records);

    const renderRecords = (source) => {
      const rows = sourceRows(source);
      if (!rows.length) return h(Caption1, null, text(sourceView(source.id)?.kind === 'benchmarks' ? STRINGS.noScores : STRINGS.emptyRows));
      return h('details', null,
        h('summary', { style: { cursor: 'pointer', padding: '8px 0' } }, lang === 'zh' ? `查看全部 ${rows.length} 条${rowNoun(source)}` : `View all ${rows.length} ${rowNoun(source)}`),
        h('div', { className: styles.records }, rows.map((row, index) => h('article', {
          key: `${row?.key || 'record'}:${index}`, className: styles.record,
        }, h('dl', { className: styles.values }, (source.id === 'codexradar' ? RADAR_RECORD_FIELDS : columnsOf([row])).map(column => h(React.Fragment, { key: column },
          h('dt', null, columnLabel(column, source.id)),
          h('dd', { className: styles.value }, formatCell(column, row[column])))))))));
    };

    const chart = (option, label, height) => host.EChart
      ? h(host.EChart, { option, ariaLabel: label, locale: lang === 'zh' ? 'zh-CN' : 'en',
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, style: { width: '100%', height, minWidth: 0 } })
      : h(Caption1, null, text(STRINGS.noChart));

    const renderCharts = (source) => {
      const rows = sourceRows(source);
      if (!rows.length) return null;
      const choices = sourceView(source.id)?.fields
        ?? Object.keys(METRICS).filter(field => rankedRows(source, field).length && METRICS[field].direction);
      if (!choices.length) return null;
      const field = choices.includes(metrics[source.id]) ? metrics[source.id] : choices[0];
      const label = columnLabel(field, source.id);
      const ranking = rankedRows(source, field);
      const count = Math.min(ranking.length, 12);
      const selectedMetric = metric(field);
      const direction = selectedMetric?.direction;
      const detailFor = row => source.id === 'frontierphysics'
        ? (lang === 'zh' ? `${row.taskCount} 道任务，计划 ${row.scheduledRuns} 次运行\n95% 区间：${formatCell('confidenceHalfWidth', row.confidenceHalfWidth)} 百分点`
          : `${row.taskCount} tasks, ${row.scheduledRuns} scheduled runs\n95% interval: ${formatCell('confidenceHalfWidth', row.confidenceHalfWidth)} pp`) : undefined;
      const selected = rows.find(row => row.key === healthKey) || rows[0];
      const hasHistory = source.id === 'aixhan' && rows.some(row => row.sample0At);
      return h('div', { className: styles.chart },
        h('div', { className: styles.metricControl },
          choices.length > 1 ? h('label', { className: styles.metricLabel }, lang === 'zh' ? '图表指标 ' : 'Chart metric ',
            h(Select || 'select', { className: styles.select, value: field,
              onChange: event => setMetrics(value => ({ ...value, [source.id]: event.target.value })),
              'aria-label': `${source.label} ${lang === 'zh' ? '图表指标' : 'chart metric'}` },
              choices.map(value => h('option', { key: value, value }, columnLabel(value, source.id))))) : h(Text, { weight: 'semibold' }, label),
          direction ? h(Caption1, null, `${selectedMetric.unit} · ${text(STRINGS[direction])}`) : null,
          count ? h(Caption1, null, lang === 'zh' ? `前 ${count} / 共 ${ranking.length} 条有效${rowNoun(source)}`
            : `Top ${count} of ${ranking.length} scored ${rowNoun(source)}`) : null),
        source.id === 'aixhan' ? h('div', { className: styles.cardHeader }, ['operational', 'degraded', 'error', 'unknown'].map(status =>
          h(Badge, { key: status, appearance: 'tint', color: ({ operational: 'success', degraded: 'warning', error: 'danger', unknown: 'subtle' })[status] },
            `${text(STRINGS[status])} ${rows.filter(row => (['operational','degraded','error'].includes(row.status) ? row.status : 'unknown') === status).length}`))) : null,
        field === 'status' ? chart({ animation: false, aria: { enabled: true },
          tooltip: metricTooltip(lang === 'zh' ? '提供方数' : 'Providers', item => item.name),
          grid: { left: 8, right: 20, top: 20, bottom: 16, containLabel: true },
          xAxis: { type: 'category', data: ['operational', 'degraded', 'error', 'unknown'].map(value => text(STRINGS[value])) },
          yAxis: { type: 'value', minInterval: 1, name: lang === 'zh' ? '提供方数' : 'Providers' },
          series: [{ type: 'bar', data: ['operational', 'degraded', 'error', 'unknown'].map(value => rows.filter(row =>
            (['operational','degraded','error'].includes(row.status) ? row.status : 'unknown') === value).length) }],
        }, label, 220) : count ? chart(comparisonOption(source, field, label, { compact: props.compact, detailFor }), label, Math.max(180, count * 38 + 58))
          : h(Caption1, null, text(STRINGS.noMetric)),
        hasHistory ? h('div', null,
          h('label', { className: styles.metricLabel }, text(STRINGS.history), ' ',
            h(Select || 'select', { className: styles.select, value: selected.key, onChange: event => setHealthKey(event.target.value),
              'aria-label': lang === 'zh' ? '选择探测提供方' : 'Select checked provider' },
              rows.map(row => h('option', { key: row.key, value: row.key }, row.name || row.key)))),
          chart(historyOption(selected, text(STRINGS.history)), text(STRINGS.history), 220),
          h(Caption1, null, text(STRINGS.historyHelp)),
          h('details', null, h('summary', null, lang === 'zh' ? '查看近期检查数值' : 'Recent check values'),
            h('ul', { style: { paddingInlineStart: 20, overflowWrap: 'anywhere' } }, Array.from({ length: 6 }, (_, index) =>
              selected[`sample${index}At`] ? h('li', { key: index },
                `${formatDate(selected[`sample${index}At`])} · ${formatCell('status', selected[`sample${index}Status`])} · ${formatCell('latencyMs', selected[`sample${index}LatencyMs`])} ms`) : null)))) : null);
    };

    const renderSource = ({ source, snapshot, loadFailed }) => {
      const view = sourceView(source.id);
      const isRadar = source.id === 'codexradar';
      const radar = isRadar ? sourceRows(source)[0] : undefined;
      const incompatibleRadar = isRadar && (source.endpoint !== RADAR_ENDPOINT || (source.rows?.length && !radar));
      const collectionTime = isRadar || snapshot.publishedSnapshot ? source.fetchedAt : snapshot.collectionFetchedAt;
      const status = incompatibleRadar ? 'error'
        : snapshot.publishedSnapshot && source.status !== 'error' && source.rows?.length ? 'published'
          : freshnessReason({ ...source, collectionStale: snapshot.collectionStale || loadFailed,
            fetchedAt: collectionTime || source.fetchedAt }, now);
      const sourceHref = safeSourceHref(source.pageUrl);
      const metaItems = [
        `${text(STRINGS.fetchedAt)}: ${formatDate(incompatibleRadar ? null : collectionTime)}`,
        `${view?.kind === 'probes' ? (lang === 'zh' ? '最近探测' : 'Latest check')
          : source.id === 'deepswe' ? text(STRINGS.leaderboardUpdatedAt)
            : text(STRINGS.sourceUpdatedAt)}: ${formatDate(incompatibleRadar ? null : source.sourceUpdatedAt, view?.dateOnly)}`,
      ];
      if (radar) for (const field of ['roundId', 'protocol', 'authorStartedAt', 'authorCompletedAt', 'scoreSnapshotAt']) {
        metaItems.push(`${columnLabel(field, source.id)}: ${formatCell(field, radar[field])}`);
      }
      if (source.error || status === 'error') metaItems.push(text(STRINGS.unavailable));
      if (status === 'sourceOld') metaItems.push(text(source.id === 'deepswe' ? STRINGS.leaderboardOldHelp : STRINGS.sourceOldHelp));
      if (status === 'sourceUnknown') metaItems.push(text(STRINGS.missingHelp));
      if (status === 'stale') metaItems.push(text(STRINGS.cachedHelp));
      return h('section', { key: source.id || source.label, className: styles.card },
        h('div', { className: styles.cardHeader },
          h(Text, { as: 'h4', size: 500, weight: 'semibold' }, source.label),
          h(Badge, { appearance: 'filled', color: BADGE_COLORS[status] }, text(status === 'error' ? STRINGS.sourceError
            : status === 'sourceOld' && source.id === 'deepswe' ? STRINGS.leaderboardOld : STRINGS[status]))),
        view?.scope ? h(Caption1, null, text(STRINGS[view.scope])) : null,
        renderCharts(source),
        renderRecords(source),
        h('div', { className: styles.meta },
          metaItems.map((item) => h(Caption1, { key: item }, item)),
          sourceHref
            ? h(Link, { href: sourceHref, target: '_blank', rel: 'noopener noreferrer' }, text(STRINGS.openPage))
            : null));
    };

    return h('div', { className: styles.root },
      h('div', { className: styles.header },
        h(Text, { as: 'h2', size: 600, weight: 'semibold' }, title),
        h('div', { className: styles.headerMeta },
          groupUpdatedAt
            ? h(Caption1, null, `${text(STRINGS.updated)}: ${formatDate(groupUpdatedAt)}`)
            : null,
          refreshing ? h(Spinner, { size: 'tiny' }) : null,
          refreshButton)),
      h(Caption1, null, text(STRINGS.refreshHelp)),
      ['probes', 'benchmarks'].map(kind => {
        const grouped = [...sources.values()].filter(({ source }) => (sourceView(source.id)?.kind ?? 'benchmarks') === kind);
        const states = (kind === 'probes' ? [endpointState(primary, text(STRINGS.loading))] : [
          !sources.has(DEEPSWE_ENDPOINT) && endpointState(swe, 'DeepSWE'),
          !sources.has(FRONTIER_ENDPOINT) && endpointState(frontier, frontierLabel),
        ]).filter(Boolean);
        return grouped.length || states.length ? h('section', { key: kind, className: styles.section },
          h(Text, { as: 'h3', size: 500, weight: 'semibold' }, text(STRINGS[kind])),
          h('div', { className: mergeClasses(styles.grid, props.compact && styles.gridCompact) }, grouped.map(renderSource), ...states)) : null;
      }));

  }

  return host.defineOperatorUiPackage({
    apiVersion: 'operator-ui-package-v1',
    pluginId: PLUGIN_ID,
    compatiblePluginVersions: PLUGIN_VERSIONS,
    components: { [COMPONENT_ID]: HealthIntelligence },
  });
}
