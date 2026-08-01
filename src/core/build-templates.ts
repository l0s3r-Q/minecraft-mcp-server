/**
 * High-level creative build templates → sequences of fill/setblock ops.
 * Used by MCP build-structure tool and agent build-structure skill.
 */

export type BuildOp =
  | {
      kind: 'fill';
      x1: number;
      y1: number;
      z1: number;
      x2: number;
      y2: number;
      z2: number;
      block: string;
      mode?: string;
    }
  | { kind: 'set'; x: number; y: number; z: number; block: string };

export type StructureTemplate =
  | 'tower'
  | 'villa'
  | 'road'
  | 'stairs'
  | 'platform'
  | 'pyramid'
  | 'lighthouse'
  | 'arena'
  | 'fountain'
  | 'wall'
  | 'hut'
  | 'castle'
  /** 1:1 proportion Eiffel Tower (default H=330, base≈125) — silhouette / lattice approx */
  | 'eiffel';

export type EiffelStyle = 'iron' | 'copper' | 'deepslate' | 'gold';

export interface StructureParams {
  template: StructureTemplate;
  originX: number;
  originY: number;
  originZ: number;
  /** Generic size (side length / floors depending on template) */
  size?: number;
  height?: number;
  material?: string;
  accent?: string;
  /** Road/stairs length */
  length?: number;
  /** Facing: 0=+Z, 1=-X, 2=-Z, 3=+X */
  facing?: number;
  /**
   * Eiffel quality:
   * - standard: balanced
   * - dense: ultra lattice on lower 1/3 + denser whole (best for half-scale)
   * - lower-hd: only boost base/arches (for full 1:1 without exploding ops)
   */
  quality?: 'standard' | 'dense' | 'lower-hd';
  /** Eiffel material preset (overrides material/accent when set) */
  style?: EiffelStyle;
}

/** Resolve Eiffel primary + brace blocks from style preset. */
export function eiffelMaterials(
  style?: EiffelStyle,
  material?: string,
  accent?: string
): { mat: string; bars: string; deck: string; light: string } {
  switch (style) {
    case 'copper':
      return {
        mat: 'waxed_oxidized_copper',
        bars: 'iron_bars',
        deck: 'waxed_oxidized_cut_copper',
        light: 'lantern',
      };
    case 'deepslate':
      return {
        mat: 'deepslate_tiles',
        bars: 'iron_bars',
        deck: 'polished_deepslate',
        light: 'soul_lantern',
      };
    case 'gold':
      return {
        mat: 'gold_block',
        bars: 'iron_bars',
        deck: 'raw_gold_block',
        light: 'lantern',
      };
    case 'iron':
    default:
      return {
        mat: material || 'iron_block',
        bars: accent || 'iron_bars',
        deck: material || 'iron_block',
        light: 'lantern',
      };
  }
}

function fill(
  x1: number,
  y1: number,
  z1: number,
  x2: number,
  y2: number,
  z2: number,
  block: string,
  mode = ''
): BuildOp {
  return {
    kind: 'fill',
    x1: Math.floor(Math.min(x1, x2)),
    y1: Math.floor(Math.min(y1, y2)),
    z1: Math.floor(Math.min(z1, z2)),
    x2: Math.floor(Math.max(x1, x2)),
    y2: Math.floor(Math.max(y1, y2)),
    z2: Math.floor(Math.max(z1, z2)),
    block,
    mode,
  };
}

function set(x: number, y: number, z: number, block: string): BuildOp {
  return { kind: 'set', x: Math.floor(x), y: Math.floor(y), z: Math.floor(z), block };
}

function ringTorches(
  x1: number,
  y: number,
  z1: number,
  x2: number,
  z2: number,
  step = 3
): BuildOp[] {
  const ops: BuildOp[] = [];
  for (let x = x1; x <= x2; x += step) {
    ops.push(set(x, y, z1, 'torch'));
    ops.push(set(x, y, z2, 'torch'));
  }
  for (let z = z1; z <= z2; z += step) {
    ops.push(set(x1, y, z, 'torch'));
    ops.push(set(x2, y, z, 'torch'));
  }
  return ops;
}

/** Watchtower with floors, ladder shaft, battlements */
export function buildTower(p: StructureParams): BuildOp[] {
  const mat = p.material || 'stone_bricks';
  const accent = p.accent || 'cobblestone';
  const floors = Math.min(8, Math.max(2, Number(p.height || p.size || 4)));
  const side = Math.min(11, Math.max(5, Number(p.size || 7)));
  const ox = Math.floor(p.originX);
  const oy = Math.floor(p.originY);
  const oz = Math.floor(p.originZ);
  const x2 = ox + side - 1;
  const z2 = oz + side - 1;
  const floorH = 4;
  const topY = oy + floors * floorH;
  const ops: BuildOp[] = [];

  // Foundation
  ops.push(fill(ox - 1, oy - 1, oz - 1, x2 + 1, oy - 1, z2 + 1, accent));
  // Outer shell
  ops.push(fill(ox, oy, oz, x2, topY, z2, mat, 'hollow'));
  // Floors
  for (let f = 0; f < floors; f++) {
    const fy = oy + f * floorH;
    ops.push(fill(ox + 1, fy, oz + 1, x2 - 1, fy, z2 - 1, mat));
    // windows mid-wall
    const wy = fy + 2;
    const mx = Math.floor((ox + x2) / 2);
    const mz = Math.floor((oz + z2) / 2);
    ops.push(set(ox, wy, mz, 'glass'));
    ops.push(set(x2, wy, mz, 'glass'));
    ops.push(set(mx, wy, oz, 'glass'));
    ops.push(set(mx, wy, z2, 'glass'));
    ops.push(set(ox + 2, fy + 1, oz + 2, 'torch'));
  }
  // Ladder shaft (corner)
  const lx = ox + 1;
  const lz = oz + 1;
  ops.push(fill(lx, oy, lz, lx, topY, lz, 'air'));
  for (let y = oy; y <= topY; y++) {
    ops.push(set(lx, y, lz, 'ladder'));
  }
  // Door
  const doorZ = Math.floor((oz + z2) / 2);
  ops.push(set(ox, oy + 1, doorZ, 'air'));
  ops.push(set(ox, oy + 2, doorZ, 'air'));
  ops.push(set(ox, oy + 1, doorZ, 'oak_door'));
  // Battlements
  ops.push(fill(ox - 1, topY + 1, oz - 1, x2 + 1, topY + 1, z2 + 1, mat, 'outline'));
  for (let x = ox - 1; x <= x2 + 1; x += 2) {
    ops.push(set(x, topY + 2, oz - 1, mat));
    ops.push(set(x, topY + 2, z2 + 1, mat));
  }
  for (let z = oz - 1; z <= z2 + 1; z += 2) {
    ops.push(set(ox - 1, topY + 2, z, mat));
    ops.push(set(x2 + 1, topY + 2, z, mat));
  }
  ops.push(set(Math.floor((ox + x2) / 2), topY + 1, Math.floor((oz + z2) / 2), 'torch'));
  return ops;
}

/** Two-story villa with rooms, glass, roof, furniture */
export function buildVilla(p: StructureParams): BuildOp[] {
  const wall = p.material || 'oak_planks';
  const stone = p.accent || 'cobblestone';
  const w = Math.min(17, Math.max(9, Number(p.size || 11)));
  const ox = Math.floor(p.originX);
  const oy = Math.floor(p.originY);
  const oz = Math.floor(p.originZ);
  const x2 = ox + w - 1;
  const z2 = oz + w - 1;
  const ops: BuildOp[] = [];

  // Foundation + floor
  ops.push(fill(ox - 1, oy - 1, oz - 1, x2 + 1, oy - 1, z2 + 1, stone));
  ops.push(fill(ox, oy, oz, x2, oy, z2, wall));
  // Walls 2 stories
  ops.push(fill(ox, oy + 1, oz, x2, oy + 7, z2, wall, 'hollow'));
  // Mid floor
  ops.push(fill(ox + 1, oy + 4, oz + 1, x2 - 1, oy + 4, z2 - 1, wall));
  // Roof
  ops.push(fill(ox - 1, oy + 8, oz - 1, x2 + 1, oy + 8, z2 + 1, stone));
  ops.push(fill(ox, oy + 9, oz, x2, oy + 9, z2, stone));
  // Door
  const doorZ = oz;
  const doorX = Math.floor((ox + x2) / 2);
  ops.push(set(doorX, oy + 1, doorZ, 'air'));
  ops.push(set(doorX, oy + 2, doorZ, 'air'));
  ops.push(set(doorX, oy + 1, doorZ, 'oak_door'));
  // Windows
  for (const [x, z] of [
    [ox, Math.floor((oz + z2) / 2)],
    [x2, Math.floor((oz + z2) / 2)],
    [Math.floor((ox + x2) / 2), z2],
  ] as const) {
    ops.push(set(x, oy + 2, z, 'glass'));
    ops.push(set(x, oy + 6, z, 'glass'));
  }
  // Interior divider + stairs hole
  const midX = Math.floor((ox + x2) / 2);
  ops.push(fill(midX, oy + 1, oz + 1, midX, oy + 3, z2 - 1, wall));
  ops.push(fill(midX - 1, oy + 4, oz + 2, midX + 1, oy + 4, oz + 4, 'air'));
  // Furniture
  ops.push(set(ox + 2, oy + 1, oz + 2, 'red_bed'));
  ops.push(set(ox + 3, oy + 1, oz + 2, 'chest'));
  ops.push(set(ox + 2, oy + 1, oz + 4, 'crafting_table'));
  ops.push(set(ox + 2, oy + 1, oz + 5, 'furnace'));
  ops.push(set(x2 - 2, oy + 1, oz + 2, 'bookshelf'));
  ops.push(set(x2 - 2, oy + 5, oz + 2, 'red_bed'));
  ops.push(set(x2 - 3, oy + 5, oz + 2, 'chest'));
  // Lights
  ops.push(...ringTorches(ox + 1, oy + 3, oz + 1, x2 - 1, z2 - 1, 4));
  ops.push(...ringTorches(ox + 1, oy + 7, oz + 1, x2 - 1, z2 - 1, 4));
  // Garden path
  ops.push(fill(doorX, oy, oz - 3, doorX, oy, oz - 1, 'dirt_path'));
  return ops;
}

export function buildRoad(p: StructureParams): BuildOp[] {
  const mat = p.material || 'dirt_path';
  const len = Math.min(64, Math.max(4, Number(p.length || p.size || 16)));
  const width = Math.min(5, Math.max(1, Number(p.height || 3)));
  const facing = Number(p.facing ?? 0) % 4;
  const ox = Math.floor(p.originX);
  const oy = Math.floor(p.originY);
  const oz = Math.floor(p.originZ);
  const ops: BuildOp[] = [];
  const half = Math.floor(width / 2);
  for (let i = 0; i < len; i++) {
    let x = ox;
    let z = oz;
    if (facing === 0) z = oz + i;
    else if (facing === 1) x = ox - i;
    else if (facing === 2) z = oz - i;
    else x = ox + i;
    if (facing % 2 === 0) {
      ops.push(fill(x - half, oy - 1, z, x + half, oy - 1, z, 'cobblestone'));
      ops.push(fill(x - half, oy, z, x + half, oy, z, mat));
    } else {
      ops.push(fill(x, oy - 1, z - half, x, oy - 1, z + half, 'cobblestone'));
      ops.push(fill(x, oy, z - half, x, oy, z + half, mat));
    }
    if (i % 5 === 0) {
      ops.push(set(x + half + 1, oy + 1, z, 'torch'));
      ops.push(set(x - half - 1, oy + 1, z, 'torch'));
    }
  }
  return ops;
}

export function buildStairs(p: StructureParams): BuildOp[] {
  const mat = p.material || 'cobblestone';
  const steps = Math.min(32, Math.max(3, Number(p.height || p.size || 8)));
  const facing = Number(p.facing ?? 0) % 4;
  const ox = Math.floor(p.originX);
  const oy = Math.floor(p.originY);
  const oz = Math.floor(p.originZ);
  const ops: BuildOp[] = [];
  for (let i = 0; i < steps; i++) {
    let x = ox;
    let z = oz;
    if (facing === 0) z = oz + i;
    else if (facing === 1) x = ox - i;
    else if (facing === 2) z = oz - i;
    else x = ox + i;
    ops.push(fill(x - 1, oy + i, z, x + 1, oy + i, z, mat));
    if (i % 3 === 0) ops.push(set(x + 2, oy + i + 1, z, 'torch'));
  }
  return ops;
}

export function buildPlatform(p: StructureParams): BuildOp[] {
  const mat = p.material || 'smooth_stone';
  const side = Math.min(48, Math.max(5, Number(p.size || 15)));
  const clearH = Math.min(12, Math.max(3, Number(p.height || 5)));
  const ox = Math.floor(p.originX);
  const oy = Math.floor(p.originY);
  const oz = Math.floor(p.originZ);
  const half = Math.floor(side / 2);
  const x1 = ox - half;
  const z1 = oz - half;
  const x2 = ox + half;
  const z2 = oz + half;
  const ops: BuildOp[] = [];
  ops.push(fill(x1, oy + 1, z1, x2, oy + clearH, z2, 'air'));
  ops.push(fill(x1, oy, z1, x2, oy, z2, mat));
  ops.push(fill(x1, oy - 1, z1, x2, oy - 1, z2, 'stone'));
  ops.push(...ringTorches(x1, oy + 1, z1, x2, z2, 4));
  // Border wall 1 high
  ops.push(fill(x1, oy + 1, z1, x2, oy + 1, z1, mat));
  ops.push(fill(x1, oy + 1, z2, x2, oy + 1, z2, mat));
  ops.push(fill(x1, oy + 1, z1, x1, oy + 1, z2, mat));
  ops.push(fill(x2, oy + 1, z1, x2, oy + 1, z2, mat));
  return ops;
}

export function buildPyramid(p: StructureParams): BuildOp[] {
  const mat = p.material || 'sandstone';
  const base = Math.min(31, Math.max(5, Number(p.size || 11)));
  const ox = Math.floor(p.originX);
  const oy = Math.floor(p.originY);
  const oz = Math.floor(p.originZ);
  const ops: BuildOp[] = [];
  const layers = Math.floor(base / 2) + 1;
  for (let i = 0; i < layers; i++) {
    const s = base - i * 2;
    if (s < 1) break;
    const x1 = ox + i;
    const z1 = oz + i;
    const x2 = ox + i + s - 1;
    const z2 = oz + i + s - 1;
    ops.push(fill(x1, oy + i, z1, x2, oy + i, z2, mat));
  }
  ops.push(set(ox + Math.floor(base / 2), oy + layers, oz + Math.floor(base / 2), 'torch'));
  return ops;
}

export function buildLighthouse(p: StructureParams): BuildOp[] {
  const mat = p.material || 'stone_bricks';
  const h = Math.min(40, Math.max(10, Number(p.height || p.size || 20)));
  const ox = Math.floor(p.originX);
  const oy = Math.floor(p.originY);
  const oz = Math.floor(p.originZ);
  const ops: BuildOp[] = [];
  // Base
  ops.push(fill(ox - 2, oy - 1, oz - 2, ox + 2, oy - 1, oz + 2, 'cobblestone'));
  ops.push(fill(ox - 1, oy, oz - 1, ox + 1, oy + h - 3, oz + 1, mat, 'hollow'));
  // Floors every 4
  for (let y = oy; y < oy + h - 3; y += 4) {
    ops.push(fill(ox - 1, y, oz - 1, ox + 1, y, oz + 1, mat));
    ops.push(set(ox, y + 1, oz, 'ladder'));
  }
  // Ladder column
  for (let y = oy; y < oy + h - 2; y++) {
    ops.push(set(ox, y, oz, 'ladder'));
  }
  // Lantern room
  ops.push(fill(ox - 2, oy + h - 2, oz - 2, ox + 2, oy + h - 2, oz + 2, mat));
  ops.push(fill(ox - 2, oy + h - 1, oz - 2, ox + 2, oy + h + 1, oz + 2, 'glass', 'hollow'));
  ops.push(set(ox, oy + h, oz, 'glowstone'));
  ops.push(set(ox, oy + h + 1, oz, 'sea_lantern'));
  // Door
  ops.push(set(ox, oy + 1, oz - 1, 'air'));
  ops.push(set(ox, oy + 2, oz - 1, 'air'));
  ops.push(set(ox, oy + 1, oz - 1, 'oak_door'));
  return ops;
}

export function buildArena(p: StructureParams): BuildOp[] {
  const mat = p.material || 'stone_bricks';
  const r = Math.min(24, Math.max(6, Number(p.size || 12)));
  const wallH = Math.min(8, Math.max(3, Number(p.height || 5)));
  const ox = Math.floor(p.originX);
  const oy = Math.floor(p.originY);
  const oz = Math.floor(p.originZ);
  const ops: BuildOp[] = [];
  // Floor disk approx via square + border
  ops.push(fill(ox - r, oy - 1, oz - r, ox + r, oy - 1, oz + r, 'dirt'));
  ops.push(fill(ox - r, oy, oz - r, ox + r, oy, oz + r, 'sand'));
  // Outer walls
  ops.push(fill(ox - r - 1, oy, oz - r - 1, ox + r + 1, oy + wallH, oz + r + 1, mat, 'hollow'));
  // Clear interior air above floor
  ops.push(fill(ox - r, oy + 1, oz - r, ox + r, oy + wallH - 1, oz + r, 'air'));
  // Gates
  for (const [dx, dz] of [
    [0, -r - 1],
    [0, r + 1],
    [-r - 1, 0],
    [r + 1, 0],
  ] as const) {
    ops.push(set(ox + dx, oy + 1, oz + dz, 'air'));
    ops.push(set(ox + dx, oy + 2, oz + dz, 'air'));
  }
  // Corner towers
  for (const [cx, cz] of [
    [ox - r - 1, oz - r - 1],
    [ox + r + 1, oz - r - 1],
    [ox - r - 1, oz + r + 1],
    [ox + r + 1, oz + r + 1],
  ] as const) {
    ops.push(fill(cx, oy, cz, cx, oy + wallH + 2, cz, mat));
    ops.push(set(cx, oy + wallH + 3, cz, 'torch'));
  }
  // Center marker
  ops.push(set(ox, oy + 1, oz, 'glowstone'));
  ops.push(...ringTorches(ox - r, oy + 2, oz - r, ox + r, oz + r, 5));
  return ops;
}

export function buildFountain(p: StructureParams): BuildOp[] {
  const mat = p.material || 'stone_bricks';
  const s = Math.min(11, Math.max(5, Number(p.size || 7)));
  const ox = Math.floor(p.originX);
  const oy = Math.floor(p.originY);
  const oz = Math.floor(p.originZ);
  const half = Math.floor(s / 2);
  const ops: BuildOp[] = [];
  ops.push(fill(ox - half, oy - 1, oz - half, ox + half, oy - 1, oz + half, mat));
  ops.push(fill(ox - half, oy, oz - half, ox + half, oy, oz + half, mat, 'hollow'));
  ops.push(fill(ox - half + 1, oy, oz - half + 1, ox + half - 1, oy, oz + half - 1, 'water'));
  // Center pillar
  ops.push(fill(ox, oy, oz, ox, oy + 3, oz, mat));
  ops.push(set(ox, oy + 4, oz, 'water'));
  ops.push(set(ox, oy + 2, oz + 1, 'torch'));
  return ops;
}

export function buildWall(p: StructureParams): BuildOp[] {
  const mat = p.material || 'cobblestone';
  const side = Math.min(31, Math.max(7, Number(p.size || 15)));
  const h = Math.min(10, Math.max(3, Number(p.height || 4)));
  const ox = Math.floor(p.originX);
  const oy = Math.floor(p.originY);
  const oz = Math.floor(p.originZ);
  const half = Math.floor(side / 2);
  const x1 = ox - half;
  const z1 = oz - half;
  const x2 = ox + half;
  const z2 = oz + half;
  const ops: BuildOp[] = [];
  ops.push(fill(x1, oy, z1, x2, oy + h - 1, z2, mat, 'hollow'));
  // Battlement top outline
  ops.push(fill(x1, oy + h, z1, x2, oy + h, z2, mat, 'outline'));
  // Gate
  const gx = Math.floor((x1 + x2) / 2);
  ops.push(set(gx, oy + 1, z1, 'air'));
  ops.push(set(gx, oy + 2, z1, 'air'));
  ops.push(set(gx, oy + 1, z1, 'oak_door'));
  ops.push(...ringTorches(x1, oy + h, z1, x2, z2, 4));
  return ops;
}

export function buildHut(p: StructureParams): BuildOp[] {
  const mat = p.material || 'oak_planks';
  const s = Math.min(9, Math.max(5, Number(p.size || 5)));
  const ox = Math.floor(p.originX);
  const oy = Math.floor(p.originY);
  const oz = Math.floor(p.originZ);
  const x2 = ox + s - 1;
  const z2 = oz + s - 1;
  const ops: BuildOp[] = [];
  ops.push(fill(ox, oy, oz, x2, oy + 3, z2, mat, 'hollow'));
  ops.push(fill(ox, oy, oz, x2, oy, z2, mat));
  const doorZ = oz + Math.floor(s / 2);
  ops.push(set(ox, oy + 1, doorZ, 'air'));
  ops.push(set(ox, oy + 2, doorZ, 'air'));
  ops.push(set(ox, oy + 1, doorZ, 'oak_door'));
  ops.push(set(ox + 1, oy + 1, oz + 1, 'red_bed'));
  ops.push(set(ox + 2, oy + 1, oz + 1, 'chest'));
  ops.push(set(ox + 1, oy + 2, oz + 1, 'torch'));
  ops.push(set(x2 - 1, oy + 2, z2 - 1, 'torch'));
  return ops;
}

/** Small castle keep */
export function buildCastle(p: StructureParams): BuildOp[] {
  const mat = p.material || 'stone_bricks';
  const s = Math.min(25, Math.max(11, Number(p.size || 15)));
  const h = Math.min(12, Math.max(6, Number(p.height || 8)));
  const ox = Math.floor(p.originX);
  const oy = Math.floor(p.originY);
  const oz = Math.floor(p.originZ);
  const x2 = ox + s - 1;
  const z2 = oz + s - 1;
  const ops: BuildOp[] = [];
  // Outer wall
  ops.push(fill(ox, oy, oz, x2, oy + h - 1, z2, mat, 'hollow'));
  ops.push(fill(ox, oy, oz, x2, oy, z2, mat));
  // Courtyard clear
  ops.push(fill(ox + 1, oy + 1, oz + 1, x2 - 1, oy + h - 2, z2 - 1, 'air'));
  // Corner towers
  for (const [tx, tz] of [
    [ox, oz],
    [x2, oz],
    [ox, z2],
    [x2, z2],
  ] as const) {
    ops.push(fill(tx - 1, oy, tz - 1, tx + 1, oy + h + 2, tz + 1, mat, 'hollow'));
    ops.push(fill(tx - 1, oy + h + 3, tz - 1, tx + 1, oy + h + 3, tz + 1, mat, 'outline'));
    ops.push(set(tx, oy + h + 4, tz, 'torch'));
  }
  // Keep in center
  const cx1 = ox + Math.floor(s / 3);
  const cz1 = oz + Math.floor(s / 3);
  const cx2 = x2 - Math.floor(s / 3);
  const cz2 = z2 - Math.floor(s / 3);
  ops.push(fill(cx1, oy, cz1, cx2, oy + h + 1, cz2, mat, 'hollow'));
  ops.push(fill(cx1, oy + 4, cz1, cx2, oy + 4, cz2, mat));
  // Gate
  const gx = Math.floor((ox + x2) / 2);
  ops.push(set(gx, oy + 1, oz, 'air'));
  ops.push(set(gx, oy + 2, oz, 'air'));
  ops.push(set(gx, oy + 3, oz, 'air'));
  ops.push(set(gx, oy + 1, oz, 'oak_door'));
  ops.push(...ringTorches(ox + 1, oy + 2, oz + 1, x2 - 1, z2 - 1, 5));
  return ops;
}

/** Bresenham 3D line as setblocks (for lattice diagonals). */
function line3(
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  block: string
): BuildOp[] {
  const ops: BuildOp[] = [];
  let x = Math.floor(x0);
  let y = Math.floor(y0);
  let z = Math.floor(z0);
  const xEnd = Math.floor(x1);
  const yEnd = Math.floor(y1);
  const zEnd = Math.floor(z1);
  const dx = Math.abs(xEnd - x);
  const dy = Math.abs(yEnd - y);
  const dz = Math.abs(zEnd - z);
  const sx = x < xEnd ? 1 : -1;
  const sy = y < yEnd ? 1 : -1;
  const sz = z < zEnd ? 1 : -1;
  if (dx >= dy && dx >= dz) {
    let p1 = 2 * dy - dx;
    let p2 = 2 * dz - dx;
    for (let i = 0; i <= dx; i++) {
      ops.push(set(x, y, z, block));
      x += sx;
      if (p1 >= 0) {
        y += sy;
        p1 -= 2 * dx;
      }
      if (p2 >= 0) {
        z += sz;
        p2 -= 2 * dx;
      }
      p1 += 2 * dy;
      p2 += 2 * dz;
    }
  } else if (dy >= dx && dy >= dz) {
    let p1 = 2 * dx - dy;
    let p2 = 2 * dz - dy;
    for (let i = 0; i <= dy; i++) {
      ops.push(set(x, y, z, block));
      y += sy;
      if (p1 >= 0) {
        x += sx;
        p1 -= 2 * dy;
      }
      if (p2 >= 0) {
        z += sz;
        p2 -= 2 * dy;
      }
      p1 += 2 * dx;
      p2 += 2 * dz;
    }
  } else {
    let p1 = 2 * dy - dz;
    let p2 = 2 * dx - dz;
    for (let i = 0; i <= dz; i++) {
      ops.push(set(x, y, z, block));
      z += sz;
      if (p1 >= 0) {
        y += sy;
        p1 -= 2 * dz;
      }
      if (p2 >= 0) {
        x += sx;
        p2 -= 2 * dz;
      }
      p1 += 2 * dy;
      p2 += 2 * dx;
    }
  }
  return ops;
}

/** Hollow lattice leg segment: corner posts + rings + sparse X (fill-heavy). */
function latticeLegBox(
  lx: number,
  y0: number,
  lz: number,
  y1: number,
  side: number,
  mat: string,
  bars: string,
  dense = true
): BuildOp[] {
  const ops: BuildOp[] = [];
  const s = Math.max(3, side);
  const x0 = Math.floor(lx - s / 2);
  const z0 = Math.floor(lz - s / 2);
  const x1 = x0 + s - 1;
  const z1 = z0 + s - 1;
  // 4 vertical corner posts (2×2 if large)
  const pt = s >= 6 ? 1 : 0;
  ops.push(fill(x0, y0, z0, x0 + pt, y1, z0 + pt, mat));
  ops.push(fill(x1 - pt, y0, z0, x1, y1, z0 + pt, mat));
  ops.push(fill(x0, y0, z1 - pt, x0 + pt, y1, z1, mat));
  ops.push(fill(x1 - pt, y0, z1 - pt, x1, y1, z1, mat));
  // horizontal rings (top + bottom of segment)
  for (const y of [y0, y1]) {
    ops.push(fill(x0, y, z0, x1, y, z0, bars));
    ops.push(fill(x0, y, z1, x1, y, z1, bars));
    ops.push(fill(x0, y, z0, x0, y, z1, bars));
    ops.push(fill(x1, y, z0, x1, y, z1, bars));
  }
  // mid ring if tall segment
  if (y1 - y0 >= 4) {
    const ym = Math.floor((y0 + y1) / 2);
    ops.push(fill(x0, ym, z0, x1, ym, z0, bars));
    ops.push(fill(x0, ym, z1, x1, ym, z1, bars));
    ops.push(fill(x0, ym, z0, x0, ym, z1, bars));
    ops.push(fill(x1, ym, z0, x1, ym, z1, bars));
  }
  // one X per face (only dense / lower tower)
  if (dense && y1 - y0 >= 3) {
    const ym = Math.floor((y0 + y1) / 2);
    ops.push(...line3(x0, y0, z0, x1, ym, z0, bars));
    ops.push(...line3(x1, y0, z0, x0, ym, z0, bars));
  }
  return ops;
}

/** Circular arch on a horizontal axis along X at fixed z (or along Z at fixed x). */
function archSpan(
  axis: 'x' | 'z',
  a0: number,
  a1: number,
  yBase: number,
  fixed: number,
  archH: number,
  block: string
): BuildOp[] {
  const ops: BuildOp[] = [];
  const lo = Math.min(a0, a1);
  const hi = Math.max(a0, a1);
  const mid = (lo + hi) / 2;
  const half = Math.max(1, (hi - lo) / 2);
  for (let a = lo; a <= hi; a++) {
    const t = (a - mid) / half;
    const h = Math.max(0, Math.floor(archH * Math.sqrt(Math.max(0, 1 - t * t))));
    // pillars up to arch + arch stone
    for (let dy = 0; dy <= h; dy++) {
      if (axis === 'x') ops.push(set(a, yBase + dy, fixed, block));
      else ops.push(set(fixed, yBase + dy, a, block));
    }
    // thicken arch crown
    if (h >= 1) {
      if (axis === 'x') ops.push(set(a, yBase + h, fixed, block));
      else ops.push(set(fixed, yBase + h, a, block));
    }
  }
  // extra crown ring
  for (let a = lo; a <= hi; a++) {
    const t = (a - mid) / half;
    const h = Math.max(0, Math.floor(archH * Math.sqrt(Math.max(0, 1 - t * t))));
    if (h < archH * 0.85) continue;
    if (axis === 'x') ops.push(set(a, yBase + h + 1, fixed, block));
    else ops.push(set(fixed, yBase + h + 1, a, block));
  }
  return ops;
}

/**
 * High-fidelity Eiffel Tower.
 * Defaults 1:1 H=330 base=125.
 * quality:
 *  - lower-hd: ultra-dense base/arches (good for full 1:1)
 *  - dense: dense whole tower (best at half scale ~165)
 *  - standard: balanced
 * style: iron | copper | deepslate | gold
 */
export function buildEiffel(p: StructureParams): BuildOp[] {
  const H = Math.min(380, Math.max(48, Number(p.height || 330)));
  const base = Math.min(160, Math.max(28, Number(p.size || 125)));
  const quality = p.quality || (H <= 180 ? 'dense' : 'lower-hd');
  const { mat, bars, deck: deckMat, light } = eiffelMaterials(p.style, p.material, p.accent);
  const ox = Math.floor(p.originX);
  const oy = Math.floor(p.originY);
  const oz = Math.floor(p.originZ);
  const cx = ox + Math.floor(base / 2);
  const cz = oz + Math.floor(base / 2);
  const ops: BuildOp[] = [];

  const deck1 = Math.max(10, Math.round((H * 57) / 330));
  const deck2 = Math.max(deck1 + 12, Math.round((H * 115) / 330));
  const deck3 = Math.max(deck2 + 12, Math.round((H * 276) / 330));
  const lowerZone = Math.max(deck1 + 4, Math.floor(H / 3)); // ~lower 1/3

  const R0 = base / 2 - 2;
  const Rtip = Math.max(2.5, base * 0.025);
  const radius = (y: number): number => {
    const t = Math.min(1, Math.max(0, y / H));
    const e = Math.pow(t, 1.15);
    return Rtip + (R0 - Rtip) * (1 - e);
  };
  const legSide = (y: number): number => {
    const r = radius(y);
    const boost = quality === 'dense' || (quality === 'lower-hd' && y < lowerZone) ? 1.15 : 1;
    if (y < deck1) return Math.max(5, Math.floor(r * 0.3 * boost));
    if (y < deck2) return Math.max(4, Math.floor(r * 0.28 * boost));
    if (y < deck3) return Math.max(3, Math.floor(r * 0.34));
    return Math.max(3, Math.floor(r * 0.55));
  };

  // Plaza
  ops.push(fill(ox - 4, oy - 2, oz - 4, ox + base + 3, oy - 1, oz + base + 3, 'smooth_stone'));
  ops.push(fill(ox - 2, oy, oz - 2, ox + base + 1, oy, oz + base + 1, 'stone_bricks', 'outline'));
  // Paths from plaza mid-sides
  const mid = Math.floor(base / 2);
  ops.push(fill(ox + mid - 1, oy, oz - 6, ox + mid + 1, oy, oz - 1, 'dirt_path'));
  ops.push(fill(ox + mid - 1, oy, oz + base, ox + mid + 1, oy, oz + base + 5, 'dirt_path'));

  // Pedestal feet
  const rFoot = radius(0);
  for (const [sx, sz] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ] as const) {
    const lx = Math.round(cx + sx * rFoot);
    const lz = Math.round(cz + sz * rFoot);
    ops.push(fill(lx - 5, oy, lz - 5, lx + 5, oy + 3, lz + 5, mat));
    ops.push(fill(lx - 4, oy + 4, lz - 4, lx + 4, oy + 5, lz + 4, mat, 'hollow'));
    ops.push(set(lx, oy + 6, lz, light));
  }

  // ---- Legs + lattice ----
  for (let y = 0; y < H; ) {
    const inLower = y < lowerZone;
    const SEG =
      quality === 'dense'
        ? y < deck1
          ? 2
          : y < deck2
            ? 3
            : 4
        : quality === 'lower-hd'
          ? inLower
            ? 2
            : y < deck2
              ? 4
              : 6
          : y < deck1
            ? 3
            : y < deck2
              ? 4
              : 6;
    const y1 = Math.min(H - 1, y + SEG - 1);
    const r = radius(y);
    const side = legSide(y);
    const dense = quality === 'dense' || (quality === 'lower-hd' && inLower) || y < deck1;
    const legs: Array<[number, number]> = [
      [Math.round(cx - r), Math.round(cz - r)],
      [Math.round(cx + r), Math.round(cz - r)],
      [Math.round(cx - r), Math.round(cz + r)],
      [Math.round(cx + r), Math.round(cz + r)],
    ];
    for (const [lx, lz] of legs) {
      ops.push(...latticeLegBox(lx, oy + y, lz, oy + y1, side, mat, bars, dense));
    }

    // Extra vertical intermediate posts on lower third (P1 ultra-dense)
    if ((quality === 'dense' || quality === 'lower-hd') && y < lowerZone && side >= 5) {
      for (const [lx, lz] of legs) {
        const s = Math.max(3, side);
        const x0 = Math.floor(lx - s / 2);
        const z0 = Math.floor(lz - s / 2);
        const x1 = x0 + s - 1;
        const z1 = z0 + s - 1;
        const mx = Math.floor((x0 + x1) / 2);
        const mz = Math.floor((z0 + z1) / 2);
        ops.push(fill(mx, oy + y, z0, mx, oy + y1, z0, mat));
        ops.push(fill(mx, oy + y, z1, mx, oy + y1, z1, mat));
        ops.push(fill(x0, oy + y, mz, x0, oy + y1, mz, mat));
        ops.push(fill(x1, oy + y, mz, x1, oy + y1, mz, mat));
      }
    }

    // Inter-leg belts + X
    const doBrace =
      quality === 'dense'
        ? true
        : quality === 'lower-hd'
          ? y < lowerZone || y % 8 === 0
          : y < deck1 || (y < deck2 ? y % 8 === 0 : y % 12 === 0);
    if (doBrace && r > 6) {
      const [sw, se, nw, ne] = legs;
      ops.push(fill(sw[0], oy + y, sw[1], se[0], oy + y, se[1], mat));
      ops.push(fill(nw[0], oy + y, nw[1], ne[0], oy + y, ne[1], mat));
      ops.push(fill(sw[0], oy + y, sw[1], nw[0], oy + y, nw[1], mat));
      ops.push(fill(se[0], oy + y, se[1], ne[0], oy + y, ne[1], mat));
      const xEvery = quality === 'dense' ? 2 : quality === 'lower-hd' && y < lowerZone ? 3 : 6;
      if (y < deck2 && y % xEvery === 0) {
        ops.push(...line3(sw[0], oy + y, sw[1], se[0], oy + y1, se[1], bars));
        ops.push(...line3(se[0], oy + y, se[1], sw[0], oy + y1, sw[1], bars));
        ops.push(...line3(nw[0], oy + y, nw[1], ne[0], oy + y1, ne[1], bars));
        ops.push(...line3(ne[0], oy + y, ne[1], nw[0], oy + y1, nw[1], bars));
        if (quality === 'dense' || y < lowerZone) {
          ops.push(...line3(sw[0], oy + y, sw[1], nw[0], oy + y1, nw[1], bars));
          ops.push(...line3(nw[0], oy + y, nw[1], sw[0], oy + y1, sw[1], bars));
          ops.push(...line3(se[0], oy + y, se[1], ne[0], oy + y1, ne[1], bars));
          ops.push(...line3(ne[0], oy + y, ne[1], se[0], oy + y1, se[1], bars));
        }
      }
    }
    y += SEG;
  }

  // ---- Multi-layer base arches (P1 hero detail) ----
  {
    const r = radius(0);
    const archH = Math.floor(deck1 * 0.68);
    const layers =
      quality === 'dense' || quality === 'lower-hd' ? [0, 2, 4] : [0, 3];
    const sw: [number, number] = [Math.round(cx - r), Math.round(cz - r)];
    const se: [number, number] = [Math.round(cx + r), Math.round(cz - r)];
    const nw: [number, number] = [Math.round(cx - r), Math.round(cz + r)];
    const ne: [number, number] = [Math.round(cx + r), Math.round(cz + r)];
    for (const d of layers) {
      const inset = Math.floor(r * 0.1) + d;
      const h = Math.max(4, archH - d);
      const blk = d === 0 ? mat : bars;
      ops.push(...archSpan('x', sw[0] + inset, se[0] - inset, oy, sw[1] + inset, h, blk));
      ops.push(...archSpan('x', nw[0] + inset, ne[0] - inset, oy, nw[1] - inset, h, blk));
      ops.push(...archSpan('z', sw[1] + inset, nw[1] - inset, oy, sw[0] + inset, h, blk));
      ops.push(...archSpan('z', se[1] + inset, ne[1] - inset, oy, se[0] - inset, h, blk));
    }
    // Arch spandrel truss under deck1
    const yArchTop = oy + archH;
    ops.push(
      fill(sw[0], yArchTop, sw[1], se[0], Math.min(oy + deck1 - 1, yArchTop + 2), se[1], bars)
    );
    ops.push(
      fill(nw[0], yArchTop, nw[1], ne[0], Math.min(oy + deck1 - 1, yArchTop + 2), ne[1], bars)
    );
  }

  // ---- Decks ----
  const placeDeck = (dy: number, expand: number, fancy: boolean) => {
    const r = radius(dy);
    const hw = Math.floor(r + expand);
    ops.push(fill(cx - hw, oy + dy, cz - hw, cx + hw, oy + dy, cz + hw, deckMat));
    if (fancy && hw > 8) {
      const hole = Math.floor(hw * 0.22);
      ops.push(fill(cx - hole, oy + dy, cz - hole, cx + hole, oy + dy, cz + hole, 'air'));
      ops.push(
        fill(cx - hole, oy + dy, cz - hole, cx + hole, oy + dy, cz + hole, bars, 'outline')
      );
    }
    ops.push(
      fill(cx - hw - 1, oy + dy + 1, cz - hw - 1, cx + hw + 1, oy + dy + 2, cz + hw + 1, mat, 'hollow')
    );
    ops.push(
      fill(cx - hw - 1, oy + dy + 3, cz - hw - 1, cx + hw + 1, oy + dy + 3, cz + hw + 1, bars, 'outline')
    );
    const lightStep = quality === 'dense' ? 3 : 4;
    for (let i = -hw; i <= hw; i += lightStep) {
      ops.push(set(cx + i, oy + dy + 3, cz - hw - 1, light));
      ops.push(set(cx + i, oy + dy + 3, cz + hw + 1, light));
      ops.push(set(cx - hw - 1, oy + dy + 3, cz + i, light));
      ops.push(set(cx + hw + 1, oy + dy + 3, cz + i, light));
    }
    const under = dy - 3;
    if (under > 2) {
      const ru = Math.floor(radius(under));
      ops.push(fill(cx - ru, oy + under, cz - ru, cx + ru, oy + dy - 1, cz - ru, bars));
      ops.push(fill(cx - ru, oy + under, cz + ru, cx + ru, oy + dy - 1, cz + ru, bars));
      ops.push(fill(cx - ru, oy + under, cz - ru, cx - ru, oy + dy - 1, cz + ru, bars));
      ops.push(fill(cx + ru, oy + under, cz - ru, cx + ru, oy + dy - 1, cz + ru, bars));
      // diagonal under-deck
      if (quality !== 'standard') {
        ops.push(...line3(cx - ru, oy + under, cz - ru, cx + ru, oy + dy - 1, cz + ru, bars));
        ops.push(...line3(cx + ru, oy + under, cz - ru, cx - ru, oy + dy - 1, cz + ru, bars));
      }
    }
  };
  placeDeck(deck1, quality === 'dense' ? 5 : 4, true);
  placeDeck(deck2, 3, true);
  placeDeck(deck3, 2, false);

  // Elevator spine
  {
    const spine = Math.max(1, Math.floor(base * 0.02));
    ops.push(fill(cx - spine, oy, cz - spine, cx + spine, oy + deck3, cz + spine, bars, 'hollow'));
    ops.push(fill(cx, oy, cz - spine, cx, oy + deck3, cz - spine, 'ladder'));
  }

  // Spire
  const spireStep = quality === 'dense' ? 3 : 5;
  for (let y = deck3; y < H; y += spireStep) {
    const y1 = Math.min(H - 1, y + spireStep - 1);
    const r = Math.max(2, radius(y));
    const s = Math.max(3, Math.floor(r * (quality === 'dense' ? 1.2 : 1)));
    ops.push(...latticeLegBox(cx, oy + y, cz, oy + y1, s, mat, bars, quality === 'dense'));
  }
  const tipY = oy + H;
  ops.push(fill(cx - 1, tipY - 8, cz - 1, cx + 1, tipY - 1, cz + 1, mat));
  ops.push(set(cx, tipY, cz, mat));
  ops.push(set(cx, tipY + 1, cz, 'lightning_rod'));
  ops.push(set(cx, tipY + 2, cz, 'sea_lantern'));
  ops.push(set(cx, tipY + 3, cz, 'end_rod'));

  return ops;
}

const BUILDERS: Record<StructureTemplate, (p: StructureParams) => BuildOp[]> = {
  tower: buildTower,
  villa: buildVilla,
  road: buildRoad,
  stairs: buildStairs,
  platform: buildPlatform,
  pyramid: buildPyramid,
  lighthouse: buildLighthouse,
  arena: buildArena,
  fountain: buildFountain,
  wall: buildWall,
  hut: buildHut,
  castle: buildCastle,
  eiffel: buildEiffel,
};

export function listStructureTemplates(): StructureTemplate[] {
  return Object.keys(BUILDERS) as StructureTemplate[];
}

export function expandStructure(params: StructureParams): BuildOp[] {
  const t = params.template;
  const fn = BUILDERS[t];
  if (!fn) {
    throw new Error(`Unknown template: ${t}. Known: ${listStructureTemplates().join(', ')}`);
  }
  return fn(params);
}

/** Rough op count estimate for status */
export function estimateStructureOps(params: StructureParams): number {
  try {
    return expandStructure(params).length;
  } catch {
    return 0;
  }
}
