export const MAX_SOURCES = 64;
export const MAX_ROWS = 24;
export const FRONTIER_ROWS = 64;
export const CODEX_RADAR_ROWS = 64;
export const DEEPSWE_ROWS = 128;
export function maxSourceRows(id: string): number {
  switch (id) {
    case 'frontierphysics': return FRONTIER_ROWS;
    case 'codexradar': return CODEX_RADAR_ROWS;
    case 'deepswe': return DEEPSWE_ROWS;
    default: return MAX_ROWS;
  }
}
export const MAX_CLOCK_SKEW_MS = 5 * 60_000;
