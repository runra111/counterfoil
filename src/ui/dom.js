// Builds DOM nodes. Text always goes in as text, so nothing in a loaded file can become markup.

const SVG = new Set(['svg', 'path', 'g', 'circle', 'line', 'rect', 'text', 'pattern', 'defs', 'title', 'polyline']);

export function h(tag, props = {}, ...children) {
  const el = SVG.has(tag) ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(3).filter((c) => c !== null && c !== undefined && c !== false).map((c) => (c instanceof Node ? c : String(c))));
  return el;
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const put = (el, ...nodes) => { el.replaceChildren(...nodes.flat(3).filter(Boolean)); return el; };
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function download(name, text, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
