// One door to any model. It owns the deadline, the retries, the shape check and the breaker,
// so that agents see either a valid object or a clear refusal and never a raw reply.

import { sha256, canonical } from '../core/hash.js';

export class ModelError extends Error {
  constructor(kind, message) { super(message); this.name = 'ModelError'; this.kind = kind; }
}

/** The small part of JSON Schema the prompts use. Returns null or the first thing that is wrong. */
export function shapeError(schema, v, path = 'reply') {
  if (schema.type === 'object') {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return `${path} is not an object`;
    for (const k of schema.required ?? []) if (!(k in v)) return `${path}.${k} is missing`;
    for (const [k, x] of Object.entries(v)) {
      const s = schema.properties[k];
      if (!s) { if (schema.additionalProperties === false) return `${path}.${k} is not expected`; continue; }
      const bad = shapeError(s, x, `${path}.${k}`);
      if (bad) return bad;
    }
    return null;
  }
  if (schema.type === 'array') {
    if (!Array.isArray(v)) return `${path} is not a list`;
    if (v.length > (schema.maxItems ?? Infinity)) return `${path} has more than ${schema.maxItems} entries`;
    for (let i = 0; i < v.length; i += 1) { const bad = shapeError(schema.items, v[i], `${path}[${i}]`); if (bad) return bad; }
    return null;
  }
  if (schema.type === 'string') {
    if (typeof v !== 'string') return `${path} is not text`;
    if (schema.enum && !schema.enum.includes(v)) return `${path} is "${v.slice(0, 30)}", expected one of ${schema.enum.join(', ')}`;
  }
  return null;
}

export const requestKey = (req) => sha256(canonical({ system: req.system, messages: req.messages, schema: req.schema })).slice(0, 24);

const parse = (text) => {
  const s = String(text).trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  return JSON.parse(s);
};

function withDeadline(run, ms, outer) {
  const ctl = new AbortController();
  let timer;
  const stop = () => ctl.abort(outer.reason);
  outer?.addEventListener('abort', stop, { once: true });
  const deadline = new Promise((_, no) => {
    timer = setTimeout(() => { no(new ModelError('timeout', `no reply within ${ms / 1000} s`)); ctl.abort(); }, ms);
  });
  return Promise.race([run(ctl.signal), deadline]).finally(() => { clearTimeout(timer); outer?.removeEventListener('abort', stop); });
}

export class Gateway {
  /**
   * @param provider {name, complete(req, {signal, attempt}) -> {text, inTok, outTok}}
   * @param options.journal Map of request key to reply. A crash never pays twice for the same question.
   */
  constructor(provider, { deadline = 45000, attempts = 3, breaker = 3, journal = null, signal = null } = {}) {
    Object.assign(this, { provider, deadline, attempts, breaker, journal, signal });
    this.failures = 0;
    this.stats = { calls: 0, replies: 0, failed: 0, ms: 0, inTok: 0, outTok: 0, kinds: {} };
  }

  get down() { return this.failures >= this.breaker; }

  /** @returns {{ok:true, value, notes, meta} | {ok:false, notes, error}} notes are for the event log */
  async ask(req) {
    const notes = [];
    const key = requestKey(req);
    let current = req;
    for (let attempt = 1; attempt <= this.attempts; attempt += 1) {
      this.signal?.throwIfAborted();
      const began = performance.now();
      this.stats.calls += 1;
      try {
        const got = await withDeadline((signal) => this.provider.complete(current, { signal, attempt, key: requestKey(current) }), this.deadline, this.signal);
        const ms = got.ms ?? Math.round(performance.now() - began);
        this.stats.ms += ms;
        this.stats.inTok += got.inTok ?? 0;
        this.stats.outTok += got.outTok ?? 0;
        let value;
        try { value = parse(got.text); } catch { throw new ModelError('malformed', 'the reply is not complete JSON'); }
        const bad = shapeError(req.schema, value);
        if (bad) throw new ModelError('malformed', bad);
        this.journal?.set(requestKey(current), { text: got.text, ms, inTok: got.inTok ?? 0, outTok: got.outTok ?? 0 });
        this.failures = 0;
        this.stats.replies += 1;
        return { ok: true, value, key, notes, meta: { ms, inTok: got.inTok ?? 0, outTok: got.outTok ?? 0 } };
      } catch (e) {
        if (this.signal?.aborted) throw e;
        const kind = e instanceof ModelError ? e.kind : 'unreachable';
        this.stats.failed += 1;
        this.stats.kinds[kind] = (this.stats.kinds[kind] ?? 0) + 1;
        notes.push({ attempt, kind, why: String(e.message).slice(0, 160) });
        if (kind === 'refused' || kind === 'no_recording' || kind === 'key') break; // asking again cannot help
        // The second attempt repeats the question, the third also says what was wrong.
        if (kind === 'malformed' && attempt >= 2) {
          current = { ...req, messages: [...req.messages, { role: 'user', content: `Your last reply could not be used: ${e.message}. Reply with one complete JSON object and nothing else.` }] };
        }
      }
    }
    this.failures += 1;
    return { ok: false, key, notes, error: notes[notes.length - 1] };
  }
}
