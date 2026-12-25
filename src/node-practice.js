// Practice chats on this computer. Each lives only in memory. On Cloudflare, worker.js does this instead.
import { nodeDb, loadSeed } from './node-db.js';
import { openPractice, practiceDoor, isPractice, PRACTICE_MS } from './practice.js';

/** Wraps the app, so that /api/try/ goes to the visitor's own practice chat and everything else to the app. */
export function nodePractice({ app, agent, config, clock, now = () => Date.now(), random, log }) {
  const chats = new Map();
  return async (request, info = {}) => {
    if (!isPractice(request)) return app(request, info);
    for (const [id, c] of chats) if (c.until <= now()) chats.delete(id);
    return practiceDoor(request, {
      allow: () => agent.allowPractice(info.ip || 'unknown'),
      start: (id) => { chats.set(id, { until: now() + PRACTICE_MS, app: openPractice({ db: nodeDb(':memory:'), records: loadSeed('sample'), config, clock, now, random, log }) }); },
      send: (id, r) => chats.get(id)?.app(r) ?? null,
    });
  };
}
