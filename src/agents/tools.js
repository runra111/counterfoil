// Tools the investigator may use. They read the book, they cannot change it.

import { findSums, openDocs, isPayoutLine } from './matchers.js';
import { words, sameWord, isGeneric, nameScore } from '../core/names.js';
import { money } from '../core/money.js';
import { docRows } from './prompts.js';

export const TOOLS = {
  /** Open documents whose text contains words close to the query. */
  search(state, line, { query }) {
    const q = words(query).filter((w) => !isGeneric(w));
    const hits = openDocs(state, line).map((d) => {
      const t = words([d.number, d.partyName, d.contact, d.desc].join(' '));
      return { d, n: q.filter((w) => t.some((x) => sameWord(x, w))).length };
    }).filter((x) => x.n).sort((a, b) => b.n - a.n).slice(0, 6).map((x) => x.d);
    return { text: hits.length ? `Found:\n${docRows(hits)}` : 'No open document contains these words.', docs: hits.map((d) => d.id) };
  },
  /** Sets of whole documents that give the line exactly, for one party or for a given list. */
  sums(state, line, { query, docs }) {
    let pool = openDocs(state, line);
    const payout = isPayoutLine(state, line);
    if (payout) pool = pool.filter((d) => d.method === 'card');
    else if (docs) pool = pool.filter((d) => docs.includes(d.id));
    else {
      const p = Object.values(state.parties).filter((x) => x.side === (line.amount > 0 ? 'in' : 'out'))
        .map((x) => ({ x, s: nameScore(query, x.name) })).sort((a, b) => b.s - a.s)[0];
      if (!p || p.s < 0.5) return { text: `No party is called "${query}".`, docs: [] };
      pool = pool.filter((d) => d.party === p.x.id);
    }
    const byParty = new Map();
    for (const d of pool) byParty.set(payout ? 'card' : d.party, [...(byParty.get(payout ? 'card' : d.party) ?? []), d]);
    const found = [...byParty.values()].flatMap((list) => findSums(state, line, list, { payout })).slice(0, 5);
    const less = (a) => (a.length ? ` less ${{ wire: 'wire fee', processor: 'processor fee', discount: 'discount', stated: money(a[0].amount) }[a[0].type]}` : '');
    return {
      text: found.length ? found.map((f) => f.docs.map((d) => d.id).join(' + ') + less(f.adjust)).join('; ') : 'none, it may be a part payment',
      docs: found.flatMap((f) => f.docs.map((d) => d.id)),
    };
  },
};

/** Runs a tool with one silent retry. A tool that fails twice is reported, never papered over. */
export function useTool(env, fork, line, name, args) {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      env.toolFault?.(name);
      const out = TOOLS[name](fork.state, line, args);
      fork.append('tool.used', 'investigator', { line: line.id, tool: name, args, found: out.docs, attempt });
      return out;
    } catch (e) {
      fork.append('tool.failed', 'investigator', { line: line.id, tool: name, attempt, why: String(e.message).slice(0, 120) });
    }
  }
  return { text: 'unavailable, the tool failed', docs: [], failed: true };
}
