import type { Viewer } from './viewer';

const wrap = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;
const MARK: [number, string][] = [[0, 'vorn'], [90, 'rechts'], [180, 'hinten'], [-90, 'links']];

/** Kamm als Drehregler: jede Zinke ist ein Foto */
export function comb(el: HTMLElement, v: Viewer) {
  const c = el.querySelector('canvas')!, g = c.getContext('2d')!;
  let w = 0;
  const draw = () => {
    const h = 58, r = Math.min(3, devicePixelRatio || 1);
    w = el.clientWidth;
    if (!w) return;
    if (c.width !== Math.round(w * r)) { c.width = Math.round(w * r); c.height = h * r; }
    g.setTransform(r, 0, 0, r, 0, 0);
    g.clearRect(0, 0, w, h);
    const pp = PX(), ink = '#15191c';
    g.fillStyle = ink;
    // Kammrücken
    g.beginPath(); g.roundRect(-20, 6, w + 40, 9, 4); g.fill();
    for (let k = -180; k < 180; k += 7.5) {
      const d = wrap(k - v.angle);
      let x = w / 2 + d * pp;
      if (x < -6 || x > w + 6) continue;
      x = Math.round(x);
      const have = v.full || (k >= v.min - 4 && k <= v.max + 4), big = k % 45 === 0, near = Math.max(0, 1 - Math.abs(d) / 9);
      g.globalAlpha = (have ? 1 : 0.16) * Math.min(1, Math.min(x + 10, w - x + 10) / 60);
      g.fillStyle = ink;
      g.beginPath(); g.roundRect(x - 1.5, 13, 3, (big ? 22 : 16) + near * 5, 1.5); g.fill();
    }
    g.globalAlpha = 1;
    g.font = '600 13px "Sofia Sans Variable", sans-serif';
    g.textAlign = 'center';
    for (const [a, t] of MARK) {
      const x = w / 2 + wrap(a - v.angle) * pp;
      if (x < 24 || x > w - 24) continue;
      g.fillStyle = v.full || (a >= v.min - 8 && a <= v.max + 8) ? '#4c565c' : '#a9b2b7';
      g.fillText(t, x, 53);
    }
    g.fillStyle = '#d02f3e';
    g.beginPath(); g.roundRect(w / 2 - 2, 1, 4, 40, 2); g.fill();
    el.setAttribute('aria-valuenow', String(Math.round(v.angle)));
    el.setAttribute('aria-valuetext', `${Math.abs(Math.round(v.angle))} Grad ${v.angle > 3 ? 'nach rechts' : v.angle < -3 ? 'nach links' : ''}`);
  };
  const PX = () => Math.max(2.4, w / 230);
  let x0: number | null = null, a0 = 0;
  el.addEventListener('pointerdown', (e) => { v.stop(); x0 = e.clientX; a0 = v.angle; el.setPointerCapture(e.pointerId); });
  el.addEventListener('pointermove', (e) => { if (x0 !== null) v.angle = a0 - (e.clientX - x0) / PX(); });
  const end = (e: PointerEvent) => {
    if (x0 !== null && Math.abs(e.clientX - x0) < 4) { const r = el.getBoundingClientRect(); v.turnTo(a0 + (e.clientX - r.left - r.width / 2) / PX()); }
    x0 = null;
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', () => (x0 = null));
  el.addEventListener('keydown', (e) => {
    const s = { ArrowLeft: -7.5, ArrowRight: 7.5, PageUp: 45, PageDown: -45 }[e.key];
    if (s) { v.angle += s; e.preventDefault(); } else if (e.key === 'Home') { v.turnTo(0); e.preventDefault(); }
  });
  new ResizeObserver(draw).observe(el);
  return draw;
}

/** Drehen direkt auf dem Foto, Zoom mit zwei Fingern / Mausrad / Doppeltipp */
export function gestures(box: HTMLElement, canvas: HTMLElement, v: Viewer, split: (x: number | null) => boolean) {
  let z = 1, px = 0, py = 0;
  const pts = new Map<number, { x: number; y: number }>();
  let start: { a: number; x: number; y: number; d: number; z: number; px: number; py: number; split: boolean; moved: boolean } | null = null, tap = 0;
  const put = () => {
    z = Math.min(5, Math.max(1, z));
    const r = box.getBoundingClientRect(), mx = ((z - 1) * r.width) / 2, my = ((z - 1) * r.height) / 2;
    px = Math.min(mx, Math.max(-mx, px)); py = Math.min(my, Math.max(-my, py));
    canvas.style.transform = z > 1 ? `translate(${px}px,${py}px) scale(${z})` : '';
  };
  const mid = () => { const p = [...pts.values()]; return { x: p.reduce((s, q) => s + q.x, 0) / p.length, y: p.reduce((s, q) => s + q.y, 0) / p.length, d: p.length > 1 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0 }; };
  const begin = (sp = false) => { const m = mid(); start = { a: v.angle, ...m, z, px, py, split: sp, moved: false }; };
  box.addEventListener('pointerdown', (e) => {
    if ((e.target as HTMLElement).closest('button')) return;
    v.stop();
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    box.setPointerCapture(e.pointerId);
    const r = box.getBoundingClientRect();
    begin(pts.size === 1 && split((e.clientX - r.left) / r.width));
  });
  box.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId) || !start) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const m = mid(), dx = m.x - start.x, dy = m.y - start.y, r = box.getBoundingClientRect();
    if (Math.hypot(dx, dy) > 5) start.moved = true;
    if (pts.size > 1) {
      if (start.d) { z = (start.z * m.d) / start.d; const k = z / start.z, cx = start.x - r.left - r.width / 2, cy = start.y - r.top - r.height / 2; px = cx - (cx - start.px) * k + dx; py = cy - (cy - start.py) * k + dy; }
      put();
    } else if (start.split) split((e.clientX - r.left) / r.width);
    else {
      v.angle = start.a + (dx / r.width) * 200 / Math.sqrt(z);
      if (z > 1) { py = start.py + dy; put(); }
    }
  });
  const up = (e: PointerEvent) => {
    if (!pts.delete(e.pointerId)) return;
    if (start && !start.moved && !pts.size) {
      const t = performance.now();
      if (t - tap < 320) { const r = box.getBoundingClientRect(); if (z > 1) { z = 1; px = py = 0; } else { z = 2.5; px = -(e.clientX - r.left - r.width / 2) * 1.5; py = -(e.clientY - r.top - r.height / 2) * 1.5; } put(); tap = 0; } else tap = t;
    }
    if (pts.size) begin(); else { start = null; split(null); }
  };
  box.addEventListener('pointerup', up);
  box.addEventListener('pointercancel', up);
  box.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) { v.angle += e.deltaX * 0.15; return; }
    const r = box.getBoundingClientRect(), k0 = z;
    z = Math.min(5, Math.max(1, z * Math.exp(-e.deltaY * 0.0022)));
    const k = z / k0, cx = e.clientX - r.left - r.width / 2, cy = e.clientY - r.top - r.height / 2;
    px = cx - (cx - px) * k; py = cy - (cy - py) * k;
    put();
  }, { passive: false });
}
