import { PipelineError } from "../acpqe/contracts.js";

type Task = { key: string | null; start: () => void };
/** FIFO per session; a queued exclusive task is a barrier to newer sessions.
 * All work is admitted before acquiring the session slot. No nested acquisitions.
 */
export class SessionScheduler {
  private readonly pending: Task[] = [];
  private readonly active = new Set<string>();
  private exclusive = false;
  constructor(private readonly maxActive = 8, private readonly maxPending = 32) {
    if (!Number.isInteger(maxActive) || maxActive < 1 || !Number.isInteger(maxPending) || maxPending < 1) throw new Error("INVALID_QUEUE_LIMIT");
  }
  get stats() {
    return { active_sessions: this.active.size, waiting_sessions: this.pending.filter(t => t.key !== null).length, exclusive_active: this.exclusive, exclusive_waiting: this.pending.filter(t => t.key === null).length, max_active_sessions: this.maxActive, max_pending: this.maxPending };
  }
  runSession<T>(key: string, fn: () => T | Promise<T>): Promise<T> { return this.enqueue(key, fn); }
  runExclusive<T>(fn: () => T | Promise<T>): Promise<T> { return this.enqueue(null, fn); }
  private enqueue<T>(key: string | null, fn: () => T | Promise<T>): Promise<T> {
    if (this.pending.length >= this.maxPending) return Promise.reject(new PipelineError("SESSION_QUEUE_FULL"));
    return new Promise<T>((resolve, reject) => {
      this.pending.push({ key, start: () => {
        if (key === null) this.exclusive = true; else this.active.add(key);
        void Promise.resolve().then(fn).then(resolve, reject).finally(() => {
          if (key === null) this.exclusive = false; else this.active.delete(key);
          this.pump();
        });
      }});
      this.pump();
    });
  }
  private pump(): void {
    if (this.exclusive) return;
    // Scan only before first exclusive task, never bypass an older task for same key.
    for (let i = 0; i < this.pending.length;) {
      const task = this.pending[i];
      if (task.key === null) {
        if (i === 0 && this.active.size === 0) {
          this.pending.splice(0, 1); task.start();
        }
        return;
      }
      if (this.active.size >= this.maxActive) return;
      if (this.active.has(task.key)) { i++; continue; }
      this.pending.splice(i, 1); task.start();
    }
  }
}
/** One model call at a time, including auxiliary audio/image jobs. */
export class InferenceQueue {
  private active = false;
  private readonly pending: (() => void)[] = [];
  private completed = 0;
  private failed = 0;
  private rejected = 0;
  constructor(private readonly maxPending = 8) {
    if (!Number.isInteger(maxPending) || maxPending < 1) throw new Error("INVALID_QUEUE_LIMIT");
  }
  get stats() { return { active: Number(this.active), waiting: this.pending.length, concurrency: 1, max_pending: this.maxPending, completed: this.completed, failed: this.failed, rejected: this.rejected }; }
  run<T>(fn: (waitMs: number) => T | Promise<T>): Promise<T> {
    if (this.pending.length >= this.maxPending) {
      this.rejected++;
      return Promise.reject(new PipelineError("INFERENCE_QUEUE_FULL"));
    }
    const queued = performance.now();
    return new Promise<T>((resolve, reject) => {
      this.pending.push(() => {
        this.active = true;
        const wait = Math.max(0, performance.now() - queued);
        void Promise.resolve().then(() => fn(wait)).then(value => { this.completed++; resolve(value); }, err => { this.failed++; reject(err); }).finally(() => { this.active = false; this.pump(); });
      });
      this.pump();
    });
  }
  private pump(): void {
    if (!this.active) this.pending.shift()?.();
  }
}
