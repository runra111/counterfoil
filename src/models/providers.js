// Where replies can come from. All providers answer the same request shape.

import { ModelError } from './gateway.js';

/** Replies saved from a real run. It can only answer questions that were really asked. */
export class RecordedProvider {
  constructor(recording) {
    this.name = `Recorded: ${recording.model}`;
    this.replies = recording.replies;
  }

  async complete(req, { key }) {
    const r = this.replies[key];
    if (!r) throw new ModelError('no_recording', 'this exact question was never asked in the recorded run');
    return { ...r };
  }
}

/** Answers from a journal when it can and asks the real model otherwise. Used by the bench to record. */
export class CachedProvider {
  constructor(inner, journal, used = null) { this.name = inner.name; Object.assign(this, { inner, journal, used }); }

  async complete(req, ctx) {
    let r = this.journal.get(ctx.key);
    if (!r) { r = await this.inner.complete(req, ctx); this.journal.set(ctx.key, r); }
    this.used?.set(ctx.key, r);
    return { ...r };
  }
}

export class OllamaProvider {
  constructor({ model = 'qwen3-vl:4b-instruct', url = 'http://localhost:11434' } = {}) {
    this.name = `Ollama: ${model}`;
    Object.assign(this, { model, url });
  }

  async list() {
    const r = await fetch(`${this.url}/api/tags`, { signal: AbortSignal.timeout(4000) });
    if (!r.ok) throw new ModelError('unreachable', `Ollama answered ${r.status}`);
    return (await r.json()).models.map((m) => m.name);
  }

  async complete(req, { signal, attempt }) {
    const r = await fetch(`${this.url}/api/chat`, {
      method: 'POST', signal,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: this.model, stream: false, format: req.schema, keep_alive: '10m',
        messages: [{ role: 'system', content: req.system }, ...req.messages],
        options: { temperature: attempt === 1 ? 0 : 0.2, seed: attempt, num_ctx: 8192, num_predict: req.maxTokens },
      }),
    });
    if (!r.ok) throw new ModelError('unreachable', `Ollama answered ${r.status}`);
    const j = await r.json();
    return { text: j.message.content, inTok: j.prompt_eval_count, outTok: j.eval_count, ms: Math.round((j.total_duration ?? 0) / 1e6) };
  }
}

/** Structured outputs do not take list limits. The gateway still checks them on every reply. */
const withoutLimits = (schema) => JSON.parse(JSON.stringify(schema, (k, v) => (k === 'maxItems' ? undefined : v)));

/** Claude through the official SDK. The key lives in this object and is gone when the page closes. */
export class ClaudeProvider {
  constructor({ key, model = 'claude-opus-5-6', load }) {
    this.name = `Claude: ${model}`;
    Object.assign(this, { model, load });
    this.key = () => key; // kept in a closure so that logging the object cannot show it
  }

  async client() {
    if (!this.sdk) {
      const { default: Anthropic } = await this.load();
      this.sdk = { Anthropic, api: new Anthropic({ apiKey: this.key(), dangerouslyAllowBrowser: true, maxRetries: 1 }) };
    }
    return this.sdk;
  }

  async complete(req, { signal }) {
    const { Anthropic, api } = await this.client();
    try {
      const r = await api.beta.messages.create({
        model: this.model,
        max_tokens: 8000,
        // A declined request may be answered by another Claude model. Haiku has no such fallback.
        ...(this.model.includes('haiku') ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }),
        system: req.system,
        messages: req.messages,
        output_config: { effort: 'low', format: { type: 'json_schema', schema: withoutLimits(req.schema) } },
      }, { signal });
      if (r.stop_reason === 'refusal') throw new ModelError('refused', 'the model declined to answer');
      if (r.stop_reason !== 'end_turn') throw new ModelError('malformed', `the reply stopped early: ${r.stop_reason}`);
      return {
        text: r.content.filter((b) => b.type === 'text').map((b) => b.text).join(''),
        inTok: r.usage.input_tokens, outTok: r.usage.output_tokens,
      };
    } catch (e) {
      if (e instanceof ModelError) throw e;
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new ModelError('key', 'Anthropic did not accept this key');
      if (e instanceof Anthropic.RateLimitError) throw new ModelError('busy', 'rate limit reached');
      if (e instanceof Anthropic.APIConnectionError) throw new ModelError('unreachable', 'no connection to the Claude API');
      if (e instanceof Anthropic.APIError) throw new ModelError('unreachable', `the Claude API answered ${e.status}`);
      throw e;
    }
  }
}

/** A small open model that runs in the page through WebGPU. */
export class BrowserProvider {
  constructor({ load, model = 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC', onProgress = () => {} }) {
    this.name = `In this browser: ${model.replace(/-q4.*$/, '')}`;
    Object.assign(this, { load, model, onProgress });
  }

  async ready() {
    if (!globalThis.navigator?.gpu) throw new ModelError('unreachable', 'this browser has no WebGPU');
    if (!this.engine) {
      const webllm = await this.load();
      this.engine = await webllm.CreateMLCEngine(this.model, { initProgressCallback: (p) => this.onProgress(p) }, { context_window_size: 4096 });
    }
    return this.engine;
  }

  async complete(req, { signal, attempt }) {
    const engine = await this.ready();
    const stop = () => engine.interruptGenerate();
    signal?.addEventListener('abort', stop, { once: true });
    try {
      const r = await engine.chat.completions.create({
        messages: [{ role: 'system', content: req.system }, ...req.messages],
        temperature: attempt === 1 ? 0 : 0.2, seed: attempt, max_tokens: req.maxTokens,
        response_format: { type: 'json_object', schema: JSON.stringify(req.schema) },
      });
      return { text: r.choices[0].message.content, inTok: r.usage?.prompt_tokens, outTok: r.usage?.completion_tokens };
    } finally { signal?.removeEventListener('abort', stop); }
  }
}
