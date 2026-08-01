export type QueueTask<T> = () => Promise<T>;

export interface QueueStatus {
  pending: number;
  running: boolean;
  lastError: string | null;
  lastTaskName: string | null;
  cancelled: boolean;
}

/**
 * Global serial action queue so world-mutating bot ops don't interleave.
 *
 * Supports re-entrant enqueue: if a task already running on this queue
 * enqueues another task (e.g. build-blueprint → setblock/fill), the nested
 * work runs immediately instead of deadlocking on the serial chain.
 */
export class ActionQueue {
  private chain: Promise<unknown> = Promise.resolve();
  private pending = 0;
  private running = false;
  /** >0 while executing a task (including nested re-entrant tasks). */
  private depth = 0;
  private lastError: string | null = null;
  private lastTaskName: string | null = null;
  private cancelled = false;

  getStatus(): QueueStatus {
    return {
      pending: this.pending,
      running: this.running,
      lastError: this.lastError,
      lastTaskName: this.lastTaskName,
      cancelled: this.cancelled,
    };
  }

  resetCancel(): void {
    this.cancelled = false;
  }

  cancel(): void {
    this.cancelled = true;
  }

  /**
   * Recover from a stuck/cancelled state so later tools can run.
   * Orphaned in-flight promises are abandoned; the serial chain is reopened.
   */
  forceReset(): void {
    this.cancelled = false;
    this.pending = 0;
    this.running = false;
    this.depth = 0;
    this.lastError = null;
    this.chain = Promise.resolve();
  }

  isCancelled(): boolean {
    return this.cancelled;
  }

  enqueue<T>(name: string, task: QueueTask<T>): Promise<T> {
    // Nested call from within a currently executing task — run inline.
    if (this.depth > 0) {
      return this.runInline(name, task);
    }

    this.pending += 1;
    const run = async (): Promise<T> => {
      this.pending -= 1;
      if (this.cancelled) {
        throw new Error(`Action cancelled before start: ${name}`);
      }
      this.running = true;
      this.lastTaskName = name;
      this.depth += 1;
      try {
        const result = await task();
        this.lastError = null;
        return result;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.lastError = message;
        throw err;
      } finally {
        this.depth = Math.max(0, this.depth - 1);
        this.running = this.pending > 0 || this.depth > 0;
      }
    };

    const result = this.chain.then(run, run) as Promise<T>;
    // Keep chain alive even if a task fails
    this.chain = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  }

  private async runInline<T>(name: string, task: QueueTask<T>): Promise<T> {
    if (this.cancelled) {
      throw new Error(`Action cancelled before start: ${name}`);
    }
    this.lastTaskName = name;
    this.depth += 1;
    this.running = true;
    try {
      const result = await task();
      this.lastError = null;
      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.lastError = message;
      throw err;
    } finally {
      this.depth = Math.max(0, this.depth - 1);
      this.running = this.pending > 0 || this.depth > 0;
    }
  }
}
