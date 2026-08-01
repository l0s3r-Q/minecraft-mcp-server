import fs from 'node:fs';
import path from 'node:path';

export interface PersistentFacts {
  shelterOrigin?: { x1: number; y1: number; z1: number };
  lastFollowTarget?: string;
  homeName?: string;
  updatedAt?: number;
  [key: string]: unknown;
}

/**
 * Tiny JSON facts file so "home" and other agent memories survive restarts.
 */
export class MemoryStore {
  private filePath: string;
  private data: PersistentFacts = {};

  constructor(batchRoot: string, username: string) {
    const dir = path.join(batchRoot, '.minecraft-mcp-memory');
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch {
      /* ignore */
    }
    const safe = username.replace(/[^\w.-]+/g, '_') || 'bot';
    this.filePath = path.join(dir, `${safe}.json`);
    this.load();
  }

  private load(): void {
    try {
      if (fs.existsSync(this.filePath)) {
        this.data = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as PersistentFacts;
      }
    } catch {
      this.data = {};
    }
  }

  save(): void {
    try {
      this.data.updatedAt = Date.now();
      fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), 'utf8');
    } catch {
      /* ignore disk errors */
    }
  }

  getAll(): PersistentFacts {
    return { ...this.data };
  }

  merge(facts: Record<string, unknown>): void {
    let dirty = false;
    const durable = new Set([
      'shelterOrigin',
      'lastFollowTarget',
      'homeName',
      'hasShelter',
      'bedPos',
      'lastFlat',
      'lastPillar',
      'lastMinePos',
      'waypoints',
      'hasFarm',
      'farmOrigin',
    ]);
    for (const [k, v] of Object.entries(facts)) {
      if (v === undefined) continue;
      if (durable.has(k)) {
        this.data[k] = v as never;
        dirty = true;
      }
    }
    if (dirty) this.save();
  }

  get path(): string {
    return this.filePath;
  }
}
