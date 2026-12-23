import { grow, GrowInput } from './grow';

self.onmessage = (e: MessageEvent<{ id: number; g: GrowInput }>) => {
  const h = grow(e.data.g);
  (self as unknown as Worker).postMessage({ id: e.data.id, h }, [h.pos.buffer, h.att.buffer, h.idx.buffer, h.first.buffer, h.grid.buffer, h.root.buffer]);
};
