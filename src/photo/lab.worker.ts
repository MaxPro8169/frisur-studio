import type { Head } from '../core/head';
import { develop, Job } from './develop';

let head: Head;
self.onmessage = (e: MessageEvent<{ head?: Head; job?: Job }>) => {
  if (e.data.head) { head = e.data.head; return; }
  const r = develop(e.data.job!, head), own = [r.photo.buffer, r.hair.buffer, r.skin.buffer, r.body.buffer];
  if (r.plate) own.push(r.plate.buffer);
  (self as unknown as Worker).postMessage(r, own as Transferable[]);
};
