export const MAX_SOURCES = 64;
export const MAX_ROWS = 24;
export const FRONTIER_ROWS = 64;
export const CODEX_RADAR_ROWS = 64;
export function maxSourceRows(id: string): number { return id === "frontierphysics" ? FRONTIER_ROWS : id === "codexradar" ? CODEX_RADAR_ROWS : MAX_ROWS; }
export const MAX_CLOCK_SKEW_MS = 5 * 60_000;
