import os from 'node:os';
import path from 'node:path';
export const TOOL_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
export const OUT_ROOT = process.env.MP_OUT || path.join(os.homedir(), 'Documents/Codex/2026-10-09_수동제작');
export const runDir = (brand, format, route, version) => path.join(OUT_ROOT, 'runs', brand, format, route, `v${version}`);
