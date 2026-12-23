import { Pic } from './core/pic';
import type { Scan } from './scan/build';

/** Lokaler Speicher auf dem Gerät. Nichts verlässt den Browser. */
const open = () => new Promise<IDBDatabase>((ok, no) => {
  const r = indexedDB.open('frisur-studio-2', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('scan'); r.result.createObjectStore('thumb'); };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
let db: Promise<IDBDatabase> | null = null;
async function tx<T>(store: string, mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await (db ??= open());
  return new Promise((ok, no) => {
    const t = d.transaction(store, mode), r = f(t.objectStore(store));
    t.oncomplete = () => ok(r.result);
    t.onerror = t.onabort = () => no(t.error ?? r.error);
  });
}
type Raw = Omit<Scan, 'frames'> & { frames: (Omit<Scan['frames'][number], 'photo' | 'plate'> & { photo: ArrayBuffer; plate: ArrayBuffer | null })[] };

export async function saveScan(s: Scan): Promise<void> {
  // ArrayBuffer statt Blob: ältere Safari-Versionen speichern Blobs unzuverlässig
  const frames = await Promise.all(s.frames.map(async (f) => ({ ...f, photo: await f.photo.blob.arrayBuffer(), plate: f.plate === f.photo ? null : await f.plate.blob.arrayBuffer() })));
  await tx('thumb', 'readwrite', (q) => q.clear());
  await tx('scan', 'readwrite', (q) => q.put({ ...s, frames } satisfies Raw, 'last'));
}
export async function loadScan(): Promise<Scan | null> {
  try {
    const r = await tx<Raw | undefined>('scan', 'readonly', (q) => q.get('last'));
    if (!r) return null;
    const pic = (b: ArrayBuffer) => new Pic(new Blob([b], { type: 'image/jpeg' }));
    return { ...r, frames: r.frames.map((f) => { const photo = pic(f.photo); return { ...f, photo, plate: f.plate ? pic(f.plate) : photo }; }) };
  } catch { return null; }
}
export async function dropScan() { await tx('scan', 'readwrite', (q) => q.clear()); await tx('thumb', 'readwrite', (q) => q.clear()); }
export const saveThumb = (k: string, b: Blob) => b.arrayBuffer().then((a) => tx('thumb', 'readwrite', (q) => q.put(a, k))).catch(() => undefined);
export const loadThumb = (k: string) => tx<ArrayBuffer | undefined>('thumb', 'readonly', (q) => q.get(k)).then((a) => (a ? new Blob([a], { type: 'image/jpeg' }) : null)).catch(() => null);

export const prefs = {
  get<T>(k: string, d: T): T { try { const v = localStorage.getItem('fs2.' + k); return v === null ? d : (JSON.parse(v) as T); } catch { return d; } },
  set(k: string, v: unknown) { try { localStorage.setItem('fs2.' + k, JSON.stringify(v)); } catch { /* voll oder gesperrt */ } },
};
