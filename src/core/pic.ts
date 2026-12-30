/** Bild als komprimierter Blob, bei Bedarf entpackt; hält nur wenige Bilder gleichzeitig im Speicher (wichtig auf dem iPhone) */
export class Pic {
  private static live: Pic[] = [];
  static limit = 14;
  private bmp: ImageBitmap | null = null;
  private wait: Promise<ImageBitmap> | null = null;
  constructor(readonly blob: Blob) {}
  static async from(c: HTMLCanvasElement, q = 0.93): Promise<Pic> {
    const b = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', q));
    if (!b) throw new Error('Bild konnte nicht gespeichert werden');
    return new Pic(b);
  }
  /** sofort verfügbar? */
  get now(): ImageBitmap | null {
    if (this.bmp) this.touch();
    return this.bmp;
  }
  get(): Promise<ImageBitmap> {
    if (this.bmp) { this.touch(); return Promise.resolve(this.bmp); }
    return (this.wait ??= createImageBitmap(this.blob).then((b) => {
      this.bmp = b;
      this.wait = null;
      Pic.live.push(this);
      while (Pic.live.length > Pic.limit) { const o = Pic.live.shift()!; o.bmp?.close(); o.bmp = null; }
      return b;
    }));
  }
  /** kleine Fassung, gehört dem Aufrufer */
  async small(w: number, h: number): Promise<ImageBitmap> {
    const b = await createImageBitmap(this.bmp ?? this.blob, { resizeWidth: w, resizeHeight: h, resizeQuality: 'medium' });
    if (b.width === w) return b;
    // ältere Safari-Versionen übergehen die Größenangabe
    const c = makeCanvas(w, h);
    c.getContext('2d')!.drawImage(b, 0, 0, w, h);
    b.close();
    return createImageBitmap(c);
  }
  private touch() {
    const i = Pic.live.indexOf(this);
    if (i >= 0 && i < Pic.live.length - 1) { Pic.live.splice(i, 1); Pic.live.push(this); }
  }
}
export const makeCanvas = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
export const toCanvas = (b: ImageBitmap | HTMLCanvasElement) => { const c = makeCanvas(b.width, b.height); c.getContext('2d', { willReadFrequently: true })!.drawImage(b, 0, 0); return c; };
