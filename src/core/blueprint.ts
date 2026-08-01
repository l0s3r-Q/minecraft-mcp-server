import fs from 'node:fs';
import path from 'node:path';

export interface BlueprintBlock {
  dx: number;
  dy: number;
  dz: number;
  block: string;
}

export interface Blueprint {
  name?: string;
  origin?: { x: number; y: number; z: number };
  /** palette char -> block id for layer mode */
  palette?: Record<string, string>;
  /**
   * Layer formats:
   * - string[]  : one floor, each string is a Z-row along X
   * - string[][]: floors[y][z] rows along X
   * - string with newlines inside each floor entry
   */
  layers?: string[] | string[][];
  blocks?: BlueprintBlock[];
}

export function loadBlueprintFile(filePath: string, root: string): Blueprint {
  const resolved = path.resolve(root, filePath);
  const rootAbs = path.resolve(root);
  const rel = path.relative(rootAbs, resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    // Windows drive-safe
    if (!resolved.toLowerCase().startsWith(rootAbs.toLowerCase())) {
      throw new Error(`Blueprint path escapes root: ${filePath}`);
    }
  }
  if (!fs.existsSync(resolved)) {
    throw new Error(`Blueprint not found: ${resolved}`);
  }
  return JSON.parse(fs.readFileSync(resolved, 'utf8')) as Blueprint;
}

function pushFromFloor(
  out: BlueprintBlock[],
  floor: string[],
  y: number,
  palette: Record<string, string>
): void {
  for (let z = 0; z < floor.length; z++) {
    const row = floor[z] ?? '';
    for (let x = 0; x < row.length; x++) {
      const ch = row[x];
      if (!ch || ch === '.' || ch === ' ') continue;
      const block = palette[ch];
      if (!block) continue;
      out.push({ dx: x, dy: y, dz: z, block });
    }
  }
}

/**
 * Expand layers+palette and/or blocks into a flat list of relative placements.
 */
export function expandBlueprint(bp: Blueprint): BlueprintBlock[] {
  const out: BlueprintBlock[] = [];

  if (bp.blocks && bp.blocks.length > 0) {
    for (const b of bp.blocks) {
      out.push({
        dx: Math.floor(b.dx),
        dy: Math.floor(b.dy),
        dz: Math.floor(b.dz),
        block: b.block,
      });
    }
  }

  const layersAny = bp.layers as unknown;
  if (Array.isArray(layersAny) && layersAny.length > 0) {
    const palette = { ...(bp.palette ?? {}) };
    const first = layersAny[0];

    if (Array.isArray(first)) {
      // string[][]
      for (let y = 0; y < layersAny.length; y++) {
        pushFromFloor(out, layersAny[y] as string[], y, palette);
      }
    } else if (typeof first === 'string' && first.includes('\n')) {
      for (let y = 0; y < layersAny.length; y++) {
        const rows = String(layersAny[y]).split(/\r?\n/);
        pushFromFloor(out, rows, y, palette);
      }
    } else if (typeof first === 'string') {
      // single floor
      pushFromFloor(out, layersAny as string[], 0, palette);
    }
  }

  const map = new Map<string, BlueprintBlock>();
  for (const b of out) {
    map.set(`${b.dx},${b.dy},${b.dz}`, b);
  }
  return [...map.values()];
}

/** Group same-block runs on fixed y,z consecutive x */
export function groupHorizontalRuns(
  blocks: BlueprintBlock[]
): { x1: number; y: number; z: number; x2: number; block: string }[] {
  const byKey = new Map<string, BlueprintBlock[]>();
  for (const b of blocks) {
    if (b.block === 'air') continue;
    const key = `${b.dy}|${b.dz}|${b.block}`;
    const list = byKey.get(key) ?? [];
    list.push(b);
    byKey.set(key, list);
  }
  const runs: { x1: number; y: number; z: number; x2: number; block: string }[] = [];
  for (const [, list] of byKey) {
    list.sort((a, b) => a.dx - b.dx);
    let start = list[0].dx;
    let prev = list[0].dx;
    const y = list[0].dy;
    const z = list[0].dz;
    const block = list[0].block;
    for (let i = 1; i < list.length; i++) {
      if (list[i].dx === prev + 1) {
        prev = list[i].dx;
      } else {
        runs.push({ x1: start, y, z, x2: prev, block });
        start = list[i].dx;
        prev = list[i].dx;
      }
    }
    runs.push({ x1: start, y, z, x2: prev, block });
  }
  return runs;
}
