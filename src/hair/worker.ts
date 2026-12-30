import { grow, GrowInput } from './grow';

self.onmessage = (e: MessageEvent<{ id: number; g: GrowInput }>) => {
  const h = grow(e.data.g), own = [h.pos.buffer, h.att.buffer, h.idx.buffer, h.first.buffer];
  if (h.grid) own.push(h.grid.buffer);
  if (h.root) own.push(h.root.buffer);
  (self as unknown as Worker).postMessage({ id: e.data.id, h }, own as Transferable[]);
};
