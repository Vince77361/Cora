export const FORMATS = {
  card: { width: 1080, height: 1350, min: 6, max: 8 },
  short: { width: 1080, height: 1920, fps: 30, minSec: 15, maxSec: 45, safe: { top: 0.15, bottom: 0.80 } },
  long: { width: 1920, height: 1080, fps: 30, minSec: 120, maxSec: 300, safe: null },
};
export function validateManifest(m) {
  const e = [];
  if (!['math', 'damum', 'cafe'].includes(m?.brand)) e.push('brand');
  if (!FORMATS[m?.format]) e.push('format');
  if (!['claude', 'cora', 'rita'].includes(m?.route)) e.push('route');
  if (!Number.isInteger(m?.version) || m.version < 1) e.push('version');
  if (!Array.isArray(m?.cards)) e.push('cards');
  if (m?.format === 'card' && typeof m?.caption !== 'string') e.push('caption');
  if (m?.format !== 'card' && m?.format && !Array.isArray(m?.video?.sentences)) e.push('video');
  for (const k of ['minutes', 'humanInterventions', 'costKRW']) if (typeof m?.[k] !== 'number') e.push(k);
  if (typeof m?.changes !== 'string') e.push('changes');
  return e;
}
