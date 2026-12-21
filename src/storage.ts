import type { HairParams } from './hair/hair';
import { poseOf, Scan, View } from './scan/reconstruct';

/* IndexedDB: bleibt nur auf diesem Gerät, wird nirgendwo hochgeladen. Fehler werden still ignoriert. */

const DB = 'frisur-studio';
let dbp: Promise<IDBDatabase | null> | null = null;

function db(): Promise<IDBDatabase | null> {
  if (dbp) return dbp;
  dbp = new Promise((res) => {
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore('kv');
        r.result.createObjectStore('fav', { keyPath: 'id' });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => res(null);
    } catch {
      res(null);
    }
  });
  return dbp;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  return db().then(
    (d) =>
      new Promise((res) => {
        if (!d) return res(null);
        try {
          const r = fn(d.transaction(store, mode).objectStore(store));
          r.onsuccess = () => res(r.result);
          r.onerror = () => res(null);
        } catch {
          res(null);
        }
      }),
  );
}

interface StoredScan {
  pts: number[];
  views: { blob: Blob; pix: number[]; label: string }[];
  frames: number;
  createdAt: number;
}

const toBlob = (c: HTMLCanvasElement) => new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/jpeg', 0.92));

export async function saveScan(scan: Scan) {
  const s: StoredScan = {
    pts: Array.from(scan.pts),
    views: await Promise.all(scan.views.map(async (v) => ({ blob: await toBlob(v.canvas), pix: Array.from(v.pix), label: v.label }))),
    frames: scan.frames,
    createdAt: scan.createdAt,
  };
  await tx('kv', 'readwrite', (st) => st.put(s, 'scan'));
}

export async function loadScan(): Promise<Scan | null> {
  const s = (await tx<StoredScan>('kv', 'readonly', (st) => st.get('scan'))) as StoredScan | null;
  if (!s || !s.pts) return null;
  const views: View[] = [];
  for (const v of s.views) {
    const bmp = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = URL.createObjectURL(v.blob);
    });
    const c = document.createElement('canvas');
    c.width = bmp.naturalWidth;
    c.height = bmp.naturalHeight;
    c.getContext('2d')!.drawImage(bmp, 0, 0);
    const pix = new Float32Array(v.pix);
    views.push({ canvas: c, pix, ...poseOf(pix), label: v.label });
  }
  return { pts: new Float32Array(s.pts), views, frames: s.frames, createdAt: s.createdAt };
}

export const deleteScan = () => tx('kv', 'readwrite', (st) => st.delete('scan'));

export async function saveKV(key: string, value: unknown) {
  await tx('kv', 'readwrite', (st) => st.put(value, key));
}
export async function loadKV<T>(key: string): Promise<T | null> {
  return (await tx<T>('kv', 'readonly', (st) => st.get(key))) as T | null;
}

export interface Favorite {
  id: string;
  name: string;
  styleId: string;
  params: HairParams;
  thumb: string;
  createdAt: number;
}

export const saveFav = (f: Favorite) => tx('fav', 'readwrite', (st) => st.put(f));
export const deleteFav = (id: string) => tx('fav', 'readwrite', (st) => st.delete(id));
export async function listFavs(): Promise<Favorite[]> {
  const r = (await tx<Favorite[]>('fav', 'readonly', (st) => st.getAll())) as Favorite[] | null;
  return (r ?? []).sort((a, b) => b.createdAt - a.createdAt);
}
