import type { GrowInput, Hair } from './grow';

/** Haare außerhalb des Bedien-Threads wachsen lassen */
export class Grower {
  private w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  private n = 0;
  private wait = new Map<number, { ok: (h: Hair) => void; no: (e: Error) => void }>();
  constructor() {
    this.w.onmessage = (e) => { this.wait.get(e.data.id)?.ok(e.data.h); this.wait.delete(e.data.id); };
    this.w.onerror = (e) => { for (const p of this.wait.values()) p.no(new Error(e.message)); this.wait.clear(); };
  }
  grow(g: GrowInput): Promise<Hair> {
    const id = ++this.n;
    return new Promise((ok, no) => { this.wait.set(id, { ok, no }); this.w.postMessage({ id, g }); });
  }
  stop() { this.w.terminate(); }
}
