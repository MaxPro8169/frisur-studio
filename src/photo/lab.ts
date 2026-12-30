import type { Head } from '../core/head';
import { develop, Done, Job } from './develop';

/** Dunkelkammer: entwickelt mehrere Ansichten gleichzeitig auf eigenen Kernen */
export class Lab {
  private free: Worker[] = [];
  private all: Worker[] = [];
  private wait: (() => void)[] = [];
  constructor(private head: Head, n = Math.min(3, Math.max(1, (navigator.hardwareConcurrency || 4) - 1))) {
    try {
      for (let i = 0; i < n; i++) {
        const w = new Worker(new URL('./lab.worker.ts', import.meta.url), { type: 'module' });
        w.postMessage({ head });
        this.all.push(w); this.free.push(w);
      }
    } catch (e) { console.error(e); }
  }
  async run(job: Job): Promise<Done> {
    if (!this.all.length) return develop(job, this.head);
    while (!this.free.length) await new Promise<void>((ok) => this.wait.push(ok));
    const w = this.free.pop()!;
    try {
      return await new Promise<Done>((ok, no) => {
        w.onmessage = (e: MessageEvent<Done>) => ok(e.data);
        w.onerror = (e) => no(new Error(e.message));
        w.postMessage({ job }, [job.rgba.buffer]);
      });
    } finally { this.free.push(w); this.wait.shift()?.(); }
  }
  close() { this.all.forEach((w) => w.terminate()); }
}
