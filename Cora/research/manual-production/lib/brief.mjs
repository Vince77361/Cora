import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { TOOL_ROOT } from './paths.mjs';
const HEX = /^#[0-9a-f]{6}$/i;
export function validateBrief(b) {
  const e = [];
  if (b?.synthetic !== true) e.push('synthetic');
  if (!/합성 자료/.test(b?.note ?? '')) e.push('note');
  for (const k of ['id', 'brand', 'industry', 'topic', 'audience', 'goal', 'tone', 'cta']) if (typeof b?.[k] !== 'string' || !b[k].trim()) e.push(k);
  if (!HEX.test(b?.visual?.primary ?? '') || !HEX.test(b?.visual?.secondary ?? '') || !b?.visual?.mood || !['grid', 'tiles', 'wood'].includes(b?.visual?.motif)) e.push('visual');
  if (!Array.isArray(b?.avoid) || !b.avoid.length) e.push('avoid');
  if (!Array.isArray(b?.facts) || b.facts.length < 5 || b.facts.length > 8) e.push('facts');
  else for (const f of b.facts) if (!f.id || typeof f.text !== 'string' || !f.text.trim()) e.push(`fact:${f.id}`);
  if (!Array.isArray(b?.uniqueTerms) || b.uniqueTerms.length < 2) e.push('uniqueTerms');
  if (b?.allowedNumbers && !Array.isArray(b.allowedNumbers)) e.push('allowedNumbers');
  return e;
}
export async function loadBriefs(dir = path.join(TOOL_ROOT, 'briefs')) {
  const out = {};
  for (const f of (await readdir(dir)).filter(f => f.endsWith('.json')).sort()) {
    const b = JSON.parse(await readFile(path.join(dir, f), 'utf8'));
    out[b.id] = b;
  }
  return out;
}
