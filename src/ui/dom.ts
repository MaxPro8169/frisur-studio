export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
type Kid = Node | string | null | false | undefined;
/** Kleine Hilfe zum Bauen von Elementen */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, a: Record<string, unknown> = {}, ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(a)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'class') e.className = v as string;
    else if (k in e && k !== 'list' && k !== 'role') (e as unknown as Record<string, unknown>)[k] = v;
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  e.append(...kids.filter((k): k is Node | string => !!k));
  return e;
}
export const cm = (v: number) => (v < 1.05 ? `${String(Math.max(0, v < 0.7 ? Math.round(v * 20) / 2 : Math.round(v * 10))).replace(".", ",")} mm` : `${v.toFixed(v < 10 ? 1 : 0).replace('.', ',')} cm`);
