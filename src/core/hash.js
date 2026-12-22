// SHA-256 (FIPS 180-4), synchronous so the event log can chain without awaiting.

const K = new Uint32Array(64);
const H0 = new Uint32Array(8);
{
  let n = 0;
  for (let c = 2; n < 64; c += 1) {
    let prime = true;
    for (let d = 2; d * d <= c; d += 1) if (c % d === 0) { prime = false; break; }
    if (!prime) continue;
    if (n < 8) H0[n] = ((c ** 0.5) % 1) * 2 ** 32;
    K[n] = ((c ** (1 / 3)) % 1) * 2 ** 32;
    n += 1;
  }
}

const rot = (x, n) => (x >>> n) | (x << (32 - n));

export function sha256(text) {
  const src = new TextEncoder().encode(text);
  const size = ((src.length + 8) >> 6) + 1;
  const buf = new Uint8Array(size * 64);
  buf.set(src);
  buf[src.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(buf.length - 8, Math.floor((src.length * 8) / 2 ** 32));
  view.setUint32(buf.length - 4, (src.length * 8) >>> 0);
  const h = H0.slice();
  const w = new Uint32Array(64);
  for (let o = 0; o < buf.length; o += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(o + i * 4);
    for (let i = 16; i < 64; i += 1) {
      const a = w[i - 15];
      const b = w[i - 2];
      w[i] = (w[i - 16] + (rot(a, 7) ^ rot(a, 18) ^ (a >>> 3)) + w[i - 7] + (rot(b, 17) ^ rot(b, 19) ^ (b >>> 10))) | 0;
    }
    let [a, b, c, d, e, f, g, k] = h;
    for (let i = 0; i < 64; i += 1) {
      const t1 = (k + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      k = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    [a, b, c, d, e, f, g, k].forEach((v, i) => { h[i] = (h[i] + v) | 0; });
  }
  return [...h].map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
}

/** JSON with sorted keys, so equal content always gives equal text. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map((v) => canonical(v === undefined ? null : v)).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).filter((k) => value[k] !== undefined).sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
