import { decodeSnapshot } from './decodeSnapshot.js';
import { CODEX_RADAR_ENDPOINT } from './sources.js';

export function requireFreshRadarSnapshot(value: unknown, now = Date.now()): void {
  const decoded = decodeSnapshot(value, now);
  const radar = decoded.sources.find(source => source.id === 'codexradar');
  if (!radar || radar.endpoint !== CODEX_RADAR_ENDPOINT || radar.status !== 'ok'
    || radar.error !== null || radar.attempts < 1 || radar.rows.length === 0 || !radar.sourceUpdatedAt) {
    throw new Error('Signed Health release requires a fresh, completed Codex Radar round from the official result');
  }
}
