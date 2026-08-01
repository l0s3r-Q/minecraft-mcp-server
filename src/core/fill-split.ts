export interface BlockVolume {
  x1: number;
  y1: number;
  z1: number;
  x2: number;
  y2: number;
  z2: number;
}

export interface FillChunk extends BlockVolume {
  volume: number;
}

const FILL_VOLUME_LIMIT = 32768;

function order(a: number, b: number): [number, number] {
  return a <= b ? [a, b] : [b, a];
}

export function volumeOf(v: BlockVolume): number {
  const [x1, x2] = order(v.x1, v.x2);
  const [y1, y2] = order(v.y1, v.y2);
  const [z1, z2] = order(v.z1, v.z2);
  return (x2 - x1 + 1) * (y2 - y1 + 1) * (z2 - z1 + 1);
}

/**
 * Split an axis-aligned box into chunks whose block count is <= 32768.
 * Prefer slicing along X then Z, keeping full Y span when possible.
 */
export function splitFillVolume(region: BlockVolume, maxVolume = FILL_VOLUME_LIMIT): FillChunk[] {
  if (maxVolume < 1) {
    throw new Error('maxVolume must be >= 1');
  }

  const [x1, x2] = order(region.x1, region.x2);
  const [y1, y2] = order(region.y1, region.y2);
  const [z1, z2] = order(region.z1, region.z2);

  const height = y2 - y1 + 1;
  const depth = z2 - z1 + 1;
  const width = x2 - x1 + 1;
  const total = width * height * depth;

  if (total <= maxVolume) {
    return [{ x1, y1, z1, x2, y2, z2, volume: total }];
  }

  // Max cells in one XZ slab for full height
  const maxLayerCells = Math.floor(maxVolume / height);
  if (maxLayerCells < 1) {
    // Height alone exceeds limit: slice Y as well
    return splitByY({ x1, y1, z1, x2, y2, z2 }, maxVolume);
  }

  // Prefer square-ish tiles on XZ
  let tile = Math.floor(Math.sqrt(maxLayerCells));
  if (tile < 1) tile = 1;
  while (tile > 1 && tile * tile > maxLayerCells) {
    tile -= 1;
  }

  // Grow tile on one axis if possible
  let tileX = tile;
  let tileZ = Math.min(depth, Math.floor(maxLayerCells / tileX));
  if (tileZ < 1) {
    tileZ = 1;
    tileX = Math.min(width, maxLayerCells);
  }

  const chunks: FillChunk[] = [];
  for (let x = x1; x <= x2; x += tileX) {
    const xe = Math.min(x2, x + tileX - 1);
    const spanX = xe - x + 1;
    const maxZForX = Math.floor(maxLayerCells / spanX);
    const stepZ = Math.max(1, Math.min(tileZ, maxZForX));
    for (let z = z1; z <= z2; z += stepZ) {
      const ze = Math.min(z2, z + stepZ - 1);
      const vol = spanX * height * (ze - z + 1);
      if (vol > maxVolume) {
        // Fallback: slice Y for this column
        chunks.push(...splitByY({ x1: x, y1, z1: z, x2: xe, y2, z2: ze }, maxVolume));
      } else {
        chunks.push({ x1: x, y1, z1: z, x2: xe, y2, z2: ze, volume: vol });
      }
    }
  }
  return chunks;
}

function splitByY(region: BlockVolume, maxVolume: number): FillChunk[] {
  const [x1, x2] = order(region.x1, region.x2);
  const [y1, y2] = order(region.y1, region.y2);
  const [z1, z2] = order(region.z1, region.z2);
  const base = (x2 - x1 + 1) * (z2 - z1 + 1);
  const maxH = Math.max(1, Math.floor(maxVolume / base));
  const chunks: FillChunk[] = [];
  for (let y = y1; y <= y2; y += maxH) {
    const ye = Math.min(y2, y + maxH - 1);
    const volume = base * (ye - y + 1);
    chunks.push({ x1, y1: y, z1, x2, y2: ye, z2, volume });
  }
  return chunks;
}

export function formatFillCommand(
  chunk: BlockVolume,
  block: string,
  mode = ''
): string {
  const [x1, x2] = order(chunk.x1, chunk.x2);
  const [y1, y2] = order(chunk.y1, chunk.y2);
  const [z1, z2] = order(chunk.z1, chunk.z2);
  const base = `/fill ${x1} ${y1} ${z1} ${x2} ${y2} ${z2} ${block}`;
  return mode.trim() ? `${base} ${mode.trim()}` : base;
}
