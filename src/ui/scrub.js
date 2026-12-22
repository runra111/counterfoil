// The scrubber: every event of the run as a tick, one lane per member of the crew.

import { h, put, calm } from './dom.js';
import { LANES, LANE_NAMES, describe, isBad } from './describe.js';

/** The strip itself, also used on the stress page. */
export function strip(events, { height = 9, gap = 3 } = {}) {
  const used = LANES.filter((l) => l !== 'person' || events.some((e) => e.by === 'person'));
  const n = Math.max(events.length, 1);
  const paths = { good: '', soft: '', bad: '' };
  for (const e of events) {
    const y = used.indexOf(e.by) * (height + gap);
    const k = isBad(e) ? 'bad' : ['proposal.accepted', 'question.asked', 'alias.learned', 'plan.made', 'question.answered'].includes(e.type) ? 'good' : 'soft';
    paths[k] += `M${e.n - 0.5} ${y}v${height}`;
  }
  const H = used.length * (height + gap) - gap;
  return { used, H, svg: h('svg', { class: 'strip', viewBox: `0 0 ${n} ${H}`, preserveAspectRatio: 'none', 'aria-hidden': 'true', style: { height: `${H}px` } }, Object.entries(paths).map(([k, d]) => h('path', { class: k, d: d || 'M0 0' }))) };
}

export class Scrubber {
  constructor(root, { onMove }) {
    this.onMove = onMove;
    this.root = root;
    this.at = 0;
    this.playing = false;
    this.play = h('button', { type: 'button', class: 'play', onclick: () => this.toggle() }, 'Play');
    this.range = h('input', { type: 'range', min: 1, max: 1, value: 1, 'aria-label': 'Event in the log', oninput: () => { this.stop(); this.go(Number(this.range.value)); } });
    this.text = h('p', { class: 'now' });
    this.count = h('span', { class: 'count' });
    this.lanes = h('div', { class: 'lanes' });
    this.track = h('div', { class: 'track' });
    put(root, h('div', { class: 'say' }, this.play, this.count, this.text), h('div', { class: 'tape' }, this.lanes, this.track));
  }

  load(events, book) {
    const grew = this.events && events.length >= this.events.length && this.events[0] === events[0];
    this.events = events;
    this.book = book;
    const { svg, used, H } = strip(events);
    this.head = h('div', { class: 'head' });
    put(this.lanes, used.map((l) => h('span', {}, LANE_NAMES[l])));
    this.lanes.style.height = `${H}px`;
    put(this.track, svg, this.head, this.range);
    this.range.max = events.length;
    if (!grew) this.at = 0;
  }

  go(n) {
    this.at = Math.max(1, Math.min(n, this.events.length));
    const e = this.events[this.at - 1];
    this.range.value = this.at;
    const said = describe(e, this.book);
    this.range.setAttribute('aria-valuetext', `${this.at} of ${this.events.length}. ${said}`);
    this.head.style.left = `${((this.at - 0.5) / this.events.length) * 100}%`;
    this.count.textContent = `${this.at} / ${this.events.length}`;
    this.text.textContent = said;
    this.text.classList.toggle('bad', isBad(e));
    this.play.textContent = this.playing ? 'Pause' : this.at === this.events.length ? 'Replay' : 'Play';
    this.onMove(this.at, e);
  }

  toggle() { if (this.playing) { this.stop(); this.go(this.at); } else this.start(this.at === this.events.length ? 1 : this.at); }

  stop() { this.playing = false; clearTimeout(this.timer); this.play.textContent = 'Play'; }

  /** Plays through the log. Decisions stay on screen longer than bookkeeping. */
  start(from = 1, speed = 1) {
    if (calm()) { this.go(this.events.length); return; }
    this.playing = true;
    this.go(from);
    const pace = { 'proposal.accepted': 95, 'proposal.refused': 130, 'model.replied': 190, 'question.asked': 200, 'plan.made': 260 };
    const tick = () => {
      if (!this.playing) return;
      if (this.at >= this.events.length) { this.stop(); this.go(this.at); this.onEnd?.(); return; }
      this.go(this.at + 1);
      this.timer = setTimeout(tick, (pace[this.events[this.at - 1].type] ?? 55) / speed);
    };
    this.timer = setTimeout(tick, 500);
  }
}
