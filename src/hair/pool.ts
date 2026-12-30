import type { GrowInput, Hair } from './grow';

/** Haare wachsen in Teilen auf mehreren Kernen. Jeder Teil ist eine gleichmäßige Stichprobe, schon wenige ergeben ein ganzes Bild. */
export const PARTS = 4;
interface Job { id: number; g: GrowInput; part: number }

export class Grower {
  private free: Worker[] = [];
  private jobs: Job[] = [];
  private id = 0;
  private on: ((h: Hair, part: number) => void) | null = null;
  private end: ((ok: boolean) => void) | null = null;
  private left = 0;

  constructor(n = Math.min(PARTS, Math.max(1, (navigator.hardwareConcurrency || 4) - 1))) {
    for (let i = 0; i < n; i++) {
      const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<{ id: number; h: Hair }>) => {
        const j = (w as Worker & { job?: Job }).job;
        this.free.push(w);
        if (e.data.id === this.id && j) { this.on?.(e.data.h, j.part); if (!--this.left) this.finish(true); }
        this.next();
      };
      w.onerror = (e) => { console.error(e.message); this.free.push(w); this.finish(false); this.next(); };
      this.free.push(w);
    }
  }
  private finish(ok: boolean) { const f = this.end; this.end = null; f?.(ok); }
  private next() {
    while (this.free.length && this.jobs.length) {
      const w = this.free.pop()! as Worker & { job?: Job }, j = this.jobs.shift()!;
      w.job = j;
      w.postMessage({ id: j.id, g: { ...j.g, part: j.part, parts: PARTS } });
    }
  }
  /** Neuer Auftrag; ein noch laufender älterer wird verworfen (liefert dann false) */
  grow(g: GrowInput, on: (h: Hair, part: number) => void): Promise<boolean> {
    this.finish(false);
    this.id++;
    this.on = on;
    this.left = PARTS;
    this.jobs = Array.from({ length: PARTS }, (_, part) => ({ id: this.id, g, part }));
    return new Promise((ok) => { this.end = ok; this.next(); });
  }
}
